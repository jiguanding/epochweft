# Development roadmap

The initial scope is deposit-claim reconciliation. The [compatibility table](docs/compatibility.md) records the tested versions and the limits of current evidence. These milestones describe work the project can verify from public artifacts.

| Initial horizon | Current evidence | Next acceptance criterion |
| --- | --- | --- |
| Months 1–3 · Indexer reproduction | [Two local Ponder runs](docs/replay-kit.md) include full before and after snapshots. Independent reproduction remains open. | An external operator records their version, export mapping, both snapshots and a failed stale-export control. |
| Months 4–6 · Second event layout | [Delegation, rounding and repeated partial claims](interop/rounding/README.md) run against the pinned compact reference. | Check another implementation with its own fixture. Document how it associates requests with amounts and how unsupported inputs fail. |
| Months 7–9 · Redemption | Same-vault withdrawal and direct-redemption logs are outside the current deposit window. | Develop a separate fixture for shares debited, assets delivered and direct routing. Prevent a routed amount from also being counted as a wallet payout. |
| Months 10–12 · Client interoperability | [Web3j](interop/web3j/README.md) decodes all three projections. [Naryo](interop/naryo/README.md) exercises a confirmation component with controlled lookups. | Reproduce the delayed-invalidation case with a running subscriber. Save the dispatch stream and the actual database snapshot separately. |

## Short interval pilot

The [window comparison](docs/windows.md) checks ordinary Deposit and Withdraw occurrences without inferring which asynchronous redemption request they consumed. That question remains in the redemption milestone. The [two-pool case](interop/centrifuge/mainnet/README.md) and [account experiment](interop/rotki/README.md) now have local reproductions. The next useful report would come from an independent query or a wallet with its own event mapping. Please record the specific source, revision and control that ran. A documentation clarification and a deployed integration count as different outcomes.

## First useful external result

A partial export is informative. If an indexer retains only a transaction key, identify where it loses the original block hash. If it emits only finalized events, document that policy. Do not fabricate an earlier branch. [Report a run or a limitation](https://github.com/jiguanding/epochweft/issues/new?template=replay.md).
