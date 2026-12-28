// SPDX-License-Identifier: Apache-2.0
import { onchainTable } from 'ponder'

export const claim = onchainTable('claim', (p) => ({
  id: p.text().primaryKey(),
  chainId: p.integer().notNull(),
  blockHash: p.hex().notNull(),
  transactionHash: p.hex().notNull(),
  logIndex: p.integer().notNull(),
  vault: p.hex().notNull(),
  controller: p.hex().notNull(),
  receiver: p.hex().notNull(),
  requestId: p.bigint().notNull(),
  assets: p.bigint().notNull(),
  shares: p.bigint().notNull()
}))
