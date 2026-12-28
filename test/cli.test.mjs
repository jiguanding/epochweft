// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

function run(...args) {
  const result = spawnSync(process.execPath, ['bin/epochweft.mjs', ...args], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 10000
  })
  assert.ifError(result.error)
  return result
}

test('a CI gate can require ID-level evidence', () => {
  const good = run('--require-ids', '--credits', 'examples/credits.json', 'examples/plether.json')
  assert.equal(good.status, 0)
  assert.equal(JSON.parse(good.stdout).verdict, 'attributed')
  const wrong = run('--credits', 'examples/swapped-credits.json', 'examples/plether.json')
  assert.equal(wrong.status, 1)
  assert.equal(JSON.parse(wrong.stdout).errors.length, 2)
  const projected = run('--deposit-only', '--require-ids', 'examples/plether.json')
  assert.equal(projected.status, 2)
  assert.equal(JSON.parse(projected.stdout).verdict, 'unresolved')
  assert.equal(run('examples/altitude.json').status, 0)
  assert.equal(run('--require-ids', 'examples/altitude.json').status, 2)
})

test('help, invalid options and malformed inputs have distinct behavior', t => {
  const fileDir = mkdtempSync(join(tmpdir(), 'epochweft-'))
  t.after(() => rmSync(fileDir, { recursive: true, force: true }))
  const file = join(fileDir, 'input.json')
  assert.equal(run('-h').status, 0)
  writeFileSync(file, '{')
  for (const args of [[], ['--unknown'], [file], [fileDir], [join(fileDir, 'absent')]]) {
    const res = run(...args)
    assert.equal(res.status, 64)
    assert.equal(res.stdout, '')
    assert.ok(JSON.parse(res.stderr).error)
  }
  writeFileSync(file, ' '.repeat(4 * 1024 * 1024 + 1))
  assert.equal(run(file).status, 64)
})

test('compare the exact claim window in a successful, single-test Forge JSON report', async t => {
  const { readFile } = await import('node:fs/promises')
  const fixture = JSON.parse(await readFile(new URL('../examples/altitude.json', import.meta.url)))
  const dir = mkdtempSync(join(tmpdir(), 'epochweft-forge-'))
  const path = join(dir, 'forge.json')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const one = { status: 'Success', logs: [{}, ...fixture.receipt.logs] }
  const tests = { 'testDeposit()': one }
  const report = { 'Test.t.sol:Test': { test_results: tests } }
  function check(offset = '1') {
    writeFileSync(path, JSON.stringify(report))
    return spawnSync(process.execPath, ['tools/check-forge.mjs', 'examples/altitude.json', path, offset], {
      cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 10000
    })
  }
  assert.equal(check().status, 0)
  assert.equal(check('2').status, 1)
  one.logs[2].data = '0x'
  const changed = check()
  assert.equal(changed.status, 1)
  assert.deepEqual(JSON.parse(changed.stdout).differences, [{ logOffset: 1, fields: ['data'] }])
  assert.equal(check('-1').status, 64)
  one.status = 'Failure'
  assert.equal(check().status, 64)
  one.status = 'Success'
  tests['otherTest()'] = one
  assert.equal(check().status, 64)
})

test('checkpoints are opt-in, and explicit file options cannot overwrite one another', () => {
  const c = 'examples/plether.json'
  const observations = 'examples/plether-checkpoints.json'
  const a = run('--checkpoints', observations, '--credits', 'examples/credits.json', c)
  assert.equal(a.status, 0)
  assert.equal(JSON.parse(a.stdout).checkpointsCompared, 1)
  assert.equal(run('--checkpoints', observations, '--deposit-only', c).status, 64)
  assert.equal(run('--checkpoints', observations, '--checkpoints=' + observations, c).status, 64)
  assert.equal(run('--credits', 'examples/swapped-credits.json', '--credits', 'examples/credits.json', c).status, 64)
})

test('reject duplicate JSON keys, including escaped spellings in a nested object', async t => {
  const { readFile } = await import('node:fs/promises')
  const input = await readFile(new URL('../examples/plether.json', import.meta.url), 'utf8')
  const dir = mkdtempSync(join(tmpdir(), 'epochweft-keys-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'input.json')
  for (const extra of ['"requestId" : "1"', '"request\\u0049d":"2"']) {
    writeFileSync(file, input.replace('"requestId":', extra + ', "requestId":'))
    const result = run(file)
    assert.equal(result.status, 64)
    assert.match(JSON.parse(result.stderr).error, /duplicate JSON/)
  }
  const valid = JSON.parse(input)
  valid.extra = [{ a: '}:{"a":3}' }, { a: '"quoted"\\' }, { a: 'a:b' }]
  writeFileSync(file, JSON.stringify(valid))
  assert.equal(run(file).status, 0)
})
