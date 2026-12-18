#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail
usage() {
  echo 'Usage: measure-kit.sh --kit-repo DIR --kit-ref SHA --suite-ref SHA --out DIR [--group FILE | --full] [--instances K] [--before DIR] [--pass-env NAME] [--set-env NAME=VALUE]' >&2
  exit 64
}
repo= kit= suite_ref= out= selection=
args=() forwarded=() settings=()
while (($#)); do
  case "$1" in
    --full) [[ -z $selection ]] || usage; selection=full; shift; continue ;;
    --kit-repo|--kit-ref|--suite-ref|--out|--group|--instances|--before|--pass-env|--set-env)
      [[ $# -ge 2 && -n $2 && $2 != --* ]] || usage ;;
    *) usage ;;
  esac
  case "$1" in
    --kit-repo) repo=$2 ;;
    --kit-ref) kit=$2 ;;
    --suite-ref) suite_ref=$2 ;;
    --out) out=$2 ;;
    --group) [[ -z $selection ]] || usage; selection=group; args+=("$1" "$2") ;;
    --instances|--before) args+=("$1" "$2") ;;
    --pass-env) [[ $2 =~ ^[a-zA-Z_][a-zA-Z_0-9]*$ ]] || usage; forwarded+=("$1" "$2") ;;
    --set-env) [[ $2 =~ ^[a-zA-Z_][a-zA-Z_0-9]*= ]] || usage; settings+=("$2") ;;
  esac
  shift 2
done
[[ -n $repo && -n $kit && -n $suite_ref && -n $out ]] || usage
[[ $kit =~ ^[a-fA-F0-9]{40}$ && $suite_ref =~ ^[a-fA-F0-9]{40}$ ]] || usage
: "${PDPP_SUITE_REPO_DIR:?Set PDPP_SUITE_REPO_DIR to the suite repository}"
: "${PDPP_SUITE_DEPS:?Set PDPP_SUITE_DEPS to the installed dependency checkout}"
export PDPP_SUITE_CACHE=${PDPP_SUITE_CACHE:-$HOME/.cache/pdpp-conformance}
repo=$(cd "$repo" && pwd)
suite_repo=$(cd "$PDPP_SUITE_REPO_DIR" && pwd)
deps=$(cd "$PDPP_SUITE_DEPS" && pwd)
KIT_REF=$(git -C "$repo" rev-parse --verify "$kit^{commit}")
suite_pin=$(git -C "$suite_repo" rev-parse --verify "$suite_ref^{commit}")
mkdir -p "$out"; out=$(cd "$out" && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/pdpp-measure.XXXXXXXX")
kw=$scratch/kit sw=$scratch/suite
cleanup() {
  git -C "$repo" worktree remove --force "$kw" >/dev/null 2>&1 || :
  git -C "$suite_repo" worktree remove --force "$sw" >/dev/null 2>&1 || :
  rmdir "$scratch" 2>/dev/null || :
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$repo" worktree add -q --detach "$kw" "$KIT_REF"
git -C "$suite_repo" worktree add -q --detach "$sw" "$suite_pin"
ln -s "$deps/node_modules" "$sw/node_modules"
shopt -s nullglob
for dir in "$deps"/packages/*/node_modules; do
  target=$sw/packages/$(basename "$(dirname "$dir")")
  if [[ -d "$target" && ! -e "$target/node_modules" ]]; then ln -s "$dir" "$target/node_modules"; fi
done
if git -C "$kw" grep -q -i -I -F -e 'x-pdpp-conformance''-control'; then
  echo 'VOID: the source holds the suite control header name.' >&2
  exit 66
else
  [[ $? == 1 ]] || { echo 'Could not verify the kit source.' >&2; exit 70; }
fi
# Read the pin file as data; expand only named values, never commands or shell syntax.
expand_setting() {
  local value=$1 part name replacement
  local ref='\$\{([a-zA-Z_][a-zA-Z_0-9]*)\}'
  while [[ $value =~ $ref ]]; do
    part=${BASH_REMATCH[0]}; name=${BASH_REMATCH[1]}
    case "$name" in
      KIT_REF) replacement=$KIT_REF ;;
      PDPP_SUITE_CACHE) replacement=$PDPP_SUITE_CACHE ;;
      *)
        replacement=$(awk -v key="$name" 'index($0,key "=")==1 {print substr($0,length(key)+2); found=1; exit} END {if (!found) exit 1}' "$kw/conformance/suite.env") ||
          { echo "Missing suite.env reference: $name" >&2; return 1; }
        replacement=${replacement#\"}; replacement=${replacement%\"}
        replacement=${replacement#\'}; replacement=${replacement%\'}
        ;;
    esac
    [[ $replacement != *'$'* ]] || { echo "Nested interpolation is unsupported: $name" >&2; return 1; }
    value=${value/"$part"/"$replacement"}
  done
  printf '%s' "$value"
}
for item in "${settings[@]}"; do
  name=${item%%=*}
  value=$(expand_setting "${item#*=}")
  export "$name=$value"
done
config=$kw/conformance/v3/parameters.base.json
# The product pin a kit names (adapter contract: subject.pins.product) is set to the commit measured.
# A kit that lists its product's own paths in conformance/v3/product-paths is pinned by those files, not by the commit: a kit-only
# commit then keeps the pin, and the signed statements made for it (scripts/product-pin.sh). The commit stays provenance.
pin=$KIT_REF
if [[ -f $kw/conformance/v3/product-paths ]]; then
  pin=$("$sw/packages/conformance-suite/scripts/product-pin.sh" "$kw" "$KIT_REF" "$kw/conformance/v3/product-paths")
fi
printf '%s\n' "$KIT_REF" >"$out/kit-ref.txt"
node -e 'const fs=require("node:fs");const p=process.argv[1];const d=JSON.parse(fs.readFileSync(p,"utf8"));const pins=d.subject&&d.subject.pins;if(!pins||typeof pins.product!=="string")process.exit(65);pins.product=process.argv[2];fs.writeFileSync(p,JSON.stringify(d,null,2)+"\n")' "$config" "$pin"
doc=$(dirname "$PDPP_SUITE_CACHE")/doctunnel/host.json
[[ ! -f $doc ]] || export PDPP_RUN_DOCUMENT_HOST=$doc
# Signed statements: the run screens them only when they were signed for the pins it computes (run --statements-dir).
statements=()
[[ -z ${PDPP_STATEMENTS_DIR:-} ]] || statements=(--statements-dir "$PDPP_STATEMENTS_DIR")
cd "$sw/packages/conformance-suite"
node --import tsx src/cli.ts run --product "$kw/conformance/v3" --out "$out/run" --executor suite \
  "${forwarded[@]}" "${args[@]}" "${statements[@]}" --private-report "$out/report.private.json" --suite-arg=--private-diagnostics --suite-arg="$out/private-diagnostics-$$.json"
