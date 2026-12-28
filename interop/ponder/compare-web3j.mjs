// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { exportCredits } from './verify.mjs'

const read = async (file) => JSON.parse(await readFile(file, 'utf8'))
for (const stage of ['before', 'after']) {
  const indexed = exportCredits(await read('reports/replay/' + stage + '.json'))
  const decoded = await read('../web3j/build/exports/' + stage + '.json')
  assert.deepEqual(indexed, decoded)
  console.log(stage, 'Ponder and Web3j agree on scope and', indexed.claims.length, 'log occurrences')
}
