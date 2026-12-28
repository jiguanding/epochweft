// SPDX-License-Identifier: Apache-2.0
import { check, hex, index, object, rows } from './input.mjs'

// The complete signatures and the source of each layout are in docs/evidence.md.
const DEPOSIT = '0xdcbc1c05240f31ff3ad067ef1ee35ce4997762752e3a095284754544f4c709d7'
const LEGACY = '0xcc606a86f4c33c548838ac670418aa7d1bc41c7d7f8fa7b6bfbf61be11dea036'
const ASYNC = '0xc8197a089ec2003591435379ca022bc0c4fe9f8f143b62d3016b396c8b166cc3'
const ROUTED = '0xf14e8af31dc8407c9b0a795c70d7ff6be1aeb4dfa9c832151cb8372e3876dcf7'

function asAddress(word) {
  check(word.startsWith('0x' + '0'.repeat(24)), 'nonzero padding in an indexed address')
  return '0x' + word.slice(-40)
}

function decode(log, topics, logIndex) {
  const kind = topics[0]
  check(topics.length === (kind === ASYNC ? 4 : 3), 'unexpected topic count at ' + logIndex)
  const data = hex(log.data, 64, 'event data')
  const row = {
    logIndex,
    controller: asAddress(topics[1]),
    assets: BigInt(data.slice(0, 66)),
    shares: BigInt('0x' + data.slice(66))
  }
  if (kind !== LEGACY) row.receiver = asAddress(topics[2])
  if (kind !== DEPOSIT) row.requestId = BigInt(topics.at(-1)).toString()
  return row
}

// Check the whole receipt's identities before projecting onto the selected vault.
export function readReceipt(receipt, scope, profile) {
  check(receipt.status === '0x1', 'a successful mined receipt is required')
  const seen = new Set()
  const events = { deposits: [], legacy: [], details: [], ignored: 0 }
  for (const log of rows(receipt.logs, 'receipt.logs')) {
    object(log, 'log')
    const logIndex = index(log.logIndex)
    check(!seen.has(logIndex), 'duplicate logIndex ' + logIndex)
    seen.add(logIndex)
    check(log.removed === undefined || log.removed === false, 'removed log at ' + logIndex)
    for (const key of ['transactionHash', 'blockHash']) {
      if (log[key] !== undefined) check(hex(log[key], 32, key) === scope[key], 'mixed ' + key)
    }
    const addr = hex(log.address, 20, 'log.address')
    const topics = rows(log.topics, 'topics', 4).map(t => hex(t, 32, 'topic'))
    check(typeof log.data === 'string' && /^0x(?:[0-9a-fA-F]{2})*$/.test(log.data), 'bad log.data')
    const kind = topics[0]
    if (addr !== scope.vault) {
      events.ignored++
      continue
    }
    check(kind !== ROUTED, 'direct redemption is outside a deposit claim window')
    if (kind === DEPOSIT) events.deposits.push(decode(log, topics, logIndex))
    else if (profile === 'plether' && kind === ASYNC) events.details.push(decode(log, topics, logIndex))
    else if (profile === 'plether' && kind === LEGACY) events.legacy.push(decode(log, topics, logIndex))
    else events.ignored++
  }
  // Each projection is an independent stream. A provider may reorder the array.
  if (profile === 'plether') {
    for (const stream of [events.deposits, events.legacy, events.details]) {
      stream.sort((a, b) => BigInt(a.logIndex) < BigInt(b.logIndex) ? -1 : 1)
    }
  }
  return events
}
