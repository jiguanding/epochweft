# Is the event key enough to identify a block?

Run `node interop/naryo/probe.mjs` from the repository root with Node 22.13+, curl and a JDK (tested with 25). The script downloads seven Java files from [Naryo at 4508787](https://github.com/LF-Decentralized-Trust-labs/Naryo/blob/45087874b5740753510ae0c650702e14db95b32b/core/src/main/java/io/naryo/domain/event/contract/ContractEvent.java) and Lombok 1.18.42 from Maven Central. It verifies pinned SHA-256 digests before compiling in a temporary directory. No server or database starts.

The [probe](InclusionProbe.java) builds six real `ContractEvent` objects from the two receipts in the [recording](../ponder/inclusion-capture.json). It holds the node ID and status constant and leaves the parameter set empty. It exercises only the event model. Each output line shows the Java object's key and the two block hashes.

| Log index | Key suffix | First block | Replacement |
| --- | --- | --- | --- |
| 3 | `:3` | `0xc0194f82…` | `0x8829e25c…` |
| 7 | `:7` | `0xc0194f82…` | `0x8829e25c…` |
| 11 | `:11` | `0xc0194f82…` | `0x8829e25c…` |

All three keys remain stable. Each object also supplies its own block hash. This says nothing about persistence, invalidations, subscriptions or rollback in a running Naryo node.

## Question for an adapter author

Which supported output exposes the current block hash after a transaction returns at the same log indices? An event stream may retain history. For that case, document how invalidations lead to the active view and preserve the unfiltered stream separately. Compare the three active records before and after the switch. A finalized-only stream may never emit the first branch. Record that policy as a limitation of this experiment.

Use the [loopback replay](../ponder/README.md#same-transaction-different-block) if the RPC methods fit. Otherwise use the live Anvil procedure with a separate subscriber. A minimal independent result includes the software revision, event delivery mode, three keys and associated hashes on both branches, and the stale-export control. [Report a run](https://github.com/jiguanding/epochweft/issues/new?template=replay.md).
