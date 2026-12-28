# Cross-check receipts with Web3j

Run from the repository root with Node.js 22.13+, a JDK 21 or newer and Gradle 9. The first build downloads dependencies from Maven Central. Gradle verifies their [recorded checksums](gradle/verification-metadata.xml). Use `--offline` on subsequent runs with the same cached dependencies. No blockchain node is contacted.

```sh
gradle --no-daemon -p interop/web3j clean check
```

[ExportClaims.java](src/main/java/ExportClaims.java) uses [Web3j](https://www.lfdecentralizedtrust.org/projects/web3j) ABI 6.2.0 to compute event topics from type declarations and decode indexed and unindexed data. It reads receipt data, the selected profile and scope. It never reads reference credits, request balances, intermediate checkpoints or the JavaScript decoder.

## Decode your own case

Use a trusted, local [version 1 case](../../docs/usage.md). For example, run the following commands from the repository root and consume the output only if the Gradle task succeeds.

```sh
gradle --no-daemon -p interop/web3j decodeCase \
  -PcaseFile="$PWD/examples/rounded.json" && \
node bin/epochweft.mjs --require-ids \
  --credits interop/web3j/build/selected-case/rows.json \
  --checkpoints examples/rounded-checkpoints.json examples/rounded.json
```

Expect `attributed`, three occurrences, two request checkpoints and two receiver checkpoints. Each successful `decodeCase` run writes a new `build/selected-case/rows.json`. Do not reuse a previous output after a failed run. Check your own receipt against its own balance observations. The example checkpoints apply only to the bundled batch.

| Profile | Data exported | Occurrence index |
| --- | --- | --- |
| `plether` | `claims` with IDs and amounts from the detailed async event | Detailed event |
| `compact` | `claims` with amounts from the deposit and ID from the next marker by global index | Marker |
| `deposit` | `deposits` with amounts only | Deposit |

Only the first two formats are accepted by `--credits`. The standard deposit projection deliberately omits request IDs. It cannot establish individual credits. Use the Node checker separately for claim-window restrictions, per-request debits, compatibility with legacy events, history, balances, duplicate JSON keys and final verdicts. The Java reader is a second decoder for controlled cases. Its input checks are narrower.

## What the build checks

[verify.mjs](verify.mjs) compares every decoded value against local examples. The Java build writes these files under `interop/web3j/build/exports/`.

| Cases | Java rows | Additional check |
| --- | ---: | --- |
| `plether`, `revisit` | 2 + 3 | Swap the first two IDs and require discrepancies at `0x3` and `0x7`. |
| `compact`, `rounded` | 2 + 3 | Reject the same swap at `0x2` and `0x5`. Verify the rounded receiver balances separately. |
| `altitude`, `centrifuge`, `zero-id`, `mixed-ids`, `tied` | 1 + 2 + 2 + 2 + 2 | Check the occurrence, amounts and totals. No inferred request IDs. |
| `before`, `after`, `inclusion-before`, `inclusion-after` | 3 per branch | Compare four active views from the [two](../ponder/capture.json) [recordings](../ponder/inclusion-capture.json). |

[Reader controls](controls.mjs) reverse logs whose indices cross a hexadecimal length boundary above the safe integer range. They also compare both readers on nine deliberately invalid cases, including a foreign marker, position gap, duplicate index and conflicting transaction identity.

The Java task can run without Ponder. To compare all twelve branch rows with a running indexer, follow the [Ponder replay](../ponder/README.md#compare-with-web3j). Only the running indexer tests database rollback. These local comparisons use separate implementations on the same evidence. They do not demonstrate third-party reproduction.
