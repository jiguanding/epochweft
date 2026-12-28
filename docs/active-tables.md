# Check a full active table

Run from the repository root with Node.js 22.13+. These commands read the archived [same-transaction reorg](../interop/ponder/README.md#same-transaction-different-block). They need no running services.

```sh
work=$(mktemp -d)
node interop/ponder/plan.mjs > "$work/plan.json"
node bin/epochweft-table.mjs "$work/plan.json" interop/ponder/observations/after.json
# Deliberate failures. Expect exit 1 and exit 2 respectively.
node bin/epochweft-table.mjs "$work/plan.json" interop/ponder/observations/before.json
node bin/epochweft-table.mjs "$work/plan.json" interop/ponder/observations/no-block-control.json
```

Three claims keep their transaction hash, log indices and amounts across a replacement of block 2. Comparing the old snapshot to the new plan gives three `BLOCK_MISMATCH` errors at `0x3`, `0x7` and `0xb`. The third command withholds a verdict on block identity. A fresh lookup by transaction hash would silently rewrite history. Keep the hash stored with each row.

## Choose the population first

Choose one chain, one vault and a bounded set of claim transactions. Export **every** active credit in that scope, including any row still pointing to an abandoned branch. Do not filter the export using the expected transaction or block hashes. That would hide extra rows. Keep the receipts and balance reads independent of the table. These checks cannot detect an omission shared by both inputs.

Build a plan with the original [case format](usage.md). Each window is a separate claim-only transaction. Different windows can have different controllers and receivers. Each must identify individual claims for a match.

```js
import { readFileSync } from 'node:fs'
import { reconcileTable } from './src/table.mjs'

const read = name => JSON.parse(readFileSync('examples/' + name + '.json'))
const sample = read('compact')
const plan = { version: 1, chainId: sample.chainId, vault: sample.vault, windows: [{ sample }] }
const { claims, ...scope } = read('compact-credits')
const rows = claims.map(claim => ({ ...scope, ...claim }))
console.log(reconcileTable(plan, rows))
```

Each window accepts `sample` and optional `checkpoints`, `requests` and `erc7540` arguments as in the single-case checker. Supply JSON objects inline. A transaction can appear only once. Transactions in one block must have separate, non-interleaving log ranges. Supply receipt block numbers to detect competing blocks at a height. The same request receipt can support several claims if each copy has the same coordinates and log content. Log array order and hex letter case are immaterial. Keep each window's [request history](usage.md#which-creation-receipts-precede-the-claim) earlier than its claim.

ID rules apply only to windows with `erc7540: true` or a request file. When one such window uses zero and another uses nonzero IDs, `ERC7540_CROSS_WINDOW_IDS` identifies both transaction hashes and their window numbers. A non-participating window cannot establish a policy conflict. The plan does not prove ancestry, history completeness or continuity of state across separate windows.

For a scope known to contain no active claims, use `windows: []` **and** `expectEmpty: true`. The flag is an explicit assertion by the caller. An unexpected active row then fails the comparison.

## Row fields

The input file is a JSON array. The [example snapshot](../interop/ponder/observations/after.json) has three rows. The checker imposes no three-row requirement. The optional database primary key `id` has no role in the comparison.

| Field | Accepted value |
| --- | --- |
| `chainId` | Positive decimal string or safe integer |
| `vault`, `controller`, `receiver` | 20-byte addresses |
| `blockHash`, `transactionHash` | 32-byte hashes as originally recorded |
| `logIndex` | Block-wide index as a nonnegative safe integer or canonical hex quantity |
| `requestId`, `assets`, `shares` | Unsigned decimal strings in base units |

Rows can arrive in any order. A repeated request ID can be legitimate. A second active row for the same transaction and log index fails, even if all other fields agree. A missing or null block hash leaves a gap. A malformed hash is invalid input.

## Delivery stream

Use `node bin/epochweft-table.mjs --deliveries PLAN.json EVENTS.json` or `reconcileTable(plan, events, { deliveries: true })`. Each event carries an additional `status`.

| Status | Required information | Effect |
| --- | --- | --- |
| `UNCONFIRMED` or `CONFIRMED` | Full row | Add the occurrence once. Retries must preserve its values. |
| `INVALIDATED` | Chain, vault, block hash, transaction hash and log index | Retire only that exact inclusion, including any later duplicate notification. |

This model includes pending credits. It covers a single active period for each exact block inclusion. Split the stream if the **same block hash** becomes active again after invalidation. Supply the initial rows as events when starting from a nonempty state. An invalidation arriving first is retained as a tombstone. A delayed invalidation for the old block cannot delete its replacement. Map provider-specific flags explicitly before use.

The replay checks the active set implied by the supplied events. Run the snapshot check on the actual database export as well to check persistence. Neither mode tests finality or guarantees delivery of every message.

## Report and bounds

| Exit | Verdict | Interpretation |
| ---: | --- | --- |
| 0 | `match` | The active rows and all attributed windows agree. |
| 1 | `mismatch` | At least one contradiction, even if other evidence is incomplete. |
| 2 | `inconclusive` | A window lacks attribution or a row lacks its recorded block hash. |
| 64 | Invalid input | Fix the shape, bounds, overlapping receipts or unsupported options. |

`errors` and `gaps` are separate. Row and window numbers are zero-based input offsets. Uncertain windows quarantine their own transaction. A delivery without a block hash only prevents lifecycle reconstruction for its own transaction and log index. Unknown counts are `null`. The invalidation count measures distinct retired inclusions.

Each CLI file is capped at 4 MiB. A plan allows up to 256 windows and 16,384 logs in total across unique claim and request receipts. The caps are 16,384 distinct receipts and 32,768 request references including repeated copies. The table or stream accepts at most 16,384 rows. Individual [case limits](usage.md) still apply. Split larger datasets at boundaries that preserve each complete transaction and its competing inclusions.
