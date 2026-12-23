#!/usr/bin/env bash
# A version 3 launcher that starts the kit stand-in (run3-kit-stand-in-server.ts) on $PDPP_LISTEN_HTTP and writes the owner's
# credentials to $PDPP_ENV_FILE once it answers. Flags before the verb choose how it misbehaves:
#   --wrong-owner-token  the env file gives an owner credential the product does not accept
set -u
verb="" wrong_owner=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    prepare|up|down|release) verb="$1" ;;
    --config) shift ;;
    --wrong-owner-token) wrong_owner=1 ;;
  esac
  shift
done
here="$(cd "$(dirname "$0")" && pwd)"
case "$verb" in
  prepare|release|down) exit 0 ;;
  up)
    log="$PDPP_STATE_DIR/server.log"
    # Not a word of the requirements: the run refuses a hidden value that is.
    owner="stand-in-owner-5d2c"
    (cd "$here" && STAND_IN_OWNER_TOKEN="$owner" PORT="$PDPP_LISTEN_HTTP" exec "$(command -v node)" --import tsx "$here/run3-kit-stand-in-server.ts") >"$log" 2>&1 < /dev/null &
    product=$!
    for _ in $(seq 1 200); do
      if grep -q listening "$log" 2>/dev/null; then break; fi
      sleep 0.05
    done
    if [ "$wrong_owner" = 1 ]; then owner="not-the-owner-token"; fi
    printf '{"OWNER_TOKEN":"%s","OWNER_PASSWORD":"open sesame"}' "$owner" > "$PDPP_ENV_FILE"
    wait "$product"
    ;;
  *) exit 3 ;;
esac
