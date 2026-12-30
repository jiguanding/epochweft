// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sqlSnapshot } from '../src/sql.mjs'
import { compareWindow } from '../src/window.mjs'

const path = (name) => fileURLToPath(new URL('../' + name, import.meta.url))
const ref = path('examples/window/reference.json')
const reference = JSON.parse(readFileSync(ref))
const snapshot = JSON.parse(readFileSync(path('examples/window/ponder.json')))
const lines = () => {
  const s = snapshot
  const head = {
    kind: 'scope', chain_id: s.chainId, vault: s.vault, start_block: s.startBlock,
    end_block: s.endBlock, block_number: null, block_hash: null, tx_hash: null,
    log_index: null, event_kind: null, sender_address: null, owner_address: null,
    receiver_address: null, assets: null, shares: null,
  }
  return [
    ...s.checkpoints.map((p) => ({
      ...head, kind: 'checkpoint', block_number: p.number, block_hash: p.hash,
    })),
    ...s.rows.map((r) => ({
      ...head, kind: 'event', block_number: r.blockNumber, block_hash: r.blockHash,
      tx_hash: r.transactionHash, log_index: r.logIndex, event_kind: r.event,
      sender_address: r.sender, owner_address: r.owner, receiver_address: r.receiver,
      assets: r.assets, shares: r.shares,
    })),
    head,
  ]
}
function run(t, input) {
  const work = mkdtempSync(join(tmpdir(), 'epochweft-sql-'))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const file = join(work, 'rows.ndjson')
  writeFileSync(file, input)
  return spawnSync(process.execPath, [path('bin/epochweft-window.mjs'), '--sql', '--summary', ref, file],
    { encoding: 'utf8' })
}
const dump = (entries) => entries.map((v) => JSON.stringify(v)).join('\r\n') + '\r\n'

test('order-independent SQL export preserves both gross legs of the round trip', (t) => {
  const s = run(t, dump(lines().reverse()))
  assert.equal(s.status, 0)
  assert.equal(JSON.parse(s.stdout).actualRows, 2)
  assert.doesNotMatch(s.stdout, /4884131098|0x|26742838/)
})

test('an explicit empty export with progress differs from a missing export', (t) => {
  assert.equal(run(t, dump(lines().filter((v) => v.kind !== 'event'))).status, 1)
  assert.equal(run(t, dump(lines().filter((v) => v.kind === 'scope'))).status, 2)
  assert.equal(run(t, '').status, 64)
})

test('duplicate keys in a SQL line fail even when spelled with escapes', (t) => {
  const bad = dump(lines()).replace('"kind":', '"k\\u0069nd":"scope","kind":')
  const r = run(t, bad)
  assert.equal(r.status, 64)
  assert.doesNotMatch(r.stderr, /0x|scope|4884131098/)
})

test('a mixed or truncated export cannot silently inherit the reference scope', () => {
  for (const fn of [
    (s) => { s[0].chain_id = '2' },
    (s) => { s[1].vault = '0x' + '00'.repeat(20) },
    (s) => { s[0].end_block++ },
    (s) => { s.pop() },
    (s) => { s.push(s.at(-1)) },
    (s) => { delete s[2].block_hash },
    (s) => { s[2].kind = 'unknown' },
    (s) => { s[1].assets = '1' },
    (s) => { s[0].extra = false },
  ]) {
    const records = lines()
    fn(records)
    assert.throws(() => sqlSnapshot(records))
  }
})

test('incomplete SQL evidence cannot overwrite a concrete difference', () => {
  const records = lines()
  records.find((r) => r.kind === 'checkpoint').block_hash = null
  records.find((r) => r.kind === 'event').assets = '0'
  const report = compareWindow(reference, sqlSnapshot(records))
  assert.equal(report.verdict, 'mismatch')
  assert.equal(report.gaps[0].code, 'CHECKPOINT_NO_HASH')
  assert.equal(report.errors[0].code, 'FIELD_DIFFERENCE')
})

test('SQL does not promote floats or transformed amount strings', () => {
  for (const v of [1.5, 12345, null, '-1', '01', '1.00', '1e20']) {
    const records = lines()
    records.find((r) => r.kind === 'event').shares = v
    assert.throws(() => compareWindow(reference, sqlSnapshot(records)))
  }
})
