# A payout error that cancels within one request

Three claims consume five assets each. Claim 9 pays two shares per three assets, rounded down on each call. Claim 7 pays four per three. The receiver already owns eleven shares. An operator acts for a different controller.

| Observation | Request 7 remaining | Request 9 remaining | New shares | Receiver balance |
| --- | ---: | ---: | ---: | ---: |
| Before | 20 | 20 | — | 11 |
| Claim 9 | 20 | 15 | 3 | 14 |
| Claim 7 | 15 | 15 | 6 | 20 |
| Claim 9 | 15 | 10 | 3 | 23 |

Run the offline case from the repository root.

```sh
node bin/epochweft.mjs --require-ids \
  --checkpoints examples/rounded-checkpoints.json \
  --credits examples/rounded-credits.json examples/rounded.json
node --test test/receiver-balances.test.mjs
```

The [counterexample](../../test/receiver-balances.test.mjs) changes only a copy of the evidence. It assigns payouts of 4, 6 and 2 to the three occurrences in the transfer logs, deposit logs and credit rows. Both inputs still credit six shares to request 9. The receiver still ends with 23 shares, and every request balance is unchanged between the two scenarios.

The extra share on the first claim predicts balances of 15 and 21 at the two intermediate observations. The independent reads show 14 and 20. Expect `CHECKPOINT_RECEIVER_SHARES` at markers `0x2` and `0x5`. Reversing the discrepancy on the last claim restores the correct closing balance. The location in each error is the boundary where the cumulative balance disagrees. It does not imply both calls are faulty.

## Reproduce the observations

Use Git, Bash, Node.js 22.13+ and npm with network access. The script creates a temporary tree, verifies the source revision, installs locked dependencies with lifecycle scripts disabled and cleans up on exit.

```sh
bash interop/rounding/replay.sh
```

[The collector](observe.mjs) compiles a separate [batch reader](BatchReader.sol) alongside the pinned [BalanceVault test implementation](https://github.com/jiguanding/vault-request-claims/blob/dd1a272a939a805f329a2e616cd8cb4a1e06ff66/test/fixtures/Vaults.sol). The reference vault code is unchanged. In an in-memory EthereumJS VM it first verifies that a call without authorization reverts with no retained logs or balance change. After approval, the reader calls the vault three times in one execution. It reads both request balances and the receiver's token balance after each call. Separate reads before and after the batch establish the endpoints.

- [Case](../../examples/rounded.json). All nine EVM logs, including the three transfers. Chain ID, block hash and transaction hash are synthetic fixture identifiers. Log indices are zero-based VM offsets.
- [Observations](../../examples/rounded-checkpoints.json). Getter results collected independently of event decoding. The receiver's absolute balance includes the initial eleven shares.
- [Credit control](../../examples/rounded-credits.json). Constructed from the known call schedule, marker offsets and observed balance differences. No external indexer supplied these credits.

The ratios are properties of this reference test. EpochWeft never assumes a conversion rate, chooses a rounding rule or assesses the economic correctness of a payout. The test supports the experimental compact layout and makes no claim about an assigned ERC or deployed vault.
