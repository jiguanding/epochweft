// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { serve } from './recorded-rpc.mjs'
import { exportCredits, verify } from './verify.mjs'

const capture = JSON.parse(await readFile('capture.json'))
const { vault, first, canonical, tip } = capture
const read = (method, ...params) => ({ jsonrpc: '2.0', id: 1, method, params })

async function fixture(t) {
  const rpc = await serve(capture)
  t.after(rpc.close)
  async function post(query) {
    const response = await fetch(rpc.endpoint, { method: 'POST', body: JSON.stringify(query) })
    assert.equal(response.status, 200)
    return response.json()
  }
  const call = async (...args) => (await post(read(...args))).result
  return { call, post, replace: rpc.replace }
}

test('the new block and receipt become visible together', async (t) => {
  const { call, post, replace } = await fixture(t)
  const byHash = (hash) => call('eth_getBlockByHash', hash, true)
  const receipt = (tx) => call('eth_getTransactionReceipt', tx)
  assert.equal(await byHash(canonical.block.hash), null)
  assert.equal(await receipt(canonical.receipt.transactionHash), null)
  const batch = await post([read('eth_chainId'), { ...read('eth_blockNumber'), id: 2 }])
  assert.deepEqual(
    batch.map((r) => [r.id, r.result]),
    [
      [1, '0x7a69'],
      [2, '0x2']
    ]
  )
  assert.deepEqual(await receipt(first.receipt.transactionHash), first.receipt)
  replace()
  assert.equal(await receipt(first.receipt.transactionHash), null)
  assert.deepEqual(await receipt(canonical.receipt.transactionHash), canonical.receipt)
  assert.deepEqual(
    await call('eth_getTransactionByHash', canonical.receipt.transactionHash),
    canonical.block.transactions[0]
  )
  assert.equal((await call('eth_getBlockByNumber', 'latest', false)).hash, tip.hash)
  assert.deepEqual(await call('eth_getBlockReceipts', '0x2'), [canonical.receipt])
  assert.deepEqual(await call('eth_getBlockReceipts', '0x1'), [])
  assert.deepEqual(await byHash(first.block.hash), first.block)
})

test('canonical log ranges switch branches while explicit block filters remain unambiguous', async (t) => {
  const { call, replace } = await fixture(t)
  const filter = {
    address: [vault],
    fromBlock: '0x2',
    toBlock: 'latest',
    topics: [first.receipt.logs[3].topics[0]]
  }
  const logs = (options) => call('eth_getLogs', options)
  assert.deepEqual(
    (await logs(filter)).map((l) => l.logIndex),
    ['0x3', '0x7', '0xb']
  )
  assert.deepEqual(await logs({ ...filter, toBlock: '0x1' }), [])
  assert.deepEqual(await logs({ ...filter, address: '0x' + '0'.repeat(40) }), [])
  assert.deepEqual(await logs({ blockHash: canonical.block.hash }), [])
  replace()
  assert.deepEqual(await logs({ blockHash: first.block.hash }), first.receipt.logs)
  assert.deepEqual(
    (await logs(filter)).map((l) => l.blockHash),
    Array(3).fill(canonical.block.hash)
  )
  assert.deepEqual(await logs({ ...filter, fromBlock: '0x3' }), [])
})

test('a single stale third row must fail even when every amount and request ID matches', async () => {
  const sample = JSON.parse(await readFile('../../examples/revisit-credits.json'))
  function rows(branch, ids) {
    return sample.claims.map((c, i) => ({
      chainId: capture.chainId,
      blockHash: branch.block.hash,
      transactionHash: branch.receipt.transactionHash,
      controller: capture.holder,
      receiver: capture.holder,
      vault,
      ...c,
      logIndex: Number(c.logIndex),
      requestId: ids[i]
    }))
  }
  const [o, n] = capture.ids
  const a = rows(first, [o, n, n])
  const b = rows(canonical, [n, o, n])
  await verify(capture, a.toReversed(), b.toReversed())
  assert.deepEqual(exportCredits(a).claims[2], exportCredits(b).claims[2])
  await assert.rejects(verify(capture, a, [b[0], b[1], a[2]]), /Mixed branches/)
  await assert.rejects(verify(capture, a, [...a, ...b]), /Unexpected table size/)
  await assert.rejects(verify(capture, a, [b[0], b[1], b[0]]), /DUPLICATE_CREDIT/)
})
