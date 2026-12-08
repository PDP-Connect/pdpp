#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Assess UU API (vana-com/uu-api) in the PDPP client role, once, in one sandbox.
#
# One command: verify the pinned checkout, then inside `test-sandbox --net none --pg 18`: migrate a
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

if [[ "${1:-}" == inner ]]; then
  : "${UU_API_REF:?}" "${UU_OUT:?}" "${UU_TARGET_COMMIT:?}" "${UU_DIAGNOSTICS:?}" "${DATABASE_URL:?}"
  # UU API's pin runs on Node 24.22.1 (the earlier assessment's runtime); set UU_NODE_BIN to use another.
  if [[ -n "${UU_NODE_BIN:-}" ]]; then export PATH="$UU_NODE_BIN:$PATH"; fi
  export NEXT_TELEMETRY_DISABLED=1 NODE_ENV=development
  export PGDATABASE=postgres
  export DATABASE_URL_UNPOOLED=$DATABASE_URL
  export APP_KEY_ENCRYPTION_KEY=$(node -p 'require("crypto").randomBytes(32).toString("base64")')
  export AUTH_MODE=fake AUTH_FAKE_SECRET=$(node -p 'require("crypto").randomBytes(32).toString("base64url")')
  export PDPP_ALLOW_LOCAL=true VANA_MOKSHA_PLATFORM_PRIVATE_KEY= VANA_MAINNET_PLATFORM_PRIVATE_KEY=
  # The suite's fixture source as UU API's test catalog names it (docs/targets/uu-api.md); the suite reads the same value.
  export UU_PDPP_TEST_CATALOG_SOURCE='[{"name":"Fixture","source":"fixture","sourceUri":"https://fixture.invalid/source","streams":[{"fields":["id","title","target"],"name":"fixture_stream"},{"fields":["id","title"],"name":"other_stream"},{"fields":["id"],"name":"media"}]},{"name":"Second fixture","source":"fixture-two","sourceUri":"https://fixture.invalid/shared-source","streams":[{"fields":["id","title"],"name":"fixture_stream"},{"fields":["id"],"name":"second_stream"}]}]'
  pick_loopback_port() {
    node --input-type=module -e '
      import { createServer } from "node:net";
      import { pathToFileURL } from "node:url";
      const { listenLoopback, closeLoopback } = await import(pathToFileURL(process.argv[1]).href);
      const server = createServer();
      const { port } = await listenLoopback(server);
      await closeLoopback(server);
      console.log(port);
    ' "$here/src/harness/loopback.ts"
  }
  port=$(pick_loopback_port)
  # The suite's Account-shaped peer listens here, in the suite process started below. UU API reads its Account origin
  # from the environment at start, so set it only for this boot. Each app uses its own public client metadata.
  peer_port=$(pick_loopback_port)
  uu_pid=
  cleanup() { if [[ -n "$uu_pid" ]]; then kill -TERM "$uu_pid" 2>/dev/null || true; wait "$uu_pid" 2>/dev/null || true; fi; }
  trap cleanup EXIT
  mkdir -p "$UU_OUT"
  cd "$UU_API_REF"
  [[ "$(git rev-parse HEAD)" == "$UU_TARGET_COMMIT" && -z "$(git status --porcelain)" ]] || exit 64
  node --input-type=module -e '
    import pg from "pg"; import { drizzle } from "drizzle-orm/node-postgres"; import { migrate } from "drizzle-orm/node-postgres/migrator";
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL }); await client.connect();
    await migrate(drizzle(client), { migrationsFolder: "drizzle" }); await client.end();' > "$UU_DIAGNOSTICS/migrate.log" 2>&1
  UU_WIRE_CAPTURE="$UU_DIAGNOSTICS/uu-wire.jsonl" NODE_OPTIONS="--import=$here/src/targets/uu-api-wire-capture-entry.ts" \
    VANA_MOKSHA_ACCOUNT_ORIGIN="http://127.0.0.1:$peer_port" \
    ./node_modules/.bin/next dev --webpack --hostname 127.0.0.1 --port "$port" > "$UU_DIAGNOSTICS/uu-api.log" 2>&1 &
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
    UU_CLIENT_METADATA=1 UU_SYNTHETIC_PG_OBSERVER=1 UU_ACCOUNT_PEER_PORT=$peer_port node --import tsx src/cli.ts --target src/targets/uu-api-target.ts --quiet \
      --assessment-json "$UU_OUT/uu-api.report.json" --assessment-markdown "$UU_OUT/uu-api.report.md" || rc=$?
  # Count the same-day test sessions as UU's per-account admission check.
  psql -X -q -A -t -v ON_ERROR_STOP=1 > "$UU_DIAGNOSTICS/session-counts.json" <<'SQL' || true
WITH by_account AS (
  SELECT count(*) AS sessions
  FROM connect_sessions JOIN apps ON apps.id = connect_sessions.app_id
  WHERE connect_sessions.mode = 'test' AND connect_sessions.created_at >= date_trunc('day', now(), 'UTC')
  GROUP BY apps.account_id
)
SELECT json_build_object('accounts_with_sessions', count(*), 'sessions', coalesce(sum(sessions), 0),
                         'max_per_account', coalesce(max(sessions), 0))
FROM by_account;
SQL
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
    --uu-checkout) UU_API_REF=${2:?}; shift 2 ;;
    --allow-unpinned) allow_unpinned=true; shift ;;
    --out) out=${2:?}; shift 2 ;;
    *) printf 'Unsupported option: %s\n' "$1" >&2; exit 64 ;;
  esac
