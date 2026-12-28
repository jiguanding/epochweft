// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { InputError, reconcile } from '../src/reconcile.mjs'

const load = name => JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url)))
const batch = () => load('plether')
const word = value => BigInt(value).toString(16).padStart(64, '0')
const encode = (assets, shares) => '0x' + word(assets) + word(shares)
const codes = report => report.errors.map(error => error.code)

test('a single Deposit covers two different prices without inventing a per-ID event', () => {
  const r = reconcile(load('altitude'))
  assert.equal(r.verdict, 'aggregate-only')
  assert.deepEqual(r.totals, {
    assetsDebited: '15000000', assetsReported: '15000000',
    sharesReceived: '14000000', sharesReported: '14000000'
  })
  assert.deepEqual(r.requestDebits, [
    { requestId: '1', assets: '10000000' }, { requestId: '3', assets: '5000000' }
  ])
  assert.deepEqual(r.claims, [])
})

test('count two claims, not two transfers plus six claim-related logs', () => {
  const r = reconcile(batch(), { credits: load('credits') })
  assert.equal(r.verdict, 'attributed')
  assert.equal(r.creditsCompared, true)
  assert.deepEqual(r.counts, { deposits: 2, async: 2, legacy: 2, ignored: 2 })
  assert.deepEqual(r.claims, load('credits').claims)
  assert.equal(r.totals.assetsReported, '60000000')
  assert.equal(r.totals.sharesReported, '60000000000')
})

test('the standard projection cannot distinguish two reverse-order executions', () => {
  for (const input of [load('tied'), batch()]) {
    const r = reconcile(input, { depositOnly: true })
    assert.equal(r.verdict, 'unresolved')
    assert.deepEqual(r.claims, [])
    assert.equal(r.totals.assetsDebited, r.totals.assetsReported)
  }
})

test('swapping only the two export IDs preserves totals and per-ID deltas but fails twice', () => {
  const r = reconcile(batch(), { credits: load('swapped-credits') })
  assert.equal(r.verdict, 'mismatch')
  assert.deepEqual(r.errors.map(e => [e.logIndex, e.field, e.expected, e.actual]), [
    ['0x3', 'requestId', '474872', '474871'], ['0x7', 'requestId', '474871', '474872']
  ])
  assert.deepEqual(r.claims, [])
  assert.equal(r.totals.assetsDebited, r.totals.assetsReported)
})

test('one request can have two partial claims with identical amounts', () => {
  const c = batch()
  c.receipt.logs[3].topics[3] = c.receipt.logs[7].topics[3]
  c.receipt.logs[2].topics[2] = c.receipt.logs[6].topics[2]
  c.positions[0].after = '40000000'
  c.positions[1].after = '100000000'
  const r = reconcile(c)
  assert.equal(r.verdict, 'attributed')
  assert.deepEqual(r.claims.map(x => x.requestId), ['474871', '474871'])
})

test('a zero-share acknowledgement remains a claim', () => {
  const c = batch()
  for (const log of c.receipt.logs.slice(1, 4)) log.data = encode(30000000, 0)
  c.receipt.logs.shift()
  c.sharesReceived = '30000000000'
  const r = reconcile(c)
  assert.equal(r.verdict, 'attributed')
  assert.equal(r.claims[0].shares, '0')
})

test('the log index orders occurrences even when the input array is reversed', () => {
  const c = batch()
  c.receipt.logs.reverse()
  const credits = load('credits')
  credits.claims.reverse()
  assert.deepEqual(reconcile(c, { credits }).claims, load('credits').claims)
})

test('intervening unrelated logs and gaps do not imply a new claim', () => {
  const c = batch()
  const other = structuredClone(c.receipt.logs[3])
  other.address = '0x' + 'd'.repeat(40)
  other.logIndex = '0x3'
  for (const [i, log] of c.receipt.logs.entries()) {
    if (i >= 3) log.logIndex = '0x' + (i + 12).toString(16)
  }
  c.receipt.logs.push(other)
  const r = reconcile(c)
  assert.equal(r.verdict, 'attributed')
  assert.deepEqual(r.claims.map(e => e.logIndex), ['0xf', '0x13'])
  assert.equal(r.counts.ignored, 3)
})

test('moving an async ID past the next claim conflicts with legacy order', () => {
  const c = batch()
  c.receipt.logs[3].logIndex = '0x10'
  const r = reconcile(c)
  assert.equal(r.verdict, 'mismatch')
  assert.deepEqual(codes(r), ['LEGACY_ORDER', 'LEGACY_ORDER'])
  assert.deepEqual(r.errors.map(e => [e.asyncLogIndex, e.logIndex]), [['0x7', '0x2'], ['0x10', '0x6']])
})

test('independent state catches internally consistent events debiting the wrong request', () => {
  const c = batch()
  c.positions[0].after = '60000000'
  c.positions[1].after = '80000000'
  const r = reconcile(c)
  assert.deepEqual(codes(r), ['REQUEST_ASSETS', 'REQUEST_ASSETS'])
  assert.equal(r.verdict, 'mismatch')
})

test('an imbalanced split across the two base logs fails even if the total is right', () => {
  const c = batch()
  c.receipt.logs[1].data = encode(20000000, 30000000000)
  c.receipt.logs[5].data = encode(40000000, 30000000000)
  const r = reconcile(c)
  assert.deepEqual(codes(r), ['DEPOSIT_COUNT', 'DEPOSIT_COUNT', 'DEPOSIT_COUNT'])
  assert.equal(r.verdict, 'mismatch')
})

test('no floating-point rounding at uint256 boundaries', () => {
  const c = batch()
  const max = (1n << 256n) - 1n
  c.receipt.logs = c.receipt.logs.slice(1, 4)
  for (const l of c.receipt.logs) l.data = encode(max, max)
  c.receipt.logs[1].topics[2] = c.receipt.logs[2].topics[3] = '0x' + word(max)
  c.positions = [{ requestId: String(max), before: String(max), after: '0' }]
  c.sharesReceived = String(max)
  const r = reconcile(c)
  assert.equal(r.verdict, 'attributed')
  assert.equal(r.claims[0].assets, String(max))
  assert.equal(r.claims[0].requestId, String(max))
  c.positions[0].before = String(max + 1n)
  assert.throws(() => reconcile(c), InputError)
})

test('the export must identify the same transaction and block, even across a reorg', () => {
  for (const k of ['blockHash', 'transactionHash', 'controller', 'receiver', 'vault', 'chainId']) {
    const credits = load('credits')
    credits[k] = k === 'chainId' ? '2' : '0x' + 'e'.repeat(credits[k].length - 2)
    assert.deepEqual(codes(reconcile(batch(), { credits })), ['CREDIT_SCOPE'])
  }
})

test('a duplicate credit cannot replace a missing one', () => {
  const credits = load('credits')
  credits.claims[1] = credits.claims[0]
  const r = reconcile(batch(), { credits })
  assert.deepEqual(codes(r), ['DUPLICATE_CREDIT', 'MISSING_CREDIT'])
})
