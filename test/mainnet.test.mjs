// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { compareActivity } from '../interop/centrifuge/mainnet/compare.mjs'
import { checkPosition, rebuild } from '../interop/centrifuge/mainnet/chain.mjs'

const dir = new URL('../interop/centrifuge/mainnet/', import.meta.url)
const sample = (f) => JSON.parse(readFileSync(new URL(f, dir)))
const cases = sample('cases.json')
function change(f) {
  const a = sample('activity.json')
  f(a.data.h26565405, a)
  return compareActivity(cases, a)
}

test('four activity rows, two share movements and a separate zero-delta transaction', () => {
  const r = change((page) => page.nodes.reverse())
  assert.equal(r.verdict, 'projection-match')
  assert.deepEqual([r.rawRows, r.claims, r.annotations], [5, 3, 2])
  assert.deepEqual(r.observations.map((o) => [o.depositLog, o.creditLog, o.shareDelta, o.cashDelta]), [
    [349, 347, '94428576164', '0'],
    [353, 351, '88976165152', '0'],
    [23, 20, '0', '0'],
  ])
})

test('adding claim and credit observations doubles both raw share amounts', () => {
  const { nodes } = sample('activity.json').data.h26565405
  for (const c of cases[0].claims) {
    const bucket = nodes.filter((r) => r.tokenId === c.tokenId)
    assert.equal(bucket.length, 2)
    const sum = bucket.reduce((n, r) => n + BigInt(r.tokenAmount), 0n)
    assert.equal(sum, 2n * BigInt(checkPosition(c.position)))
  }
})

test('swapping claims keeps counts and currency totals unchanged but fails twice', () => {
  const r = change(({ nodes }) => {
    const [a, b] = nodes.filter((r) => r.type === 'DEPOSIT_CLAIMED')
    const temp = a.tokenAmount
    a.tokenAmount = b.tokenAmount
    b.tokenAmount = temp
  })
  assert.deepEqual(r.errors, ['TOKEN_AMOUNT', 'TOKEN_AMOUNT'])
  assert.equal(r.verdict, 'mismatch')
})

test('an incomplete page, query error or unknown alias cannot prove absence', () => {
  for (const mutate of [
    (p) => p.nodes.pop(),
    (p) => { p.pageInfo.hasNextPage = true },
    (_, b) => { b.errors = [{}] },
    (_, b) => { b.data.extra = {} },
    (_, b) => { delete b.data.h26565405 },
  ]) {
    const r = change(mutate)
    assert.deepEqual(r.errors, [])
    assert.equal(r.verdict, 'insufficient')
  }
})

test('a missing companion changes the snapshot without proving a missing credit', () => {
  const r = change((p) => {
    p.nodes = p.nodes.filter((r) => r.type !== 'TRANSFER_IN')
    p.totalCount = p.nodes.length
  })
  assert.equal(r.verdict, 'insufficient')
  assert.deepEqual(r.gaps, ['ANNOTATION_SET_CHANGED', 'ANNOTATION_SET_CHANGED'])
})

test('duplicates and differences survive even with a partial page', () => {
  const r = change((p) => {
    p.nodes.push(...structuredClone(p.nodes))
    p.nodes.find((r) => r.type === 'TRANSFER_IN').tokenAmount = '1'
  })
  assert.ok(r.errors.includes('DUPLICATE_BUSINESS_ROW'))
  assert.ok(r.errors.includes('DUPLICATE_TRANSFER_ROW'))
  assert.ok(r.errors.includes('TRANSFER_WITHOUT_CREDIT'))
  assert.equal(r.verdict, 'mismatch')
})

test('same second with a nonzero microsecond is outside the frozen observation', () => {
  const r = change((p) => {
    p.nodes[0].createdAt = '2026-12-05T17:15:23.000001Z'
  })
  assert.deepEqual(r.errors, ['TIMESTAMP'])
})

test('one share class cannot stand in for another', () => {
  const r = change((p) => {
    p.nodes.find((x) => x.type === 'DEPOSIT_CLAIMED').tokenId = '0x' + 'ff'.repeat(16)
  })
  assert.deepEqual(r.errors, ['MISSING_CLAIM'])
  assert.deepEqual(r.gaps, ['UNRESOLVED_BUSINESS_KEY'])
})

test('raw token amounts must be decimal strings', () => {
  assert.throws(() => change((p) => { p.nodes[0].tokenAmount = 94428576164 }))
})

test('a lost debit changes the balance but losing both movements can hide the loss', () => {
  const p = structuredClone(cases[1].claims[0].position)
  assert.equal(checkPosition(p), '0')
  p.transfers.pop()
  assert.throws(() => checkPosition(p))
  p.transfers.pop()
  assert.equal(checkPosition(p), '0')
  assert.notDeepEqual(p.transfers, cases[1].claims[0].position.transfers)
})

test('a different branch fails before any state reads', async () => {
  let calls = 0
  await assert.rejects(rebuild(async () => { calls++; return { hash: '0x' + '00'.repeat(32) } }, cases[0]))
  assert.equal(calls, 1)
})

test('CLI scope is explicit and RPC is opt-in', () => {
  const exec = (file, ...args) => spawnSync(process.execPath,
    [fileURLToPath(new URL(file, dir)), ...args], { encoding: 'utf8', env: {} })
  const r = exec('check.mjs', '--pair')
  assert.equal(r.status, 0)
  assert.equal(JSON.parse(r.stdout).rawRows, 4)
  assert.doesNotMatch(r.stdout, /0x|94428576164/)
  assert.equal(exec('check.mjs', '--pair', fileURLToPath(new URL('activity.json', dir))).status, 2)
  assert.equal(exec('chain.mjs').status, 64)
  assert.equal(exec('check.mjs', '--details', '--details').status, 64)
})
