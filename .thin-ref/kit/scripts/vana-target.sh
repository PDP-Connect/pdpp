#!/usr/bin/env bash
# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Bring up the Vana Personal Server's composed PDPP AS + RS as a conformance
# target and tear it back down. The suite seeds its own records (conformance/v3/launch).
#
# Why this exists: the first runs against this target were a local untracked
# boot file plus a page of `POST ...` comments in a README. That is a recipe,
# not a procedure — nobody else could execute it. Everything about the boot that
# affects the published result is in this file.
#
# The commit under test is PERSONAL_SERVER_COMMIT in ../suite.env, a full SHA,
# never a branch name. conformance/v3/launch passes this repository as PDPP_VANA_PS
# and that commit as PDPP_VANA_REF. To assess another commit, override it:
#   VANA_PS_COMMIT=<sha> (passed to the launcher by --pass-env, README)
#
# Setting PDPP_VANA_RS_REF additionally merges a second ref into PDPP_VANA_REF,
# for the narrow case of testing a fix before it is on a branch. That is a
# debugging affordance, not the supported path: a result obtained that way is a
# result about a tree that exists only on the runner's disk, and the report
# must say so.
#
# Threat model (every check below is measured against this, so a new edge case
# is either inside it and fixed, or outside it and said so):
#   - One local operator runs this script. The operator owns the state directory
#     and the shell. It does not defend against a hostile local user.
#   - It must never report on a build other than the one it names, never lose
#     track of a server it started, never expose the dev token beyond the
#     operator, and never write outside its state directory.
#   - The server under test is untrusted DATA: nothing it returns is executed or
#     written to target.env unescaped (every value goes through printf %q).
#   - The suite finds this run through target.env: the target config reads its
#     base URL from the PDPP_VANA_BASE_URL exported there, so PDPP_VANA_PORT may
#     be anything. A hand-run suite that skips `eval "$(vana-target.sh env)"`
#     has no base URL and fails loudly, rather than guessing a port.
#
# Lifecycle safety, two rules, both learned the hard way:
#
# 1. `stop` kills ONLY the PID recorded in the state directory. It never
#    pattern-matches process names — a broad `pkill -f tsx` twice took out the
#    caller's own shell during development of another target launcher.
#
# 2. This script NEVER writes to the checkout it is pointed at. PDPP_VANA_PS is
#    read as a source of git objects and nothing else. The tree that is built
#    and booted is a private detached worktree under the state directory,
#    removed on `stop`. Before this rule existed, `compose` ran
#    `git checkout -B pdpp-conformance-composed <ref>` inside PDPP_VANA_PS; on
#    2026-09-18 that reset a live development branch three times and dropped a
#    pushed commit. `compose` now verifies the caller's HEAD and branch are
#    unchanged when it finishes, and test/vana-target-compose-guard.test.ts
#    fails if the script regains the ability to move a branch in a directory it
#    does not own.
#
# Usage:
#   vana-target.sh up      # compose, install, build, boot, wait for ready, set the owner's storage mode
#   vana-target.sh env     # print the export lines the launcher needs (eval this)
#   vana-target.sh status  # is the owned process alive and answering?
#   vana-target.sh stop    # terminate the owned PID and clean up temp state
#   vana-target.sh halt    # terminate the owned PID and keep its state (then `reboot` boots the same build again)
#
# Environment:
#   PDPP_VANA_PS         personal-server-ts checkout to run from (required; v3/launch passes this repository)
#   PDPP_VANA_REF        the commit to test         (default PERSONAL_SERVER_COMMIT in ../suite.env)
#   PDPP_VANA_RS_REF     optional extra ref to merge in (unsupported, see above)
#   PDPP_VANA_PORT       port to listen on          (default 8420)
#   PDPP_VANA_STATE_DIR  pid/db/log directory       (default $XDG_RUNTIME_DIR or ~/.cache, pdpp-vana-target-<port>)

set -euo pipefail

# 31958b7054fc6f023ce714453452943aa7e005d7, the first pin in suite.env, is
# personal-server-ts `main` of 2026-12-07 (v1.52.1). `main` carries both PDPP
# halves (routes/pdpp-auth.ts, pdpp/bootstrap.ts) and the PDPP-Version
# negotiation. Booting it differs from the earlier composed-branch pins in four
# ways this launcher handles: owner tokens are per source, a write names its
# source's method and a binding generation, the server refuses reads and writes
# until it hears the account mode (give_account_mode), and records are checked
# against their declaration at write time.
CONFORMANCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=../suite.env
. "$CONFORMANCE_DIR/suite.env"
VANA_REF="${PDPP_VANA_REF:-${PERSONAL_SERVER_COMMIT:?suite.env names no PERSONAL_SERVER_COMMIT}}"
# Empty on the supported path. See the header before setting it.
EXTRA_REF="${PDPP_VANA_RS_REF:-}"

PORT="${PDPP_VANA_PORT:-8420}"
# One stable per-user default, shared by every subcommand: `up` records the PID
# here and a later `stop`, `env` or `status` is a separate process that
# must find the same record. A fresh mktemp per call made each of them look at
# an empty directory, so `stop` exited 0 while the server kept running. The port
# is part of the name, so concurrent runs on different ports keep separate
# SQLite files. Ownership of the directory is still the `.pdpp-state-owner`
# marker, written by `up` (see claim_state_dir), and `stop` still verifies the
# recorded process identity before signalling anything.
if [ -n "${PDPP_VANA_STATE_DIR:-}" ]; then
  STATE_DIR="$PDPP_VANA_STATE_DIR"
else
  STATE_DIR="${XDG_RUNTIME_DIR:-${HOME:?HOME or XDG_RUNTIME_DIR must be set}/.cache}/pdpp-vana-target-$PORT"
fi
# Absolute from here on. The server is started from inside the tree under the
# state directory, so a relative path would name one place to the launcher and
# another to the server. -s keeps symlinks unresolved: a symlinked state dir is
# refused below, not silently followed.
STATE_DIR="$(realpath -m -s -- "$STATE_DIR")"
if [ -n "${PDPP_VANA_PS:-}" ]; then
  PDPP_VANA_PS="$(realpath -m -s -- "$PDPP_VANA_PS")"
  export PDPP_VANA_PS
fi
# Claim a state directory this script is about to write into, so `stop` may
# remove it. A directory is ours only if this script created it (it carries the
# marker with its own device:inode) or it did not exist or was empty. Anything
# else -- a symlink, or a directory that already holds files and no marker -- is
# refused: `up` writes the pid, log, token and tree there, and would otherwise
# overwrite same-named files the caller put in it.
claim_state_dir() {
  [ ! -L "$STATE_DIR" ] || die "state directory $STATE_DIR is a symlink; refusing to write through it."
  if [ -e "$STATE_DIR" ] && [ ! -d "$STATE_DIR" ]; then
    die "state directory $STATE_DIR is not a directory."
  fi
  if [ -d "$STATE_DIR" ] && [ -f "$STATE_DIR/.pdpp-state-owner" ]; then
    owns_dir "$STATE_DIR" "$STATE_DIR/.pdpp-state-owner" ||
      die "state directory $STATE_DIR has an owner marker that is not its own; refusing to use it."
    return 0
  fi
  if [ -e "$STATE_DIR" ] && [ -n "$(ls -A -- "$STATE_DIR")" ]; then
    die "state directory $STATE_DIR is not empty and this script does not own it. Choose an empty PDPP_VANA_STATE_DIR."
  fi
  (umask 077 && mkdir -p -- "$(dirname -- "$STATE_DIR")" "$STATE_DIR")
  stat -c '%d:%i' -- "$STATE_DIR" | write_private "$STATE_DIR/.pdpp-state-owner" ||
    die "could not record ownership of $STATE_DIR."
}

# One run at a time per state directory. `up` and `stop` each read the recorded
# server, decide, then change the directory and the process: two of them
# interleaved can orphan a server or write target.env naming one build while the
# other seeds a different one. So both hold an exclusive flock on the directory
# itself (fd 9) for their whole run; the second waits, then meets the first's
# result and takes the ordinary reuse-or-refuse path. The lock dies with the
# process, so a crash never leaves it held. PDPP_VANA_LOCK_WAIT_SECONDS bounds
# the wait (default an hour, longer than a cold build). The detached server is
# started with fd 9 closed (spawn_detached), or it would keep the lock forever.
# $1 = nocreate: lock only a directory that already exists (stop never creates).
lock_state_dir() {
  local wait="${PDPP_VANA_LOCK_WAIT_SECONDS:-3600}" attempt
  command -v flock >/dev/null 2>&1 || die "flock is required to serialize runs on $STATE_DIR."
  [ ! -L "$STATE_DIR" ] || die "state directory $STATE_DIR is a symlink; refusing to write through it."
  for attempt in 1 2 3 4 5; do
    if [ ! -e "$STATE_DIR" ] && [ "${1:-}" != nocreate ]; then
      (umask 077 && mkdir -p -- "$STATE_DIR") || die "could not create $STATE_DIR."
    fi
    exec 9<"$STATE_DIR" || { [ "${1:-}" = nocreate ] && return 1; die "cannot open $STATE_DIR to lock it."; }
    if ! flock -n 9; then
      log "another run holds the lock on $STATE_DIR; waiting up to ${wait}s"
      flock -w "$wait" 9 || die "timed out after ${wait}s waiting for another run on $STATE_DIR (lock held)."
    fi
    # A run that held the lock may have removed and recreated the directory
    # while we waited; the lock is only good if it is on the directory now there.
    if [ "$(stat -L -c '%d:%i' -- /proc/self/fd/9)" = "$(stat -c '%d:%i' -- "$STATE_DIR" 2>/dev/null)" ]; then
      return 0
    fi
    exec 9<&-
    if [ ! -e "$STATE_DIR" ] && [ "${1:-}" = nocreate ]; then
      return 1
    fi
  done
  die "could not lock $STATE_DIR: it kept being replaced."
}

# Start a server that outlives this script: its own session, no tty, the lock
# descriptor closed. Run it from the directory the server needs.
spawn_detached() {
  local log="$1"
  shift
  setsid nohup "$@" > "$log" 2>&1 < /dev/null 9>&- &
}

# Every file this script writes into the state directory. A symlink planted at
# any of them would carry a write (the dev token, the log, a pid) outside it.
STATE_FILES=(server.pid server.identity server.identity.tmp server.launch .pdpp-tree-owner
  .pdpp-state-owner server.log target.env declarations)
refuse_state_symlinks() {
  local name
  for name in "${STATE_FILES[@]}"; do
    [ ! -L "$STATE_DIR/$name" ] || die "$STATE_DIR/$name is a symlink; refusing to write through it."
  done
}

# Write stdin to $1 as a new owner-only file in the same directory, then rename
# it into place: the destination is replaced, never followed, so a pre-existing
# file keeps neither its mode nor its link. A symlink at the destination is refused.
write_private() {
  local dest="$1" tmp
  if [ -L "$dest" ]; then
    log "ERROR: $dest is a symlink; refusing to write through it."
    return 1
  fi
  tmp="$(umask 077 && mktemp -- "$(dirname -- "$dest")/.write.XXXXXX")" || return 1
  if cat > "$tmp" && mv -f -- "$tmp" "$dest"; then
    return 0
  fi
  rm -f -- "$tmp"
  return 1
}

