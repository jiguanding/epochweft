// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { load } from '../../src/read-json.mjs'
import { reconcileTable } from '../../src/table.mjs'
import { activePlan } from '../ponder/verify.mjs'
import { verify } from '../ponder/inclusion-verify.mjs'

const read = (name) => load(new URL('../ponder/' + name + '.json', import.meta.url))
const key = (row) => row.transactionHash + ':' + row.logIndex
const id = (row) => row.blockHash + '/' + key(row)

export async function recording() {
  const [capture, before, after, tsv] = await Promise.all([
    read('inclusion-capture'),
    read('observations/before'),
    read('observations/after'),
    readFile(new URL('dispatches.tsv', import.meta.url), 'utf8'),
  ])
  await verify(capture, before, after)
  return { capture, before, after, tsv }
}

// The Java trace only supplies status, inclusion identity, tick and getKey().
// A match on all three identity fields is required before joining the payload.
export function replay({ capture, before, after, tsv }) {
  const plan = activePlan(capture, capture.canonical)
  const empty = { ...plan, windows: [], expectEmpty: true }
  const first = Number(capture.tip.number)
  const expected = [
    ['replaced', first, 'CONFIRMED', after],
    ['replaced', first + 2, 'INVALIDATED', before],
    ['missing', first + 2, 'INVALIDATED', before],
  ]
  const input = tsv.trimEnd().split(/\r?\n/)
  const deliveries = { replaced: [], missing: [] }
  for (const [scenario, height, status, rows] of expected) {
    const pending = new Map(rows.map((r) => [id(r), r]))
    for (let i = 0; i < rows.length; i++) {
      const fields = input.shift()?.split('\t')
      assert.equal(fields?.length, 7, 'Expected seven dispatch columns')
      const [name, tick, state, transactionHash, logIndex, blockHash, eventKey] = fields
      assert.deepEqual([name, tick, state], [scenario, String(height), status])
      const identity = { transactionHash, logIndex, blockHash }
      assert.equal(eventKey, key(identity))
      const row = pending.get(id(identity))
      assert.ok(row, 'Unknown or repeated block inclusion')
      pending.delete(id(identity))
      deliveries[name].push({ ...row, status })
    }
    assert.equal(pending.size, 0)
  }
  assert.equal(input.length, 0, 'Unexpected dispatch')
  const seed = before.map((row) => ({ ...row, status: 'UNCONFIRMED' }))
  const events = seed.concat(deliveries.replaced)
  const replaced = reconcileTable(plan, events, { deliveries: true })
  const missing = reconcileTable(empty, seed.concat(deliveries.missing), { deliveries: true })
  // Deliberately discard the block identity when deleting. This consumer
  // belongs to the test harness, never to the Java code under observation.
  const naive = new Map()
  for (const { status, ...row } of events) {
    if (status === 'INVALIDATED') naive.delete(key(row))
    else naive.set(key(row), row)
  }
  const control = reconcileTable(plan, [...naive.values()])
  assert.equal(replaced.verdict, 'match')
  assert.equal(missing.verdict, 'match')
  assert.deepEqual(
    control.errors.map((e) => e.code),
    Array(3).fill('MISSING_ROW')
  )
  return { events, replaced, missing, control }
}
