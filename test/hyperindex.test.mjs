// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readReceipt } from '../src/receipt.mjs'
import { storeClaim } from '../interop/hyperindex/src/store-claim.mjs'
import { matches, verify } from '../interop/hyperindex/check.mjs'

const load = (name) => JSON.parse(readFileSync(new URL(
  '../interop/hyperindex/observations/' + name + '.json', import.meta.url
)))
const before = load('before')
const after = load('after')

test('HyperIndex snapshots match both Ponder exports independent of order', () => {
  const observed = verify([...before].reverse(), [...after].reverse())
  const report = load('result')
  for (const [key, value] of Object.entries(observed)) assert.deepEqual(value, report[key])
  assert.deepEqual(observed.logIndices, [3, 7, 11])
  assert.equal(observed.stale, 0)
  assert.deepEqual(report.rollback.deleted, before.map(row => row.id))
})

test('a replacement-only query hides all three stale claims', () => {
  const mixed = [...before, ...after]
  assert.equal(mixed.length, 6)
  assert(matches(mixed.filter(r => r.blockHash === after[0].blockHash), 'after'))
  assert(!matches(mixed, 'after'))
})

test('only the complete replacement snapshot passes out of all 64 subsets', () => {
  // Permute the two snapshots independently.
  const result = verify([before[2], before[0], before[1]], [after[1], after[2], after[0]])
  assert.deepEqual(result.control.subsets, {
    tested: 64,
    filteredPasses: 8,
    fullPasses: 1,
    staleTablesAcceptedByFilter: 7,
  })
})

test('one stale row, a duplicate or a changed field fails even at the expected count', () => {
  for (let i = 0; i < after.length; i++) {
    for (const replacement of [before[i], after[(i+1)%after.length], {...after[i], shares:'1'}]) {
      assert(!matches(after.with(i, replacement), 'after'))
    }
  }
})

test('the Claim handler keeps two claims for one request and all six block inclusions', async () => {
  const capture = JSON.parse(readFileSync(new URL(
    '../interop/ponder/inclusion-capture.json', import.meta.url
  )))
  // Keep both branches in memory deliberately. This tests identity, not rollback.
  const byRequest = new Map()
  const byTransactionLog = new Map()
  const byInclusion = new Map()
  const context = {
    Claim: {
      set(row) {
        byRequest.set(row.requestId, row)
        byTransactionLog.set([row.transactionHash, row.logIndex].join('/'), row)
        byInclusion.set(row.id, row)
      },
    },
  }

  const branches = [
    [capture.first.receipt, before],
    [capture.canonical.receipt, after],
  ]
  const allRows = []
  for (const [receipt, snapshot] of branches) {
    const details = readReceipt(receipt, { ...receipt, vault: capture.vault }, 'plether').details
    assert.deepEqual(details.map(d => [Number(d.logIndex), d.requestId]), [
      [3, '474872'], [7, '474871'], [11, '474872'],
    ])
    for (const d of details) {
      const event = {
        chainId: Number(capture.chainId),
        block: { hash: receipt.blockHash },
        transaction: { hash: receipt.transactionHash },
        srcAddress: capture.vault,
        logIndex: Number(d.logIndex),
        params: { ...d, epochId: BigInt(d.requestId) },
      }
      await storeClaim({ event, context })
    }
    assert.equal(byRequest.size, 2)
    assert.equal(byRequest.get('474872').logIndex, 11)
    assert.equal(byTransactionLog.size, 3)
    assert.deepEqual([...byTransactionLog.values()], snapshot)
    allRows.push(...snapshot)
    assert.deepEqual([...byInclusion.values()], allRows)
  }
  assert.equal(byInclusion.size, 6)
})
