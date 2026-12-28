// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { reconcile, InputError } from '../src/reconcile.mjs'

const load = name => JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url)))
const sample = () => load('plether')
const observed = () => load('plether-checkpoints')
const codes = report => report.errors.map(error => error.code)

function swapIds(c, legacy = false) {
  const logs = c.receipt.logs
  const a = logs[legacy ? 2 : 3].topics
  const b = logs[legacy ? 6 : 7].topics
  const index = legacy ? 2 : 3
  ;[a[index], b[index]] = [b[index], a[index]]
}

test('ordered, equally sized legacy and async claims must agree on request IDs', () => {
  for (const legacy of [true, false]) {
    const c = sample()
    swapIds(c, legacy)
    const report = reconcile(c)
    assert.equal(report.verdict, 'mismatch')
    assert.deepEqual(codes(report), ['LEGACY_ORDER', 'LEGACY_ORDER'])
    assert.deepEqual(report.errors.map(e => [e.asyncLogIndex, e.logIndex, e.field]), [
      ['0x3', '0x2', 'requestId'], ['0x7', '0x6', 'requestId']
    ])
  }
})

test('the base stream can disagree in order despite matching both totals', () => {
  const c = sample()
  const logs = c.receipt.logs
  const second = logs[7].data.slice(0, -1) + '1'
  for (const l of logs.slice(5)) l.data = second
  c.sharesReceived = '60000000001'
  assert.equal(reconcile(c).verdict, 'attributed')
  ;[logs[1].data, logs[5].data] = [logs[5].data, logs[1].data]
  assert.deepEqual(codes(reconcile(c)), ['DEPOSIT_ORDER', 'DEPOSIT_ORDER'])
})

test('intermediate balances expose a swap invisible to every final balance and event comparison', () => {
  const c = sample()
  swapIds(c)
  swapIds(c, true)
  const credits = load('swapped-credits')
  const receiptOnly = reconcile(c, { credits })
  assert.equal(receiptOnly.verdict, 'attributed')
  assert.equal(receiptOnly.checkpointsCompared, 0)

  const r = reconcile(c, { credits, checkpoints: observed() })
  assert.equal(r.verdict, 'mismatch')
  assert.deepEqual(codes(r), ['CHECKPOINT_BALANCE', 'CHECKPOINT_BALANCE'])
  assert.deepEqual(r.errors.map(e => [e.afterClaims, e.requestId, e.expected, e.actual]), [
    [1, '474871', '70000000', '100000000'], [1, '474872', '100000000', '70000000']
  ])
  assert.deepEqual(r.claims, [])
})

test('checkpoint rows can be in a different order from the initial balances', () => {
  const c = sample()
  c.receipt.logs.reverse()
  const checkpoints = observed()
  checkpoints.checkpoints[0].balances.reverse()
  const r = reconcile(c, { checkpoints, credits: load('credits') })
  assert.equal(r.checkpointsCompared, 1)
  assert.equal(r.creditsCompared, true)
  assert.equal(r.verdict, 'attributed')
})

test('a checkpoint from a different occurrence cannot attest to this batch', () => {
  for (const key of ['chainId', 'vault', 'blockHash', 'transactionHash', 'receiver', 'controller']) {
    const checkpoints = observed()
    checkpoints[key] = key === 'chainId' ? '1' : '0x' + '9'.repeat(checkpoints[key].length - 2)
    const report = reconcile(sample(), { checkpoints })
    assert.deepEqual(codes(report), ['CHECKPOINT_SCOPE'])
    assert.equal(report.errors[0].field, key)
    assert.equal(report.verdict, 'mismatch')
  }
})

const invalid = [
  ['absent boundary', e => { e.checkpoints.length = 0 }],
  ['extra boundary', e => { e.checkpoints.push(e.checkpoints[0]) }],
  ['wrong ordinal', (e, p) => { p.afterClaims = 2 }],
  ['non-numeric ordinal', (e, p) => { p.afterClaims = '1' }],
  ['missing request', (e, p) => { p.balances.pop() }],
  ['duplicate request', (e, p) => { p.balances[1] = p.balances[0] }],
  ['unknown request', (e, p) => { p.balances[0].requestId = '99' }],
  ['unsafe numeric balance', (e, p) => { p.balances[0].claimable = 100000000 }],
  ['negative balance', (e, p) => { p.balances[0].claimable = '-1' }]
]
for (const [label, edit] of invalid) {
  test('reject ' + label + ' in checkpoint evidence', () => {
    const checkpoints = observed()
    edit(checkpoints, checkpoints.checkpoints[0])
    assert.throws(() => reconcile(sample(), { checkpoints }), InputError)
  })
}

