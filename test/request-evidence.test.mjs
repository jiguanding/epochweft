// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { reconcile, InputError } from '../src/reconcile.mjs'
import { REDEEM_REQUEST } from '../src/receipt.mjs'

const file = (name) => JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url)))
const sample = () => file('centrifuge')
const history = () => file('centrifuge-requests')
const word = (value) => '0x' + BigInt(value).toString(16).padStart(64, '0')

test('three requests and two delegated claims still yield one controller pool', () => {
  const c = sample()
  const requests = history()
  const result = reconcile(c, { requests })
  assert.equal(result.verdict, 'aggregate-only')
  assert.equal(result.requestIdMode, 'controller-aggregate')
  assert.equal(result.requestEvidence.depositRequests, 3)
  assert.equal(result.requestEvidence.controllerDeposits, 2)
  assert.equal(result.requestEvidence.witnesses.zero.controller, c.controller)
  assert.deepEqual(result.requestEvidence.unobserved, [])
  assert.deepEqual(result.requestDebits, [{ requestId: '0', assets: '55000000' }])
  assert.equal(result.totals.sharesReceived, '55000000')
  assert.deepEqual(result.claims, [])
})

test('a getter alias does not establish an additional issued request', () => {
  const c = sample()
  c.positions[0].requestId = '97'
  const result = reconcile(c, { requests: history() })
  assert.equal(result.requestIdMode, 'controller-aggregate')
  assert.equal(result.verdict, 'unresolved')
  assert.deepEqual(result.requestEvidence.unobserved, ['97'])
  c.sharesReceived = '0'
  assert.equal(reconcile(c, { requests: history() }).verdict, 'mismatch')
})

test('another controller and the other side still count toward the vault-wide mode', () => {
  const requests = history()
  const other = requests.receipts[0].logs[1]
  other.topics[0] = REDEEM_REQUEST
  other.topics[3] = word(7)
  const result = reconcile(sample(), { requests })
  assert.equal(result.verdict, 'mismatch')
  assert.deepEqual(result.errors, [{ code: 'ERC7540_MIXED_REQUEST_IDS' }])
  const { zero, nonzero } = result.requestEvidence.witnesses
  assert.equal(nonzero.side, 'redeem')
  assert.equal(nonzero.requestId, '7')
  assert.notEqual(nonzero.controller, zero.controller)
  other.address = sample().receiver
  assert.equal(reconcile(sample(), { requests }).verdict, 'aggregate-only')
})

test('a request on the wrong side or for someone else cannot substantiate a credit', () => {
  for (const miss of ['controller', 'side']) {
    const requests = history()
    const logs = requests.receipts[0].logs
    const c = sample()
    for (const l of logs) {
      if (miss === 'controller') l.topics[1] = word(c.receiver)
      else l.topics[0] = REDEEM_REQUEST
    }
    const result = reconcile(c, { requests })
    assert.equal(result.verdict, 'unresolved')
    assert.deepEqual(result.requestEvidence.unobserved, ['0'])
  }
})

test('the same nonzero ID may be shared and a missing ID withholds attribution', () => {
  const c = file('compact')
  const requests = history()
  requests.vault = c.vault
  requests.receipts[0].blockNumber = '0x7'
  c.receipt.blockNumber = '0x8'
  const logs = requests.receipts[0].logs
  for (const [i, log] of logs.entries()) {
    log.address = c.vault
    log.topics[3] = word(i === 2 ? 9 : 7)
    if (i !== 1) log.topics[1] = word(c.controller)
  }
  const result = reconcile(c, { requests })
  assert.equal(result.verdict, 'attributed')
  assert.equal(result.requestEvidence.controllerDeposits, 2)
  logs.pop()
  const incomplete = reconcile(c, { requests })
  assert.deepEqual(incomplete.requestEvidence.unobserved, ['9'])
  assert.equal(incomplete.verdict, 'unresolved')
  assert.deepEqual(incomplete.claims, [])
})

test('request observations reject branch duplication, wrong scopes and incomplete encodings', () => {
  for (const edit of [
    (x) => {
      x.chainId = '1'
    },
    (x) => {
      x.vault = sample().controller
    },
    (x) => {
      x.receipts = []
    },
    (x, r) => {
      x.receipts.push({ ...r, blockHash: word(4) })
    },
    (x, r) => {
      x.receipts.push({ ...r, transactionHash: word(8) })
    },
    (x, r) => {
      r.transactionHash = sample().receipt.transactionHash
    },
    (x, r) => {
      r.status = '0x0'
    },
    (x, r) => {
      r.logs[0].removed = true
    },
    (x, r) => {
      r.logs[1].logIndex = r.logs[0].logIndex
    },
    (x, r) => {
      r.logs[0].blockHash = word(1)
    },
    (x, r) => {
      r.logs[0].topics.pop()
    },
    (x, r) => {
      r.logs[0].topics[2] = word(1n << 200n)
    },
    (x, r) => {
      r.logs[0].data = '0x'
    },
    (x, r) => {
      r.logs[0].data = '0x' + 'ff'.repeat(64)
    },
  ]) {
    const requests = history()
    edit(requests, requests.receipts[0])
    assert.throws(() => reconcile(sample(), { requests }), InputError)
  }
})

test('a claim-only case rejects same-vault request and withdrawal events', () => {
  for (const topic of [
    history().receipts[0].logs[0].topics[0],
    REDEEM_REQUEST,
    '0xfbde797d201c681b91056529119e0b02407c7bb96a4a2c75c01fc9667232c8db',
  ]) {
    const c = sample()
    const l = { ...history().receipts[0].logs[0], topics: [topic] }
    c.receipt.logs.push(l)
    assert.throws(() => reconcile(c), /claim/)
    l.address = c.controller
    assert.equal(reconcile(c).verdict, 'aggregate-only')
  }
})

test('CLI enforces request file multiplicity and insufficient-evidence exit', () => {
  const run = (...args) =>
    spawnSync(
      process.execPath,
      [
        'bin/epochweft.mjs',
        '--requests',
        'examples/centrifuge-requests.json',
        ...args,
        'examples/centrifuge.json',
      ],
      { encoding: 'utf8' }
    )
  const report = run('--require-ids')
  assert.equal(report.status, 2)
  assert.equal(JSON.parse(report.stdout).requestEvidence.controllerDeposits, 2)
  assert.equal(run('--requests=examples/centrifuge-requests.json').status, 64)
})

test('distinct receipts preserve both concrete witnesses across controllers', () => {
  const requests = history()
  const log = structuredClone(requests.receipts[0].logs[1])
  log.topics[3] = word(2n ** 256n - 1n)
  requests.receipts.push({ status: '0x1', transactionHash: word(1), blockHash: word(2), logs: [log] })
  const r = reconcile(sample(), { requests })
  assert.equal(r.verdict, 'mismatch')
  assert.equal(r.requestEvidence.witnesses.nonzero.transactionHash, word(1))
  assert.equal(r.requestEvidence.witnesses.nonzero.requestId, String(2n ** 256n - 1n))
})
