# Check a vault interval in CI

The [composite action](../action.yml) runs the Node.js comparator on two local files. It needs Bash and Node.js 22.13 or newer. It never accepts a database connection, reads an RPC URL or uploads a file. Keep data preparation separate. A passing job compares records with the supplied reference for a closed range. It does not authenticate the reference.

## A small downstream job

Place your reference and export under `fixtures/` in a test repository, or produce them earlier in the job. Use only publishable fixture data in public repositories. The example pins the [tested action revision](https://github.com/jiguanding/epochweft/commit/a6a58bb02098ff097242344d5c6405e6db038965).

```yaml
name: Verify vault export
on: [pull_request]
permissions:
  contents: read
jobs:
  window:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce
        with:
          node-version: '24'
          package-manager-cache: false
      - uses: jiguanding/epochweft@a6a58bb02098ff097242344d5c6405e6db038965
        id: vault
        with:
          reference: fixtures/reference.json
          snapshot: fixtures/export.json
          format: json
```

Use `format: ndjson` with [the SQL projection](../interop/sql/README.md). Supply `reference-sha256` to bind the exact bytes of the reference to a digest obtained through a separate, trusted process. To try the example, copy [reference.json](../examples/window/reference.json) and [ponder.json](../examples/window/ponder.json) into your test repository and rename the latter to `export.json`. The sample reference digest is `fa495ad4ae337187132586177d7388d1d2fb9c137683035ff1e7d1273c8bb263`.

## Failure policy

The action outputs `verdict` and prints counts and reason codes only. Even aggregate counts can be sensitive. The action passes only an event-level match. Missing progress, a stored row without an inclusion hash or an export reduced to owner totals cannot turn green. Keep the failure visible to the build. On a trusted runner, rerun the CLI without `--summary` for detailed differences. Keep raw responses outside public logs.

A shell job in any CI system can use the same exit codes. From an EpochWeft checkout, run

```sh
node bin/epochweft-window.mjs --summary --sql "$reference" "$snapshot"
```

Remove `--sql` for the JSON export. Exit 1 indicates a difference, 2 an evidence gap and 64 invalid input. A provider outage while preparing one input should stop the job before comparison. Do not replace unavailable input with an empty file or reuse a previous successful export.
