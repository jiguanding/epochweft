// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { verify } from './inclusion-verify.mjs'

const read = async (f) => JSON.parse(await readFile(f + '.json', 'utf8'))
const capture = await read('inclusion-capture')
const a = await read('observations/before')
const b = await read('observations/after')
const stable = (rows) => rows.map((r) => ({ ...r, id: r.transactionHash + ':' + r.logIndex }))

test('a logical key may remain stable while all inclusion fields are updated', async () => {
  const before = stable(a)
  const after = stable(b)
  assert.deepEqual(
    before.map((r) => r.id),
    after.map((r) => r.id)
  )
  const result = await verify(capture, before, after.toReversed())
  assert.equal(result.oldBlockRowsRemaining, 0)
  assert.equal(result.staleExport[0].field, 'blockHash')
})
test('the replacement table cannot consist of the three unchanged original rows', async () => {
  await assert.rejects(verify(capture, a, a), /CREDIT_SCOPE/)
})
test('any one old row is rejected, even with an unchanged logical key', async () => {
  for (const old of stable(a)) {
    await assert.rejects(
      verify(
        capture,
        stable(a),
        stable(b).map((r) => (r.id === old.id ? old : r))
      ),
      /Mixed branches/
    )
  }
})
test('retaining both sets fails on full-table size', async () => {
  await assert.rejects(verify(capture, a, a.concat(b)), /Unexpected table size/)
})
test('an export without block identity is inconclusive', async () => {
  const child = spawnSync(
    process.execPath,
    ['inclusion-check.mjs', 'observations/before.json', 'observations/no-block-control.json'],
    { encoding: 'utf8', timeout: 8000 }
  )
  assert.equal(child.status, 2)
  assert.match(child.stderr, /Cannot establish inclusion/)
})
test('both receipt log sequences and the underlying transaction fields match', async () => {
  const strip = ({ blockHash, blockTimestamp, ...x }) => x
  const first = capture.first.block.transactions[0],
    second = capture.canonical.block.transactions[0]
  assert.notEqual(first.blockHash, second.blockHash)
  assert.deepEqual(strip(first), strip(second))
  const s = await verify(capture, a, b)
  assert.equal(s.matchingReceiptLogs, 12)
})

test('matching omissions of state roots are not evidence of equality', async () => {
  const x = structuredClone(capture)
  for (const branch of [x.first, x.canonical]) delete branch.block.stateRoot
  await assert.rejects(verify(x, a, b), assert.AssertionError)
})

test('reject altered payloads and inconsistent transaction membership', async () => {
  for (const mutate of [
    (x) => {
      x.block.transactions[0].blockHash = capture.first.block.hash
    },
    (x) => {
      x.block.transactions[0].input = '0x'
    },
    (x) => {
      x.receipt.logs[0].data = '0x01'
    },
  ]) {
    const x = structuredClone(capture)
    mutate(x.canonical)
    await assert.rejects(verify(x, a, b), assert.AssertionError)
  }
})

test('a missing block hash cannot hide a stale table on the other branch', () => {
  for (const [file, expected] of [
    ['observations/after.json', 1],
    ['inclusion-capture.json', 64],
  ]) {
    const run = spawnSync(
      process.execPath,
      ['inclusion-check.mjs', file, 'observations/no-block-control.json'],
      { encoding: 'utf8', timeout: 8000 }
    )
    assert.equal(run.status, expected)
    if (expected === 1) assert.match(run.stderr, /BLOCK_MISMATCH/)
  }
})