test('do not silently ignore a misspelled option or apply checkpoints to generic events', () => {
  const c = sample()
  assert.throws(() => reconcile(c, { checkpoint: observed() }), InputError)
  assert.throws(() => reconcile(c, { depositOnly: 'false' }), InputError)
  assert.throws(() => reconcile(c, { depositOnly: true, checkpoints: observed() }), InputError)
})

test('same epoch, same amount, different occurrences: all three credits survive', () => {
  const c = load('revisit')
  const credits = load('revisit-credits')
  const checkpoints = load('revisit-checkpoints')
  const report = reconcile(c, { credits, checkpoints })
  assert.equal(report.verdict, 'attributed')
  assert.equal(report.checkpointsCompared, 2)
  assert.deepEqual(report.requestDebits, [
    { requestId: '474871', assets: '30000000' }, { requestId: '474872', assets: '60000000' }
  ])
  assert.deepEqual(report.claims.map(e => [e.logIndex, e.requestId]), [
    ['0x3', '474872'], ['0x7', '474871'], ['0xb', '474872']
  ])

  // Collapsing rows by request ID preserves totals and loses an occurrence.
  credits.claims.pop()
  credits.claims[0].assets = '60000000'
  credits.claims[0].shares = '60000000000'
  const bad = reconcile(c, { credits, checkpoints })
  assert.equal(bad.verdict, 'mismatch')
  assert.deepEqual(codes(bad), ['CREDIT_FIELD', 'CREDIT_FIELD', 'MISSING_CREDIT'])
  assert.equal(bad.errors.at(-1).logIndex, '0xb')
})

test('all nine combinations of three-event ID order and exported order', () => {
  // A single older claim can occupy any one of three slots. All three
  // histories have the same amounts, request debits and final balances.
  for (let eventSlot = 0; eventSlot < 3; eventSlot++) {
    for (let exportSlot = 0; exportSlot < 3; exportSlot++) {
      const c = load('revisit')
      const credits = load('revisit-credits')
      const checkpoints = load('revisit-checkpoints')
      for (let i = 0; i < 3; i++) {
        const id = i === eventSlot ? 474871 : 474872
        const topic = '0x' + id.toString(16).padStart(64, '0')
        c.receipt.logs[i * 4 + 2].topics[2] = topic
        c.receipt.logs[i * 4 + 3].topics[3] = topic
        credits.claims[i].requestId = i === exportSlot ? '474871' : '474872'
      }
      const external = reconcile(c, { credits })
      assert.equal(external.verdict, eventSlot === exportSlot ? 'attributed' : 'mismatch')
      const complete = reconcile(c, { credits, checkpoints })
      assert.equal(complete.verdict, eventSlot === 1 && exportSlot === 1 ? 'attributed' : 'mismatch')
      if (eventSlot !== 1) {
        const issues = complete.errors.filter(e => e.code === 'CHECKPOINT_BALANCE')
        assert.deepEqual(issues.map(e => e.afterClaims), eventSlot === 0 ? [1, 1] : [2, 2])
      }
    }
  }
})

test('a partial set of checkpoints cannot pass a complete batch check', () => {
  const checkpoints = load('revisit-checkpoints')
  checkpoints.checkpoints.pop()
  assert.throws(() => reconcile(load('revisit'), { checkpoints }), /between each pair/)
})

test('checkpoint checks require at least two claim occurrences', () => {
  const c = sample()
  c.receipt.logs.splice(4)
  c.positions[0].after = c.positions[0].before
  c.sharesReceived = '30000000000'
  assert.equal(reconcile(c).verdict, 'attributed')
  assert.throws(() => reconcile(c, { checkpoints: observed() }), /at least two/)
})

test('only the pinned emission sequence survives all 90 interleavings of two claims', () => {
  // Keep both entries of each stream in order. Only the relative positions of
  // the three streams change. Leave unrelated Transfer logs and index gaps.
  const streams = { D: [1, 5], L: [2, 6], A: [3, 7] }
  const orders = []
  function visit(order) {
    if (order.length === 6) orders.push(order)
    for (const key of Object.keys(streams)) {
      if ([...order].filter(k => k === key).length < 2) visit(order + key)
    }
  }
  visit('')
  assert.equal(orders.length, 90)
  const accepted = []
  for (const order of orders) {
    const c = sample()
    const logs = structuredClone(streams)
    for (const [i, key] of [...order].entries()) {
      c.receipt.logs[logs[key].shift()].logIndex = '0x' + (i * 3 + 7).toString(16)
    }
    const r = reconcile(c)
    if (r.verdict === 'attributed') accepted.push(order)
    else {
      assert.equal(r.verdict, 'mismatch')
      assert.deepEqual(codes(r), ['EMISSION_ORDER'])
    }
  }
  assert.deepEqual(accepted, ['DLADLA'])
})
