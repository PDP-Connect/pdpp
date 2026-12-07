#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Bring up the PDP-Connect reference implementation's real AS + RS as a
# conformance target, seed it, run the suite, and tear it back down.
#
# Why this exists: the first attempt to run the suite against the reference
# implementation was a sequence of ad-hoc symlinks and fixed sleeps that nobody
# — including its author — could reproduce. This script is the reproducible
# form: one supervised lifecycle per run.
#
# Lifecycle safety. `run` is the only way to start a server, and it owns the
# whole lifecycle:
#   - the server is a direct child of this script. Its PID lives in a shell
#     variable, never in a file, so no stale PID can be signalled later;
#   - the EXIT/INT/TERM/HUP trap stops exactly that child (and reaps it);
#   - where `setpriv` exists the kernel also stops the child if this script is
#     SIGKILLed (PDEATHSIG), so even an unhandled kill leaves no server behind;
#   - every run gets its own state directory (mktemp under the state root) with
#     a lock held for the run, so two runs cannot share a database or a log;
#   - ports are chosen per run (free ports unless PDPP_REF_AS_PORT/RS_PORT are
#     set), refused if already in use, and the SAME ports go into the target
#     config generated for the suite, so the suite tests the server it booted.
# Nothing here matches process names: `pkill -f tsx` twice took out the
# caller's own shell during development.
#
# The committed targets/reference-implementation.json is a template: `run`
# never edits it, it writes a per-run copy with the resolved URLs and the
# actual data-connect version.
#
# Usage:
#   reference-target.sh run [--out DIR] [--case ID] [--match-report FILE]
#                               # ONE command: install if needed (network), then
#                               # boot -> seed -> suite -> stop inside one
#                               # `test-sandbox --net none` invocation; writes
#                               # requirements.json, report.json, report.md,
#                               # target.json, server.log and (sandboxed)
#                               # sandbox-receipt.json to DIR; exits with the
#                               # suite's exit code
#   reference-target.sh install # install + build the checkout (needs network);
#                               # rebuilds when the checkout's HEAD differs from
#                               # the last build
#
# There is deliberately no standalone `up`/`stop`/`status`/`seed`: a server
# that outlives its run is the hazard this design removes.
#
# Environment:
#   PDPP_DC_REF          data-connect checkout to run from (required)
#   PDPP_DC_PIN          data-connect commit this target is known to work with
#                        (default below; refused at another HEAD unless
#                        PDPP_DC_ALLOW_UNPINNED=1, and then the report's target
#                        version says UNPINNED and names the actual commit)
#   PDPP_CONF_OUT        output dir for `run` (default: a fresh ./conformance-ri-out/run.XXXXXX
#                        per run; a named dir is locked for the run and only the files
#                        a run writes are cleared from it)
#   PDPP_REF_AS_PORT     authorization server port   (default: a free port)
#   PDPP_REF_RS_PORT     resource server port        (default: a free port)
#   PDPP_REF_STATE_DIR   state root for per-run dirs (default ~/.tmp/pdpp-ref-target)

set -euo pipefail
# Target diagnostics and server logs can include credentials or record contents.
umask 077

STATE_ROOT="${PDPP_REF_STATE_DIR:-$HOME/.tmp/pdpp-ref-target}"
# The data-connect commit this target is known to work with. Keep in step with
# `targetVersion` in targets/reference-implementation.json.
PDPP_DC_PIN="${PDPP_DC_PIN:-59a3fb480e7f3e2d68d46b1e4ee2cb23d505d113}"
SCRIPT_PATH="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
PACKAGE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILT_SHA_FILE_REL="node_modules/.pdpp-conformance-built-sha"

# Set by `_run-inner` once the run directory and ports exist.
RUN_DIR=""
AS_PORT=""
RS_PORT=""
SERVER_PID=""
SERVER_START=""
OUT_DIR=""
SUITE_PID=""
SUITE_START=""
GUARD=()
LOG_FILE=""
DB_FILE=""
REGISTERED_GITHUB_MANIFEST=""

# Credentials the suite's target config must match. Fixed here rather than
# generated so a run is repeatable: the reference AS otherwise invents
# introspection credentials at boot, which no external caller can then present.
DCR_TOKEN="conformance-dcr-token"
INTROSPECT_CLIENT_ID="conformance-rs"
INTROSPECT_CLIENT_SECRET="conformance-rs-secret"

SUBJECT_ID="subject_conformance"
CONNECTOR_ID="https://registry.pdpp.dev/connectors/github"
READY_TIMEOUT_SECONDS=180

log() { printf '[reference-target] %s\n' "$*" >&2; }

die() {
  log "ERROR: $*"
  exit 1
}

require_checkout() {
  [ -n "${PDPP_DC_REF:-}" ] || die "PDPP_DC_REF must point at a data-connect checkout."
  [ -d "$PDPP_DC_REF/reference-implementation" ] ||
    die "$PDPP_DC_REF has no reference-implementation directory."
}

checkout_head() {
  git -C "$PDPP_DC_REF" rev-parse HEAD 2>/dev/null ||
    die "$PDPP_DC_REF is not a git checkout, so its commit cannot be compared with the pin $PDPP_DC_PIN."
}

