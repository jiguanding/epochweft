# Changes

## Unreleased

- Compare [all 30 orders of a five-claim batch](interop/rounding/README.md#which-intermediate-reads-distinguish-five-claims). A second count identifies the pairs of histories that become indistinguishable by balance when one observation is omitted.

- [Replay both recordings offline](docs/replay-kit.md) or supply two indexer snapshots. The report includes file digests and every nonempty stale subset. The tests compare the original Forge log windows, selected getter returns and Centrifuge observation offsets.

- Decode [a local case with Web3j](interop/web3j/README.md#decode-your-own-case). The Java adapter now covers all three event layouts. Check ten detailed claims, nine standard deposit observations, four reorg views and malformed input controls.

- Validate claim and request ordering. A later request, conflicting RPC coordinates or overlapping transactions are invalid input. Different blocks without comparable heights can now yield `unresolved` with `requestEvidence.orderUnknown`. Provide both block numbers or preserve the original same-block log positions. Explicitly opted-in table windows now share the vault-wide request ID check.

- Optionally compare absolute receiver share balances after each claim. The [delegated rounding case](interop/rounding/README.md) shows how two payout errors can cancel within one request. Existing asset-only checkpoint files remain valid.

- Rebuild the [Naryo confirmation trace](interop/naryo/README.md#what-happens-when-invalidation-arrives-late) or verify the archived dispatches offline. The model probe remains available separately.

- [Compare active tables](docs/active-tables.md) with multiple claim windows or replay delayed invalidations. Missing evidence on one key no longer hides a known error on another in the inclusion CLI. Web3j now checks both pairs of competing branches.

- Verify ID conventions against request events with `--requests`. The [Centrifuge run](interop/centrifuge/README.md) separates controller pools from getter aliases. Missing request evidence withholds attribution. Claim-only inputs now reject same-vault request creation or withdrawal events.

- Added a same-transaction [re-inclusion test](interop/ponder/README.md#same-transaction-different-block) and a separate [Naryo object probe](interop/naryo/README.md).
- Added an opt-in `--erc7540` request ID check and a `compact` deposit profile. Existing runs keep their original verdict rules.

- Added an isolated [Ponder reorg replay](interop/ponder/README.md). Inspect all rows before and after a replacement block, test another indexer's export or regenerate the blocks locally from the test vault. The optional Web3j build now decodes both branches.

## 0.2.0

- A batch can return to the same request. The [three-claim example](examples/revisit.json) debits 30, 30 and 30 from two requests. Combining the first and last rows preserves totals and loses an occurrence.
- The Plether reader now checks emission order as well as counts and fields. Reversing only the async IDs previously passed when the two claims had equal amounts. This now produces `LEGACY_ORDER`. The rule is specific to the [tested implementation](docs/evidence.md#plether).
- Pass `--checkpoints FILE` to compare intermediate balances collected between calls. This catches a shared ordering error in both ID-bearing streams and the export. Reports include `checkpointsCompared`, which is zero by default.
- An optional [Web3j check](interop/web3j/README.md) decodes both Plether receipts independently and checks matching and deliberately swapped exports.
- The Altitude case now separates the amount claimed, remaining assets and remaining shares. Its aggregate receipt still shows 15 assets and 14 shares.
- The CLI rejects duplicate JSON keys and repeated file options. The library rejects unknown options. Existing version 1 cases retain their format. No new runtime dependency is needed for the checker.
