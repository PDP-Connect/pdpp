#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Assess UU API (vana-com/uu-api) in the PDPP client role, once, in one sandbox.
#
# One command: verify the pinned checkout, then inside `TEST_SANDBOX_DISABLE=0 TEST_SANDBOX_PG_UNSAFE_HOST=0 TEST_SANDBOX_REQUIRE=1 "$sandbox" --net none --pg 18`: migrate a
# disposable Postgres, boot UU API (`next dev`, fake auth, no hosted secrets), run the client
# cases against the suite's own peer through the CLI, write the report, stop the server. Nothing outlives the run: the
# server's PID lives in a shell variable and the EXIT trap kills exactly that child.
#
#   UU_API_REF=<uu-api checkout at the pin> scripts/uu-api-target.sh run --out <dir>
#
# Needs no network at run time (dependencies are installed in the checkout beforehand) and no Stripe, Privy,
# Neon, Doppler or Amplitude secret: a record read in test mode needs none of them.
set -euo pipefail
umask 077

PIN=c421ab74354f40440320d55b89600fffb7873679
here=$(cd "$(dirname "$0")/.." && pwd)
sandbox="$here/../../scripts/test-sandbox/test-sandbox"

invalid() { printf '%s\n' "$1" >&2; exit 64; }

if [[ "${1:-}" == inner ]]; then
  # Check before touching the output, generating keys, or starting a service.
  if [[ -z "${UU_PARENT_NETNS:-}" ]] ||
    ! inner_netns=$(readlink /proc/self/ns/net 2>/dev/null) ||
    [[ -z "$inner_netns" || "$inner_netns" == "$UU_PARENT_NETNS" ]]; then
    invalid 'The inner entrypoint requires the isolated network namespace; use the run command.'
  fi
  [[ -n "${UU_API_REF:-}" && -n "${UU_OUT:-}" && -n "${UU_TARGET_COMMIT:-}" ]] ||
    invalid 'Missing sandbox inputs; use the run command.'
  export NEXT_TELEMETRY_DISABLED=1 NODE_ENV=development
  export PGDATABASE=postgres
  export DATABASE_URL_UNPOOLED=$DATABASE_URL
  export APP_KEY_ENCRYPTION_KEY=$(node -p 'require("crypto").randomBytes(32).toString("base64")')
  export AUTH_MODE=fake AUTH_FAKE_SECRET=$(node -p 'require("crypto").randomBytes(32).toString("base64url")')
  export PDPP_ALLOW_LOCAL=true VANA_MOKSHA_PLATFORM_PRIVATE_KEY= VANA_MAINNET_PLATFORM_PRIVATE_KEY=
  port=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
  uu_pid=
  cleanup() { if [[ -n "$uu_pid" ]]; then kill -TERM "$uu_pid" 2>/dev/null || true; wait "$uu_pid" 2>/dev/null || true; fi; }
  trap cleanup EXIT
  mkdir -p "$UU_OUT"
  cd "$UU_API_REF"
  [[ "$(git rev-parse HEAD)" == "$UU_TARGET_COMMIT" && -z "$(git status --porcelain)" ]] || exit 64
  node --input-type=module -e '
    import pg from "pg"; import { drizzle } from "drizzle-orm/node-postgres"; import { migrate } from "drizzle-orm/node-postgres/migrator";
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL }); await client.connect();
    await migrate(drizzle(client), { migrationsFolder: "drizzle" }); await client.end();' > "$UU_OUT/migrate.log" 2>&1
  ./node_modules/.bin/next dev --webpack --hostname 127.0.0.1 --port "$port" > "$UU_OUT/uu-api.log" 2>&1 &
  uu_pid=$!
  for _ in $(seq 1 120); do
    if curl --silent --fail --max-time 5 "http://127.0.0.1:$port/app/api/health" > /dev/null; then break; fi
    kill -0 "$uu_pid"
    sleep 1
  done
  curl --silent --fail --max-time 5 "http://127.0.0.1:$port/app/api/health" > /dev/null
  # Compile the record route before the first timed read.
  curl --silent --max-time 300 "http://127.0.0.1:$port/app/api/v1/connections/none/records/none" > /dev/null || true
  cd "$here"
  # The suite's own run path: `--target` loads src/targets/uu-api-target.ts, which reads the environment below.
  # One run assesses and writes the four-outcome report; a Fail or an unverified duty is a result, not a script error.
  rc=0
  UU_BASE_URL="http://127.0.0.1:$port" UU_COMMIT=$UU_TARGET_COMMIT UU_ENC_KEY=$APP_KEY_ENCRYPTION_KEY \
    node --import tsx src/cli.ts --target src/targets/uu-api-target.ts --quiet \
      --assessment-json "$UU_OUT/uu-api.report.json" --assessment-markdown "$UU_OUT/uu-api.report.md" || rc=$?
  [[ -s "$UU_OUT/uu-api.report.json" ]] || exit 70
  case "$rc" in 0|1|2) exit "$rc" ;; *) exit 70 ;; esac
fi

if [[ "${1:-}" != run ]]; then
  printf 'Usage: %s run --uu-checkout DIR --out DIR [--allow-unpinned] (reference: %s)\n' "$0" "$PIN" >&2
  exit 64
