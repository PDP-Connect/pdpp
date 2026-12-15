#!/usr/bin/env bash
# A contract launcher for the run command's tests. Flags before the verb choose how it misbehaves:
#   --leaky      `down` does nothing, so only the suite's own sweep can stop the product
#   --fail-up    `up` prints a reason and exits 1
#   --hang-up    `up` never returns
#   --no-listen  `up` starts a product that never listens
#   --echo-secret  `up` prints the launcher's secret to stdout and stderr, and the product logs it
#   --env-short  `env` gives the secret as a 2-character string
#   --env-nested `env` gives an object as a value
#   --leak       every verb prints the run token, LEAK_PASS, LEAK_ML and the fixture secret in six forms to both streams, and writes
#                them and a file named with LEAK_PASS into the state folder (`env` prints them to stderr only)
#   --leak-big   `prepare` also prints one line of 200000 characters with no line break, with a secret at both ends
#   --reset-fails  `reset` exits 1 instead of 3
#   --release-fails  `release` exits 1
# The product is started the way a real kit may start one: its own session, an empty environment.
set -u
verb=""
leaky=0 fail_up=0 hang_up=0 no_listen=0 echo_secret=0 env_short=0 env_nested=0 reset_fails=0 release_fails=0 leak=0 leak_big=0
for argument in "$@"; do
  case "$argument" in
    prepare|up|env|reset|down|release) verb="$argument" ;;
    --leaky) leaky=1 ;;
    --fail-up) fail_up=1 ;;
    --hang-up) hang_up=1 ;;
    --no-listen) no_listen=1 ;;
    --echo-secret) echo_secret=1 ;;
    --env-short) env_short=1 ;;
    --env-nested) env_nested=1 ;;
    --reset-fails) reset_fails=1 ;;
    --release-fails) release_fails=1 ;;
    --leak) leak=1 ;;
    --leak-big) leak=1; leak_big=1 ;;
  esac
done
here="$(cd "$(dirname "$0")" && pwd)"
leak_now() {
  [ "$leak" = 1 ] || return 0
  if [ "$verb" = env ]; then
    node "$here/run-leak-variants.mjs" >&2
    return 0
  fi
  local out
  out="$(node "$here/run-leak-variants.mjs")"
  echo "$out"
  echo "$out" >&2
  if [ "$leak_big" = 1 ] && [ "$verb" = prepare ]; then node "$here/run-leak-variants.mjs" big; fi
  if [ -n "${PDPP_STATE_DIR:-}" ] && [ -d "$PDPP_STATE_DIR" ]; then
    echo "$out" > "$PDPP_STATE_DIR/leak-$verb.log"
    : > "$PDPP_STATE_DIR/leak-name-${LEAK_PASS:-none}"
  fi
}
leak_now
case "$verb" in
  prepare) exit 0 ;;
  release) if [ "$release_fails" = 1 ]; then echo "fixture: release failed" >&2; exit 1; fi; exit 0 ;;
  reset) if [ "$reset_fails" = 1 ]; then echo "fixture: reset failed" >&2; exit 1; fi; exit 3 ;;
  env)
    if [ "$env_short" = 1 ]; then echo '{"FIXTURE_SECRET":"ab"}'
    elif [ "$env_nested" = 1 ]; then echo '{"FIXTURE_SECRET":{"deep":"s3cret-value-not-for-logs"}}'
    else echo '{"FIXTURE_SECRET":"s3cret-value-not-for-logs"}'; fi ;;
  up)
    if [ "$fail_up" = 1 ]; then echo "fixture: cannot start, the data folder is read-only" >&2; exit 1; fi
    if [ "$hang_up" = 1 ]; then exec sleep 3600; fi
    cd "$PDPP_STATE_DIR" || exit 1
    if [ "$echo_secret" = 1 ]; then echo "secret is s3cret-value-not-for-logs"; echo "secret is s3cret-value-not-for-logs" >&2; echo "secret is s3cret-value-not-for-logs" > "$PDPP_STATE_DIR/product.log"; fi
    env | sed 's/=.*//' | sort > "$PDPP_STATE_DIR/launcher-env-names.txt"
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
