// SPDX-License-Identifier: Apache-2.0
import { amount, check, index, object, rows, scope, snapshot } from './input.mjs'
import { inspectRequests, idMode } from './requests.mjs'
import { position } from './history.mjs'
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
  const initialErrors = errors.length
  for (const [key, count] of counts) compare(errors, code + '_COUNT', count.expected, count.actual, { key })
  if (errors.length !== initialErrors) return

  // On this revision each completed claim emits one of each view. A matching
  // multiset alone can conceal a permutation of equally sized claims.
  for (const [i, detail] of details.entries()) {
    const row = view[i]
    for (const field of fields) {
      compare(errors, code + '_ORDER', detail[field], row[field], {
        field, asyncLogIndex: detail.logIndex, logIndex: row.logIndex
      })
    }
  }
}

// TrancheVault at 5b84a82 emits these views in sequence. Ignore unrelated
// logs and gaps, but a later claim cannot start before the preceding one ends.
function checkEmissionOrder(errors, { deposits, legacy, details }) {
  let previous
  for (const [i, detail] of details.entries()) {
    for (const event of [deposits[i], legacy[i], detail]) {
      if (previous && BigInt(previous.logIndex) >= BigInt(event.logIndex)) {
        errors.push({
          code: 'EMISSION_ORDER', claim: i + 1,
          expectedEarlier: previous.logIndex, expectedLater: event.logIndex
        })
        return
      }
      previous = event
    }
  }
}

function checkPletherViews(errors, events) {
  const { details, deposits, legacy } = events
  const beforeViews = errors.length
  compareViews(errors, 'DEPOSIT', details, deposits, ['controller', 'receiver', 'assets', 'shares'])
  compareViews(errors, 'LEGACY', details, legacy, ['controller', 'requestId', 'assets', 'shares'])
  if (errors.length === beforeViews) checkEmissionOrder(errors, events)
}

function checkDebits(errors, details, debits) {
  const claimed = new Map()
  for (const row of details) {
    claimed.set(row.requestId, (claimed.get(row.requestId) ?? 0n) + row.assets)
  }
  for (const id of new Set([...claimed.keys(), ...debits.keys()])) {
    if (!debits.has(id)) errors.push({ code: 'UNKNOWN_REQUEST', requestId: id })
    else compare(errors, 'REQUEST_ASSETS', debits.get(id), claimed.get(id) ?? 0n, { requestId: id })
  }
}

function compareScope(errors, code, context, input) {
  const actual = scope(input, input)
  for (const field of Object.keys(context)) {
    compare(errors, code, context[field], actual[field], { field })
  }
}

