# Four activities and two share credits

A wallet can show both a deposit claim and an incoming transfer for one movement of shares. Counting both as new holdings doubles the credit in each pool below. Keeping only the claim can also be wrong. In the third row the account sent all the shares onward within the same transaction.

| Ethereum transaction | Pool | Share token | Transfer logs | Deposit log | Share credit, base units | Net share change in block |
| --- | --- | --- | --- | ---: | ---: | ---: |
| [26,565,405](https://etherscan.io/tx/0x852756f7e5f2d3ed96e411bf4efccce0f60c3606e9921caa8969d0662e848eb0#eventlog) | 281474976710663 | JAAA | in 347 | 349 | 94,428,576,164 | +94,428,576,164 |
| Same transaction | 281474976710662 | JTRSY | in 351 | 353 | 88,976,165,152 | +88,976,165,152 |
| [26,644,644](https://etherscan.io/tx/0xf3e8947f52726739412e59dbec39835b8969b860b56cdabbad97aef4aff70d25#eventlog) | 281474976710677 | SISF | in 20, out 27 | 23 | 101,769,883,478,721,272,573,788 | 0 |

Each claim in the first transaction reported 99,999,999,999 raw USDC units. The observed account's USDC balance was unchanged across that block. The claim timestamp alone cannot identify when cash first left the account. Keep each share token separate even when two have the same number of decimals.

## Replay the selected fields

Run from the repository root on Node.js 22.13 or newer. No installation or network access is required.

```sh
node interop/centrifuge/mainnet/check.mjs --pair --details
node interop/centrifuge/mainnet/check.mjs
node --test test/mainnet.test.mjs
```

The pair returns `projection-match` with four rows, two claims and two incoming transfer annotations. Both transactions together yield five rows, three claims and two annotations. [cases.json](cases.json) contains the chain observations. [activity.json](activity.json) retains only the fields in the two GraphQL selections. The adapter compares account, network, transaction, pool, share class, exact timestamp and raw amounts. It never pairs adjacent logs.

## Reproduce from a separate source

Choose either path or both. Report the software revision, data source, case and counts. Do not send credentials, unfiltered account histories or raw endpoint URLs containing API keys.

1. **Activity.** Run [pair.graphql](pair.graphql) on a compatible Centrifuge v4 index. Keep the complete response including pagination and errors. From the repository root, run `node interop/centrifuge/mainnet/check.mjs --pair /path/to/response.json`. For both transactions run [activity.graphql](activity.graphql) and omit `--pair`. The query filters on account and a two-second open time interval only. An alias like `h26565405` names the query and conveys no independent block identity. A changed companion policy warrants review. The fixture makes no general claim about which rows the API must emit.
2. **Chain.** Use an Ethereum mainnet archive RPC you trust. The optional command below reads public blocks, transaction receipts, token transfers and contract state. It makes no requests to a preset RPC, sends no transactions and does not need a wallet. Your provider sees the public identifiers being queried. Read-only calls may consume provider quota.

```sh
# Set EPOCHWEFT_RPC_URL in your local environment first.
node interop/centrifuge/mainnet/chain.mjs --rpc
```

The reader checks chain ID and block anchors, receipt inclusion and status. It reads `asset()`, `share()`, `poolId()`, `scId()` and token decimals. It queries all Transfer logs for the selected tokens by block hash and checks account movements against the receipt. In these examples all movements for those tokens and accounts occurred in the selected transaction. It compares `balanceOf(account)` at the parent and closing block using [EIP-1898](https://eips.ethereum.org/EIPS/eip-1898). A different branch or movement fails the comparison. A missing archival result stops the run. There is no fallback to latest state.

A useful negative control is to exchange only the two `DEPOSIT_CLAIMED.tokenAmount` values in a copy of the first response. Total currency, transaction and row count stay fixed. Expect exit 1 and two `TOKEN_AMOUNT` differences. Truncating an otherwise correct response without changing its total count yields exit 2. The activity CLI uses exit 0 for agreement on selected fields, 1 for differences, 2 for insufficient coverage and 64 for invalid input. The RPC reader reports provider errors and unavailable data at exit 2.

## Sources and limits

The observations were collected on 2026-12-30 using Ethereum mainnet RPC and the [v4 public GraphQL endpoint](https://api-v4-main.cfg.embrio.tech/graphql) selected by the [SDK](https://github.com/centrifuge/sdk/blob/ceb8d8363e1269b30693a2585683cd2a4121d8c8/packages/sdk/src/Centrifuge.ts#L234-L255). We also ran the [unmodified SDK query adapter](https://github.com/centrifuge/sdk/blob/ceb8d8363e1269b30693a2585683cd2a4121d8c8/packages/queries/src/graphql/public-api.ts#L1691-L1775) locally. The command in this directory reads the API format directly. The chain reader was checked against [dRPC](https://eth.drpc.org). The input data was selected after observation.

A consistent RPC response does not authenticate consensus, state proofs or beneficial ownership. Both examples have the same event sender and owner. The sample cannot distinguish selection rules for those roles. No API defect, independent operator run or adoption is implied.

The [rotki experiment](../../rotki/README.md) checks historical balances using the same observations and a separately supplied event mapping.
