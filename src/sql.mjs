// SPDX-License-Identifier: Apache-2.0
import { check, object, rows, hex } from './input.mjs'

const header = ['kind', 'chain_id', 'vault', 'start_block', 'end_block']
const height = ['block_number', 'block_hash']
const event = ['tx_hash', 'log_index', 'event_kind', 'sender_address', 'owner_address',
  'receiver_address', 'assets', 'shares']
const fields = [...header, ...height, ...event]

// The scope row is required even if both tables are empty. Do not infer the
// requested scope from the reference or from the first and last observed event.
export function sqlSnapshot(records) {
  rows(records, 'sql lines', 1 + 4096 + 16384)
  for (const r of records) {
    object(r, 'line')
    check(Object.keys(r).length === fields.length && fields.every((f) => Object.hasOwn(r, f)),
      'unexpected SQL columns')
    check(['scope', 'checkpoint', 'event'].includes(r.kind), 'unknown SQL record')
    if (r.kind === 'scope') check(height.every((f) => r[f] === null), 'scope carries block fields')
    if (r.kind !== 'event') check(event.every((f) => r[f] === null), 'unexpected event fields')
  }
  const scopes = records.filter((r) => r.kind === 'scope')
  check(scopes.length === 1, 'expected exactly one SQL scope')
  const s = scopes[0]
  const vault = hex(s.vault, 20, 'vault')
  const result = {
    version: 1, chainId: s.chain_id, vault, startBlock: s.start_block, endBlock: s.end_block,
    grain: 'event', checkpoints: [], rows: [],
  }
  for (const r of records) {
    check(r.chain_id === s.chain_id && hex(r.vault, 20, 'vault') === vault &&
      r.start_block === s.start_block && r.end_block === s.end_block, 'mixed SQL scopes')
    if (r.kind === 'checkpoint') {
      result.checkpoints.push({ number: r.block_number, hash: r.block_hash })
    } else if (r.kind === 'event') {
      result.rows.push({
        blockNumber: r.block_number, blockHash: r.block_hash,
        transactionHash: r.tx_hash, logIndex: r.log_index, vault: r.vault,
        event: r.event_kind, sender: r.sender_address, owner: r.owner_address,
        receiver: r.receiver_address, assets: r.assets, shares: r.shares,
      })
    }
  }
  return result
}
