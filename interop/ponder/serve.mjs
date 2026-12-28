// SPDX-License-Identifier: Apache-2.0
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { serve } from './recorded-rpc.mjs'

const inclusion = process.argv[2] === '--inclusion'
if (process.argv.length !== (inclusion ? 3 : 2)) throw new Error('Usage: node serve.mjs [--inclusion]')
const capture = JSON.parse(await readFile(inclusion ? 'inclusion-capture.json' : 'capture.json'))
const rpc = await serve(capture)
const terminal = createInterface({ input: process.stdin, output: process.stdout })
try {
  console.log('Local read-only RPC', rpc.endpoint)
  console.log('Chain', capture.chainId, 'vault', capture.vault)
  console.log('Current block 2', capture.first.block.hash)
  await terminal.question('Save the original table, then press Enter to replace block 2.\n')
  rpc.replace()
  console.log('Replacement block 2', capture.canonical.block.hash)
  await terminal.question('Save the replacement table, then press Enter to stop.\n')
} finally {
  terminal.close()
  rpc.close()
}
