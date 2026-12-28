# Preparing a replay

Start with [the small aggregate example](../examples/altitude.json). Choose a single successful deposit-claim transaction from a controlled test. Supply every affected request for the chosen controller. Two calls in a transaction are fine. Other actions that change those balances or move the receiver's shares make the comparison unreliable.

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
| `profile` | `deposit` for the base event or `plether` for the event set described in [evidence](evidence.md). |
| `chainId` | Positive decimal string. |
| `vault`, `controller`, `receiver` | Each is a 20-byte hex address with the `0x` prefix. Supply the controller even when an operator calls the vault. |
| `positions` | Nonempty array of unique `{ requestId, before, after }` rows. Both balances are claimable assets for that controller. Unchanged balances are allowed. |
| `sharesReceived` | Receiver's net increase in share base units. Zero is valid for an acknowledgement. |
| `receipt` | JSON-RPC receipt object with `status` equal to `0x1`, 32-byte `transactionHash` and `blockHash`, and an array of `logs`. |
| `receipt.logs[]` | Each log contains `address`, `logIndex`, `topics` and `data`. If transaction and block hashes are present, they must match the receipt. |

Token amounts and request IDs are decimal strings in the uint256 range. Do not scale by token decimals. Keep the original block-wide hexadecimal `logIndex` values, including gaps. The CLI reads UTF-8 JSON files of at most 4 MiB each. The limits are 4,096 positions, logs and credits per array. Use unique JSON object keys. The parser follows JavaScript's last-value behavior for repeated keys.

The reader checks log identities across the receipt. It rejects duplicate positions, duplicate indices, removed logs and mixed block or transaction hashes. It counts unknown topics and other emitters in `counts.ignored`. A known direct route into redemption is outside the supported window. Unrecognized events may still change balances. Verify the scope before interpreting a positive result.

## Comparing indexer output

The optional [credits file](../examples/credits.json) carries `chainId`, `blockHash`, `transactionHash`, `vault`, `controller` and `receiver` at the top level. Each row of `claims` supplies a `logIndex`, `requestId`, `assets` and `shares`. Use the index of the **async claim log**, never that of a nearby transfer or generic deposit. Only the Plether profile accepts credit rows.

The checker compares receipt identities before comparing rows. It matches individual credits by log index and groups assets by request ID independently. Separate partial claims against one request stay separate. If a block is orphaned, discard its rows and supply fresh canonical evidence. This offline checker cannot decide which branch is canonical.

## Reading a report

- `requestDebits` are positive differences between the supplied balances. They describe the full transaction.
- `claims` contains individual ID-bearing events in numeric log-index order only when the detailed checks pass.
- `totals` compares assets debited with reported assets, and receiver share growth with reported shares.
- `creditsCompared` records whether an external export was supplied. Without one, even an attributed result says nothing about a particular indexer.
- `errors` includes the expected and observed values where available. `DEPOSIT_COUNT` and `LEGACY_COUNT` compare event multiplicities. Their keys contain the controller, receiver or request ID respectively, assets and shares.

The base profile reports `unresolved` when multiple deposits and multiple request deltas coexist. It deliberately does not infer an assignment from values, order or the queue head. Other matching base cases get `aggregate-only`. This conservative rule makes no claim about what a full execution trace or implementation-specific knowledge could establish.
