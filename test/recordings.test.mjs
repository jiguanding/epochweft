// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { verifyReads, compareReads } from '../interop/forge/check-reads.mjs'
import { load } from '../src/read-json.mjs'

function run(program, args, expected = 0) {
  const child = spawnSync(process.execPath, [program, ...args], { encoding: 'utf8', timeout: 15000 })
  assert.equal(child.status, expected, child.stderr + child.stdout.slice(0, 180))
  return JSON.parse(expected === 64 ? child.stderr : child.stdout)
}
const replay = (args = [], expected) => run('tools/check-replays.mjs', args, expected)
const path = 'interop/ponder/observations/'
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

test('offline review compares all four snapshots and every nonempty stale subset', () => {
  const r = replay()
  assert.equal(r.source, 'bundled')
  assert.equal(r.verdict, 'match')
  assert.deepEqual(
    r.cases.map((c) => c.name),
    ['order', 'inclusion']
  )
  for (const c of r.cases) {
    assert.deepEqual([c.controls.tried, c.controls.detected, c.controls.failures], [7, 7, []])
    assert.equal(c.original.counts.active, 3)
    assert.equal(c.replacement.counts.active, 3)
  }
  assert.equal(r.cases[1].sha256.after, hash(path + 'after.json'))
  assert.deepEqual(r.cases[1].controls.fullReuse.errors, Array(3).fill('BLOCK_MISMATCH'))
})

test('user-supplied inputs are labeled and stale, missing and invalid evidence stay distinct', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'epochweft-replay-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const args = ['--case', 'inclusion', path + 'before.json']
  const file = join(dir, 'replacement.json')
  const current = JSON.parse(readFileSync(path + 'after.json')).reverse()
  writeFileSync(file, JSON.stringify(current))
  const r = replay([...args, file])
  assert.equal(r.source, 'supplied')
  assert.equal(r.cases[0].sha256.after, hash(file))
  assert.equal(r.cases[0].controls.detected, 7)
  assert.ok(!JSON.stringify(r).includes(dir))
  const stale = replay([...args, path + 'before.json'], 1)
  assert.equal(stale.cases[0].controls, null)
  assert.equal(stale.cases[0].replacement.errors.length, 3)
  const gap = replay([...args, path + 'no-block-control.json'], 2)
  assert.equal(gap.cases[0].replacement.gaps.length, 3)
  assert.equal(gap.cases[0].controls, null)
  writeFileSync(file, '[{"id":1,"id":2}]')
  assert.match(replay([...args, file], 64).error, /duplicate/)
  replay(args, 64)
  replay(['--case', 'order', '--case', 'inclusion'], 64)
})

test('match raw Forge windows and independently recorded balance calls', async () => {
  for (const [name, skip, logs, requestReads, shareReads] of [
    ['altitude', 28, 2, 4, 1],
    ['plether', 42, 8, 6, 2],
    ['revisit', 42, 12, 8, 2],
  ]) {
    const result = run('tools/check-forge.mjs', [
      'examples/' + name + '.json',
      'interop/forge/runs/' + name + '.json',
      String(skip),
    ])
    assert.equal(result.comparedLogs, logs)
    assert.deepEqual(result.differences, [])
    assert.deepEqual(await compareReads(name), {
      requestReads,
      shareReads,
      initialBalanceAssumedZero: name === 'altitude',
    })
  }
})

test('reject a different intermediate value even if the closing read is unchanged', async () => {
  const sample = await load('examples/revisit.json')
  const points = (await load('examples/revisit-checkpoints.json')).checkpoints
  const raw = readFileSync('interop/forge/reads/revisit.txt', 'utf8')
  assert.throws(
    () => verifyReads(sample, points, raw.replace('[Return] 70000000', '[Return] 70000001'), false),
    /getter sequence/
  )
})

test('Centrifuge extract preserves all request logs and the bounded claim window', () => {
  const c = run('interop/centrifuge/compare.mjs', [])
  assert.equal(c.verdict, 'aggregate-only')
  assert.equal(c.requestEvidence.depositRequests, 3)
  assert.equal(c.requestEvidence.earlierReceipts, 1)
})
