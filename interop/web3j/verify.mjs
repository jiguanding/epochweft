// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readReceipt } from '../../src/receipt.mjs'
import { reconcile } from '../../src/reconcile.mjs'
import { verify as verifyInclusion } from '../ponder/inclusion-verify.mjs'
import { verify } from '../ponder/verify.mjs'

const read = (file) => JSON.parse(readFileSync(new URL(file + '.json', import.meta.url), 'utf8'))
for (const name of ['plether', 'revisit', 'compact', 'rounded']) {
  const sample = read('../../examples/' + name)
  const credits = read('./build/exports/' + name)
  const checkpoints = name === 'compact' ? undefined : read('../../examples/' + name + '-checkpoints')
  const reference = name === 'plether' ? 'credits' : name + '-credits'
  assert.deepEqual(credits, read('../../examples/' + reference))
  const verified = reconcile(sample, { credits, checkpoints })
  assert.equal(verified.verdict, 'attributed')
  assert.equal(verified.checkpointsCompared, checkpoints ? credits.claims.length - 1 : 0)
  if (name === 'rounded') assert.equal(verified.receiverCheckpointsCompared, 2)

  // A credit-only swap preserves totals and per-request asset amounts.
  const [a, b] = credits.claims
  ;[a.requestId, b.requestId] = [b.requestId, a.requestId]
  const swapped = reconcile(sample, { credits, checkpoints })
  assert.equal(swapped.verdict, 'mismatch')
  assert.deepEqual(
    swapped.errors.map((e) => [e.code, e.logIndex, e.field]),
    [
      ['CREDIT_FIELD', a.logIndex, 'requestId'],
      ['CREDIT_FIELD', b.logIndex, 'requestId'],
    ]
  )
  console.log(name + ': matched ' + verified.claims.length + ' Web3j rows, rejected both swapped IDs')
}

// A standard Deposit projection cannot assign a per-request credit. Compare
// every occurrence independently and check that neither decoder invents IDs.
for (const name of ['altitude', 'centrifuge', 'zero-id', 'mixed-ids', 'tied']) {
  const sample = read('../../examples/' + name)
  const { deposits, ...scope } = read('./build/exports/' + name)
  const result = reconcile(sample)
  assert.deepEqual(scope, result.scope)
  assert.deepEqual(result.claims, [])
  const raw = readReceipt(sample.receipt, result.scope, 'deposit')
  assert.deepEqual(
    deposits,
    raw.deposits.map(({ logIndex, assets, shares }) => ({
      logIndex,
      assets: String(assets),
      shares: String(shares),
    }))
  )
  assert.equal(
    deposits.reduce((n, row) => n + BigInt(row.assets), 0n),
    BigInt(result.totals.assetsDebited)
  )
  assert.equal(
    deposits.reduce((n, row) => n + BigInt(row.shares), 0n),
    BigInt(result.totals.sharesReceived)
  )
  console.log(name, 'matched deposit occurrences without inferred IDs', deposits.length)
}

// This step decodes both branches without starting Ponder or reading its exports.
function toRows(credits) {
  const { claims, ...scope } = credits
  return claims.map((c) => ({ ...scope, ...c, logIndex: Number(BigInt(c.logIndex)) }))
}

const capture = read('../ponder/capture')
await verify(capture, toRows(read('./build/exports/before')), toRows(read('./build/exports/after')))
console.log('Checked three Web3j rows on each branch against the captured receipts and state.')

const inclusion = read('../ponder/inclusion-capture')
await verifyInclusion(
  inclusion,
  toRows(read('./build/exports/inclusion-before')),
  toRows(read('./build/exports/inclusion-after'))
)
console.log('Web3j re-inclusion kept the same transaction and indices and updated all three block hashes.')
