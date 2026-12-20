#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail
usage() { echo 'Usage: fetch.sh SUITE_ENV_FILE' >&2; exit 64; }
[[ $# == 1 && $1 != -* && -f $1 ]] || usage
repo= pin=
while IFS= read -r line || [[ -n $line ]]; do
  case "$line" in
    PDPP_SUITE_REPO=*) repo=${line#*=} ;;
    PDPP_SUITE_COMMIT=*) pin=${line#*=} ;;
  esac
done < "$1"
repo=${repo#\"}; repo=${repo%\"}; repo=${repo#\'}; repo=${repo%\'}
pin=${pin#\"}; pin=${pin%\"}; pin=${pin#\'}; pin=${pin%\'}
[[ -n $repo && $repo != -* && $pin =~ ^[a-f0-9]{40}$ ]] || usage
cache=${PDPP_SUITE_CACHE:-$HOME/.cache/pdpp-conformance}
root=$cache/$pin
if [[ ! -f "$root.ready" ]]; then
  mkdir -p "$cache"
  lock=$root.lock
  if ! mkdir "$lock" 2>/dev/null; then
    echo "Suite fetch already in progress: $pin" >&2
    exit 75
  fi
  trap 'rmdir "$lock"' EXIT
  if [[ ! -f "$root.ready" ]]; then
    git init -q "$root"
    git -C "$root" -c protocol.ext.allow=never fetch -q --depth 1 -- "$repo" "$pin"
    git -C "$root" -c advice.detachedHead=false checkout -q --detach FETCH_HEAD
    [[ $(git -C "$root" rev-parse HEAD) == "$pin" ]] || { echo 'Fetched the wrong commit.' >&2; exit 70; }
    (cd "$root" && corepack pnpm install --frozen-lockfile --filter @pdpp/conformance-suite... >&2)
    : > "$root.ready"
  fi
fi
[[ $(git -C "$root" rev-parse HEAD) == "$pin" ]] || { echo 'Cached suite does not match its pin.' >&2; exit 70; }
printf '%s\n' "$root/packages/conformance-suite"
