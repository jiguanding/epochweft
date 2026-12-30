// SPDX-License-Identifier: Apache-2.0
// A regression check for two selected mainnet transactions, not an API specification.
import assert from 'node:assert/strict'
import { amount, hex } from '../../../src/input.mjs'
import { checkPosition } from './chain.mjs'

const id = (row) => [
  amount(row.centrifugeId, 'network'), hex(row.account, 20, 'account'),
  hex(row.createdAtTxHash, 32, 'transaction'), amount(row.poolId, 'pool'),
  hex(row.tokenId, 16, 'share class'),
].join('/')

export function compareActivity(cases, response) {
  const errors = [], gaps = [], observations = []
  let rawRows = 0, claims = 0, annotations = 0
  const partial = response?.errors !== undefined &&
    (!Array.isArray(response.errors) || response.errors.length > 0)
  if (partial) gaps.push('GRAPHQL_ERRORS')
  const names = cases.map((b) => 'h' + b.blockNumber)
  if (Object.keys(response?.data ?? {}).some((k) => !names.includes(k))) gaps.push('EXTRA_QUERY')
  for (const b of cases) {
    const page = response?.data?.['h' + b.blockNumber]
    const nodes = Array.isArray(page?.nodes) ? page.nodes : []
    const incomplete = partial || !Array.isArray(page?.nodes) || page.pageInfo?.hasNextPage !== false ||
      nodes.length !== page.totalCount
    if (incomplete) gaps.push('PARTIAL_PAGE')
    const balances = new Map(), seen = new Set(), linked = new Set()
    const cashDelta = checkPosition(b.cash)
    for (const c of b.claims) {
      const key = id({ ...c, account: b.account, createdAtTxHash: b.transactionHash, centrifugeId: '1' })
      assert.ok(!balances.has(key))
      const credits = c.position.transfers.filter((t) => t.credit && !t.debit && t.amount === c.shares)
      assert.equal(credits.length, 1)
      balances.set(key, c)
      observations.push({
        block: b.blockNumber, poolId: c.poolId, shareToken: c.position.token,
        depositLog: c.logIndex, creditLog: credits[0].index, credited: c.shares,
        shareDelta: checkPosition(c.position), cashDelta,
      })
    }
    rawRows += nodes.length
    for (const r of nodes) {
      const key = id(r), c = balances.get(key)
      if (!c) {
        gaps.push('UNRESOLVED_BUSINESS_KEY')
        continue
      }
      // Require a UTC timestamp at the exact second, including any sub-ms precision.
      const stamp = new Date(b.time * 1000).toISOString().slice(0, 19)
      if (typeof r.createdAt !== 'string' || r.createdAt.slice(0, 19) !== stamp ||
        !/^(?:\.0+)?(?:Z|\+00:00)$/.test(r.createdAt.slice(19))) errors.push('TIMESTAMP')
      amount(r.tokenAmount, 'tokenAmount')
      if (r.type === 'DEPOSIT_CLAIMED') {
        if (seen.has(key)) errors.push('DUPLICATE_BUSINESS_ROW')
        seen.add(key)
        if (r.tokenAmount !== c.shares) errors.push('TOKEN_AMOUNT')
        if (r.currencyAmount !== c.assets) errors.push('CURRENCY_AMOUNT')
        if (r.currencyAssetId !== '5192296858534827628530496329220097') errors.push('CURRENCY_ASSET')
      } else if (r.type === 'TRANSFER_IN') {
        if (linked.has(key)) errors.push('DUPLICATE_TRANSFER_ROW')
        linked.add(key)
        if (c.shares !== r.tokenAmount) errors.push('TRANSFER_WITHOUT_CREDIT')
        if (r.currencyAmount !== '0' || r.currencyAssetId !== null) gaps.push('TRANSFER_SHAPE_CHANGED')
      } else gaps.push('UNMODELED_TYPE')
    }
    // Extra rows can reflect a change to the query projection. Do not infer a missing
    // transaction from a partial page or assume every claim needs a transfer annotation.
    if (!incomplete) {
      for (const k of balances.keys()) {
        if (!seen.has(k)) errors.push('MISSING_CLAIM')
        if (linked.has(k) !== (b.blockNumber === 26565405)) gaps.push('ANNOTATION_SET_CHANGED')
      }
    }
    claims += seen.size
    annotations += linked.size
  }
  return {
    verdict: errors.length ? 'mismatch' : gaps.length ? 'insufficient' : 'projection-match',
    comparison: 'selected activity fields against recorded chain observations',
    rawRows, claims, annotations, errors, gaps, observations,
  }
}
