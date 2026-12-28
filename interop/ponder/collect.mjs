// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runIndexer, availablePort } from './run-indexer.mjs'
import { setTimeout as wait } from 'node:timers/promises'
import { encodeFunctionData, parseAbi, decodeFunctionResult } from 'viem'

import { verify as verifyInclusion } from './inclusion-verify.mjs'
const inclusion = process.argv[2] === '--inclusion'
const folder = inclusion ? 'reports/inclusion-live' : 'reports/live'
if (process.argv.length !== (inclusion ? 4 : 3))
  throw new Error('Usage: npm run live[:inclusion] -- PATH_TO_EXPORTED_FIXTURE')
const input = resolve(process.argv.at(-1))
const info = JSON.parse(await readFile(join(input, 'fixture.json')))
const alloc = JSON.parse(await readFile(join(input, 'alloc.json')))
const directory = await mkdtemp(join(tmpdir(), 'epochweft-genesis-'))
const init = join(directory, 'genesis.json')
await writeFile(
  init,
  JSON.stringify({
    config: { chainId: 31337 },
    gasLimit: '0x1c9c380',
    difficulty: '0x0',
    timestamp: '0x' + info.timestamp.toString(16),
    alloc,
  })
)
const port = await availablePort()
const anvil = spawn(
  'anvil',
  [
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--silent',
    '--no-cors',
    '--chain-id',
    '31337',
    '--accounts',
    '1',
    '--init',
    init,
    '--hardfork',
    'prague',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] }
)
const closed = new Promise((done) => anvil.once('close', done))
let failure
anvil.on('error', (e) => {
  failure = e
})
anvil.stderr.setEncoding('utf8').on('data', (s) => {
  failure = new Error(s.slice(0, 350))
})
const endpoint = 'http://127.0.0.1:' + port
const rpc = async (method, ...params) => {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(6000),
  })
  const reply = await res.json()
  if (reply.error) throw new Error(method + ' ' + JSON.stringify(reply.error))
  return reply.result
}
const abi = parseAbi([
  'function claimableDepositRequest(uint256,address) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function observations(uint256,uint256) view returns (uint256)',
  'function replay(bool)',
])
async function call(to, functionName, ...args) {
  const data = await rpc('eth_call', { to, data: encodeFunctionData({ abi, functionName, args }) }, 'latest')
  return decodeFunctionResult({ abi, functionName, data }).toString()
}
const vault = info.vault.toLowerCase()
const holder = info.holder.toLowerCase()
const ids = [String(info.older), String(info.newer)]
const balances = () =>
  Promise.all(ids.map((id) => call(vault, 'claimableDepositRequest', BigInt(id), holder)))
const readBlock = (height) => rpc('eth_getBlockByNumber', height, true)
async function observe(olderFirst, wire) {
  const before = await balances()
  const sharesBefore = await call(vault, 'balanceOf', holder)
  assert.deepEqual(before, ['100000000', '100000000'])
  assert.equal(sharesBefore, '0')
  const [from] = await rpc('eth_accounts')
  await rpc('evm_setNextBlockTimestamp', info.timestamp + (wire ? 3 : 2))
  const hash = wire
    ? await rpc('eth_sendRawTransaction', wire)
    : await rpc('eth_sendTransaction', {
        from,
        to: info.operator,
        gas: '0x400000',
        data: encodeFunctionData({ abi, functionName: 'replay', args: [olderFirst] }),
      })
  const receipt = await rpc('eth_getTransactionReceipt', hash)
  assert.equal(receipt.status, '0x1')
  assert.equal(receipt.logs.length, 12)
  const block = await readBlock('latest')
  assert.equal(receipt.blockHash, block.hash)
  const after = await balances()
  const sharesAfter = await call(vault, 'balanceOf', holder)
  assert.deepEqual(after, ['70000000', '40000000'])
  assert.equal(sharesAfter, '90000000000')
  const intermediate = []
  for (const i of [0n, 1n]) {
    intermediate.push(await Promise.all([0n, 1n].map((j) => call(info.operator, 'observations', i, j))))
  }
  assert.deepEqual(intermediate, [
    olderFirst ? ['70000000', '100000000'] : ['100000000', '70000000'],
    ['70000000', '70000000'],
  ])
  console.log('Local Anvil block', block.number, block.hash)
  return { block, receipt, before, intermediate, after, sharesBefore, sharesAfter }
}
try {
  for (let i = 0; i < 100; i++) {
    if (anvil.exitCode !== null || failure) throw failure ?? new Error('Anvil exited')
    try {
      if ((await rpc('eth_chainId')) === '0x7a69') break
    } catch {}
    await wait(50)
  }
  assert.match(await rpc('web3_clientVersion'), /anvil/i)
  assert.equal(await rpc('eth_chainId'), '0x7a69')
  assert.equal(await rpc('eth_getCode', vault, 'latest'), alloc[vault].code)
  const genesis = await readBlock('0x0')
  await rpc('evm_setNextBlockTimestamp', info.timestamp + 1)
  await rpc('evm_mine')
  const parent = await readBlock('0x1')
  const snap = await rpc('evm_snapshot')
  const first = await observe(!inclusion)
  const wire = inclusion && (await rpc('eth_getRawTransactionByHash', first.receipt.transactionHash))
  if (inclusion) assert.match(wire, /^0x(?:[0-9a-f]{2}){60,}$/i)
  const capture = { chainId: 31337, vault, holder, ids, genesis, parent, first }
  await runIndexer(
    endpoint,
    capture,
    async () => {
      assert.equal(await rpc('evm_revert', snap), true)
      // Preserve fee context across the revert as well as the original signed bytes.
      if (inclusion) await rpc('anvil_setNextBlockBaseFeePerGas', first.block.baseFeePerGas)
      capture.canonical = await observe(false, wire)
      if (inclusion) {
        assert.equal(
          await rpc('eth_getRawTransactionByHash', capture.canonical.receipt.transactionHash),
          wire
        )
        console.log('Anvil returned byte-identical signed transactions')
      }
      await rpc('evm_setNextBlockTimestamp', info.timestamp + (inclusion ? 4 : 3))
      await rpc('evm_mine')
      capture.tip = await readBlock('0x3')
    },
    folder,
    inclusion ? verifyInclusion : undefined
  )
  await writeFile(join(folder, 'capture.json'), JSON.stringify(capture, null, 2) + '\n')
} finally {
  if (anvil.exitCode === null) anvil.kill('SIGTERM')
  const timer = setTimeout(() => anvil.kill('SIGKILL'), 5000)
  try {
    await closed
  } finally {
    clearTimeout(timer)
  }
  await rm(directory, { recursive: true, force: true })
}
