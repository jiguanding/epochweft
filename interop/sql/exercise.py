# SPDX-License-Identifier: Apache-2.0
"""Smoke-test the real SELECT and CLI against disposable copies of a public export."""
import argparse
import json
from contextlib import contextmanager
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from time import sleep

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SAMPLE = ROOT / 'examples/window'
IMAGE = 'postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67'
MAX = str(2 ** 256 - 1)
STALE = "'0x" + 'be' * 32 + "'"


def literal(v):
    if v is None:
        return 'NULL'
    if type(v) is int:
        return str(v)
    if not isinstance(v, str) or not v.replace('.', '').isalnum() or not v.isascii():
        raise ValueError('unexpected public sample value')
    return "'" + v + "'"


def insert(table, values):
    return 'INSERT INTO ' + table + ' VALUES (' + ', '.join(map(literal, values)) + ');\n'


def setup():
    # Only the committed indexer export feeds SQL. The reference never seeds the tables.
    s = json.loads((SAMPLE / 'ponder.json').read_text())
    scope = [s['chainId'], s['vault']]
    statement = """
CREATE TEMP TABLE ew_scope (
  chain_id VARCHAR, vault VARCHAR, start_block BIGINT, end_block BIGINT
);
CREATE TEMP TABLE ew_checkpoints (
  chain_id VARCHAR, vault VARCHAR, block_number BIGINT, block_hash VARCHAR
);
CREATE TEMP TABLE ew_events (
  chain_id VARCHAR, vault VARCHAR, block_number BIGINT, block_hash VARCHAR,
  tx_hash VARCHAR, log_index BIGINT, event_kind VARCHAR, sender_address VARCHAR,
  owner_address VARCHAR, receiver_address VARCHAR, assets VARCHAR, shares VARCHAR
);
"""
    statement += insert('ew_scope', [*scope, s['startBlock'], s['endBlock']])
    for p in s['checkpoints']:
        statement += insert('ew_checkpoints', [*scope, p['number'], p['hash']])
    for e in s['rows']:
        statement += insert('ew_events', [
            s['chainId'], e['vault'], e['blockNumber'], e['blockHash'], e['transactionHash'],
            e['logIndex'], e['event'], e['sender'], e['owner'], e['receiver'], e['assets'], e['shares'],
        ])
    return statement


# Each case starts from a fresh connection. A gap must never mask an observed contradiction.
CASES = [
    ('baseline', '', 0, {}),
    ('another chain', "UPDATE ew_scope SET chain_id='2'", 64, {}),
    ('no scope', 'DELETE FROM ew_scope', 64, {}),
    ('multiple scopes', 'INSERT INTO ew_scope SELECT * FROM ew_scope', 64, {}),
    ('both movements missing', 'DELETE FROM ew_events', 1, {'MISSING_ROW': 2}),
    ('lag', 'DELETE FROM ew_events; DELETE FROM ew_checkpoints WHERE block_number=26742838',
     2, {'UNCHECKED_BLOCK': 1}),
    ('empty height not processed', 'DELETE FROM ew_checkpoints WHERE block_number=26742837',
     2, {'UNCHECKED_BLOCK': 1}),
    ('unknown completion hash', 'UPDATE ew_checkpoints SET block_hash=NULL WHERE block_number=26742838',
     2, {'CHECKPOINT_NO_HASH': 1}),
    ('unknown inclusion', 'UPDATE ew_events SET block_hash=NULL WHERE log_index=622',
     2, {'ROW_NO_HASH': 1}),
    ('re-inclusion', f'UPDATE ew_events SET block_hash={STALE} WHERE log_index=622',
     1, {'STALE_ROW': 1}),
    ('stale progress', f'UPDATE ew_checkpoints SET block_hash={STALE} WHERE block_number=26742839',
     1, {'CHECKPOINT_BRANCH': 1}),
    ('explicit error plus lag', f'DELETE FROM ew_checkpoints; UPDATE ew_events SET block_hash={STALE}',
     1, {'STALE_ROW': 2, 'UNCHECKED_BLOCK': 3}),
    ('repeat delivery', 'INSERT INTO ew_events SELECT * FROM ew_events',
     1, {'DUPLICATE_ROW': 2}),
    ('repeat progress', 'INSERT INTO ew_checkpoints SELECT * FROM ew_checkpoints',
     1, {'DUPLICATE_CHECKPOINT': 3}),
    ('one unit difference', "UPDATE ew_events SET assets='4884131098000000000000' WHERE log_index=628",
     1, {'FIELD_DIFFERENCE': 1}),
    ('largest uint256', f"UPDATE ew_events SET assets='{MAX}' WHERE log_index=622",
     1, {'FIELD_DIFFERENCE': 1}),
    ('overflow', f"UPDATE ew_events SET assets='{2 ** 256}' WHERE log_index=622", 64, {}),
    ('fraction', "UPDATE ew_events SET shares='1.1' WHERE log_index=622", 64, {}),
    ('missing height', 'UPDATE ew_events SET block_number=NULL WHERE log_index=622', 64, {}),
    ('other chain excluded', """INSERT INTO ew_events
       SELECT '2', vault, block_number, block_hash, tx_hash, log_index, event_kind,
              sender_address, owner_address, receiver_address, '2', shares FROM ew_events""", 0, {}),
]


