// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { load } from '../../src/read-json.mjs'
import { reconcile } from '../../src/reconcile.mjs'
import { DEPOSIT_REQUEST } from '../../src/receipt.mjs'

const reading = '0x12a6a53875b6ad66f9de098e5b6460bfb8209aefe3f3abe7e89429e9ad53179e'
const address = (hex) => '0x' + hex.slice(-40)
const words = (log) =>
  log.data
    .slice(2)
    .match(/.{64}/g)
    .map((word) => '0x' + word)
const decimal = (x) => String(BigInt(x))

function project(logs) {
  const all = logs.map(({ address, data, topics }, index) => ({
    address: address.toLowerCase(),
    logIndex: '0x' + index.toString(16),
    topics,
    data,
  }))
  const markers = all.filter((log) => log.topics[0] === reading)
  assert.equal(markers.length, 2)
  const [first, last] = markers
  assert.equal(first.address, last.address)
  const [v, aliceBefore, bobBefore, sharesBefore, probeBefore] = words(first)
  const [v2, aliceAfter, bobAfter, sharesAfter, probeAfter] = words(last)
  assert.equal(v, v2)
  assert.equal(aliceBefore, probeBefore)
  assert.equal(aliceAfter, probeAfter)
  assert.equal(bobBefore, bobAfter)
  const vault = address(v)
  const orders = all
    .slice(0, Number(first.logIndex))
    .filter((log) => log.address === vault && log.topics[0] === DEPOSIT_REQUEST)
  assert.equal(orders.length, 3)
  const [controller, receiver, again] = orders.map((log) => address(log.topics[1]))
  assert.notEqual(controller, receiver)
  assert.equal(controller, again)
  assert.deepEqual(
    orders.map((log) => decimal(log.topics[3])),
    ['0', '0', '0']
  )
  assert.deepEqual(
    orders.map((log) => decimal(words(log)[1])),
    ['40000000', '17000000', '60000000']
  )

  // Forge reports log offsets in a test. Give the two projections distinct
  // synthetic scopes. These identifiers do not describe a mined transaction.
  const header = { version: 1, chainId: '31337', vault }
  const group = (id, logs) => ({
    status: '0x1',
    blockHash: '0x' + 'ce'.repeat(32),
    transactionHash: '0x' + 'ce'.repeat(31) + id,
    logs,
  })
  const requests = { ...header, receipts: [group('01', orders)] }
  const sample = {
    ...header,
    profile: 'deposit',
    controller,
    receiver,
    positions: [{ requestId: '0', before: decimal(aliceBefore), after: decimal(aliceAfter) }],
    sharesReceived: String(BigInt(sharesAfter) - BigInt(sharesBefore)),
    receipt: group('02', all.slice(Number(first.logIndex) + 1, Number(last.logIndex))),
  }
  return { requests, sample }
}

if (process.argv.length !== 3) throw new Error('Usage: node compare.mjs FORGE-OUTPUT.json')
const result = await load(process.argv[2])
const suites = Object.values(result)
assert.equal(suites.length, 1)
const tests = suites[0].test_results
assert.deepEqual(Object.keys(tests), ['testEpochWeftControllerPool()'])
const test = Object.values(tests)[0]
assert.equal(test.status, 'Success')
const { sample, requests } = project(test.logs)
const example = (name) => load(new URL('../../examples/centrifuge' + name + '.json', import.meta.url))
assert.deepEqual(sample, await example(''))
assert.deepEqual(requests, await example('-requests'))
const report = reconcile(sample, { requests })
assert.equal(report.verdict, 'aggregate-only')
assert.equal(report.requestEvidence.controllerDeposits, 2)
console.log(JSON.stringify(report, null, 2))
