// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { InputError, reconcile } from 'epochweft'
import { reconcileTable } from 'epochweft/table'

const read = (name) => JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url)))
const observed = () => ({
  sample: read('rounded'),
  checkpoints: read('rounded-checkpoints'),
  credits: read('rounded-credits'),
})
const word = (n) => BigInt(n).toString(16).padStart(64, '0')
const asPlan = ({ sample, checkpoints }) => ({
  version: 1,
  chainId: sample.chainId,
  vault: sample.vault,
  windows: [{ sample, checkpoints }],
})
const rows = ({ claims, ...scope }) => claims.map((c) => ({ ...scope, ...c }))

test('a delegate collects rounded payouts while returning to the same request', () => {
  const { sample, checkpoints, credits } = observed()
  sample.receipt.logs.reverse()
  const r = reconcile(sample, { checkpoints, credits })
  assert.equal(r.verdict, 'attributed')
  assert.deepEqual(
    r.claims.map((c) => [c.requestId, c.shares]),
    [
      ['9', '3'],
      ['7', '6'],
      ['9', '3'],
    ]
  )
  assert.equal(r.receiverCheckpointsCompared, 2)
  assert.equal(r.totals.sharesReported, '12')
  assert.equal(reconcileTable(asPlan({ sample, checkpoints }), rows(credits)).verdict, 'match')
})

test('shifting one share between two occurrences preserves every request total but fails both reads', () => {
  const entry = observed()
  const { sample, checkpoints, credits } = entry
  for (const [idx, shares] of [
    [0, '4'],
    [2, '2'],
  ]) {
    // Change the input copy consistently, even the transfer and credit rows.
    const [transfer, deposit] = sample.receipt.logs.slice(idx * 3)
    transfer.data = '0x' + word(shares)
    deposit.data = deposit.data.slice(0, -64) + word(shares)
    credits.claims[idx].shares = shares
  }
  const balancesOnly = structuredClone(checkpoints)
  delete balancesOnly.receiverSharesBefore
  delete balancesOnly.receiverSharesAfter
  balancesOnly.checkpoints.forEach((p) => delete p.receiverShares)
  const weak = reconcile(sample, { credits, checkpoints: balancesOnly })
  assert.equal(weak.verdict, 'attributed')
  assert.equal(weak.receiverCheckpointsCompared, 0)
  assert.equal(weak.checkpointsCompared, 2)
  const r = reconcile(sample, { credits, checkpoints })
  assert.equal(r.verdict, 'mismatch')
  assert.deepEqual(r.claims, [])
  assert.deepEqual(
    r.errors.map((e) => [e.code, e.afterClaims, e.markerLogIndex, e.expected, e.actual]),
    [
      ['CHECKPOINT_RECEIVER_SHARES', 1, '0x2', '15', '14'],
      ['CHECKPOINT_RECEIVER_SHARES', 2, '0x5', '21', '20'],
    ]
  )
  const t = reconcileTable(asPlan(entry), rows(credits))
  assert.equal(t.verdict, 'mismatch')
  assert.equal(t.errors[0].firstError.code, 'CHECKPOINT_RECEIVER_SHARES')
})

test('check the initial and final share readings independently of intermediate balances', () => {
  const { sample, checkpoints } = observed()
  checkpoints.receiverSharesAfter = '22'
  const r = reconcile(sample, { checkpoints })
  assert.equal(r.verdict, 'mismatch')
  assert.deepEqual(r.errors, [{ code: 'RECEIVER_SHARES_AFTER', expected: '23', actual: '22' }])
  for (const alter of [
    (c) => delete c.receiverSharesAfter,
    (c) => delete c.receiverSharesBefore,
    (c) => delete c.checkpoints[0].receiverShares,
    (c) => {
      c.checkpoints[1].receiverShares = 20
    },
    (c) => {
      c.receiverSharesAfter = '02'
    },
    (c) => {
      c.receiverSharesBefore = String(1n << 256n)
    },
  ]) {
    const { checkpoints: c } = observed()
    alter(c)
    assert.throws(() => reconcile(sample, { checkpoints: c }), InputError)
  }
})

test('an async profile uses the correct log location and preserves large exact balances', () => {
  const sample = read('plether'),
    checkpoints = read('plether-checkpoints')
  const base = 1n << 190n
  checkpoints.receiverSharesBefore = String(base)
  checkpoints.receiverSharesAfter = String(base + 60000000000n)
  checkpoints.checkpoints[0].receiverShares = String(base + 30000000000n)
  assert.equal(reconcile(sample, { checkpoints }).verdict, 'attributed')
  checkpoints.checkpoints[0].receiverShares = String(base + 30000000001n)
  const r = reconcile(sample, { checkpoints })
  assert.equal(r.verdict, 'mismatch')
  assert.equal(r.errors[0].asyncLogIndex, '0x3')
  assert.equal(r.errors[0].expected, String(base + 30000000000n))
})
