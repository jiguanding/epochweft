# EpochWeft

Check whether a vault indexer recorded the right events, attributed a claim to the right request and kept the right rows after a block replacement. Compare the evidence your system actually stores. A closing balance can agree even when a round trip is missing.

[Mainnet examples](interop/centrifuge/mainnet/README.md) · [SQL exports](interop/sql/README.md) · [GitHub Action](docs/ci.md) · [Claim inputs](docs/usage.md) · [Tested versions](docs/compatibility.md)

## Four activities and two credits

In [one Ethereum transaction](https://etherscan.io/tx/0x852756f7e5f2d3ed96e411bf4efccce0f60c3606e9921caa8969d0662e848eb0#eventlog), the Centrifuge API showed a claim and an incoming transfer for each of two pools. Each share balance rose once. In [another transaction](https://etherscan.io/tx/0xf3e8947f52726739412e59dbec39835b8969b860b56cdabbad97aef4aff70d25#eventlog), shares arrived and left in the same transaction. Dropping both movements leaves the apparent closing balance unchanged.

Try two offline checks on Node.js 22.13 or newer. Neither command needs an install, RPC credentials or a wallet.

```sh
node interop/centrifuge/mainnet/check.mjs --pair --details
node bin/epochweft-window.mjs --summary examples/window/reference.json examples/window/ponder.json
```

The first compares four activity rows with the recorded share movements. The second checks two sUSDS events and progress at all three heights in a block interval. [Rebuild the observations from another source](interop/centrifuge/mainnet/README.md#reproduce-from-a-separate-source) or [build the compact kit](tools/mainnet-quickstart.md) with `python3 tools/mainnet-kit.py mainnet.zip`.

| Question | Entry point | Evidence limit |
| --- | --- | --- |
| Did the export retain every selected vault flow? | [Closed interval](docs/windows.md) · [PostgreSQL, DuckDB, ClickHouse](interop/sql/README.md) | Agreement with a supplied reference, at event or owner-total level |
| Which request funded this payment? | [Single claim transaction](docs/usage.md) | Requires identifying evidence at the request level |
| Did a stale inclusion survive a reorg? | [Active table](docs/active-tables.md) · [Offline replay kit](docs/replay-kit.md) · [HyperIndex rollback](interop/hyperindex/README.md) | Stored block identity and the selected snapshots |
| Can the activity history explain account holdings? | [Centrifuge example](interop/centrifuge/mainnet/README.md) · [rotki experiment](interop/rotki/README.md) | Selected events and account balances under an explicit event mapping |

## Can two equal claims be swapped?

Consider two partial claims in one transaction. Each consumes 30 units from a different request. The operator claims the newer request first, but the indexer credits the older one first. Both request balances, the number of claims and the shares delivered still reconcile. How would a test catch the swap?

| Receipt log index | Assets, base units | Request in the vault event | Request in the faulty export |
| --- | ---: | ---: | ---: |
| `0x3` | 30,000,000 | 474872 | 474871 |
| `0x7` | 30,000,000 | 474871 | 474872 |

Try it with Node.js 22.13 or later. No package install, RPC endpoint, wallet or credentials are needed.

```sh
node bin/epochweft.mjs --credits examples/credits.json examples/plether.json
node bin/epochweft.mjs --credits examples/swapped-credits.json examples/plether.json
```

The first run reports `attributed`. The second returns exit code 1 and identifies both incorrect rows. One of the two errors is shown here.

```json
{
  "code": "CREDIT_FIELD",
  "logIndex": "0x3",
  "field": "requestId",
  "expected": "474872",
  "actual": "474871"
}
```

For an indexer export spanning multiple transactions, [check the full active table](docs/active-tables.md). A second mode replays out-of-order confirmations and invalidations. Both modes report missing, duplicate, stale and misattributed rows.

For the [offline replay kit](docs/replay-kit.md), run `node tools/check-replays.mjs`. It checks four recorded table snapshots, then restores each possible nonempty subset of stale rows as a control. You can supply your own exports.

## How the claim comparison works

```mermaid
flowchart LR
    A[Vault receipt] --> B[Decode selected event layout]
    B --> C[Compare claims by log index]
    D[Full indexer export] --> C
    E[Block and transaction hashes] --> C
    C --> F[Reconcile request debits]
    G[Balances before and after] --> F
    H[Optional reads between calls] --> F
    F --> I[Verdict and field differences]
```

| Evidence | Origin | What it can check |
| --- | --- | --- |
| [Vault receipts and balances](docs/evidence.md) | Local Altitude and Plether tests | Amounts and observed request debits |
| [Centrifuge controller pools](interop/centrifuge/README.md) | Local v3.3.0 integration deployment | Distinguish emitted request IDs from successful balance queries |
| [Compact batch](docs/evidence.md#compact-deposit-marker) | Experimental EVM reference vector | A second way to identify a request |
| [Ponder snapshots](interop/ponder/README.md#same-transaction-different-block) | Local indexer, two competing Anvil blocks | Whether any active row still points to the old block |
| [Web3j adapter](interop/web3j/README.md#decode-your-own-case) | A separate Java ABI decoder | Compare event projections from any supported local case |
| [Naryo confirmations](interop/naryo/README.md#what-happens-when-invalidation-arrives-late) | Pinned Java trigger, simulated receipt lookups | How to keep a replacement when the old inclusion is invalidated later |

Independent indexer reports are welcome. [Record a fresh run](https://github.com/jiguanding/epochweft/issues/new?template=replay.md) with the software revision and both exports.

## When a request appears twice

An approved operator claims 30 USDG three times. The first and third claims draw from the same request. A collector that deduplicates by request ID will lose a credit. A collector that adds both amounts into one row preserves the totals but loses a log occurrence.

| After this claim | Older request | Newer request |
| --- | ---: | ---: |
| Before the batch | 100 | 100 |
| Newer | 100 | 70 |
| Older | 70 | 70 |
| Newer again | 70 | 40 |

```sh
node bin/epochweft.mjs --require-ids \
  --credits examples/revisit-credits.json \
  --checkpoints examples/revisit-checkpoints.json examples/revisit.json
```

Look for three claims at `0x3`, `0x7` and `0xb`, with `checkpointsCompared` equal to 2. The intermediate balances come from contract reads between calls. They can expose a shared ordering error in both streams of ID-bearing events, even when an export copies the same error. A receipt alone cannot supply those reads.

The [five-call experiment](interop/rounding/README.md#which-intermediate-reads-distinguish-five-claims) runs all 30 orderings of five claims against three request IDs. Each ends with the same balances. Removing any one intermediate observation leaves twelve pairs indistinguishable by the remaining balances.

## Can a correct closing balance hide a wrong payout?

In the [delegated batch](interop/rounding/README.md) the receiver starts with 11 shares. Three partial claims pay 3, 6 and 3. A faulty export and its source logs could agree on 4, 6 and 2. Both sequences end at 23 and pay the same total to each request. Independent receiver reads after the first two claims distinguish them.

## Can a balance getter invent a request?

In the [Centrifuge case](interop/centrifuge/README.md) all three requests carry ID zero. Alice has 100 claimable. Querying ID 97 also returns 100 for Alice. Counting both would double her balance. An operator spends 55 from Alice's pool and credits Bob. Bob's own request stays at 17.

```sh
node bin/epochweft.mjs --requests examples/centrifuge-requests.json examples/centrifuge.json
```

The report distinguishes a vault-wide ID convention from the requests observed for a particular controller. It checks the 55-unit debit without guessing how much came from each original order.

## Which rows survive a reorg?

A replacement block changes the order of the first two equal claims. The third claim keeps the same request ID, amount and log index. Its old block hash still has to disappear. [Run the Ponder replay](interop/ponder/README.md) to inspect the full table before and after the rollback, or check exports from a different indexer. A separate Web3j decoder can verify all six rows.

A stricter [second replay](interop/ponder/README.md#same-transaction-different-block) keeps the transaction hash, all 12 log payloads and positions, and the final state root identical. Reusing all three old rows passes the amount and request checks. The block hash is the only conflicting field in the normalized credits.

[Which keys preserve both claims?](interop/hyperindex/README.md#which-keys-preserve-both-claims) Request `474872` occurs twice in one transaction. The [independent in-memory check](https://github.com/enviodev/hyperindex/discussions/2045#discussioncomment-20974261) shows why a request ID loses a claim and why a transaction hash with a log index can hide a missed rollback.

[HyperIndex and Ponder](interop/hyperindex/README.md#all-64-subsets) produced the same complete snapshots for the second replay. Of the 64 ways to keep or drop each of the six rows, eight pass a query restricted to the replacement block. Only one passes the full-table comparison. Run `node --test test/hyperindex.test.mjs` to reproduce the difference offline.

## Where the evidence stops

Run each case from the repository root. The standard projection deliberately hides the vault-specific events.

| Command after `node bin/epochweft.mjs` | Verdict | What the input establishes |
| --- | --- | --- |
| `examples/altitude.json` | `aggregate-only` | One deposit for 15 assets and 14 shares. Two requests fell by 10 and 5 assets. No per-request log identifies the split. |
| `examples/plether.json` | `attributed` | Two explicit claim events agree with the base logs, legacy events and balance changes. Each claim is counted once. |
| `--deposit-only examples/plether.json` | `unresolved` | Removing the ID-bearing evidence leaves two equal payments and two affected requests. |
| `examples/compact.json` | `attributed` | Two deposits have adjacent request markers at indices 2 and 5. |
| `--erc7540 examples/zero-id.json` | `aggregate-only` | Multiple deposits consume one controller pool. |
| `--erc7540 examples/mixed-ids.json` | `mismatch` | The declared requests conflict with the [optional ID policy](docs/usage.md#check-the-request-id-policy). |
| `examples/tied.json` | `unresolved` | Two different call orders in a local EVM produced the same standard events and final balances. |
| `--credits examples/swapped-credits.json examples/plether.json` | `mismatch` | Request IDs in the supplied export disagree with the two event occurrences. |

The Altitude, Centrifuge zero-ID and Plether claim cases above use local executions of independent implementations. Their transaction and block metadata are local. The separately labelled mainnet samples retain public chain identifiers. No result here establishes production use, an implementation defect or compliance with a standard.

## Test the claim command

```sh
node --test test/*.test.mjs
node bin/epochweft.mjs --require-ids --credits examples/credits.json examples/plether.json
```

| Exit | Meaning |
| ---: | --- |
| 0 | All available checks passed. Without `--require-ids`, this can include limited evidence. |
| 1 | The observations contradict one another or the export differs. |
| 2 | Totals agree, but `--require-ids` requested attribution that the input cannot establish. |
| 64 | Invalid, unreadable or unsupported input. |

For a JavaScript test, import `reconcile` from [src/reconcile.mjs](src/reconcile.mjs). The function accepts the parsed case and an optional `{ credits, checkpoints, depositOnly, erc7540, requests }` object. Its result uses strings for all token amounts and request IDs. A malformed case throws `InputError`.

- [Prepare a case and read the report](docs/usage.md)
- [Reproduce the observations with Forge](docs/evidence.md)
- [Cross-check the examples and all four reorg snapshots with Web3j](interop/web3j/README.md)
- [Changes since the initial release](CHANGELOG.md)
- [Contribute a new case](CONTRIBUTING.md) · [Governance](GOVERNANCE.md) · [Roadmap](ROADMAP.md) · [Security](SECURITY.md)

## Scope

The original claim command checks one successful claim-only transaction, one vault, one controller and one receiving address per case. Event semantics depend on the selected implementation. The caller supplies pre- and post-state and, where available, observations between claims. An `attributed` result with `checkpointsCompared: 0` has no independent check of intermediate balances. The event-window command works across a bounded range and does not attribute request IDs. The optional archive readers require an explicit flag and a provider selected by the operator. An RPC response cannot establish chain finality or authenticate the source. No result here establishes price, beneficial ownership or contract safety.

[Report an independent comparison](https://github.com/jiguanding/epochweft/issues/new?template=window.md) with the revision, source you supplied, outcome and negative control. Keep private exports and credentials out of public issues.

Licensed under [Apache-2.0](LICENSE).
