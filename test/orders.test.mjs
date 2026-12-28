// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { checkMatrix } from '../interop/rounding/check-matrix.mjs'
import { load } from '../src/read-json.mjs'

const matrix = await load('interop/rounding/schedules.json')

test('all five-call schedules distinguish their own readings from the 29 alternatives', () => {
  const r = checkMatrix(matrix)
  assert.deepEqual([r.schedules, r.matched, r.contradictions], [30, 30, 870])
  assert.deepEqual(
    r.omitted.map((t) => t.indistinguishablePairs),
    [12, 12, 12, 12]
  )
  // Independently group histories by the remaining observations. Each collision
  // means those two orders agree until the missing read and converge afterwards.
  for (const { afterClaims, indistinguishablePairs } of r.omitted) {
    const seen = new Map()
    let pairs = 0
    for (const { points } of matrix.cases) {
      const key = JSON.stringify(points.toSpliced(afterClaims - 1, 1))
      pairs += seen.get(key) ?? 0
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
    assert.equal(pairs, indistinguishablePairs)
  }
})

test('reject a repeated schedule, altered emitter payload or altered getter result', () => {
  for (const edit of [
    (m) => {
      m.cases[1] = m.cases[0]
    },
    (m) => {
      m.logs[0].data = '0x'
    },
    (m) => {
      m.cases[0].points[0][0] = '14'
    },
  ]) {
    const changed = structuredClone(matrix)
    edit(changed)
    assert.throws(() => checkMatrix(changed), assert.AssertionError)
  }
})
