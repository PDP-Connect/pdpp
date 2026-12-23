#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# product-pin.sh REPO REF PATHSFILE: the product pin of a kit measured at REF. PATHSFILE lists the product's own paths in the
# repository, one per line (blank lines and # comments are skipped). The pin is sha256:<digest> of the committed files under
# those paths (mode, object id, path), so a commit that changes only the kit, or the commit's own id, time or parents, leaves
# it where it was. The commit stays provenance and is not part of the pin.
set -euo pipefail
[[ $# -eq 3 ]] || { echo 'Usage: product-pin.sh REPO REF PATHSFILE' >&2; exit 64; }
repo=$1 ref=$2 list=$3
paths=()
while IFS= read -r line; do
  line=${line%%#*}; line=${line//[$'\t\r ']/}
  [[ -z $line ]] || paths+=("$line")
done <"$list"
((${#paths[@]})) || { echo "product-pin.sh: $list names no path" >&2; exit 65; }
listing=$(git -C "$repo" ls-tree -r -z "$ref" -- "${paths[@]}" | tr '\0' '\n')
[[ -n $listing ]] || { echo "product-pin.sh: no file of $list is committed at $ref" >&2; exit 65; }
printf 'sha256:%s\n' "$(printf '%s\n' "$listing" | LC_ALL=C sort | sha256sum | cut -d' ' -f1)"
