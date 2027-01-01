# Changes

## Unreleased

- [Compare three keys for the same six claim inclusions](interop/hyperindex/README.md#which-keys-preserve-both-claims). The offline test runs the HyperIndex handler against recorded receipts and checks the rows retained by each key.
- [Check all 64 subsets](interop/hyperindex/README.md#all-64-subsets) of the two recorded claim tables. The report now counts seven stale tables that pass a replacement-only check. See the [proposed upstream regression test](https://github.com/enviodev/hyperindex/pull/2046).
- [Replay a one-block replacement with HyperIndex](interop/hyperindex/README.md) and compare both full claim tables. A six-row control demonstrates why a query limited to the replacement block can miss stale rows.

## 0.4.0

### Compare a complete event interval

- [Check a closed range](docs/windows.md) against a separate reference. The new `epochweft-window` CLI and `epochweft/window` library keep individual events and grouped owner totals distinct. A gap in progress suppresses an unsupported missing-row conclusion, while an observed contradiction still fails.
- Use [the optional archive reader](tools/read-window.mjs) to reconstruct a short selection from block receipts and hash-filtered logs. The offline comparator remains dependency-free. Existing transaction and active-table inputs are unchanged.
- [PostgreSQL, DuckDB and ClickHouse](interop/sql/README.md) can supply the same NDJSON export. The [GitHub Action](docs/ci.md) requires event-level agreement and only prints summary data. A [JSON Schema](docs/window.schema.json) describes the three document shapes.

### Reconcile activity with movements

- [Two selected Centrifuge transactions](interop/centrifuge/mainnet/README.md) illustrate when four activity rows represent two credits, and when a credit leaves no closing balance. Compare a fresh v4 query or read the same public blocks from an archive node.
- [Six rotki scenarios](interop/rotki/README.md) load an explicit event mapping into a pinned historical balance processor. The comparison retains absent history, an empty positive-balance result and extra or missing movements as separate observations.
- These are project-run comparisons. A matching fixture does not establish adoption or third-party replication.

## 0.3.0

### Reconcile more than one transaction

- The [active table checker](docs/active-tables.md) compares snapshots for a bounded set of transactions. A delivery mode models retries and delayed invalidations by block inclusion. An unplaceable input cannot suppress a known discrepancy in a different transaction.
- [Replay two local reorganizations](docs/replay-kit.md) or supply your own exports. The report records file digests and tests every nonempty subset of stale rows. One recording preserves the signed transaction, log positions and final state root across distinct blocks.
- Run the optional [Ponder replay](interop/ponder/README.md), [Web3j decoder](interop/web3j/README.md) and [Naryo confirmation probe](interop/naryo/README.md). They exercise separate parts of the workflow. See [what each check covers](docs/compatibility.md).

### Verify what each claim consumed and delivered

- [Check request IDs](docs/usage.md#check-the-request-id-policy) with `--erc7540` or compare observed requests using `--requests`. The [Centrifuge example](interop/centrifuge/README.md) distinguishes a controller pool from an alias accepted by its getter.
- The compact profile reads adjacent request markers. Compare [absolute receiver balances](docs/usage.md#optional-receiver-balances) to expose payout errors that cancel within a request. Inspect [all thirty orders](interop/rounding/README.md#which-intermediate-reads-distinguish-five-claims) of a fixed five-call batch.
- Recheck the [original Forge windows and getter excerpts](interop/forge/README.md) offline. The same source tree now contains the contract observations, control exports and comparison tools.

### Upgrading from 0.2.0

Existing version 1 claim cases and request-only checkpoints remain supported. The core still uses Node.js built-ins. Review the following input checks before upgrading a pipeline.

- A claim-only case rejects same-vault request creation and withdrawal events. Separate those operations from the claim evidence.
- Supplied RPC coordinates must agree. Transactions in a block must fit in log order, including those with an unknown position. An impossible history is invalid input and returns 64.
- With `--requests`, a creation receipt must be earlier than the claim to support its ID. Include heights for different blocks. Missing order evidence can yield `unresolved`, reported separately from missing IDs. Add `--require-ids` if such cases must fail the pipeline.
- Receiver balance observations are optional. When provided, they must cover the opening, closing and every intermediate boundary.

## 0.2.0

- A batch can return to the same request. The [three-claim example](examples/revisit.json) debits 30, 30 and 30 from two requests. Combining the first and last rows preserves totals and loses an occurrence.
- The Plether reader now checks emission order as well as counts and fields. Reversing only the async IDs previously passed when the two claims had equal amounts. This now produces `LEGACY_ORDER`. The rule is specific to the [tested implementation](docs/evidence.md#plether).
- Pass `--checkpoints FILE` to compare intermediate balances collected between calls. This catches a shared ordering error in both ID-bearing streams and the export. Reports include `checkpointsCompared`, which is zero by default.
- An optional [Web3j check](interop/web3j/README.md) decodes both Plether receipts independently and checks matching and deliberately swapped exports.
- The Altitude case now separates the amount claimed, remaining assets and remaining shares. Its aggregate receipt still shows 15 assets and 14 shares.
- The CLI rejects duplicate JSON keys and repeated file options. The library rejects unknown options. Existing version 1 cases retain their format. No new runtime dependency is needed for the checker.
