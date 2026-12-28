# Cross-check claim rows with Web3j

Run this optional check from the repository root with Node.js 22.13+, a JDK 21 or newer and Gradle 9. The first build downloads the Java dependencies from Maven Central. Gradle verifies their [recorded checksums](gradle/verification-metadata.xml). The ordinary Node tests have no Java dependency.

```sh
gradle --no-daemon -p interop/web3j clean check
```

Use `--offline` for subsequent runs with the same cached dependencies. Neither step contacts a blockchain node.

[ExportClaims.java](src/main/java/ExportClaims.java) declares the event using [Web3j](https://www.lfdecentralizedtrust.org/projects/web3j) ABI 6.2.0. It computes the event topic from that declaration, selects logs from the fixture vault, decodes the indexed controller, receiver and request ID, and reads both amounts from the data. It copies the log index for every occurrence. The Java program does not read reference credits, checkpoints or the JavaScript decoder.

[verify.mjs](verify.mjs) compares the two original examples with the reference files, then checks them against the receipt and intermediate request balances. It exchanges the first two request IDs in memory and requires errors at exactly those two indices. The files on disk keep their original values.

| Generated file under `interop/web3j/build/exports/` | Expected request IDs | Swapped rows rejected |
| --- | --- | --- |
| `plether.json` | 474872, 474871 | `0x3` and `0x7` |
| `revisit.json` | 474872, 474871, 474872 | `0x3` and `0x7` |

To inspect the three-claim report, run the following after the build.

```sh
node bin/epochweft.mjs --require-ids \
  --credits interop/web3j/build/exports/revisit.json \
  --checkpoints examples/revisit-checkpoints.json examples/revisit.json
```

The build also writes `before.json` and `after.json` from the two [recorded Anvil receipts](../ponder/capture.json). It writes `inclusion-before.json` and `inclusion-after.json` from the [same-transaction capture](../ponder/inclusion-capture.json). To compare all twelve rows with a running indexer, follow the [Ponder replay](../ponder/README.md#compare-with-web3j). The Java task can run by itself with no Ponder installation.

This compares two decoders on the same local receipts. The Java exporter is confined to local examples. It does not establish how a deployed indexer handles block reorganizations, retries or incomplete receipts. This project runs the check independently.
