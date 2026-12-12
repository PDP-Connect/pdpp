#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Run the suite's self-test with one command from a clean clone of this repository.
# The self-test drives every case against the suite's own fault-free stand-ins
# (`--target self-test`). It shows the cases and oracles working end to end and
# makes no claim about any deployed implementation; its report says so.
#
#   bash packages/conformance-suite/scripts/assess-self-test.sh --out <absolute dir outside the checkout> [--target self-test|self-test-client]
#
# `--target self-test-client` runs the client duties against the suite's own reference client
# instead; compare it with targets/self-test-client.expected.json. `--target self-test-client-faulty`
# runs the same client with every seeded fault on; compare it with targets/self-test-client-faulty.expected.json.
#
# The command installs the workspace dependencies from the lockfile (network needed
# on a cold store; a warm store takes seconds), runs the suite from its package
# directory, and writes report.json, report.md, requirements.json, assessment.json
# and assessment.md into --out. Its exit code is the suite's: 0 complete pass,
# 1 observed failure or unrunnable report, 2 incomplete evidence. Exit 70 means the
# script could not produce all five files. Exit 64 means a usage error.
#
# CI compares the run with targets/self-test.expected.json:
#   node --import tsx scripts/check-expectations.ts <out> targets/self-test.expected.json
set -euo pipefail
umask 077

die() {
  printf 'assess-self-test: %s\n' "$1" >&2
  exit "${2:-64}"
}

here=$(cd "$(dirname "$0")/.." && pwd)
root=$(cd "$here/../.." && pwd -P)
out=""
target="self-test"
while [ $# -gt 0 ]; do
  case "$1" in
    --out)
      [ $# -ge 2 ] && [ -n "$2" ] || die "--out needs a directory"
      out="$2"
      shift 2
      ;;
    --target)
      [ $# -ge 2 ] || die "--target needs self-test or self-test-client"
      case "$2" in self-test | self-test-client | self-test-client-faulty | self-test-client-faulty:*) target="$2" ;; *) die "--target must be self-test, self-test-client or self-test-client-faulty[:family-or-defect]" ;; esac
      shift 2
      ;;
    -h | --help)
      printf 'usage: %s --out DIR [--target self-test|self-test-client]\n' "$0"
      exit 0
      ;;
    *) die "unknown option: $1" ;;
  esac
done
[ -n "$out" ] || die "usage: $0 --out DIR (use an absolute directory outside this checkout)"

out=$(realpath -m -- "$out")
case "$out/" in
  "$root/"*) die "--out must be outside the checkout ($root) so the run cannot dirty it" ;;
esac
mkdir -p -- "$out"

# Remove only the files this script writes, so a previous run's report cannot pass
# for this run's when this run fails before writing its own.
for f in report.json report.md requirements.json assessment.json assessment.md; do
  rm -f -- "$out/$f"
done

printf 'assess-self-test: installing workspace dependencies from the lockfile\n' >&2
(cd "$root" && pnpm install --frozen-lockfile) ||
  die "pnpm install --frozen-lockfile failed; see the output above" 70

rc=0
(
  cd "$here"
  node --import tsx src/cli.ts --target "$target" \
    --json "$out/report.json" --markdown "$out/report.md" \
    --requirements-json "$out/requirements.json" \
    --assessment-json "$out/assessment.json" --assessment-markdown "$out/assessment.md"
) || rc=$?

for f in report.json report.md requirements.json assessment.json assessment.md; do
  [ -s "$out/$f" ] || die "the suite did not write $out/$f (suite exit $rc)" 70
done

printf 'assess-self-test: reports in %s (suite exit %s: 0 complete pass, 1 failure, 2 incomplete evidence)\n' "$out" "$rc" >&2
exit "$rc"
