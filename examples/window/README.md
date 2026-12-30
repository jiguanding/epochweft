# A vault round trip with one unit left over

These are selected Ethereum mainnet observations from blocks [26,742,837](https://etherscan.io/block/26742837) through [26,742,839](https://etherscan.io/block/26742839). The sUSDS vault emitted two events in [one transaction](https://etherscan.io/tx/0xd92ea2d7838e854ac9a2c60556dbadfb0cf04c5e41429b2412d470f88ffa77fc#eventlog). The surrounding blocks have no matching vault events. The deposit at log 622 took one more asset unit than the withdrawal at 628 returned. The share amounts were identical. Net share movement alone hides both occurrences.

From the repository root on Node.js 22.13 or newer, run

```sh
node bin/epochweft-window.mjs --summary examples/window/reference.json examples/window/ponder.json
```

Expect `match`, two events and three matching checkpoints. Remove both rows in a copy of `ponder.json` and leave the checkpoints. Expect two `MISSING_ROW` findings. Remove the middle checkpoint as well and the result changes to `insufficient`. Empty heights still need progress evidence.

## Provenance and limits

- The reference records the headers and selected ERC-4626 logs from the three blocks. In preparing this example we recomputed the block headers, transaction and receipt roots locally against recorded RPC data. The small public fixture omits raw transactions and unrelated logs. The CLI checks relative agreement and continuity only.
- The export came from a local [Ponder 0.18.10](https://www.npmjs.com/package/ponder/v/0.18.10) replay of the recorded blocks. The progress rows in this example describe the replay, including its empty heights. We ran both paths and they share chain inputs.
- For a separate source, fetch the three blocks by height, check their hashes and parent links against an independently trusted branch, and read all vault Deposit and Withdraw events by block hash. Retain block-wide log positions and raw amounts. Use your own indexer's stored progress to reconstruct the other side. See [the field contract](../../docs/windows.md).

The [optional archive reader](../../tools/read-window.mjs) can recreate this file from [plan.json](plan.json). Follow the [capture steps](../../docs/windows.md#rebuild-a-short-reference-from-another-node). The original source preparation used extra root checks. This smaller reader checks the received block, receipts and hash-filtered logs for agreement.
