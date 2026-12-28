// SPDX-License-Identifier: Apache-2.0
import { ponder } from 'ponder:registry'
import { claim } from 'ponder:schema'

ponder.on('Vault:AsyncDepositSharesClaimed', async ({ event, context }) => {
  const { controller, receiver, epochId, assets, shares } = event.args
  await context.db.insert(claim).values({
    id: [context.chain.id, event.block.hash, event.log.logIndex].join('/'),
    chainId: context.chain.id,
    blockHash: event.block.hash,
    transactionHash: event.transaction.hash,
    logIndex: event.log.logIndex,
    vault: event.log.address,
    controller,
    receiver,
    requestId: epochId,
    assets,
    shares
  })
})