done
if [[ -z "${UU_API_REF:-}" || -z "$out" || ! -d "$UU_API_REF" ]]; then
  printf 'Pass --uu-checkout pointing to an existing Git checkout and --out DIR.\n' >&2
  exit 64
fi
UU_API_REF=$(cd "$UU_API_REF" && pwd)
if ! target_commit=$(git -C "$UU_API_REF" rev-parse --verify HEAD 2>/dev/null); then
  printf 'The UU API checkout must have a Git commit.\n' >&2
  exit 64
fi
if [[ -n "$(git -C "$UU_API_REF" status --porcelain)" ]]; then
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
mkdir -p "$out"
UU_OUT=$(cd "$out" && pwd)
if [[ -n "$(ls -A "$UU_OUT")" ]]; then printf 'Output directory must be empty.\n' >&2; exit 64; fi
cd "$here"
container=false
[[ "${UU_SANDBOX_MODE:-}" == container ]] && container=true
if [[ "$container" == true ]]; then
  # The image is built from `git archive HEAD` of a clean checkout and carries no .git: the commit is a build argument.
  suite_commit=${UU_SUITE_COMMIT:-}
  [[ "$suite_commit" =~ ^[0-9a-f]{40}$ ]] || { printf 'The image records no suite commit.\n' >&2; exit 64; }
else
  suite_commit=$(git rev-parse --verify HEAD)
  if [[ -n "$(git status --porcelain)" ]]; then
    printf 'Expected a clean PDPP suite checkout for reproducible provenance.\n' >&2
    exit 64
  fi
fi
# Treat provenance as the completion marker. A process error or partial report
# must not leave handoff files looking ready. Leave diagnostic logs/receipt private.
committed=false
marker=
cleanup_handoff() {
  if [[ "$committed" != true ]]; then
    rm -f -- "$UU_OUT/uu-api.report.json" "$UU_OUT/uu-api.report.md" "$UU_OUT/uu-api.provenance.json"
    [[ -z "$marker" ]] || rm -f -- "$marker"
  fi
}
trap cleanup_handoff EXIT
# Raw logs and the receipt are not part of the report handoff.
if [[ "$container" == true ]]; then
  diagnostics=$(mktemp -d "${UU_DIAGNOSTICS_ROOT:-/diag}/.uu-api-diagnostics.XXXXXX") || exit 70
else
  diagnostics=$(mktemp -d "$(dirname -- "$UU_OUT")/.uu-api-diagnostics.XXXXXX") || exit 70
fi
mkdir -- "$diagnostics/home"
printf 'Private UU API diagnostics (not part of the handoff): %s\n' "$diagnostics" >&2
if [[ "$container" != true ]]; then sandbox=$(command -v test-sandbox) || exit 70; fi
rc=0
account_probe=head
if [[ "${UU_ACCOUNT_DATA_ACCESS_CHECK:-0}" == 1 ]]; then
  account_probe=data_access_advertisement
fi
if [[ "$container" == true ]]; then
  # The container is the sandbox: scripts/uu-api-container-confine.sh refuses to go on unless it has no network,
  # then starts the disposable PostgreSQL and runs `inner` under a timeout. See docs/targets/uu-api.md.
  env -i PATH="$PATH" HOME="$diagnostics/home" LANG=C \
    UU_API_REF="$UU_API_REF" UU_OUT="$UU_OUT" UU_TARGET_COMMIT="$target_commit" \
    UU_DIAGNOSTICS="$diagnostics" UU_NODE_BIN="${UU_NODE_BIN:-}" \
    UU_ACCOUNT_DATA_ACCESS_CHECK="${UU_ACCOUNT_DATA_ACCESS_CHECK:-0}" \
    bash "$here/scripts/uu-api-container-confine.sh" "$here/scripts/uu-api-target.sh" || rc=$?
else
env -i PATH="$PATH" HOME="$diagnostics/home" LANG=C \
  XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" \
  TEST_SANDBOX_REQUIRE=1 UU_API_REF="$UU_API_REF" UU_OUT="$UU_OUT" UU_TARGET_COMMIT="$target_commit" \
  UU_DIAGNOSTICS="$diagnostics" UU_NODE_BIN="${UU_NODE_BIN:-}" \
  UU_ACCOUNT_DATA_ACCESS_CHECK="${UU_ACCOUNT_DATA_ACCESS_CHECK:-0}" \
  "$sandbox" --net none --pg 18 --mem 16G --timeout 1500 --receipt "$diagnostics/sandbox-receipt.json" -- \
  bash -c 'unset XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS; exec bash "$1" inner' _ "$here/scripts/uu-api-target.sh" || rc=$?
fi
case "$rc" in 0|1|2) ;; 64) exit 64 ;; *) exit 70 ;; esac
[[ -s "$UU_OUT/uu-api.report.json" && -s "$UU_OUT/uu-api.report.md" ]] || exit 70
marker=$(mktemp "$UU_OUT/.uu-api.provenance.XXXXXX") || exit 70
printf '{"schema_version":1,"target":"vana-com/uu-api","target_role":"client","target_commit":"%s","reference_commit":"%s","reference_pin":%s,"suite_commit":"%s","target_dirty":false,"suite_dirty":false,"account_metadata_probe":"%s","command":"uu-api-target.sh run","assessment_exit_code":%s}\n' \
  "$target_commit" "$PIN" "$is_reference" "$suite_commit" "$account_probe" "$rc" > "$marker" || exit 70
mv -- "$marker" "$UU_OUT/uu-api.provenance.json" || exit 70
committed=true
exit "$rc"
