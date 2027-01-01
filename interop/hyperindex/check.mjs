// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
const compare = (a, b) =>
  a.chainId - b.chainId ||
  a.blockHash.localeCompare(b.blockHash) ||
  a.logIndex - b.logIndex
export function expected(phase) {
  return JSON.parse(
    readFileSync(new URL('../ponder/observations/' + phase + '.json', import.meta.url)),
  ).sort(compare)
}
function sameTable(rows, reference) {
  return isDeepStrictEqual([...rows].sort(compare), reference)
}

export function matches(rows, phase) {
  return sameTable(rows, expected(phase))
}

// Only the six distinct rows of this fixture. Each bit selects one row.
function checkSubsets(combined, replacement) {
  assert.equal(combined.length, 6)
  const reference = expected('after')
  const tested = 2 ** combined.length
  let filteredPasses = 0
  let fullPasses = 0
  let staleTablesAcceptedByFilter = 0
  for (let mask = 0; mask < tested; mask++) {
    const rows = combined.filter((_, index) => mask & (1 << index))
    const current = rows.filter(row => row.blockHash === replacement)
    const filtered = sameTable(current, reference)
    const full = sameTable(rows, reference)

    // Both snapshots have already been verified against the independent exports.
    assert.equal(filtered, current.length === 3, `filtered subset ${mask}`)
    assert.equal(full, current.length === 3 && rows.length === 3, `full subset ${mask}`)
    if (filtered) filteredPasses++
    if (full) fullPasses++
    if (filtered && !full) staleTablesAcceptedByFilter++
  }
  return { tested, filteredPasses, fullPasses, staleTablesAcceptedByFilter }
}

export function verify(before, after) {
  for (const [rows, phase] of [
    [before, 'before'],
    [after, 'after'],
  ]) {
    assert.deepEqual([...rows].sort(compare), expected(phase))
    for (const row of rows)
      assert.equal(row.id, [row.chainId, row.blockHash, row.logIndex].join('/'))
  }
  const oldHash = before[0].blockHash,
    replacement = after[0].blockHash
  assert.notEqual(oldHash, replacement)
  const stable = ({ id, blockHash, ...others }) => others
  const byIndex = (a) => [...a].sort((x, y) => x.logIndex - y.logIndex)
  assert.deepEqual(byIndex(before).map(stable), byIndex(after).map(stable))
  const combined = [...before, ...after]
  const filtered = combined.filter((row) => row.blockHash === replacement)
  assert(matches(filtered, 'after'))
  assert(!matches(combined, 'after'))
  assert.equal(new Set(combined.map((row) => row.id)).size, 6)
  assert.equal(
    new Set(
      combined.map((row) =>
        [row.chainId, row.transactionHash, row.logIndex].join('/'),
      ),
    ).size,
    3,
  )
  for (const old of before) {
    assert(
      !matches(
        after.map((r) => (r.logIndex === old.logIndex ? old : r)),
        'after',
      ),
    )
  }
  return {
    before: before.length,
    after: after.length,
    stale: after.filter((row) => row.blockHash === oldHash).length,
    logIndices: byIndex(after).map((r) => r.logIndex),
    transaction: after[0].transactionHash,
    oldHash,
    replacement,
    control: {
      subsets: checkSubsets(combined, replacement),
      combinedRows: combined.length,
      filteredMatches: filtered.length,
      wholeTableRejected: true,
      staleSubstitutionsRejected: before.length,
    },
  }
}
