// SPDX-License-Identifier: Apache-2.0
export class InputError extends Error {}

export function check(condition, message) {
  if (!condition) throw new InputError(message)
}

export function object(value, name) {
  check(value !== null && typeof value === 'object' && !Array.isArray(value), name + ' must be an object')
  return value
}

export function rows(value, name, limit = 4096) {
  check(Array.isArray(value) && value.length <= limit, name + ' must be an array of at most ' + limit + ' entries')
  return value
}

const MAX = (1n << 256n) - 1n

export function amount(value, name) {
  check(typeof value === 'string' && /^(0|[1-9][0-9]{0,77})$/.test(value) && BigInt(value) <= MAX,
    name + ' must be a decimal uint256 string')
  return BigInt(value)
}

export function hex(value, bytes, name) {
  check(typeof value === 'string' && value.length === 2 + bytes * 2 && /^0x[0-9a-fA-F]+$/.test(value),
    name + ' must be ' + bytes + ' bytes of 0x-prefixed hex')
  return value.toLowerCase()
}

export function index(value, label = 'logIndex') {
  check(typeof value === 'string' && /^0x(0|[1-9a-fA-F][0-9a-fA-F]{0,63})$/.test(value),
    label + ' must be a hexadecimal quantity without leading zeroes')
  return value.toLowerCase()
}

export function scope(input, receipt) {
  const chain = amount(input.chainId, 'chainId')
  check(chain > 0n, 'chainId must be positive')
  const context = {
    chainId: chain.toString(),
    blockHash: hex(receipt.blockHash, 32, 'blockHash'),
    transactionHash: hex(receipt.transactionHash, 32, 'transactionHash'),
    vault: hex(input.vault, 20, 'vault'),
    controller: hex(input.controller, 20, 'controller'),
    receiver: hex(input.receiver, 20, 'receiver')
  }
  for (const key of ['transactionHash', 'blockHash']) {
    if (input !== receipt && input[key] !== undefined) {
      check(hex(input[key], 32, key) === context[key], 'case and receipt disagree on ' + key)
    }
  }
  return context
}

export function snapshot(input) {
  const debits = new Map()
  for (const entry of rows(input.positions, 'positions')) {
    object(entry, 'position')
    const id = amount(entry.requestId, 'requestId').toString()
    check(!debits.has(id), 'duplicate requestId ' + id)
    const delta = amount(entry.before, 'before') - amount(entry.after, 'after')
    check(delta >= 0n, 'claimable balance increased for request ' + id + ' in a claim-only window')
    debits.set(id, delta)
  }
  check(debits.size > 0, 'positions cannot be empty')
  return debits
}
