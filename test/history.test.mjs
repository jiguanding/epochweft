// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs'
import { checkHistory } from '../src/history.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcile, InputError } from 'epochweft'
import { reconcileTable } from 'epochweft/table'

const read = (name) => JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url)))
const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0')
const hex = (n) => '0x' + BigInt(n).toString(16)
const check = ({ sample, requests }) => reconcile(sample, { requests })
const table = (windows) => ({ version: 1, chainId: '31337', vault: windows[0].sample.vault, windows })
const rows = (sample) => {
  const { claims, ...scope } = read('compact-credits')
  return claims.map((c) => ({
    ...scope,
    ...c,
    transactionHash: sample.receipt.transactionHash,
    blockHash: sample.receipt.blockHash,
  }))
}

// Construct synthetic creation events for the two compact identifiers.
function pair() {
  const sample = read('compact')
  const requests = read('centrifuge-requests')
  requests.vault = sample.vault
  const [r] = requests.receipts
  r.blockNumber = '0x7'
  sample.receipt.blockNumber = '0x8'
  for (const [i, log] of r.logs.entries()) {
    log.address = sample.vault
    log.topics[1] = word(sample.controller)
    log.topics[3] = word(i === 0 ? 7 : 9)
  }
  return { sample, requests }
}

test('later requests are inadmissible, even when every request ID and controller matches', () => {
  const p = pair()
  assert.equal(check(p).verdict, 'attributed')
  p.requests.receipts[0].blockNumber = '0x9'
  assert.throws(() => check(p), /request block after claim/)
  p.requests.receipts[0].blockNumber = '0x8'
  assert.throws(() => check(p), /two active blocks/)
})

test('unknown order keeps matching IDs separate from absent IDs', () => {
  const p = pair()
  const [r] = p.requests.receipts
  delete r.blockNumber
  const report = check(p)
  assert.equal(report.verdict, 'unresolved')
  assert.deepEqual(report.claims, [])
  assert.deepEqual(report.requestEvidence.unobserved, [])
  assert.deepEqual(report.requestEvidence.orderUnknown, ['7', '9'])
  assert.equal(report.requestEvidence.unorderedReceipts, 1)
  assert.equal(reconcileTable(table([p]), rows(p.sample)).verdict, 'inconclusive')
  r.logs.shift()
  assert.deepEqual(check(p).requestEvidence.orderUnknown, ['9'])
  assert.deepEqual(check(p).requestEvidence.unobserved, ['7'])
  p.sample.sharesReceived = '55'
  assert.equal(check(p).verdict, 'mismatch')
})

test('an ordered creation suffices even when the same ID appears in an unplaced transaction', () => {
  const p = pair()
  const copy = structuredClone(p.requests.receipts[0])
  copy.transactionHash = word(31)
  copy.blockHash = word(42)
  delete copy.blockNumber
  p.requests.receipts.unshift(copy)
  const r = check(p)
  assert.equal(r.verdict, 'attributed')
  assert.equal(r.requestEvidence.earlierReceipts, 1)
  assert.equal(r.requestEvidence.unorderedReceipts, 1)
  assert.deepEqual(r.requestEvidence.orderUnknown, [])
})

test('same block uses global log order and checks transaction indices if supplied', () => {
  const sample = read('centrifuge')
  const requests = read('centrifuge-requests')
  const [r] = requests.receipts
  r.logs.reverse()
  sample.receipt.logs.reverse()
  assert.equal(reconcile(sample, { requests }).requestEvidence.earlierReceipts, 1)
  r.transactionIndex = '0x9'
  sample.receipt.transactionIndex = '0xa'
  assert.equal(reconcile(sample, { requests }).verdict, 'aggregate-only')
  r.transactionIndex = '0xa'
  assert.throws(() => reconcile(sample, { requests }), /duplicate transactionIndex/)
  r.transactionIndex = '0xb'
  assert.throws(() => reconcile(sample, { requests }), /conflicts with log order/)
  delete r.transactionIndex
  r.logs[0].logIndex = '0x2fe'
  assert.throws(() => reconcile(sample, { requests }), /overlapping/)
  r.logs.forEach((l, i) => {
    l.logIndex = hex(2000 + i)
  })
  assert.throws(() => reconcile(sample, { requests }), /request logs after claim/)
})

test('parse coordinates as lossless quantities and accept consistent log-only metadata', () => {
  const p = pair()
  const [r] = p.requests.receipts
  delete r.blockNumber
  delete p.sample.receipt.blockNumber
  const height = 1n << 128n
  r.logs[0].blockNumber = hex(height)
  p.sample.receipt.logs[0].blockNumber = hex(height + 1n)
  assert.equal(check(p).verdict, 'attributed')
  r.logs[1].blockNumber = hex(height + 2n)
  assert.throws(() => check(p), /inconsistent blockNumber/)
})

test('RPC and wrapper metadata cannot silently disagree', () => {
  for (const mutate of [
    (c) => {
      c.blockHash = word(11)
    },
    (c) => {
      c.transactionHash = word(11)
    },
    (c) => {
      c.receipt.logs[0].blockNumber = '0x7'
    },
    (c) => {
      c.receipt.transactionIndex = '0x01'
    },
    (c) => {
      c.receipt.blockNumber = 7
    },
    (c) => {
      c.receipt.transactionIndex = '0xb'
      c.receipt.logs[1].transactionIndex = '0xa'
    },
  ]) {
    const p = pair()
    mutate(p.sample)
    assert.throws(() => reconcile(p.sample), InputError)
  }
})

