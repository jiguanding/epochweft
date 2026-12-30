# Is the event key enough to identify a block?

Run `node interop/naryo/probe.mjs` from the repository root with Node 22.13+, curl and a JDK 21 or newer. The script downloads seven Java files from [Naryo at 4508787](https://github.com/LF-Decentralized-Trust-labs/Naryo/blob/45087874b5740753510ae0c650702e14db95b32b/core/src/main/java/io/naryo/domain/event/contract/ContractEvent.java) and Lombok 1.18.42 from Maven Central. It verifies pinned SHA-256 digests before compiling in a temporary directory. No server or database starts.

The [probe](InclusionProbe.java) builds six real `ContractEvent` objects from the two receipts in the [recording](../ponder/inclusion-capture.json). It holds the node ID and status constant and leaves the parameter set empty. It exercises only the event model. Each output line shows the Java object's key and the two block hashes.

| Log index | Key suffix | First block | Replacement |
| --- | --- | --- | --- |
| 3 | `:3` | `0xc0194f82…` | `0x8829e25c…` |
| 7 | `:7` | `0xc0194f82…` | `0x8829e25c…` |
| 11 | `:11` | `0xc0194f82…` | `0x8829e25c…` |

All three keys remain stable. Each object also supplies its own block hash. This says nothing about persistence, invalidations, subscriptions or rollback in a running Naryo node.

## What happens when invalidation arrives late?

The [second probe](TriggerProbe.java) runs Naryo's unmodified [confirmation trigger](https://github.com/LF-Decentralized-Trust-labs/Naryo/blob/45087874b5740753510ae0c650702e14db95b32b/core/src/main/java/io/naryo/application/node/trigger/disposable/block/ContractEventConfirmationDisposableTrigger.java). It uses one block each for confirmation depth, missing-transaction retries and the invalidation threshold. These are test parameters. They do not specify the defaults of a deployed system.

The harness installs one trigger per source log and records dispatches synchronously. The first case supplies the replacement receipt identity on every lookup. The second starts only the three old triggers and always returns a missing receipt. Both receive synthetic block ticks 3, 4 and 5. These ticks only advance a counter. The recording ends at block 3. The test creates no further Anvil history.

| Height | Replacement receipt | Missing receipt |
| ---: | --- | --- |
| 3 | Three replacement events confirmed. The old triggers start waiting. | The old triggers start waiting. |
| 4 | No dispatch | No dispatch |
| 5 | Three old events invalidated | Three old events invalidated |

The [nine dispatches](dispatches.tsv) have columns for scenario, tick height, status, transaction hash, decimal log index, block hash and Java event key. Each line captures the event as it was dispatched. The harness removes each trigger after its disposal callback.

### Verify offline

```sh
node interop/naryo/replay.mjs
work=$(mktemp -d)
node interop/ponder/plan.mjs > "$work/plan.json"
node interop/naryo/replay.mjs --events > "$work/events.json"
node bin/epochweft-table.mjs --deliveries "$work/plan.json" "$work/events.json"
```

The [adapter](stream.mjs) starts with three unconfirmed records supplied by the harness. It checks each dispatch and joins it to the [Ponder observations](../ponder/observations) by **block hash, transaction hash and log index**. The quantities, account fields and request IDs come from those observations. The Java trace supplies only the status changes, keys and block identity. The adapter verifies these sources separately before combining them.

Expect three active claims for the replacement and zero for the missing receipt. The report also includes a deliberate negative control. A test consumer that deletes by event key alone loses all three replacements. The separate snapshot check catches those omissions. That consumer is part of EpochWeft.

### Check a subscriber with SQLite

Why test disappearance as well as replacement? A consumer that ignores every invalidation can still show the right table after a replacement. Each confirmation has already overwritten an old row. When the transaction disappears there is no confirmation to overwrite it.

Run [the SQLite replay](replay_sql.py) from the repository root with Python 3.9+ and the standard sqlite3 module. It reads the pinned trace and two recorded Ponder snapshots offline.

```sh
python3 interop/naryo/replay_sql.py
```

The table starts with three original rows. Each key is a transaction hash and log index within a single chain and vault. A confirmation replaces the stored block hash. The comparison checks every final key and block hash. The target for replacement is the recorded three-row projection. For disappearance the target is empty by construction.

| Local consumer policy | Replacement matches | Disappearance matches |
| --- | ---: | ---: |
| Delete only if the stored block hash matches the invalidated inclusion | 36/36 | 6/6 |
| Delete by transaction hash and log index alone | 0/36 | 6/6 |
| Ignore invalidations | 36/36 | 0/6 |

The last two policies are deliberate controls. Each tick has six possible orders for three messages. Replacement has two ticks with messages, giving 6 × 6 schedules. Disappearance has one. We permute within ticks and preserve tick order. All 42 schedules use recorded inputs. These are synthetic delivery orders for a local consumer, with no claim about live Naryo scheduling, subscriber storage or independent reproduction.

To compare a different subscriber, report the versions, finality policy and the stored block hashes at indices 3, 7 and 11 after each case. Capture the full active table before filtering by block hash. If the first branch never reached the subscriber, report that difference.

### Regenerate the Java trace

```sh
work=$(mktemp -d)
node interop/naryo/probe.mjs --trigger > "$work/dispatches.tsv"
diff -u interop/naryo/dispatches.tsv "$work/dispatches.tsv"
```

Use a JDK 21 or newer, curl and Node.js 22.13+. [The pin file](pins.json) lists the 19 upstream source files, annotation processor and four runtime jars. Downloads are checked before compilation. The GitHub workflow rebuilds the trace on JDK 21. Lombok may print a deprecation warning on newer JDKs.

This isolated experiment exercises the real confirmation logic with controlled receipt lookups and a recording dispatcher. It leaves out the live node, event decoding, dispatcher scheduling, message broker, subscriber and storage. No conclusion about behavior in a deployed Naryo installation follows from these results.

## Question for an adapter author

Which supported output exposes the current block hash after a transaction returns at the same log indices? An event stream may retain history. For that case, document how invalidations lead to the active view and preserve the unfiltered stream separately. Compare the three active records before and after the switch. A finalized-only stream may never emit the first branch. Record that policy as a limitation of this experiment.

Use the [loopback replay](../ponder/README.md#same-transaction-different-block) if the RPC methods fit. Otherwise use the live Anvil procedure with a separate subscriber. A minimal independent result includes the software revision, event delivery mode, three keys and associated hashes on both branches, and the stale-export control. [Report a run](https://github.com/jiguanding/epochweft/issues/new?template=replay.md).
