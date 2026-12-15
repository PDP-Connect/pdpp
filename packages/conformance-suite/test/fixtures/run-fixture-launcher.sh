#!/usr/bin/env bash
# A contract launcher for the run command's tests. Flags before the verb choose how it misbehaves:
#   --leaky      `down` does nothing, so only the suite's own sweep can stop the product
#   --fail-up    `up` prints a reason and exits 1
#   --hang-up    `up` never returns
#   --no-listen  `up` starts a product that never listens
# The product is started the way a real kit may start one: its own session, an empty environment.
set -u
verb=""
leaky=0 fail_up=0 hang_up=0 no_listen=0
for argument in "$@"; do
  case "$argument" in
    prepare|up|env|reset|down|release) verb="$argument" ;;
    --leaky) leaky=1 ;;
    --fail-up) fail_up=1 ;;
    --hang-up) hang_up=1 ;;
    --no-listen) no_listen=1 ;;
  esac
done
here="$(cd "$(dirname "$0")" && pwd)"
case "$verb" in
  prepare|release) exit 0 ;;
  reset) exit 3 ;;
  env) echo '{"FIXTURE_SECRET":"s3cret-value-not-for-logs"}' ;;
  up)
    if [ "$fail_up" = 1 ]; then echo "fixture: cannot start, the data folder is read-only" >&2; exit 1; fi
    if [ "$hang_up" = 1 ]; then exec sleep 3600; fi
    cd "$PDPP_STATE_DIR" || exit 1
    env | grep '^PDPP_' | sed 's/=.*//' | sort > "$PDPP_STATE_DIR/launcher-env-names.txt"
    if [ "$no_listen" = 1 ]; then
      setsid env -i PATH="$PATH" sleep 3600 >server.log 2>&1 < /dev/null &
    else
      setsid env -i PATH="$PATH" PORT="$PDPP_PORT_APP" "$(command -v node)" "$here/run-fixture-server.mjs" >server.log 2>&1 < /dev/null &
    fi
    echo $! > "$PDPP_STATE_DIR/pid"
    ;;
  down)
    if [ "$leaky" = 1 ]; then exit 0; fi
    if [ -f "$PDPP_STATE_DIR/pid" ]; then kill "$(cat "$PDPP_STATE_DIR/pid")" 2>/dev/null || true; fi
    ;;
  *) exit 3 ;;
esac
