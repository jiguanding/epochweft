# SPDX-License-Identifier: Apache-2.0
"""Replay controlled Naryo dispatches in SQLite. Python 3.9+, offline."""
import csv
import hashlib
import itertools
import json
import sqlite3
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def pinned(path, digest):
    data = (ROOT / path).read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("unexpected recording: " + path)
    return data.decode("utf-8")


def load():
    old = json.loads(pinned(
        "ponder/observations/before.json",
        "e2b0688d0f91539ec723ee8f7369416323fc69e6eaabb8968c0f5fa569000197",
    ))
    new = json.loads(pinned(
        "ponder/observations/after.json",
        "d5e39ffdffc0981296ee5f53543a91bb39a6bb620afdfd3ecaf48b7d4657127d",
    ))
    trace = pinned(
        "naryo/dispatches.tsv",
        "de7ab109753475536546e0eee1f85871a344880d7da60ae31130322f76d9f944",
    )

    def project(rows):
        return sorted((r["transactionHash"], int(r["logIndex"]), r["blockHash"]) for r in rows)

    if len({(r["chainId"], r["vault"]) for r in old + new}) != 1:
        raise ValueError("expected one chain and vault")
    before, after = project(old), project(new)
    keys = {(tx, pos) for tx, pos, _ in before}
    if len(keys) != 3 or len(before) != 3 or len(after) != 3:
        raise ValueError("expected three unique event keys")
    if keys != {(tx, pos) for tx, pos, _ in after} or set(before) & set(after):
        raise ValueError("expected identical keys and distinct inclusions")

    groups = {}
    for scenario, tick, status, tx, pos, block, key in csv.reader(trace.splitlines(), delimiter="\t"):
        if key != tx + ":" + pos:
            raise ValueError("unexpected event key")
        groups.setdefault((scenario, tick, status), []).append((tx, int(pos), block))
    confirm = groups["replaced", "3", "CONFIRMED"]
    late = groups["replaced", "5", "INVALIDATED"]
    missing = groups["missing", "5", "INVALIDATED"]
    if len(groups) != 3 or sorted(confirm) != after or sorted(late) != before or sorted(missing) != before:
        raise ValueError("trace and snapshots disagree")
    return before, after, confirm, late, missing


def run(db, before, confirmations, invalidations, policy):
    db.execute("DELETE FROM active")
    db.executemany("INSERT INTO active VALUES (?,?,?)", before)
    db.executemany("INSERT OR REPLACE INTO active VALUES (?,?,?)", confirmations)
    if policy == "exact":
        db.executemany("DELETE FROM active WHERE tx=? AND idx=? AND block=?", invalidations)
    elif policy == "key_only":
        db.executemany("DELETE FROM active WHERE tx=? AND idx=?", [r[:2] for r in invalidations])
    elif policy != "ignore":
        raise ValueError(policy)
    return db.execute("SELECT tx, idx, block FROM active ORDER BY tx, idx").fetchall()


def replay(db):
    before, after, confirm, late, missing = load()
    db.execute("CREATE TABLE active(tx TEXT, idx INTEGER, block TEXT, PRIMARY KEY(tx,idx))")
    # Specify the full expected table even for the two deliberately incomplete policies.
    cases = [
        ("replacement", confirm, late, 36, dict(exact=after, key_only=[], ignore=after)),
        ("missing", [], missing, 6, dict(exact=[], key_only=[], ignore=before)),
    ]
    report = {}
    for name, first, last, size, expected in cases:
        counts = dict.fromkeys(expected, 0)
        # Synthetic permutations within ticks. Tick 3 always precedes tick 5.
        orders = itertools.product(itertools.permutations(first), itertools.permutations(last))
        seen = set()
        for a, b in orders:
            seen.add((a, b))
            for policy, table in expected.items():
                actual = run(db, before, a, b, policy)
                if actual != table:
                    raise RuntimeError((name, policy, a, b, actual, table))
                counts[policy] += int(actual == expected["exact"])
        if len(seen) != size:
            raise RuntimeError((name, len(seen), size))
        report[name] = dict(schedules=len(seen), matching_final_tables=counts)
    return report


if __name__ == "__main__":
    with closing(sqlite3.connect(":memory:")) as connection:
        print(json.dumps(replay(connection), indent=2))
