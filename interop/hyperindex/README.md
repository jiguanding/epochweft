# One transaction in two sibling blocks

Can a rollback leave stale claims even when a query for the new block returns exactly the expected rows? The [six-row control](../../test/hyperindex.test.mjs) shows why the query alone cannot tell.

We ran HyperIndex 3.22.0 with Node.js 24.19.0 and PostgreSQL 17.12 in three fresh databases. All three runs produced identical snapshots and [results](observations/result.json). The indexer detected the replacement, rolled back from height 2 to 1, deleted all three old keys and processed the replacement through height 3. No old rows remained.

| Observation | Complete Claim table | Block hash prefix |
| --- | ---: | --- |
| [Original head at height 2](observations/before.json) | 3 | `0xc0194f82` |
| [Replacement plus its child](observations/after.json) | 3 | `0x8829e25c` |
| Deliberate union of both snapshots | 6 | Both |

## Run the checks

From the repository root, compare both committed exports with the [Ponder observations](../ponder/observations) using Node.js 22.13 or later. This offline test runs in the normal Node test suite.

```sh
node --test test/hyperindex.test.mjs
```

To run the indexer, use Node.js 24 and a local Docker daemon. The following commands install the pinned Envio package, pull the database image and launch the replay.

```sh
cd interop/hyperindex
npm ci --ignore-scripts --no-audit --no-fund
docker pull postgres:17-alpine
node replay.mjs
```

The [runner](replay.mjs) starts a disposable PostgreSQL container bound to loopback. It runs `envio dev` against a [local RPC](../ponder/recorded-rpc.mjs) serving [recorded Anvil blocks](../ponder/inclusion-capture.json). No wallet or public RPC is needed. It waits for indexer progress before each full SQL read, switches branches once without restarting, and removes the container on exit through its cleanup handler. Inspect the snapshots, inclusion report, RPC counts and indexer log in the new directory under `reports/`. The trace checks depend on Envio 3.22.0's log format.

## Regression case

1. At height 2, record the full sorted table. The [handler](src/handlers/Claim.mjs) keys each claim by `(chainId, blockHash, logIndex)`. It reads only event data.
2. Replace that block with a sibling containing the same signed transaction at the same log positions. Publish its child. All three rows at indices 3, 7 and 11 retain every field except `id` and `blockHash`. The [changed-order case](../ponder/README.md) uses a different transaction.
3. Check that the three original keys were deleted and that the entire table equals the replacement snapshot. A transaction-based key could overwrite the old rows and hide a missed deletion.
4. As a negative control, concatenate both snapshots in memory. Filtering by replacement hash finds three correct rows even though six exist. The [comparator](check.mjs) rejects the union and each single stale substitution.

This is a local integration result for one recorded branch switch. The six-row failure is a constructed control. We observed no HyperIndex defect. The run does not cover live RPC behavior, HyperSync, deeper reorganizations or external side effects.

Thanks to Nazeeh Abdul-Hadi for [suggesting the full-table check and clarifying the two cases](https://github.com/enviodev/hyperindex/discussions/2045#discussioncomment-20958938). See also [Envio's reorg testing guide](https://docs.envio.dev/docs/HyperIndex/reorgs-support#testing-reorg-handling).