PID_FILE="$STATE_DIR/server.pid"
PID_IDENTITY="$STATE_DIR/server.identity"
LAUNCH_FILE="$STATE_DIR/server.launch"
TREE_IDENTITY="$STATE_DIR/.pdpp-tree-owner"
LOG_FILE="$STATE_DIR/server.log"
ENV_FILE="$STATE_DIR/target.env"
BOOT_FILE_NAME="pdpp-conformance-boot.mts"
CLOCK_BOOT_FILE_NAME="pdpp-conformance-clock-boot.mts"

# The tree this script builds and boots: a private detached worktree of
# $PDPP_VANA_PS at $VANA_REF, created by `compose` and removed by `stop`.
# Everything that writes — npm install, the native rebuild, the generated boot
# file — writes HERE, never into the caller's checkout. See cmd_compose.
RUN_DIR="$STATE_DIR/tree"
# Full sha of the tree under test, set by cmd_compose and recorded in the report.
RUN_HEAD=""

SOURCE_ID="https://registry.pdpp.dev/connectors/spotify"
CLIENT_ID="music_recommendations"
REDIRECT_URI="https://app.example.com/callback"
# The second client registers this callback as well as REDIRECT_URI. Its host differs, so the two clients sit in different
# pairwise sectors (Core 1429: with no sector identifier URI, the sector is the redirect URI host).
OTHER_REDIRECT_URI="https://other-app.example.com/callback"
BASE_URL="http://127.0.0.1:$PORT"

# A SECOND, dedicated client registered with an operator-configured
# grantLifetimeSeconds, for AS-8's expired-grant oracle. Kept separate from
# CLIENT_ID above so the ordinary client's grants never expire mid-run — only
# grants issued to expiring_widget carry the short AS-imposed lifetime. This
# value must match conformance/v3/parameters.json's
# expiryFixture.grantLifetimeSeconds.
EXPIRY_CLIENT_ID="expiring_widget"
# A year: long enough that no case in a run sees a grant expire, while still
# giving the AS a configured lifetime to state in the approval artifact (7.2-2).
MAIN_GRANT_LIFETIME_SECONDS=31536000
# A THIRD ordinary client for the same owner and instance. The authorization
# cases that compare two clients' grants (otherClient) need one the server has
# registered exactly as it registered CLIENT_ID; it gets the same lifetime.
OTHER_CLIENT_ID="music_recommendations_other"
EXPIRY_GRANT_LIFETIME_SECONDS=3
# A FOURTH client for the real-time lifecycle cases (conformance lifecycle_expiry). A grant it issues ends
# LIFECYCLE_EXPIRY_GRANT_LIFETIME_SECONDS real seconds after issuance, so an expiry case waits that long on the
# product's real clock. Kept separate from expiring_widget (3 s), which AS-8 reads before expiry. Its lifetime is
# fixed here at boot, and the case's observed ending is its deadline.
LIFECYCLE_EXPIRY_CLIENT_ID="lifecycle_expiry"
LIFECYCLE_EXPIRY_GRANT_LIFETIME_SECONDS=20
# TWO clients for the requester-identity cases, one per registry trust state, registered at boot through the
# server's own client registry (pdpp.clients: client_name, app_approved; packages/core/src/schemas/server-config.ts).
# The same client_name, so the cases compare the same requester with and without the registry's approval. The server
# reads the registry once at boot and nothing writes it while running, so a case asks for the client in the state it
# needs instead of changing one client's registered identity. CLIENT_ID itself has no name: the bare state.
# These must match "identityClients" in conformance/v3/parameters.json.
IDENTITY_NAMED_CLIENT_ID="identity_named"
IDENTITY_APPROVED_CLIENT_ID="identity_approved"
IDENTITY_REGISTERED_NAME="Registered Requester"

# Both streams are declared on purpose. The stream-membership oracles (RS-2
# enforcement, RS-6 error classification) work by holding one stream OUT of the
# grant, so a single-stream deployment can only report `skip` on them.
GRANTED_STREAM="top_artists"
UNGRANTED_STREAM="saved_tracks"

# A THIRD stream, declared and seeded for two clauses the first two cannot reach
# between them. Both of its distinguishing properties are absences or shapes the
# spec assigns meaning to, so neither can be simulated:
#
#   - it declares NO consent_time_field. Core Section 5 makes that absence the
#     normative signal that a stream does not support time-range filtering, so
#     AS-2 (clauses 5.2-4, 6.8-2) and AS-11's v0.2 window case need a stream that
#     genuinely omits it. Naming a bogus field instead would test a different
#     rule -- a field the schema does not declare is a 5.2-3 validity error, not
#     a time-range-incapable stream.
#   - its primary_key names TWO columns, which is what RS-1's canonical-encoding
#     clause acts on. A single-column key is encoded as a bare string, so the
#     JSON-array form the clause governs never appears in a run without this.
#
# It carries no cursor_field for the same reason it carries no consent_time_field:
# the point is a stream that declines the optional temporal machinery, and adding
# a cursor would make it a partial case of the other two rather than its own
# thing. The RS sync oracles keep reading top_artists.
NO_TIME_STREAM="playlists"

# A FOURTH stream carrying a blob_ref field, plus the two blobs RS-1's byte-fetch
# cases need.
#
# Section 8 names GET /v1/blobs/:blob_id as one of the six read endpoints, but
# reaching it needs a persisted blob AND a record referencing it through a
# granted `blob_ref` field -- the suite can seed neither for itself, so all three
# RS-1 blob cases reported `skip`. Two blobs, not one: the negative case ("a
# blob_id alone does not grant access") is unobservable against a single blob,
# because a 404 on a made-up id proves nothing about a server that 404s
# everything. The second blob is real, persisted, and deliberately referenced by
# NO record in the granted stream.
BLOB_STREAM="media"
BLOB_MIME="image/jpeg"
# A SIXTH stream of the same source for the two excluded-reference blob cases (RS-1): its records carry two blob
# references, one granted and one the grant omits, and one record sits outside the window the window case freezes.
BLOB_PAIR_STREAM="media_pairs"

# A FIFTH stream, declared and seeded so the owner-side context cases have a stream whose every record is the
# run's own. Each case that pages, syncs or deletes as the owner reads only the records the target config lists
# for it (`disposableOwnerRecords`), so no owner read can return a record of the owner's real data. The count is
# above one (a page cursor needs two records) and far below 100 (a sync walk reads one page). Its schema has two
# required fields and four optional ones so a field selection can narrow it.
DISPOSABLE_STREAM="conformance_disposable"
# A SECOND stream of the same source with the same schema and count, so a client grant can cover two disposable
# streams and a page cursor or sync token can be offered under "another stream under the same grant" (RS-21). It is
# disposable like the first: the target config lists each of its records. The seeded streams the delete cases must
# not touch (top_artists, saved_tracks) stay undeclared as disposable.
DISPOSABLE_STREAM_2="conformance_disposable_2"

# The connector the AS-16 declaration cases submit candidate declarations for,
# and a fixed operator credential for the route that accepts them.
#
# Both exist because of how this server decides what it will accept. Its
# connector gate is derived from the scopes it actually holds
# (deriveSupportedConnectors, packages/server/src/pdpp/deployment.ts), so a
# declaration naming a source this deployment serves no data for is refused
# `untrusted_source` -- correctly, since a grant over data that cannot exist
# here is at best useless. The cases offer declarations for
# https://registry.pdpp.dev/connectors/conformance, so without a scope row under
# that connector every case's POSITIVE CONTROL is refused and all nine report
# skip. Seeding the scope row is what makes the deployment able to answer the
# question, and it is a deployment fact rather than a suite fiction: this server
# really does hold that scope.
#
# The row is a scope only -- no records are ingested under it, and no stream of
# it is declared. The seeded streams the RS oracles read are unchanged.
DECLARATION_CONNECTOR="conformance"
# Operator/control-plane credential (PS_ACCESS_TOKEN). The declaration route is
# mounted only when one is configured and gated on it, because a client able to
# submit its own declaration could declare itself authority over any source.
# Fixed rather than minted so the suite can be handed it: it is a throwaway
# local server's credential and authorizes nothing beyond this process.
OPERATOR_TOKEN="pdpp-conformance-operator-0000000000000000"

READY_TIMEOUT_SECONDS=180
# The public document host this machine offers for client metadata documents (v3/parts/hosted.json), when it has one.
if [ -z "${PDPP_RUN_DOCUMENT_HOST:-}" ] && [ -f "${HOME:-}/pdpp-conf-offload/doctunnel/host.json" ]; then
  export PDPP_RUN_DOCUMENT_HOST="$HOME/pdpp-conf-offload/doctunnel/host.json"
fi

log() { printf '[vana-target] %s\n' "$*" >&2; }

die() {
  log "ERROR: $*"
  exit 1
}

# $PORT is written into the generated boot file as a bare number and into the
# default state directory name, so anything but a plain decimal port is refused
# here, before any of it is generated.
[[ "$PORT" =~ ^[1-9][0-9]{0,4}$ ]] && [ "$PORT" -le 65535 ] ||
  die "PDPP_VANA_PORT must be a decimal port number from 1 to 65535, got: $PORT"

# The server log holds the dev token. Create it owner-only before the server
# writes it, so a group- or world-readable caller-supplied state directory does
# not expose it.
prepare_server_log() {
  if [ -L "$LOG_FILE" ]; then
    log "ERROR: $LOG_FILE is a symlink; refusing to write through it."
    return 1
  fi
  (umask 077 && : > "$LOG_FILE") && chmod 600 -- "$LOG_FILE"
}

require_checkout() {
  [ -n "${PDPP_VANA_PS:-}" ] ||
    die "PDPP_VANA_PS must point at a personal-server-ts checkout."
  [ -d "$PDPP_VANA_PS/packages/server" ] ||
    die "$PDPP_VANA_PS has no packages/server directory."
}

