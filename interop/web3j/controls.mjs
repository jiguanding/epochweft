// SPDX-License-Identifier: Apache-2.0
import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { InputError, reconcile } from '../../src/reconcile.mjs'

const [, , java, classpath] = process.argv
const base = JSON.parse(readFileSync('../../examples/rounded.json'))
const temp = mkdtempSync(join(tmpdir(), 'epochweft-java-'))
const file = join(temp, 'case.json')
const output = join(temp, 'rows.json')
function run(sample) {
  writeFileSync(file, JSON.stringify(sample))
  return spawnSync(java, ['-Xmx128m', '-cp', classpath, 'ExportClaims', '--case', file, temp], {
    encoding: 'utf8',
    timeout: 20000,
  })
}

try {
  const sample = structuredClone(base)
  // Indices exceed the JS safe integer range. A string sort or floating-
  // point conversion changes the occurrence order or loses the marker.
  for (const [i, log] of sample.receipt.logs.entries()) {
    log.logIndex = '0x' + ((1n << 80n) - 4n + BigInt(i)).toString(16)
  }
  sample.receipt.logs.reverse()
  const good = run(sample)
  assert.equal(good.status, 0, good.stderr)
  const credits = JSON.parse(readFileSync(output))
  const report = reconcile(sample, { credits })
  assert.equal(report.verdict, 'attributed')
  assert.deepEqual(credits.claims, report.claims)
  const edits = [
    (rows) => {
      rows[2].removed = true
    },
    (rows) => {
      rows[2].address = base.controller
    },
    (rows) => {
      rows[2].logIndex = '0x9'
    },
    (rows) => {
      rows[2].logIndex = '0x3'
    },
    (rows) => {
      rows[2].topics[1] = '0x' + '0'.repeat(64)
    },
    (rows) => {
      rows[2].data = '0x01'
    },
    (rows) => {
      rows[1].topics[1] = '0x1' + rows[1].topics[1].slice(3)
    },
    (rows) => {
      rows[3].transactionHash = '0x' + 'f'.repeat(64)
    },
    (rows) => {
      rows.push({ ...rows[2], logIndex: '0xa' })
    },
  ]
  for (const edit of edits) {
    const invalid = structuredClone(base)
    edit(invalid.receipt.logs)
    assert.throws(() => reconcile(invalid), InputError)
    const bad = run(invalid)
    assert.equal(bad.status, 1, bad.stderr)
    assert.match(bad.stderr, /IllegalArgumentException/)
  }
  console.log(
    'Checked large reversed log indices and',
    edits.length,
    'malformed projections with both decoders.'
  )
} finally {
  rmSync(temp, { recursive: true, force: true })
}
