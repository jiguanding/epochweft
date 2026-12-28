// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { load } from '../../src/read-json.mjs'

// This parser is limited to the three selected traces. Within one complete
// observation, getter order varies. Compare by request ID and controller.
export function verifyReads(sample, checkpoints, trace, initialZero) {
  const balances = new Map(sample.positions.map((p) => [p.requestId, []]))
  const shares = []
  const lines = trace.split(/\r?\n/)
  for (const [index, line] of lines.entries()) {
    const call = line.match(/::(claimableDepositRequest|balanceOf)\(([^)]+)\)/)
    if (!call) continue
    const [, name, args] = call
    const address = args.match(/0x[0-9a-fA-F]{40}/)?.[0].toLowerCase()
    const value = lines[index + 1]?.match(/\[Return\] (\d+)(?: |$)/)?.[1]
    assert.ok(address && value !== undefined, 'Expected a selected getter and its immediate result')
    if (name === 'balanceOf') {
      assert.equal(address, sample.receiver)
      shares.push(value)
    } else if (address === sample.controller) {
      const requestId = args.match(/^\d+/)?.[0]
      assert.ok(balances.has(requestId), 'Unknown request in trace')
      balances.get(requestId).push(value)
    }
  }
  for (const p of sample.positions) {
    const observed = balances.get(p.requestId)
    const expected = [
      p.before,
      ...checkpoints.map((point) => point.balances.find((b) => b.requestId === p.requestId)?.claimable),
      p.after,
    ]
    assert.deepEqual(observed, expected, 'Mismatching getter sequence for request ' + p.requestId)
  }
  // The Altitude harness starts with an empty receiver and only reads the
  // closing balance. Do not count an assumed opening balance as an observation.
  assert.equal(shares.length, initialZero ? 1 : 2)
  assert.equal(String(BigInt(shares.at(-1)) - (initialZero ? 0n : BigInt(shares[0]))), sample.sharesReceived)
  return {
    requestReads: [...balances.values()].reduce((sum, v) => sum + v.length, 0),
    shareReads: shares.length,
    initialBalanceAssumedZero: initialZero,
  }
}

export async function compareReads(name) {
  const read = (path) => load(new URL('../../examples/' + path + '.json', import.meta.url))
  const raw = await readFile(new URL('./reads/' + name + '.txt', import.meta.url), 'utf8')
  const points = name === 'altitude' ? [] : (await read(name + '-checkpoints')).checkpoints
  return verifyReads(await read(name), points, raw, name === 'altitude')
}