# Check out the ref under test INTO A DIRECTORY THIS SCRIPT OWNS.
#
# This script used to run `git checkout -B pdpp-conformance-composed $VANA_REF`
# directly inside $PDPP_VANA_PS. That is a destructive write to a directory the
# caller owns: it moves whatever branch the caller had checked out onto a ref
# this script chose. On 2026-09-18 it reset a live development branch three
# times and dropped a pushed commit from the local branch. A conformance runner
# has no business rewriting the history of the thing it is measuring.
#
# So: $PDPP_VANA_PS is now read ONLY as a source of git objects, never written.
# The tree that gets built and booted is $RUN_DIR, a private worktree under the
# state directory, removed on teardown. The caller's HEAD, branch, index and
# working tree are untouched, and `compose` verifies that afterwards.
cmd_compose() {
  require_checkout
  local -a git=(git -C "$PDPP_VANA_PS")

  # Everything below reads from the caller's object database. Record the exact
  # state we must not disturb, so the post-condition check has something real to
  # compare against rather than trusting that we wrote nothing.
  local before_head before_branch
  before_head=$("${git[@]}" rev-parse HEAD) || die "cannot read HEAD in $PDPP_VANA_PS"
  before_branch=$("${git[@]}" symbolic-ref --quiet HEAD || echo "DETACHED")

  # Resolve each requested ref to a commit ONCE. Checkout, merge and the launch
  # manifest all use these exact SHAs: a branch that moves while the build runs
  # must not turn the manifest into a record of a commit that was never built.
  RESOLVED_REF_SHA=$("${git[@]}" rev-parse --verify --quiet "$VANA_REF^{commit}") ||
    die "ref $VANA_REF not found in $PDPP_VANA_PS. Fetch it first:
  git -C $PDPP_VANA_PS fetch origin $VANA_REF"
  RESOLVED_RS_SHA=""
  if [ -n "$EXTRA_REF" ]; then
    RESOLVED_RS_SHA=$("${git[@]}" rev-parse --verify --quiet "$EXTRA_REF^{commit}") ||
      die "extra ref $EXTRA_REF not found in $PDPP_VANA_PS."
  fi

  # Uncommitted work in the caller's tree is no longer an obstacle — we do not
  # touch that tree — but it IS a correctness warning: those edits are not in
  # any commit, so they are not in the worktree we build from, and a caller
  # expecting to test them would otherwise get a silently different result.
  if [ -n "$("${git[@]}" status --porcelain --untracked-files=no)" ]; then
    log "NOTE: $PDPP_VANA_PS has uncommitted changes. They are NOT under test:"
    log "NOTE: this run builds $VANA_REF from a private worktree. Commit them"
    log "NOTE: and point PDPP_VANA_REF at the commit to include them."
  fi

  # Clear any worktree left by an earlier run THROUGH GIT, not with rm -rf: a
  # bare rm deletes the files and leaves the registration in the caller's
  # .git/worktrees, and the next `worktree add` then fails on a path git still
  # believes is in use. `compose` must be re-runnable against the same state dir.
  [ ! -L "$TREE_IDENTITY" ] || die "$TREE_IDENTITY is a symlink; refusing to write through it."
  remove_run_worktree || die "cannot replace an unowned or unremovable conformance worktree"
  mkdir -p "$(dirname "$RUN_DIR")"

  # --detach, never -B: a detached worktree creates no branch and moves none.
  # The composed branch NAME is deliberately gone from the supported path; the
  # ref under test is identified by its sha, which is what the report records.
  log "checking out $VANA_REF into a private worktree"
  "${git[@]}" worktree add --detach "$RUN_DIR" "$RESOLVED_REF_SHA" >/dev/null 2>&1 ||
    die "could not create a worktree for $VANA_REF under $RUN_DIR"
  stat -c '%d:%i' -- "$RUN_DIR" | write_private "$TREE_IDENTITY" ||
    die "could not record ownership of the worktree $RUN_DIR."

  local -a run_git=(git -C "$RUN_DIR")

  if [ -n "$EXTRA_REF" ]; then
    log "WARNING: merging $EXTRA_REF on top of $VANA_REF."
    log "WARNING: the result is a tree that exists only on this machine."
    log "WARNING: any report from this run must say so."
    # Merged inside OUR worktree, onto a detached HEAD. The merge commit lands
    # on no branch and disappears with the worktree.
    "${run_git[@]}" -c user.email=conformance@pdpp.invalid -c user.name=conformance \
      merge --no-edit "$RESOLVED_RS_SHA" >/dev/null 2>&1 ||
      die "merging $EXTRA_REF into $VANA_REF conflicts. Resolve it by hand and
re-run with PDPP_VANA_REF pointed at your merge commit, so the ref under test
names exactly what was tested."
  fi

  RUN_HEAD=$("${run_git[@]}" rev-parse HEAD)
  local head
  head=$("${run_git[@]}" rev-parse --short HEAD)
  log "  tree under test: $head (worktree $RUN_DIR)"

  # Fail closed if the AS is absent. A ref carrying only the RS passes every
  # check above and then produces a report full of skips that reads like a thin
  # result rather than the wrong target.
  [ -f "$RUN_DIR/packages/server/src/routes/pdpp-auth.ts" ] ||
    die "$head has no packages/server/src/routes/pdpp-auth.ts, so it serves no
authorization server and the consent journey cannot run. A resource-server-only
ref (e.g. feat/pdpp-record-storage-rs) is not a conformance target on its own --
use the integration owner's composed ref."

  # The post-condition, checked rather than asserted in a comment: the caller's
  # checkout is exactly where it was. If a future edit reintroduces a write to
  # $PDPP_VANA_PS, this fails loudly here instead of silently eating a commit.
  local after_head after_branch
  after_head=$("${git[@]}" rev-parse HEAD)
  after_branch=$("${git[@]}" symbolic-ref --quiet HEAD || echo "DETACHED")
  if [ "$before_head" != "$after_head" ] || [ "$before_branch" != "$after_branch" ]; then
    die "BUG: this script moved the caller's checkout $PDPP_VANA_PS
  from $before_branch @ $before_head
  to   $after_branch @ $after_head
That is exactly what it must never do. Restore with:
  git -C $PDPP_VANA_PS checkout $before_branch && git -C $PDPP_VANA_PS reset --hard $before_head"
  fi
}

cmd_build() {
  require_checkout
  # `--allow-git=root` is required because a dependency is a pinned git
  # reference. npm's default `allow-git=none` is a local POLICY setting, not a
  # network restriction — the registry is reachable either way. Scoped to root
  # so a transitive git dependency added later still has to be reviewed.
  # `--ignore-scripts` first because workspace `prepare` scripts build one
  # another before the links they need exist; native modules are built after.
  #
  # `npm ci`, never `npm install`: it installs exactly what the committed
  # package-lock.json says and never writes that file. `npm install` rewrote the
  # lockfile (it re-derives the "dev" flags), so every tree under test showed a
  # tracked edit, and that edit went into the run's subject pins (changesSha256).
  # The pins are meant to move only when the product commit moves.
  log "installing dependencies from the committed lockfile"
  (cd "$RUN_DIR" && npm ci --allow-git=root --no-audit --no-fund --ignore-scripts) ||
    die "dependency install failed; see the npm output above. \`npm ci\` also fails when package-lock.json
and a package.json disagree: that is a defect of the commit under test, not of this kit."

  # npm 12's install-script policy blocks preinstall/install/postinstall for
  # any dependency not covered by an `allowScripts` policy -- and blocks it as
  # a WARNING, not an error: `npm rebuild` still exits 0 with the native build
  # silently skipped. `--allow-scripts` can't fix this (project-scoped CLI use
  # is a hard npm error); the escape hatch is `--dangerously-allow-all-scripts`,
  # scoped here to only the three named packages this command rebuilds.
  # Verified below rather than trusted, since the exit code cannot tell us.
  log "building native modules"
  (cd "$RUN_DIR" && npm rebuild better-sqlite3 secp256k1 esbuild --dangerously-allow-all-scripts) ||
    die "native module build failed."

  (cd "$RUN_DIR" && node -e "require('better-sqlite3')(':memory:')") ||
    die "better-sqlite3 native binding did not build; npm rebuild exits 0 even
when its install scripts are blocked, so this checks the binding loads."

  log "building @opendatalabs/personal-server-ts-core"
  (cd "$RUN_DIR/packages/core" && npm run build) ||
    die "core build failed."
}

# Copy one of the server's fixture declarations (v3/server-declarations/$1.json) into the state directory, compact, as
# the boot reads it.
write_declaration() {
  node -e 'process.stdout.write(JSON.stringify(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))))' \
    -- "$CONFORMANCE_DIR/v3/server-declarations/$1.json" | write_private "$STATE_DIR/declarations/$1.json"
}

