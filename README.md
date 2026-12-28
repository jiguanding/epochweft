# EpochWeft

Check an asynchronous vault indexer against the receipt that produced its rows and the request balances that actually changed. The checker runs offline. It reads JSON and writes a JSON report.

Consider two partial claims in one transaction. Each consumes 30 units from a different request. An indexer puts the older request first. Both request balances, the number of claims and the shares delivered still reconcile. How would a test catch the swap?

| Receipt log index | Assets, base units | Request in the vault event | Request in the faulty export |
| --- | ---: | ---: | ---: |
| `0x3` | 30,000,000 | 474872 | 474871 |
| `0x7` | 30,000,000 | 474871 | 474872 |

Try it with Node.js 22.13 or later. No package install, RPC endpoint, wallet or credentials are needed.

```sh
node bin/epochweft.mjs --credits examples/credits.json examples/plether.json
node bin/epochweft.mjs --credits examples/swapped-credits.json examples/plether.json
```

The first run reports `attributed`. The second returns exit code 1 and identifies both incorrect rows. One of the two errors is shown here.

```json
{
  "code": "CREDIT_FIELD",
  "logIndex": "0x3",
  "field": "requestId",
  "expected": "474872",
  "actual": "474871"
}
```

## Where the evidence stops

Run each case from the repository root. The standard projection deliberately hides the vault-specific events.

| Command after `node bin/epochweft.mjs` | Verdict | What the input establishes |
| --- | --- | --- |
| `examples/altitude.json` | `aggregate-only` | One deposit for 15 assets and 14 shares. Two requests fell by 10 and 5 assets. No per-request log identifies the split. |
| `examples/plether.json` | `attributed` | Two explicit claim events agree with the base logs, legacy events and balance changes. Each claim is counted once. |
| `--deposit-only examples/plether.json` | `unresolved` | Removing the ID-bearing evidence leaves two equal payments and two affected requests. |
| `examples/tied.json` | `unresolved` | Two different call orders in a local EVM produced the same standard events and final balances. |
| `--credits examples/swapped-credits.json examples/plether.json` | `mismatch` | Request IDs in the supplied export disagree with the two event occurrences. |

The first two cases preserve event payloads from local tests of independent implementations. Block hashes, transaction hashes and log indices are local fixture metadata. No result here establishes production use, an implementation defect or compliance with a standard.

## Use it in a test suite

```sh
node --test test/*.test.mjs
node bin/epochweft.mjs --require-ids --credits examples/credits.json examples/plether.json
```

| Exit | Meaning |
| ---: | --- |
| 0 | All available checks passed. Without `--require-ids`, this can include limited evidence. |
| 1 | The observations contradict one another or the export differs. |
| 2 | Totals agree, but `--require-ids` requested attribution that the input cannot establish. |
| 64 | Invalid, unreadable or unsupported input. |

For a JavaScript test, import `reconcile` from [src/reconcile.mjs](src/reconcile.mjs). The function accepts the parsed case and an optional `{ credits, depositOnly }` object. Its result uses strings for all token amounts and request IDs. A malformed case throws `InputError`.

- [Prepare a case and read the report](docs/usage.md)
- [Reproduce the observations with Forge](docs/evidence.md)
- [Contribute a new case](CONTRIBUTING.md) · [Governance](GOVERNANCE.md) · [Roadmap](ROADMAP.md) · [Security](SECURITY.md)

## Scope

One successful, claim-only transaction, one vault, one controller and one receiving address per case. Event semantics depend on the selected implementation. The caller supplies the pre- and post-state. EpochWeft does not validate chain finality, independently fetch balances, assess a price or audit a contract.

Licensed under [Apache-2.0](LICENSE).