fi
shift
out=
allow_unpinned=false
while (( $# )); do
  case "$1" in
    --uu-checkout|--out)
      if [[ $# -lt 2 || -z "$2" || "$2" == --* ]]; then
        printf 'Option %s requires a directory.\n' "$1" >&2; exit 64
      fi
      if [[ "$1" == --uu-checkout ]]; then UU_API_REF=$2; else out=$2; fi
      shift 2 ;;
    --allow-unpinned) allow_unpinned=true; shift ;;
    *) printf 'Unsupported option: %s\n' "$1" >&2; exit 64 ;;
  esac
done
if [[ -z "${UU_API_REF:-}" || -z "$out" || ! -d "$UU_API_REF" ]]; then
  printf 'Pass --uu-checkout pointing to an existing Git checkout and --out DIR.\n' >&2
  exit 64
fi
if [[ ! -x "$sandbox" ]]; then
  printf 'The vendored test-sandbox is missing or not executable; use a complete PDPP checkout.\n' >&2
  exit 64
fi
if [[ -n "${UU_NODE_BIN:-}" ]]; then export PATH="$UU_NODE_BIN:$PATH"; fi
for tool in git curl node python3 readlink; do
  command -v "$tool" >/dev/null 2>&1 || invalid "Missing prerequisite: $tool."
done
node -e 'process.exit(process.versions.node.split(".")[0] === "24" ? 0 : 1)' >/dev/null 2>&1 ||
  invalid 'Missing prerequisite: Node.js 24.'
python3 -c 'import sys; sys.exit(sys.version_info.major != 3)' >/dev/null 2>&1 ||
  invalid 'Missing prerequisite: Python 3.'
UU_PARENT_NETNS=$(readlink /proc/self/ns/net 2>/dev/null) ||
  invalid 'Missing prerequisite: readable Linux network namespace.'
[[ -n "$UU_PARENT_NETNS" ]] || invalid 'Missing prerequisite: readable Linux network namespace.'
export UU_PARENT_NETNS
UU_API_REF=$(cd "$UU_API_REF" && pwd)
if ! target_commit=$(git -C "$UU_API_REF" rev-parse --verify HEAD 2>/dev/null); then
  printf 'The UU API checkout must have a Git commit.\n' >&2
  exit 64
fi
target_status=$(git -C "$UU_API_REF" status --porcelain 2>/dev/null) || invalid 'Could not check the UU API checkout status.'
if [[ -n "$target_status" ]]; then
  printf 'Expected a clean UU API checkout.\n' >&2
  exit 64
fi
is_reference=false
if [[ "$target_commit" == "$PIN" ]]; then
  is_reference=true
elif [[ "$allow_unpinned" != true ]]; then
  printf 'Expected reference %s. Use --allow-unpinned to assess a different clean commit.\n' "$PIN" >&2
  exit 64
fi
if ! mkdir -p -- "$out" 2>/dev/null || [[ ! -d "$out" || ! -w "$out" ]]; then
  invalid 'Output path must be a writable directory.'
fi
UU_OUT=$(cd "$out" && pwd) || invalid 'Output path must be a writable directory.'
export UU_API_REF UU_OUT
export UU_TARGET_COMMIT=$target_commit
if [[ -n "$(ls -A "$UU_OUT")" ]]; then printf 'Output directory must be empty.\n' >&2; exit 64; fi
cd "$here"
suite_commit=$(git rev-parse --verify HEAD 2>/dev/null) || invalid 'The PDPP suite checkout must have a Git commit.'
suite_status=$(git status --porcelain 2>/dev/null) || invalid 'Could not check the PDPP suite checkout status.'
if [[ -n "$suite_status" ]]; then
  printf 'Expected a clean PDPP suite checkout for reproducible provenance.\n' >&2
  exit 64
fi
[[ -x "$UU_API_REF/node_modules/.bin/next" ]] ||
  invalid 'Missing prerequisite: installed UU API dependencies (next).'
(cd "$UU_API_REF" && node -e 'require.resolve("pg");require.resolve("drizzle-orm/node-postgres/migrator")') >/dev/null 2>&1 ||
  invalid 'Missing prerequisite: installed UU API dependencies (pg and drizzle-orm).'
node -e 'require.resolve("tsx");require.resolve("pg")' >/dev/null 2>&1 ||
  invalid 'Missing prerequisite: installed PDPP suite dependencies (tsx and pg).'
printf '{"schema_version":1,"target":"vana-com/uu-api","target_role":"client","target_commit":"%s","reference_commit":"%s","reference_pin":%s,"suite_commit":"%s","target_dirty":false,"suite_dirty":false,"command":"uu-api-target.sh run"}\n' \
  "$target_commit" "$PIN" "$is_reference" "$suite_commit" > "$UU_OUT/uu-api.provenance.json"
rc=0
TEST_SANDBOX_DISABLE=0 TEST_SANDBOX_PG_UNSAFE_HOST=0 TEST_SANDBOX_REQUIRE=1 "$sandbox" --net none --pg 18 --mem 16G --timeout 1500 --receipt "$UU_OUT/sandbox-receipt.json" -- bash "$0" inner || rc=$?
[[ "$rc" != 64 ]] || exit 64
[[ -s "$UU_OUT/uu-api.report.json" ]] || exit 70
case "$rc" in 0|1|2) exit "$rc" ;; *) exit 70 ;; esac
