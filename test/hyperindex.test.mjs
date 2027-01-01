// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
