#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Independently rebuild a short, hash-pinned reference. Never read the indexer export.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { archiveRpc } from '../src/archive-rpc.mjs'
import { readDocument } from '../src/read-json.mjs'
import { check, hex, index, amount, InputError } from '../src/input.mjs'

const deposit = '0xdcbc1c05240f31ff3ad067ef1ee35ce4997762752e3a095284754544f4c709d7'
const withdraw = '0xfbde797d201c681b91056529119e0b02407c7bb96a4a2c75c01fc9667232c8db'
const hash = (s) => hex(s, 32, 'hash')
const address = (s) => hex(s, 20, 'address')
function party(topic) {
  const t = hash(topic)
  assert.equal(t.slice(2, 26), '0'.repeat(24))
  return address('0x' + t.slice(26))
}
function integer(raw) {
  const n = Number(BigInt(index(raw)))
  assert.ok(Number.isSafeInteger(n))
  return n
}
function event(l, b, vault) {
  assert.notEqual(l.removed, true)
  assert.equal(integer(l.blockNumber), b.number)
  assert.equal(hash(l.blockHash), b.hash)
  assert.equal(address(l.address), vault)
  const topics = l.topics
  const tag = hash(topics[0])
  assert.ok(tag === deposit || tag === withdraw)
  const dep = tag === deposit
  assert.equal(topics.length, dep ? 3 : 4)
  const data = hex(l.data, 64, 'event data')
  return {
    blockNumber: b.number, blockHash: b.hash, transactionHash: hash(l.transactionHash),
    logIndex: integer(l.logIndex), vault, event: dep ? 'Deposit' : 'Withdraw',
    sender: party(topics[1]), owner: party(topics[dep ? 2 : 3]),
    receiver: dep ? null : party(topics[2]),
    assets: String(BigInt(data.slice(0, 66))), shares: String(BigInt('0x' + data.slice(66))),
  }
}

export async function readWindow(rpc, plan) {
  const keys = ['version', 'chainId', 'vault', 'startBlock', 'endBlock', 'endBlockHash']
  check(plan && keys.every((k) => Object.hasOwn(plan, k)) && Object.keys(plan).length === keys.length,
    'expected only the window selection and end hash')
  const { version, chainId, startBlock, endBlock } = plan
  check(version === 1 && amount(chainId, 'chain') > 0n, 'invalid chain or version')
  check(Number.isSafeInteger(startBlock) && startBlock >= 0 && Number.isSafeInteger(endBlock) &&
    endBlock >= startBlock && endBlock - startBlock < 64, 'select 1 to 64 heights')
  const vault = address(plan.vault), endBlockHash = hash(plan.endBlockHash)
  assert.equal(String(BigInt(index(await rpc('eth_chainId', [])))), chainId)
  const blocks = [], events = [], included = new Set(), transactions = new Set()
  for (let n = startBlock; n <= endBlock; n++) {
    const height = '0x' + n.toString(16)
    const block = await rpc('eth_getBlockByNumber', [height, false])
    assert.equal(integer(block.number), n)
    const b = { number: n, hash: hash(block.hash), parentHash: hash(block.parentHash) }
    if (blocks.length) assert.equal(b.parentHash, blocks.at(-1).hash)
    if (n === endBlock) assert.equal(b.hash, endBlockHash)
    assert.ok(!included.has(b.hash))
    blocks.push(b)
    included.add(b.hash)
    const receipts = await rpc('eth_getBlockReceipts', [height])
    assert.ok(Array.isArray(receipts) && Array.isArray(block.transactions))
    assert.equal(receipts.length, block.transactions.length)
    const selected = []
    let position = 0
    receipts.sort((a, b) => integer(a.transactionIndex) - integer(b.transactionIndex))
    for (const [i, r] of receipts.entries()) {
      const tx = hash(block.transactions[i])
      assert.ok(!transactions.has(tx))
      transactions.add(tx)
      assert.equal(integer(r.blockNumber), n)
      assert.equal(hash(r.blockHash), b.hash)
      assert.equal(integer(r.transactionIndex), i)
      assert.equal(hash(r.transactionHash), tx)
      assert.ok(Array.isArray(r.logs))
      assert.ok(r.status === '0x1' || (r.status === '0x0' && r.logs.length === 0))
      for (const log of r.logs) {
        assert.equal(integer(log.logIndex), position++)
        assert.equal(integer(log.transactionIndex), i)
        assert.equal(hash(log.transactionHash), tx)
        assert.equal(integer(log.blockNumber), n)
        assert.equal(hash(log.blockHash), b.hash)
        assert.notEqual(log.removed, true)
        assert.ok(Array.isArray(log.topics))
        if (address(log.address) === vault && log.topics.length &&
          [deposit, withdraw].includes(hash(log.topics[0]))) selected.push(event(log, b, vault))
      }
    }
    const logs = await rpc('eth_getLogs', [{
      address: vault, blockHash: b.hash, topics: [[deposit, withdraw]],
    }])
    const filtered = logs.map((l) => {
      assert.equal(hash(block.transactions[integer(l.transactionIndex)]), hash(l.transactionHash))
      return event(l, b, vault)
    }).sort((a, b) => a.logIndex - b.logIndex)
    assert.deepEqual(filtered, selected)
    events.push(...selected)
    check(events.length <= 16384, 'split the window')
  }
  return { version, chainId, vault, startBlock, endBlock, endBlockHash, blocks, events }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    check(process.argv.length === 4 && process.argv[2] === '--rpc' &&
      process.env.EPOCHWEFT_RPC_URL, 'usage')
    const { request } = archiveRpc(process.env.EPOCHWEFT_RPC_URL)
    const { value } = await readDocument(process.argv[3])
    const output = JSON.stringify(await readWindow(request, value), null, 2) + '\n'
    check(Buffer.byteLength(output) <= 4 * 1024 * 1024, 'split the window')
    process.stdout.write(output)
  } catch (e) {
    if (e instanceof assert.AssertionError) {
      console.error('Inconsistent anchor, block, receipt or log projection')
      process.exitCode = 1
    } else if (e instanceof InputError) {
      console.error('Invalid plan, data or limits. Use EPOCHWEFT_RPC_URL and --rpc PLAN.json')
      process.exitCode = 64
    } else {
      console.error('Incomplete read. Check the plan file and archive RPC support.')
      process.exitCode = 2
    }
  }
}
