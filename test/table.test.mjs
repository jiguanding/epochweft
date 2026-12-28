// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { activePlan, exportCredits } from '../interop/ponder/verify.mjs'
import { reconcileTable } from 'epochweft/table'
import { InputError } from 'epochweft'

const read = (path) => JSON.parse(readFileSync(new URL('../' + path + '.json', import.meta.url)))
const capture = read('interop/ponder/inclusion-capture')
const before = read('interop/ponder/observations/before')
const after = read('interop/ponder/observations/after')
const plan = () => activePlan(capture, capture.canonical)
const notifications = (set, status) => set.map((r) => ({ ...r, status }))
const original = notifications(before, 'UNCONFIRMED')
const invalid = notifications(before, 'INVALIDATED')
const confirmed = notifications(after, 'CONFIRMED')
const stream = (feed) => reconcileTable(plan(), feed, { deliveries: true })
const hash = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0')

function* orders(arr) {
  if (!arr.length) yield []
  for (let i = 0; i < arr.length; i++) {
    for (const tail of orders(arr.toSpliced(i, 1))) yield [arr[i], ...tail]
  }
}

test('all 720 delivery orders for two keys with matching hashes preserve the replacement', () => {
  let count = 0
  const events = [original[0], invalid[0], confirmed[0], original[1], invalid[1], confirmed[1]]
  for (const order of orders(events)) {
    const r = stream([...order, confirmed[2]])
    assert.equal(r.verdict, 'match')
    assert.equal(r.counts.invalidated, 2)
    assert.equal(r.counts.active, 3)
    count++
  }
  assert.equal(count, 720)
})

test('a late invalidation removes the old inclusion only, even after retries', () => {
  const feed = [...original, ...confirmed, ...invalid, ...invalid, ...original, ...confirmed]
  const r = stream(feed)
  assert.equal(r.verdict, 'match')
  assert.deepEqual(r.counts, { windows: 1, expected: 3, input: 18, active: 3, invalidated: 3 })
  // Deliberately wrong consumer deletes the replacement by using a key that
  // cannot tell two inclusions apart. Compare its actual empty active view.
  const naive = new Map()
  for (const item of [...original, ...confirmed, ...invalid]) {
    const { status, ...record } = item
    const key = record.transactionHash + '/' + record.logIndex
    if (status === 'INVALIDATED') naive.delete(key)
    else naive.set(key, record)
  }
  assert.equal(naive.size, 0)
  assert.deepEqual(
    reconcileTable(plan(), [...naive.values()]).errors.map((e) => e.code),
    Array(3).fill('MISSING_ROW')
  )
})

test('a missing invalidation or a conflicting duplicate is observable', () => {
  const lost = stream([...original, ...confirmed, ...invalid.slice(0, 2)])
  assert.equal(lost.counts.active, 4)
  assert.ok(lost.errors.some((e) => e.code === 'BLOCK_MISMATCH' && e.logIndex === '0xb'))
  assert.ok(lost.errors.some((e) => e.code === 'DUPLICATE_ROW'))
  const conflict = stream([...confirmed, { ...confirmed[0], assets: '0' }])
  assert.equal(conflict.errors[0].code, 'CONFLICTING_DELIVERY')
  assert.equal(conflict.verdict, 'mismatch')
  const changedTx = stream([...confirmed, { ...confirmed[1], transactionHash: hash(88) }])
  assert.equal(changedTx.errors[0].code, 'CONFLICTING_LOCATION')
})

test('partial input cannot turn into a positive finding', () => {
  const incomplete = read('interop/ponder/observations/no-block-control')
  const r = reconcileTable(plan(), incomplete)
  assert.equal(r.verdict, 'inconclusive')
  assert.equal(r.gaps.length, 3)
  assert.equal(stream([...confirmed, { ...invalid[0], blockHash: null }]).verdict, 'inconclusive')
  incomplete[0].requestId = '0'
  assert.equal(reconcileTable(plan(), incomplete).verdict, 'mismatch')
  const ambiguous = read('examples/altitude')
  const p = { ...plan(), vault: ambiguous.vault, windows: [{ sample: ambiguous }] }
  assert.equal(reconcileTable(p, []).verdict, 'inconclusive')
  ambiguous.sharesReceived = '0'
  assert.equal(reconcileTable(p, []).errors[0].code, 'WINDOW_MISMATCH')
})

test('multi-transaction tables accept other sizes, addresses and log order', () => {
  const sample = read('examples/compact')
  const { claims, ...scope } = read('examples/compact-credits')
  const rows = claims.map((claim) => ({ ...scope, ...claim }))
  const p = { version: 1, chainId: sample.chainId, vault: sample.vault, windows: [{ sample }] }
  assert.equal(reconcileTable(p, rows).verdict, 'match')
  assert.equal(exportCredits(rows.map((r) => ({ ...r, logIndex: Number(r.logIndex) }))).claims.length, 2)
  const other = structuredClone(sample)
  other.receipt.transactionHash = hash(12)
  other.receipt.blockHash = hash(14)
  p.windows.push({ sample: other })
  const complete = [...rows, ...rows.map((r) => ({ ...r, blockHash: hash(14), transactionHash: hash(12) }))]
  const r = reconcileTable(p, complete.toReversed())
  assert.equal(r.verdict, 'match')
  assert.equal(r.counts.expected, 4)
  complete[3].assets = '31'
  assert.equal(reconcileTable(p, complete).errors[0].field, 'assets')
  assert.throws(
    () => reconcileTable({ ...p, windows: [p.windows[0], p.windows[0]] }, rows),
    /duplicate transaction/
  )
  other.receipt.blockHash = scope.blockHash
  assert.throws(() => reconcileTable(p, complete), /overlapping/)
  other.receipt.blockHash = hash(14)
  sample.receipt.blockNumber = other.receipt.blockNumber = '0x6'
  assert.throws(() => reconcileTable(p, complete), /two active blocks/)
})

