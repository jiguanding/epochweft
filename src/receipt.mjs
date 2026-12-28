// SPDX-License-Identifier: Apache-2.0
import { check, hex, index, object, rows } from './input.mjs'

// The complete signatures and the source of each layout are in docs/evidence.md.
const DEPOSIT = '0xdcbc1c05240f31ff3ad067ef1ee35ce4997762752e3a095284754544f4c709d7'
const LEGACY = '0xcc606a86f4c33c548838ac670418aa7d1bc41c7d7f8fa7b6bfbf61be11dea036'
const ASYNC = '0xc8197a089ec2003591435379ca022bc0c4fe9f8f143b62d3016b396c8b166cc3'
const MARKER = '0xd53d8fd954b007cf8ff39df19a91960f87c131553d0cb8be9a01d76c6b2bf5e4'
const ROUTED = '0xf14e8af31dc8407c9b0a795c70d7ff6be1aeb4dfa9c832151cb8372e3876dcf7'
const WITHDRAW = '0xfbde797d201c681b91056529119e0b02407c7bb96a4a2c75c01fc9667232c8db'
export const DEPOSIT_REQUEST = '0xbb58420bb8ce44e11b84e214cc0de10ce5e7c24d0355b2815c3d758b514cae72'
export const REDEEM_REQUEST = '0x1fdc681a13d8c5da54e301c7ce6542dcde4581e4725043fdab2db12ddc574506'

export function asAddress(word) {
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
export function* validatedLogs(receipt, scope) {
  check(receipt.status === '0x1', 'a successful mined receipt is required')
  const seen = new Set()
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
    yield { log, logIndex, addr, topics, kind: topics[0] }
  }
}

export function readReceipt(receipt, scope, profile) {
  const markers = new Map()
  const events = { deposits: [], legacy: [], details: [], ignored: 0 }
  for (const { log, logIndex, addr, topics, kind } of validatedLogs(receipt, scope)) {
    if (addr !== scope.vault) {
      events.ignored++
      continue
    }
    check(kind !== ROUTED, 'direct redemption is outside a deposit claim window')
    check(kind !== WITHDRAW, 'withdrawal is outside a deposit claim window')
    check(kind !== DEPOSIT_REQUEST && kind !== REDEEM_REQUEST, 'new request in a claim-only window')
    if (kind === DEPOSIT) events.deposits.push(decode(log, topics, logIndex))
    else if (profile === 'compact' && kind === MARKER) {
      check(topics.length === 2 && log.data === '0x', 'malformed claim marker at ' + logIndex)
      const requestId = BigInt(topics[1])
      check(requestId > 0n, 'compact markers require a nonzero request ID')
      markers.set(BigInt(logIndex), { logIndex, requestId: String(requestId) })
    } else if (profile === 'plether' && kind === ASYNC) events.details.push(decode(log, topics, logIndex))
    else if (profile === 'plether' && kind === LEGACY) events.legacy.push(decode(log, topics, logIndex))
    else events.ignored++
  }
  // Each projection is an independent stream. A provider may reorder the array.
  if (profile !== 'deposit') {
    for (const stream of [events.deposits, events.legacy, events.details]) {
      stream.sort((a, b) => BigInt(a.logIndex) < BigInt(b.logIndex) ? -1 : 1)
    }
  }
  if (profile === 'compact') {
    // Adjacency is a rule of this particular wire format. Filtering first and
    // pairing neighboring array entries would skip foreign or missing logs.
    for (const deposit of events.deposits) {
      const next = BigInt(deposit.logIndex) + 1n
      check(markers.has(next), 'missing adjacent claim marker after ' + deposit.logIndex)
      events.details.push({ ...deposit, ...markers.get(next) })
      markers.delete(next)
    }
    check(markers.size === 0, 'unpaired claim marker')
  }
  return events
}
