# Three requests, two controllers, one ID

Can an indexer discover valid request IDs by probing the balance getter? In this local run on [Centrifuge v3.3.0](https://github.com/centrifuge/protocol/tree/051718ed55e3db59ed713596441e1dc837b8d461), querying **97** and **0** returns the same amount for Alice. All three `DepositRequest` events carry ID zero. Treating 97 as a second position would double-count her balance.

The [vault fixes the ID at zero](https://github.com/centrifuge/protocol/blob/051718ed55e3db59ed713596441e1dc837b8d461/src/vaults/BaseVaults.sol#L27). Its [claimable getter](https://github.com/centrifuge/protocol/blob/051718ed55e3db59ed713596441e1dc837b8d461/src/vaults/AsyncVault.sol#L48-L62) uses the controller to select the pool. The [ERC-7540 request-ID rule](https://eips.ethereum.org/EIPS/eip-7540#request-ids) explains this behavior.

## Replay the extracted observations

From the EpochWeft root, with Node.js 22.13 or newer, run

```sh
node bin/epochweft.mjs --requests examples/centrifuge-requests.json examples/centrifuge.json
```

[Three request logs](../../examples/centrifuge-requests.json) record 40 from Alice, 17 from Bob, then 60 from Alice. An approved operator uses `deposit` for 30 assets and `mint` for 25 shares at a one-to-one rate. Both claims draw on Alice's pool and deliver to Bob. The test uses six decimals for each token.

| Observation | Before the two claims | After |
| --- | ---: | ---: |
| Alice, ID 0 | 100 | 45 |
| Alice, probe 97 | 100 | 45 |
| Bob, ID 0 | 17 | 17 |
| Bob's shares | 0 | 55 |

The report counts three deposit requests, two for Alice. The [claim window](../../examples/centrifuge.json) contains eight logs, including two deposits. The single debit is 55,000,000 base units. The `aggregate-only` verdict leaves the split between Alice's two original requests unspecified. Bob's balance as a controller stays fixed even though his share balance as a receiver rises.

Try changing only the position ID in a **copy** of the case to `"97"`. With the request file, expect `unresolved` and `unobserved: ["97"]`. With `--require-ids` the exit code is 2. The [tests](../../test/request-evidence.test.mjs) also replace a request with a synthetic nonzero redemption from the other controller. That deliberately inconsistent sample yields a mismatch and identifies both witnesses. The upstream vault did not produce that control.

## Rebuild from the upstream test deployment

```sh
bash interop/centrifuge/replay.sh
```

This optional command uses Git, Bash, tar, Node.js and Forge (tested with 1.7.1 and Solidity 0.8.28). It downloads a temporary checkout and selected pinned dependencies. Set `SOLC` to a local 0.8.28 executable to avoid a compiler download. The script checks the tag's commit, builds the IR factory and runs only [ZeroPool](ZeroPool.t.sol) against the [upstream integration harness](https://github.com/centrifuge/protocol/blob/051718ed55e3db59ed713596441e1dc837b8d461/test/integration/vaults/VaultBaseTest.sol#L430-L464). FFI is disabled. The deployment, users and tokens are local. No RPC service, account or live funds are needed.

Run `node interop/centrifuge/compare.mjs` without a Forge file to replay the [13 retained observations](observations.json) at their original offsets. These are three earlier requests, both test readings and every log between the readings. The excerpt leaves out setup and unrelated activity. The fresh build checks all 13 against the complete 774-log output and derives the cases from both sources.

The [comparison](compare.mjs) finds two test-only `PoolReading` events. It preserves every log between them, extracts the three earlier request events from that vault, checks the control readings and compares the resulting objects with both files. The log indices are offsets in the complete Forge run, including setup. The two projections have distinct synthetic transaction hashes and a synthetic block hash. They cannot establish actual order on a live chain. The upstream source and its [license](https://github.com/centrifuge/protocol/blob/051718ed55e3db59ed713596441e1dc837b8d461/LICENSE) remain in the upstream repository. This local exercise implies no endorsement or adoption.
