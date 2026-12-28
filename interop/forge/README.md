# Recheck the recorded contract reads

[The original captures](https://github.com/jiguanding/epochweft/releases/tag/v0.2.0) contain these same three Forge outputs and short getter traces. The archive SHA-256 was `60af2a664609e9f44bfcf2f31dfd2446a58c3b812dfa607b5e28ee0a9986f1d6`. The files here are unchanged. They come from controlled local tests. See [reproduction instructions and implementation revisions](../../docs/evidence.md).

```sh
node --test test/recordings.test.mjs
node tools/check-forge.mjs examples/altitude.json interop/forge/runs/altitude.json 28
node tools/check-forge.mjs examples/plether.json interop/forge/runs/plether.json 42
node tools/check-forge.mjs examples/revisit.json interop/forge/runs/revisit.json 42
```

| Run | Setup logs skipped | Claim logs | Controller request reads | Receiver share reads |
| --- | ---: | ---: | ---: | ---: |
| [Altitude](runs/altitude.json) | 28 | 2 | 4 | 1 |
| [Plether](runs/plether.json) | 42 | 8 | 6 | 2 |
| [Plether revisit](runs/revisit.json) | 42 | 12 | 8 | 2 |

The log check compares emitter, topics, data and order. The [read check](check-reads.mjs) compares the selected getter outputs by controller, request ID and observation sequence. The calls within each observation can be in different orders. Only the selected controller's request balances count. The additional Altitude read for another controller stays in the trace.

The Altitude test starts with an empty receiver and records one closing share balance. Its opening zero is a fixture assumption. The Plether traces contain both opening and closing readings. The trace excerpts cannot authenticate on-chain state. All transaction and block identifiers in those example cases are synthetic.
