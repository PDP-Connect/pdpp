#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Sign the operator's statements for a finished run and check them with the suite's own screening.
#
#   conformance/sign-statements.sh --run RUNDIR [--dry-run] [--accept-all] [--suite DIR] [--out DIR] [...]
#   (--run also takes a top-level pair run dir: it reads its shard runs; --accept-all skips the per-item prompts.)
#
# See scripts/sign-statements.mjs for every option. The signing key is created on first use under
# ~/.config/pdpp-conformance (mode 0600) and never leaves this machine.
set -euo pipefail

conformance=$(cd "$(dirname "$0")" && pwd)

# The command imports the suite's TypeScript, so it needs a Node that strips types (22.18 or later).
node_ok() {
  "$1" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)' 2>/dev/null
}
node_bin=$(command -v node || true)
if [[ -z "$node_bin" ]] || ! node_ok "$node_bin"; then
  if node_dir=$(bash "$conformance/scripts/vana-account.sh" node-dir 2>/dev/null) && [[ -x "$node_dir/node" ]] && node_ok "$node_dir/node"; then
    node_bin=$node_dir/node
  else
    printf 'sign-statements.sh needs Node 22.18 or later on PATH.\n' >&2
    exit 70
  fi
fi
exec "$node_bin" "$conformance/scripts/sign-statements.mjs" "$@"
