#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Bring up Vana Account as the owner consent surface in front of a running
# Vana Personal Server (scripts/vana-target.sh), and tear it down.
#
# The Vana target is the composed deployment: the Personal Server is the
# authorization server and the resource server, and Account is the owner's
# consent surface in front of it (docs/targets/account.md, option b). Account's
# consent routes authenticate the Account owner and forward the review,
# approval and denial to the Personal Server; this script makes those routes
# reachable for one synthetic owner.
#
#   export PDPP_VANA_PS=/path/to/personal-server-ts
#   scripts/vana-target.sh up
#   export PDPP_VANA_ACCOUNT_CHECKOUT=/path/to/unity-surfaces   # installed, branch with apps/account PDPP consent
#   scripts/vana-account.sh up
#   eval "$(scripts/vana-target.sh env)"; eval "$(scripts/vana-account.sh env)"
#   node --import tsx src/cli.ts --target targets/vana-personal-server.json ...
#   scripts/vana-account.sh stop
#
# What it does, and what it does not exercise:
#   - a disposable Postgres container holds Account's database; Account's own
#     migrations create its schema. No shared database is touched.
#   - Account runs `next dev` under Doppler's vana-account dev config through
#     the repo's own scripts/run-doppler-dev.mjs, with the database, the
#     Personal Server URL and the owner-token source overridden locally. No
#     secret value is printed or written by this script.
#   - Account's sign-in (Privy) is NOT exercised. The script opens one session
#     row in the disposable database, the row Account's session store
#     (createSession) writes after a sign-in, and exports its id as the
#     session cookie value.
#   - the owner's Personal Server token reaches Account in x-pdpp-owner-token,
#     as the owner's browser sends it. The suite mints it from the server's
#     boot credential rather than from a wallet signature.
#
# Environment:
#   PDPP_VANA_ACCOUNT_CHECKOUT  unity-surfaces checkout with dependencies installed (required for up)
#   PDPP_VANA_ACCOUNT_PORT      Account port (default 3184)
#   PDPP_VANA_ACCOUNT_DB_PORT   loopback port for the disposable Postgres (default 55439)
#   PDPP_VANA_PORT              the Personal Server port vana-target.sh uses (default 18421)
#   PDPP_VANA_ACCOUNT_STATE_DIR private state directory (default ~/.cache/pdpp-vana-account)

set -euo pipefail
umask 077

ACCOUNT_PORT="${PDPP_VANA_ACCOUNT_PORT:-3184}"
DB_PORT="${PDPP_VANA_ACCOUNT_DB_PORT:-55439}"
PS_PORT="${PDPP_VANA_PORT:-18421}"
STATE_DIR="${PDPP_VANA_ACCOUNT_STATE_DIR:-$HOME/.cache/pdpp-vana-account}"
CONTAINER="pdpp-vana-account-db-$DB_PORT"
OWNER_ID="conformance-owner"

log() { printf '[vana-account] %s\n' "$*" >&2; }
die() {
  log "ERROR: $*"
  exit 1
}

db_url() { printf 'postgres://postgres:%s@127.0.0.1:%s/account' "$(cat "$STATE_DIR/db-password")" "$DB_PORT"; }

psql_account() {
  docker exec -i -e PGPASSWORD="$(cat "$STATE_DIR/db-password")" "$CONTAINER" \
    psql -h 127.0.0.1 -U postgres -d account -v ON_ERROR_STOP=1 -tA "$@"
}

