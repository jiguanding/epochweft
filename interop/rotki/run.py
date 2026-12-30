# SPDX-License-Identifier: Apache-2.0
"""Run the experiment against a pinned, separate, disposable rotki checkout."""
import argparse
import csv
import json
import os
from pathlib import Path
import subprocess
import sys

PIN = '9a70600da86030d555ac003d96c7adc9e283ade5'
HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument('checkout', type=Path)
parser.add_argument('--csv', action='store_true', help='emit EpochWeft comparison rows as CSV')
args = parser.parse_args()
root = args.checkout.resolve()
head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
if head != PIN or subprocess.call(['git', 'diff', '--quiet', 'HEAD', '--', 'rotkehlchen'], cwd=root):
    sys.exit('Expected a clean rotki source tree at ' + PIN)
python = root / '.venv/bin/python'
if not python.is_file():
    sys.exit('Install the pinned rotki test environment first. See README.md.')
env = dict(os.environ, ROTKI_ACCOUNTING_UPDATE='1', PYTHONDONTWRITEBYTECODE='1')
env.pop('PYTHONOPTIMIZE', None)
env.pop('PYTEST_ADDOPTS', None)
run = subprocess.run([
    str(python), '-m', 'pytest', '-o', 'addopts=', '--disable-socket', '-q', '-s',
    '--tb=short', '-p', 'rotkehlchen.tests.conftest', str(HERE / 'history_probe.py'),
], cwd=root, env=env, capture_output=True, text=True, timeout=300)
if run.returncode:
    sys.stderr.write(run.stdout + run.stderr)
    sys.exit(run.returncode)
records = [json.loads(line.split('EPOCHWEFT ', 1)[1]) for line in run.stdout.splitlines()
           if line.startswith(('EPOCHWEFT ', '.EPOCHWEFT '))]
if len(records) != 6:
    sys.exit('Missing test cases in pytest output')
report = {'upstream': PIN, 'cases': records}
if args.csv:
    writer = csv.writer(sys.stdout, lineterminator='\n')
    writer.writerow(['block', 'case', 'share_or_cash', 'opening_raw', 'onchain_closing_raw',
                     'returned_raw', 'bucket', 'delta_if_absent_as_zero', 'missing_logs', 'extra_logs'])
    for record in records:
        for r in record['rows']:
            writer.writerow([
                record['height'], record['mode'], r['token'], r['openRaw'], r['closingRaw'],
                r['returnedRaw'], r['bucket'], r['differenceIfAbsentAsZero'],
                ' '.join(map(str, r['missingLogs'])), ' '.join(map(str, r['extraLogs'])),
            ])
else:
    print(json.dumps(report, indent=2))
