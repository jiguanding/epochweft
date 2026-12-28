// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { reconcile, InputError } from '../src/reconcile.mjs'

const sample = (name) => JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url)))
const strict = { erc7540: true }
const zero = '0x' + '0'.repeat(64)

test('request ID checking is opt-in and leaves the base projection alone', () => {
  const mixed = sample('mixed-ids')
  assert.equal(reconcile(mixed).verdict, 'unresolved')
  assert.ok(!('requestIdMode' in reconcile(mixed)))
  const report = reconcile(mixed, strict)
  assert.equal(report.verdict, 'mismatch')
  assert.equal(report.requestIdMode, 'mixed')
  assert.deepEqual(report.errors, [{ code: 'ERC7540_MIXED_REQUEST_IDS' }])
  assert.throws(() => reconcile(mixed, { erc7540: 'true' }), InputError)
})

test('include unchanged declared requests and visible IDs, exclude foreign credit labels', () => {
  const c = sample('plether')
  const credits = sample('credits')
  credits.claims[0].requestId = '0'
  const report = reconcile(c, { ...strict, credits })
  assert.equal(report.requestIdMode, 'nonzero')
  assert.equal(report.errors[0].code, 'CREDIT_FIELD')
  c.positions.push({ requestId: '0', before: '1', after: '1' })
  assert.equal(reconcile(c, strict).requestIdMode, 'mixed')
  c.positions.pop()
  c.receipt.logs[2].topics[2] = zero
  assert.equal(reconcile(c, strict).requestIdMode, 'mixed')
  assert.equal(reconcile(c, { ...strict, depositOnly: true }).requestIdMode, 'nonzero')
})

test('zero can identify a controller pool but cannot identify separate requests', () => {
  const c = sample('plether')
  for (const i of [2, 3, 6, 7]) c.receipt.logs[i].topics.splice(-1, 1, zero)
  c.positions = [{ requestId: '0', before: '200000000', after: '140000000' }]
  const r = reconcile(c, strict)
  assert.equal(r.verdict, 'aggregate-only')
  assert.equal(r.requestIdMode, 'controller-aggregate')
  assert.deepEqual(r.claims, [])
  assert.deepEqual(r.requestDebits, [{ requestId: '0', assets: '60000000' }])
  c.sharesReceived = '0'
  assert.equal(reconcile(c, strict).verdict, 'mismatch')
})

test('the CLI separates a contradictory mode from insufficient attribution', () => {
  for (const [name, status] of [
    ['mixed-ids', 1],
    ['zero-id', 2],
    ['compact', 0],
  ]) {
    const args = ['bin/epochweft.mjs', '--erc7540', '--require-ids', 'examples/' + name + '.json']
    const child = spawnSync(process.execPath, args, { encoding: 'utf8' })
    assert.equal(child.status, status, child.stderr)
    assert.equal(JSON.parse(child.stdout).claims.length, status === 0 ? 2 : 0)
  }
})

test('compact deposits pair by absolute log index and credit the marker once', () => {
  const c = sample('compact')
  c.receipt.logs.reverse()
  const credits = sample('compact-credits')
  const report = reconcile(c, { credits })
  assert.equal(report.verdict, 'attributed')
  assert.deepEqual(report.claims, credits.claims)
  assert.deepEqual(report.counts, { deposits: 2, async: 0, markers: 2, legacy: 0, ignored: 2 })
  assert.equal(reconcile(c, { depositOnly: true }).verdict, 'unresolved')
  const swapped = sample('compact-swapped')
  assert.deepEqual(
    reconcile(c, { credits: swapped }).errors.map((e) => e.logIndex),
    ['0x2', '0x5']
  )
})

test('an equal-amount marker swap survives totals but fails a separate balance observation', () => {
  const c = sample('compact')
  const { claims, ...scope } = sample('compact-credits')
  const checkpoints = {
    ...scope,
    checkpoints: [
      {
        afterClaims: 1,
        balances: [
          { requestId: '7', claimable: '40' },
          { requestId: '9', claimable: '10' },
        ],
      },
    ],
  }
  assert.equal(reconcile(c, { checkpoints }).verdict, 'attributed')
  const logs = c.receipt.logs
  ;[logs[2].topics, logs[5].topics] = [logs[5].topics, logs[2].topics]
  assert.equal(reconcile(c).verdict, 'attributed')
  const report = reconcile(c, { checkpoints })
  assert.equal(report.verdict, 'mismatch')
  assert.deepEqual(
    report.errors.map((e) => e.markerLogIndex),
    ['0x2', '0x2']
  )
})

test('missing, late, foreign, zero, malformed and orphan markers fail closed', () => {
  for (const alter of [
    (logs) => logs.pop(),
    (logs) => {
      logs[5].logIndex = '0x6'
    },
    (logs) => {
      logs[2].address = logs[0].address
    },
    (logs) => {
      logs[2].topics[1] = zero
    },
    (logs) => {
      logs[2].topics.push(zero)
    },
    (logs) => {
      logs[2].data = '0xff'
    },
    (logs) => logs.push({ ...logs[2], logIndex: '0x6' }),
    (logs) => {
      logs[2].logIndex = '0x3'
      logs[3].logIndex = '0x2'
    },
  ]) {
    const c = sample('compact')
    alter(c.receipt.logs)
    assert.throws(() => reconcile(c), InputError)
  }
})
