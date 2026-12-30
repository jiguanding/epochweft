// SPDX-License-Identifier: Apache-2.0
// Optional adapter for the two explicitly invoked chain readers. The core is offline.
import { check } from './input.mjs'

const methods = new Set([
  'eth_chainId', 'eth_getBlockByNumber', 'eth_getTransactionReceipt',
  'eth_getBlockReceipts', 'eth_getLogs', 'eth_call',
])

export function archiveRpc(endpoint) {
  let url
  try { url = new URL(endpoint) } catch { check(false, 'expected an archive RPC URL') }
  check(url.protocol === 'https:' || (url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)), 'HTTPS or loopback required')
  let count = 0
  async function request(method, params) {
    check(methods.has(method), 'unsupported RPC method')
    const id = ++count
    const res = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error',
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(30000),
    })
    if (!res.ok) throw Error('RPC unavailable')
    const reply = await res.json()
    if (reply.jsonrpc !== '2.0' || reply.id !== id || reply.error || reply.result == null)
      throw Error('RPC unavailable')
    return reply.result
  }
  return { request, calls: () => count }
}
