// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { recording, replay } from '../interop/naryo/stream.mjs'

const observed = await recording()

test('preserve three replacements on delayed invalidation and retire three missing events', () => {
  const { replaced, missing, control, events } = replay(observed)
  assert.deepEqual([replaced.counts.active, replaced.counts.invalidated], [3, 3])
  assert.deepEqual([missing.counts.active, missing.counts.invalidated], [0, 3])
  assert.deepEqual(
    control.errors.map((e) => e.logIndex),
    ['0x3', '0x7', '0xb']
  )
  assert.deepEqual(
    events.map((e) => e.status),
    ['UNCONFIRMED', 'CONFIRMED', 'INVALIDATED'].flatMap((s) => Array(3).fill(s))
  )
})

test('verify trigger outputs before joining any observed payloads', () => {
  const lines = observed.tsv.trim().split('\n')
  for (const changed of [
    lines.slice(1),
    lines.concat(lines[0]),
    lines.with(1, lines[0]),
    lines.with(0, lines[3]),
    lines.with(0, lines[0].replace('\t3\tCONFIRMED', '\t5\tCONFIRMED')),
    lines.with(0, lines[0].replace(observed.after[0].blockHash, observed.before[0].blockHash)),
    lines.with(0, lines[0].replace(/:3$/, ':7')),
    lines.with(7, lines[7].replace('missing', 'replaced')),
  ]) {
    assert.throws(() => replay({ ...observed, tsv: changed.join('\n') }), assert.AssertionError)
  }
  assert.equal(
    replay({ ...observed, tsv: lines.toSpliced(0, 3, ...lines.slice(0, 3).reverse()).join('\n') }).replaced
      .verdict,
    'match'
  )
})
