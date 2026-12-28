# Reproducing the observations

These cases use local tests, mock balances and the pinned source revisions below. The example files contain factual event fields and test inputs. No third-party Solidity source or deployed transaction is included.

**What was measured.** The Altitude and Plether cases copy the emitter, topics and data of every log in the recorded claim window. The pre- and post-state comes from fixture setup, request getters and share balance checks. Their chain ID of 31337 and their block and transaction hashes are synthetic. Log indices start at zero in each local window. The credit files are constructed reference exports, including a deliberately incorrect one. The [Web3j check](../interop/web3j/README.md) generates separate observations from the receipts. No external indexer supplied these files.

## Run the independent checks

Start in this repository with Node.js 22.13+ and Foundry available. The commands fetch the two public test forks and their pinned dependencies into a temporary directory. Only this optional step needs upstream sources and Solidity compilers. The ordinary Node.js tests need neither. The captures used Forge 1.7.1 with Solidity 0.8.26 and 0.8.39 respectively.

```sh
work=$(mktemp -d)
git clone --filter=blob:none --no-checkout --branch test/deposit-across-epochs \
  https://github.com/jiguanding/HedgeFundCore.git "$work/altitude"
git clone --filter=blob:none --no-checkout --branch test/batch-attribution-replay \
  https://github.com/jiguanding/plether-core.git "$work/plether"

(
  set -e
  cd "$work/altitude"
  git checkout --detach 1fa94591f69d9c902512795819ccfb2d988f1af1
  git submodule update --init --recursive
  forge test --match-test '^testDepositSpansRequestsAtDifferentEpochPrices' --json -vv > "$work/altitude.json"
)
node tools/check-forge.mjs examples/altitude.json "$work/altitude.json" 28

(
  set -e
  cd "$work/plether"
  git checkout --detach fca28fab7e77acf6a9fe8aa2696568f8e4190f02
  git submodule update --init --recursive
  FOUNDRY_TEST=followup forge test --match-test '^test_BatchAttribution' --json -vv > "$work/plether.json"
  FOUNDRY_TEST=followup forge test --match-test '^test_RevisitOneEpochInTheSameBatch' --json -vv > "$work/revisit.json"
)
node tools/check-forge.mjs examples/plether.json "$work/plether.json" 42
node tools/check-forge.mjs examples/revisit.json "$work/revisit.json" 42
```

Each comparison should report an empty `differences` array. The last argument is the number of setup logs **before** the final claim window in that run. The three runs contain 30, 50 and 54 logs respectively. The claim windows cover their last 2, 8 and 12 logs. These offsets are specific to these fixtures. Inspect a `-vvvv` trace before updating them after any source or toolchain change.

The helper checks a single passing test and compares the entire remaining log sequence byte for byte, including emitter and order. It does not extract state from the trace. Review the Solidity assertions for the state checks. The replay checks each event stream in numeric log-index order. An unrelated log between two claim events does not affect the comparison.

## Altitude

