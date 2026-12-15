# Absence probes and cited lines in a version 3 run: edits the trunk owes

The suite now has the step from an answered-false declaration item to a check it runs, in new files only:

- `src/run/absence-3.ts`: `decideAbsence(declaration, { world, readRepoFile, records })`, `PROBES_WRITTEN`,
  `notRunReason`, `ITEM_CORE_LINES` (the contract's table in section 7.1, held equal to it by
  `test/absence-3-table.test.ts`), `recordsForItem`.
- `src/run/citations-3.ts`: `checkCitations`, `repoFileReader(root)`, `parseRepoSource`.

A declaration answer only selects which probe is sent. The verdict comes from the answer the suite reads:

| What the suite saw | Result of `decideAbsence` |
|---|---|
| every probe of the item passed its checks | the item's records are in `inapplicable` (Not applicable), each with the cited line and the observed answer as evidence; the probe rows are in `rows` |
| a probe's absence check failed (the product answered as if it offers the feature) | one line in `contradictions`; no record of the item is Not applicable; the claim reads `incomplete` and the records run as for `true` (section 3.4) |
| a control failed, or the arrangement the request needs is missing | one line in `notRun`; the records are not-run |
| no probe is written for the item, or no `world` was handed in | `notRun` holds `notRunReason(item)`, the words intake prints today |
| a cited `repo:` line is missing, past the end, in a file outside the checkout, or blank | one line in `declarationFailures`; the declaration fails; nothing of that item is Not applicable |

Probes written: `freshness-metadata`, `evidence-profiles`, `refresh-tokens`, `non-expiring-tokens`,
`signed-blob-redirect`, `multiple-http-contracts`. Still owed (each needs an arrangement or a peer the probe table has no
way to ask for yet): `multi-instance`, `views`, `processing-permissions`, `provider-actions`, `live-passthrough`,
`multi-grant-credentials`, `expansions`, `declaration-retrieval`. Departure from section 7.1: `non-expiring-tokens` reads
`expires_in` of the token response the suite already holds, not an introspection answer.

Items checked by discovery (`separated-topology`, `localized-review`, `token-revocation`, `extension-profiles`,
`multi-resource`, `confidential-clients`) are not handled here: intake already refuses a `discovery:` answer that
contradicts discovery, and their Not applicable records are a separate step.

## Edits in the trunk's files

1. `run/intake.ts:153` (and `intake-3.ts` exports): hand intake `probesWritten: PROBES_WRITTEN` in place of
   `new Set(PROBE_ITEMS)`. The eight owed items then read "records not-run" at intake, as the contract says.
   `intake-3.ts:447` can build its gap with `notRunReason(item)` so the words live once.
2. The run, after `launcher.ts` has the product up and the lifecycle has arranged its seed and one grant: build a
   `ProbeWorld` and call `decideAbsence`.
   - `addresses`: the resolved `{as}` and `{rs}` origins (`kit-config.ts`).
   - `send`: one request through the suite's own HTTP, adding the bearer for the credential kind (`client`: the grant's
     access token; `owner`: the owner identity; `none`: nothing) and the request's `headers`. The credential value never
     enters the returned answer or the row (rows carry the kind only).
   - `arrangement.stream`: a seeded stream with at least one record readable by the grant; `tokenResponse`: the body,
     status and headers of the token endpoint's answer to that grant; `blobFetchUrl`: the `fetch_url` of a blob a record
     served, when the seed has one.
   - `readRepoFile`: `repoFileReader(<checkout of subject.pins.product>)`. The checkout is the suite's own fetch at the
     pin; a run that has no checkout hands none and every `repo:` citation fails the declaration.
3. Use the result: `inapplicable` goes into `TargetDeclarations.inapplicable` (`requirements/declared-outcomes.ts`);
   `rows` into `withAbsenceProbes` (`report/absence-probes.ts`), whose findings already confirm a Not applicable rule
   only when every probe for its item passed; `contradictions` make the claim `incomplete` (section 3.4);
   `declarationFailures` fail the declaration (exit code and readiness word as for a refused intake); `notRun` lines are
   printed as gaps and leave the records not-run.
4. `lifecycle.ts`: send the probes before any step that revokes or ends the grant whose token the probes use.
5. `route-rules.ts`: no change expected; the probes use the routes `/v1/streams` and `/v1/streams/{stream}/records`
   directly. If the trunk binds those names through route aliases, `ProbeSpec.path` is the one place to map them.

## Edits 2-4 done in `targets/http-target.ts`

`setup()` now calls `probeAbsence` after the seed, the grant helper and `observeReceipts`, so every probe runs before a
case. It takes the grant for the primary seeded stream only when an item answered `false` has a probe written, builds the
`ProbeWorld` (`run/probe-world-3.ts`), and sets `adapter.absenceProbes()`, `adapter.declarations.inapplicable` and
`adapter.absenceDecision` (contradictions, declaration failures, not-run reasons; each is also written to stderr).
`HttpTargetConfig` gained `declaration` (the parsed `/3` declaration) and `readRepoFile`
(`repoFileReader(<checkout at the product pin>)`). The run that builds the config owes feeding both; with neither,
`setup()` probes nothing. Reading `absenceDecision` into the readiness word and exit code is the report step's.
