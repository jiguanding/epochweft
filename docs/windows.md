# Compare a closed vault interval

Does a local table still contain exactly the selected [ERC-4626](https://eips.ethereum.org/EIPS/eip-4626) Deposit and Withdraw occurrences, on the recorded branch, at the precision the table actually preserves?

Choose a single chain, vault and inclusive range. Run the checker locally with Node 22.13 or later. No dependencies, network or database credentials are needed.

```sh
node --test test/window.test.mjs
node bin/epochweft-window.mjs --summary reference.json export.json
```

Use the paths of your local JSON documents. Omit `--summary` only in a trusted workspace. The full report can contain amounts, addresses and row keys. The summary includes counts and reason codes, which may still be commercially sensitive. Nothing is uploaded.

The [JSON Schema](window.schema.json) describes the reference, event export and grouped export. The comparator checks numeric bounds, continuity and relationships between fields. For tabular input, see [PostgreSQL, DuckDB and ClickHouse](../interop/sql/README.md). Use `--sql` with the NDJSON export instead of the usual snapshot JSON.

## Prepare two separate inputs

1. Obtain an ordered block sequence and the selected events from a source independent of the table being tested. Establish a trusted end hash by your own chain policy. Verify coverage independently when it matters. This command only checks internal continuity and relative agreement.
2. Export **all active rows** in the scope in one database snapshot. Do not join against a list of expected transactions, filter on a canonical hash, deduplicate, or reconstruct hashes from a fresh lookup. Preserve duplicates and stale inclusions. Store a completion record in the same transaction that commits a block. Record blocks without target events too.
3. Keep money as canonical nonnegative decimal strings in base units. Never round-trip it through a floating-point type. Use a safe JSON integer for block heights and block-wide log positions. Hexadecimal bytes have a lower-case `0x` prefix.
4. Inspect both the verdict and the reason codes. An independent pin may be passed via `--reference-sha256 HEX`. This compares the exact bytes of the file against a 64-character lower-case SHA-256 digest. A digest shipped alongside an untrusted file is a consistency check only.

### Field contract, version 1

Both documents contain `version` (1), `chainId` (positive decimal string), `vault` (20 bytes), `startBlock` and `endBlock`. A document is at most 4 MiB. The largest interval is 4,096 blocks, with at most 16,384 reference events and 16,384 export rows. Split by height at an agreed cut-off if needed. Every interval must carry its own progress evidence. For consecutive intervals, check that the next first parent equals the previous end hash.

| Document | Additional fields |
|---|---|
| Reference | `blocks` contains exactly one `{number,hash,parentHash}` per height, in order. `endBlockHash` equals the last hash. `events` is the complete list for the selected filters. |
| Export | `grain` is `event` or `owner-totals`. `checkpoints` lists `{number,hash}` from the exporting system. `rows` is the active population. |

Each reference event and each event-grain row contains the following fields. Unrecognised fields are rejected.

| Fields | Meaning |
|---|---|
| `blockNumber`, `blockHash`, `transactionHash`, `logIndex` | 32-byte hashes. `logIndex` is block-wide. A missing or null stored block hash is an evidence gap. A reference must have one. |
| `vault`, `event` | Emitting contract, followed by `Deposit` or `Withdraw`. |
| `sender`, `owner`, `receiver` | Event addresses, without any beneficial-ownership inference. `receiver` must be null for Deposit and a 20-byte address for Withdraw. |
| `assets`, `shares` | Raw uint256 decimal strings. Never combine amounts of different tokens. |

An occurrence is located by height and block-wide position in a fixed scope. Branch, transaction, event kind, roles and amounts are separately checked. A stale row cannot substitute for the selected inclusion. A progress gap suppresses missing-row conclusions for that height. A positive contradiction still wins over a gap.

The optional `owner-totals` projection omits `sender`, `receiver` and `logIndex`. There must be one row per height, transaction, event kind and owner within the scope, retaining the block hash. Sum assets and shares separately within each group. Do not net deposits against withdrawals. The default asks for event identity, so an otherwise agreeing totals export returns 2. Pass `--allow-totals` only if group totals are the stated requirement.

| Exit | Verdict | What to do |
|---:|---|---|
| 0 | `match` | The event rows agree with this reference. Record the comparison scope. |
| 0 | `totals-match` | Only the expressly requested group totals agree. Never use this as proof of individual ownership or assignment. |
| 1 | `mismatch` | Review the indicated row, branch or amount. Keep both original snapshots. |
| 2 | `insufficient` | Confirm the watermarks, hashes or granularity. Do not promote to a pass. |
| 64 | `invalid` | Fix the format, scope, size, pin or command invocation before interpreting anything. |

For JavaScript, call `compareWindow(reference, snapshot, {allowTotals: false})` from [the module](../src/window.mjs). The CLI also handles duplicate JSON keys, file-size limits and optional digest checks. The module expects parsed objects.

## What remains unverified

Two copies of the same incomplete list can agree. A complete-looking cursor cannot authenticate the source. The command cannot verify consensus, receipt completeness, balances, share price, solvency, ownership or request IDs. Pair it with an independently regenerated reference when needed. Use the original [claim checker](usage.md) to investigate request-level evidence. The flow export does not manufacture an ID for an aggregate request or a synthetic balance checkpoint from the next log.

## Three-block smoke test

[The sUSDS example](../examples/window/README.md) includes a deposit and a withdrawal at the same share amount, separated by six log positions. From the repository root run

```sh
node bin/epochweft-window.mjs --summary examples/window/reference.json examples/window/ponder.json
```

The result is scoped to these three heights and this vault. Even a perfect net share reconciliation could miss both events.

## Rebuild a short reference from another node

Use [the selection file](../examples/window/plan.json) as a template. Choose the end hash under your own confirmation policy. The capture helper accepts at most 64 heights per invocation and one vault. It reads an operator-supplied archive RPC only if you pass `--rpc` and set `EPOCHWEFT_RPC_URL`. The provider sees the vault and requested heights. Requests may consume provider quota. Run in a private working directory if the scope is sensitive.

```sh
set -eu
work=$(mktemp -d)
node tools/read-window.mjs --rpc examples/window/plan.json > "$work/reference.json"
node bin/epochweft-window.mjs --summary "$work/reference.json" examples/window/ponder.json
```

The reader checks the chain ID, every height, parent links and the end hash. For each block it compares transaction hashes against the entire receipt list and walks all log positions. It then asks for a block-hash-filtered log projection of the vault's Deposit and Withdraw events. Only agreeing projections produce a reference. Both responses come from the same provider. No consensus checks, receipt trie proofs or historical state reads are performed by this helper. The reader expects modern receipts with status fields and standard Ethereum log ordering.

Do not let a failed capture overwrite a known-good file. Use a fresh path and check the exit code. The [CI guide](ci.md) shows how to compare an already prepared pair without network access.
