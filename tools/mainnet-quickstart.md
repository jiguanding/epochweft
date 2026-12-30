# EpochWeft mainnet kit

These three bounded examples compare activity, holdings and event coverage. The files include selected public Ethereum identifiers. No wallet, package install, environment variables or network connection are needed to replay them on Node.js 22.13+.

```sh
node interop/centrifuge/mainnet/check.mjs --pair --details
node interop/centrifuge/mainnet/check.mjs --details
node bin/epochweft-window.mjs --summary examples/window/reference.json examples/window/ponder.json
node --test test/*.test.mjs
```

- [Two pools](https://etherscan.io/tx/0x852756f7e5f2d3ed96e411bf4efccce0f60c3606e9921caa8969d0662e848eb0#eventlog) give four activity rows, two claims and two incoming transfer annotations. Each share token was credited once.
- [Onward transfer](https://etherscan.io/tx/0xf3e8947f52726739412e59dbec39835b8969b860b56cdabbad97aef4aff70d25#eventlog) gives one additional claim. The share credit at log 20 was sent on at 27. Closing holdings did not change.
- [Vault round trip](https://etherscan.io/tx/0xd92ea2d7838e854ac9a2c60556dbadfb0cf04c5e41429b2412d470f88ffa77fc#eventlog) gives two opposite share movements and a one-unit difference in raw assets. The interval contains two empty heights. Deleting both rows from a copy of the export should cause two missing-row errors with unchanged checkpoints.

## Use a different source

For the first case, run `interop/centrifuge/mainnet/pair.graphql` against an appropriate v4 index. Save the complete response, then pass it to `node interop/centrifuge/mainnet/check.mjs --pair /path/to/result.json`. For both cases use `activity.graphql` and omit `--pair`. Use a separate index if available.

To check the chain, set `EPOCHWEFT_RPC_URL` privately to a trusted Ethereum archive node. These two optional commands send public identifiers to your provider. Calls may count against your quota.

```sh
set -eu
work=$(mktemp -d)
node interop/centrifuge/mainnet/chain.mjs --rpc
node tools/read-window.mjs --rpc examples/window/plan.json > "$work/reference.json"
node bin/epochweft-window.mjs --summary "$work/reference.json" examples/window/ponder.json
```

The first command checks the selected receipts, transfers and historical balances. The second rebuilds the three-block reference by comparing the receipt list with hash-filtered logs. The third compares the resulting records with a local Ponder export. Neither reader establishes consensus or independently proves state. The included checksums detect changes to the bundled files and are not a signature.

[Method and context](https://github.com/jiguanding/epochweft/tree/81dc835c4cd779d3297e9546ad7a9f245c497d2e/interop/centrifuge/mainnet) · [Report a result](https://github.com/jiguanding/epochweft/issues/new?template=window.md)

Please state which input you independently produced, the relevant version and the control you tried. Keep private records and endpoint credentials out of the report.
