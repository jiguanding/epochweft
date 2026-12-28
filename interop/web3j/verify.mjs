// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { reconcile } from '../../src/reconcile.mjs'
import { verify as verifyInclusion } from '../ponder/inclusion-verify.mjs'
import { verify } from '../ponder/verify.mjs'

const read = file => JSON.parse(readFileSync(new URL(file + '.json', import.meta.url), 'utf8'))
for (const name of ['plether', 'revisit']) {
  const sample = read('../../examples/' + name)
  const credits = read('./build/exports/' + name)
  const checkpoints = read('../../examples/' + name + '-checkpoints')
  const reference = name === 'plether' ? 'credits' : 'revisit-credits'
  assert.deepEqual(credits, read('../../examples/' + reference))
  const verified = reconcile(sample, { credits, checkpoints })
  assert.equal(verified.verdict, 'attributed')
  assert.equal(verified.checkpointsCompared, credits.claims.length - 1)

  // Swapping two equally sized claims leaves totals and per-request amounts unchanged.
  const [a, b] = credits.claims
  ;[a.requestId, b.requestId] = [b.requestId, a.requestId]
  const swapped = reconcile(sample, { credits, checkpoints })
  assert.equal(swapped.verdict, 'mismatch')
  assert.deepEqual(swapped.errors.map(e => [e.code, e.logIndex, e.field]), [
    ['CREDIT_FIELD', a.logIndex, 'requestId'], ['CREDIT_FIELD', b.logIndex, 'requestId']
  ])
  console.log(name + ': matched ' + verified.claims.length + ' Web3j rows, rejected both swapped IDs')
}

// This step decodes both branches without starting Ponder or reading its exports.
function toRows(credits) {
  const { claims, ...scope } = credits
  return claims.map(c => ({ ...scope, ...c, logIndex: Number(BigInt(c.logIndex)) }))
}

const capture = read('../ponder/capture')
await verify(capture, toRows(read('./build/exports/before')), toRows(read('./build/exports/after')))
console.log('Checked three Web3j rows on each branch against the captured receipts and state.')

const inclusion = read('../ponder/inclusion-capture')
await verifyInclusion(inclusion, toRows(read('./build/exports/inclusion-before')),
  toRows(read('./build/exports/inclusion-after')))
console.log('Web3j re-inclusion kept the same transaction and indices and updated all three block hashes.')
