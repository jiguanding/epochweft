# Check a stored vault export against a separate reference

Use the same event-level [window comparison](../../docs/windows.md) for PostgreSQL, DuckDB and ClickHouse. The queries read the active population in one requested interval. They use `UNION ALL`, retain missing block hashes and never join against the expected transaction list. They require one line of JSON per record, without a CSV header or a surrounding array.

## Try the controls first

No database account is needed. Run from the repository root with Node 22.13+, Python 3.13 and, for the PostgreSQL control, Docker. The optional Python packages are confined to this example.

```sh
scratch=$(mktemp -d)
python3 -m venv "$scratch/venv"
py="$scratch/venv/bin/python"
"$py" -m pip install duckdb==1.5.3 chdb-core==26.12.0 jsonschema==4.25.1
"$py" interop/sql/validate_schema.py
"$py" interop/sql/exercise.py postgres
"$py" interop/sql/exercise.py duckdb
"$py" interop/sql/exercise.py clickhouse
```

Each command exercises the queries and the actual CLI on the [same 20 cases](exercise.py). A fresh PostgreSQL 17 container has no network or host data mount. DuckDB runs in memory. SQLite prepares the ClickHouse inputs. The ClickHouse engine in chDB runs the SELECT over its own Memory tables. The fixture seed comes exclusively from [the Ponder export](../../examples/window/ponder.json). Only the comparator reads the reference. These checks do not test distributed ingestion, production replica consistency or a cloud service.

## Map three local views

Ask your data owner to expose the following names, or adapt the relation names in a copy of the SQL. Map raw values before any netting or deduplication. Use one trusted database snapshot or a common immutable load version for all three views. The templates use the database's default schema. Check it before running.

| Relation | Columns |
| --- | --- |
| `ew_scope` | Exactly one row with `chain_id`, `vault`, `start_block`, `end_block`. The range includes both ends. |
| `ew_checkpoints` | `chain_id`, `vault`, `block_number`, `block_hash` for each completed block. An empty block still needs a checkpoint. |
| `ew_events` | `chain_id`, `vault`, `block_number`, `block_hash`, `tx_hash`, `log_index`, `event_kind`, `sender_address`, `owner_address`, `receiver_address`, `assets`, `shares` for every active vault flow. |

- Use strings for chain ID, hexadecimal addresses and hashes. Block numbers and block-wide indices must be exact nonnegative integers within the safe JSON range. Keep the stored inclusion hash. A missing hash is null. Never fill it from a newer block lookup.
- Use `Deposit` or `Withdraw`. Use null for a Deposit receiver and the emitted address for a Withdraw receiver. Keep event roles separate.
- Store raw base units as canonical decimal text. For exact integer columns, convert to decimal text in the view. PostgreSQL can use `numeric(78,0)` and ClickHouse can use `UInt256` for source amounts. A DuckDB `DECIMAL(38,0)` cannot hold every uint256. Preserve larger values as text from ingestion. Never repair a floating-point value by casting it to text.
- Quarantine unscoped rows and report them to the operator first. Rows with an unknown chain or vault cannot be assigned to a window by these joins. Missing heights within a known chain and vault are deliberately retained as invalid data. Commit checkpoints with the data they describe. A view that derives progress from the maximum event height cannot establish coverage.
- Keep duplicate active rows in the views, including stale branches. In ClickHouse, use an immutable snapshot of active rows. Avoid storage merges or a `FINAL` query that would erase the evidence first. Verify that a warehouse export has finished before comparing.

## Read your own data

Use credentials and a read-only role managed by your database client. The application accepts local files only. Keep sensitive exports outside the repository. For example, set `reference` to a separately prepared [reference file](../../examples/window/reference.json), then run one of the following commands. Use a fresh private working directory and stop on command failure.

```sh
set -eu
umask 077
work=$(mktemp -d)
# PostgreSQL with psql connection settings already configured
psql -XqAt -v ON_ERROR_STOP=1 -f interop/sql/postgres.sql > "$work/export.ndjson"

# Alternatively, DuckDB with the three relations in a local database
# "$py" interop/sql/duckdb_export.py vault.duckdb > "$work/export.ndjson"

# Alternatively, ClickHouse with a configured read-only client
# clickhouse-client < interop/sql/clickhouse.sql > "$work/export.ndjson"

node bin/epochweft-window.mjs --sql --summary "$reference" "$work/export.ndjson"
```

[PostgreSQL](postgres.sql) executes [the shared statement](warehouse.sql) in a read-only repeatable-read transaction. The DuckDB client reads a database file with external access disabled. [ClickHouse](clickhouse.sql) emits [JSONEachRow](https://clickhouse.com/docs/interfaces/formats/JSONEachRow), keeping heights and indices numeric. For a different warehouse, emit the same 15 names with null placeholders, one scope row and all checkpoint and event rows. Preserve the distinction between numbers and strings.

The 4 MiB file cap also applies to NDJSON. Split oversized intervals and check continuity between the parts. Exit 0 means agreement with this reference, 1 a contradiction, 2 incomplete evidence and 64 invalid input. Keep all nonzero exits visible in CI. Summary output contains counts and reason codes. Only use the detailed mode in a trusted workspace.
