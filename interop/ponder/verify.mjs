// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { reconcileTable } from '../../src/table.mjs'
import { reconcile } from '../../src/reconcile.mjs'

// The state observations were read from getters on each branch. The checker
// receives the raw receipt independently of the rows exported by the indexer.
export function evidence(capture, branch) {
  const { chainId, holder, ids, vault } = capture
  const { receipt, before, after, sharesBefore, sharesAfter, intermediate } = branch
  const scope = {
    chainId: String(chainId),
    blockHash: receipt.blockHash,
    transactionHash: receipt.transactionHash,
    vault,
    controller: holder,
    receiver: holder
  }
  return {
    sample: {
      version: 1,
      profile: 'plether',
      ...scope,
      receipt,
      positions: ids.map((requestId, i) => ({ requestId, before: before[i], after: after[i] })),
      sharesReceived: String(BigInt(sharesAfter) - BigInt(sharesBefore))
    },
    checkpoints: {
      ...scope,
      checkpoints: intermediate.map((group, i) => ({
        afterClaims: i + 1,
        balances: ids.map((requestId, j) => ({ requestId, claimable: group[j] }))
      }))
    }
  }
}

export function activePlan(capture, branch) {
  const window = evidence(capture, branch)
  if (!branch.intermediate.length) delete window.checkpoints
  return { version: 1, chainId: String(capture.chainId), vault: capture.vault, windows: [window] }
}

export function exportCredits(rows, expectedLength) {
  assert.ok(rows.length > 0, 'Expected a nonempty export')
  if (expectedLength !== undefined) assert.equal(rows.length, expectedLength, 'Unexpected table size')
  const identity = (row) => ({
    chainId: String(row.chainId),
    blockHash: row.blockHash.toLowerCase(),
    transactionHash: row.transactionHash.toLowerCase(),
    vault: row.vault.toLowerCase(),
    controller: row.controller.toLowerCase(),
    receiver: row.receiver.toLowerCase()
  })
  const scope = identity(rows[0])
  const claims = rows
    .toSorted((a, b) => a.logIndex - b.logIndex)
    .map((row) => {
      assert.deepEqual(identity(row), scope, 'Mixed branches or claim scopes in the table')
      assert.ok(Number.isSafeInteger(row.logIndex) && row.logIndex >= 0)
      return {
        logIndex: '0x' + row.logIndex.toString(16),
        requestId: row.requestId,
        assets: row.assets,
        shares: row.shares
      }
    })
  return { ...scope, claims }
}

export async function verify(capture, beforeRows, afterRows) {
  const { first, canonical, parent, tip } = capture
  assert.equal(first.block.parentHash, parent.hash)
  assert.equal(canonical.block.parentHash, parent.hash)
  assert.equal(first.block.number, canonical.block.number)
  assert.notEqual(first.block.hash, canonical.block.hash)
  assert.equal(tip.parentHash, canonical.block.hash)
  assert.deepEqual(first.before, canonical.before)
  assert.deepEqual(first.after, canonical.after)
  assert.notDeepEqual(first.intermediate[0], canonical.intermediate[0])
  const fixture = JSON.parse(await readFile(new URL('../../examples/revisit.json', import.meta.url)))
  const projection = (logs) =>
    logs.map(({ address, topics, data, logIndex }) => ({ address, topics, data, logIndex }))
  assert.deepEqual(projection(canonical.receipt.logs), projection(fixture.receipt.logs))
  const a = exportCredits(beforeRows, 3)
  const b = exportCredits(afterRows, 3)
  const reports = []
  for (const [branch, credits] of [
    [first, a],
    [canonical, b]
  ]) {
    assert.equal(branch.block.hash, branch.receipt.blockHash)
    assert.equal(branch.block.transactions.length, 1)
    assert.equal(branch.block.transactions[0].hash, branch.receipt.transactionHash)
    const { sample, checkpoints } = evidence(capture, branch)
    const result = reconcile(sample, { credits, checkpoints })
    assert.equal(result.verdict, 'attributed', JSON.stringify(result.errors))
    assert.equal(result.checkpointsCompared, 2)
    reports.push(result)
  }
  for (const [branch, rows] of [[first, beforeRows], [canonical, afterRows]]) {
    const table = reconcileTable(activePlan(capture, branch), rows)
    assert.equal(table.verdict, 'match', JSON.stringify(table.errors))
  }
  assert.deepEqual(reports[0].totals, reports[1].totals)
  const { sample, checkpoints } = evidence(capture, canonical)
  const stale = reconcile(sample, { credits: a, checkpoints })
  assert.equal(stale.verdict, 'mismatch')
  assert.deepEqual(
    stale.errors.filter((e) => e.code === 'CREDIT_SCOPE').map((e) => e.field),
    ['blockHash', 'transactionHash']
  )
  // Relabel the stale export with the new block/transaction. Its totals and
  // per-request sums still agree. Only the two occurrence-level comparisons fail.
  const retagged = reconcile(sample, { credits: { ...b, claims: a.claims }, checkpoints })
  assert.equal(retagged.verdict, 'mismatch')
  assert.deepEqual(
    retagged.errors.map((e) => [e.code, e.field, e.logIndex]),
    [
      ['CREDIT_FIELD', 'requestId', '0x3'],
      ['CREDIT_FIELD', 'requestId', '0x7']
    ]
  )
  assert.throws(() => exportCredits([...beforeRows, ...afterRows], 3), /Unexpected table size/)
  // The third occurrence has identical ID, log index and amounts. Retaining
  // that one orphan row still gives three rows with all the right values.
  const last = (rows) => rows.find((r) => r.logIndex === 11)
  assert.deepEqual(a.claims[2], b.claims[2])
  const mixed = afterRows.map((row) => (row === last(afterRows) ? last(beforeRows) : row))
  assert.throws(() => exportCredits(mixed), /Mixed branches/)
  return {
    original: reports[0],
    replacement: reports[1],
    staleErrors: stale.errors,
    relabeledErrors: retagged.errors
  }
}
