// SPDX-License-Identifier: Apache-2.0
import { amount, check, hex, index, object, rows } from './input.mjs'
import { reconcile } from './reconcile.mjs'

const values = ['controller', 'receiver', 'requestId', 'assets', 'shares']
const logical = (r) => r.transactionHash + '/' + r.logIndex
const inclusion = (r) => r.blockHash + '/' + logical(r)
const location = (r) => r.blockHash + '/' + r.logIndex

function chainId(value) {
  if (Number.isSafeInteger(value)) value = String(value)
  const id = amount(value, 'chainId')
  check(id > 0n, 'chainId must be positive')
  return String(id)
}

function identity(row) {
  const id = row.logIndex
  return {
    chainId: chainId(row.chainId),
    vault: hex(row.vault, 20, 'vault'),
    blockHash: row.blockHash == null ? null : hex(row.blockHash, 32, 'blockHash'),
    transactionHash: hex(row.transactionHash, 32, 'transactionHash'),
    logIndex: Number.isSafeInteger(id) && id >= 0 ? '0x' + id.toString(16) : index(id),
  }
}

function payload(row) {
  return {
    controller: hex(row.controller, 20, 'controller'),
    receiver: hex(row.receiver, 20, 'receiver'),
    requestId: String(amount(row.requestId, 'requestId')),
    assets: String(amount(row.assets, 'assets')),
    shares: String(amount(row.shares, 'shares')),
  }
}

function fieldsOnly(item, allowed) {
  for (const key of Object.keys(item)) check(allowed.includes(key), 'unknown table option ' + key)
}

function prepare(plan, errors, gaps) {
  object(plan, 'plan')
  fieldsOnly(plan, ['version', 'chainId', 'vault', 'windows', 'expectEmpty'])
  check(plan.version === 1, 'expected plan version 1')
  const network = chainId(plan.chainId)
  const vault = hex(plan.vault, 20, 'vault')
  const windows = rows(plan.windows, 'windows', 256)
  check(
    plan.expectEmpty === undefined || typeof plan.expectEmpty === 'boolean',
    'expectEmpty must be boolean'
  )
  check((plan.expectEmpty ?? false) === (windows.length === 0), 'set expectEmpty only for zero windows')
  const expected = new Map()
  const transactions = new Set()
  const unattributed = new Set()
  const locations = new Set()
  const heights = new Map()
  const blocks = new Map()
  let count = 0
  for (const [window, input] of windows.entries()) {
    object(input, 'window')
    fieldsOnly(input, ['sample', 'requests', 'checkpoints', 'erc7540'])
    const { sample, ...options } = input
    const r = reconcile(sample, options)
    const { transactionHash, blockHash } = r.scope
    check(r.scope.chainId === network && r.scope.vault === vault, 'case outside table scope')
    check(!transactions.has(transactionHash), 'duplicate transaction in active plan')
    transactions.add(transactionHash)
    if (sample.receipt.blockNumber !== undefined) {
      const height = index(sample.receipt.blockNumber)
      check(!heights.has(height) || heights.get(height) === blockHash, 'two active blocks at one height')
      check(!blocks.has(blockHash) || blocks.get(blockHash) === height, 'inconsistent block height')
      heights.set(height, blockHash)
      blocks.set(blockHash, height)
    }
    for (const log of sample.receipt.logs) {
      check(++count <= 16384, 'too many logs across windows')
      const at = location({ blockHash, logIndex: index(log.logIndex) })
      check(!locations.has(at), 'overlapping receipt log positions')
      locations.add(at)
    }
    if (r.verdict !== 'attributed') unattributed.add(transactionHash)
    if (r.verdict === 'mismatch') {
      errors.push({ code: 'WINDOW_MISMATCH', window, transactionHash, firstError: r.errors[0] })
    } else if (r.verdict !== 'attributed') {
      gaps.push({ code: 'WINDOW_UNATTRIBUTED', window, transactionHash, verdict: r.verdict })
    } else {
      for (const claim of r.claims) {
        const row = { ...r.scope, ...claim }
        expected.set(logical(row), row)
      }
    }
  }
  return { chainId: network, vault, expected, unattributed }
}

function compare(errors, code, fields, expected, actual, row) {
  for (const field of fields) {
    if (expected[field] !== actual[field]) {
      errors.push({
        code,
        row,
        field,
        expected: expected[field],
        actual: actual[field],
        transactionHash: actual.transactionHash,
        logIndex: actual.logIndex,
      })
    }
  }
}

