// SPDX-License-Identifier: Apache-2.0
import { amount, check, hex, object, rows } from './input.mjs'
import { checkHistory, position, precedes } from './history.mjs'
import { asAddress, DEPOSIT_REQUEST, REDEEM_REQUEST, validatedLogs } from './receipt.mjs'

export function idMode(ids) {
  return !ids.has('0') ? 'nonzero' : ids.size === 1 ? 'controller-aggregate' : 'mixed'
}

// The ID convention is vault-wide. Only deposit requests for the selected
// controller can support this claim window. A getter can alias arbitrary IDs.
export function inspectRequests(input, context, declared, claim) {
  object(input, 'requests')
  check(input.version === 1, 'expected requests version 1')
  check(String(amount(input.chainId, 'requests.chainId')) === context.chainId, 'wrong request chain')
  check(hex(input.vault, 20, 'requests.vault') === context.vault, 'wrong request vault')
  const transactions = new Set([context.transactionHash])
  const history = []
  const sources = []
  const observed = new Set()
  const deposits = new Set()
  const witnesses = {}
  let depositRequests = 0,
    redeemRequests = 0,
    controllerDeposits = 0,
    count = 0
  for (const receipt of rows(input.receipts, 'requests.receipts')) {
    object(receipt, 'request receipt')
    const transactionHash = hex(receipt.transactionHash, 32, 'transactionHash')
    const blockHash = hex(receipt.blockHash, 32, 'blockHash')
    check(!transactions.has(transactionHash), 'expected distinct request and claim transactions')
    transactions.add(transactionHash)
    for (const { log, addr, logIndex, kind, topics } of validatedLogs(receipt, {
      transactionHash,
      blockHash,
    })) {
      check(++count <= 16384, 'too many request logs')
      if (addr !== context.vault || (kind !== DEPOSIT_REQUEST && kind !== REDEEM_REQUEST)) continue
      check(topics.length === 4, 'invalid request topics at ' + logIndex)
      const controller = asAddress(topics[1])
      asAddress(topics[2]) // owner
      const data = hex(log.data, 64, 'request event data')
      asAddress(data.slice(0, 66)) // sender
      const requestId = String(BigInt(topics[3]))
      const side = kind === DEPOSIT_REQUEST ? 'deposit' : 'redeem'
      observed.add(requestId)
      witnesses[requestId === '0' ? 'zero' : 'nonzero'] ??= {
        side,
        controller,
        requestId,
        blockHash,
        transactionHash,
        logIndex,
      }
      if (kind === REDEEM_REQUEST) {
        redeemRequests++
      } else {
        depositRequests++
        if (controller === context.controller) {
          controllerDeposits++
          deposits.add(requestId)
          sources.push({ requestId, transactionHash })
        }
      }
    }
    history.push(position(receipt))
  }
  const blocks = checkHistory([...history, claim])
  const earlier = new Set(history.filter((tx) => precedes(tx, claim, blocks)).map((tx) => tx.transactionHash))
  const supported = new Set(sources.filter((e) => earlier.has(e.transactionHash)).map((e) => e.requestId))
  check(observed.size > 0, 'no request events for the selected vault')
  return {
    mode: idMode(observed),
    depositRequests,
    redeemRequests,
    controllerDeposits,
    witnesses,
    unobserved: [...declared].filter((id) => !deposits.has(id)),
    orderUnknown: [...declared].filter((id) => deposits.has(id) && !supported.has(id)),
    earlierReceipts: earlier.size,
    unorderedReceipts: history.length - earlier.size,
  }
}