test('opted-in windows surface a mixed vault policy even when each individual case is consistent', () => {
  const nonzero = pair()
  const zero = { sample: read('zero-id'), erc7540: true }
  zero.sample.receipt.transactionHash = word(81)
  zero.sample.receipt.blockHash = word(82)
  const plan = table([zero, nonzero])
  const result = reconcileTable(plan, rows(nonzero.sample))
  assert.equal(result.verdict, 'mismatch')
  assert.deepEqual(
    result.errors.map((e) => [e.code, e.zero.window, e.nonzero.window]),
    [['ERC7540_CROSS_WINDOW_IDS', 0, 1]]
  )
  delete zero.erc7540
  assert.equal(reconcileTable(plan, rows(nonzero.sample)).verdict, 'inconclusive')
})

test('multiple claim windows may reuse identical request observations only', () => {
  const a = pair()
  const b = pair()
  b.sample.receipt.transactionHash = word(88)
  b.sample.receipt.blockHash = word(89)
  b.sample.receipt.blockNumber = '0xc'
  const plan = table([a, b])
  const credits = [...rows(a.sample), ...rows(b.sample)]
  b.requests.receipts[0].logs.reverse()
  assert.equal(reconcileTable(plan, credits).verdict, 'match')
  const copy = b.requests.receipts[0]
  copy.logs[0].data = copy.logs[0].data.slice(0, -4) + 'abcd'
  assert.throws(() => reconcileTable(plan, credits), /conflicting copies/)
  copy.transactionHash = word(90)
  copy.blockNumber = '0x9'
  copy.blockHash = a.sample.receipt.blockHash
  assert.throws(() => reconcileTable(plan, credits), /inconsistent block height/)
})

test('detect overlapping ranges even with no duplicated log index', () => {
  const a = pair().sample,
    b = pair().sample
  b.receipt.transactionHash = word(88)
  a.receipt.logs.forEach((log) => {
    log.logIndex = hex(Number(log.logIndex) + 1)
  })
  // Keep the marker adjacent, then interleave the other transaction in a gap.
  for (const l of a.receipt.logs.slice(3)) l.logIndex = hex(Number(l.logIndex) + 10)
  for (const l of b.receipt.logs) l.logIndex = hex(Number(l.logIndex) + 5)
  assert.throws(() => reconcileTable(table([{ sample: a }, { sample: b }]), []), /overlapping/)
})

test('partial transaction coordinates must leave room for every preceding receipt', () => {
  const sample = read('centrifuge')
  const requests = read('centrifuge-requests')
  const claim = sample.receipt
  claim.transactionIndex = '0x0'
  assert.throws(() => reconcile(sample, { requests }), /conflicts with log order/)
  claim.transactionIndex = '0x1'
  assert.equal(reconcile(sample, { requests }).requestEvidence.earlierReceipts, 1)
  // Another transaction with no emitted logs still occupies transaction 0.
  requests.receipts.push({
    blockHash: claim.blockHash,
    transactionHash: word(72),
    transactionIndex: '0x0',
    status: '0x1',
    logs: [],
  })
  assert.throws(() => reconcile(sample, { requests }), /conflicts with log order/)
  claim.transactionIndex = '0x2'
  assert.equal(reconcile(sample, { requests }).verdict, 'aggregate-only')
})

test('incomplete indices cannot squeeze a third transaction between adjacent known indices', () => {
  const sample = read('centrifuge')
  const requests = read('centrifuge-requests')
  const [r] = requests.receipts
  const latest = r.logs.pop()
  r.transactionIndex = '0xa'
  requests.receipts.push({
    blockHash: r.blockHash,
    transactionHash: word(99),
    status: '0x1',
    logs: [latest],
  })
  sample.receipt.transactionIndex = '0xb'
  assert.throws(() => reconcile(sample, { requests }), /conflicts with log order/)
  sample.receipt.transactionIndex = '0xc'
  assert.equal(reconcile(sample, { requests }).requestEvidence.earlierReceipts, 2)
})

test('unknown transaction slots agree with exhaustive placement on small blocks', () => {
  // Three projected receipts. Known indices are at most 3, so no valid
  // placement needs an index above 6. A silent transaction can reserve a slot.
  const choices = [undefined, 0, 1, 2, 3]
  const assignments = []
  for (let a = 0; a <= 4; a++)
    for (let b = a + 1; b <= 5; b++) for (let c = b + 1; c <= 6; c++) assignments.push([a, b, c])
  let checked = 0
  for (const a of choices)
    for (const b of choices)
      for (const c of choices)
        for (const silent of choices) {
          const known = [a, b, c]
          const valid = assignments.some(
            (slots) => !slots.includes(silent) && known.every((n, i) => n === undefined || n === slots[i])
          )
          const history = known.map((n, i) => ({
            first: BigInt(i),
            last: BigInt(i),
            blockHash: word(1),
            transactionIndex: n === undefined ? undefined : BigInt(n),
          }))
          if (silent !== undefined) history.push({ blockHash: word(1), transactionIndex: BigInt(silent) })
          if (valid) assert.doesNotThrow(() => checkHistory(history))
          else assert.throws(() => checkHistory(history), InputError)
          checked++
        }
  assert.equal(checked, 625)
})
