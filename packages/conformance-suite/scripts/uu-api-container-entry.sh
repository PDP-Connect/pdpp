#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Container entry point for the UU API assessment. Runs inside the image built from ../Dockerfile; the
# host wrapper scripts/uu-api-container.sh starts it twice:
#
#   prepare   (network on)   copy the mounted UU API clone into /work/uu-api and install its dependencies
#   assess    (network off)  run scripts/uu-api-target.sh in container mode against that copy
#
# The split mirrors the bare-host path, where dependencies are installed first and the assessment runs
# with the network off.
set -euo pipefail
umask 077

mode=${1:-}
shift || true
suite=/opt/pdpp/packages/conformance-suite

case "$mode" in
  prepare)
    [[ -d /uu-src/.git ]] || { echo "Expected the UU API clone at /uu-src." >&2; exit 64; }
    mkdir -p "$HOME"
    # Only committed files reach the assessment: the wrapper cloned the commit, so the copy is clean.
    rm -rf /work/uu-api
    cp -R --no-preserve=ownership /uu-src /work/uu-api
    cd /work/uu-api
    git -c safe.directory='*' rev-parse --verify HEAD > /dev/null
    git config --local safe.directory '*'
    # corepack picks the pnpm version this checkout declares; its download cache goes to the writable HOME.
    export COREPACK_HOME="$HOME/.corepack"
    corepack pnpm install --frozen-lockfile
    [[ -z "$(git status --porcelain)" ]] || { echo "Installing dependencies dirtied the UU API copy." >&2; exit 64; }
    ;;
  assess)
    export UU_API_REF=/work/uu-api
    exec bash "$suite/scripts/uu-api-target.sh" run --uu-checkout /work/uu-api --out /out --allow-unpinned "$@"
    ;;
  *)
    echo "Usage: <prepare|assess>. Run through scripts/uu-api-container.sh, not directly." >&2
    exit 64
    ;;
esac
