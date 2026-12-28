# Can a stale claim survive a one-block reorg?

Two competing blocks each contain one transaction with three equal claims. The second block changes which request was claimed first. Both histories leave 70 USDG on the older request and 40 on the newer one.

| Block-wide log index | Original request | Replacement request | Assets | Shares in base units |
| --- | ---: | ---: | ---: | ---: |
| `0x3` | 474871 | 474872 | 30 USDG | 30000000000 |
| `0x7` | 474872 | 474871 | 30 USDG | 30000000000 |
| `0xb` | 474872 | 474872 | 30 USDG | 30000000000 |

The last row is the interesting one. Its request ID, amount, share count and log index all survive the reorg. Its original block and transaction hashes do not. Filtering a query by the expected replacement hash could hide an old row. The [read endpoint](src/api/index.ts) therefore returns the **entire table**.

## Replay the recorded blocks

From the repository root with Node.js 22.13+ and npm, run the following.

```sh
cd interop/ponder
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

The install downloads the pinned dependencies. The test starts Ponder 0.18.10 with a fresh in-memory PGlite database and a loopback RPC server reading [captured Anvil blocks](capture.json). No wallet, external RPC, Java or Solidity compiler is required. The [indexing function](src/index.ts) subscribes only to `AsyncDepositSharesClaimed` from the fixture vault. It never reads the expected credits or balances.

1. Ponder indexes block 2. The test saves all three rows in `reports/replay/before.json`.
2. Without restarting Ponder, the server switches to a different block 2 with the same parent and exposes its child at height 3.
3. The test reads the entire table again into `reports/replay/after.json`. It expects three rows, all from the replacement block. The output in `reports/replay/result.json` includes both balance checks and the deliberately incorrect exports.

The [verifier](verify.mjs) checks the two intermediate balance snapshots on each branch. Its controls reject all six rows retained together, one stale third row, an export from the wrong branch, and old request IDs relabeled with the new hashes. The last case fails at exactly `0x3` and `0x7`. These are deliberate input changes. They do not indicate a Ponder defect.

## Same transaction, different block

The second replay uses [another recording](inclusion-capture.json). It fixes the signed transaction, parent and base fee, then changes the block timestamp. The transaction hash `0x176b3470…`, all twelve log positions and payloads, receipt and transaction roots, state root, and request sequence 474872 → 474871 → 474872 match. Block 2 changes from `0xc0194f82…` to `0x8829e25c…`.

From this directory, choose the run that fits your evidence.

```sh
# Check supplied observations offline. Node built-ins only.
node inclusion-check.mjs observations/before.json observations/after.json
# Run after npm ci. Starts a fresh Ponder database. Also included in npm test.
npm run inclusion
# Run another indexer against this recording, then compare both full exports.
node serve.mjs --inclusion
node inclusion-check.mjs /path/to/before.json /path/to/after.json
```

Inspect `reports/inclusion-replay/result.json` after a fresh run. Expect three rows on each branch and zero old rows in the active replacement view. The same transaction and index key may be updated in place. Reusing the first export for both arguments must fail on `CREDIT_SCOPE` for `blockHash` alone (exit 1). A mixed table or all six rows fails too. Missing block identity makes inclusion inconclusive (exit 2). Preserve each original block hash. Substituting a fresh hash from an RPC lookup would defeat this control.

[Report a fresh run](https://github.com/jiguanding/epochweft/issues/new?template=replay.md) with a version and the result of the stale control. A rerun of supplied JSON alone is a checker test. The [Naryo probe](../naryo/README.md) separately runs an event model and its confirmation trigger with controlled lookups.

## Try a different indexer

Run `node serve.mjs` here to expose the same read-only recording on a random loopback port. Use chain 31337, the vault address printed by the server and start block 1. Save the complete table, press Enter to replace block 2, allow the indexer to catch up, then export the table again. Press Enter to stop the server.

The recording implements the block, log, chain-ID and transaction reads in [recorded-rpc.mjs](recorded-rpc.mjs). It has no arbitrary contract calls, subscriptions or finality progression. An indexer that requires finalized history needs a different test. For each export, provide a JSON array with these fields on **every row**.

| Fields | Encoding |
| --- | --- |
| `chainId` | Decimal string or number |
| `blockHash`, `transactionHash`, `vault`, `controller`, `receiver` | 0x-prefixed hex |
| `logIndex` | Block-wide index as a JSON integer |
| `requestId`, `assets`, `shares` | Decimal strings in base units |

Row order is immaterial. Preserve the original per-row identities. If an export drops block identity, report that limitation instead of filling it in from the expected answer.

```sh
node check-export.mjs /path/to/before.json /path/to/after.json
```

This check uses only Node built-ins and the repository source. A useful independent report includes the source commit, indexer and Node versions, the two whole-table counts and whether an orphaned hash remained. A failing result or an unsupported field is useful too. Please use only this local fixture and omit credentials, private endpoints and production data.

## Recreate the blocks from the vault

The [test-only fork](https://github.com/jiguanding/plether-core/blob/b1776c9df06a27715037c68481f685e6a3905bda/indexing/IndexingState.t.sol) uses the [upstream TrancheVault](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L1147-L1166) and mock balances. An approved operator reads the two request balances after each non-final claim. The vault emits the logs. No vault source or state dump is bundled here.

From `interop/ponder` after installing the npm dependencies, use Forge and Anvil 1.7.1 with Solidity 0.8.39.

```sh
work=$(mktemp -d)
git clone --filter=blob:none --single-branch --branch test/ponder-claim-reorg \
  https://github.com/jiguanding/plether-core.git "$work/plether"
(
  set -e
  cd "$work/plether"
  git checkout --detach b1776c9df06a27715037c68481f685e6a3905bda
  git submodule update --init lib/forge-std lib/openzeppelin-contracts lib/morpho-blue
  mkdir -p artifacts/epochweft
  FOUNDRY_PROFILE=indexer forge test --match-contract '^IndexingStateTest$' -vv
)
npm run live -- "$work/plether/artifacts/epochweft"
npm run live:inclusion -- "$work/plether/artifacts/epochweft"
```

[The collector](collect.mjs) starts an isolated local Anvil process, snapshots block 1, mines one transaction, waits for the indexer, reverts the chain and mines the competing history. Ponder talks directly to that process. Only mock assets and local test accounts are used. The order-changing run writes `reports/live/`. The inclusion run resubmits the original signed bytes, compares both raw RPC responses and writes `reports/inclusion-live/`. Rebuilding with another compiler can change block hashes. Use the same capture for both sides of a comparison.

The fixed replays above require three rows for each branch. For other table sizes, multiple transactions or delayed invalidations, see the [active table checker](../../docs/active-tables.md).

## Compare with Web3j

After `npm test`, run the [Web3j check](../web3j/README.md) with a JDK 21+ and Gradle 9 from this directory.

```sh
gradle --no-daemon -p ../web3j clean check
node compare-web3j.mjs
```

Web3j decodes all four receipts separately. The comparison checks the scope, log index, request ID, assets and shares for each of the twelve rows. Only the Ponder step tests rollback. Neither path establishes external adoption or a production integration.
