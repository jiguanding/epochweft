// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

const source = resolve(process.argv[2])
const revision = 'dd1a272a939a805f329a2e616cd8cb4a1e06ff66'
const git = (...args) => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim()
assert.equal(git('rev-parse', 'HEAD'), revision)
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '')
const library = (file) => import(pathToFileURL(resolve(source, 'lib', file + '.mjs')))
const { compile, compilerVersion } = await library('build')
const { world, C, R, json } = await library('evm')
assert.match(compilerVersion, /^0\.8\.30\+/)
const reader = readFileSync(new URL('BatchReader.sol', import.meta.url), 'utf8')
const path = 'test/fixtures/Controller.sol'
// Add an observer to the compilation unit. Leave all vault code unchanged.
const compiled = compile({
  [path]: readFileSync(resolve(source, path), 'utf8') + '\n' + reader.replace(/^\/\/ SPDX[^\n]+\n/, ''),
})
const w = await world('BalanceVault', 1, compiled)
const operator = await w.deploy('BatchReader')
const args = [w.v.at, w.share.at, R]
await w.seed(true, 1, 11)
assert.ok((await w.claim(true, 1, 11)).ok)
await w.seed(true, 7, 20, C, 0, 4, 3)
await w.seed(true, 9, 20, C, 0, 2, 3)
const read = async () => [
  await w.available(true, 7),
  await w.available(true, 9),
  await w.share.read('balanceOf', [R]),
]
const before = await read()
assert.deepEqual(before, [20n, 20n, 11n])
const denied = await operator.call('observe', args)
assert.ok(!denied.ok && denied.logs.length === 0)
assert.deepEqual(await read(), before)
await w.v.send('setOperator', [operator.at, true], C)
const receipt = await operator.send('observe', args)
const observations = Array.from(receipt.value)
const after = await read()
assert.deepEqual(observations.slice(6), after)
assert.deepEqual(observations, [20n, 15n, 14n, 15n, 15n, 20n, 15n, 10n, 23n])
assert.equal(receipt.logs.length, 9)
const logs = receipt.logs.map(({ address, topics, data, index }) => ({
  address: address.toLowerCase(),
  topics,
  data,
  logIndex: '0x' + index.toString(16),
}))
const scope = {
  chainId: '31337',
  vault: w.v.at.toLowerCase(),
  controller: C,
  receiver: R,
  blockHash: '0x' + 'e1'.repeat(32),
  transactionHash: '0x' + 'e2'.repeat(32),
}
const { blockHash, transactionHash, ...parties } = scope
const sample = {
  version: 1,
  profile: 'compact',
  ...parties,
  positions: ['7', '9'].map((requestId, j) => ({ requestId, before: before[j], after: after[j] })),
  sharesReceived: after[2] - before[2],
  receipt: { status: '0x1', blockHash, transactionHash, logs },
}
const checkpoints = {
  ...scope,
  receiverSharesBefore: before[2],
  receiverSharesAfter: after[2],
  checkpoints: [0, 1].map((i) => ({
    afterClaims: i + 1,
    receiverShares: observations[i * 3 + 2],
    balances: ['7', '9'].map((requestId, j) => ({ requestId, claimable: observations[i * 3 + j] })),
  })),
}
const credits = {
  ...scope,
  claims: ['9', '7', '9'].map((requestId, i) => ({
    logIndex: '0x' + (i * 3 + 2).toString(16),
    requestId,
    assets: '5',
    shares: observations[i * 3 + 2] - (i === 0 ? before[2] : observations[i * 3 - 1]),
  })),
}
console.log(json({ sample, checkpoints, credits, operator: operator.at.toLowerCase() }).trimEnd())
