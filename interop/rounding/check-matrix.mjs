// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { reconcile } from '../../src/reconcile.mjs'

const word = (id) => '0x' + BigInt(id).toString(16).padStart(64, '0')

// All calls execute in fresh local VMs with identical addresses and terms.
// Store the common log fields once. Each full log array must match its own
// digest computed at capture time, before any compression or comparison.
function expand(matrix, observation) {
  const { vault, controller, receiver, ids, opening } = matrix
  const { order, points, digest } = observation
  assert.deepEqual(
    order.toSorted((a, b) => Number(a) - Number(b)),
    ['7', '7', '9', '9', '11']
  )
  const logs = structuredClone(matrix.logs)
  assert.equal(logs.length, 15)
  for (const [i, id] of order.entries()) logs[3 * i + 2].topics[1] = word(id)
  assert.equal(createHash('sha256').update(JSON.stringify(logs)).digest('hex'), digest, 'log digest')
  assert.equal(points.length, 5)
  assert.deepEqual(points.at(-1), ['10', '10', '15', '25'])
  // A shared synthetic scope keeps the experiment about the order alone.
  const scope = {
    chainId: '31337',
    blockHash: word(54),
    transactionHash: word(55),
    vault,
    controller,
    receiver,
  }
  const sample = {
    version: 1,
    profile: 'compact',
    chainId: scope.chainId,
    vault,
    controller,
    receiver,
    sharesReceived: '25',
    positions: ids.map((requestId, i) => ({ requestId, before: opening[i], after: points.at(-1)[i] })),
    receipt: { status: '0x1', blockHash: scope.blockHash, transactionHash: scope.transactionHash, logs },
  }
  const checkpoints = {
    ...scope,
    receiverSharesBefore: opening[3],
    receiverSharesAfter: points.at(-1)[3],
    checkpoints: points
      .slice(0, 4)
      .map((row, i) => ({
        afterClaims: i + 1,
        receiverShares: row[3],
        balances: ids.map((requestId, j) => ({ requestId, claimable: row[j] })),
      })),
  }
  // This credit control uses the call schedule, never the observed event IDs.
  const credits = {
    ...scope,
    claims: order.map((requestId, i) => ({
      requestId,
      assets: '5',
      shares: '5',
      logIndex: logs[3 * i + 2].logIndex,
    })),
  }
  assert.equal(reconcile(sample, { credits }).verdict, 'attributed')
  assert.equal(reconcile(sample, { depositOnly: true }).verdict, 'unresolved')
  return { sample, credits, checkpoints, points, order }
}

export function checkMatrix(matrix) {
  assert.deepEqual(matrix.ids, ['7', '9', '11'])
  assert.deepEqual(matrix.opening, ['20', '20', '20', '0'])
  assert.equal(matrix.cases.length, 30)
  assert.equal(new Set(matrix.cases.map((c) => c.order.join('/'))).size, 30)
  const runs = matrix.cases.map((c) => expand(matrix, c))
  const omitted = Array.from({ length: 4 }, (_, i) => ({ afterClaims: i + 1, indistinguishablePairs: 0 }))
  let matched = 0,
    contradictions = 0
  for (const [i, a] of runs.entries()) {
    for (const [j, b] of runs.entries()) {
      const report = reconcile(a.sample, { credits: a.credits, checkpoints: b.checkpoints })
      if (i === j) {
        assert.equal(report.verdict, 'attributed')
        assert.equal(report.receiverCheckpointsCompared, 4)
        matched++
        continue
      }
      assert.equal(report.verdict, 'mismatch')
      assert.ok(report.errors.every((e) => e.code === 'CHECKPOINT_BALANCE'))
      const differences = []
      const boundaries = []
      for (let step = 0; step < 4; step++) {
        const size = differences.length
        for (const [k, id] of matrix.ids.entries()) {
          const x = a.points[step][k],
            y = b.points[step][k]
          if (x !== y) differences.push([step + 1, id, x, y])
        }
        if (differences.length > size) boundaries.push(step)
      }
      assert.deepEqual(
        report.errors.map((e) => [e.afterClaims, e.requestId, e.expected, e.actual]),
        differences
      )
      assert.equal(
        boundaries[0],
        a.order.findIndex((x, k) => b.order[k] !== x)
      )
      if (i < j && boundaries.length === 1) {
        const group = omitted[boundaries[0]]
        group.indistinguishablePairs++
        group.example ??= [a.order, b.order]
      }
      contradictions++
    }
  }
  return { schedules: runs.length, matched, contradictions, omitted }
}
