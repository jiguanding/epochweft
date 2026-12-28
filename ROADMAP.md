# First twelve months

These are targets for discussion with contributors. Each phase has a result another team can check.

| Period | Work | Evidence of completion |
| --- | --- | --- |
| Months 1–3 | Ask an indexer maintainer to export claim rows from a local test. Document the mapping from their native identifiers. | A contributor can reproduce both a matching run and the swapped-ID failure from an independently generated export. |
| Months 4–6 | Extend the [compact marker example](docs/evidence.md#compact-deposit-marker) to repeated partial claims, delegated calls and rounding. | A version-pinned fixture and a negative control run without any chain access. |
| Months 7–9 | Add a separate redemption checker. Account for shares debited and assets received, including a route that never credits the wallet. | A direct route cannot be counted twice as a deposit payout and a redemption request. |
| Months 10–12 | Test adapters from two client environments and document compatibility by revision. | The same corpus produces comparable verdicts, with unsupported cases listed explicitly. |

The first integration question is whether an exporter can retain a block-scoped log identity for each claim. If it cannot, record the loss of information before writing an adapter.
