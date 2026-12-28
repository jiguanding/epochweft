#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Use a clean test checkout. Do not run deployment scripts or enable FFI.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
rev=051718ed55e3db59ed713596441e1dc837b8d461
git -c advice.detachedHead=false clone -q --depth 1 --branch v3.3.0 https://github.com/centrifuge/protocol.git "$work/protocol"
cd "$work/protocol"
test "$(git rev-parse HEAD)" = "$rev"
git submodule update -q --init --depth 1 -- lib/forge-std lib/create3-gate lib/createx-forge lib/enso-weiroll lib/safe-utils
git -C lib/safe-utils submodule update -q --init --depth 1 -- lib/safe-smart-account lib/solidity-http lib/solidity-stringutils
# Build a plain source tree so Forge cannot auto-install unrelated submodules.
mkdir "$work/local"
git archive HEAD src src-ir test script remappings.txt | tar -xf - -C "$work/local"
for lib in lib/{forge-std,create3-gate,createx-forge,enso-weiroll,safe-utils} \
           lib/safe-utils/lib/{safe-smart-account,solidity-http,solidity-stringutils}; do
  mkdir -p "$work/local/$lib"
  git -C "$lib" archive HEAD | tar -xf - -C "$work/local/$lib"
done
cd "$work/local"
mkdir epoch-check
cp "$here/ZeroPool.t.sol" epoch-check/
cat > foundry.toml <<'TOML'
[profile.default]
src = "epoch-src"
test = "epoch-check"
script = "epoch-script"
libs = ["lib"]
ffi = false
fs_permissions = [{access = "read", path = "out-ir"}]
solc_version = "0.8.28"
evm_version = "cancun"
optimizer = true
optimizer_runs = 1
bytecode_hash = "none"
cbor_metadata = false
auto_detect_remappings = false

[profile.ir]
src = "src-ir"
test = "test-ir"
script = "script-ir"
out = "out-ir"
via_ir = true
TOML
export FOUNDRY_PROFILE=default FOUNDRY_FFI=false
compiler=${SOLC:-0.8.28}
forge config --json | node -e 'if (JSON.parse(require("fs").readFileSync(0)).ffi !== false) process.exit(1)'
FOUNDRY_PROFILE=ir forge build -j 2 --use "$compiler" src-ir
forge test -j 2 --use "$compiler" --match-contract '^ZeroPool$' \
  --match-test '^testEpochWeftControllerPool' -vv --json > "$work/report.json"
node "$here/compare.mjs" "$work/report.json"
