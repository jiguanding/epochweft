// SPDX-License-Identifier: Apache-2.0
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { serve } from './recorded-rpc.mjs'
import { runIndexer } from './run-indexer.mjs'

const capture = JSON.parse(await readFile('capture.json'))
const rpc = await serve(capture)
try {
  await runIndexer(rpc.endpoint, capture, rpc.replace, 'reports/replay')
  assert.equal(rpc.unknown.size, 0)
  assert.ok(rpc.calls.get('eth_getLogs') >= 2)
} finally {
  rpc.close()
}
