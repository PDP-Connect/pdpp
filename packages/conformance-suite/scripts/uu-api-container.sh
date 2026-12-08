#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Assess a UU API checkout in the PDPP client role inside a container (macOS or Linux with Docker Desktop,
# OrbStack or Docker Engine; linux/amd64 and linux/arm64). Same assessment, same reports, as
# scripts/uu-api-target.sh on a bare Linux host.
#
#   scripts/uu-api-container.sh --uu-checkout DIR --out DIR [--timeout SECONDS] [--platform linux/arm64]
#
# What it does, in order:
#   1. Checks both checkouts are clean and the output folder is empty (the host's Git, so macOS works).
#   2. Builds the image from `git archive HEAD` of this repository (cached by commit).
#   3. Clones your commit into a temporary folder and mounts it read-only into a "prepare" container, which
#      copies it into a Docker volume and installs its dependencies. This is the only step with a network.
#   4. Runs the assessment in a second container with --network none, resource limits, a read-only root
#      filesystem and no capabilities. The reports land in --out.
#   5. Removes the volume and the temporary clone. The image stays; remove it with `docker rmi <tag>`.
#
# Runs under macOS's Bash 3.2: no associative arrays, mapfile or ${var,,}.
set -eu
umask 077

here=$(cd "$(dirname "$0")/.." && pwd)
repo=$(git -C "$here" rev-parse --show-toplevel)
uu=
out=
platform=
timeout_s=1500
while [ $# -gt 0 ]; do
  case "$1" in
    --uu-checkout) uu=${2:?}; shift 2 ;;
    --out) out=${2:?}; shift 2 ;;
    --platform) platform=${2:?}; shift 2 ;;
    --timeout) timeout_s=${2:?}; shift 2 ;;
    *) printf 'Unsupported option: %s\n' "$1" >&2; exit 64 ;;
  esac
done
if [ -z "$uu" ] || [ -z "$out" ] || [ ! -d "$uu" ]; then
  printf 'Usage: %s --uu-checkout DIR --out DIR [--timeout SECONDS] [--platform linux/amd64|linux/arm64]\n' "$0" >&2
  exit 64
fi
case "$timeout_s" in ''|*[!0-9]*) printf -- '--timeout must be whole seconds.\n' >&2; exit 64 ;; esac

command -v docker > /dev/null || { printf 'Docker is not installed. Install Docker Desktop or OrbStack, start it, and rerun.\n' >&2; exit 64; }
docker info > /dev/null 2>&1 || { printf 'The Docker daemon is not running. Start Docker Desktop or OrbStack and rerun.\n' >&2; exit 64; }

uu=$(cd "$uu" && pwd)
uu_commit=$(git -C "$uu" rev-parse --verify HEAD 2> /dev/null) || { printf 'The UU API checkout must have a Git commit.\n' >&2; exit 64; }
if [ -n "$(git -C "$uu" status --porcelain)" ]; then
  printf 'Expected a clean UU API checkout: commit or stash your changes (git status must print nothing).\n' >&2
  exit 64
fi
if [ -n "$(git -C "$repo" status --porcelain)" ]; then
  printf 'Expected a clean PDPP suite checkout for reproducible provenance.\n' >&2
  exit 64
fi
suite_commit=$(git -C "$repo" rev-parse --verify HEAD)

mkdir -p "$out"
out=$(cd "$out" && pwd)
if [ -n "$(ls -A "$out")" ]; then printf 'Output directory must be empty.\n' >&2; exit 64; fi
diag=$(mktemp -d "$(dirname "$out")/.uu-api-diagnostics.XXXXXX")
printf 'Private UU API diagnostics (not part of the handoff): %s\n' "$diag" >&2

# The container user must be able to write --out; on a Linux host that means the caller's own ids. Root cannot run
# PostgreSQL, so use an unprivileged id then.
uid=$(id -u)
gid=$(id -g)
if [ "$uid" = 0 ]; then uid=10001; gid=10001; chmod 0777 "$out" "$diag"; fi

platform_flag=
[ -n "$platform" ] && platform_flag="--platform $platform"
tag="pdpp-conformance-uu:$(printf '%s' "$suite_commit" | cut -c1-12)${platform:+-$(printf '%s' "$platform" | tr '/' '-')}"
volume="pdpp-uu-work-$$-$(date +%s)"
work=$(mktemp -d "${TMPDIR:-/tmp}/uu-conformance.XXXXXX")
cleanup() {
  docker volume rm -f "$volume" > /dev/null 2>&1 || true
  [ -n "$work" ] && rm -rf "$work"
}
trap cleanup EXIT

printf 'Building image %s (first time takes a few minutes)...\n' "$tag" >&2
# shellcheck disable=SC2086
git -C "$repo" archive --format=tar HEAD | docker build -q $platform_flag \
  -f packages/conformance-suite/Dockerfile --build-arg "SUITE_COMMIT=$suite_commit" -t "$tag" - > /dev/null

# Only committed files are assessed: clone the commit, check it is the one the checkout is on.
git clone -q --no-local --depth 1 "file://$uu" "$work/uu-src"
[ "$(git -C "$work/uu-src" rev-parse HEAD)" = "$uu_commit" ] || { printf 'Could not clone commit %s.\n' "$uu_commit" >&2; exit 70; }

common="--rm --init --user $uid:$gid --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp"
printf 'Installing UU API dependencies (network on)...\n' >&2
# shellcheck disable=SC2086
docker run $common $platform_flag -v "$volume:/work" -v "$work/uu-src:/uu-src:ro" "$tag" prepare

printf 'Assessing %s (network off)...\n' "$uu_commit" >&2
rc=0
# --memory/--cpus/--pids-limit replace the 16 GB, 400% CPU and 4096-task limits of test-sandbox.
# Docker refuses a --cpus value above the CPUs it has, so use the smaller of 4 and what the Docker VM offers.
cpus=$(docker info --format '{{.NCPU}}' 2> /dev/null || true)
case "$cpus" in ''|*[!0-9]*|0) cpus=4 ;; esac
[ "$cpus" -gt 4 ] && cpus=4
# shellcheck disable=SC2086
docker run $common $platform_flag --network none --memory 16g --memory-swap 16g --cpus "$cpus" --pids-limit 4096 --shm-size 512m \
  -e UU_ACCOUNT_DATA_ACCESS_CHECK=1 -e "UU_ASSESS_TIMEOUT=$timeout_s" \
  -v "$volume:/work" -v "$out:/out" -v "$diag:/diag" "$tag" assess || rc=$?

printf '\nExit code %s (0 all rules pass, 1 a rule failed, 2 incomplete with no Fail, 64 setup error, 70 no report).\n' "$rc" >&2
if [ -s "$out/uu-api.report.md" ]; then
  sed -n '/^Verdict:/p;/^Record passes:/p;/^client:/p' "$out/uu-api.report.md" | head -3 >&2
  printf 'Report: %s/uu-api.report.md\n' "$out" >&2
fi
exit "$rc"
