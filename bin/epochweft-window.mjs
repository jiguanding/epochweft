#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { sqlSnapshot } from '../src/sql.mjs'
import { readDocument, readJsonLines } from '../src/read-json.mjs'
import { compareWindow } from '../src/window.mjs'
import { InputError } from '../src/input.mjs'

const args = process.argv.slice(2)
const summary = args.includes('--summary')
const usage =
  'epochweft-window [--summary] [--sql] [--allow-totals] [--reference-sha256 HEX] REFERENCE.json EXPORT.json'
const counts = (list) =>
  list.reduce((acc, d) => {
    acc[d.code] = (acc[d.code] ?? 0) + 1
    return acc
  }, {})
try {
  const seen = new Set()
  let pin
  while (args[0]?.startsWith('--')) {
    const option = args.shift()
    if (seen.has(option)) throw new InputError(usage)
    seen.add(option)
    if (option === '--reference-sha256') {
      pin = args.shift()
      if (!/^[0-9a-f]{64}$/.test(pin ?? ''))
        throw new InputError('expected a lowercase SHA-256 digest')
    } else if (option !== '--sql' && option !== '--summary' && option !== '--allow-totals') throw new InputError(usage)
  }
  if (args.length !== 2 || args.some((p) => p.startsWith('-'))) throw new InputError(usage)
  const ref = await readDocument(args[0])
  if (pin && ref.sha256 !== pin) throw new InputError('reference digest differs from supplied pin')
  const actual = seen.has('--sql') ? await readJsonLines(args[1]) : await readDocument(args[1])
  if (seen.has('--sql')) actual.value = sqlSnapshot(actual.value)
  const report = compareWindow(ref.value, actual.value, { allowTotals: seen.has('--allow-totals') })
  const { scope, referenceEndHash, errors, gaps, ...brief } = report
  const result = summary
    ? { ...brief, errors: counts(errors), gaps: counts(gaps) }
    : { ...report, sha256: { reference: ref.sha256, export: actual.sha256 } }
  console.log(JSON.stringify({ ...result, referencePinMatched: pin ? true : null }, null, 2))
  process.exitCode = report.verdict === 'mismatch' ? 1 : report.verdict === 'insufficient' ? 2 : 0
} catch (e) {
  console.error(
    JSON.stringify({
      verdict: 'invalid',
      message: summary
        ? 'invalid input or options'
        : e instanceof InputError
          ? e.message
          : 'Unable to read input',
    })
  )
  process.exitCode = 64
}
