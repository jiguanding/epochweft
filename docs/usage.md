# Preparing a replay

Start with [the small aggregate example](../examples/altitude.json). Choose a single successful deposit-claim transaction from a controlled test. Supply every affected request for the chosen controller. Multiple claims in a single transaction are supported. Other actions that change those balances or move the receiver's shares make the comparison unreliable.

## Collect state separately from logs

1. Before execution, record `claimableDepositRequest(id, controller)` for each request and the receiver's share balance.
2. Execute the transaction and retain the receipt. Record the same balances immediately afterwards. Use the actual share token, which may differ from the vault.
3. Subtract the old share balance from the new one. Supply this as `sharesReceived`. Leave the two asset balances separate in each position.
4. Copy the receipt into the case and label the profile. Choose the vault the logs came from. For a proxy, this is normally the emitting proxy address.
5. To check an indexer, export its own credit records before comparing. Generating those rows from the same receipt decoder would only test the decoder against itself.

A previous block and the end of the current block can include unrelated transactions. Use transaction-scoped snapshots from a test harness or replay. The checker cannot detect an omitted request that offsets a separate, omitted balance change.

## Fields used by the reader

| Field | Value |
| --- | --- |
| `version` | JSON number `1`. |
| `profile` | `deposit` for the base event, `compact` for a marked deposit or `plether` for the event set described in [evidence](evidence.md). |
| `chainId` | Positive decimal string. |
| `vault`, `controller`, `receiver` | Each is a 20-byte hex address with the `0x` prefix. Supply the controller even when an operator calls the vault. |
| `positions` | Nonempty array of unique `{ requestId, before, after }` rows. Both balances are claimable assets for that controller. Unchanged balances are allowed. |
| `sharesReceived` | Receiver's net increase in share base units. Zero is valid for an acknowledgement. |
| `receipt` | JSON-RPC receipt object with `status` equal to `0x1`, 32-byte `transactionHash` and `blockHash`, and an array of `logs`. |
| `receipt.logs[]` | Each log contains `address`, `logIndex`, `topics` and `data`. If transaction and block hashes are present, they must match the receipt. |

Token amounts and request IDs are decimal strings in the uint256 range. Do not scale by token decimals. Keep the original block-wide hexadecimal `logIndex` values, including gaps. The CLI reads UTF-8 JSON files of at most 4 MiB each. The limits are 4,096 positions, logs and credits per array. The CLI rejects duplicate keys, including different escape spellings of the same key, and more than 128 nested JSON objects. If you call `reconcile` with a parsed object, check for duplicate keys before parsing. A JavaScript object no longer retains that information.

The optional `blockNumber` and `transactionIndex` fields on receipts and logs use canonical hexadecimal quantities. All supplied values for a transaction must agree. If a case also repeats a receipt hash at the top level, the two copies must agree.

The reader checks log identities across the receipt. It rejects duplicate positions, duplicate indices, removed logs and mixed block or transaction hashes. It counts unknown topics and other emitters in `counts.ignored`. A known direct route into redemption is outside the supported window. Unrecognized events may still change balances. Verify the scope before interpreting a positive result.

## Comparing indexer output

The optional [credits file](../examples/credits.json) carries `chainId`, `blockHash`, `transactionHash`, `vault`, `controller` and `receiver` at the top level. Each row of `claims` supplies a `logIndex`, `requestId`, `assets` and `shares`. Use the async claim index for Plether or the marker index for compact. The deposit-only profile cannot check credit rows.

The checker compares receipt identities before comparing rows. It matches individual credits by log index and groups assets by request ID independently. Separate partial claims against one request stay separate. If a block is orphaned, discard its rows and supply fresh canonical evidence. This offline checker cannot decide which branch is canonical.

## Checking the order against intermediate balances

For a batch of at least two Plether or compact claims, add `--checkpoints FILE` to compare the sequence with independent reads. This works with or without a credit export.

```sh
node bin/epochweft.mjs --require-ids --checkpoints examples/plether-checkpoints.json examples/plether.json
```

