#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { readDocument } from '../../../src/read-json.mjs'
import { compareActivity } from './compare.mjs'

const load = (name) => readDocument(new URL(name, import.meta.url))
const args = process.argv.slice(2)
const flags = args.filter((arg) => arg.startsWith('-'))
const files = args.filter((arg) => !arg.startsWith('-'))
try {
  if (files.length > 1 || flags.some((f) => !['--pair', '--details'].includes(f)) ||
    flags.length !== new Set(flags).size) throw Error('options')
  const ref = await load('./cases.json')
  const actual = files.length ? await readDocument(files[0]) : await load('./activity.json')
  const pair = flags.includes('--pair')
  if (!files.length && pair) delete actual.value.data.h26644644
  const cases = pair ? ref.value.slice(0, 1) : ref.value
  const { observations, ...report } = compareActivity(cases, actual.value)
  const input = files.length ? 'operator response' : 'bundled replay'
  const extra = flags.includes('--details') ?
    { observations, caseSha256: ref.sha256, fileSha256: actual.sha256 } : {}
  console.log(JSON.stringify({ input, ...report, ...extra }, null, 2))
  process.exitCode = report.verdict === 'mismatch' ? 1 : report.verdict === 'insufficient' ? 2 : 0
} catch {
  console.error('Invalid input. Usage: node check.mjs [--pair] [--details] [response.json]')
  process.exitCode = 64
}
