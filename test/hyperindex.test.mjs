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

test('one stale row, a duplicate or a changed field fails even at the expected count', () => {
  for (let i = 0; i < after.length; i++) {
    for (const replacement of [before[i], after[(i+1)%after.length], {...after[i], shares:'1'}]) {
      assert(!matches(after.with(i, replacement), 'after'))
    }
  }
})