# "dirty" when tracked files differ from HEAD or untracked, non-ignored files
# exist; build output (node_modules, dist) is gitignored and does not count.
# A git status that fails (unreadable checkout) is dirty, never clean: a
# failed status yields empty stdout, which must not read as "nothing changed".
checkout_dirty() {
  local status
  status=$(git -C "$PDPP_DC_REF" status --porcelain 2>/dev/null) || return 0
  [ -n "$status" ]
}

# The suite's expectations (seed shape, device flow, bootstrap sentinel) were
# verified against one data-connect commit. Another HEAD may still work, but a
# result from it says nothing about the pinned target, so refuse by default.
check_pin() {
  local head
  head=$(checkout_head)
  case "$head" in
    "$PDPP_DC_PIN"*) ;;
    *)
      if [ "${PDPP_DC_ALLOW_UNPINNED:-}" = 1 ]; then
        log "WARNING: $PDPP_DC_REF is at $head, not the pinned $PDPP_DC_PIN; the report will say UNPINNED."
      else
        die "$PDPP_DC_REF is at $head, not the pinned $PDPP_DC_PIN (PDPP_DC_PIN). Check out the pin, or set PDPP_DC_ALLOW_UNPINNED=1 to run anyway."
      fi
      ;;
  esac
  if checkout_dirty; then
    log "WARNING: $PDPP_DC_REF has uncommitted changes; the report will say +dirty."
  fi
}

# What the report calls the implementation under test: the ACTUAL commit, never
# the pin. The pinned, clean form matches targetVersion in the committed config.
actual_target_version() {
  local head label
  head=$(checkout_head)
  label="data-connect@$head reference-implementation"
  case "$head" in
    "$PDPP_DC_PIN"*) ;;
    *) label="$label (UNPINNED override; pin is ${PDPP_DC_PIN:0:10})" ;;
  esac
  if checkout_dirty; then
    label="$label +dirty"
  fi
  printf '%s' "$label"
}

# The vendored packages the server imports at runtime, as "directory|output":
# the build output that must exist, relative to the checkout, for the build to
# count. A package directory that is absent (older checkouts) requires nothing.
VENDORED_BUILDS=(
  "packages/connector-protocol|packages/connector-protocol/dist/index.js"
  "packages/collector-runtime|packages/collector-runtime/dist/index.js"
  "reference-implementation/vendor/read-core|reference-implementation/vendor/read-core/dist/index.js"
  "reference-implementation/vendor/cli|reference-implementation/vendor/cli/dist/src/index.js"
  "reference-implementation/vendor/mcp-server|reference-implementation/vendor/mcp-server/dist/src/server.js"
)

# Succeeds when every required build output is present and non-empty.
build_outputs_present() {
  local entry dir output
  for entry in "${VENDORED_BUILDS[@]}"; do
    dir="${entry%%|*}"
    output="${entry##*|}"
    [ -d "$PDPP_DC_REF/$dir" ] || continue
    [ -s "$PDPP_DC_REF/$output" ] || return 1
  done
}

# Bind all vendored dist files (including dynamically imported chunks), not
# just the entrypoints or the saved revision. Use checkout-relative paths.
build_cache_identity() (
  cd "$PDPP_DC_REF" || return 1
  local entry dir irregular digest head
  local -a trees=()
  head=$(checkout_head) || return 1
  for entry in "${VENDORED_BUILDS[@]}"; do
    dir="${entry%%|*}"
    [ -d "$dir" ] || continue
    [ ! -L "$dir" ] && [ ! -L "$dir/dist" ] && [ -d "$dir/dist" ] || return 1
    irregular=$(find "$dir/dist" ! -type d ! -type f -print -quit) || return 1
    [ -z "$irregular" ] || return 1
    trees+=("$dir/dist")
  done
  digest=$(
    if [ "${#trees[@]}" -gt 0 ]; then
      find "${trees[@]}" -type f -print0 || return 1
    fi | LC_ALL=C sort -z | xargs -0 -r sha256sum -z -- | sha256sum
  ) || return 1
  printf '%s %s\n' "$head" "${digest%% *}"
)

# A dirty checkout is never reusable, and a revision-only stamp is stale.
is_installed() {
  local identity
  [ -d "$PDPP_DC_REF/node_modules" ] && build_outputs_present && ! checkout_dirty || return 1
  identity=$(build_cache_identity) || return 1
  [ "$(cat "$PDPP_DC_REF/$BUILT_SHA_FILE_REL" 2>/dev/null || true)" = "$identity" ]
}

# Succeeds when nothing listens on 127.0.0.1:$1.
port_is_free() {
  python3 -c 'import socket,sys
s=socket.socket(); 
try:
    s.bind(("127.0.0.1", int(sys.argv[1])))
except OSError:
    sys.exit(1)' "$1"
}

free_port() {
  python3 -c 'import socket
s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'
}

# Process identity. A bare PID is not an identity: once a child exits and is
# reaped (bash reaps on SIGCHLD, before any explicit `wait`), the kernel may hand
# the number to an unrelated process, and signalling it would hit a stranger. The
# kernel's per-process start time (field 22 of /proc/<pid>/stat, in clock ticks
# since boot) does not change across exec and differs for any later process that
# reuses the PID, so it is recorded at spawn and re-checked before every signal.
#
# Prints the start time of a LIVE (non-zombie) process; fails when there is none.
proc_start_time() {
  local stat rest
  stat=$(cat "/proc/$1/stat" 2>/dev/null) || return 1
  # comm (field 2) may contain spaces and parentheses: cut at the LAST ") ".
  rest="${stat##*) }"
  # shellcheck disable=SC2086
  set -- $rest
  [ "$1" != "Z" ] && [ "$1" != "X" ] || return 1
  printf '%s' "${20}"
}

