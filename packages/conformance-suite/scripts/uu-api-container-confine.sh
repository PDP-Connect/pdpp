#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Container-mode replacement for `test-sandbox --net none --pg 18 --mem 16G --timeout 1500`.
#
# On a bare host test-sandbox gives the run: no network (bwrap), CPU, memory and process limits (systemd-run
# cgroups), cleanup of every descendant (the cgroup scope), a private /tmp (bwrap), a host-wide run slot
# (flock) and a throwaway PostgreSQL 18. Inside the image the container provides the first four
# (`docker run --network none --memory --cpus --pids-limit --init --rm --read-only --tmpfs /tmp`, set by
# scripts/uu-api-container.sh). This script keeps the two things the container cannot promise on its own:
#
#   1. It refuses to run unless the network really is off (loopback only, no outbound route), so starting the
#      image by hand without `--network none` fails instead of assessing with a network.
#   2. It starts and stops the throwaway PostgreSQL 18 and applies the timeout.
#
# The host-wide run slot (flock) has no counterpart: one container is one run and nothing is shared.
set -euo pipefail
umask 077

inner=${1:?path to uu-api-target.sh}
: "${UU_API_REF:?}" "${UU_OUT:?}" "${UU_TARGET_COMMIT:?}" "${UU_DIAGNOSTICS:?}"

if [[ "$(id -u)" == 0 ]]; then
  echo "Refusing to run as root: PostgreSQL will not start, and the run needs no privilege." >&2
  exit 64
fi

# Property 1: no network.
for iface in /sys/class/net/*; do
  # Interfaces are directories (links to devices). Control files such as
  # bonding_masters, present in Docker Desktop's VM kernel, are not interfaces.
  [[ -d "$iface" ]] || continue
  [[ "$(basename -- "$iface")" == lo ]] && continue
  # That kernel also creates fallback tunnel devices (erspan0, gre0, sit0, ...)
  # in every network namespace. They stay administratively down and carry no
  # traffic, so only an interface with IFF_UP (flag 0x1) counts as a network.
  flags=$(< "$iface/flags") || flags=0x1
  (( flags & 0x1 )) || continue
  echo "Refusing to run: network interface $(basename -- "$iface") exists. Start the container with --network none." >&2
  exit 64
done
if timeout 3 bash -c 'exec 3<> /dev/tcp/1.1.1.1/443' 2> /dev/null; then
  echo "Refusing to run: an outbound connection succeeded." >&2
  exit 64
fi

scratch=$(mktemp -d /tmp/uu-assess.XXXXXX)
# initdb needs a passwd entry for the caller's user id, which an arbitrary `docker run --user` id lacks.
# Give only the PostgreSQL commands one through nss_wrapper.
printf 'assess:x:%s:%s::%s:/bin/bash\n' "$(id -u)" "$(id -g)" "$scratch" > "$scratch/passwd"
printf 'assess:x:%s:\n' "$(id -g)" > "$scratch/group"
pgrun() { LD_PRELOAD=/usr/local/lib/libnss_wrapper.so NSS_WRAPPER_PASSWD="$scratch/passwd" NSS_WRAPPER_GROUP="$scratch/group" "$@"; }
pg_bin=/usr/lib/postgresql/18/bin
pg_port=55447
pg_data=$scratch/pgdata
stop_pg() {
  pgrun "$pg_bin/pg_ctl" -D "$pg_data" -m immediate stop > /dev/null 2>&1 || true
  rm -rf "$scratch"
}
trap stop_pg EXIT

export TMPDIR=$scratch TEST_TMPDIR=$scratch TMP=$scratch TEMP=$scratch
mkdir -- "$pg_data"
pgrun "$pg_bin/initdb" -D "$pg_data" -U postgres -A trust --no-sync -E UTF8 > "$scratch/initdb.log" 2>&1 || { cat "$scratch/initdb.log" >&2; exit 70; }
printf "listen_addresses = '127.0.0.1'\nport = %s\nunix_socket_directories = '%s'\nfsync = off\nsynchronous_commit = off\nfull_page_writes = off\nmax_connections = 200\n" \
  "$pg_port" "$scratch" >> "$pg_data/postgresql.conf"
pgrun "$pg_bin/pg_ctl" -D "$pg_data" -w start > /dev/null 2>&1 || exit 70
ready=0
for _ in $(seq 1 150); do
  if pgrun "$pg_bin/pg_isready" -h 127.0.0.1 -p "$pg_port" > /dev/null 2>&1; then ready=1; break; fi
  sleep .1
done
[[ "$ready" == 1 ]] || exit 70
export PGHOST=127.0.0.1 PGPORT="$pg_port" PGUSER=postgres
export DATABASE_URL="postgres://postgres@127.0.0.1:$pg_port/postgres"

# Property 2: the same 1500-second limit test-sandbox applied. 124 (timed out) is not a report: exit 70.
rc=0
timeout --signal=TERM --kill-after=15 "${UU_ASSESS_TIMEOUT:-1500}" bash -c 'unset XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS; exec bash "$1" inner' _ "$inner" || rc=$?
exit "$rc"
