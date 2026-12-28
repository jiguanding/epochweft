// SPDX-License-Identifier: Apache-2.0
import { check, index } from './input.mjs'

// Call after validating each receipt and its logs. Optional RPC coordinates
// can appear on the receipt, individual logs, or both. Never infer chronology
// between blocks from transaction indices or array order.
export function position(receipt) {
  const fields = {}
  const read = (item) => {
    for (const key of ['blockNumber', 'transactionIndex']) {
      if (item[key] === undefined) continue
      const value = BigInt(index(item[key], key))
      check(fields[key] === undefined || fields[key] === value, 'inconsistent ' + key)
      fields[key] = value
    }
  }
  read(receipt)
  let first, last
  for (const log of receipt.logs) {
    read(log)
    const n = BigInt(log.logIndex)
    if (first === undefined || n < first) first = n
    if (last === undefined || n > last) last = n
  }
  return {
    blockHash: receipt.blockHash.toLowerCase(),
    transactionHash: receipt.transactionHash.toLowerCase(),
    ...fields,
    first,
    last,
  }
}

function checkBlock(members) {
  const indices = new Set()
  for (const tx of members) {
    if (tx.transactionIndex === undefined) continue
    check(!indices.has(tx.transactionIndex), 'duplicate transactionIndex in block')
    indices.add(tx.transactionIndex)
  }
  const ordered = members
    .filter((m) => m.first !== undefined)
    .sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0))
  let last = -1n,
    next = 0n
  for (const tx of ordered) {
    check(tx.first > last, 'overlapping receipt log positions')
    last = tx.last
    // Assign an unknown index the earliest available slot. This tests
    // feasibility without reporting a guessed index as an observation.
    if (tx.transactionIndex === undefined) {
      while (indices.has(next)) next++
      check(next < 1n << 256n, 'no remaining transaction index')
    } else {
      check(tx.transactionIndex >= next, 'transactionIndex conflicts with log order')
      next = tx.transactionIndex
    }
    next++
  }
}

export function checkHistory(positions) {
  const heights = new Map()
  const blocks = new Map()
  const members = new Map()
  for (const tx of positions) {
    const { blockNumber, blockHash } = tx
    if (blockNumber !== undefined) {
      check(
        !heights.has(blockNumber) || heights.get(blockNumber) === blockHash,
        'two active blocks at one height'
      )
      check(!blocks.has(blockHash) || blocks.get(blockHash) === blockNumber, 'inconsistent block height')
      heights.set(blockNumber, blockHash)
      blocks.set(blockHash, blockNumber)
    }
    if (!members.has(blockHash)) members.set(blockHash, [])
    members.get(blockHash).push(tx)
  }
  for (const group of members.values()) checkBlock(group)
  return blocks
}

// The caller supplies earlier requests only. An explicit contradiction is an
// input error. Unknown heights leave a gap for IDs with no other witness.
export function precedes(request, claim, blocks) {
  if (request.blockHash === claim.blockHash) {
    if (request.transactionIndex !== undefined && claim.transactionIndex !== undefined) {
      check(request.transactionIndex < claim.transactionIndex, 'request transaction after claim')
      return true
    }
    if (request.last === undefined || claim.first === undefined) return false
    check(request.last < claim.first, 'request logs after claim')
    return true
  }
  const a = blocks.get(request.blockHash),
    b = blocks.get(claim.blockHash)
  if (a === undefined || b === undefined) return false
  check(a < b, 'request block after claim')
  return true
}

// The same creation receipt can support multiple windows. Reuse only one
// identical log projection. Do not silently combine incompatible extracts.
function projection(receipt) {
  return receipt.logs
    .map((log) => [log.logIndex, log.address, ...log.topics, log.data].map((v) => v.toLowerCase()).join('/'))
    .sort()
    .join('|')
}

export function checkPlanHistory(windows) {
  const history = new Map()
  const claims = new Set()
  const pairs = []
  let count = 0
  for (const { sample, requests } of windows) {
    const claim = position(sample.receipt)
    const key = claim.transactionHash
    check(!history.has(key), 'duplicate transaction in active plan')
    claims.add(key)
    history.set(key, claim)
    count += sample.receipt.logs.length
    for (const receipt of requests?.receipts ?? []) {
      const request = position(receipt)
      const existing = history.get(request.transactionHash)
      if (existing) {
        check(!claims.has(request.transactionHash), 'claim reused as request')
        check(
          existing.blockHash === request.blockHash &&
            existing.blockNumber === request.blockNumber &&
            existing.transactionIndex === request.transactionIndex &&
            existing.projection === projection(receipt),
          'conflicting copies of request receipt'
        )
      } else {
        count += receipt.logs.length
        history.set(request.transactionHash, { ...request, projection: projection(receipt) })
      }
      pairs.push([request, claim])
    }
    check(count <= 16384, 'too many logs across windows')
    check(history.size <= 16384 && pairs.length <= 32768, 'too many receipt references')
  }
  const blocks = checkHistory(history.values())
  for (const [request, claim] of pairs) precedes(request, claim, blocks)
}
