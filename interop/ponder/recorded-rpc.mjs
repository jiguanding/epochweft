// SPDX-License-Identifier: Apache-2.0
import { createServer } from 'node:http'
import { once } from 'node:events'

const lower = (s) => s.toLowerCase()
const matches = (filter, value) =>
  filter == null ||
  (Array.isArray(filter) ? filter : [filter]).some((v) => v === null || lower(v) === lower(value))

// Only the block and log reads needed by this pinned Ponder version.
// Both competing blocks were mined by Anvil from the same parent.
export async function serve(capture) {
  const { genesis, parent, first, canonical, tip } = capture
  let replaced = false
  const active = () => (replaced ? canonical : first)
  const knownBlocks = () =>
    replaced ? [genesis, parent, first.block, canonical.block, tip] : [genesis, parent, first.block]
  const canonicalBlocks = () =>
    replaced ? [genesis, parent, canonical.block, tip] : [genesis, parent, first.block]
  const blockAt = (tag) =>
    tag === 'latest'
      ? canonicalBlocks().at(-1)
      : tag === 'earliest' || tag === 'finalized' || tag === 'safe'
        ? genesis
        : canonicalBlocks()[Number(tag)]
  function view(block, full) {
    if (!block) return null
    return full ? block : { ...block, transactions: block.transactions.map((tx) => tx.hash) }
  }
  function resolve(method, [arg, full]) {
    switch (method) {
      case 'eth_chainId':
        return '0x7a69'
      case 'eth_blockNumber':
        return blockAt('latest').number
      case 'eth_getBlockByNumber':
        return view(blockAt(arg), full)
      case 'eth_getBlockByHash':
        return view(
          knownBlocks().find((b) => b.hash === arg),
          full
        )
      case 'eth_getTransactionByHash':
        return active().receipt.transactionHash === arg ? active().block.transactions[0] : null
      case 'eth_getTransactionReceipt':
        return active().receipt.transactionHash === arg ? active().receipt : null
      case 'eth_getBlockReceipts': {
        const block = knownBlocks().find((b) => b.hash === arg) ?? blockAt(arg)
        if (!block) return null
        if (block.hash === first.block.hash) return [first.receipt]
        if (block.hash === canonical.block.hash) return [canonical.receipt]
        return []
      }
      case 'eth_getLogs': {
        const branch = arg.blockHash === first.block.hash ? first : active()
        const logs = branch.receipt.logs
        return logs.filter((log) => {
          if (arg.blockHash && arg.blockHash !== log.blockHash) return false
          const height = Number(log.blockNumber)
          if (arg.fromBlock && Number(blockAt(arg.fromBlock)?.number ?? arg.fromBlock) > height) return false
          if (arg.toBlock && Number(blockAt(arg.toBlock)?.number ?? arg.toBlock) < height) return false
          if (!matches(arg.address, log.address)) return false
          return (arg.topics ?? []).every((filter, i) => log.topics[i] && matches(filter, log.topics[i]))
        })
      }
      default:
        throw new Error('Unsupported RPC method ' + method)
    }
  }
  const unknown = new Set()
  const calls = new Map()
  function reply({ id, method, params }) {
    calls.set(method, (calls.get(method) ?? 0) + 1)
    try {
      return { jsonrpc: '2.0', id, result: resolve(method, params ?? []) }
    } catch (error) {
      if (!unknown.has(method)) console.warn(error.message)
      unknown.add(method)
      return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Unsupported request' } }
    }
  }
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end()
    try {
      let body = ''
      for await (const chunk of req) {
        body += chunk
        if (body.length > 262144) return res.writeHead(413).end()
      }
      const query = JSON.parse(body)
      const result = Array.isArray(query) ? query.map(reply) : reply(query)
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
    } catch {
      res.writeHead(400).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    endpoint: 'http://127.0.0.1:' + server.address().port,
    replace() {
      replaced = true
    },
    close() {
      server.closeAllConnections()
      server.close()
    },
    calls,
    unknown
  }
}
