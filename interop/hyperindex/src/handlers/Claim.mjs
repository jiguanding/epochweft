// SPDX-License-Identifier: Apache-2.0
import { indexer } from 'envio'

indexer.onEvent(
  { contract: 'Vault', event: 'AsyncDepositSharesClaimed' },
  async ({ event, context }) => {
    const { controller, receiver, epochId, assets, shares } = event.params
    const blockHash = event.block.hash.toLowerCase()
    context.Claim.set({
      id: [event.chainId, blockHash, event.logIndex].join('/'),
      chainId: event.chainId,
      blockHash,
      logIndex: event.logIndex,
      transactionHash: event.transaction.hash.toLowerCase(),
      vault: event.srcAddress.toLowerCase(),
      controller: controller.toLowerCase(),
      receiver: receiver.toLowerCase(),
      requestId: String(epochId),
      assets: String(assets),
      shares: String(shares),
    })
  },
)
