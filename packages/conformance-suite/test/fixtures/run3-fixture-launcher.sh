#!/usr/bin/env bash
# A version 3 launcher for the run command's tests (contract section 4.1): `up` stays in the foreground, writes $PDPP_ENV_FILE
# once the product answers, and is stopped by the suite through its process group. Flags before the verb choose how it misbehaves:
#   --exit-early   `up` prints a reason and exits 1 before it writes the env file
#   --no-env-file  `up` starts the product but never writes the env file
#   --short-secret `up` writes FIXTURE_SECRET as a 2-character string
#   --rotate-owner-credential  mint a different private fixture credential on every up
#   --drop-owner-on-restart  with --rotate-owner-credential, only the first up gives OWNER_TOKEN
#   --fault-drop-owner  `fault` rewrites the env file with the same FIXTURE_SECRET and no OWNER_TOKEN (removal only)
#   --clock-rotate-owner  `clock` rewrites the env file with a new OWNER_TOKEN (the boot the move makes)
#   --ignore-term  the product ignores SIGTERM, so only SIGKILL ends it
#   --clock-wrong  `clock` moves the product's clock 10 s further than asked
#   --fail-on-stop `up` stops the product on SIGTERM and then exits 1 (a launcher that reports a clean stop as a failure)
#   --no-restart   a second `up` on the same state folder starts nothing and exits 1 (a product that does not restart)
#   fault          writes $PDPP_ENV_FILE again with a new FIXTURE_SECRET (a credential made again at the boot)
#   --built SHA    `prepare` reports SHA as the product commit it built (section 6.4); without it, it reports nothing
# `clock --advance N` / `--set-back N` moves the clock the product reports in its Date header (section 4.8).
set -u
verb="" built="" fail_on_stop=0 exit_early=0 no_env_file=0 short_secret=0 rotate_owner=0 drop_owner_restart=0 fault_drop_owner=0 clock_rotate_owner=0 ignore_term=0 clock_wrong=0 no_restart=0 config="" move="" seconds=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    prepare|up|down|release|clock|fault) verb="$1" ;;
    --config) shift; config="$1" ;;
    --built) shift; built="$1" ;;
    --change|--grant|--selector) shift ;;
    --advance|--set-back) move="$1"; shift; seconds="$1" ;;
    --clock-wrong) clock_wrong=1 ;;
    --no-restart) no_restart=1 ;;
    --exit-early) exit_early=1 ;;
    --fail-on-stop) fail_on_stop=1 ;;
    --no-env-file) no_env_file=1 ;;
    --short-secret) short_secret=1 ;;
    --rotate-owner-credential) rotate_owner=1 ;;
    --drop-owner-on-restart) drop_owner_restart=1 ;;
    --fault-drop-owner) fault_drop_owner=1 ;;
    --clock-rotate-owner) clock_rotate_owner=1 ;;
    --ignore-term) ignore_term=1 ;;
  esac
  shift