// One delivery epoch per block inclusion. Terminal invalidation wins over
// retries in any order. A sibling block has a distinct lifecycle even if it
// carries the exact same transaction at the same index.
function fold(input, plan, deliveries, errors, gaps) {
  const active = []
  const states = new Map()
  const locations = new Map()
  const incomplete = new Set()
  for (const [row, item] of rows(input, 'table rows', 16384).entries()) {
    object(item, 'table row')
    check(item.removed === undefined, 'map removed logs to delivery statuses before replay')
    if (deliveries) {
      check(['UNCONFIRMED', 'CONFIRMED', 'INVALIDATED'].includes(item.status), 'unknown delivery status')
    } else check(item.status === undefined, 'use --deliveries for status events')
    const record = identity(item)
    const invalidated = item.status === 'INVALIDATED'
    if (!invalidated) Object.assign(record, payload(item))
    compare(errors, 'ROW_SCOPE', ['chainId', 'vault'], plan, record, row)
    if (record.blockHash === null) {
      gaps.push({
        code: 'MISSING_BLOCK_HASH',
        row,
        transactionHash: record.transactionHash,
        logIndex: record.logIndex,
      })
      if (deliveries) incomplete.add(logical(record))
    } else {
      const at = location(record)
      if (locations.has(at) && locations.get(at) !== record.transactionHash) {
        errors.push({
          code: 'CONFLICTING_LOCATION',
          row,
          blockHash: record.blockHash,
          logIndex: record.logIndex,
        })
      }
      locations.set(at, record.transactionHash)
    }
    if (!deliveries) {
      active.push({ record, row })
      continue
    }
    if (record.blockHash === null) continue
    const id = inclusion(record)
    const state = states.get(id) ?? { invalidated: false }
    if (invalidated) state.invalidated = true
    else if (state.seen) compare(errors, 'CONFLICTING_DELIVERY', values, state.seen.record, record, row)
    else state.seen = { record, row }
    states.set(id, state)
  }
  let invalidated = 0
  for (const state of states.values()) {
    if (state.invalidated) invalidated++
    else if (state.seen) active.push(state.seen)
  }
  return { active, invalidated, incomplete }
}

export function reconcileTable(input, rows, options = {}) {
  object(options, 'table options')
  fieldsOnly(options, ['deliveries'])
  const { deliveries = false } = options
  check(typeof deliveries === 'boolean', 'deliveries must be boolean')
  const errors = [],
    gaps = []
  const plan = prepare(input, errors, gaps)
  const { active, invalidated, incomplete } = fold(rows, plan, deliveries, errors, gaps)
  // Quarantine only the keys whose lifecycle cannot be reconstructed. A
  // missing hash or ambiguous transaction must not mask a proven error elsewhere.
  const pending = new Map(plan.expected)
  for (const key of incomplete) pending.delete(key)
  for (const { record, row } of active) {
    const key = logical(record)
    if (plan.unattributed.has(record.transactionHash) || incomplete.has(key)) continue
    const expected = plan.expected.get(key)
    const at = {
      row,
      transactionHash: record.transactionHash,
      logIndex: record.logIndex,
      blockHash: record.blockHash,
    }
    if (!expected) errors.push({ code: 'EXTRA_ROW', ...at })
    else {
      if (!pending.delete(key)) errors.push({ code: 'DUPLICATE_ROW', ...at })
      if (record.blockHash !== null) compare(errors, 'BLOCK_MISMATCH', ['blockHash'], expected, record, row)
      compare(errors, 'ROW_FIELD', values, expected, record, row)
    }
  }
  for (const { transactionHash, logIndex, blockHash } of pending.values()) {
    errors.push({ code: 'MISSING_ROW', transactionHash, logIndex, blockHash })
  }
  return {
    verdict: errors.length ? 'mismatch' : gaps.length ? 'inconclusive' : 'match',
    mode: deliveries ? 'deliveries' : 'snapshot',
    scope: { chainId: plan.chainId, vault: plan.vault },
    counts: {
      windows: input.windows.length,
      expected: plan.unattributed.size ? null : plan.expected.size,
      input: rows.length,
      active: incomplete.size ? null : active.length,
      invalidated: deliveries ? invalidated : null,
    },
    errors,
    gaps,
  }
}