@contextmanager
def postgres():
    def docker(*args, **options):
        return run(['docker', *args], capture_output=True, text=True, timeout=120, **options)

    # No host port, network, bind mount, real account or persistent database.
    cid = docker('run', '--rm', '-d', '--network', 'none', '--tmpfs', '/var/lib/postgresql/data',
                 '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGE, '-c', 'listen_addresses=').stdout.strip()
    if not cid:
        raise RuntimeError('start Docker and check the PostgreSQL image')
    try:
        for _ in range(90):
            r = docker('exec', cid, 'pg_isready', '-q', '-U', 'postgres')
            if r.returncode == 0 and 'ready to accept connections' in docker('logs', cid).stderr:
                # The temporary init server also accepts socket connections.
                if 'init process complete' in docker('logs', cid).stdout:
                    break
            sleep(1)
        else:
            raise RuntimeError('disposable PostgreSQL did not become ready')
        for name in ('warehouse.sql', 'postgres.sql'):
            docker('cp', str(HERE / name), cid + ':/tmp/' + name, check=True)
        print(docker('exec', cid, 'postgres', '--version', check=True).stdout.strip())

        def execute(sql):
            r = docker('exec', '-i', cid, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres',
                       input=sql + '\n\\i /tmp/postgres.sql\n')
            if r.returncode:
                raise RuntimeError(r.stderr)
            return r.stdout
        yield execute
    finally:
        docker('stop', '--time', '5', cid, check=True)


@contextmanager
def duckdb_engine():
    import duckdb
    print('DuckDB', duckdb.__version__)

    def execute(sql):
        with duckdb.connect(':memory:') as db:
            db.execute(sql)
            return ''.join(r[0] + '\n' for r in db.execute((HERE / 'warehouse.sql').read_text()).fetchall())
    yield execute


@contextmanager
def clickhouse():
    import chdb
    import sqlite3
    print('ClickHouse', str(chdb.query('SELECT version()', 'TabSeparated')).strip(),
          'via chdb-core', chdb.__version__)

    def execute(sql):
        # SQLite builds the input for each negative control. The actual warehouse
        # projection always runs through ClickHouse on a separate set of tables.
        fixture = sqlite3.connect(':memory:')
        conn = chdb.connect(':memory:')
        try:
            fixture.executescript(sql)
            for table in ('ew_scope', 'ew_events', 'ew_checkpoints'):
                columns = fixture.execute('PRAGMA table_info(' + table + ')')
                types = {'VARCHAR': 'String', 'BIGINT': 'Int64'}
                fields = [f'{r[1]} Nullable({types[r[2]]})' for r in columns]
                conn.query('CREATE TABLE ' + table + ' (' + ','.join(fields) + ') ENGINE = Memory')
                for record in fixture.execute('SELECT * FROM ' + table):
                    conn.query(insert(table, record))
            return str(conn.query((HERE / 'clickhouse.sql').read_text(), 'JSONEachRow'))
        finally:
            conn.close()
            fixture.close()
    yield execute


def exercise(execute, directory):
    path = directory / 'export.ndjson'
    for label, change, code, expected in CASES:
        lines = execute(setup() + change + ';\n')
        path.write_text(lines)
        if label == 'largest uint256':
            assert any(json.loads(x)['assets'] == MAX for x in lines.splitlines())
        r = run(['node', str(ROOT / 'bin/epochweft-window.mjs'), '--summary', '--sql',
                 str(SAMPLE / 'reference.json'), str(path)], capture_output=True, text=True, timeout=30)
        assert r.returncode == code, (label, r.returncode, code, r.stderr, r.stdout)
        report = json.loads(r.stderr if code == 64 else r.stdout)
        assert report['verdict'] == {0: 'match', 1: 'mismatch', 2: 'insufficient', 64: 'invalid'}[code]
        assert {**report.get('errors', {}), **report.get('gaps', {})} == expected, (label, report)
        print(label, report['verdict'])
    print(len(CASES), 'SQL controls passed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('engine', choices=['postgres', 'duckdb', 'clickhouse'])
    args = parser.parse_args()
    if not __debug__:
        raise SystemExit('Run without Python optimization to retain assertions')
    engine = {'postgres': postgres, 'duckdb': duckdb_engine, 'clickhouse': clickhouse}[args.engine]
    with TemporaryDirectory() as tmp, engine() as fn:
        exercise(fn, Path(tmp))
