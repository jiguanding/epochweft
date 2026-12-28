// SPDX-License-Identifier: Apache-2.0
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const trigger = process.argv[2] === '--trigger'
if (process.argv.length !== (trigger ? 3 : 2)) {
  console.error('Usage: node interop/naryo/probe.mjs [--trigger]')
  process.exit(64)
}
const folder = mkdtempSync(join(tmpdir(), 'epochweft-model-'))
const here = (name) => fileURLToPath(new URL(name, import.meta.url))
const pins = JSON.parse(readFileSync(here('pins.json')))
const capture = JSON.parse(readFileSync(here('../ponder/inclusion-capture.json')))
const decimal = (x) => BigInt(x).toString()

function download(url, name, digest) {
  const dest = join(folder, name)
  execFileSync('curl', [
    '-q',
    '-fsSL',
    '--proto',
    '=https',
    '--retry',
    '2',
    '--max-time',
    '45',
    '-o',
    dest,
    url,
  ])
  if (createHash('sha256').update(readFileSync(dest)).digest('hex') !== digest) {
    throw new Error('Unexpected file content for ' + name)
  }
  return dest
}

function fetchGroup(base, group) {
  return Object.entries(group).map(([path, hash]) => download(base + '/' + path, basename(path), hash))
}

try {
  const maven = 'https://repo.maven.apache.org/maven2'
  const base =
    'https://raw.githubusercontent.com/LF-Decentralized-Trust-labs/Naryo/' +
    pins.revision +
    '/core/src/main/java/io/naryo'
  const [lombok] = fetchGroup(maven, pins.compiler)
  const dependencies = trigger ? fetchGroup(maven, pins.libraries) : []
  const sources = fetchGroup(base, trigger ? { ...pins.model, ...pins.trigger } : pins.model)
  const classpath = (...paths) => paths.concat(dependencies).join(delimiter)
  execFileSync(
    'javac',
    [
      '-J-Xmx256m',
      '--release',
      '21',
      '-cp',
      classpath(lombok),
      '-processorpath',
      lombok,
      '-d',
      folder,
      ...sources,
      here('InclusionProbe.java'),
      ...(trigger ? [here('TriggerProbe.java')] : []),
    ],
    { stdio: 'inherit' }
  )

  const rows = []
  for (const name of ['first', 'canonical']) {
    const { receipt, block } = capture[name]
    for (const log of receipt.logs) {
      if (
        log.address.toLowerCase() !== capture.vault.toLowerCase() ||
        log.topics[0] !== '0xc8197a089ec2003591435379ca022bc0c4fe9f8f143b62d3016b396c8b166cc3'
      )
        continue
      rows.push(
        [
          name,
          log.transactionHash,
          decimal(log.logIndex),
          decimal(log.blockNumber),
          log.blockHash,
          log.address,
          receipt.from,
          decimal(block.timestamp),
        ].join('\t')
      )
    }
  }
  const run = (name) =>
    execFileSync('java', ['-Xmx128m', '-cp', classpath(folder), name], {
      input: rows.join('\n'),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'inherit'],
    })
  const identity = run('InclusionProbe')
  if (trigger) process.stdout.write(run('TriggerProbe'))
  else process.stdout.write(identity)
} finally {
  rmSync(folder, { recursive: true, force: true })
}