# The boot entrypoint is generated rather than committed to the server repo, so
# this script owns every input that shapes the run.
write_boot_file() {
  # The fixture sources the suite's cases write to and read from: resources (five streams), selection, operator (one
  # stream per write semantics), seed (one stream) and field refusal (three generated pdpp_fixture_ fields). Their scope
  # rows are derived from the same files inside the boot file.
  [ ! -L "$STATE_DIR/declarations" ] || die "$STATE_DIR/declarations is a symlink; refusing to write through it."
  mkdir -p "$STATE_DIR/declarations"
  local name
  for name in conformance-notes conformance-selection conformance-operator conformance-seed conformance-blobhttp; do
    write_declaration "$name" || die "could not write the $name declaration"
  done

  # The state directory is caller-supplied, so it enters the TypeScript source as
  # a JSON string literal, never interpolated bare.
  local STATE_JSON
  STATE_JSON="$(node -p 'JSON.stringify(process.argv[1])' -- "$STATE_DIR")" ||
    die "could not encode the state directory"

  # Account entry (PDPP_VANA_ENTRY=account, else the "entry" of conformance/vana-entry.json):
  # clients are served by Account, so the server is given Account's origin and its metadata names Account's authorize
  # page and pushed-request endpoint (packages/core/src/pdpp-http/pdpp-auth.ts). Account runs on the loopback port
  # vana-account.sh uses (PDPP_VANA_ACCOUNT_PORT, default 3184), named PDPP_VANA_ACCOUNT_HOST (default `localhost`) as Account names itself, so the
  # endpoints the metadata names are the origin that answers the client. Otherwise null, and the metadata is unchanged.
  local ACCOUNT_ENTRY_JSON
  ACCOUNT_ENTRY_JSON="$(node -e '
    const fs = require("node:fs");
    let entry = process.env.PDPP_VANA_ENTRY;
    if (entry === undefined) {
      try { entry = JSON.parse(fs.readFileSync(process.argv[1], "utf8")).entry; } catch { entry = undefined; }
    }
    const port = process.env.PDPP_VANA_ACCOUNT_PORT || "3184";
    const host = process.env.PDPP_VANA_ACCOUNT_HOST || "localhost";
    process.stdout.write(JSON.stringify(entry === "account" ? "http://" + host + ":" + port : null));
  ' -- "$CONFORMANCE_DIR/vana-entry.json")" || die "could not read the entry mode"

  write_private "$RUN_DIR/$BOOT_FILE_NAME" <<BOOT || die "could not write the generated boot file."
// Generated by conformance/scripts/vana-target.sh. Do not edit.
//
// Boots the composed PDPP AS + RS over plain HTTP. Configuration mirrors
// packages/server/src/pdpp-live-http-journey.test.ts, the integration lane's
// own verified recipe: a declaration file, a pre-registered client whose
// redirect_uri matches exactly, a data_files scope row per stream, and the
// owner signature. Nothing about the server is modified.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AddressInfo } from "node:net";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const MAIN_STATE = $STATE_JSON;
const ACCOUNT_ENTRY_ORIGIN: string | null = $ACCOUNT_ENTRY_JSON;
const clockState = process.argv[2] === "--disposable-clock" ? process.argv[3] : undefined;
if (
  process.argv[2] === "--disposable-clock" &&
  (!clockState || !process.send || resolve(clockState) === resolve(MAIN_STATE))
)
  throw new Error("The disposable boot requires a separate launcher-owned state directory and IPC");
const STATE = clockState ?? MAIN_STATE;

// A disposable server that the kit stops and starts again on the same state directory (the lifecycle restart)
// keeps its address: the first boot listens on a port the kernel picks and records the port it got, and a later boot
// of that directory reuses it. The first boot binds once; it does not reserve a port, release it and bind it again,
// which another process on a busy host could take in between.
const LOOPBACK_PORT_FILE = join(STATE, "loopback.port");
function recordedLoopbackPort(): number {
  if (!existsSync(LOOPBACK_PORT_FILE)) return 0;
  const previous = Number(readFileSync(LOOPBACK_PORT_FILE, "utf8").trim());
  if (!Number.isInteger(previous) || previous < 1 || previous > 65535)
    throw new Error("Invalid disposable loopback port");
  return previous;
}

const PORT = clockState ? recordedLoopbackPort() : $PORT;
if (clockState) {
  await mkdir(join(STATE, "declarations"), { recursive: true });
  for (const name of ["conformance-notes.json", "conformance-selection.json", "conformance-operator.json", "conformance-seed.json", "conformance-blobhttp.json"])
    await copyFile(join(MAIN_STATE, "declarations", name), join(STATE, "declarations", name));
}

// The owner is the run's own wallet. The launcher generated a key for this boot; it signs the master-key message
// here and the server takes its owner from that signature. Vana Account's page signs for the same wallet in the
// headless browser, so the server verifies a real owner signature. The key authorizes nothing beyond this process
// and its temp state directory.
// The disposable server keeps one owner wallet for the life of its state directory, so a restart on that directory
// is the same owner. The key file is mode 0600 in the launcher-owned temp directory and is removed with it.
const clockOwnerKeyFile = clockState ? join(STATE, "owner.key") : undefined;
const OWNER_KEY = clockOwnerKeyFile
  ? process.env.PDPP_CLOCK_OWNER_KEY
    ? process.env.PDPP_CLOCK_OWNER_KEY
    : existsSync(clockOwnerKeyFile)
    ? readFileSync(clockOwnerKeyFile, "utf8").trim()
    : (() => {
        const key = generatePrivateKey();
        writeFileSync(clockOwnerKeyFile, key + "\n", { mode: 0o600 });
        return key;
      })()
  : process.env.PDPP_VANA_OWNER_KEY;
if (!OWNER_KEY) throw new Error("PDPP_VANA_OWNER_KEY is not set: boot through scripts/vana-target.sh up.");
process.env.VANA_MASTER_KEY_SIGNATURE = await privateKeyToAccount(OWNER_KEY as \`0x\${string}\`).signMessage({
  message: "vana-master-key-v1",
});

// The operator credential the declaration-submission route is gated on. Read
// from the environment by bootstrap.ts, which mounts POST /pdpp/declarations
// only when one is present -- a submission surface with no credential fails
// open, so the server declines to offer it at all.
if (!clockState) process.env.PS_ACCESS_TOKEN = "$OPERATOR_TOKEN";
// A disposable server has the operator credential only when its launcher hands one over, so that the declaration route is
// mounted for a case that publishes through it. Every other disposable server stays as before.
else if (process.env.PDPP_CLOCK_OPERATOR_TOKEN) process.env.PS_ACCESS_TOKEN = process.env.PDPP_CLOCK_OPERATOR_TOKEN;
// The order-of-lookups trace for ordinary PDPP requests (read back with the operator credential above). The throwaway
// server this launcher boots keeps the last 1000 request transcripts in memory and records no keys or record contents.
// PDPP_VANA_LOOKUP_TRACE=0 boots the main server with the trace off: the observer-only comparison (the same requests, trace
// on and trace off, the same answers) runs against such a boot. Unset or any other value keeps it on, as shipped by the kit.
if (process.env.PDPP_VANA_LOOKUP_TRACE !== "0") process.env.PDPP_LOOKUP_TRACE = "1";

const SOURCE_ID = "$SOURCE_ID";
const CLIENT_ID = "$CLIENT_ID";
const OTHER_CLIENT_ID = "$OTHER_CLIENT_ID";
const REDIRECT = "$REDIRECT_URI";
const OTHER_REDIRECT = "$OTHER_REDIRECT_URI";
const EXPIRY_CLIENT_ID = "$EXPIRY_CLIENT_ID";
const EXPIRY_GRANT_LIFETIME_SECONDS = $EXPIRY_GRANT_LIFETIME_SECONDS;
const LIFECYCLE_EXPIRY_CLIENT_ID = "$LIFECYCLE_EXPIRY_CLIENT_ID";
const LIFECYCLE_EXPIRY_GRANT_LIFETIME_SECONDS = $LIFECYCLE_EXPIRY_GRANT_LIFETIME_SECONDS;
const IDENTITY_NAMED_CLIENT_ID = "$IDENTITY_NAMED_CLIENT_ID";
const IDENTITY_APPROVED_CLIENT_ID = "$IDENTITY_APPROVED_CLIENT_ID";
const IDENTITY_REGISTERED_NAME = "$IDENTITY_REGISTERED_NAME";
const MAIN_GRANT_LIFETIME_SECONDS = $MAIN_GRANT_LIFETIME_SECONDS;
// Account entry with the machine's document host: the main server's cases act as apps identified by a client document,
// as real apps are. Production registers no app, so this server then registers none of
// the kit's ordinary ones: no grant lifetime on the main app, no second app. Grant lifetime is a product feature that
// Vana's deployment leaves off, so it is measured in a second configuration: CLIENT_ID stays registered WITH its
// lifetime and is offered to the cases whose subject is the expiry the product assigns (suite \`lifetimeClient\`,
// \`withGrantLifetime\`), and the two dedicated expiry clients stay registered too. It is also the seed step's client
// (the owner's own authorize call that reads the instance handle). A disposable server is not changed here.
// PDPP_VANA_APPS=registered keeps every registered app.
const HOSTED_APPS = !clockState && ACCOUNT_ENTRY_ORIGIN !== null && Boolean(process.env.PDPP_VANA_CLIENT_DOCUMENT_TUNNEL) && process.env.PDPP_VANA_APPS !== "registered";
// One scope row per declared stream: declaration trust is derived from what the
// server actually serves, so a declaration is refused without a matching row.
// The third row is the AS-16 declaration cases' connector. This server derives
// its connector gate from the scopes it holds, so without a row here every
// candidate declaration those cases submit is refused as an untrusted source --
// including their positive controls, which turns nine cases into skips. No
// records are ingested under it and no stream of it is declared: the seeded
// streams the RS oracles read are exactly the two above.
//
// The family declaration-admission cases offer a candidate for the source
// \`urn:conformance:source:admission\`. This server serves only connectors it
// holds a scope for, so a missing row refuses every candidate -- the positive
// control included -- and the case would measure the operator's trust list
// rather than the AS's validation. A urn's connector name is its whole path
// ("conformance:source:admission"); the row below is the operator choosing to
// serve it, the same standing the third connector above has.
//
// The legacy declaration-admission cases offer their baseline for the source
// urn:pdpp:conformance:library. This server's connector gate reads a urn's whole
// path ("pdpp:conformance:library") and is built once, at boot, from the scope rows
// the index holds, so the row below is how the deployment comes to hold that
// connector. It is a scope only, like the two above: no record is ingested and no
// stream is declared. With it the server judges each submitted document on its
// merits instead of refusing the suite's valid baseline as an untrusted source.
const SCOPES = [
  "conformance:source:admission.declarations",
  "pdpp:conformance:library.declarations",
  "spotify.$GRANTED_STREAM",
  "spotify.$UNGRANTED_STREAM",
  "spotify.$NO_TIME_STREAM",
  "spotify.$BLOB_STREAM",
  "spotify.$BLOB_PAIR_STREAM",
  "spotify.$DISPOSABLE_STREAM",
  "spotify.$DISPOSABLE_STREAM_2",
  "$DECLARATION_CONNECTOR.declarations",
];

// The resources family's declaration, written beside the Spotify one: one scope row per stream.
const resourcesDeclarationPath = join(STATE, "declarations", "conformance-notes.json");
{
  const { readFileSync } = await import("node:fs");
  const resources = JSON.parse(readFileSync(resourcesDeclarationPath, "utf-8"));
  const connector = resources.source.id.split("/").filter(Boolean).pop();
  for (const stream of resources.streams) {
    SCOPES.push(\`\${connector}.\${stream.name}\`);
  }
}

// The selection fixture's declaration, the same way: one scope row per stream.
const selectionDeclarationPath = join(STATE, "declarations", "conformance-selection.json");
{
  const { readFileSync } = await import("node:fs");
  const selection = JSON.parse(readFileSync(selectionDeclarationPath, "utf-8"));
  const connector = selection.source.id.split("/").filter(Boolean).pop();
  for (const stream of selection.streams) {
    SCOPES.push(\`\${connector}.\${stream.name}\`);
  }
}

// The operator fixture's declaration, the same way: one scope row per stream.
const operatorDeclarationPath = join(STATE, "declarations", "conformance-operator.json");
{
  const { readFileSync } = await import("node:fs");
  const operator = JSON.parse(readFileSync(operatorDeclarationPath, "utf-8"));
  const connector = operator.source.id.split("/").filter(Boolean).pop();
  for (const stream of operator.streams) {
    SCOPES.push(\`\${connector}.\${stream.name}\`);
  }
}

// The seed fixture's declaration, the same way: one scope row per stream.
const seedDeclarationPath = join(STATE, "declarations", "conformance-seed.json");
{
  const { readFileSync } = await import("node:fs");
  const seed = JSON.parse(readFileSync(seedDeclarationPath, "utf-8"));
  const connector = seed.source.id.split("/").filter(Boolean).pop();
  for (const stream of seed.streams) {
    SCOPES.push(\`\${connector}.\${stream.name}\`);
  }
}

// The field-refusal fixture's declaration, the same way: one scope row per stream.
const blobhttpDeclarationPath = join(STATE, "declarations", "conformance-blobhttp.json");
{
  const { readFileSync } = await import("node:fs");
  const blobhttp = JSON.parse(readFileSync(blobhttpDeclarationPath, "utf-8"));
  const connector = blobhttp.source.id.split("/").filter(Boolean).pop();
  for (const stream of blobhttp.streams) {
    SCOPES.push(\`\${connector}.\${stream.name}\`);
  }
}

// The connector of each declared source: the method id the server is configured with.
const CONNECTOR_NOTES = JSON.parse(
  (await import("node:fs")).readFileSync(resourcesDeclarationPath, "utf-8")
).source.id.split("/").filter(Boolean).pop();
const CONNECTOR_SELECTION = JSON.parse(
  (await import("node:fs")).readFileSync(selectionDeclarationPath, "utf-8")
).source.id.split("/").filter(Boolean).pop();
const CONNECTOR_OPERATOR = JSON.parse(
  (await import("node:fs")).readFileSync(operatorDeclarationPath, "utf-8")
).source.id.split("/").filter(Boolean).pop();
const CONNECTOR_SEED = JSON.parse(
  (await import("node:fs")).readFileSync(seedDeclarationPath, "utf-8")
).source.id.split("/").filter(Boolean).pop();

const CONNECTOR_BLOBHTTP = JSON.parse(
  (await import("node:fs")).readFileSync(blobhttpDeclarationPath, "utf-8")
).source.id.split("/").filter(Boolean).pop();

const { ServerConfigSchema } = await import(
  "@opendatalabs/personal-server-ts-core/schemas"
);
const { createServer } = await import("./packages/server/src/bootstrap.js");
const { listenHttpServer } = await import("./packages/server/src/listen.js");
const { initializeDatabase } = await import(
  "./packages/server/src/storage/index-schema.js"
);

await mkdir(join(STATE, "declarations"), { recursive: true });
await mkdir(join(STATE, "data"), { recursive: true });

const declarationPath = join(STATE, "declarations", "spotify.json");
await writeFile(
  declarationPath,
  JSON.stringify({
    protocol_version: "0.1.0",
    source: { kind: "connector", id: SOURCE_ID },
    declaration_version: "2026-08-11",
    publisher: { id: "https://pdpp.dev/conformance-suite" },
    display: { name: "Spotify" },
    // One source-level view, a strict subset of $GRANTED_STREAM's schema. It names only fields that stream carries;
    // a view applies to a stream only by being requested on it. The suite's view cases read it through the
    // launcher's declaration file and the product's own routes.
    views: [{ name: "artist_basics", fields: ["id", "name"] }],
    selection_presets: [{ id: "basic", label: "basic", streams: [{ name: "$GRANTED_STREAM", fields: ["*"] }] }],
    streams: [
      {
        name: "$GRANTED_STREAM",
        description: "Seeded Spotify top artists for conformance tests.",
        display: { label: "Top artists" },
        semantics: "mutable_state",
        schema: {
          \$schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            genres: { type: "array", items: { type: "string" } },
            source_updated_at: { type: "string", format: "date-time" },
          },
          required: ["id"],
          additionalProperties: false,
        },
        primary_key: ["id"],
        cursor_field: "source_updated_at",
        consent_time_field: "source_updated_at",
        selection: { fields: true, resources: false },
      },
      {
        name: "$UNGRANTED_STREAM",
        description: "Seeded Spotify saved tracks for conformance tests.",
        display: { label: "Saved tracks" },
        semantics: "mutable_state",
        schema: {
          \$schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            id: { type: "string" },
            title: { type: "string" },
            artist: { type: "string" },
            source_updated_at: { type: "string", format: "date-time" },
          },
          // \`title\` is schema-required and sits OUTSIDE the primary key.
          //
          // RS-2/v0.2-schema-required-field-not-re-added needs exactly that
          // shape and nothing in this fixture had it: every stream's
          // \`required\` array was its primary key, and no narrowing may
          // withhold a key, so the case reported \`skip\` and a server that
          // re-adds schema-required members to keep its own records
          // validating was indistinguishable from a correct one. With
          // \`title\` required, the case keeps (id, artist,
          // source_updated_at) and withholds a member the schema demands.
          //
          // It is true of the seeded data rather than bolted onto it: every
          // record ingest_stream writes under the "tracks" shape already
          // carries a title, and a saved track without one is not a record
          // this connector could produce.
          //
          // saved_tracks and NOT top_artists, though top_artists is where a
          // required \`name\` would read more naturally. Declaring it there
          // makes RS-2/field-projection-not-exceeded and
          // RS-15/client-metadata-projection-closed report FALSE findings
          // against a conformant server, and the reason is worth recording
          // because the obvious fix is to move it back:
          //
          //   Both cases pick the first stream with two or more fields --
          //   top_artists -- narrow a v0.1 grant to the primary key alone,
          //   and judge the read against the fields the AS RESOLVED, since
          //   Core Section 5 lets a conforming AS widen a narrow request with
          //   the schema-required members. This AS does exactly that: asked
          //   for \`fields: ["id"]\` it issues a grant whose token response
          //   carries \`fields: ["id","name"]\`, and its RS then serves both.
          //   Consistent and conformant. But the resolved set reaches the
          //   cases through \`IssuedGrant.streams\`, which the Vana adapter
          //   fills from the /approve body -- and this deployment's /approve
          //   answers {redirect_uri, grant_id} with no grant in it, so the
          //   adapter falls back to the REQUESTED fields. The cases then
          //   compare a response carrying \`name\` against a frozen set of
          //   \`["id"]\` and report overbroad access.
          //
          // Until the adapter reads the resolved projection from the token
          // response's authorization_details (it already does for the v0.2
          // read-path cases), a schema-required member outside the key on
          // top_artists produces two fabricated failures. saved_tracks is
          // read by no v0.1 projection oracle -- it exists to be held OUT of
          // grants -- so the v0.2 case gets its narrowing and nothing else
          // changes.
          required: ["id", "title"],
          additionalProperties: false,
        },
        primary_key: ["id"],
        cursor_field: "source_updated_at",
        consent_time_field: "source_updated_at",
        // Conformance lane b3: this stream declares one range filter (RS-9's declared-filter case), a Core Section 5
        // member of a stream declaration; vana-personal-server.target.json (expectedOwnerMetadata.query) restates it
        // and must change with it. It declares no stream-level view: the product reads views from the source-level
        // \`views\` list only (packages/core/src/pdpp-http/stream-declarations.ts:41 at fe4271e1a).
        query: { range_filters: { source_updated_at: ["gte", "lte"] } },
        selection: { fields: true, resources: false },
      },
      {
        // Declares NO consent_time_field and NO cursor_field, and keys on two
        // columns. See NO_TIME_STREAM above: both properties are what the
        // clauses act on, and neither is expressible on the two streams above
        // without changing what they are for.
        name: "$NO_TIME_STREAM",
        description: "Seeded Spotify playlists for conformance tests.",
        display: { label: "Playlists" },
        semantics: "mutable_state",
        schema: {
          \$schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            owner_id: { type: "string" },
            playlist_id: { type: "string" },
            title: { type: "string" },
          },
          required: ["owner_id", "playlist_id"],
          additionalProperties: false,
        },
        primary_key: ["owner_id", "playlist_id"],
        selection: { fields: true, resources: false },
      },
      {
        // Carries a blob_ref field so a grant over this stream can authorize a
        // byte fetch. See BLOB_STREAM above.
        name: "$BLOB_STREAM",
        description: "Seeded media records referencing blobs, for conformance tests.",
        display: { label: "Media" },
        semantics: "mutable_state",
        schema: {
          \$schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            id: { type: "string" },
            caption: { type: "string" },
            blob_ref: {
              type: "object",
              properties: {
                blob_id: { type: "string" },
                mime_type: { type: "string", const: "$BLOB_MIME" },
              },
              required: ["blob_id", "mime_type"],
              additionalProperties: false,
            },
            source_updated_at: { type: "string", format: "date-time" },
          },
          required: ["id"],
          additionalProperties: false,
        },
        primary_key: ["id"],
        cursor_field: "source_updated_at",
        consent_time_field: "source_updated_at",
        selection: { fields: true, resources: false },
      },
      {
        // Two blob references per record, for the excluded-reference blob cases. See BLOB_PAIR_STREAM above.
        name: "$BLOB_PAIR_STREAM",
        description: "Seeded records with a granted and an ungranted blob reference, for conformance tests.",
        display: { label: "Media pairs" },
        semantics: "mutable_state",
        schema: {
          \$schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            id: { type: "string" },
            blob_ref: {
              type: "object",
              properties: {
                blob_id: { type: "string" },
                mime_type: { type: "string", const: "$BLOB_MIME" },
              },
              required: ["blob_id", "mime_type"],
              additionalProperties: false,
            },
            blob_ref_alt: {
              type: "object",
              properties: {
                blob_id: { type: "string" },
                mime_type: { type: "string", const: "$BLOB_MIME" },
              },
              required: ["blob_id", "mime_type"],
              additionalProperties: false,
            },
            source_updated_at: { type: "string", format: "date-time" },
          },
          required: ["id"],
          additionalProperties: false,
        },
        primary_key: ["id"],
        cursor_field: "source_updated_at",
        consent_time_field: "source_updated_at",
        selection: { fields: true, resources: false },
      },
      {
        // The owner-side context cases' disposable stream. See DISPOSABLE_STREAM above.
        name: "$DISPOSABLE_STREAM",
        description: "Disposable records for the owner-side context cases.",
        display: { label: "Disposable records" },
        semantics: "mutable_state",
        schema: {
          \$schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            id: { type: "string" },
            label: { type: "string" },
            event_at: { type: "string", format: "date-time" },
            note: { type: "string" },
            extra: { type: "string" },
          },
          required: ["id", "label"],
          additionalProperties: false,
        },
        primary_key: ["id"],
        cursor_field: "event_at",
        consent_time_field: "event_at",
        selection: { fields: true, resources: false },
      },
      {
        // The second disposable stream, same schema, for the RS-21 cross-stream case. See DISPOSABLE_STREAM_2 above.
        name: "$DISPOSABLE_STREAM_2",
        description: "Second disposable records for the owner-side and client context cases.",
        display: { label: "Second disposable records" },
        semantics: "mutable_state",
        schema: {
          \$schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            id: { type: "string" },
            label: { type: "string" },
            event_at: { type: "string", format: "date-time" },
            note: { type: "string" },
            extra: { type: "string" },
          },
          required: ["id", "label"],
          additionalProperties: false,
        },
        primary_key: ["id"],
        cursor_field: "event_at",
        consent_time_field: "event_at",
        selection: { fields: true, resources: false },
      },
    ],
    extensions: {},
  }),
  "utf-8"
);

const db = initializeDatabase(join(STATE, "index.db"));
const insertScope = db.prepare(
  \`INSERT OR IGNORE INTO data_files (file_id, path, scope, collected_at, size_bytes)
   VALUES (?, ?, ?, ?, ?)\`
);
SCOPES.forEach((scope, i) => {
  insertScope.run(
    \`file-\${i + 1}\`,
    \`\${scope.split(".").join("/")}/2026-01-01T00:00:00Z.json\`,
    scope,
    "2026-01-01T00:00:00Z",
    128
  );
});
db.close();

const config = ServerConfigSchema.parse({
  tunnel: { enabled: false },
  // The origin this server publishes in its own metadata document. Without it
  // the schema default (http://localhost:8080) stands, and every endpoint URL
  // in /pdpp/v1/.well-known/oauth-authorization-server points at a port
  // nothing is listening on -- including introspection_endpoint, which is how
  // the AS-3 and AS-9 cases are supposed to reach the resolved grant. That is a
  // gap in how the target is configured, not a server defect: the server
  // resolves its origin from config exactly as asked.
  // The clock boot is handed the origin of the proxy in front of it; the main boot is unchanged.
  server: { origin: clockState && process.argv[4] ? process.argv[4] : \`http://127.0.0.1:\${PORT}\` },
  // Account entry only. The main server always names Account; a disposable server does so only when its launcher asks
  // (PDPP_CLOCK_ACCOUNT_ENTRY, set in Account entry), and otherwise keeps its own entry.
  ...((!clockState || process.env.PDPP_CLOCK_ACCOUNT_ENTRY === "1") && ACCOUNT_ENTRY_ORIGIN ? { accountUrl: ACCOUNT_ENTRY_ORIGIN, allowLoopbackAccountUrl: true } : {}),
  pdpp: {
    enabled: true,
    // A disposable lifecycle server a case asked for with a short access-token lifetime (the launcher passes it only
    // then). The server's own setting; no other boot, and no other case, sees it.
    ...(clockState && process.env.PDPP_CLOCK_ACCESS_TOKEN_SECONDS && {
      accessTokenTtlSeconds: Number(process.env.PDPP_CLOCK_ACCESS_TOKEN_SECONDS),
    }),
    // A disposable server a case asked to run with a small per-grant read budget (the launcher passes it only then): the
    // server's own setting (pdpp.recordReadRate), so the case can spend the budget in a few reads. The measured server keeps
    // the product's default (burst 1000, 100 a second); no other boot, and no other case, sees this.
    ...(clockState && process.env.PDPP_CLOCK_RECORD_READ_BURST && process.env.PDPP_CLOCK_RECORD_READ_PER_SECOND && {
      recordReadRate: {
        enabled: true,
        burstRequests: Number(process.env.PDPP_CLOCK_RECORD_READ_BURST),
        requestsPerSecond: Number(process.env.PDPP_CLOCK_RECORD_READ_PER_SECOND),
      },
    }),
    // A disposable server a case asked to admit URL-hosted clients from named hosts only (the launcher passes it only then):
    // the server's own local admission policy (pdpp.urlHostedClientHosts). No other boot, and no other case, sees it.
    ...(clockState && process.env.PDPP_CLOCK_URL_HOSTED_CLIENT_HOSTS && {
      urlHostedClientHosts: process.env.PDPP_CLOCK_URL_HOSTED_CLIENT_HOSTS.split(",").filter(Boolean),
    }),
    declarationPaths: [declarationPath, resourcesDeclarationPath, selectionDeclarationPath, operatorDeclarationPath, seedDeclarationPath, blobhttpDeclarationPath],
    // A write names the method it goes through, and the server refuses one the
    // operator never configured for the source (method_inactive).
    // One method per declared source, id = the connector, as the server's own
    // live-journey recipe does. At boot the server registers the owner's one
    // connection to each source it holds a scope row for; the owner review
    // lists it and a write goes through it only once the source has a method.
    methods: [
      { method_id: "spotify", declaration_path: declarationPath },
      { method_id: CONNECTOR_NOTES, declaration_path: resourcesDeclarationPath },
      { method_id: CONNECTOR_SELECTION, declaration_path: selectionDeclarationPath },
      { method_id: CONNECTOR_OPERATOR, declaration_path: operatorDeclarationPath },
      { method_id: CONNECTOR_SEED, declaration_path: seedDeclarationPath },
      { method_id: CONNECTOR_BLOBHTTP, declaration_path: blobhttpDeclarationPath },
    ],
    // expiring_widget is registered alongside CLIENT_ID and given an
    // operator-configured grantLifetimeSeconds. CLIENT_ID has none, so its
    // grants are unaffected -- AS-8's expiry oracle exercises the SAME real
    // config-boundary policy PS's own bootstrap tests cover, not a suite-side
    // fabrication.
    clients: [
      // CLIENT_ID carries a LONG grantLifetimeSeconds, not none.
      //
      // Clause 7.2-2 requires the approval artifact to state grant expiry, and
      // this server computes one only for a client whose config gives it a
      // lifetime (grantExpiryFor, packages/server/src/pdpp/bootstrap.ts). With
      // no lifetime the artifact honestly has no expiry to state, and the
      // conformance run reported that absence as a server defect when it was a
      // gap in how the target was configured.
      //
      // A year, so nothing else in a run is affected: every case expecting an
      // ordinary grant to still work partway through still gets one. The SHORT
      // lifetime that AS-8's expiry oracle needs stays on its own dedicated
      // client below, for the reason recorded there.
      ...(HOSTED_APPS
        ? [
            { clientId: CLIENT_ID, redirectUris: [REDIRECT], grantLifetimeSeconds: MAIN_GRANT_LIFETIME_SECONDS },
            { clientId: EXPIRY_CLIENT_ID, redirectUris: [REDIRECT], grantLifetimeSeconds: EXPIRY_GRANT_LIFETIME_SECONDS },
            {
              clientId: LIFECYCLE_EXPIRY_CLIENT_ID,
              redirectUris: [REDIRECT],
              grantLifetimeSeconds: LIFECYCLE_EXPIRY_GRANT_LIFETIME_SECONDS,
            },
          ]
        : [
            { clientId: CLIENT_ID, redirectUris: [REDIRECT], grantLifetimeSeconds: MAIN_GRANT_LIFETIME_SECONDS },
            { clientId: OTHER_CLIENT_ID, redirectUris: [REDIRECT, OTHER_REDIRECT], grantLifetimeSeconds: MAIN_GRANT_LIFETIME_SECONDS },
            {
              clientId: EXPIRY_CLIENT_ID,
              redirectUris: [REDIRECT],
              grantLifetimeSeconds: EXPIRY_GRANT_LIFETIME_SECONDS,
            },
            {
              clientId: LIFECYCLE_EXPIRY_CLIENT_ID,
              redirectUris: [REDIRECT],
              grantLifetimeSeconds: LIFECYCLE_EXPIRY_GRANT_LIFETIME_SECONDS,
            },
          ]),
      // The requester-identity states (see IDENTITY_NAMED_CLIENT_ID above). Same lifetime as the main client.
      { clientId: IDENTITY_NAMED_CLIENT_ID, redirectUris: [REDIRECT], client_name: IDENTITY_REGISTERED_NAME, grantLifetimeSeconds: MAIN_GRANT_LIFETIME_SECONDS },
      { clientId: IDENTITY_APPROVED_CLIENT_ID, redirectUris: [REDIRECT], client_name: IDENTITY_REGISTERED_NAME, app_approved: true, grantLifetimeSeconds: MAIN_GRANT_LIFETIME_SECONDS },
      // A confidential client, registered only when the launch names its secret (PDPP_VANA_CONFIDENTIAL_CLIENT_SECRET).
      // The token endpoint then checks client_secret_basic and client_secret_post against it (pdpp-auth.ts).
      ...(process.env.PDPP_VANA_CONFIDENTIAL_CLIENT_SECRET
        ? [{ clientId: "confidential_probe", redirectUris: [REDIRECT], grantLifetimeSeconds: MAIN_GRANT_LIFETIME_SECONDS, clientSecret: process.env.PDPP_VANA_CONFIDENTIAL_CLIENT_SECRET }]
        : []),
    ],
  },
});

const ctx = await createServer(config, {
  serverDir: STATE,
  dataDir: join(STATE, "data"),
  ...(clockState && {
    outboundFetch: async () => { throw new Error("Outbound calls are not available in the disposable fixture"); },
  }),
});
if (clockState) {
  if (!ctx.serverOwner) throw new Error("Missing the synthetic clock fixture owner");
  await ctx.accountModeAuthority.submitEvidence({ owner: ctx.serverOwner, state: "off" });
}

let bound: AddressInfo | undefined;
const listener = await listenHttpServer({
  fetch: ctx.app.fetch,
  port: PORT,
  hostname: "127.0.0.1",
  onListening: (info: AddressInfo) => {
    bound = info;
  },
});
if (clockState && PORT === 0) writeFileSync(LOOPBACK_PORT_FILE, String(bound!.port) + "\n", { mode: 0o600 });

if (clockState) {
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void (async () => {
      await new Promise<void>((ok) => listener.close(() => ok()));
      await ctx.cleanup();
    })().then(() => process.exit(0), () => process.exit(1));
  };
  process.once("SIGTERM", stop);
  process.once("disconnect", stop);
  if (!process.connected) stop();
  else process.send?.({
    ready: true,
    baseUrl: \`http://127.0.0.1:\${bound?.port ?? PORT}\`,
    ownerBootstrapToken: ctx.devToken,
    clientId: CLIENT_ID,
    redirectUri: REDIRECT,
    sourceId: SOURCE_ID,
  });
} else {
  // The main launcher's existing private readiness record.
  console.log(
  JSON.stringify({
    ready: true,
    baseUrl: \`http://127.0.0.1:\${bound?.port ?? PORT}\`,
    devToken: ctx.devToken,
    // The owner the server acts for: the name account-mode evidence is given about.
    owner: ctx.serverOwner,
    clientId: CLIENT_ID,
    redirectUri: REDIRECT,
    sourceId: SOURCE_ID,
  })
);
}
BOOT

  # Keep the existing flag and boot filename for callers. The disposable server uses ordinary product time.
  write_private "$RUN_DIR/$CLOCK_BOOT_FILE_NAME" <<'CLOCK_BOOT' || die "could not write the disposable boot file."
process.argv.splice(2, 0, "--disposable-clock");
await import("./pdpp-conformance-boot.mts");
CLOCK_BOOT
}

# Poll for the readiness line the boot file prints, rather than sleeping a fixed
# interval: boot time varies with cold caches and machine load, so a fixed sleep
# is either wasteful or flaky and reports nothing useful when it fails.
wait_until_ready() {
  local deadline=$((SECONDS + READY_TIMEOUT_SECONDS))
  while [ "$SECONDS" -lt "$deadline" ]; do
    if recorded_process_alive && grep -q '"ready":true' "$LOG_FILE" 2>/dev/null &&
      curl -fsS -o /dev/null --connect-timeout 2 --max-time 3 \
        "$BASE_URL/.well-known/oauth-protected-resource" 2>/dev/null; then
      log "ready after ~${SECONDS}s on :$PORT"
      return 0
    fi
    if [ -f "$PID_FILE" ] && ! kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
      log "server process exited during startup; private diagnostic log: $LOG_FILE"
      return 1
    fi
    sleep 2
  done
  log "not ready within ${READY_TIMEOUT_SECONDS}s; private diagnostic log: $LOG_FILE"
  return 1
}

# True only if the recorded PID is the very process this script started: same
# boot and same start tick, the identity `stop` also checks. kill -0 alone says
# only that SOME process holds the number, and PIDs are reused.
recorded_process_alive() {
  local pid live recorded
  [ -f "$PID_FILE" ] && [ -f "$PID_IDENTITY" ] && [ ! -L "$PID_IDENTITY" ] || return 1
  pid="$(cat -- "$PID_FILE")"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  # Both sides must be a real "<boot id> <start tick>". An empty recorded
  # identity compared with a failed, silent lookup is "equal" and must not pass.
  live="$(process_identity "$pid" 2>/dev/null)" || return 1
  recorded="$(cat -- "$PID_IDENTITY")"
  [[ "$live" =~ ^[^[:space:]]+\ [0-9]+$ ]] || return 1
  [ "$live" = "$recorded" ]
}

# What the caller asked this run to test: the requested refs as typed AND the
# commits they resolve to now. A branch name that has moved is a different
# build, so the name alone is not an identity.
launch_request() {
  # After compose, the SHAs it resolved and built; before it, the refs resolved now.
  local ref_sha="${RESOLVED_REF_SHA:-}" rs_sha="${RESOLVED_RS_SHA:-}"
  if [ -z "$ref_sha" ]; then
    ref_sha="$(git -C "$PDPP_VANA_PS" rev-parse --verify --quiet "$VANA_REF^{commit}")" || return 1
    if [ -n "$EXTRA_REF" ]; then
      rs_sha="$(git -C "$PDPP_VANA_PS" rev-parse --verify --quiet "$EXTRA_REF^{commit}")" || return 1
    fi
  fi
  printf 'ref=%s\nref_sha=%s\nrs_ref=%s\nrs_sha=%s\nport=%s\n' "$VANA_REF" "$ref_sha" "$EXTRA_REF" "$rs_sha" "$PORT"
}

# Record the build a fresh launch is about to boot, atomically (temp file in the
# same directory, then rename), so a crash never leaves a half-written record.
write_launch_manifest() {
  local request tmp
  # A record with no built head cannot later prove which tree it describes.
  [ -n "$RUN_HEAD" ] || return 1
  request="$(launch_request)" || return 1
  tmp="$(mktemp -- "$STATE_DIR/.server.launch.XXXXXX")" || return 1
  printf '%s\nhead=%s\n' "$request" "$RUN_HEAD" > "$tmp" && mv -f -- "$tmp" "$LAUNCH_FILE"
}

# True only if the recorded launch is for exactly the refs and commits now
# requested. No record, an unreadable request or any difference is a mismatch.
launch_manifest_matches() {
  local request recorded recorded_head
  [ -f "$LAUNCH_FILE" ] && [ ! -L "$LAUNCH_FILE" ] || return 1
  request="$(launch_request)" || return 1
  [ -n "$request" ] || return 1
  recorded="$(grep -v '^head=' -- "$LAUNCH_FILE")" || return 1
  [ "$recorded" = "$request" ] || return 1
  # The tree on disk must still be the commit that was recorded as built.
  recorded_head="$(sed -n 's/^head=//p' -- "$LAUNCH_FILE")"
  [ -n "$recorded_head" ] || return 1
  [ "$(git -C "$RUN_DIR" rev-parse HEAD 2>/dev/null)" = "$recorded_head" ] || return 1
}

# The owner address of this launch's wallet key, computed from the key the launcher generated with node's own
# secp256k1 and keccak-256 (node:crypto), in a separate process run outside the product tree: no module from the
# assessed product's install is loaded. It is evidence the server did not supply. Prints the lowercased address, or
# nothing when the key is not a 32-byte hex key, node lacks keccak-256 or secp256k1, or the result is not a strict
# lowercase 20-byte address: then the kit supplies no private subject and those cases stay Not run.
derive_owner_address() {
  [ -n "${PDPP_VANA_OWNER_KEY:-}" ] || return 0
  local derived
  derived=$(cd / && PDPP_VANA_OWNER_KEY="$PDPP_VANA_OWNER_KEY" node --input-type=module -e '
    import { createECDH, createHash } from "node:crypto";
    const key = process.env.PDPP_VANA_OWNER_KEY ?? "";
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) process.exit(0);
    const ecdh = createECDH("secp256k1");
    ecdh.setPrivateKey(Buffer.from(key.slice(2), "hex"));
    const publicKey = ecdh.getPublicKey(null, "uncompressed").subarray(1);
    process.stdout.write("0x" + createHash("keccak-256").update(publicKey).digest("hex").slice(-40));
  ' 2>/dev/null) || return 0
  if [[ "$derived" =~ ^0x[0-9a-f]{40}$ ]]; then
    printf '%s' "$derived"
  fi
}

# target.env is meant for `eval`, so every value goes through printf %q: a token
# or path containing a space, quote or `$(...)` must come back out unchanged and
# never be executed.
write_target_env() {
  local dev_token="$1" target_version="$2" owner_address="${3:-}" derived_address="${4:-}"
  {
    printf 'export PDPP_VANA_OWNER_TOKEN=%q\n' "$dev_token"
    # The owner wallet: its address is the server's owner, and the headless owner step signs with its key.
    if [ -n "$owner_address" ] && [ -n "${PDPP_VANA_OWNER_KEY:-}" ]; then
      printf 'export PDPP_VANA_OWNER_ADDRESS=%q\n' "$owner_address"
      printf 'export PDPP_VANA_OWNER_KEY=%q\n' "$PDPP_VANA_OWNER_KEY"
    fi
    # The address computed from the key outside the server (derive_owner_address). When there is none, the line
    # unsets it, so eval in a shell that kept an earlier launch's value cannot carry that stale subject into this run.
    if [ -n "$derived_address" ]; then
      printf 'export PDPP_VANA_OWNER_ADDRESS_DERIVED=%q\n' "$derived_address"
    else
      printf 'unset PDPP_VANA_OWNER_ADDRESS_DERIVED\n'
    fi
    printf 'export PDPP_VANA_TARGET_VERSION=%q\n' "$target_version"
    # Static declarations rely on the actual built tree, not a label or short ref. The commit names the build; the
    # packages tree is what the declarations cite, so a commit that changes only the kit keeps them and a change
    # under packages/ drops them.
    local built_commit built_packages_tree
    if built_commit="$(git -C "$RUN_DIR" rev-parse --verify HEAD 2>/dev/null)"; then
      printf 'export PDPP_VANA_TARGET_COMMIT=%q\n' "$built_commit"
    else
      printf 'unset PDPP_VANA_TARGET_COMMIT\n'
    fi
    if built_packages_tree="$(git -C "$RUN_DIR" rev-parse --verify HEAD:packages 2>/dev/null)"; then
      printf 'export PDPP_VANA_TARGET_PACKAGES_TREE=%q\n' "$built_packages_tree"
    else
      printf 'unset PDPP_VANA_TARGET_PACKAGES_TREE\n'
    fi
    # The operator credential, exported rather than committed for the same
    # reason as the owner token: a target config carries the NAME of the
    # variable, never the value.
    printf 'export PDPP_VANA_OPERATOR_TOKEN=%q\n' "$OPERATOR_TOKEN"
    # Where this run listens, so the suite follows PDPP_VANA_PORT.
    printf 'export PDPP_VANA_BASE_URL=%q\n' "$BASE_URL"
    printf 'export PDPP_VANA_DECLARATION_PATH=%q\n' "$STATE_DIR/declarations/spotify.json"
    # The generated boot file is this deployment's role manifest: one process serves the
    # authorization server (/pdpp/v1) and the resource server (/v1). The suite hashes it
    # as the evidence that the deployment is co-located.
    printf 'export PDPP_VANA_ROLE_MANIFEST=%q\n' "$RUN_DIR/$BOOT_FILE_NAME"
    if [ -f "$RUN_DIR/$CLOCK_BOOT_FILE_NAME" ]; then
      printf 'export PDPP_VANA_CLOCK_BOOT=%q\n' "$RUN_DIR/$CLOCK_BOOT_FILE_NAME"
    fi
  } | write_private "$ENV_FILE"
}

# The version string the report carries: the base ref as typed, the short sha
# of the tree that was built, and -- when PDPP_VANA_RS_REF merged a second ref
# in -- that ref, the commit it resolved to, and a plain statement that the tree
# is a local merge that exists only on the runner's disk.
compose_target_version() {
  local version
  version="personal-server-ts@$VANA_REF $(git -C "$RUN_DIR" rev-parse --short HEAD)"
  if [ -n "$EXTRA_REF" ]; then
    version="$version +merged $EXTRA_REF@$RESOLVED_RS_SHA (local merge)"
  fi
  printf '%s' "$version"
}

# Start the server and record its PID and identity. The child exists before its
# record does, so any failure between the two must end THAT child: with no
# record, no later `stop` or `status` could ever find it. The child is our own
# just-spawned background job (a zombie holds its PID until reaped), so killing
# it by number is not a reused-PID risk. $1.. = the command to run in $RUN_DIR.
launch_server() {
  (
    cd "$RUN_DIR"
    spawn_detached "$LOG_FILE" "$@"
    local pid=$! identity=""
    if identity="$(process_identity "$pid" 2>/dev/null)" && [ -n "$identity" ] &&
      printf '%s\n' "$pid" | write_private "$PID_FILE" &&
      printf '%s\n' "$identity" | write_private "$PID_IDENTITY"; then
      exit 0
    fi
    kill -KILL "$pid" 2>/dev/null || true
    rm -f -- "$PID_FILE" "$PID_IDENTITY"
    exit 1
  )
}

# End the server this run recorded, after it failed to become ready. It ends the
# process only when the recorded identity confirms it is still the process this
# run started. When the identity is missing or does not match, the PID may now
# belong to something else, so nothing is signalled and the records stay for
# `stop` and the operator to inspect.
teardown_recorded_server() {
  local pid
  [ -f "$PID_FILE" ] && [ ! -L "$PID_FILE" ] || return 0
  pid="$(cat -- "$PID_FILE")"
  if [[ "$pid" =~ ^[0-9]+$ ]]; then
    if [ -f "$PID_IDENTITY" ] && [ ! -L "$PID_IDENTITY" ] &&
      stop_owned_process "$pid" "$(cat -- "$PID_IDENTITY")"; then
      rm -f -- "$PID_FILE" "$PID_IDENTITY"
      return 0
    fi
    log "could not confirm that PID $pid is still the server this run started; leaving it and its records ($PID_FILE) untouched."
    return 1
  fi
  rm -f -- "$PID_FILE" "$PID_IDENTITY"
}

cmd_up() {
  require_checkout
  lock_state_dir
  claim_state_dir
  refuse_state_symlinks

  if recorded_process_alive; then
    launch_manifest_matches || die "PID $(cat "$PID_FILE") is a live server in $STATE_DIR that does not match the requested build (a different build or ref, or no launch record). Run \`$0 stop\` first, or choose another PDPP_VANA_STATE_DIR."
    log "already running as PID $(cat "$PID_FILE"); reusing it."
    wait_until_ready && tell_account_mode
    return
  fi

  rm -f -- "$LAUNCH_FILE" "$ENV_FILE"
  cmd_compose
  cmd_build
  write_boot_file
  write_launch_manifest || die "could not record the launch manifest."

  # The owner wallet of this boot: a fresh key the server signs the master-key message with (see the boot file).
  PDPP_VANA_OWNER_KEY="0x$(openssl rand -hex 32)" || die "could not generate the owner wallet key."
  export PDPP_VANA_OWNER_KEY
  # Before the server exists, so the address cannot have come from it.
  local derived_address
  derived_address=$(derive_owner_address)

  log "starting server (state $STATE_DIR)"
  prepare_server_log || die "could not create the server log."
  launch_server node --import tsx "$BOOT_FILE_NAME" || die "could not record the server identity."
  log "owned PID $(cat "$PID_FILE"), log $LOG_FILE"

  if ! wait_until_ready; then
    teardown_recorded_server || true
    die "server did not become ready."
  fi

  # The per-boot owner token goes to a file in the disposable state directory,
  # never to the committed target config.
  local dev_token
  dev_token=$(grep -o '{"ready":true.*}' "$LOG_FILE" | tail -1 |
    python3 -c 'import json,sys;print(json.load(sys.stdin)["devToken"])') ||
    die "could not read the dev token from $LOG_FILE"
  # The version recorded in the report is the HEAD of the tree we BUILT, read
  # from our own worktree. It used to be read from $PDPP_VANA_PS, which was only
  # ever correct because the script had just rewritten that checkout to match --
  # i.e. the report's provenance depended on the destructive behaviour removed
  # above. Now the two are independent and this names the tree actually booted.
  local target_version
  target_version="$(compose_target_version)"

  local owner_address
  owner_address=$(grep -o '{"ready":true.*}' "$LOG_FILE" | tail -1 |
    python3 -c 'import json,sys;print(json.load(sys.stdin)["owner"])') ||
    die "could not read the owner address from $LOG_FILE"
  # The address derived from the launcher's key must be the owner this boot reported; otherwise the run is not the
  # identity the key made, and the kit must not assess it.
  if [ -n "$derived_address" ] && [ "$derived_address" != "$(printf '%s' "$owner_address" | tr '[:upper:]' '[:lower:]')" ]; then
    teardown_recorded_server || true
    : > "$ENV_FILE" # an earlier launch's env must not be eval-ed for this run
    die "the owner address derived from this launch's key does not match the owner the server booted with."
  fi
  write_target_env "$dev_token" "$target_version" "$owner_address" "$derived_address"

  tell_account_mode
}

# The `compose` verb as an operator runs it. Unlike `up`, which calls cmd_compose
# under its own lock, this entry point must take the same guards: it replaces
# the worktree a running server executes from, and writes a tree and identity
# into the state directory.
cmd_compose_verb() {
  require_checkout
  lock_state_dir
  claim_state_dir
  refuse_state_symlinks
  if recorded_process_alive; then
    die "PID $(cat "$PID_FILE") is a live server in $STATE_DIR; refusing to replace its tree. Run \`$0 stop\` first, or choose another PDPP_VANA_STATE_DIR."
  fi
  cmd_compose
}

cmd_env() {
  [ -d "$STATE_DIR" ] && [ ! -L "$STATE_DIR" ] || die "no owned state directory at $STATE_DIR; run \`$0 up\` first."
  lock_state_dir
  refuse_state_symlinks
  owns_dir "$STATE_DIR" "$STATE_DIR/.pdpp-state-owner" || die "state directory $STATE_DIR is not owned by this conformance run."
  recorded_process_alive && launch_manifest_matches || die "no matching owned server is running in $STATE_DIR; run \`$0 up\` first."
  [ -f "$ENV_FILE" ] && [ ! -L "$ENV_FILE" ] || die "no target.env in $STATE_DIR; run \`$0 up\` first."
  cat -- "$ENV_FILE"
}

# Tell the server what the owner's Account would: this owner has not switched to
# stream sync ("off"). Until it hears an answer the server refuses every record
# write and read with ACCOUNT_MODE_UNKNOWN (503), by design: it never guesses a
# person's storage mode. A deployed server hears it from the Account through
# POST /v1/account-mode/evidence; this run plays that one message, with the boot
# credential, the way Account would for a person who never switched. "off" is
# the mode of a person who has not switched, and the one the records seeded here
# and read by the suite live in. A tree with no such route (an older pin) has no
# mode to set.
give_account_mode() {
  local owner status
  owner=$(grep -o '{"ready":true.*}' "$LOG_FILE" | tail -1 |
    python3 -c 'import json,sys;print(json.load(sys.stdin).get("owner",""))' 2>/dev/null) || owner=""
  [ -n "$owner" ] || return 0
  status=$(curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 5 --max-time 30 \
    -X POST "$BASE_URL/v1/account-mode/evidence" \
    -H "authorization: Bearer $PDPP_VANA_OWNER_TOKEN" -H 'content-type: application/json' \
    -d "{\"owner\":\"$owner\",\"state\":\"off\"}") || die "could not post account-mode evidence"
  case "$status" in
  200 | 404) ;;
  *) die "account-mode evidence answered HTTP $status" ;;
  esac
}

# The suite seeds its own records through the ingest route (conformance/v3/launch), so `up` only tells the server the
# owner's storage mode, without which every record route answers 503.
tell_account_mode() {
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  BASE_URL="$PDPP_VANA_BASE_URL"
  give_account_mode
}

# `halt` and `reboot` serve the launcher's stored-state builds (conformance/v3/launch, `up --config` with historyLoss or
# storeFault): `halt` ends the server and keeps its state, tree and target.env, so a fault can be made on the stopped
# files; `reboot` starts the same build on them again as the same owner (the key `up` recorded in target.env).
cmd_halt() {
  lock_state_dir
  owns_dir "$STATE_DIR" "$STATE_DIR/.pdpp-state-owner" || die "state directory $STATE_DIR is not owned by this conformance run."
  recorded_process_alive || die "no owned server is running in $STATE_DIR."
  stop_owned_process "$(cat -- "$PID_FILE")" "$(cat -- "$PID_IDENTITY")" || die "cannot confirm the owned server stopped."
  rm -f -- "$PID_FILE" "$PID_IDENTITY"
}

cmd_reboot() {
  require_checkout
  lock_state_dir
  refuse_state_symlinks
  owns_dir "$STATE_DIR" "$STATE_DIR/.pdpp-state-owner" || die "state directory $STATE_DIR is not owned by this conformance run."
  ! recorded_process_alive || die "PID $(cat "$PID_FILE") is still running in $STATE_DIR; run \`$0 halt\` first."
  launch_manifest_matches || die "the build in $STATE_DIR is not the one requested; run \`$0 up\`."
  [ -f "$ENV_FILE" ] && [ ! -L "$ENV_FILE" ] || die "no target.env in $STATE_DIR; run \`$0 up\` first."
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  [ -n "${PDPP_VANA_OWNER_KEY:-}" ] && [ -n "${PDPP_VANA_OWNER_ADDRESS:-}" ] ||
    die "target.env records no owner wallet; run \`$0 up\` again."
  export PDPP_VANA_OWNER_KEY
  local previous_owner="$PDPP_VANA_OWNER_ADDRESS" derived_address="${PDPP_VANA_OWNER_ADDRESS_DERIVED:-}"

  log "starting server again (state $STATE_DIR)"
  prepare_server_log || die "could not create the server log."
  launch_server node --import tsx "$BOOT_FILE_NAME" || die "could not record the server identity."
  if ! wait_until_ready; then
    teardown_recorded_server || true
    die "server did not become ready after the restart."
  fi
  local dev_token owner_address
  dev_token=$(grep -o '{"ready":true.*}' "$LOG_FILE" | tail -1 |
    python3 -c 'import json,sys;print(json.load(sys.stdin)["devToken"])') ||
    die "could not read the dev token from $LOG_FILE"
  owner_address=$(grep -o '{"ready":true.*}' "$LOG_FILE" | tail -1 |
    python3 -c 'import json,sys;print(json.load(sys.stdin)["owner"])') ||
    die "could not read the owner address from $LOG_FILE"
  if [ "$(printf '%s' "$owner_address" | tr '[:upper:]' '[:lower:]')" != "$(printf '%s' "$previous_owner" | tr '[:upper:]' '[:lower:]')" ]; then
    teardown_recorded_server || true
    die "the restarted server reports another owner than the first boot."
  fi
  write_target_env "$dev_token" "$(compose_target_version)" "$owner_address" "$derived_address"
  tell_account_mode
}

cmd_status() {
  if [ ! -f "$PID_FILE" ]; then
    log "no owned process recorded in $STATE_DIR"
    return 1
  fi
  local pid
  pid=$(cat "$PID_FILE")
  if recorded_process_alive; then
    if curl -fsS -o /dev/null --connect-timeout 2 --max-time 3 \
      "$BASE_URL/.well-known/oauth-protected-resource" 2>/dev/null; then
      log "PID $pid alive and answering on :$PORT"
      return 0
    fi
    log "PID $pid alive but not answering on :$PORT"
    return 1
  fi
  log "recorded PID $pid is not running (gone or reused by another process)"
  return 1
}

# Drop the private worktree, including its registration in the caller's
# .git/worktrees. A plain `rm -rf` of the state dir would delete the files and
# leave the caller's repository carrying a stale worktree entry — still not a
# branch move, but still litter this script put in someone else's checkout.
# `--force` because the tree is dirty by construction (node_modules, the built
# core package, the generated boot file); that force applies to OUR worktree.
owns_dir() {
  local identity
  [ -d "$1" ] && [ ! -L "$1" ] && [ -f "$2" ] && [ ! -L "$2" ] || return 1
  identity="$(stat -c '%d:%i' -- "$1")" || return 1
  [ "$identity" = "$(cat -- "$2")" ]
}

remove_run_worktree() {
  [ -e "$RUN_DIR" ] || { [ ! -L "$RUN_DIR" ]; return; }
  [ -n "${PDPP_VANA_PS:-}" ] && owns_dir "$RUN_DIR" "$TREE_IDENTITY" || return 1
  git -C "$PDPP_VANA_PS" worktree remove --force "$RUN_DIR" >/dev/null 2>&1 || return 1
  rm -f -- "$TREE_IDENTITY"
}

# A PID alone is reusable, including across boots. Capture the kernel's start
# tick and boot ID; stop opens a pidfd first and sends signals through it.
process_identity() {
  python3 - "$1" <<'PY'
import pathlib, sys
pid = int(sys.argv[1])
stat = pathlib.Path(f"/proc/{pid}/stat").read_text()
boot = pathlib.Path("/proc/sys/kernel/random/boot_id").read_text().strip()
print(boot, stat.rsplit(")", 1)[1].split()[19])
PY
}

stop_owned_process() {
  python3 - "$1" "$2" <<'PY'
import os, pathlib, select, signal, sys
pid = int(sys.argv[1])
if pid <= 1 or not hasattr(os, "pidfd_open") or not hasattr(signal, "pidfd_send_signal"):
    sys.exit(1)
try:
    fd = os.pidfd_open(pid)
except ProcessLookupError:
    sys.exit(0)
try:
    try:
        stats = pathlib.Path(f"/proc/{pid}/stat").read_text()
        boot = pathlib.Path("/proc/sys/kernel/random/boot_id").read_text().strip()
    except FileNotFoundError:
        sys.exit(0)
    if sys.argv[2] != f"{boot} {stats.rsplit(')', 1)[1].split()[19]}":
        sys.exit(1)
    poller = select.poll()
    poller.register(fd, select.POLLIN)
    for signo, wait_ms in ((signal.SIGTERM, 10000), (signal.SIGKILL, 1000)):
        try:
            signal.pidfd_send_signal(fd, signo)
        except ProcessLookupError:
            sys.exit(0)
        if poller.poll(wait_ms):
            sys.exit(0)
    sys.exit(1)
finally:
    os.close(fd)
PY
}

cmd_stop() {
  if [ -d "$STATE_DIR" ] && [ ! -L "$STATE_DIR" ]; then
    lock_state_dir nocreate || { log "state directory vanished while waiting; nothing to stop"; return 0; }
  fi
  if ! owns_dir "$STATE_DIR" "$STATE_DIR/.pdpp-state-owner" &&
     ! owns_dir "$RUN_DIR" "$TREE_IDENTITY"; then
    log "no owned conformance run recorded; leaving state and processes untouched"
    return 0
  fi
  if [ -f "$PID_FILE" ]; then
    local pid
    pid="$(cat -- "$PID_FILE")"
    if ! [[ "$pid" =~ ^[0-9]+$ ]] ||
       [ ! -f "$PID_IDENTITY" ] || [ -L "$PID_IDENTITY" ] ||
       ! stop_owned_process "$pid" "$(cat -- "$PID_IDENTITY")"; then
      log "cannot confirm the owned process stopped; leaving its files intact"
      return 1
    fi
  fi
  remove_run_worktree || { log "cannot remove the registered conformance worktree; leaving state intact"; return 1; }
  # server.log holds the per-boot dev token, so it goes even when the rest of a
  # caller-supplied directory is left in place.
  rm -f -- "$PID_FILE" "$PID_IDENTITY" "$PID_IDENTITY.tmp" "$LAUNCH_FILE" "$ENV_FILE" "$LOG_FILE"
  if owns_dir "$STATE_DIR" "$STATE_DIR/.pdpp-state-owner"; then
    rm -rf -- "$STATE_DIR"
  fi
}

# Sourced (by the tests) rather than executed: define the functions, run nothing.
if [ "${BASH_SOURCE[0]}" != "$0" ]; then
  return 0
fi

case "${1:-}" in
  up) cmd_up ;;
  env) cmd_env ;;
  status) cmd_status ;;
  stop) cmd_stop ;;
  halt) cmd_halt ;;
  reboot) cmd_reboot ;;
  # `compose` is the checkout step alone, with no install, build or boot. It is
  # separable so the non-destructiveness rule can be tested directly: the guard
  # in test/vana-target-script.test.ts runs THIS verb against a throwaway
  # repository and asserts the branch and HEAD did not move. Testing it through
  # `up` would mean an npm install and a server boot per assertion, which is
  # slow enough that the guard would not be run.
  compose)
    cmd_compose_verb
    printf '%s\n' "$RUN_HEAD"
    ;;
  *)
    printf 'usage: %s {up|env|status|stop|halt|reboot|compose}\n' "$0" >&2
    exit 2
    ;;
esac