done
here="$(cd "$(dirname "$0")" && pwd)"
case "$verb" in
  prepare)
    echo "fixture: nothing to build"
    if [ -n "$built" ]; then printf '{"built":{"product":"%s"}}\n' "$built"; fi
    exit 0
    ;;
  release) exit 0 ;;
  # A product that parks on SIGTERM keeps what a later start reuses; only `down` ends it, so the fixture notes each call.
  down) if [ -d "${PDPP_STATE_DIR:-}" ]; then : > "$PDPP_STATE_DIR/down-ran"; fi; exit 0 ;;
  clock)
    # Like a real launcher's `clock`, which writes the instance's tokens back into the env file: it must be told where that is.
    : "${PDPP_ENV_FILE:?the suite sets PDPP_ENV_FILE}"
    offset=0
    if [ -f "$PDPP_STATE_DIR/clock-offset" ]; then offset="$(cat "$PDPP_STATE_DIR/clock-offset")"; fi
    if [ "$clock_wrong" = 1 ]; then seconds=$((seconds + 10)); fi
    if [ "$move" = "--advance" ]; then offset=$((offset + seconds)); else offset=$((offset - seconds)); fi
    echo "$offset" > "$PDPP_STATE_DIR/clock-offset"
    if [ "$clock_rotate_owner" = 1 ]; then
      clock_owner="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')" || exit 1
      printf '{"FIXTURE_SECRET":"%s","OWNER_TOKEN":"%s"}' "s3cret-value-not-for-logs" "$clock_owner" > "$PDPP_ENV_FILE"
    fi
    # A real launcher's move boots the product again: one that is down is started on the state folder.
    if [ -n "${PDPP_LISTEN_APP:-}" ] && ! curl -s -o /dev/null "http://127.0.0.1:$PDPP_LISTEN_APP/health"; then
      cd "$PDPP_STATE_DIR" || exit 1
      PORT="$PDPP_LISTEN_APP" IGNORE_TERM=0 "$(command -v node)" "$here/run3-fixture-server.mjs" >server.log 2>&1 < /dev/null &
      for _ in $(seq 1 100); do
        if grep -q listening server.log 2>/dev/null; then break; fi
        sleep 0.05
      done
    fi
    ;;
  up)
    if [ "$exit_early" = 1 ]; then echo "fixture: cannot start, the data folder is read-only" >&2; exit 1; fi
    cd "$PDPP_STATE_DIR" || exit 1
    if [ "$no_restart" = 1 ] && [ -f started ]; then echo "fixture: will not start again on this state folder" >&2; exit 1; fi
    restart=0
    if [ -f started ]; then restart=1; fi
    : > started
    printf '%s' "$config" > "$PDPP_STATE_DIR/config.json"
    printf '%s' "$PDPP_INSTANCE" > "$PDPP_STATE_DIR/instance-role"
    env | sed 's/=.*//' | sort > "$PDPP_STATE_DIR/launcher-env-names.txt"
    if [ "$ignore_term" = 1 ]; then trap '' TERM; fi
    owner_credential=""
    if [ "$rotate_owner" = 1 ]; then
      owner_credential="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')" || exit 1
    fi
    PORT="$PDPP_LISTEN_APP" IGNORE_TERM="$ignore_term" FIXTURE_OWNER_CREDENTIAL="$owner_credential" \
      "$(command -v node)" "$here/run3-fixture-server.mjs" >server.log 2>&1 < /dev/null &
    product=$!
    if [ "$fail_on_stop" = 1 ]; then trap 'kill "$product" 2>/dev/null; wait "$product"; exit 1' TERM; fi
    if [ "$no_env_file" = 0 ]; then
      for _ in $(seq 1 100); do
        if grep -q listening server.log 2>/dev/null; then break; fi
        sleep 0.05
      done
      secret="s3cret-value-not-for-logs"
      if [ "$short_secret" = 1 ]; then secret="ab"; fi
      if [ "$rotate_owner" = 1 ] && ! { [ "$drop_owner_restart" = 1 ] && [ "$restart" = 1 ]; }; then
        printf '{"FIXTURE_SECRET":"%s","OWNER_TOKEN":"%s"}' "$secret" "$owner_credential" > "$PDPP_ENV_FILE"
      else
        printf '{"FIXTURE_SECRET":"%s"}' "$secret" > "$PDPP_ENV_FILE"
      fi
    fi
    wait "$product"
    ;;
  fault)
    # The product comes back on the same state with a credential made again at its boot, and says so by writing the env file again.
    if [ "$fault_drop_owner" = 1 ]; then
      printf '{"FIXTURE_SECRET":"s3cret-value-not-for-logs"}' > "$PDPP_ENV_FILE"
    else
      printf '{"FIXTURE_SECRET":"s3cret-made-again-after-fault"}' > "$PDPP_ENV_FILE"
    fi
    printf '{"before":{"version":"1.0.0"},"after":{"version":"9000.1.0"}}\n'
    ;;
  *) exit 3 ;;
esac
