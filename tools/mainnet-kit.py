# SPDX-License-Identifier: Apache-2.0
"""Make a reproducible offline kit from named public files. Never walk a user's exports."""
from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
parser = ArgumentParser()
parser.add_argument('output', type=Path)
destination = parser.parse_args().output
files = {
    '': ['LICENSE'],
    'src': ['input.mjs', 'read-json.mjs', 'archive-rpc.mjs', 'sql.mjs', 'window.mjs'],
    'bin': ['epochweft-window.mjs'],
    'tools': ['read-window.mjs'],
    'test': ['mainnet.test.mjs', 'sql.test.mjs', 'window.test.mjs', 'read-window.test.mjs'],
    'examples/window': ['plan.json', 'ponder.json', 'reference.json'],
    'interop/centrifuge/mainnet': ['activity.json', 'cases.json', 'chain.mjs', 'check.mjs',
                                   'compare.mjs', 'activity.graphql', 'pair.graphql'],
}
data = {'README.md': (root / 'tools/mainnet-quickstart.md').read_bytes()}
for folder, names in files.items():
    for name in names:
        path = Path(folder) / name
        source = root / path
        if source.is_symlink() or not source.resolve().is_relative_to(root):
            raise ValueError(path)
        data[path.as_posix()] = source.read_bytes()
data['SHA256SUMS'] = ''.join(f'{sha256(data[n]).hexdigest()}  {n}\n' for n in sorted(data)).encode()
with ZipFile(destination, 'x') as output:
    for name in sorted(data):
        entry = ZipInfo('epochweft-mainnet/' + name, date_time=(2026, 12, 30, 0, 0, 0))
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        output.writestr(entry, data[name])
print(sha256(destination.read_bytes()).hexdigest() + '  ' + destination.name)
