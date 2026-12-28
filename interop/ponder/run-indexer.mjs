// SPDX-License-Identifier: Apache-2.0
import { once } from 'node:events'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { writeFile, mkdir } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { verify as verifyReorder } from './verify.mjs'

export async function availablePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((done) => server.close(done))
  return port
}

export async function runIndexer(endpoint, capture, replace, folder, verify = verifyReorder) {
  const port = await availablePort()
  const proc = spawn(
    process.execPath,
    [
      'node_modules/ponder/dist/esm/bin/ponder.js',
      '--log-level',
      'debug',
      'start',
      '--schema',
      'epochweft',
      '--port',
      String(port),
      '--hostname',
      '127.0.0.1'
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        PONDER_TELEMETRY_DISABLED: '1',
        REPLAY_RPC: endpoint,
        REPLAY_VAULT: capture.vault
      }
    }
  )
  const closed = once(proc, 'close')
  let log = ''
  const collect = (s) => {
    log = (log + s).slice(-40000)
  }
  proc.stdout.setEncoding('utf8').on('data', collect)
  proc.stderr.setEncoding('utf8').on('data', collect)
  async function table(hash) {
    const deadline = Date.now() + 45000
    while (Date.now() < deadline) {
      if (proc.exitCode !== null || proc.signalCode) throw new Error('Ponder stopped unexpectedly')
      const r = await fetch('http://127.0.0.1:' + port + '/claims', {
        signal: AbortSignal.timeout(2000)
      }).catch(() => null)
      if (r?.ok) {
        const rows = await r.json()
        if (rows.some((row) => row.blockHash === hash)) return rows
      }
      await wait(150)
    }
    throw new Error('Timed out waiting for the database to contain block ' + hash)
  }
  try {
    const before = await table(capture.first.block.hash)
    console.log('Original table:', before.map((x) => x.requestId).join(', '))
    await replace()
    const after = await table(capture.canonical.block.hash)
    console.log('Replacement table:', after.map((x) => x.requestId).join(', '))
    const result = await verify(capture, before, after)
    await mkdir(folder, { recursive: true })
    const selected = log
      .split('\n')
      .filter((line) => /Connected to database|Reconciled reorg|Reverted reorged database rows/.test(line))
    for (const line of selected) console.log(line)
    for (const [file, data] of Object.entries({ before, after, result })) {
      await writeFile(folder + '/' + file + '.json', JSON.stringify(data, null, 2) + '\n')
    }
    console.log('Both branches matched. Stale rows rejected.', folder)
  } catch (error) {
    console.error(log.slice(-3000))
    throw error
  } finally {
    if (proc.exitCode === null) proc.kill('SIGTERM')
    const timer = setTimeout(() => proc.kill('SIGKILL'), 5000)
    try {
      await closed
    } finally {
      clearTimeout(timer)
    }
  }
}
