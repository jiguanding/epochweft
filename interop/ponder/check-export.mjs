// SPDX-License-Identifier: Apache-2.0
import { load } from '../../src/read-json.mjs'
import { verify } from './verify.mjs'

if (process.argv.length !== 4) {
  console.error('Usage: node check-export.mjs BEFORE.json AFTER.json')
  process.exitCode = 64
} else {
  try {
    const [capture, before, after] = await Promise.all(['capture.json', ...process.argv.slice(2)].map(load))
    const result = await verify(capture, before, after)
    console.log(
      JSON.stringify(
        {
          original: result.original.claims,
          replacement: result.replacement.claims,
          checkpointsPerBranch: [result.original.checkpointsCompared, result.replacement.checkpointsCompared],
          controls: ['wrong block', 'relabeled requests', 'mixed block provenance', 'six retained rows']
        },
        null,
        2
      )
    )
  } catch (error) {
    console.error(error.message.slice(0, 1200))
    process.exitCode = 1
  }
}
