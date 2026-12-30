// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { compareWindow as compare } from '../src/window.mjs'

const H = (n) => '0x' + String(n).padStart(64, '0')
const A = (n) => '0x' + String(n).padStart(40, '0')
const max = String((1n << 256n) - 1n)
function sample() {
  const scope = { version: 1, chainId: '1', vault: A(11), startBlock: 100, endBlock: 102 }
  const blocks = [100, 101, 102].map((number) => ({
    number,
    hash: H(number),
    parentHash: H(number - 1),
  }))
  const event = {
    blockNumber: 101,
    blockHash: H(101),
    transactionHash: H(22),
    vault: scope.vault,
    event: 'Deposit',
    owner: A(55),
    sender: A(44),
    receiver: null,
    assets: '24240204933993287795',
    shares: '21612774652799802686',
    logIndex: 12,
  }
  const events = [
    event,
    { ...event, logIndex: 53, event: 'Withdraw', receiver: A(77), shares: '21612774652799802687' },
  ]
  return [
    { ...scope, blocks, endBlockHash: H(102), events },
    {
      ...scope,
      grain: 'event',
      checkpoints: blocks.map(({ number, hash }) => ({ number, hash })),
      rows: structuredClone(events),
    },
  ]
}
const totals = (out) => ({
  ...out,
  grain: 'owner-totals',
  rows: out.rows.map(({ logIndex, sender, receiver, ...t }) => t),
})
const inspect = (mutate) => {
  const [a, b] = sample()
  mutate(a, b)
  return compare(a, b)
}
const invalid = (mutate, re) => assert.throws(() => inspect(mutate), re)
const codes = (r) => [...r.errors, ...r.gaps].map((x) => x.code)
test('ordered ancestry with unordered events, rows and checkpoints', () => {
  const r = inspect((a, b) => {
    a.events.reverse()
    b.checkpoints.reverse()
  })
  assert.equal(r.verdict, 'match')
  assert.equal(r.checkpointMatches, 3)
  assert.ok(Object.values(r.verifiedHere).every((x) => x === false))
})
test('equal cash in and out, one unit share difference above 2^53', () => {
  const r = inspect((a, b) => {
    b.rows[1].shares = b.rows[0].shares
  })
  assert.equal(r.errors[0].field, 'shares')
  assert.equal(r.errors[0].expected, '21612774652799802687')
})
test('two absent legs fail even when asset net is unchanged', () => {
  const r = inspect((a, b) => {
    b.rows = []
  })
  assert.deepEqual(codes(r), ['MISSING_ROW', 'MISSING_ROW'])
  assert.equal(r.verdict, 'mismatch')
})
test('shared omission is undetectable in a relative comparison', () => {
  const r = inspect((a, b) => {
    a.events = []
    b.rows = []
  })
  assert.equal(r.verdict, 'match')
  assert.equal(r.verifiedHere.referenceAuthenticated, false)
})
test('no empty-block checkpoint differs from an empty complete block', () => {
  const r = inspect((a, b) => {
    b.checkpoints.shift()
  })
  assert.deepEqual(codes(r), ['UNCHECKED_BLOCK'])
  assert.equal(r.verdict, 'insufficient')
})
test('lag does not imply an event was lost', () => {
  const r = inspect((a, b) => {
    b.checkpoints.splice(1, 1)
    b.rows = []
  })
  assert.equal(r.verdict, 'insufficient')
  assert.equal(r.errors.length, 0)
})
test('checkpoint on another branch is an error even in an empty block', () => {
  assert.deepEqual(
    codes(
      inspect((a, b) => {
        b.checkpoints[0].hash = H(800)
      })
    ),
    ['CHECKPOINT_BRANCH']
  )
})
test('missing checkpoint hash, missing row hash are gaps', () => {
  const r = inspect((a, b) => {
    b.checkpoints[0].hash = null
    delete b.rows[0].blockHash
  })
  assert.deepEqual(codes(r), ['CHECKPOINT_NO_HASH', 'ROW_NO_HASH'])
})
test('stale occurrence, same transaction hash and position', () => {
  const r = inspect((a, b) => {
    b.rows[0].blockHash = H(901)
  })
  assert.deepEqual(codes(r), ['STALE_ROW'])
})
test('known error takes precedence over missing evidence', () => {
  const r = inspect((a, b) => {
    b.rows[0].blockHash = null
    b.rows[0].sender = A(111)
  })
  assert.equal(r.verdict, 'mismatch')
  assert.equal(r.errors[0].field, 'sender')
  assert.equal(r.gaps.length, 1)
})
test('duplicate active row or duplicate checkpoint counts', () => {
  assert.deepEqual(
    codes(
      inspect((a, b) => {
        b.rows.push(b.rows[0])
        b.checkpoints.push(b.checkpoints[0])
      })
    ),
    ['DUPLICATE_CHECKPOINT', 'DUPLICATE_ROW']
  )
})
test('extra transaction is not hidden by projecting onto expected hashes', () => {
  assert.deepEqual(
    codes(inspect((a, b) => b.rows.push({ ...b.rows[1], transactionHash: H(55), logIndex: 60 }))),
    ['EXTRA_ROW']
  )
})
test('same position but different transaction, owner and beneficiary', () => {
  const r = inspect((a, b) =>
    Object.assign(b.rows[1], { transactionHash: H(901), owner: A(22), receiver: A(33) })
  )
  assert.deepEqual(r.errors.map((e) => e.field).sort(), ['owner', 'receiver', 'transactionHash'])
})
test('reference must have contiguous headers and a unique end hash', () => {
  invalid((a) => a.blocks.splice(1, 1), /missing blocks/)
  invalid((a) => {
    a.blocks[1].parentHash = H(800)
  }, /ancestry/)
  invalid((a) => {
    a.endBlockHash = H(3)
  }, /end hash/)
  invalid((a) => {
    a.blocks[2].hash = a.endBlockHash = H(100)
  }, /duplicate/)
})
test('reference must not reuse event or transaction identities', () => {
  invalid((a) => a.events.push(a.events[0]), /duplicate reference/)
  invalid((a) => a.events.push({ ...a.events[0], blockNumber: 102, blockHash: H(102) }), /multiple/)
  invalid(
    (a) => a.events.push({ ...a.events[0], logIndex: 25, transactionHash: H(50) }),
    /interleaved/
  )
  invalid((a) => {
    a.events[1].blockHash = H(2)
  }, /outside accepted branch/)
})
test('reference scope, version and unexpected fields fail closed', () => {
  invalid((a, b) => {
    b.chainId = '2'
  }, /scope/)
  invalid((a, b) => {
    b.vault = A(99)
  }, /scope/)
  invalid((a, b) => {
    b.endBlock++
  }, /scope/)
  invalid((a, b) => {
    b.version = 9
  }, /version/)
  invalid((a, b) => {
    b.rows[0].requestId = '1'
  }, /unexpected/)
  invalid((a) => {
    a.endBlock = a.startBlock + 4096
  }, /range/)
  invalid((a, b) => {
    b.rows[0].blockNumber = 103
  }, /outside/)
})
test('unsafe integers, numeric amounts and noncanonical encodings are rejected', () => {
  for (const v of [1, NaN, null, '01', '-1', '1.5', '1e2', String(1n << 256n)])
    invalid((a, b) => {
      b.rows[0].assets = v
    }, /uint256/)
  invalid((a, b) => {
    b.rows[0].logIndex = Number.MAX_SAFE_INTEGER + 1
  }, /safe integer/)
  invalid((a, b) => {
    b.rows[0].transactionHash = '0xAA'
  }, /hash/)
})
test('caller, owner and payout receiver are distinct roles', () => {
  invalid((a, b) => {
    b.rows[0].receiver = A(55)
  }, /null receiver/)
  invalid((a, b) => {
    b.rows[1].receiver = null
  }, /address/)
  invalid((a, b) => {
    b.rows[1].event = 'Redeem'
  }, /Deposit or Withdraw/)
})
test('aggregate projection must be requested and never becomes event equivalence', () => {
  const [a, b] = sample(),
    t = totals(b)
  assert.equal(compare(a, t).verdict, 'insufficient')
  assert.equal(compare(a, t, { allowTotals: true }).verdict, 'totals-match')
  assert.throws(() => compare(a, t, { allowTotals: 'false' }), /allowTotals/)
})
test('add two uint256 maximum deposits as exact grouped totals', () => {
  const [a, b] = sample()
  const x = { ...a.events[0], assets: max, shares: max }
  a.events = [x, { ...x, logIndex: 71, sender: A(99) }]
  const sum = String(BigInt(max) * 2n)
  const t = totals({ ...b, rows: [{ ...x, assets: sum, shares: sum }] })
  const r = compare(a, t, { allowTotals: true })
  assert.equal(r.expectedRows, 1)
  assert.equal(r.eventCount, 2)
  assert.equal(r.verdict, 'totals-match')
  t.rows[0].shares = String(BigInt(sum) - 1n)
  assert.equal(compare(a, t, { allowTotals: true }).verdict, 'mismatch')
})
test('a repeated owner on two transactions is not one total', () => {
  const [a, b] = sample()
  a.events[1] = { ...a.events[0], logIndex: 62, transactionHash: H(99) }
  const t = totals({ ...b, rows: a.events })
  assert.equal(compare(a, t, { allowTotals: true }).expectedRows, 2)
  t.rows.pop()
  assert.deepEqual(codes(compare(a, t, { allowTotals: true })), ['MISSING_ROW'])
})
const cli = fileURLToPath(new URL('../bin/epochweft-window.mjs', import.meta.url))
function run(args, ref, out) {
  const temp = mkdtempSync(join(tmpdir(), 'window-'))
  try {
    const paths = [ref, out].map((s, i) => {
      const p = join(temp, String(i) + '.json')
      writeFileSync(p, typeof s === 'string' ? s : JSON.stringify(s))
      return p
    })
    return spawnSync(process.execPath, [cli, ...args, ...paths], { encoding: 'utf8' })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
test('CLI returns 0, 1, 2 or 64 and rejects duplicate JSON fields', () => {
  const [a, b] = sample()
  assert.equal(run([], a, b).status, 0)
  assert.equal(run([], a, { ...b, rows: [] }).status, 1)
  assert.equal(run([], a, totals(b)).status, 2)
  assert.equal(run(['--allow-totals'], a, totals(b)).status, 0)
  assert.equal(
    run([], a, JSON.stringify(b).replace('{"version"', '{"version":1,"version"')).status,
    64
  )
})
test('CLI pin binds exact file bytes and is not a state proof', () => {
  const [a, b] = sample()
  const pin = createHash('sha256').update(JSON.stringify(a)).digest('hex')
  const r = run(['--reference-sha256', pin], a, b)
  assert.equal(JSON.parse(r.stdout).referencePinMatched, true)
  assert.equal(run(['--reference-sha256', pin], JSON.stringify(a) + '\n', b).status, 64)
  assert.equal(
    run(['--reference-sha256', pin], { ...a, events: [] }, { ...b, rows: [] }).status,
    64
  )
})
test('summary strips raw identifiers and amounts even on mismatch and invalid input', () => {
  const [a, b] = sample()
  b.rows[0].assets = '900001'
  const r = run(['--summary'], a, b)
  assert.equal(r.status, 1)
  assert.deepEqual(JSON.parse(r.stdout).errors, { FIELD_DIFFERENCE: 1 })
  assert.doesNotMatch(r.stdout, /0x|900001|24240204933|sha256/)
  const err = run(['--summary'], a, { ...b, 'customer-specific-field': 'secret' })
  assert.equal(err.status, 64)
  assert.doesNotMatch(err.stderr, /customer-specific-field|secret/)
})
