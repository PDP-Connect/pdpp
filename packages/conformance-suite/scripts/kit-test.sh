#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail
usage() { echo 'Usage: kit-test.sh KIT_CONFORMANCE_DIR [--tsc | test files...]' >&2; exit 64; }
[[ $# -ge 1 && $1 != -* && -d $1 ]] || usage
kit=$(cd "$1" && pwd); shift
suite=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
mode=test
if [[ ${1:-} == --tsc ]]; then
  [[ $# == 1 ]] || usage
  mode=tsc; shift
fi
files=()
for file in "$@"; do
  [[ $file != -* ]] || usage
  if [[ $file != /* && ! -f $file ]]; then file=$kit/$file; fi
  [[ -f $file ]] || usage
  files+=("$(cd "$(dirname "$file")" && pwd)/$(basename "$file")")
done
mkdir -p "$kit/node_modules/@pdpp"
target=$kit/node_modules/@pdpp/conformance-suite
[[ ! -e $target || -L $target ]] || { echo "Not a symlink: $target" >&2; exit 73; }
rm -f -- "$target"
ln -s "$suite" "$target"
cd "$suite"
if [[ $mode == tsc ]]; then
  mkdir -p "$kit/node_modules/@types"
  target=$kit/node_modules/@types/node
  [[ ! -e $target || -L $target ]] || { echo "Not a symlink: $target" >&2; exit 73; }
  node_types=$(node -p 'require("node:path").dirname(require.resolve("@types/node/package.json"))')
  rm -f -- "$target"
  ln -s "$node_types" "$target"
  exec "$suite/node_modules/.bin/tsc" -p "$kit/tsconfig.json"
fi
if (( ! ${#files[@]} )); then
  shopt -s nullglob
  files=("$kit"/test/*.test.ts)
  (( ${#files[@]} )) || { echo 'No kit test files found.' >&2; exit 66; }
fi
exec node --import tsx --test --test-concurrency=2 "${files[@]}"
