#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { parseArgs } from 'node:util'
import { InputError } from '../src/input.mjs'
import { load } from '../src/read-json.mjs'
import { reconcileTable } from '../src/table.mjs'

const usage = 'Usage: epochweft-table [--deliveries] PLAN.json ROWS.json'
try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { deliveries: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  })
  if (values.help) console.log(usage)
  else {
    if (positionals.length !== 2) throw new InputError(usage)
    const [plan, rows] = await Promise.all(positionals.map(load))
    const report = reconcileTable(plan, rows, { deliveries: values.deliveries })
    console.log(JSON.stringify(report, null, 2))
    process.exitCode = { match: 0, mismatch: 1, inconclusive: 2 }[report.verdict]
  }
} catch (error) {
  if (!(error instanceof InputError || error.code?.startsWith('ERR_PARSE_ARGS') || error.syscall)) throw error
  console.error(JSON.stringify({ error: error.message }))
  process.exitCode = 64
}
