// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readWindow } from '../tools/read-window.mjs'
import { archiveRpc } from '../src/archive-rpc.mjs'

const d = '0xdcbc1c05240f31ff3ad067ef1ee35ce4997762752e3a095284754544f4c709d7'
const w = '0xfbde797d201c681b91056529119e0b02407c7bb96a4a2c75c01fc9667232c8db'
const addr = (c) => '0x' + c.repeat(40)
const hash = (c) => '0x' + c.repeat(64)
const party = (c) => '0x' + '0'.repeat(24) + c.repeat(40)
const word = (n) => BigInt(n).toString(16).padStart(64, '0')
const plan = {
  version: 1, chainId: '1', vault: addr('a'),
  startBlock: 10, endBlock: 11, endBlockHash: hash('b'),
}

function fixture() {
  const b = { number: '0xa', hash: hash('a'), parentHash: hash('9'), transactions: [] }
  const c = { number: '0xb', hash: hash('b'), parentHash: hash('a'), transactions: [hash('1')] }
  const at = { blockHash: c.hash, blockNumber: c.number, transactionIndex: '0x0', transactionHash: hash('1') }
  const log = { ...at, address: plan.vault, data: '0x' + word(300) + word(10n ** 50n) }
  const logs = [
    { ...log, topics: [d, party('1'), party('2')], logIndex: '0x0' },
    { ...log, address: addr('f'), topics: [], logIndex: '0x1' },
    { ...log, topics: [w, party('3'), party('4'), party('5')], logIndex: '0x2' },
  ]
  const r = { ...at, logs, status: '0x1' }
  const filtered = structuredClone([logs[2], logs[0]])
  const rpc = async (method, [arg]) => {
    if (method === 'eth_chainId') return '0x1'
    if (method === 'eth_getBlockByNumber') return arg === '0xa' ? b : c
    if (method === 'eth_getBlockReceipts') return arg === '0xa' ? [] : [r]
    assert.equal(method, 'eth_getLogs')
    assert.deepEqual(arg.topics, [[d, w]])
    assert.equal(arg.address, plan.vault)
    return arg.blockHash === b.hash ? [] : filtered
  }
  return { b, c, r, rpc, filtered }
}

test('a hash-pinned interval includes empty blocks and exact asymmetric withdrawal roles', async () => {
  const p = await readWindow(fixture().rpc, plan)
  assert.equal(p.blocks.length, 2)
  assert.deepEqual(p.events.map((x) => [x.logIndex, x.event, x.sender, x.owner, x.receiver]), [
    [0, 'Deposit', addr('1'), addr('2'), null],
    [2, 'Withdraw', addr('3'), addr('5'), addr('4')],
  ])
  assert.equal(p.events[1].shares, String(10n ** 50n))
})

test('a filtered endpoint missing both legs still disagrees with the full receipts', async () => {
  const f = fixture()
  f.filtered.length = 0
  await assert.rejects(readWindow(f.rpc, plan), assert.AssertionError)
})

test('missing receipts, broken ancestry and stale or malformed logs prevent a reference', async () => {
  for (const change of [
    ({ c }) => { c.transactions.push(hash('3')) },
    ({ c }) => { c.parentHash = hash('5') },
    ({ c }) => { c.hash = hash('3') },
    ({ r }) => { r.transactionHash = hash('6') },
    ({ r }) => { r.logs[1].logIndex = '0x8' },
    ({ r }) => { r.logs[2].removed = true },
    ({ r }) => { r.logs[2].topics.pop() },
    ({ r }) => { r.logs[0].topics[1] = hash('1') },
    ({ r }) => { r.status = '0x0' },
    ({ filtered }) => { filtered[0].blockHash = hash('5') },
    ({ filtered }) => { filtered[1].data = '0x' + word(301) + word(1) },
  ]) {
    const f = fixture()
    change(f)
    await assert.rejects(readWindow(f.rpc, plan))
  }
})

test('invalid ranges and accidental inclusion of an export are rejected before RPC', async () => {
  let calls = 0
  for (const change of [{ endBlock: 74 }, { startBlock: 13 }, { rows: [] }, { chainId: '0' }])
    await assert.rejects(readWindow(async () => { calls++ }, { ...plan, ...change }))
  assert.equal(calls, 0)
})

test('command requires explicit opt-in and local HTTP is limited to loopback', async () => {
  const tool = fileURLToPath(new URL('../tools/read-window.mjs', import.meta.url))
  const r = spawnSync(process.execPath, [tool], { env: {}, encoding: 'utf8' })
  assert.equal(r.status, 64)
  assert.equal(r.stdout, '')
  assert.throws(() => archiveRpc('http://example.org'))
  const local = archiveRpc('http://127.0.0.1:8545')
  await assert.rejects(local.request('unsupported', []))
  assert.equal(local.calls(), 0)
})
