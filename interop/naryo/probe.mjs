// SPDX-License-Identifier: Apache-2.0
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const revision = '45087874b5740753510ae0c650702e14db95b32b'
const base = `https://raw.githubusercontent.com/LF-Decentralized-Trust-labs/Naryo/${revision}/core/src/main/java/io/naryo/domain`
const folder = mkdtempSync(join(tmpdir(), 'epochweft-model-'))
const here = (name) => fileURLToPath(new URL(name, import.meta.url))
const capture = JSON.parse(readFileSync(here('../ponder/inclusion-capture.json')))
const decimal = (x) => BigInt(x).toString()

function download(url, name, digest) {
  const dest = join(folder, name)
  execFileSync('curl', ['-fsSL', '--proto', '=https', '--max-time', '45', '-o', dest, url])
  if (createHash('sha256').update(readFileSync(dest)).digest('hex') !== digest) {
    throw new Error('Unexpected file content for ' + name)
  }
  return dest
}

const files = {
  'event/contract/ContractEvent.java': 'a7cc12ab81f71c9af4526eda42db6fe4d27b75d88286cffe16f29c91735b4108',
  'event/contract/ContractEventParameter.java':
    '2d93f14f19f949c1a26f9c06da30bb47910bd79c8b7a8516f48c2b5cc415c0d7',
  'event/Event.java': '305e137964907af6395e3589d042b2ba7d4b92e5669540aea873db18a74f8418',
  'event/EventType.java': '1db9b87147f6a4b0becb1017c46fc6ca43d736135163cd3b6b9956d5442327f0',
  'common/event/ContractEventStatus.java': '49b34bfe1c65339397d323058666c29094dd69dbdad1749405699dcab38d41c8',
  'common/event/EventName.java': 'df1beb6cc3899646d1273d46f0956636283760685a66958be7f031725756d0cd',
  'common/ParameterType.java': '10efce4e4051d8f906d1f402a5d10058e7e1d9d4f3823c72083f2d118ebd33a7',
}

try {
  const lombok = download(
    'https://repo.maven.apache.org/maven2/org/projectlombok/lombok/1.18.42/lombok-1.18.42.jar',
    'lombok.jar',
    '3488a4e9994c26596baaceebee58cad36a50e3bdaec5be72b5834d3c3b560306'
  )
  const sources = Object.entries(files).map(([path, hash]) =>
    download(base + '/' + path, path.split('/').at(-1), hash)
  )
  execFileSync(
    'javac',
    [
      '-J-Xmx256m',
      '-cp',
      lombok,
      '-processorpath',
      lombok,
      '-d',
      folder,
      ...sources,
      here('InclusionProbe.java'),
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
  execFileSync('java', ['-Xmx128m', '-cp', folder, 'InclusionProbe'], {
    input: rows.join('\n'),
    stdio: ['pipe', 'inherit', 'inherit'],
  })
} finally {
  rmSync(folder, { recursive: true, force: true })
}
