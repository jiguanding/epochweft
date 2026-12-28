---
name: Indexer replay
about: Report a fresh run or a limitation of the recorded RPC
title: "Re-inclusion replay with "
---

- EpochWeft commit and indexer version or commit
- Your relationship to the indexer and to EpochWeft, if any
- Mode (fresh Ponder run, another indexer, or offline comparison only)
- Commands and changes needed, including any unsupported RPC calls
- Original and replacement row counts, remaining old block hashes and observed log indices
- How the block hash was obtained and how invalidations or historical rows were handled
- Result when the original export is reused as the replacement
- Public run log or minimal synthetic exports, if available

For the recorded cases, run `node tools/check-replays.mjs --case inclusion BEFORE.json AFTER.json` or select `order`. Include the recording digest, both verdicts and any missing fields. The [offline kit](https://github.com/jiguanding/epochweft/blob/main/docs/replay-kit.md) explains the controls.

Use the [same-transaction case](https://github.com/jiguanding/epochweft/tree/main/interop/ponder#same-transaction-different-block). Please omit credentials, private transactions and customer data. A partial result or a missing field is useful too.
