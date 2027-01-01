// SPDX-License-Identifier: Apache-2.0
import { spawn, execFileSync } from 'node:child_process'
import { createServer, createConnection } from 'node:net'
import { randomUUID } from 'node:crypto'
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  openSync,
  closeSync,
} from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { serve } from '../ponder/recorded-rpc.mjs'
import { verify, matches } from './check.mjs'
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const fixture = '../ponder/'
const run = (file, args, opts = {}) =>
  execFileSync(file, args, {
    encoding: 'utf8',
    timeout: 25000,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  }).trim()
const docker = (...args) => run('docker', args)
const tmpPW = randomUUID()
const sql = (query) =>
  docker(
    'exec',
    db,
    'psql',
    '-U',
    'postgres',
    '-d',
    'epoch',
    '-XAt',
    '-c',
    query,
  )
const root = 'reports/' + new Date().toISOString().replaceAll(':', '-')
mkdirSync(root, { recursive: true })
const save = (name, data) =>
  writeFileSync(
    root + '/' + name + '.json',
    JSON.stringify(data, null, 2) + '\n',
  )
const log = openSync(root + '/indexer.log', 'w')
const capture = JSON.parse(readFileSync(fixture + 'inclusion-capture.json'))
const rpc = await serve(capture)
let db, child
const fields = [
  'id',
  'chainId',
  'blockHash',
  'transactionHash',
  'logIndex',
  'vault',
  'controller',
  'receiver',
  'requestId',
  'assets',
  'shares',
]
async function snapshot(phase) {
  const height =
    phase === 'before'
      ? Number(capture.first.block.number)
      : Number(capture.tip.number)
  // Wait for the indexer, never for a particular row count or block hash in Claim.
  for (let i = 0; i < 90; i++) {
    await pause(400)
    if (child.exitCode !== null || child.signalCode)
      throw Error('Indexer stopped. See ' + root + '/indexer.log')
    const trace = readFileSync(root + '/indexer.log', 'utf8')
    if (
      !trace.includes('progress: ' + height) ||
      !trace.includes('Ready. Fully indexed for queries.')
    )
      continue
    const rows = JSON.parse(
      sql(
        `select coalesce(json_agg(t),'[]') from (select ${fields.map((f) => '"' + f + '"').join(',')} from public."Claim" order by "chainId","blockHash","logIndex") t`,
      ),
    )
    save(phase, rows)
    assert(
      matches(rows, phase),
      'Complete table differs from ' + phase + ' export',
    )
    console.log(phase, height, rows.length)
    return rows
  }
  throw Error(
    'Timed out during ' + phase + '. Inspect ' + root + '/indexer.log',
  )
}
try {
  const s = createServer().listen(0, '127.0.0.1')
  await once(s, 'listening')
  const port = String(s.address().port)
  s.close()
  db = run(
    'docker',
    [
      'run',
      '--rm',
      '-d',
      '--pull=never',
      '-e',
      'POSTGRES_PASSWORD',
      '-e',
      'POSTGRES_DB=epoch',
      '-p',
      '127.0.0.1::5432',
      'postgres:17-alpine',
    ],
    { env: { ...process.env, POSTGRES_PASSWORD: tmpPW } },
  )
  const pgPort = docker('port', db, '5432/tcp').split(':').at(-1)
  for (let i = 0; i < 60; i++) {
    try {
      docker(
        'exec',
        db,
        'pg_isready',
        '-h',
        '127.0.0.1',
        '-U',
        'postgres',
        '-d',
        'epoch',
      )
      // Container readiness can precede Docker Desktop's host port forwarding.
      const socket = createConnection(Number(pgPort), '127.0.0.1')
      try {
        await once(socket, 'connect', { signal: AbortSignal.timeout(1500) })
      } finally {
        socket.destroy()
      }
      break
    } catch (error) {
      if (i === 59) throw error
      await pause(300)
    }
  }
  console.log(root, port, rpc.endpoint)
  child = spawn(process.execPath, ['node_modules/envio/bin.mjs', 'dev'], {
    stdio: ['pipe', log, log],
    env: {
      NO_PROXY: 'localhost,127.0.0.1',
      no_proxy: 'localhost,127.0.0.1',
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      ENVIO_PG_USER: 'postgres',
      ENVIO_PG_HOST: '127.0.0.1',
      ENVIO_PG_PORT: pgPort,
      ENVIO_PG_PASSWORD: tmpPW,
      ENVIO_PG_DATABASE: 'epoch',
      LOG_LEVEL: 'trace',
      ENVIO_TUI: 'false',
      ENVIO_HASURA: 'false',
      ENVIO_INDEXER_PORT: port,
      ENVIO_RPC_URL: rpc.endpoint,
    },
  })
  const before = await snapshot('before')
  await pause(1000)
  rpc.replace()
  const after = await snapshot('after')
  assert.equal(rpc.unknown.size, 0)
  const result = verify(before, after)
  const trace = readFileSync(root + '/indexer.log', 'utf8')
  assert(trace.includes('Blockchain reorg detected'))
  assert(trace.includes('rollbackedEvents: 3.0'))
  assert(trace.includes('targetBlockNumber: 1'))
  assert(trace.includes('fromBlock: 2'))
  assert(trace.includes('toBlock: 1'))
  const deleted = trace
    .split('Rollback entity changes')
    .at(-1)
    .split('upserted:')[0]
  assert(trace.includes('Rollback entity changes'))
  for (const row of before) assert(deleted.includes(row.id))
  const check = JSON.parse(
    run(process.execPath, [
      fixture + 'inclusion-check.mjs',
      root + '/before.json',
      root + '/after.json',
    ]),
  )
  save('inclusion', check)
  const summary = {
    indexer: 'envio dev',
    version: JSON.parse(readFileSync('node_modules/envio/package.json'))
      .version,
    node: process.version,
    postgres: sql('show server_version'),
    rollback: {from: 2, to: 1, deleted: before.map(row => row.id)},
    source: 'recorded Anvil RPC',
    ...result,
  }
  save('result', summary)
  console.log(summary)
} finally {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM')
    await Promise.race([once(child, 'exit'), pause(1800)])
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
  }
  closeSync(log)
  save('rpc', {
    calls: Object.fromEntries(rpc.calls),
    unknown: [...rpc.unknown],
  })
  rpc.close()
  if (db) docker('rm', '-f', db)
}
