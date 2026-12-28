// SPDX-License-Identifier: Apache-2.0
import { load } from '../../src/read-json.mjs'
import { activePlan } from './verify.mjs'

// Build only from receipt and contract observations, never from export rows.
const capture = await load(new URL('inclusion-capture.json', import.meta.url))
console.log(JSON.stringify(activePlan(capture, capture.canonical), null, 2))
