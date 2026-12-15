# Needs of package `life` (plan rows 22 to 28)

Written for the trunk builder. Everything here is outside the files package `life` may edit.

## Built on this branch

- `src/harness/families/flip-life-members.ts`: `issue`, `ownerEnd`, `ownerErase` of a lifecycle fixture, from the kit's
  routes `grantEnd` and `grantErase` and the target's own `issueGrant`. `issue` reads the grant ending and the token ending
  from the product's own replies (`authorization_details[0].grant.expires_at`, `expires_in`). It stops `not-run`, naming the
  input, for a second client, a second owner, a confidential client, or a lifetime the request asks for that the
  configuration did not give.
- `src/targets/kit-target.ts`, block `// flip:life`: `LifecycleKitTarget` overrides `lifecycleProductMembers`; the module's
  default export builds it. No kit module is needed for these three members.
- A `grantErase` route may carry `{timing}` (`now` or `at-end`) or `{advance}` (the same as a boolean, true for `at-end`) and may map `instructionId` and `instructionAcceptedAt` in
  `returns`; both are optional. Without `{timing}` an erase `at-end` stops `not-run`.

## Needs from the trunk

Decided (contract section 12, "stored-state damage"): needs 1, 2 and 6 are not built. Core names no stored state, so the
suite adds no fault verb and no `storeFault` value; those cases are `not-run` with "no stored-state fault offered" in a
generic run, and a product's own hook stays in the product's kit, its results labelled product-specific.

1. **Launcher verb for stored-state faults.** The contract names no verb for editing a stopped instance's stored rows, and the
   stored-row cases (grant integrity, stored grant, stored token, token storage, persisted reader, upgrade families, record
   store fault, bad store) edit this product's database file. The kit keeps them as `conformance/v3/hooks/life/`. Needed: a
   `ExecContext` action `fault` (run stops the product, calls `launch fault --config '{"storeState":"<name>",...}'`, starts
   it again, confirms health) reachable on the case channel, or the contract names `storeFault` values for them. Until then
   those cases stay `not-run`.
2. **New `storeFault` values.** Rows 27 and 28 (child write, pending action write) have no value in the closed list of
   section 4.1 (`schema/adapter-io-3.schema.json`, `STORE_FAULTS` in `harness/families/store-fault.ts`). Proposed:
   `child-write` (the next write of a child grant fails before it is recorded), `child-write-interrupt` (it is interrupted
   after the write began), `pending-action-write` (the product's record of the next owner action fails to write). A product
   reads them from `--config` the same way as `internal-fault`.
3. **A consumer for `runStoreFault`.** Nothing calls `runStoreFault`; its `start` argument is a function of
   `{operatorEvents, storeFault}`. It can be built from `channel.secondInstance({configuration})` (the second instance's `rs`
   value is the query base; `stop` is the instance's stop). Not built here: it needs an edit in the family wiring I may not touch.
4. **Operator events (row 27).** The product must append one JSON line per operator event to `$PDPP_OPERATOR_EVENTS`
   (`kind`, `request_id`, `time`). That is a product change, not a kit or suite change.
5. **M5, the held request across a crash.** A request held while the product is killed needs a forwarding listener the suite
   owns in front of the product's address. The run gives none (`run/lifecycle.ts` allocates the product's own listeners).
   Needed: a `proxy` listener kind in `listeners`, or `holdLifecycleRequest`/`crashDuringRevocation` built by the run. Until
   then these members stay missing and the cases `not-run`.
6. **Database-only restore.** The channel copies the whole state folder. A copy of the authorization database and its sidecars only is
   a hook (`hooks/life/state-fault.mjs db-copy` / `db-restore`), called through need 1.
7. **`secondOwner` and `lifetimes`.** The launcher must list and build them (package `flip`, `launch up`); `identities.secondOwner`
   gets its credential from the env file. The `lifetimes` configuration is applied by `LifecycleFixture.open` through
   `startAgain`; `up --config` must apply it on the main boot.
8. **`ownerHistory`, `erasureEvidence.instruction`, `historyCurrency`.** Reads of `ownerGrants` into these views have no
   builder yet; `ownerEndingsFromKit` is called by no target. The kit's own owner-history and ending-tail case
   files stay until a builder exists.