The [two-call file](../examples/plether-checkpoints.json) has one observation between calls. The [three-call file](../examples/revisit-checkpoints.json) has two. Use the same six scope fields as in a credits file and a `checkpoints` array.

1. Read every request's claimable balance after each claim except the last. The case already contains the final balances. Ordinary transaction receipts do not include these reads. Omit this option if you cannot collect them independently.
2. Set `afterClaims` to the number of completed claims, starting at 1 with no gaps. This is a JSON integer, independent of the log index.
3. For each checkpoint, put one `{ requestId, claimable }` pair per entry in `positions` into `balances`. Both fields are decimal strings. Include unchanged requests. The rows may be in any order. All checkpoints together may contain at most 16,384 balances.

The checker subtracts each detailed claim from its request's running balance. It compares the result with the observed balance at every boundary. End balances alone cannot distinguish two claim orders that debit the same amounts from each request.

### Optional receiver balances

The [rounded batch](../interop/rounding/README.md) adds an independent check on shares credited at each boundary. Use absolute decimal token balances in the [checkpoint file](../examples/rounded-checkpoints.json).

- Set `receiverSharesBefore` and `receiverSharesAfter` on the checkpoint file. Their difference must equal the case's `sharesReceived`.
- Set `receiverShares` on **each** intermediate point. Obtain it from a separate read of the receiving account at that boundary. Exclude unrelated transfers, rebases and other movements.
- Supply all of these fields together or omit all of them. A partial series is invalid input. Old asset-only checkpoint files continue to work.

The reader adds the reported share amounts through each boundary to the starting balance and compares it to the observed balance. A conflicting intermediate read reports `CHECKPOINT_RECEIVER_SHARES`. A conflicting final balance reports `RECEIVER_SHARES_AFTER`. The report counts the intermediate comparisons in `receiverCheckpointsCompared`. Zero means this check had no independent evidence.

## Reading a report

