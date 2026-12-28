// SPDX-License-Identifier: Apache-2.0
// Fixture invariants for the same signed transaction in sibling blocks.
import assert from 'node:assert/strict'
import { reconcile } from '../../src/reconcile.mjs'
import { reconcileTable } from '../../src/table.mjs'
import { evidence, exportCredits, activePlan } from './verify.mjs'

function checkBranch(capture, branch, rows) {
  const { block, receipt } = branch
  assert.equal(block.transactions.length, 1)
  const tx = block.transactions[0]
  assert.equal(tx.blockHash, block.hash)
  assert.equal(tx.blockNumber, block.number)
  assert.equal(tx.hash, receipt.transactionHash)
  assert.equal(receipt.blockHash, block.hash)
  assert.equal(receipt.blockNumber, block.number)
  assert.equal(receipt.logs.length, 12)
  for (const log of receipt.logs) {
    assert.equal(log.blockHash, block.hash)
    assert.equal(log.transactionHash, tx.hash)
    assert.equal(log.blockNumber, block.number)
  }
  const { sample, checkpoints } = evidence(capture, branch)
  return reconcile(sample, { credits: exportCredits(rows, 3), checkpoints })
}
const content = (l) => l.map(({ address, topics, logIndex, data }) => ({ address, topics, logIndex, data }))
const sorted = (rows) => rows.toSorted((a, b) => a.logIndex - b.logIndex)
export async function verify(capture, before, after) {
  const { first: a, canonical: b, parent, tip } = capture
  for (const block of [parent, a.block, b.block, tip]) {
    assert.match(block.hash, /^0x[0-9a-f]{64}$/)
    assert.match(block.timestamp, /^0x[0-9a-f]+$/)
  }
  assert.equal(BigInt(a.block.number), BigInt(parent.number) + 1n)
  assert.equal(BigInt(tip.number), BigInt(b.block.number) + 1n)
  assert.equal(a.block.parentHash, parent.hash)
  assert.equal(b.block.parentHash, parent.hash)
  assert.equal(a.block.number, b.block.number)
  assert.equal(tip.parentHash, b.block.hash)
  assert.notEqual(a.block.hash, b.block.hash)
  assert.notEqual(a.block.timestamp, b.block.timestamp)
  assert.equal(a.block.baseFeePerGas, b.block.baseFeePerGas)
  assert.equal(a.receipt.effectiveGasPrice, b.receipt.effectiveGasPrice)
  for (const key of ['transactionsRoot', 'stateRoot', 'receiptsRoot']) {
    assert.match(a.block[key], /^0x[0-9a-f]{64}$/)
    assert.equal(a.block[key], b.block[key])
  }
  const transaction = ({ blockHash, blockTimestamp, ...rest }) => rest
  assert.deepEqual(transaction(a.block.transactions[0]), transaction(b.block.transactions[0]))
  assert.equal(a.receipt.transactionHash, b.receipt.transactionHash)
  assert.deepEqual(content(a.receipt.logs), content(b.receipt.logs))
  for (const field of ['before', 'after', 'intermediate', 'sharesBefore', 'sharesAfter'])
    assert.deepEqual(a[field], b[field])
  const original = checkBranch(capture, a, before)
  const replacement = checkBranch(capture, b, after)
  for (const r of [original, replacement]) {
    assert.equal(r.verdict, 'attributed', JSON.stringify(r.errors))
    assert.equal(r.checkpointsCompared, 2)
    assert.equal(r.creditsCompared, true)
    assert.deepEqual(
      r.claims.map((c) => c.logIndex),
      ['0x3', '0x7', '0xb']
    )
  }
  assert.deepEqual(original.claims, replacement.claims)
  const originalPlan = activePlan(capture, a)
  const replacementPlan = activePlan(capture, b)
  assert.equal(reconcileTable(originalPlan, before).verdict, 'match')
  assert.equal(reconcileTable(replacementPlan, after).verdict, 'match')
  const staleTable = reconcileTable(replacementPlan, before)
  assert.deepEqual(staleTable.errors.map(e => e.code), Array(3).fill('BLOCK_MISMATCH'))
  const pair = (rs) => sorted(rs).map((r) => r.transactionHash + ':' + r.logIndex)
  assert.deepEqual(pair(before), pair(after))
  assert.equal(after.filter((row) => row.blockHash === a.block.hash).length, 0)
  // A caller can keep the same key if the entry is updated correctly.
  // Snapshot A reused verbatim for B must fail only on the block identity.
  const stale = checkBranch(capture, b, before)
  assert.equal(stale.verdict, 'mismatch')
  assert.deepEqual(
    stale.errors.map((e) => [e.code, e.field]),
    [['CREDIT_SCOPE', 'blockHash']]
  )
  for (const row of before) {
    const mixed = after.map((r) => (r.logIndex === row.logIndex ? row : r))
    assert.throws(() => exportCredits(mixed), /Mixed branches/)
  }
  assert.throws(() => exportCredits(before.concat(after), 3), /Unexpected table size/)
  return {
    transactionHash: a.receipt.transactionHash,
    oldBlock: a.block.hash,
    newBlock: b.block.hash,
    height: Number(b.block.number),
    tableSizes: [before.length, after.length],
    sameTransactionAndIndexKeys: pair(after).length,
    matchingReceiptLogs: a.receipt.logs.length,
    oldBlockRowsRemaining: 0,
    checkpoints: [original.checkpointsCompared, replacement.checkpointsCompared],
    requestIds: replacement.claims.map((c) => c.requestId),
    staleExport: stale.errors,
    mixedExportsRejected: 3,
    combinedSixRowsRejected: true,
  }
}
