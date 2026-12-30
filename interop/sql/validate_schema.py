# SPDX-License-Identifier: Apache-2.0
"""Validate the published input shapes. Semantic checks still belong to compareWindow."""
import json
from pathlib import Path
from copy import deepcopy

from jsonschema import Draft202012Validator

root = Path(__file__).resolve().parents[2]
schema = json.loads((root / 'docs/window.schema.json').read_text())
Draft202012Validator.check_schema(schema)
check = Draft202012Validator(schema)
reference, snapshot = [json.loads((root / f'examples/window/{name}.json').read_text())
                       for name in ('reference', 'ponder')]
check.validate(reference)
check.validate(snapshot)
grouped = deepcopy(snapshot)
grouped['grain'] = 'owner-totals'
for r in grouped['rows']:
    for k in ('sender', 'receiver', 'logIndex'):
        del r[k]
check.validate(grouped)
gap = deepcopy(snapshot)
gap['checkpoints'][0]['hash'] = None
del gap['rows'][0]['blockHash']
check.validate(gap)
for source, key, value in [
    (reference, 'blockHash', None), (snapshot, 'assets', 0), (snapshot, 'owner', '0x01'),
    (snapshot, 'receiver', reference['vault']), (grouped, 'logIndex', 1),
]:
    doc = deepcopy(source)
    doc['events' if 'events' in doc else 'rows'][0][key] = value
    if check.is_valid(doc):
        raise ValueError('Unexpectedly accepted ' + key)
print('Three valid layouts, an evidence gap and five rejected controls')