# Succeeds only when PID $1 is still the process whose start time is $2.
owned_alive() {
  local current
  [ -n "$1" ] && [ -n "$2" ] || return 1
  current=$(proc_start_time "$1") || return 1
  [ "$current" = "$2" ]
}

# Poll until the AS answers its RFC 8414 metadata, or the budget runs out.
# Polling rather than sleeping: boot time varies with cold caches and machine
# load, so a fixed sleep is either wasteful or flaky, and it reports nothing
# useful when it fails. The owned child must still be alive, so an answer from
# some OTHER server that holds the port is never mistaken for ours.
wait_until_ready() {
  local deadline=$((SECONDS + READY_TIMEOUT_SECONDS))
  while [ "$SECONDS" -lt "$deadline" ]; do
    if ! owned_alive "$SERVER_PID" "$SERVER_START"; then
      log "server process exited during startup; last log lines:"
      tail -20 "$LOG_FILE" >&2 || true
      return 1
    fi
    if curl -fsS -o /dev/null --max-time 3 \
      "http://127.0.0.1:$AS_PORT/.well-known/oauth-authorization-server" 2>/dev/null; then
      log "ready after ~$((SECONDS))s (AS :$AS_PORT, RS :$RS_PORT)"
      return 0
    fi
    sleep 2
  done
  log "not ready within ${READY_TIMEOUT_SECONDS}s; last log lines:"
  tail -20 "$LOG_FILE" >&2 || true
  return 1
}

cmd_install() {
  require_checkout
  check_pin
  mkdir -p "$STATE_ROOT"
  # The suite runs from this repository (`node --import tsx src/cli.ts`) inside the
  # sandbox, which has no network. Its workspace dependencies (tsx, the @pdpp/* links)
  # must already be installed here, or the suite phase cannot start.
  (cd "$PACKAGE_DIR/../.." && pnpm install --frozen-lockfile) ||
    die "pnpm install --frozen-lockfile failed in the pdpp checkout; the suite cannot run without its workspace dependencies."
  # Two installs into one checkout would interleave npm and builds, so they
  # queue on a lock. The subshell scopes it: the lock is released when the
  # install ends, not held for the rest of a run (which would serialize runs).
  (
    exec 8>"$STATE_ROOT/install.lock"
    flock 8
    install_locked
  )
}

install_locked() {
  if is_installed; then
    log "checkout already built from $(checkout_head)"
    return 0
  fi
  rm -f "$PDPP_DC_REF/$BUILT_SHA_FILE_REL"
  # The checkout is an npm workspace (`workspaces` in package.json, no
  # pnpm-workspace.yaml), so npm is the correct installer: pnpm 10 ignores that
  # declaration and leaves the vendored @pdpp/* packages unlinked.
  #
  # `--allow-git=root` is required because one dependency is a pinned git+ssh
  # reference. npm's default `allow-git=none` is a local POLICY setting, not a
  # network restriction — the registry is reachable either way. The flag is
  # scoped to root (direct dependencies of this project) rather than blanket,
  # so a transitive git dependency introduced later still has to be reviewed.
  # Two phases on purpose. Vendored @pdpp/* packages declare `prepare` scripts
  # that build one another, and npm runs those during install before the
  # workspace links they depend on exist — so a single `npm install` fails on an
  # ordering problem, not a real dependency problem. Resolve the tree first with
  # scripts off, then build the vendored packages once everything is linked.
  log "installing dependencies (npm workspaces, lockfile-pinned)"
  (cd "$PDPP_DC_REF" && npm ci --allow-git=root --no-audit --no-fund --ignore-scripts) ||
    die "dependency install failed; see the npm output above."

  build_vendored_and_stamp
}

# Build the vendored packages the server imports at runtime, then record which
# commit the output belongs to.
#
# The stamp is the only thing later runs trust, so it is written last and only
# on proof that the output is fresh: every build output is deleted first (so an
# old dist cannot survive a failed rebuild and be labelled with the new HEAD),
# every build must exit zero, and every required output must exist afterwards.
# There is no tolerated failure: a build that "emits usable JavaScript but exits
# non-zero" cannot be told from one that left stale files behind.
build_vendored_and_stamp() {
  local entry dir buildlog initial_head identity stamp_tmp
  initial_head=$(checkout_head)
  rm -f "$PDPP_DC_REF/$BUILT_SHA_FILE_REL"
  log "cleaning vendored build outputs"
  for entry in "${VENDORED_BUILDS[@]}"; do
    dir="${entry%%|*}"
    [ -d "$PDPP_DC_REF/$dir" ] || continue
    rm -rf "$PDPP_DC_REF/$dir/dist"
  done

  log "building vendored workspace packages"
  # connector-protocol is a root-level workspace that npm install does not build
  # while lifecycle scripts are disabled above; the others import one another.
  for entry in "${VENDORED_BUILDS[@]}"; do
    dir="${entry%%|*}"
    [ -d "$PDPP_DC_REF/$dir" ] || continue
    mkdir -p "$STATE_ROOT"
    buildlog="$(mktemp "$STATE_ROOT/build.XXXXXX")"
    if (cd "$PDPP_DC_REF/$dir" && npm run build --if-present) >"$buildlog" 2>&1; then
      log "  built $dir"
      rm -f "$buildlog"
    else
      log "  $dir build FAILED; last output:"
      tail -20 "$buildlog" >&2 || true
      rm -f "$buildlog"
      die "$dir build failed; refusing to use or stamp a partial build."
    fi
  done

  build_outputs_present ||
    die "a vendored build exited zero but left a required output missing or empty; the reference server cannot boot (it statically imports vendor/mcp-server at server/index.ts:16)."
  [ "$(checkout_head)" = "$initial_head" ] || die "checkout HEAD changed during the build; refusing to stamp it."
  if ! checkout_dirty; then
    identity=$(build_cache_identity) || die "could not fingerprint the vendored build; refusing to stamp it."
    stamp_tmp=$(mktemp "$PDPP_DC_REF/$BUILT_SHA_FILE_REL.XXXXXX")
    if ! printf '%s\n' "$identity" > "$stamp_tmp" ||
        ! mv -f -- "$stamp_tmp" "$PDPP_DC_REF/$BUILT_SHA_FILE_REL"; then
      rm -f -- "$stamp_tmp"
      die "could not publish the build stamp."
    fi
  fi
}

