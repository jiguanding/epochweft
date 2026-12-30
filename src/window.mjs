// SPDX-License-Identifier: Apache-2.0
// A bounded side-by-side comparison. This module does not authenticate a supplied reference.
import { check, object, amount, hex, rows } from './input.mjs'

const limit = 16384
const maxBlocks = 4096
const address = (x) => hex(x, 20, 'address')
const hash = (x) => hex(x, 32, 'hash')
const nat = (x) => {
  check(Number.isSafeInteger(x) && x >= 0, 'expected a nonnegative safe integer')
  return x
}
const allow = (x, names) => {
  object(x, 'record')
  for (const k of Object.keys(x)) check(names.includes(k), 'unexpected field ' + k)
}
function scope(x) {
  object(x, 'input')
  check(x.version === 1, 'expected window version 1')
  const chainId = amount(x.chainId, 'chainId')
  const startBlock = nat(x.startBlock),
    endBlock = nat(x.endBlock)
  check(
    chainId > 0n && endBlock >= startBlock && endBlock - startBlock < maxBlocks,
    'bad range or chain'
  )
  return { version: 1, chainId: String(chainId), vault: address(x.vault), startBlock, endBlock }
}

function units(v, grouped) {
  if (!grouped) return String(amount(v, 'amount'))
  // A sum can exceed a uint256, but only up to the per-window event cap.
  check(
    typeof v === 'string' &&
      /^(0|[1-9][0-9]{0,82})$/.test(v) &&
      BigInt(v) <= BigInt(limit) * ((1n << 256n) - 1n),
    'invalid grouped base units'
  )
  return v
}

function flow(r, s, grouped, ref = false) {
  const fields = [
    'blockNumber',
    'blockHash',
    'transactionHash',
    'vault',
    'event',
    'owner',
    'assets',
    'shares',
  ]
  allow(r, grouped ? fields : [...fields, 'logIndex', 'sender', 'receiver'])
  const blockNumber = nat(r.blockNumber)
  check(
    blockNumber >= s.startBlock && blockNumber <= s.endBlock && address(r.vault) === s.vault,
    'flow outside scope'
  )
  check(r.event === 'Deposit' || r.event === 'Withdraw', 'expected Deposit or Withdraw')
  const x = {
    blockNumber,
    blockHash: !ref && r.blockHash == null ? null : hash(r.blockHash),
    transactionHash: hash(r.transactionHash),
    vault: s.vault,
    event: r.event,
    owner: address(r.owner),
    assets: units(r.assets, grouped),
    shares: units(r.shares, grouped),
  }
  if (!grouped) {
    x.logIndex = nat(r.logIndex)
    x.sender = address(r.sender)
    if (x.event === 'Deposit') check(r.receiver === null, 'Deposit must carry null receiver')
    x.receiver = x.event === 'Deposit' ? null : address(r.receiver)
  }
  return x
}
const occurrence = (r) => r.blockNumber + '/' + r.logIndex
const group = (r) => [r.blockNumber, r.transactionHash, r.event, r.owner].join('/')

