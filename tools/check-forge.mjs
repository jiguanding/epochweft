#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { check, InputError, object, rows } from '../src/input.mjs'
import { load } from '../src/read-json.mjs'
import { reconcile } from '../src/reconcile.mjs'

async function verify() {
  const [file, run, skip] = process.argv.slice(2)
  check(process.argv.length === 5 && /^(0|[1-9][0-9]{0,6})$/.test(skip),
    'Usage: node tools/check-forge.mjs CASE.json RUN.json SETUP_LOG_COUNT')
  const fixture = await load(file)
  const result = reconcile(fixture)
  check(result.verdict !== 'mismatch', 'expected an internally consistent case')
  const suites = Object.values(object(await load(run), 'Forge report'))
  check(suites.length === 1, 'select one Forge suite')
  const tests = Object.entries(object(object(suites[0], 'suite').test_results, 'test_results'))
  check(tests.length === 1, 'select one Forge test')
  const [name, test] = tests[0]
  check(object(test, 'test').status === 'Success', 'the selected test did not pass')
  const observed = rows(test.logs, 'test.logs', 16384).slice(Number(skip))
  const expected = fixture.receipt.logs
  check(observed.length > 0, 'empty claim window, use forge test --json -vv and check the offset')
  const differences = []
  if (observed.length !== expected.length) differences.push({ field: 'length', expected: expected.length, actual: observed.length })
  for (const [i, log] of observed.entries()) {
    if (i >= expected.length) break
    object(log, 'Forge log')
    const fields = ['address', 'data'].filter(k => typeof log[k] !== 'string' ||
      log[k].toLowerCase() !== expected[i][k].toLowerCase())
    const topics = rows(log.topics, 'Forge topics', 4)
    if (topics.length !== expected[i].topics.length || topics.some((t, j) =>
      typeof t !== 'string' || t.toLowerCase() !== expected[i].topics[j].toLowerCase())) fields.push('topics')
    if (fields.length) differences.push({ logOffset: i, fields })
  }
  console.log(JSON.stringify({ name, setupLogs: Number(skip), comparedLogs: Math.min(observed.length, expected.length), differences }, null, 2))
  return differences.length ? 1 : 0
}

try {
  process.exitCode = await verify()
} catch (error) {
  if (!(error instanceof InputError || error.syscall)) throw error
  console.error(JSON.stringify({ error: error.message }))
  process.exitCode = 64
}