# Boot the server as a direct child of this script and keep its PID in memory.
boot_server() {
  # The entrypoint lives in the run dir, so the checkout under test stays
  # untouched; it imports the server by absolute path.
  local boot_file="$RUN_DIR/pdpp-conformance-boot.mts"
  cat > "$boot_file" <<BOOT
import { startServer } from "$PDPP_DC_REF/reference-implementation/server/index.ts";
const server = await startServer({
  asPort: $AS_PORT,
  rsPort: $RS_PORT,
  dbPath: "$DB_FILE",
  dynamicClientRegistrationInitialAccessTokens: ["$DCR_TOKEN"],
  // Pinned so the suite can authenticate at the introspection endpoint. Left
  // unset, the AS generates credentials no external caller can present, and
  // every introspection requirement reports as untestable.
  introspectionCallerCredentials: {
    clientId: "$INTROSPECT_CLIENT_ID",
    clientSecret: "$INTROSPECT_CLIENT_SECRET",
  },
  ignoreAmbientPublicUrls: true,
  ownerAuthPassword: "",
  quiet: true,
});
console.log(JSON.stringify({ asPort: server.asPort, rsPort: server.rsPort }));
BOOT

  # `node --import tsx` rather than the tsx launcher: one process, so stopping
  # the PID stops the server and nothing is left behind as a grandchild.
  [ -d "$PDPP_DC_REF/node_modules/tsx" ] || [ -d "$PDPP_DC_REF/reference-implementation/node_modules/tsx" ] ||
    die "no tsx under $PDPP_DC_REF; run: $0 install"
  # Where available, PDEATHSIG makes the kernel stop the server if this script
  # is killed uncatchably (SIGKILL), which no trap can handle.
  local guard=()
  if command -v setpriv >/dev/null 2>&1; then
    guard=(setpriv --pdeathsig SIGTERM)
  else
    log "NOTE: setpriv not found; a SIGKILL of this script would leave the server running"
  fi
  GUARD=("${guard[@]}")
  log "starting server"
  (
    cd "$PDPP_DC_REF/reference-implementation"
    # Draft connections (a second instance of one connector) are refused unless
    # an operator credential-encryption key is configured. Nothing is encrypted
    # in these runs; the key is random and lives only in this process.
    # Keep ambient deployment flags, URLs, and credentials out of this
    # reproducible local backend profile.
    exec "${guard[@]}" env -i PATH="$PATH" HOME="$RUN_DIR" PDPP_DATA_DIR="$RUN_DIR/data" \
      PDPP_CREDENTIAL_ENCRYPTION_KEY="$(head -c 32 /dev/urandom | base64)" \
      node --import tsx "$boot_file" > "$LOG_FILE" 2>&1 < /dev/null
  ) &
  SERVER_PID=$!
  SERVER_START=$(proc_start_time "$SERVER_PID" || true)
  log "owned PID $SERVER_PID (start time ${SERVER_START:-unknown}), log $LOG_FILE"
  wait_until_ready || die "server did not become ready."
}

