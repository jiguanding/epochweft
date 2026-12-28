// SPDX-License-Identifier: Apache-2.0
// Local fixture check. No external indexer or third-party result is implied.
import { InputError } from '../../src/input.mjs'
import { load } from '../../src/read-json.mjs'
import { reconcileTable } from '../../src/table.mjs'
import { activePlan } from './verify.mjs'
import { verify } from './inclusion-verify.mjs'

try {
  if (process.argv.length !== 4)
    throw new InputError('Usage: node inclusion-check.mjs BEFORE.json AFTER.json')
  const fixture = new URL('inclusion-capture.json', import.meta.url)
  const [capture, before, after] = await Promise.all([fixture, ...process.argv.slice(2)].map(load))
  const reports = [
    reconcileTable(activePlan(capture, capture.first), before),
    reconcileTable(activePlan(capture, capture.canonical), after),
  ]
  if (reports.some((r) => r.verdict === 'inconclusive' || r.gaps.length)) {
    if (reports.some((r) => r.verdict === 'mismatch')) {
      console.error(JSON.stringify(reports))
      process.exitCode = 1
    } else {
      console.error('Cannot establish inclusion without the original blockHash on every row.')
      process.exitCode = 2
    }
  } else {
    console.log(JSON.stringify(await verify(capture, before, after), null, 2))
  }
} catch (e) {
  console.error(e.message.slice(0, 500))
  process.exitCode = e instanceof InputError || e.syscall ? 64 : 1
}
