// SPDX-License-Identifier: Apache-2.0
import { createConfig } from 'ponder'
import { parseAbi } from 'viem'

const rpc = process.env.REPLAY_RPC
const address = process.env.REPLAY_VAULT
if (!rpc || !/^http:\/\/127\.0\.0\.1:\d+$/.test(rpc) || !address || !/^0x[0-9a-f]{40}$/.test(address)) {
  throw new Error('Start the isolated replay with npm test')
}

export default createConfig({
  database: { kind: 'pglite', directory: 'memory://' },
  chains: { local: { id: 31337, rpc, pollingInterval: 250, reorgWindow: 180 } },
  contracts: {
    Vault: {
      chain: 'local',
      abi: parseAbi([
        'event AsyncDepositSharesClaimed(address indexed controller, address indexed receiver, uint256 indexed epochId, uint256 assets, uint256 shares)'
      ]),
      address: address as `0x${string}`,
      startBlock: 1
    }
  }
})