# Seed over HTTP with an owner token. Records are NDJSON RECORD envelopes per
# Core Section 4; the connector runtime is not used because it requires
# in-process database access and this path stays black-box.
cmd_seed() {
  log "minting an owner token via the device-code flow"
  local device user_code device_code owner_token
  local client_id
  client_id=$(curl -fsS -X POST "http://127.0.0.1:$AS_PORT/oauth/register" \
    -H 'Content-Type: application/json' \
    -H "Authorization: Bearer $DCR_TOKEN" \
    --data '{"client_name":"pdpp-reference-target-seeder","redirect_uris":["http://127.0.0.1/conformance-seeder"]}' |
    python3 -c 'import json,sys;print(json.load(sys.stdin)["client_id"])') ||
    die "seeder client registration failed"
  device=$(curl -fsS -X POST "http://127.0.0.1:$AS_PORT/oauth/device_authorization" \
    -H 'Content-Type: application/x-www-form-urlencoded' \
    --data-urlencode "client_id=$client_id") || die "device authorization failed"
  user_code=$(printf '%s' "$device" | python3 -c 'import json,sys;print(json.load(sys.stdin)["user_code"])')
  device_code=$(printf '%s' "$device" | python3 -c 'import json,sys;print(json.load(sys.stdin)["device_code"])')

  curl -fsS -o /dev/null -X POST "http://127.0.0.1:$AS_PORT/device/approve" \
    -H 'Content-Type: application/x-www-form-urlencoded' \
    --data-urlencode "subject_id=$SUBJECT_ID" \
    --data-urlencode "user_code=$user_code" || die "device approval failed"

  owner_token=$(curl -fsS -X POST "http://127.0.0.1:$AS_PORT/oauth/token" \
    -H 'Content-Type: application/x-www-form-urlencoded' \
    --data-urlencode "client_id=$client_id" \
    --data-urlencode "device_code=$device_code" \
    --data-urlencode 'grant_type=urn:ietf:params:oauth:grant-type:device_code' |
    python3 -c 'import json,sys;print(json.load(sys.stdin)["access_token"])') ||
    die "owner token redemption failed"

  # The registered declaration is the RI's own github seed manifest plus two
  # streams that carry a `blob_ref` field, so the blob endpoint has a stored
  # blob to be asked for (RS-1) and a second blob no grant over the first
  # stream can reach. The suite's seeded `streams` list does not name them; only
  # the blob fixture hook uses them.
  log "registering the connector manifest"
  local manifest="$RUN_DIR/conformance-github-manifest.json"
  python3 - "$PDPP_DC_REF/reference-implementation/fixtures/seed-manifests/github.json" "$manifest" <<'PY'
import copy, json, sys
manifest = json.load(open(sys.argv[1]))
template = next(s for s in manifest["streams"] if s["name"] == "repositories")
for name in ("conformance_attachments", "conformance_private_attachments"):
    stream = copy.deepcopy(template)
    stream["name"] = name
    stream["description"] = "Blob-bearing stream used by the conformance suite's blob fixture"
    stream["schema"] = {
        "type": "object",
        "properties": {
            "id": {"type": "string"},
            "name": {"type": "string"},
            "updated_at": {"type": "string", "format": "date-time"},
            "blob_ref": {
                "type": "object",
                "properties": {
                    "blob_id": {"type": "string"},
                    "mime_type": {"type": "string"},
                    "size_bytes": {"type": "integer"},
                    "sha256": {"type": "string"},
                },
                "required": ["blob_id"],
                "additionalProperties": True,
            },
        },
        "required": ["id", "name"],
    }
    stream["cursor_field"] = "updated_at"
    stream.pop("consent_time_field", None)
    stream.pop("views", None)
    manifest["streams"].append(stream)
json.dump(manifest, open(sys.argv[2], "w"))
PY
  if curl -sS -o "$RUN_DIR/manifest-registration.out" -w '%{http_code}' -X POST "http://127.0.0.1:$AS_PORT/connectors" \
    -H 'Content-Type: application/json' \
    --data-binary "@$manifest" | grep -q '^2'; then
    REGISTERED_GITHUB_MANIFEST="$manifest"
  else
    log "connector registration returned non-2xx: $(head -c 600 "$RUN_DIR/manifest-registration.out")"
  fi

  # A second connector whose declaration lets the owner open several draft
  # connections, so one connector can have more than one instance. The
  # multi-instance fan-in fixture builds on it.
  log "registering the fan-in connector manifest"
  local fanin="$RUN_DIR/conformance-fanin-manifest.json"
  python3 - "$PDPP_DC_REF/reference-implementation/fixtures/seed-manifests/github.json" "$fanin" <<'PY'
import copy, json, sys
manifest = json.load(open(sys.argv[1]))
template = next(s for s in manifest["streams"] if s["name"] == "repositories")
stream = copy.deepcopy(template)
stream["name"] = "conformance_items"
stream["description"] = "Items used by the conformance suite's multi-instance fixture"
stream["schema"] = {
    "type": "object",
    "properties": {
        "id": {"type": "string"},
        "name": {"type": "string"},
        "seen_at": {"type": ["string", "null"], "format": "date-time"},
    },
    "required": ["id", "name"],
}
stream["cursor_field"] = "seen_at"
stream.pop("consent_time_field", None)
stream.pop("views", None)
manifest["streams"] = [stream]
manifest.pop("profiles", None)
manifest["connector_id"] = "conformance-fanin"
manifest["connector_key"] = "conformance-fanin"
manifest["manifest_uri"] = "https://registry.pdpp.dev/connectors/conformance-fanin"
# Recent seeds carry an explicit Source id. A clone retaining GitHub's id
# gives the AS two fulfillment bindings and prevents every GitHub grant.
if "source" in manifest:
    manifest["source"]["id"] = manifest["manifest_uri"]
manifest["display_name"] = "Conformance fan-in"
manifest["setup"] = {
    "credential_capture": {
        "kind": "api_key",
        "label": "API key",
        "fields": [
            {"name": "api_key", "label": "API key", "type": "password", "env": ["CONFORMANCE_FANIN_KEY"], "secret": True}
        ],
    }
}
json.dump(manifest, open(sys.argv[2], "w"))
PY
  curl -sS -o "$RUN_DIR/fanin-registration.out" -w '%{http_code}' -X POST "http://127.0.0.1:$AS_PORT/connectors" \
    -H 'Content-Type: application/json' \
    --data-binary "@$fanin" | grep -q '^2' ||
    log "fan-in connector registration returned non-2xx: $(head -c 600 "$RUN_DIR/fanin-registration.out")"

  log "ingesting records"
  local stream ndjson
  for stream in repositories starred; do
    ndjson=$(python3 - "$stream" <<'PY'
import json, sys
stream = sys.argv[1]
if stream == "repositories":
    rows = [
        {"id": "repo_1", "name": "alpha", "full_name": "acme/alpha", "description": "first",
         "language": "TypeScript", "stargazers_count": 12, "forks_count": 1,
         "is_private": False, "is_fork": False, "topics": ["a"],
         "source_created_at": "2026-01-01T00:00:00Z", "source_updated_at": "2026-02-01T00:00:00Z"},
        {"id": "repo_2", "name": "beta", "full_name": "acme/beta", "description": "second",
         "language": "Go", "stargazers_count": 34, "forks_count": 2,
         "is_private": True, "is_fork": False, "topics": ["b"],
         "source_created_at": "2026-01-05T00:00:00Z", "source_updated_at": "2026-02-05T00:00:00Z"},
    ]
else:
    rows = [
        {"id": "star_1", "full_name": "other/one", "description": "starred one",
         "language": "Rust", "stargazers_count": 100, "starred_at": "2026-01-10T00:00:00Z"},
        {"id": "star_2", "full_name": "other/two", "description": "starred two",
         "language": "Python", "stargazers_count": 200, "starred_at": "2026-01-20T00:00:00Z"},
    ]
print("\n".join(json.dumps({"type": "RECORD", "stream": stream, "key": r["id"],
                            "data": r, "emitted_at": "2026-03-01T00:00:00Z"}) for r in rows))
PY
    )
    curl -fsS -X POST \
      "http://127.0.0.1:$RS_PORT/v1/ingest/$stream?connector_id=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=''))" "$CONNECTOR_ID")&collection_mode=full_refresh" \
      -H 'Content-Type: application/x-ndjson' \
      -H "Authorization: Bearer $owner_token" \
      --data-binary "$ndjson" || die "ingest of $stream failed"
    printf '\n' >&2
  done
  log "seeded"
}