test('one changed block hash identifies exactly one affected row', () => {
  for (const [i, old] of before.entries()) {
    const mixed = after.with(i, old)
    const r = reconcileTable(plan(), mixed)
    assert.equal(r.verdict, 'mismatch')
    assert.deepEqual(
      r.errors.map((e) => [e.code, e.row, e.field]),
      [['BLOCK_MISMATCH', i, 'blockHash']]
    )
  }
  assert.equal(reconcileTable(plan(), after.toReversed()).verdict, 'match')
  const stale = reconcileTable(plan(), before)
  assert.deepEqual(
    stale.errors.map((e) => e.logIndex),
    ['0x3', '0x7', '0xb']
  )
})

test('check all scope and quantity fields even on a reused logical key', () => {
  for (const [field, bad] of Object.entries({
    chainId: '2',
    vault: after[0].controller,
    controller: after[0].vault,
    receiver: after[0].vault,
    requestId: '9',
    assets: '0',
    shares: '3',
  })) {
    const r = reconcileTable(plan(), after.with(0, { ...after[0], [field]: bad }))
    assert.equal(r.verdict, 'mismatch')
    assert.equal(r.errors[0].field, field)
  }
  const moved = reconcileTable(plan(), after.with(0, { ...after[0], logIndex: 8 }))
  assert.deepEqual(
    moved.errors.map((e) => e.code),
    ['EXTRA_ROW', 'MISSING_ROW']
  )
})

test('empty branches require explicit evidence and can still expose stale rows', () => {
  const empty = { ...plan(), windows: [] }
  assert.throws(() => reconcileTable(empty, []), InputError)
  empty.expectEmpty = true
  assert.equal(reconcileTable(empty, []).verdict, 'match')
  assert.equal(reconcileTable(empty, before).verdict, 'mismatch')
  assert.equal(reconcileTable(empty, [...original, ...invalid], { deliveries: true }).verdict, 'match')
})

test('reject malformed and ambiguous table input', () => {
  for (const edit of [
    { assets: 2 },
    { removed: false },
    { logIndex: -2 },
    { chainId: 1e22 },
    { status: 'made-up' },
  ]) {
    assert.throws(() => reconcileTable(plan(), [{ ...after[0], ...edit }]), InputError)
  }
  assert.throws(() => stream([after[0]]), /unknown delivery status/)
  assert.throws(() => reconcileTable(plan(), after, { delivery: true }), InputError)
  assert.throws(() => reconcileTable({ ...plan(), expectEmpty: true }, after), InputError)
  assert.throws(() => reconcileTable({ ...plan(), chainId: 1 }, after), InputError)
  assert.throws(() => reconcileTable(plan(), Array(16385).fill(after[0])), InputError)
})

test('table CLI gates a pipeline on match, mismatch, insufficient evidence or bad input', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'epochweft-table-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const manifest = join(dir, 'plan.json')
  const data = join(dir, 'rows.json')
  writeFileSync(manifest, JSON.stringify(plan()))
  for (const [value, code, flag] of [
    [after, 0],
    [before, 1],
    [[...original, ...confirmed, ...invalid], 0, true],
    [read('interop/ponder/observations/no-block-control'), 2],
    [confirmed, 64],
  ]) {
    writeFileSync(data, JSON.stringify(value))
    const child = spawnSync(
      process.execPath,
      ['bin/epochweft-table.mjs', ...(flag ? ['--deliveries'] : []), manifest, data],
      { encoding: 'utf8' }
    )
    assert.equal(child.status, code, child.stderr)
    assert.doesNotThrow(() => JSON.parse(code === 64 ? child.stderr : child.stdout))
  }
})

test('an ambiguous window does not hide a proven error in another transaction', () => {
  const p = plan()
  const sample = structuredClone(p.windows[0].sample)
  sample.profile = 'deposit'
  sample.receipt.transactionHash = sample.transactionHash = hash(202)
  sample.receipt.blockHash = sample.blockHash = hash(303)
  sample.receipt.blockNumber = '0x3'
  for (const row of sample.receipt.logs) {
    row.transactionHash = sample.transactionHash
    row.blockHash = sample.blockHash
    row.blockNumber = '0x3'
  }
  p.windows.push({ sample })
  const other = after.map((row) => ({
    ...row,
    transactionHash: sample.transactionHash,
    blockHash: sample.blockHash,
  }))
  const limited = reconcileTable(p, after.concat(other))
  assert.equal(limited.verdict, 'inconclusive')
  assert.equal(limited.counts.expected, null)
  const r = reconcileTable(p, after.slice(1).concat(other))
  assert.equal(r.verdict, 'mismatch')
  assert.deepEqual(
    r.errors.map((e) => [e.code, e.logIndex]),
    [['MISSING_ROW', '0x3']]
  )
  assert.deepEqual(
    r.gaps.map((e) => e.code),
    ['WINDOW_UNATTRIBUTED']
  )
})

test('missing lifecycle identity only affects its own log key', () => {
  const r = stream([{ ...invalid[0], blockHash: null }, original[1], confirmed[2]])
  assert.equal(r.verdict, 'mismatch')
  assert.equal(r.counts.active, null)
  assert.deepEqual(
    r.errors.map((e) => [e.code, e.logIndex]),
    [['BLOCK_MISMATCH', '0x7']]
  )
  assert.deepEqual(
    r.gaps.map((e) => e.logIndex),
    ['0x3']
  )
})
