// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { reconcile, InputError } from '../src/reconcile.mjs'

const load = name => JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url)))
const batch = () => load('plether')
const foreign = '0x' + 'f'.repeat(40)
const hash = '0x' + 'e'.repeat(64)

const malformed = [
  ['wrong version', c => { c.version = '1' }],
  ['unknown profile', c => { c.profile = 'auto' }],
  ['unsafe numeric request ID', c => { c.positions[0].requestId = 9007199254740992 }],
  ['noncanonical amount', c => { c.sharesReceived = '01' }],
  ['negative amount', c => { c.positions[0].after = '-1' }],
  ['missing snapshot', c => { c.positions = [] }],
  ['duplicate request', c => { c.positions.push(c.positions[0]) }],
  ['increased claimable balance', c => { c.positions[0].before = '0' }],
  ['failed receipt', (c, r) => { r.status = '0x0' }],
  ['removed log', (c, r) => { r.logs[0].removed = true }],
  ['mixed transactions', (c, r) => { r.logs[1].transactionHash = hash }],
  ['mixed blocks', (c, r) => { r.logs[1].blockHash = hash }],
  ['duplicate log index across emitters', (c, r) => {
    r.logs.push({ ...r.logs[0], address: foreign })
  }],
  ['noncanonical log index', (c, r) => { r.logs[1].logIndex = '0x01' }],
  ['odd hex data', (c, r) => { r.logs[0].data = '0x0' }],
  ['truncated ABI data', (c, r) => { r.logs[3].data = hash }],
  ['short topic', (c, r) => { r.logs[2].topics[2] = '0x01' }],
  ['missing topic', (c, r) => { r.logs[3].topics.pop() }],
  ['nonzero address padding', (c, r) => { r.logs[3].topics[1] = hash }],
  ['too many logs', (c, r) => { r.logs = Array(4097).fill(r.logs[0]) }],
  ['direct redemption', (c, r) => {
    r.logs[1].topics[0] = '0xf14e8af31dc8407c9b0a795c70d7ff6be1aeb4dfa9c832151cb8372e3876dcf7'
  }]
]
for (const [name, edit] of malformed) {
  test('reject ' + name, () => {
    const c = batch()
    edit(c, c.receipt)
    assert.throws(() => reconcile(c), InputError)
  })
}

const inconsistent = [
  ['no events', 'NO_DEPOSIT', (c, r) => { r.logs = [] }],
  ['empty claim', 'EMPTY_CLAIM', (c, r) => {
    for (const e of r.logs.slice(1, 4)) e.data = '0x' + '0'.repeat(128)
    c.positions[1].after = c.positions[1].before
    c.sharesReceived = '30000000000'
  }],
  ['wrong emitter', 'NO_DEPOSIT', c => { c.vault = foreign }],
  ['mismatched controller', 'CONTROLLER', c => { c.controller = foreign }],
  ['receiver differs from controller', 'PLETHER_RECEIVER', c => { c.receiver = foreign }],
  ['wrong receiver shares', 'TOTAL_SHARES', c => { c.sharesReceived = '59999999999' }],
  ['wrong request total', 'TOTAL_ASSETS', c => { c.positions[0].after = '70000001' }],
  ['unobserved request', 'UNKNOWN_REQUEST', c => { c.positions.pop() }],
  ['missing legacy event', 'LEGACY_COUNT', (c, r) => { r.logs.splice(2, 1) }],
  ['missing detailed event', 'DEPOSIT_COUNT', (c, r) => { r.logs.pop() }],
  ['repeated base event', 'DEPOSIT_COUNT', (c, r) => {
    r.logs.push({ ...r.logs[1], logIndex: '0x8' })
  }]
]
for (const [name, code, edit] of inconsistent) {
  test('report ' + name, () => {
    const c = batch()
    edit(c, c.receipt)
    const r = reconcile(c)
    assert.equal(r.verdict, 'mismatch')
    assert.ok(r.errors.some(e => e.code === code))
    assert.deepEqual(r.claims, [])
  })
}

test('a standard-only projection cannot validate detailed credits', () => {
  assert.throws(() => reconcile(batch(), { depositOnly: true, credits: load('credits') }), InputError)
})

test('flag extra credits and wrong amounts independently', () => {
  const credits = load('credits')
  credits.claims[0].shares = '0'
  credits.claims[1].assets = '1'
  credits.claims.push({ ...credits.claims[0], logIndex: '0x99' })
  const r = reconcile(batch(), { credits })
  assert.deepEqual(r.errors.map(e => e.field ?? e.code), ['shares', 'assets', 'EXTRA_CREDIT'])
})
