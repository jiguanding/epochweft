# Offline replay kit

Use the source tree and Node.js 22.13 or later. Run from its root. The default commands need no package install, keys, RPC endpoint, Java or Solidity toolchain.

```sh
node tools/check-replays.mjs
node interop/rounding/orders.mjs
node --test test/*.test.mjs
```

The first command writes a JSON report for two branch replacements. The second command compares [30 five-call orders](../interop/rounding/README.md#which-intermediate-reads-distinguish-five-claims). The test suite also checks the [recorded Forge runs](../interop/forge/README.md), [Centrifuge excerpt](../interop/centrifuge/observations.json), [rounded payouts](../interop/rounding/README.md) and [Naryo dispatches](../interop/naryo/README.md). Rebuilding these observations from their original software is optional and separate.

For a separate check of replacement and disappearance, run the [SQLite subscriber example](../interop/naryo/README.md#check-a-subscriber-with-sqlite) with Python 3.9+. It compares three deletion policies across 42 delivery schedules.

## Read the report

| Case | What changes | If all original rows are reused |
| --- | --- | --- |
| `order` | Block hash, transaction hash and order of the first two requests | Three unexpected original keys and three missing replacements |
| `inclusion` | Block hash changes. Transaction hash, log indices, event data and final state root agree. | Three `BLOCK_MISMATCH` errors |

Each branch must first match the supplied receipt, intermediate observations and active rows. Only then does the checker generate seven nonempty subsets of the three replacement positions. For each subset it puts back the old rows at those indices, retaining the original identities. Detection requires the exact error codes and counts. These are synthetic controls on top of two recorded histories. A successful run reports seven detections per history and no failures.

`source: "bundled"` uses the archived Ponder exports. `source: "supplied"` means the caller supplied files. Either source can be copied. Neither label identifies who ran the indexer. SHA-256 fields cover the exact bytes read for each recording and export. Reformatting JSON changes these values even when rows agree.

## Check a fresh indexer

Run the [recorded RPC replay](../interop/ponder/README.md#same-transaction-different-block) or use an adapter of your own with these exact recordings. Save complete before and after arrays in the [table format](active-tables.md#row-fields). Keep the block hash stored by the indexer on each row. Do not fetch it retrospectively.

```sh
node tools/check-replays.mjs --case inclusion BEFORE.json AFTER.json
node tools/check-replays.mjs --case order BEFORE.json AFTER.json
```

Run either case independently. Use a separate pair of exports for each. A fresh chain with different block hashes requires a matching [active table plan](active-tables.md). These two commands are specific to the bundled recordings.

| Exit | Meaning |
| ---: | --- |
| 0 | Original, replacement and all seven control results agree for every selected case. |
| 1 | A snapshot contradicts its reference or a control behaved unexpectedly. |
| 2 | Block attribution is inconclusive. |
| 64 | Invalid arguments, unreadable file or invalid input. |

The report omits local file paths. It can contain public test addresses, transaction hashes and reported differences. Review before sharing. A report of independent reproduction should include the software revision, operator affiliation, export procedure, unsupported calls and any manual transformations. Use the [replay issue template](https://github.com/jiguanding/epochweft/issues/new?template=replay.md). Keep private inputs local.
