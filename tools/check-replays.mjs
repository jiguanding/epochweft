#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { parseArgs } from 'node:util'
import { InputError, check } from '../src/input.mjs'
import { load, readDocument } from '../src/read-json.mjs'
import { reconcileTable } from '../src/table.mjs'
import { activePlan } from '../interop/ponder/verify.mjs'

const usage = 'Usage: node tools/check-replays.mjs [--case order|inclusion BEFORE.json AFTER.json]'
const local = (path) => new URL('../interop/ponder/' + path + '.json', import.meta.url)
const verdict = (reports) =>
  reports.some((r) => r.verdict === 'mismatch')
    ? 'mismatch'
    : reports.some((r) => r.verdict === 'inconclusive')
      ? 'inconclusive'
      : 'match'

// The two recordings each have three occurrences on both branches. Use all
// seven nonempty subsets. Preserve each old row's original inclusion fields.
function controls(plan, before, after, scenario) {
  check(before.length === 3 && after.length === 3, 'expected three occurrences on each fixture branch')
  const byIndex = new Map(before.map((row) => [BigInt(row.logIndex), row]))
  const results = []
  for (let mask = 1; mask < 8; mask++) {
    const staleIndices = []
    const rows = after.map((row, i) => {
      const position = BigInt(row.logIndex)
      const old = byIndex.get(position)
      check(old, 'fixtures must share block-wide positions')
      if (!(mask & (1 << i))) return row
      staleIndices.push('0x' + position.toString(16))
      return old
    })
    const report = reconcileTable(plan, rows)
    const expected = scenario === 'inclusion' ? ['BLOCK_MISMATCH'] : ['EXTRA_ROW', 'MISSING_ROW']
    const errors = report.errors.map((e) => e.code)
    const detected =
      report.verdict === 'mismatch' &&
      expected.every((code) => errors.filter((c) => c === code).length === staleIndices.length) &&
      errors.length === expected.length * staleIndices.length
    results.push({ staleIndices, detected, errors })
  }
  return results
}

async function review(name, paths) {
  const order = name === 'order'
  const base = 'observations/' + (order ? 'order-' : '')
  const files = paths.length ? paths : [local(base + 'before'), local(base + 'after')]
  const [capture, before, after] = await Promise.all(
    [local(order ? 'capture' : 'inclusion-capture'), ...files].map(readDocument)
  )
  const original = activePlan(capture.value, capture.value.first)
  const replacement = activePlan(capture.value, capture.value.canonical)
  const a = reconcileTable(original, before.value)
  const b = reconcileTable(replacement, after.value)
  const outcome = verdict([a, b])
  const tests = outcome === 'match' ? controls(replacement, before.value, after.value, name) : []
  return {
    name,
    verdict: tests.some((test) => !test.detected) ? 'mismatch' : outcome,
    sha256: { recording: capture.sha256, before: before.sha256, after: after.sha256 },
    original: a,
    replacement: b,
    controls: tests.length
      ? {
          tried: tests.length,
          detected: tests.filter((t) => t.detected).length,
          fullReuse: tests.at(-1),
          failures: tests.filter((t) => !t.detected),
        }
      : null,
  }
}
async function main() {
  const { values, positionals, tokens } = parseArgs({
    tokens: true,
    allowPositionals: true,
    options: { case: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  })
  if (values.help) {
    console.log(usage)
    return 0
  }
  check(tokens.filter((t) => t.kind === 'option' && t.name === 'case').length <= 1, usage)
  const selected = values.case
  check(selected === undefined || ['inclusion', 'order'].includes(selected), usage)
  check(positionals.length === 0 || (selected !== undefined && positionals.length === 2), usage)
  const cases = []
  for (const name of selected ? [selected] : ['order', 'inclusion'])
    cases.push(await review(name, positionals))
  const { version } = await load(new URL('../package.json', import.meta.url))
  const result = {
    format: 1,
    version,
    source: positionals.length ? 'supplied' : 'bundled',
    verdict: verdict(cases),
    cases,
  }
  console.log(JSON.stringify(result, null, 2))
  return { match: 0, mismatch: 1, inconclusive: 2 }[result.verdict]
}

try {
  process.exitCode = await main()
} catch (error) {
  if (!(error instanceof InputError || error.syscall || error.code?.startsWith('ERR_PARSE_ARGS'))) throw error
  console.error(JSON.stringify({ error: error.message }))
  process.exitCode = 64
}
