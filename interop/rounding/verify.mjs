// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { load } from '../../src/read-json.mjs'
import { reconcile } from '../../src/reconcile.mjs'

const { sample, checkpoints, credits, operator } = await load(process.argv[2])
const fixture = (suffix) => load(new URL('../../examples/rounded' + suffix + '.json', import.meta.url))
assert.deepEqual(sample, await fixture(''))
assert.deepEqual(checkpoints, await fixture('-checkpoints'))
assert.deepEqual(credits, await fixture('-credits'))
assert.equal(new Set([operator, sample.controller, sample.receiver, sample.vault]).size, 4)
const result = reconcile(sample, { checkpoints, credits })
assert.equal(result.verdict, 'attributed')
assert.equal(result.receiverCheckpointsCompared, 2)
console.log(
  'Matched nine EVM logs, two intermediate receiver balances, both request histories and three control credits.'
)
