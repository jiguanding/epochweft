// SPDX-License-Identifier: Apache-2.0
import { recording, replay } from './stream.mjs'

const eventsOnly = process.argv[2] === '--events'
if (process.argv.length !== (eventsOnly ? 3 : 2)) {
  console.error('Usage: node interop/naryo/replay.mjs [--events]')
  process.exit(64)
}
const { events, replaced, missing, control } = replay(await recording())
console.log(JSON.stringify(eventsOnly ? events : { replaced, missing, control }, null, 2))