- `requestDebits` are positive differences between the supplied balances. They describe the full transaction.
- `claims` contains individual ID-bearing events in numeric log-index order only when the detailed checks pass.
- `totals` compares assets debited with reported assets, and receiver share growth with reported shares.
- `creditsCompared` records whether an external export was supplied. Without one, even an attributed result says nothing about a particular indexer.
- `checkpointsCompared` gives the number of boundaries examined. Zero means there was no intermediate state evidence.
- `DEPOSIT_COUNT` and `LEGACY_COUNT` report missing or extra event occurrences. For matching counts, `DEPOSIT_ORDER` and `LEGACY_ORDER` compare the fields in each stream in numeric log-index order. The logs need not be adjacent.
- `EMISSION_ORDER` identifies two log indices in the wrong order. The [pinned vault](evidence.md#plether) emits `Deposit`, then `DepositSharesClaimed`, then `AsyncDepositSharesClaimed` for each completed claim. A different implementation or revision may need a different profile.
- `CHECKPOINT_SCOPE` identifies a conflicting chain, block, transaction or address. `CHECKPOINT_BALANCE` gives the claim number, request ID, async or marker log index, predicted balance (`expected`) and independently observed balance (`actual`). Incomplete checkpoint sets are input errors.
- A `mismatch` suppresses individual `claims`. Inspect `errors` before using the result. See the [exit codes](../README.md#use-it-in-a-test-suite) when integrating the CLI.

The base profile reports `unresolved` when multiple deposits and multiple request deltas coexist. It deliberately does not infer an assignment from values, order or the queue head. Other matching base cases get `aggregate-only`. This conservative rule makes no claim about what a full execution trace or implementation-specific knowledge could establish.

## Check the request ID policy

Use `--erc7540` or `{ erc7540: true }` only when the IDs represent actual requests of the same vault. Exclude arbitrary getter probes and internal epoch counters with unrelated semantics. The [ERC-7540 rule](https://eips.ethereum.org/EIPS/eip-7540#request-ids) applies across the vault. This tool sees one controller in one deposit window. It can surface conflicting evidence in that sample but cannot establish vault-wide compliance.

| Observed IDs | requestIdMode | Effect |
| --- | --- | --- |
| Only zero | `controller-aggregate` | Supply one combined position for ID zero. Matching amounts yield `aggregate-only`, empty claims and exit 2 with `--require-ids`. |
| Zero and nonzero | `mixed` | `ERC7540_MIXED_REQUEST_IDS`, exit 1. Check the origin of both IDs before drawing conclusions. |
| All nonzero | `nonzero` | Apply the selected profile's ordinary rules. |

The set contains declared positions, including unchanged requests, and IDs decoded by the chosen profile. The deposit-only projection hides extension events. Credit labels never establish a vault's policy. Malformed inputs and amount mismatches still fail. Without the flag the generic reader leaves mixed-ID attribution unresolved when multiple requests and deposits are tied.

## Compact profile

Choose `compact` only for an isolated batch of marked deposits from the [experimental layout](evidence.md#compact-deposit-marker). Pair each deposit with the same emitter's marker at exactly the next block-wide log index. Missing, orphaned, zero or malformed markers invalidate this input. This mode excludes mixed marked and unmarked batches and redemption windows. Use the marker index for credits. The amounts come from the deposit alone.

```sh
node bin/epochweft.mjs --credits examples/compact-credits.json examples/compact.json
node bin/epochweft.mjs --credits examples/compact-swapped.json examples/compact.json
node bin/epochweft.mjs --deposit-only examples/compact.json
```

The first run attributes two claims. The second flags both swapped IDs. The last cannot distinguish the requests. Compact pairing is specific to the marker format. For the pinned Plether revision the async event already carries the complete tuple. No immediately adjacent log is needed to decode that event.

## Use request events to check the ID convention

A balance read may succeed for an ID the vault never issued. For a stronger check, supply `--requests FILE` or pass `{ requests }` to `reconcile`. This enables the request-ID check. The convention then comes from observed request events. The positions and claim events still determine which IDs need support. An export cannot supply its own evidence.

The [example input](../examples/centrifuge-requests.json) has `version: 1`, the same decimal `chainId` and `vault` as the claim case, and an array of `receipts`. Provide successful request transactions from the same canonical history before the claims. Each requires `blockHash`, `transactionHash`, `status` and `logs`. Use distinct transaction hashes and keep the original block-wide log indices. Supply at most 4,096 receipts and 16,384 logs overall. The checker cannot determine finality or reconstruct missing history.

### Which creation receipts precede the claim?

Within one block, transactions must occupy separate, non-interleaving log ranges. When transaction indices are available, they must agree with log order and leave room for every unnumbered transaction. For example, a claim at transaction index zero cannot follow a creation receipt in the same block. Across blocks, supply a `blockNumber` for both sides. Transaction indices, array order and timestamps cannot establish order across different blocks.

| Evidence supplied | Result |
| --- | --- |
| Earlier height, or earlier transaction in the same block | That request can support a matching controller and ID. |
| Different blocks with missing heights | The ID is listed in `requestEvidence.orderUnknown` unless another matching deposit has known earlier placement. Unsupported IDs with unknown order yield `unresolved`. |
| Later request, overlapping transaction ranges or competing blocks at one height | Invalid history. The CLI exits 64. |

`earlierReceipts` and `unorderedReceipts` count placement checks, including requests for other controllers. This is a consistency check of the provided coordinates. It cannot prove ancestry between different blocks.

### Which IDs count?

- Every recognized deposit or redemption request from the selected vault contributes to its observed ID mode, across controllers. The report shows the first zero and nonzero witnesses when present, including the originating transaction and log index.
- Only a deposit request for the case's controller supports an ID in this deposit window. An ID observed for another controller or on the redemption side is insufficient.
- Missing support yields `unresolved` with `requestEvidence.unobserved` and no attributed claims. This can indicate an incomplete history. A concrete contradiction such as mismatched totals still takes precedence.
- The existence of an earlier ID does not establish fulfillment, price, remaining balance or a link to an individual original order. Supply state observations separately.

See [the Centrifuge example](../interop/centrifuge/README.md) for the difference between a getter argument and an observed ID. A claim-only receipt must exclude same-vault `DepositRequest`, `RedeemRequest` and `Withdraw` logs. Keep earlier request receipts separate.