# Stop exactly the child this run started: $1 is its PID and $2 the start time
# recorded at spawn. Every signal is preceded by an identity check, so a PID the
# kernel has since given to another process is never signalled. (The check and
# the signal are two steps; the window is microseconds and the process would
# also have to have been created, with the same PID, inside it.) A child that
# already exited is just reaped.
stop_owned() {
  local pid="$1" start="$2"
  [ -n "$pid" ] || return 0
  if owned_alive "$pid" "$start"; then
    log "stopping owned PID $pid"
    kill -TERM "$pid" 2>/dev/null || true
    local i
    for i in $(seq 1 20); do
      owned_alive "$pid" "$start" || break
      sleep 0.5
    done
    if owned_alive "$pid" "$start"; then
      kill -KILL "$pid" 2>/dev/null || true
    fi
    wait "$pid" 2>/dev/null || true
  else
    log "owned PID $pid is already gone (or its number was reused); not signalling"
  fi
}

stop_all() {
  local suite="$SUITE_PID" suite_start="$SUITE_START" server="$SERVER_PID" server_start="$SERVER_START"
  SUITE_PID=""
  SUITE_START=""
  SERVER_PID=""
  SERVER_START=""
  stop_owned "$suite" "$suite_start"
  stop_owned "$server" "$server_start"
}

# Per-run target config and reproducible review manifests. Only a clean,
# installed checkout at the configured pin can contribute review identity.
write_target_config() {
  local commit tree="" wildcard_manifest=""
  commit=$(checkout_head)
  case "$commit" in
    "$PDPP_DC_PIN"*)
      if is_installed; then
        tree=$(git -C "$PDPP_DC_REF" rev-parse "$commit^{tree}")
      fi
      ;;
  esac
  # At this exact DataConnect revision, GitHub's legacy registration projects
  # each stream schema into the retained declaration unchanged. With the
  # launcher's fresh store, review without source_narrowing keeps the field
  # ceiling and approval by revision applies no further owner edits.
  if [ -n "$tree" ] && [ "$commit" = 833207b332a36f3a81cee103a1f4b625a267c3ef ]; then
    wildcard_manifest="$REGISTERED_GITHUB_MANIFEST"
  fi
  python3 - "$PACKAGE_DIR" "$PDPP_DC_REF" "$OUT_DIR" "$RUN_DIR" \
    "$AS_PORT" "$RS_PORT" "$(actual_target_version)" "$commit" "$tree" "$wildcard_manifest" <<'PY'
import hashlib
import json
from pathlib import Path
import sys

package, checkout, out, run = map(Path, sys.argv[1:5])
as_port, rs_port, version, commit, tree, wildcard_manifest = sys.argv[5:]
config = json.loads((package / "targets/reference-implementation.json").read_bytes())
config.pop("reviewIdentity", None)
config.pop("expectedAuthorizationServers", None)

# Both audited startServer implementations pass one issuer to the RS. With
# ambient public URLs disabled and no explicit issuer, startup constructs the
# issuer from the bound AS port and the hostname localhost.
if tree and commit in (
    "59a3fb480e7f3e2d68d46b1e4ee2cb23d505d113",
    "833207b332a36f3a81cee103a1f4b625a267c3ef",
):
    config["expectedAuthorizationServers"] = [f"http://localhost:{as_port}"]