cmd_up() {
  local checkout="${PDPP_VANA_ACCOUNT_CHECKOUT:-}"
  [ -n "$checkout" ] && [ -f "$checkout/apps/account/package.json" ] ||
    die "PDPP_VANA_ACCOUNT_CHECKOUT must point at an installed unity-surfaces checkout."
  [ -d "$checkout/apps/account/src/app/api/pdpp-consent" ] ||
    die "$checkout has no apps/account PDPP consent routes (use a branch that carries them)."
  command -v docker >/dev/null || die "docker is required for the disposable Account database."
  command -v doppler >/dev/null || die "doppler is required for Account's dev configuration."
  mkdir -p "$STATE_DIR"
  [ -s "$STATE_DIR/db-password" ] || openssl rand -hex 16 >"$STATE_DIR/db-password"

  if ! docker inspect "$CONTAINER" >/dev/null 2>&1; then
    log "starting the disposable Account database ($CONTAINER)"
    docker run -d --name "$CONTAINER" -e POSTGRES_PASSWORD="$(cat "$STATE_DIR/db-password")" \
      -e POSTGRES_DB=account -p "127.0.0.1:$DB_PORT:5432" postgres:18 >/dev/null
  fi
  local tries=0
  until psql_account -c 'select 1' >/dev/null 2>&1; do
    tries=$((tries + 1))
    [ "$tries" -lt 60 ] || die "the Account database did not become ready."
    sleep 1
  done
  log "applying Account's migrations"
  (cd "$checkout/apps/account" && DATABASE_URL="$(db_url)" node scripts/migrate-account-db.mjs >/dev/null) ||
    die "Account's migrations failed."

  if [ -s "$STATE_DIR/next.pid" ] && kill -0 "$(cat "$STATE_DIR/next.pid")" 2>/dev/null; then
    log "Account already running (pid $(cat "$STATE_DIR/next.pid"))"
  else
    log "starting Account on 127.0.0.1:$ACCOUNT_PORT under Doppler vana-account/dev"
    (
      cd "$checkout/apps/account"
      DATABASE_URL="$(db_url)" ACCOUNT_DB_DRIVER=postgres \
        ACCOUNT_PDPP_PERSONAL_SERVER_URL="http://127.0.0.1:$PS_PORT" \
        ACCOUNT_PDPP_OWNER_AUTH_HEADER_SOURCE=owner-session NEXT_TELEMETRY_DISABLED=1 \
        setsid node ../../scripts/run-doppler-dev.mjs vana-account -- \
        ./node_modules/.bin/next dev -H 127.0.0.1 -p "$ACCOUNT_PORT" >"$STATE_DIR/account.log" 2>&1 &
      echo $! >"$STATE_DIR/next.pid"
    )
  fi
  tries=0
  # Account answers 401 on its consent route for a caller with no Account session once it is serving.
  until [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$ACCOUNT_PORT/api/pdpp-consent/none/review")" = 401 ]; do
    tries=$((tries + 1))
    [ "$tries" -lt 120 ] || die "Account did not serve its consent routes; see $STATE_DIR/account.log"
    sleep 1
  done

  log "opening one Account session for the synthetic owner"
  psql_account -c "INSERT INTO vana_account_sessions (vana_user_id, expires_at, family_id, revocation_epoch)
    VALUES ('$OWNER_ID', now() + interval '1 day', gen_random_uuid(), 0) RETURNING id" |
    head -1 >"$STATE_DIR/session-id"
  [ -s "$STATE_DIR/session-id" ] || die "no Account session row was written."
  log "ready: http://127.0.0.1:$ACCOUNT_PORT"
}

cmd_env() {
  [ -s "$STATE_DIR/session-id" ] || die "no Account session; run \`scripts/vana-account.sh up\` first."
  printf 'export PDPP_VANA_ACCOUNT_URL=%q\n' "http://127.0.0.1:$ACCOUNT_PORT"
  printf 'export PDPP_VANA_ACCOUNT_SESSION=%q\n' "$(cat "$STATE_DIR/session-id")"
}

cmd_stop() {
  if [ -s "$STATE_DIR/next.pid" ]; then
    local leader child
    leader="$(cat "$STATE_DIR/next.pid")"
    # The launcher leads its own process group (setsid). `doppler run` starts a group of its own for
    # Next, so each direct child's group is stopped too. Only groups this script started are touched.
    for child in $(ps -o pid= --ppid "$leader" 2>/dev/null); do
      kill -- "-$child" 2>/dev/null || true
    done
    kill -- "-$leader" 2>/dev/null || true
    rm -f "$STATE_DIR/next.pid"
  fi
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  rm -f "$STATE_DIR/session-id"
  log "stopped"
}

case "${1:-}" in
up) cmd_up ;;
env) cmd_env ;;
stop) cmd_stop ;;
*) die "usage: scripts/vana-account.sh up|env|stop" ;;
esac
