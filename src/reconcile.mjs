// SPDX-License-Identifier: Apache-2.0
import { amount, check, index, object, rows, scope, snapshot } from './input.mjs'
import { readReceipt } from './receipt.mjs'
export { InputError } from './input.mjs'

const sum = values => values.reduce((n, v) => n + v, 0n)

function compare(errors, code, expected, actual, at) {
  if (expected !== actual) errors.push({ code, ...at, expected: String(expected), actual: String(actual) })
}

// A receipt can contain identical claims. Compare multiplicities, not sets, and
// never pair an anonymous Deposit with a particular epoch by adjacency.
function compareViews(errors, code, details, view, fields) {
  const counts = new Map()
  for (const [events, side] of [[details, 'expected'], [view, 'actual']]) {
    for (const event of events) {
      const key = fields.map(f => event[f]).join('/')
      const count = counts.get(key) ?? { expected: 0, actual: 0 }
      count[side]++
      counts.set(key, count)
    }
  }
  for (const [key, count] of counts) compare(errors, code, count.expected, count.actual, { key })
}

function checkDetails(errors, events, debits) {
  const { details, deposits, legacy } = events
  compareViews(errors, 'DEPOSIT_COUNT', details, deposits, ['controller', 'receiver', 'assets', 'shares'])
  compareViews(errors, 'LEGACY_COUNT', details, legacy, ['controller', 'requestId', 'assets', 'shares'])
  const claimed = new Map()
  for (const row of details) {
    claimed.set(row.requestId, (claimed.get(row.requestId) ?? 0n) + row.assets)
  }
  for (const id of new Set([...claimed.keys(), ...debits.keys()])) {
    if (!debits.has(id)) errors.push({ code: 'UNKNOWN_REQUEST', requestId: id })
    else compare(errors, 'REQUEST_ASSETS', debits.get(id), claimed.get(id) ?? 0n, { requestId: id })
  }
}

function checkCredits(errors, input, context, details) {
  const credits = object(input, 'credits')
  const actual = scope(credits, credits)
  for (const field of Object.keys(context)) {
    compare(errors, 'CREDIT_SCOPE', context[field], actual[field], { field })
  }
  const pending = new Map(details.map(row => [row.logIndex, row]))
  const seen = new Set()
  for (const row of rows(credits.claims, 'credits.claims')) {
    object(row, 'credit')
    const logIndex = index(row.logIndex)
    const event = pending.get(logIndex)
    for (const field of ['requestId', 'assets', 'shares']) {
      const value = amount(row[field], 'credit.' + field).toString()
      if (event) compare(errors, 'CREDIT_FIELD', String(event[field]), value, { logIndex, field })
    }
    if (!event) errors.push({ code: seen.has(logIndex) ? 'DUPLICATE_CREDIT' : 'EXTRA_CREDIT', logIndex })
    pending.delete(logIndex)
    seen.add(logIndex)
  }
  for (const logIndex of pending.keys()) errors.push({ code: 'MISSING_CREDIT', logIndex })
}

export function reconcile(input, { depositOnly = false, credits } = {}) {
  object(input, 'input')
  check(input.version === 1, 'expected version 1')
  check(input.profile === 'deposit' || input.profile === 'plether', 'unknown profile')
  const profile = depositOnly ? 'deposit' : input.profile
  check(credits === undefined || profile === 'plether', 'credits require the plether profile')
  const receipt = object(input.receipt, 'receipt')
  const context = scope(input, receipt)
  const debits = snapshot(input)
  const sharesReceived = amount(input.sharesReceived, 'sharesReceived')
  const events = readReceipt(receipt, context, profile)
  const errors = []
  const assetsDebited = sum([...debits.values()])
  const assetsReported = sum(events.deposits.map(d => d.assets))
  const sharesReported = sum(events.deposits.map(d => d.shares))
  if (!events.deposits.length) errors.push({ code: 'NO_DEPOSIT' })
  for (const row of [...events.deposits, ...events.details, ...events.legacy]) {
    const at = { logIndex: row.logIndex }
    if (row.assets === 0n && row.shares === 0n) errors.push({ code: 'EMPTY_CLAIM', ...at })
    compare(errors, 'CONTROLLER', context.controller, row.controller, at)
    if (row.receiver) compare(errors, 'RECEIVER', context.receiver, row.receiver, at)
  }
  compare(errors, 'TOTAL_ASSETS', assetsDebited, assetsReported)
  compare(errors, 'TOTAL_SHARES', sharesReceived, sharesReported)

  const changes = [...debits].filter(([, value]) => value > 0n)
  let verdict = events.deposits.length > 1 && changes.length > 1 ? 'unresolved' : 'aggregate-only'
  if (profile === 'plether') {
    compare(errors, 'PLETHER_RECEIVER', context.controller, context.receiver)
    checkDetails(errors, events, debits)
    if (credits !== undefined) checkCredits(errors, credits, context, events.details)
    verdict = 'attributed'
  }
  if (errors.length) verdict = 'mismatch'

  return {
    verdict, profile, scope: context,
    totals: {
      assetsDebited: String(assetsDebited), assetsReported: String(assetsReported),
      sharesReceived: String(sharesReceived), sharesReported: String(sharesReported)
    },
    counts: {
      deposits: events.deposits.length, async: events.details.length,
      legacy: events.legacy.length, ignored: events.ignored
    },
    requestDebits: changes.map(([requestId, assets]) => ({ requestId, assets: String(assets) })),
    claims: verdict === 'attributed' ? events.details.map(({ logIndex, requestId, assets, shares }) =>
      ({ logIndex, requestId, assets: String(assets), shares: String(shares) })) : [],
    creditsCompared: credits !== undefined,
    errors
  }
}
