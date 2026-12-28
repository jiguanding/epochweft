#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
revision=dd1a272a939a805f329a2e616cd8cb4a1e06ff66
git init -q "$work/paper"
git -C "$work/paper" fetch -q --depth 1 https://github.com/jiguanding/vault-request-claims.git "$revision"
git -C "$work/paper" checkout -q --detach "$revision"
(cd "$work/paper" && npm ci --ignore-scripts --no-audit --no-fund)
node "$here/observe.mjs" "$work/paper" > "$work/result.json"
node "$here/verify.mjs" "$work/result.json"