function checkCredits(errors, input, context, details) {
  const credits = object(input, 'credits')
  compareScope(errors, 'CREDIT_SCOPE', context, credits)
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

// Read these balances between calls in an independent harness. Deriving them
// from the receipt would make a coordinated swap of both ID streams invisible.
function checkProgress(errors, input, context, positions, details, profile, sharesReceived) {
  object(input, 'checkpoints')
  compareScope(errors, 'CHECKPOINT_SCOPE', context, input)
  const points = rows(input.checkpoints, 'checkpoints')
  check(details.length >= 2, 'checkpoints require at least two detailed claims')
  check(points.length === details.length - 1, 'supply one checkpoint between each pair of claims')
  check(points.length * positions.length <= 16384, 'too many checkpoint balances')
  const remaining = new Map(positions.map(p => [p.requestId, BigInt(p.before)]))
  // Compare absolute balances from independent reads. A pair of share errors
  // can cancel within a single request even when every asset debit is correct.
  const trackReceiver = input.receiverSharesBefore !== undefined || input.receiverSharesAfter !== undefined ||
    points.some(point => point?.receiverShares !== undefined)
  let expectedShares
  if (trackReceiver) {
    expectedShares = amount(input.receiverSharesBefore, 'receiverSharesBefore')
    const after = amount(input.receiverSharesAfter, 'receiverSharesAfter')
    compare(errors, 'RECEIVER_SHARES_AFTER', expectedShares + sharesReceived, after)
  }
  for (const [i, point] of points.entries()) {
    const claim = details[i]
    const afterClaims = i + 1
    object(point, 'checkpoint')
    check(point.afterClaims === afterClaims, 'checkpoints must be numbered consecutively from 1')
    if (trackReceiver) {
      expectedShares += claim.shares
      const observed = amount(point.receiverShares, 'checkpoint.receiverShares')
      compare(errors, 'CHECKPOINT_RECEIVER_SHARES', expectedShares, observed, {
        afterClaims, [profile === 'compact' ? 'markerLogIndex' : 'asyncLogIndex']: claim.logIndex
      })
    }
    if (remaining.has(claim.requestId)) {
      remaining.set(claim.requestId, remaining.get(claim.requestId) - claim.assets)
    }
    const balances = rows(point.balances, 'checkpoint.balances')
    check(balances.length === remaining.size, 'checkpoint must include every request')
    const seen = new Set()
    for (const row of balances) {
      object(row, 'checkpoint balance')
      const requestId = amount(row.requestId, 'checkpoint.requestId').toString()
      check(remaining.has(requestId), 'unknown checkpoint request ' + requestId)
      check(!seen.has(requestId), 'duplicate checkpoint request ' + requestId)
      seen.add(requestId)
      const observed = amount(row.claimable, 'checkpoint.claimable')
      compare(errors, 'CHECKPOINT_BALANCE', remaining.get(requestId), observed, {
        afterClaims, requestId, [profile === 'compact' ? 'markerLogIndex' : 'asyncLogIndex']: claim.logIndex
      })
    }
  }
  return { checkpointsCompared: points.length, receiverCheckpointsCompared: trackReceiver ? points.length : 0 }
}

export function reconcile(input, options = {}) {
  object(options, 'options')
  for (const key of Object.keys(options)) {
    check(['depositOnly', 'erc7540', 'requests', 'credits', 'checkpoints'].includes(key), 'unrecognized option ' + key)
  }
  const { depositOnly = false, erc7540 = false, requests, credits, checkpoints } = options
  check(typeof depositOnly === 'boolean', 'depositOnly must be boolean')
  check(typeof erc7540 === 'boolean', 'erc7540 must be boolean')
  object(input, 'input')
  check(input.version === 1, 'expected version 1')
  check(['deposit', 'plether', 'compact'].includes(input.profile), 'unknown profile')
  const profile = depositOnly ? 'deposit' : input.profile
  check(credits === undefined || profile !== 'deposit', 'credits require a detailed profile')
  check(checkpoints === undefined || profile !== 'deposit', 'checkpoints require a detailed profile')
  const receipt = object(input.receipt, 'receipt')
  const context = scope(input, receipt)
  const debits = snapshot(input)
  const sharesReceived = amount(input.sharesReceived, 'sharesReceived')
  const events = readReceipt(receipt, context, profile)
  const claimPosition = position(receipt)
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

  let progress = { checkpointsCompared: 0, receiverCheckpointsCompared: 0 }
  const changes = [...debits].filter(([, value]) => value > 0n)
  let verdict = events.deposits.length > 1 && changes.length > 1 ? 'unresolved' : 'aggregate-only'
  if (profile === 'plether') {
    compare(errors, 'PLETHER_RECEIVER', context.controller, context.receiver)
    checkPletherViews(errors, events)
  }
  if (profile !== 'deposit') {
    checkDebits(errors, events.details, debits)
    if (credits !== undefined) checkCredits(errors, credits, context, events.details)
    if (checkpoints !== undefined) {
      progress = checkProgress(errors, checkpoints, context, input.positions, events.details, profile, sharesReceived)
    }
    verdict = 'attributed'
  }
  let requestIdMode, requestEvidence
  if (erc7540 || requests !== undefined) {
    // Never let credit labels establish the vault's policy. When supplied,
    // creation logs distinguish observed IDs from arbitrary getter arguments.
    const ids = new Set(debits.keys())
    for (const row of [...events.legacy, ...events.details]) ids.add(row.requestId)
    if (requests === undefined) requestIdMode = idMode(ids)
    else {
      requestEvidence = inspectRequests(requests, context, ids, claimPosition)
      requestIdMode = requestEvidence.mode
    }
    if (requestIdMode === 'mixed') errors.push({ code: 'ERC7540_MIXED_REQUEST_IDS' })
    if (requestIdMode === 'controller-aggregate') verdict = 'aggregate-only'
    if (requestEvidence?.unobserved.length || requestEvidence?.orderUnknown.length) verdict = 'unresolved'
  }
  if (errors.length) verdict = 'mismatch'

  return {
    verdict, profile, scope: context,
    ...(requestIdMode ? { requestIdMode } : {}),
    ...(requestEvidence ? { requestEvidence } : {}),
    totals: {
      assetsDebited: String(assetsDebited), assetsReported: String(assetsReported),
      sharesReceived: String(sharesReceived), sharesReported: String(sharesReported)
    },
    counts: {
      deposits: events.deposits.length, async: profile === 'plether' ? events.details.length : 0,
      ...(profile === 'compact' ? { markers: events.details.length } : {}),
      legacy: events.legacy.length, ignored: events.ignored
    },
    requestDebits: changes.map(([requestId, assets]) => ({ requestId, assets: String(assets) })),
    claims: verdict === 'attributed' ? events.details.map(({ logIndex, requestId, assets, shares }) =>
      ({ logIndex, requestId, assets: String(assets), shares: String(shares) })) : [],
    creditsCompared: credits !== undefined, ...progress,
    errors
  }
}