[Base implementation](https://github.com/AltitudeDP/HedgeFundCore/blob/e67b18bc16aa4ee92ac0f9dd135392d4306b4c41/src/HedgeFund.sol#L451-L496) · [Test in the fork](https://github.com/jiguanding/HedgeFundCore/blob/1fa94591f69d9c902512795819ccfb2d988f1af1/test/HedgeFund.t.sol#L566-L611) · [Case](../examples/altitude.json)

One controller requests 10 and 25 assets in epochs 1 and 3. Another controller occupies epoch 2. The prices for epochs 1 and 3 are 1 and 1.25. A single ordinary deposit claim consumes 10 and 5, transferring 14 shares to a distinct receiver. The remaining 20 assets entitle this controller to 16 shares. The controller in epoch 2 still has a claim on one share, bringing the vault total to 17. The receipt contains one transfer and one aggregate deposit. The two balance deltas show what changed. The event itself supplies no ID.

## Plether

[Base implementation](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L1147-L1166) · [Test in the fork](https://github.com/jiguanding/plether-core/blob/fca28fab7e77acf6a9fe8aa2696568f8e4190f02/followup/BatchAttribution.t.sol) · [Case](../examples/plether.json)

An approved operator makes two calls in a single batch. Each request starts at 100 USDG. A getter between calls returns 70 for the newer request and 100 for the older one. Both finish at 70. Each claim releases 30,000,000,000 share base units and emits three overlapping views of that claim. The async event supplies the log identity used for individual export rows. Aggregates come only from the base deposits.

The [three-call case](../examples/revisit.json) uses the same two initial positions. The operator claims 30 USDG from epoch 474872, then 474871, then 474872 again. Read the getters in [the test](https://github.com/jiguanding/plether-core/blob/fca28fab7e77acf6a9fe8aa2696568f8e4190f02/followup/BatchAttribution.t.sol#L77-L96) or run it with `-vvvv`. Compare the results with the [checkpoint file](../examples/revisit-checkpoints.json) in base units.

| Completed calls | 474871, older | 474872, newer | Where recorded |
| ---: | ---: | ---: | --- |
| 0 | 100000000 | 100000000 | Initial balances |
| 1 | 100000000 | 70000000 | Checkpoint 1 |
| 2 | 70000000 | 70000000 | Checkpoint 2 |
| 3 | 70000000 | 40000000 | Final balances |

Moving the older call to either end leaves both final balances unchanged. If both ID-bearing event streams and the export reflect that same change, the first or second intermediate read still disagrees. The [permutation test](../test/checkpoints.test.mjs) varies both sequences independently and checks all nine combinations. Only the original sequence in both inputs agrees with every observation.

| Signature | Indexed arguments in order | Use |
| --- | --- | --- |
| `Deposit(address,address,uint256,uint256)` | controller, receiver | Check aggregate assets and shares. |
| `DepositSharesClaimed(address,uint256,uint256,uint256)` | controller, epoch | Check the counts and order of legacy claims. |
| `AsyncDepositSharesClaimed(address,address,uint256,uint256,uint256)` | controller, receiver, epoch | Check request debits and individual credit rows. |
| `ClaimableDepositRedeemRequest(address,uint256,uint256,address,uint256,uint256)` | controller, deposit ID, redemption ID | Reject a window that also routes entitlements directly into redemption. |

The three claim events each encode assets followed by shares in the data. The Plether profile checks that the receiver is the controller, permits a zero-share acknowledgement, and preserves separate claims against the same request. The pinned implementation emits the three events in the order listed above. The [ordering test](../test/checkpoints.test.mjs) interleaves the two deposits, two legacy logs and two async logs in all 90 ways that preserve the order within each stream. Only one sequence matches the implementation. These rules describe this revision only.

## Equal observations

[Original local EVM harness](https://github.com/jiguanding/vault-request-claims/tree/76dbd340236ff2f985e65218e9bcda18e39ffca2) · [Standard projection](../examples/tied.json)

Starting from two independently seeded balances of 40, the test controller called `twice` with IDs 9 then 7 and again in a fresh VM with IDs 7 then 9. Both calls used the same receiver and 30 per request. Retaining just the transfer and deposit logs left identical payloads, balances of 10 and 10, and 60 shares delivered in either order. Index gaps correspond to omitted nonstandard logs. The case deliberately discards the differing calldata and identifier events. Inferring an order from that projection would be a guess.

The independent forks and original EVM harness retain their own licenses and histories. Neither the checker nor its Node.js tests import them.

## Compact deposit marker

The [batch vector](https://github.com/jiguanding/vault-request-claims/blob/dd1a272a939a805f329a2e616cd8cb4a1e06ff66/vectors/wire.json) comes from the author's [experimental working paper](https://github.com/jiguanding/vault-request-claims/blob/dd1a272a939a805f329a2e616cd8cb4a1e06ff66/WORKING-PAPER.md). This second layout is a local reference implementation. It has no assigned ERC number or independent deployment claim.

To reproduce it, check out that revision, install its locked dependencies and run its vector tests. Compare `batch.logs` with [compact.json](../examples/compact.json). Use all six logs, lower-case the emitter and encode each zero-based `index` as a hexadecimal `logIndex`. The wrapper uses the synthetic scope and balances of [tied.json](../examples/tied.json). Each position starts at 40 and ends at 10. The two markers identify 9 then 7. Their signature is `ClaimRequestId(uint256)`, with one indexed nonzero ID and empty data. Transfers do not count as claims.

The [example export](../examples/compact-credits.json) and [swapped export](../examples/compact-swapped.json) are constructed controls. Reversing both markers and export labels can preserve the totals. The [checkpoint test](../test/request-modes.test.mjs) supplies a separate synthetic observation of 40 remaining for 7 and 10 for 9 after one call. It catches that permutation.

The [rounded batch](../interop/rounding/README.md) exercises the same layout through a delegated operator. It reads two request balances and the receiver's share balance between calls. Its control shifts one share between two claims against the same request.

## What the re-inclusion experiment measures

The [two captures](../interop/ponder/README.md) are local Anvil histories. The same-transaction capture stores JSON-RPC transaction fields, receipts, block headers, getter readings and intermediate balances. The live collector additionally compares raw signed bytes retrieved on both branches. The replay compares the recorded fields and roots. It does not reconstruct a state trie or independently establish chain finality.

[Before](../interop/ponder/observations/before.json) and [after](../interop/ponder/observations/after.json) are local Ponder table dumps. The no-block control removes block references from the rows and replaces their row IDs with transaction and index keys. A fresh Ponder replay builds a new database. The [Naryo probe](../interop/naryo/README.md) runs the original Java event model and confirmation trigger with controlled receipt lookups. Neither run constitutes an independent maintainer report.

## Centrifuge

The [reproduction guide](../interop/centrifuge/README.md) covers the v3.3.0 integration deployment, two controller pools, a delegated deposit and a delegated mint. The request reader recognizes `DepositRequest(address,address,uint256,address,uint256)` and `RedeemRequest(address,address,uint256,address,uint256)` from [ERC-7540](https://eips.ethereum.org/EIPS/eip-7540#events). The indexed fields are controller, owner and ID. The data words are sender and amount. Only the deposit events in that example came from the upstream run. The mixed-ID redemption in the negative control is synthetic.
