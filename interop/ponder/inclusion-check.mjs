// SPDX-License-Identifier: Apache-2.0
// Local fixture check. No external indexer or third-party result is implied.
import { load } from '../../src/read-json.mjs'
import { verify } from './inclusion-verify.mjs'
if (process.argv.length !== 4) {
  console.error('Usage: node inclusion-check.mjs BEFORE.json AFTER.json')
  process.exit(64)
}
const [a, b] = process.argv.slice(2)
const [capture, before, after] = await Promise.all(['inclusion-capture.json', a, b].map(load))
for (const rows of [before, after]) {
  if (!Array.isArray(rows) || rows.some((r) => typeof r?.blockHash !== 'string')) {
    console.error('Cannot establish inclusion without the original blockHash on every row.')
    process.exit(2)
  }
}
try {
  console.log(JSON.stringify(await verify(capture, before, after), null, 2))
} catch (e) {
  console.error(e.message.slice(0, 500))
  process.exitCode = 1
}
