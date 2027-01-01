// SPDX-License-Identifier: Apache-2.0
import { indexer } from 'envio'
import { storeClaim } from '../store-claim.mjs'

indexer.onEvent(
  { contract: 'Vault', event: 'AsyncDepositSharesClaimed' },
  storeClaim,
)
