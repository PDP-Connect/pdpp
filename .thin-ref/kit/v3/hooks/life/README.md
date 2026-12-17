# Stored-state faults (package life)

`state-fault.mjs <name> <serverStateDir> [argument]` makes the faults the lifecycle and failure cases need on a stopped
Personal Server: the history store lost, the record table's pages damaged, a stored grant of an older writer or damaged,
the authorization store's version row damaged or replaced by an empty store, and a database-only copy and restore. The
names and exit codes (3 = not offered) are at the top of the script.

Calls `launch` makes (the `historyLoss` and `storeFault` builds in `parts/life.json`):

- `up --config '{"historyLoss":true}'`: boot once, stop, run `history-loss <state>/server`, boot again.
- `up --config '{"storeFault":"internal-fault"}'`: boot once, stop, run `internal-fault <state>/server`, boot again.
  `legacy-authorization` is the same shape. `field-lookup`, `unsafe-projection`, `expired-checkpoint` and
  `invalid-stored-time` exit 3 here, and `up` then exits 3 for them.
- The stored-row faults on an instance that already holds grants (missing binding, version, text, unsealed, version row,
  empty store, database copy and restore) need a launcher action the contract does not yet name: see
  `docs/flip-needs/life.md` in the suite branch `conf/av-flip-life-1215`, need 1.

`grantErase` in `parameters.base.json` binds the product's erasure route, `POST {as}/owner/grants/erasure` with
`{ "grant_id": "{grantId}", "advance": "{advance}" }` (packages/core/src/pdpp-http/pdpp-auth.ts), so the erase case can
ask for erasure at the end of a grant. `grantEnd` ends a grant with `disposition: keep`.
