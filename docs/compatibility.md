# Tested inputs and limitations

These are local observations from this checkout. A version identifies the software used to produce or read an example. It does not establish support for other revisions, production use or review by that project's maintainers.

## Closed intervals and position history

| Input or engine | What we checked | Limits |
| --- | --- | --- |
| [Three Ethereum heights](../examples/window/README.md) | Receipt selection and a local Ponder 0.18.10 export, including empty heights | One sUSDS transaction with two events. Progress is part of the export. |
| [Centrifuge public API v4](../interop/centrifuge/mainnet/README.md) | Two selected transactions, three claims, two incoming annotations, transfer logs and historical balances | Account and time filters, no universal annotation policy inferred |
| [rotki 9a70600](../interop/rotki/README.md) | Actual historical processor and test database, six controlled histories | Our event mapping and CSV, no production decoder or user database |
| [PostgreSQL 17.12, DuckDB 1.5.3 and ClickHouse 26.12.1.1](../interop/sql/README.md) | The same 20 controls against the actual export queries | Disposable PostgreSQL, embedded DuckDB and chDB. No distributed warehouse was tested. |

## Vault evidence

| Source | How to replay | Information observed | Limit |
| --- | --- | --- | --- |
| [Altitude HedgeFundCore at e67b18b](https://github.com/AltitudeDP/HedgeFundCore/tree/e67b18bc16aa4ee92ac0f9dd135392d4306b4c41) | [Two-request case](evidence.md#altitude) | A single deposit consumes 10 and 5 assets from different requests and delivers 14 shares. | Only the aggregate payout is observed. The fixture assumes zero initial receiver shares. |
| [Plether TrancheVault at 5b84a82](https://github.com/Plether-Fi/plether-core/tree/5b84a82e8197fa9ba98c39c07eeda4e48067c39f) | [Two and three claims](evidence.md#plether) | A detailed event identifies each request and receiver. The two other projections can be checked for agreement. | The emission order and receiver constraint apply to the tested revision. |
| [Centrifuge protocol v3.3.0](https://github.com/centrifuge/protocol/tree/051718ed55e3db59ed713596441e1dc837b8d461) | [Controller pool](../interop/centrifuge/README.md) | Three observed requests with ID zero, two controllers and a delegated deposit and mint. | A balance lookup using another ID can return the same pool. No original-order allocation follows. |
| [Compact reference at dd1a272](https://github.com/jiguanding/vault-request-claims/tree/dd1a272a939a805f329a2e616cd8cb4a1e06ff66) | [Rounded payouts and 30 call orders](../interop/rounding/README.md) | An immediately adjacent marker supplies the request ID. Independent balances test the reported order and shares. | Experimental reference only. No assigned ERC or third-party deployment is assumed. |

## Decoder and indexer evidence

| Software | What actually runs | What remains outside the test |
| --- | --- | --- |
| [Node.js 22.13 and 24](replay-kit.md) | Offline receipt, state, export and delivery comparison. The checker uses built-in modules. | No automatic discovery of missing history or authenticated chain state. |
| [Ponder 0.18.10](../interop/ponder/README.md) | A local indexer and in-memory PGlite database ingest competing blocks from a loopback replay or a local Anvil process. | No inference about a hosted production database or finality beyond this one-block replacement. |
| [HyperIndex 3.22.0](../interop/hyperindex/README.md) | One running indexer processes two sibling blocks served by a local recording. Both complete PostgreSQL tables match the corresponding Ponder snapshots. | One same-transaction replacement, no live provider or HyperSync. |
| [Web3j ABI 6.2.0](../interop/web3j/README.md) | A Java decoder runs separately over all three event layouts and both pairs of branch receipts. | No indexer storage or rollback. The Java reader exports a projection. The Node checker evaluates the claim window. |
| [Naryo at 4508787](../interop/naryo/README.md) | The original Java event model and confirmation trigger run with controlled receipt lookup, block ticks and a recording dispatcher. | No live Naryo process, broker, production scheduling or subscriber persistence. The Ponder export supplies the credit payload. |

## Choosing a check

1. For a single receipt, use the [case reader](usage.md). A match on totals alone may be all the evidence permits.
2. For multiple transactions, use a [complete active table](active-tables.md). Record the actual database view separately from a delivery replay.
3. To reproduce a branch replacement against the supplied local blocks, use the [replay kit](replay-kit.md). Preserve the original block hash stored with each row.
4. If the implementation or deployment changed, supply the new revision and one failing control. Existing profiles should never be selected from a project name alone.