function reference(doc, s) {
  allow(doc, [...Object.keys(s), 'blocks', 'endBlockHash', 'events'])
  const headers = new Map()
  let parent = null
  const list = rows(doc.blocks, 'blocks', maxBlocks)
  check(list.length === s.endBlock - s.startBlock + 1, 'reference interval has missing blocks')
  for (const [i, b] of list.entries()) {
    allow(b, ['number', 'hash', 'parentHash'])
    const number = nat(b.number),
      blockHash = hash(b.hash)
    const previous = hash(b.parentHash)
    check(number === s.startBlock + i, 'reference height out of order')
    check(parent === null || previous === parent, 'reference ancestry gap')
    headers.set(number, blockHash)
    parent = blockHash
  }
  check(
    new Set(headers.values()).size === headers.size && parent === hash(doc.endBlockHash),
    'duplicate block or inconsistent end hash'
  )
  const events = new Map(),
    groups = new Map(),
    transactions = new Map()
  for (const r of rows(doc.events, 'events', limit)) {
    const x = flow(r, s, false, true)
    check(headers.get(x.blockNumber) === x.blockHash, 'reference event outside accepted branch')
    check(!events.has(occurrence(x)), 'duplicate reference position')
    check(
      !transactions.has(x.transactionHash) || transactions.get(x.transactionHash) === x.blockHash,
      'transaction appears on multiple reference blocks'
    )
    transactions.set(x.transactionHash, x.blockHash)
    events.set(occurrence(x), x)
    const key = group(x),
      prior = groups.get(key)
    const { sender, receiver, logIndex, ...base } = x
    groups.set(key, {
      ...base,
      assets: String(BigInt(x.assets) + BigInt(prior?.assets ?? 0)),
      shares: String(BigInt(x.shares) + BigInt(prior?.shares ?? 0)),
    })
  }
  const finished = new Set()
  let active
  for (const r of [...events.values()].sort(
    (a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex
  )) {
    if (r.transactionHash !== active) {
      if (active) finished.add(active)
      check(!finished.has(r.transactionHash), 'interleaved reference transactions')
      active = r.transactionHash
    }
  }
  return { headers, events, groups }
}

// A summary may agree after two occurrences are conflated. Never upgrade it
// to an event-level result, even if every group happens to be a singleton.
export function compareWindow(ref, snapshot, options = {}) {
  allow(options, ['allowTotals'])
  check(
    options.allowTotals === undefined || typeof options.allowTotals === 'boolean',
    'invalid allowTotals'
  )
  const s = scope(ref),
    got = scope(snapshot)
  allow(snapshot, [...Object.keys(s), 'grain', 'checkpoints', 'rows'])
  for (const name of Object.keys(s))
    check(got[name] === s[name], 'different comparison scope: ' + name)
  const { headers, events, groups } = reference(ref, s)
  const grouped = snapshot.grain === 'owner-totals'
  check(grouped || snapshot.grain === 'event', 'unknown comparison grain')
  const errors = [],
    gaps = [],
    completed = new Set(),
    marked = new Set()
  for (const c of rows(snapshot.checkpoints, 'checkpoints', maxBlocks)) {
    allow(c, ['number', 'hash'])
    const n = nat(c.number)
    check(headers.has(n), 'checkpoint outside scope')
    if (marked.has(n)) errors.push({ code: 'DUPLICATE_CHECKPOINT', blockNumber: n })
    marked.add(n)
    if (c.hash == null) gaps.push({ code: 'CHECKPOINT_NO_HASH', blockNumber: n })
    else if (hash(c.hash) !== headers.get(n))
      errors.push({ code: 'CHECKPOINT_BRANCH', blockNumber: n })
    else completed.add(n)
  }
  for (const n of headers.keys())
    if (!marked.has(n)) gaps.push({ code: 'UNCHECKED_BLOCK', blockNumber: n })
  if (grouped && !options.allowTotals) gaps.push({ code: 'EVENT_IDENTITY_NOT_RETAINED' })
  const expected = grouped ? groups : events
  const keyOf = grouped ? group : occurrence
  const seen = new Set()
  for (const [i, raw] of rows(snapshot.rows, 'snapshot.rows', limit).entries()) {
    const r = flow(raw, s, grouped),
      key = keyOf(r),
      wanted = expected.get(key)
    const at = { row: i, key }
    if (seen.has(key)) errors.push({ code: 'DUPLICATE_ROW', ...at })
    seen.add(key)
    if (!r.blockHash) gaps.push({ code: 'ROW_NO_HASH', ...at })
    else if (headers.get(r.blockNumber) !== r.blockHash) errors.push({ code: 'STALE_ROW', ...at })
    if (!wanted) errors.push({ code: 'EXTRA_ROW', ...at })
    else
      for (const k of Object.keys(wanted)) {
        if (k !== 'blockHash' && r[k] !== wanted[k])
          errors.push({
            code: 'FIELD_DIFFERENCE',
            ...at,
            field: k,
            expected: wanted[k],
            actual: r[k],
          })
      }
  }
  for (const [key, r] of expected) {
    // No complete checkpoint: absence may be lag, not a missing event.
    if (!seen.has(key) && completed.has(r.blockNumber)) errors.push({ code: 'MISSING_ROW', key })
  }
  const verdict = errors.length
    ? 'mismatch'
    : gaps.length
      ? 'insufficient'
      : grouped
        ? 'totals-match'
        : 'match'
  return {
    version: 1,
    comparison: 'relative-to-reference',
    verdict,
    grain: snapshot.grain,
    scope: s,
    referenceEndHash: headers.get(s.endBlock),
    blocks: headers.size,
    checkpointMatches: completed.size,
    eventCount: events.size,
    expectedRows: expected.size,
    actualRows: snapshot.rows.length,
    verifiedHere: {
      referenceAuthenticated: false,
      finality: false,
      balances: false,
      requestIds: false,
    },
    errors,
    gaps,
  }
}
