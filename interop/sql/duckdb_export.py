# SPDX-License-Identifier: Apache-2.0
"""Export from trusted, persisted views without opening the database for writing."""
import argparse
from pathlib import Path

import duckdb

parser = argparse.ArgumentParser()
parser.add_argument('database', type=Path)
args = parser.parse_args()
query = Path(__file__).with_name('warehouse.sql').read_text()
with duckdb.connect(str(args.database.resolve(strict=True)), read_only=True,
                    config={'enable_external_access': False}) as db:
    for row in db.execute(query).fetchall():
        print(row[0])
