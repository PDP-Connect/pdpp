# Package collect: what the trunk applies

The collect executor (contract section 4.10) is built in new files: `src/run/flip-collect-peer.ts` (the recording
upstream peer and the four faults), `flip-collect-declaration.ts` (fetch and digest-check of the published source
declaration), `flip-collect-compare.ts` (printed RECORD messages, provenance, coverage; the envelope check is
`publisher/runtime-records.ts`, reused whole) and `flip-collect-executor.ts`. One `// flip:collect` block in
`src/run/main.ts` picks it for a kit that claims `collection-runtime` and no Core role (and never when `--target` or
`--executor session` is given).

## Trunk work this package needs

1. **C2: a collect-only kit skips `up`, listeners and the health check.** Today the connector kit carries a placeholder
   `up` (an idle HTTP server) and `listeners`/`addresses` only to get past lifecycle. The executor starts no product
   instance and never calls `context.instance()`, so lifecycle can skip bring-up when the executor says so (for
   example `Executor.needsProduct?: false`).
2. **C3, C4 stay yours.** The executor passes `PDPP_STATE_DIR`, `PDPP_RUN_ID`, `PDPP_RUN_TOKEN`, `PDPP_CASE_NONCE`,
   `PDPP_PEER_UPSTREAM_URL` and `PDPP_SOURCE_DECLARATION` to `collect`; no ports.
3. **`ExecContext` should carry the launcher.** The executor re-derives the command from `parameters.launcher.command`
   (first word resolved against `kitDir`). Give it `launcherCommand` and `launcherCwd` (intake already holds both).
4. **A launcher verb with full output and fence accounting.** `launcher.ts` `runVerb` keeps only the last 64 KiB of
   stdout, which would cut RECORD messages; and a verb run outside `lifecycle.ts` `verb()` has no `ledger.windows` entry,
   so the fence does not tie its processes to the run. The executor spawns `collect` itself, writes stdout to a file of
   the private folder, and sends SIGKILL to the verb's whole group when it ends. Replace this with an `ExecContext.verb(name,
   env, flags)` that has a window and an output file; then delete `callCollect` in `flip-collect-executor.ts`.
5. **Subjects fetched once, by intake.** Intake does not fetch `subjects` yet (`IntakeWorld.fetched` is never filled).
   The executor fetches the `source-declaration` itself (https only, anonymous registry token, digest check, 10 s,
   10 MiB, each hop checked). When intake fetches, pass the bytes in `ExecContext` and delete
   `flip-collect-declaration.ts` `fetchSourceDeclaration` (keep `declaredStreams`).
   Done on the trunk: `subject-fetch.ts` fetches before intake; `ExecContext.subjects` carries the bytes.
6. **Rows for the other roles.** This executor decides the nine `collection-runtime` records and returns only those, so
   the run prints "decided 9 of 1631 records: a slice". If the report should carry the whole catalogue, the trunk adds
   the `not-applicable` rows for roles the declaration does not claim (what the suite executor's assessment does).
7. **A kit's `pins.suite` must equal the running suite.** The connector kit pins `e12bad607e`; intake refuses it
   ("pins.suite is not the running suite"). Re-pin the kit after the trunk head is final (`kit-suite-repin.sh`).
   The proof run used a copy of the parameters with the pin set to the branch head.
8. **Catalogue records for what this section judges.** Provenance (4.10) and the fault runs have no catalogue record, so
   they reach the result only as exit 1 and a note (`collect/summary.json` has the detail). Add records, or say which
   existing record each one closes.
   Decided on the trunk (contract section 12): neither closes a Core record; both stay the run's exit and summary.

## What the contract leaves undefined (read as follows here)

- **C5, input layout.** A file's path under `inputs` is the path the peer answers (`calendar.ics` is `GET /calendar.ics`);
  query strings are ignored; no match is 404. No per-request script, header or status file.
- **Provenance and derived keys.** Section 4.10 says each record's primary-key value must appear in the served bytes.
  A connector that derives its key (the `ical` connector hashes calendar, UID and start) never passes that: its key is in
  no served byte. Read literally, every such connector fails. Needs a rule: trace through the declared fields the key is
  built from, or a data field that equals a served value.
- **"A failure envelope".** The faulted `ical` run exits 0 and prints `DONE succeeded` after a `SKIP_RESULT`. The executor
  counts a non-zero exit, a `DONE failed` or any `SKIP_RESULT` as a failure signal. Read strictly ("an exit 0 that reports
  the run complete is fail") that run fails. The contract should say whether a skip message is the signal.
- **Fault shape.** A fault applies to every request of the run; the contract does not say which request or how many.
- **Ingest to the resource-server peer.** Core defines no ingest path, so there is no wire form for "ingests to
  `PDPP_PEER_RESOURCE_SERVER_URL`". The executor sets no such variable and reads stdout only; `4.2-2a` and `4.2-2b` stay
  `not-run` (`control:ingest`).
- **Coverage of a connector's nullable properties.** Every declared property must be non-null once; that needs richer
  recorded inputs than the kit has (seven of fifteen `ical` properties are null in its one event).
