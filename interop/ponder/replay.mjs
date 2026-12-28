// SPDX-License-Identifier: Apache-2.0
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { serve } from './recorded-rpc.mjs'
import { runIndexer } from './run-indexer.mjs'

import { verify as verifyInclusion } from './inclusion-verify.mjs'
const inclusion = process.argv[2] === '--inclusion'
const capture = JSON.parse(await readFile(inclusion ? 'inclusion-capture.json' : 'capture.json'))
const rpc = await serve(capture)
try {
  await runIndexer(
    rpc.endpoint,
    capture,
    rpc.replace,
    inclusion ? 'reports/inclusion-replay' : 'reports/replay',
    inclusion ? verifyInclusion : undefined
  )
  assert.equal(rpc.unknown.size, 0)
  assert.ok(rpc.calls.get('eth_getLogs') >= 2)
} finally {
  rpc.close()
}