if wildcard_manifest:
    manifest = json.loads(Path(wildcard_manifest).read_bytes())
    permitted_fields = {
        stream["name"]: sorted(set(stream["schema"]["properties"]) | set(stream["schema"].get("required", [])))
        for stream in manifest["streams"]
    }
    for stream in config["streams"]:
        if stream["name"] in permitted_fields:
            stream["expectedUnnarrowedWildcardFields"] = permitted_fields[stream["name"]]

def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def write_manifest(name, manifest):
    path = out / name
    path.write_text(json.dumps(manifest, sort_keys=True, separators=(",", ":")) + "\n", encoding="utf-8")
    return sha256(path)

lockfile = checkout / "package-lock.json"
seed = checkout / "reference-implementation/fixtures/seed-manifests/github.json"
if tree and lockfile.is_file() and seed.is_file():
    deployment = write_manifest("deployment-manifest.json", {
        "schema": "pdpp-reference-deployment-v1",
        "gitCommit": commit,
        "gitTree": tree,
        "packageLockSha256": sha256(lockfile),
        "profile": "loopback-reference-as-rs-fresh-file-sqlite",
    })
    # Hash the public launcher and adapter sources, and an allowlisted view
    # of the template without credential fields, endpoints or runtime state.
    fixture = write_manifest("adapter-fixture-manifest.json", {
        "schema": "pdpp-reference-adapter-fixture-v1",
        "sourceSha256": {
            name: sha256(package / name) for name in (
                "scripts/reference-target.sh",
                "src/harness/adapter.ts",
                "src/targets/reference-as-adapter.ts",
            )
        },
        "seedDeclarationSha256": sha256(seed),
        "template": {
            key: config[key] for key in (
                "kind", "roles", "capabilities", "streams", "source", "subjectId",
                "foreignSubjectId", "foreignSubjectRecordIds", "ownerReadParams",
            ) if key in config
        },
    })
    config["reviewIdentity"] = {"deploymentSha256": deployment, "adapterFixtureSha256": fixture}

config["asUrl"] = f"http://127.0.0.1:{as_port}"
config["rsUrl"] = f"http://127.0.0.1:{rs_port}"
config["targetVersion"] = version
(run / "target.json").write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
PY
}

# Inner half of `run`: everything that needs no network. Boot, run the suite,
# always stop the owned process, and return the suite's exit code.
cmd_run_inner() {
  local out="$1" rc=0
  shift
  local -a suite_options=() assessment_options=()
  local one_case=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --case|--match-report)
        [ $# -ge 2 ] && [ -n "$2" ] || die "$1 needs a value"
        [ "$1" != "--case" ] || one_case=1
        suite_options+=("$1" "$2"); shift 2 ;;
      *) die "unknown internal run option: $1" ;;
    esac
  done
  # The four-outcome assessment covers the whole suite; a one-case run has none.
  if [ "$one_case" = 0 ]; then
    assessment_options=(--assessment-json "$out/assessment.json" --assessment-markdown "$out/assessment.md")
  fi
  OUT_DIR="$out"
  mkdir -p "$STATE_ROOT"
  RUN_DIR="$(mktemp -d "$STATE_ROOT/run.XXXXXX")"
  LOG_FILE="$RUN_DIR/server.log"
  DB_FILE="$RUN_DIR/conf.sqlite"
  # Held for the life of this process: a second run cannot adopt this directory.
  exec 9>"$RUN_DIR/lock"
  flock -n 9 || die "run directory $RUN_DIR is locked by another run"

  trap 'stop_all; cp "$LOG_FILE" "$OUT_DIR/server.log" 2>/dev/null || true; rm -rf "$RUN_DIR"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP

  AS_PORT="${PDPP_REF_AS_PORT:-$(free_port)}"
  RS_PORT="${PDPP_REF_RS_PORT:-$(free_port)}"
  [ "$AS_PORT" != "$RS_PORT" ] || RS_PORT="$(free_port)"
  port_is_free "$AS_PORT" || die "AS port $AS_PORT is already in use"
  port_is_free "$RS_PORT" || die "RS port $RS_PORT is already in use"

  # Recheck in the launch process as well; the outer install lock has ended.
  # A dirty run is deliberately rebuilt without a reusable cache stamp.
  if [ -f "$PDPP_DC_REF/$BUILT_SHA_FILE_REL" ] || ! checkout_dirty; then
    is_installed || die "reference build cache changed before launch; run: $0 install"
  fi
  boot_server
  cmd_seed
  write_target_config
  cp "$RUN_DIR/target.json" "$out/target.json"
  log "running the suite against :$AS_PORT/:$RS_PORT ($(actual_target_version))"
  # Backgrounded and waited on so a TERM/INT reaches the trap promptly instead
  # of after the suite finishes; one exec'd process, so SUITE_PID is the suite.
  (
    cd "$PACKAGE_DIR"
    exec "${GUARD[@]}" node --import tsx src/cli.ts --target "$RUN_DIR/target.json" "${suite_options[@]}" "${assessment_options[@]}" \
      --json "$out/report.json" --markdown "$out/report.md" --requirements-json "$out/requirements.json" > "$out/suite.stdout" 2> "$out/suite.stderr"
  ) &
  SUITE_PID=$!
  SUITE_START=$(proc_start_time "$SUITE_PID" || true)
  wait "$SUITE_PID" || rc=$?
  SUITE_PID=""
  SUITE_START=""
  log "suite exit code $rc"
  return "$rc"
}

