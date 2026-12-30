// SPDX-License-Identifier: Apache-2.0
// Read only the two fixed mainnet examples. No RPC unless --rpc is explicit.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { readDocument } from '../../../src/read-json.mjs'

const deposit = '0xdcbc1c05240f31ff3ad067ef1ee35ce4997762752e3a095284754544f4c709d7'
const transfer = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const address = (s) => {
  assert.match(s, /^0x0{24}[0-9a-f]{40}$/)
  return '0x' + s.slice(-40)
}
const quantity = (x) => {
  assert.match(x, /^0x(0|[1-9a-f][0-9a-f]*)$/)
  assert.ok(Number.isSafeInteger(Number(x)))
  return Number(x)
}
const uint = (s) => {
  assert.match(s, /^0x[0-9a-f]{64}$/)
  return String(BigInt(s))
}
const tag = (blockHash) => ({ blockHash, requireCanonical: true })
const index = (l) => quantity(l.logIndex)

export function checkPosition(p) {
  const seen = new Set()
  let delta = 0n
  for (const row of p.transfers) {
    assert.ok(!seen.has(row.index))
    seen.add(row.index)
    assert.ok(row.credit || row.debit)
    const n = BigInt(row.amount)
    delta += (row.credit ? n : 0n) - (row.debit ? n : 0n)
  }
  assert.equal(BigInt(p.close) - BigInt(p.open), delta)
  return String(delta)
}

export async function rebuild(rpc, anchor) {
  const { blockNumber, blockHash, transactionHash, account } = anchor
  const b = await rpc('eth_getBlockByNumber', ['0x' + blockNumber.toString(16), false])
  assert.equal(b.hash, blockHash)
  assert.equal(quantity(b.number), blockNumber)
  const receipt = await rpc('eth_getTransactionReceipt', [transactionHash])
  assert.equal(receipt.status, '0x1')
  assert.equal(receipt.blockHash, blockHash)
  assert.equal(receipt.transactionHash, transactionHash)
  assert.equal(quantity(receipt.blockNumber), blockNumber)
  assert.equal(b.transactions[quantity(receipt.transactionIndex)], transactionHash)
  function checkLog(l) {
    assert.notEqual(l.removed, true)
    assert.equal(l.blockHash, blockHash)
    assert.equal(quantity(l.blockNumber), blockNumber)
    assert.equal(l.transactionHash, transactionHash)
  }
  const call = (to, data, hash = blockHash) => rpc('eth_call', [{ to, data }, tag(hash)])
  const deposits = receipt.logs.filter((l) =>
    l.topics[0] === deposit && l.topics.length === 3 && address(l.topics[2]) === account
  )
  assert.ok(deposits.length > 0)
  let cash
  const claims = []
  for (const log of deposits) {
    checkLog(log)
    const vault = log.address
    const asset = address(await call(vault, '0x38d52e0f'))
    if (cash) assert.equal(asset, cash)
    cash = asset
    const token = address(await call(vault, '0xa8d5fd65'))
    const poolId = uint(await call(vault, '0x3e0dc34e'))
    const scId = await call(vault, '0x28f2930d')
    assert.match(scId, /^0x[0-9a-f]{32}0{32}$/)
    assert.match(log.data, /^0x[0-9a-f]{128}$/)
    claims.push({
      vault, logIndex: index(log), poolId, tokenId: scId.slice(0, 34),
      assets: uint(log.data.slice(0, 66)), shares: uint('0x' + log.data.slice(66)), token,
    })
  }

  // Query the entire block for these tokens, including transfers in other transactions.
  const tokens = [cash, ...claims.map((c) => c.token)]
  assert.equal(new Set(tokens).size, tokens.length)
  const logs = await rpc('eth_getLogs', [{ blockHash, address: tokens, topics: [transfer] }])
  const select = (list) => list.filter((l) => {
    if (!tokens.includes(l.address) || l.topics[0] !== transfer) return false
    assert.equal(l.topics.length, 3)
    return address(l.topics[1]) === account || address(l.topics[2]) === account
  }).map((l) => {
    // Both fixtures are closed over one transaction. Stop if that assumption changes.
    checkLog(l)
    return {
      token: l.address, index: index(l), credit: address(l.topics[2]) === account,
      debit: address(l.topics[1]) === account, amount: uint(l.data),
    }
  }).sort((a, b) => a.index - b.index)
  const movements = select(logs)
  assert.deepEqual(movements, select(receipt.logs))
  const data = '0x70a08231' + account.slice(2).padStart(64, '0')
  const position = async (token) => {
    const p = {
      token, decimals: Number(uint(await call(token, '0x313ce567'))),
      open: uint(await call(token, data, b.parentHash)), close: uint(await call(token, data)),
      transfers: movements.filter((r) => r.token === token).map(({ token, ...r }) => r),
    }
    checkPosition(p)
    return p
  }
  const result = {
    blockNumber, blockHash, parentHash: b.parentHash, time: quantity(b.timestamp),
    transactionHash, account, cash: await position(cash), claims: [],
  }
  for (const { token, ...claim } of claims) {
    result.claims.push({ ...claim, position: await position(token) })
  }
  return result
}

async function run() {
  const url = new URL(process.env.EPOCHWEFT_RPC_URL)
  assert.ok(url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  let id = 0
  const rpc = async (method, params) => {
    const request = { jsonrpc: '2.0', id: ++id, method, params }
    const res = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      redirect: 'error', body: JSON.stringify(request), signal: AbortSignal.timeout(30000),
    })
    if (!res.ok) throw Error('RPC unavailable')
    const reply = await res.json()
    if (reply.id !== id || reply.error || reply.result == null) throw Error('RPC unavailable')
    return reply.result
  }
  assert.equal(await rpc('eth_chainId', []), '0x1')
  const { value, sha256 } = await readDocument(new URL('./cases.json', import.meta.url))
  for (const anchor of value) assert.deepEqual(await rebuild(rpc, anchor), anchor)
  console.log(JSON.stringify({ result: 'rpc-match', blocks: value.length, sha256, calls: id }))
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 3 || process.argv[2] !== '--rpc' || !process.env.EPOCHWEFT_RPC_URL) {
    console.error('Set EPOCHWEFT_RPC_URL to an archive RPC, then run node chain.mjs --rpc')
    process.exitCode = 64
  } else {
    try {
      await run()
    } catch (error) {
      // Avoid including RPC URLs, credentials or customer-specific error payloads.
      const mismatch = error instanceof assert.AssertionError
      console.error(mismatch ? 'Mainnet observation differs from fixture' :
        'Incomplete archive read. Check connectivity, EIP-1898 and blockHash log support.')
      process.exitCode = mismatch ? 1 : 2
    }
  }
}
