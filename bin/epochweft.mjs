#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { load } from '../src/read-json.mjs'
import { parseArgs } from 'node:util'
import { reconcile, InputError } from '../src/reconcile.mjs'

const usage = 'Usage: epochweft [--deposit-only] [--require-ids] [--credits FILE] CASE.json'

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      credits: { type: 'string' },
      'deposit-only': { type: 'boolean' },
      'require-ids': { type: 'boolean' }
    }
  })
  if (values.help) {
    console.log(usage)
    return 0
  }
  if (positionals.length !== 1) throw new InputError(usage)
  const report = reconcile(await load(positionals[0]), {
    depositOnly: values['deposit-only'],
    credits: values.credits === undefined ? undefined : await load(values.credits)
  })
  console.log(JSON.stringify(report, null, 2))
  if (report.verdict === 'mismatch') return 1
  return values['require-ids'] && report.verdict !== 'attributed' ? 2 : 0
}

try {
  process.exitCode = await main()
} catch (error) {
  if (!(error instanceof InputError || error.code?.startsWith('ERR_PARSE_ARGS') || error.syscall)) throw error
  console.error(JSON.stringify({ error: error.message }))
  process.exitCode = 64
}