# The files one run writes into its output directory. A run clears exactly these
# (never the rest of the directory) so a previous run's report cannot be mistaken
# for this run's, even when this run fails before writing its own.
OUT_FILES=(assessment.json assessment.md results.json target.json report.json report.md requirements.json suite.stdout suite.stderr server.log sandbox-receipt.json deployment-manifest.json adapter-fixture-manifest.json)

# Claim an output directory for this run: hold an exclusive lock for the life of
# the process (a second run on the same directory is refused, not interleaved),
# then remove only the files a run owns.
reject_match_report_overlap() {
  local out="$1" report="$2" f
  [ -n "$report" ] || return 0
  case "$report" in
    "$out"/*) die "--match-report must be outside and distinct from the run output" ;;
  esac
  # Test inode identity too: an outside symlink or hard link can name a managed path.
  for f in "${OUT_FILES[@]}" .run.lock; do
    if [ "$report" -ef "$out/$f" ]; then
      die "--match-report must be outside and distinct from the run output"
    fi
  done
}

claim_out_dir() {
  local out="$1" report="${2:-}" f
  command -v flock >/dev/null 2>&1 || die "missing prerequisite: flock; install flock before running the reference target."
  reject_match_report_overlap "$out" "$report"
  exec 7>>"$out/.run.lock"
  flock -n 7 || die "output directory $out is in use by another run; choose a different --out or wait."
  reject_match_report_overlap "$out" "$report"
  for f in "${OUT_FILES[@]}"; do
    rm -f -- "$out/$f"
  done
}

cmd_run() {
  # Unless --out / PDPP_CONF_OUT names a directory, every run gets its own, so
  # two ordinary invocations from one directory cannot overwrite each other.
  local out="${PDPP_CONF_OUT:-}" explicit=0 case_id="" match_report=""
  local -a selectors=()
  [ -z "$out" ] || explicit=1
  while [ $# -gt 0 ]; do
    case "$1" in
      --out) [ $# -ge 2 ] || die "--out needs a directory"; out="$2"; explicit=1; shift 2 ;;
      --case)
        [ $# -ge 2 ] && [ -n "$2" ] && [ -z "$case_id" ] || die "--case needs one nonempty case ID"
        case_id="$2"; shift 2 ;;
      --match-report)
        [ $# -ge 2 ] && [ -n "$2" ] && [ -z "$match_report" ] || die "--match-report needs one existing report file"
        IFS= read -r -d '' match_report < <(realpath -e -z -- "$2") ||
          die "--match-report needs an existing report file"
        [ -f "$match_report" ] || die "--match-report needs an existing report file"
        shift 2 ;;
      *) die "unknown run option: $1" ;;
    esac
  done
  if [ -n "$match_report" ]; then
    local original_as="${PDPP_REF_AS_PORT:-}" original_rs="${PDPP_REF_RS_PORT:-}"
    if ! [[ "$original_as" =~ ^[1-9][0-9]{0,4}$ && "$original_rs" =~ ^[1-9][0-9]{0,4}$ ]] ||
       (( original_as > 65535 || original_rs > 65535 || original_as == original_rs )); then
      die "Replay needs the original PDPP_REF_AS_PORT and PDPP_REF_RS_PORT settings as distinct loopback ports."
    fi
  fi
  require_checkout
  check_pin
  if [ "$explicit" = 0 ]; then
    mkdir -p ./conformance-ri-out
    out="$(mktemp -d ./conformance-ri-out/run.XXXXXX)"
  fi
  mkdir -p -- "$out"
  out="$(cd -- "$out" && pwd -P)"
  claim_out_dir "$out" "$match_report"
  if [ -n "$case_id" ]; then selectors+=(--case "$case_id"); fi
  if [ -n "$match_report" ]; then selectors+=(--match-report "$match_report"); fi
  log "output directory: $out"

  # Installing needs the network, so it happens before the sandbox is entered.
  # `cmd_install` is a no-op when the checkout is already built from its HEAD.
  cmd_install

  local rc=0
  if command -v test-sandbox >/dev/null 2>&1; then
    log "running boot -> suite -> stop inside one test-sandbox --net none invocation"
    test-sandbox --net none --receipt "$out/sandbox-receipt.json" -- \
      bash "$SCRIPT_PATH" _run-inner "$out" "${selectors[@]}" || rc=$?
  else
    log "NOTE: test-sandbox is not on PATH; running the same sequence WITHOUT network isolation or cgroup limits"
    bash "$SCRIPT_PATH" _run-inner "$out" "${selectors[@]}" || rc=$?
  fi
  log "reports: $out/report.json $out/report.md (exit $rc: 0 complete pass, 1 failures, 2 incomplete coverage)"
  return "$rc"
}

# Dispatch only when executed, so tests can `source` this file for its functions.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  case "${1:-}" in
    run) shift; cmd_run "$@" ;;
    _run-inner) shift; cmd_run_inner "$@" ;;
    install) cmd_install ;;
    *)
      printf 'usage: %s {run [--out DIR] [--case ID] [--match-report FILE]|install}\n' "$0" >&2
      exit 2
      ;;
  esac
fi
