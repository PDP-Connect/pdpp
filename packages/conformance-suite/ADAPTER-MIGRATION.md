# Vana kit migration to the thin adapter contract

Source: `vana-com/personal-server-ts` at `b1b502701eb8` (lane `lane/conf-kitbatch-1211`), directory `conformance/`.
Target: [ADAPTER-CONTRACT.md](ADAPTER-CONTRACT.md). This is the plan; nothing in the kit has moved. Inputs: the four
kit inventories (`after-vana/results/av-kitmap-{1,2,3,4}-muse-1212.md`), each checked here against
[adapter-mapping-v1.ts](src/controls/adapter-mapping-v1.ts), the suite's own fixtures, and Core's route list. The
per-file table is generated from one classification (`classify.py`, a local script outside the repository) so the totals
below are sums of the table, not estimates typed by hand.

## 1. Outcomes

Every kit block gets exactly one outcome:

- **(a) already in the suite**: delete the kit copy and call the suite symbol named in the table.
- **(b) generic and new**: move once, with its tests, behind the control named in the table. The move is never a copy
  under a new path: the kit file is deleted in the same step.
- **kit: category**: truly product-specific; stays in one of the six categories (answers, config, launcher, script,
  statements, expected). TypeScript that stays becomes JSON or launcher shell; the line counts are of the content that
  survives, not of the TypeScript around it.
- **dropped**: white-box (reads or edits the product's stored state, process, files or clock). The duty becomes a
  signed statement bound to its rule id, or Not run naming the fault (PROMOTION-CHECKS P5).
- **leaves kit**: not an input to a run (run reports, the worklist, the programme's independent readings).

The test for "generic": a block that names a product route Core does not define, a product response field, a
store or table name, or a `PDPP_VANA_*` variable is not generic; that literal is a config value and the logic around it
is the suite's. Core defines the RS routes (`/v1/streams...`, Core 2067-2341) and discovery (Core 2034; RFC 8414
metadata for AS endpoints). So `/v1/streams/{s}/records` in a kit file is a Core route the suite already reaches, while
a hard-coded `/pdpp/v1/authorize` or `/pdpp/v1/introspect` is Vana's mounting of an endpoint Core names only through
metadata, and `/pdpp/v1/owner/token`, `/pdpp/connections`, `/pdpp/declarations`, `/pdpp/v1/owner/grants/*` are
Vana's owner and operator surfaces (route templates).

## 2. Line totals

Kit before, `conformance/` at `b1b502701eb8`: 398 files, 196,096 lines. Of these, 142,004 are committed run reports
(`reports/`), which leave the kit and are published with the release. Without them: 54,092.

| | Lines |
| --- | ---: |
| Kit code before (137 files: `src/`, `scripts/`, root) | 31,718 |
| Kit tests before (142 files) | 15,600 |
| Statements, expected results, docs, reviews before | 6,774 |
| **Kit lines removed** (code 25,251; tests 13,788; reviews 338) | **39,377** |
| of which (a) deleted, the suite already has it | 468 |
| of which (b) moved to the suite, code + tests | 30,500 |
| of which dropped (white-box code 2,805; tests of dropped or JSON-replaced modules 5,059) | 7,864 |
| of which leaves the kit (worklist 207, reviews 338) | 545 |
| **Suite lines added** (estimate, section 4 per block, before the corrections below) | **14,470** |
| **Kit lines left** | **14,715** |

Kit lines left, by category (content lines; JSON is shorter than the TypeScript it replaces):

| Category | Lines | What |
| --- | ---: | --- |
| Answers | 676 | limits, declaration acceptance, capability answers, features not offered, wordings, HTTP facts |
| Config | 1,745 | `target.json`, route templates, published declaration pin, suite pin |
| Launcher | 4,967 | `vana-target.sh` (1,975), `vana-account.sh`, fake Gateway, boot flags; launcher docs 312; launcher tests 1,812 |
| On-screen script | 310 | Account consent page and review API steps |
| Signed statements | 4,155 | 102 statement files (3,262) and the not-applicable rows that become statements (893) |
| Expected results | 2,862 | `expected/vana-expected.json` |

Code left in the kit: 6,467 of 31,718 lines, none of it TypeScript the suite calls.

Suite lines added (14,470) are 37% of kit lines removed (39,377), 47% of the (b) lines. Section 4 says per block why
the added lines are not the moved lines under a new path.

Corrections from the check against the kit source (`av-review-a1kit-muse-1212.md`), not yet folded into the totals
above or the generated table of section 8. Every block's "kit lines out" reconciles only with its moving tests
included; ranges alone are 20-55% below. With tests: B2, B5 and B8 are exact. B7 is 3,617 lines in 9 test files (the
table said 3,743 in 8): corrected ranges and whole files 2,252, tests 1,365. B11 is 5,140 in 5 test files (the table
said 5,265 in 4): corrected ranges 4,206, tests 934. B5's 709 includes `vana-ps-readings.test.ts` (64), whose source
stays as (a), so the test stays: 645. Five range ends ran one line past the end of file (section 4). Corrected (b)
total: 30,185. The suite estimates for B5, B7 and B8 change as section 4 states; the revised total is about 15,200.

## 3. Inventory calls overturned

The inventories judged "generic" without the suite text. Checked against `adapter-mapping-v1.ts`, the suite's
fixtures and Core's routes, these calls are wrong. Line numbers are in the kit file at `b1b502701eb8`.

| # | Inventory | File | Inventory said | Finding |
| --- | --- | --- | --- | --- |
| 1 | 1 | `vana-ps-declaration-pointer-probe.ts` | generic | Hard-codes Vana's `/pdpp/declarations` (L68-69) and `/pdpp/v1/authorize` (L73). The suite already defines `DeclarationPointerProbe` (`src/harness/selection-fixture.ts:92`): outcome (a) plus a route template. |
| 2 | 1 | `vana-ps-owner-scope.ts` | generic | `POST /pdpp/v1/owner/token` with `source_id`/`instance_id` (L36-39) is a product route: `routes.ownerToken`. |
| 3 | 1 | `vana-ps-records-fixtures.ts` | generic | Built on Vana seed constants and the owner-ingest kit (L18-23, L61). |
| 4 | 1 | `vana-ps-subject-binding.ts` | generic | Hard-codes `/pdpp/v1/introspect` (L46); falls back to the product grant list `/pdpp/v1/grants` (L63). |
| 5 | 1 | `vana-s-decl.ts` | generic | Drives `/pdpp/v1/authorize/{session}/review` (L68), the product's review API. |
| 6 | 1 | `vana-w5-intro.ts` | generic | Hard-codes `/pdpp/v1/introspect` (L102), Vana `conn_` connection ids (L115), seed constants. |
| 7 | 1 | `vana-ps-lifetime-boot.ts` | generic | A launcher flag (`grantLifetimeSeconds`): stays in the kit. |
| 8 | 1 | `vana-ps-families.ts` 183-2567 | generic | 33 product field names and Vana route use run through the "generic" range (the inventory says so in its caveat). The range is family wiring that dissolves when families read metadata and routes; it is not a module to move. |
| 9 | 1 | `vana-ps-store-restore-hook.ts` 37-229 | generic part | Snapshots `pdpp-auth.db` and stages codes behind `VANA_TEST_HOOKS`: white-box, dropped. |
| 10 | 1 | `vana-ps-bad-store.ts`, `vana-ps-history-devices.ts` | mixed | Damage the store, read `st_dev` of history files: white-box, dropped. |
| 11 | 1 | `vana-page-readings.ts` | generic, kit | Generic, but the readings file is the programme's independent review input, not something the product's team supplies. Moves to suite `src/review`, its data leaves the kit. |
| 12 | 2 | `vana-elig3.ts`, `vana-ps-eligibility.ts`, `vana-ps-owner-inventory.ts` | generic | `/pdpp/connections` and `connection_id` (elig3 L39-46; eligibility L80-102; owner-inventory L29-40): product route templates. |
| 13 | 2 | `vana-fan-f03.ts` | generic | The bounds sentence is product prose: an answer. |
| 14 | 2 | `vana-fan-f35.ts` | generic | Hard-codes `/pdpp/v1/introspect` (L109). |
| 15 | 2 | `vana-ps-approved-grant.ts` | generic | Picks "the" grant of an approval from a product owner-list shape (`grant_id`, `redirect_uri`, L21-23): the kit decides which grant answered. The suite must take `grant_id` from the token response it captured. |
| 16 | 2 | `vana-ps-blobhttp.ts` | generic | 66 product literals: `PDPP_VANA_PAIR_ALT_BLOB_ID`, `PDPP_VANA_WINDOW_OUTSIDE_BLOB_ID` (L46-47), stream `media_pairs` (L44), owner ingest. |
| 17 | 2 | `vana-ps-clock-process.ts` | generic | Boots the product under `LD_PRELOAD` libfaketime and sets `PDPP_VANA_CONFIDENTIAL_CLIENT_SECRET` (L266). Moving the product clock may arrange, never decide (P7); dropped as a deciding clock, the lifetimes become an answer. |
| 18 | 2 | `vana-ps-hosted-identity.ts`, `vana-ps-recipient-terms.ts` | generic | Hard-code `/pdpp/v1/authorize` (L88; L42) and the review route (recipient-terms L64). |
| 19 | 2 | `vana-ps-readings.ts` | generic (new) | The suite already has `ProseReading` and `judgeProseReading` (`src/tests/prose-reading.ts:21,79`): outcome (a); only the file loader is new. |
| 20 | 2 | `vana-s-held6.ts` | generic | Posts to Vana's `/pdpp/declarations` (L17). |
| 21 | 2 | `vana-s-secsrc.ts` | generic | Vana seed constants (L13-17, L47-48). |
| 22 | 2 | `scripts/declaration-ties.mjs` | generic (new) | The suite already screens statements against observed cases (`src/report/admissions.ts`, `attestation.ts`): outcome (a). |
| 23 | 2 | `vana-ps-http.ts` | mixed | The fixture shape is the suite's `operatorHttpFixture`; the rest is answers. |
| 24 | 3 | `vana-fan-f34.ts` | generic | `/pdpp/v1/owner/grants/affected` (L31): product route. |
| 25 | 3 | `vana-ps-resource-observation.ts` | generic (new) | The suite already fetches RFC 9728 metadata (18 suite files read `oauth-protected-resource`): outcome (a). |
| 26 | 3 | `vana-ps-system-clock.ts` | generic | Hard-codes Vana's issuer metadata path `/.well-known/oauth-authorization-server/pdpp/v1` (L46) and rewinds the host clock: dropped (P7). |
| 27 | 3 | `scripts/vana-gateway-fake.mjs` | mixed, generic fake-HTTP | Its route and answer shape are the product's topology: launcher. |
| 28 | 4 | `vana-ps-deployment-events.ts` | generic | SIGKILL timed to a revoke answer, removal of the history store while stopped, read-only bind mount of the anchor file: white-box, dropped. |
| 29 | 4 | `vana-ps-failure-probes.ts`, `vana-ps-operator-log.ts` | generic | Edits a stored grant (L52) and parses the process's stdout diagnostics: white-box, dropped. |
| 30 | 4 | `vana-ps-movable-clock-owner.ts` | generic | Writes a libfaketime offset file into the running product: white-box clock, dropped (P7). |
| 31 | 4 | `vana-ps-prompt-probes.ts`, `vana-ps-public-entry.ts` | generic | Entry points are Vana and Account routes (prompt-probes L67-121; public-entry L80-100, L116-118): config. |
| 32 | 4 | `vana-ps-retrieval-canary.ts` | generic | The accepted-source lookup (L91-96) is a product route. |
| 33 | 4 | `vana-ps-local-lifetime.ts` | generic | The kit judges introspection `active`/`exp` (L51-53) and maps a status to a use label (L85): the suite must read the captured answer. |
| 34 | 4 | `vana-s-rsread.ts`, `vana-wrva.ts` | generic | `/pdpp/v1/owner/token` (L74; L28). |
| 35 | 4 | `vana-ps-lifecycle-hold.ts` | generic | Classifies requests by Vana's lifecycle route (L26, L40-45): the classifier is the suite's, the route is config. |
| 36 | 4 | `vana-ps-page.ts` | product-supply, whole file | The headless-browser driver, capture and the retry/locked/refusal decisions (L314-340, L378, L598) are the suite's (OpenID owns its Selenium driver); only the page script (about 150 lines of URL matches and selectors) stays. |
| 37 | 4 | `vana-fan-f25.ts` | white-box | Not white-box: it turns the product's `unsupported_instance_fan_in` refusal into "no grant" (L20-24). The suite must capture the refusal; "fan-in unsupported" is an answer. |
| 38 | 4 | `vana-ps-inapplicable.ts`, `vana-fan-f32.ts` | white-box | Not white-box: declared not-applicable rows with source citations are signed statements (kit). |
| 39 | 4 | `vana-ps-selection.ts` 24-204 | product-supply | The cast is imported from the suite (`SELECTION_FIXTURE`, L15-20) and written in Core's declaration shape; nothing product-specific. |
| 40 | 4 | `vana-ctlchan.ts` | product-supply | It maps capture/restore members to the `restart` control; with launcher verbs that mapping is the suite's. |

Wider finding: `adapter-mapping-v1.ts` maps only `TargetAdapter`'s top-level members, so every nested member is
mapped to `deployment` through `lifecycleDeployment` or `families`. `LifecycleFixture` alone has 67 members; the
authorization, resources and tokens families have about 141 more. Most of the 12-11 audit's kit-supplied passes rest
on those nested members (ADAPTER-CONTRACT.md 5.3). Block B11 maps them member by member.

## 4. Move blocks

Twelve suite blocks. They are interface-independent and merge-ordered: each codes against the interfaces fixed in
ADAPTER-CONTRACT.md sections 2-3 (launcher verbs, route templates, browser tasks), so builders can work at the same
time, but a block merges only after the blocks in its "Depends on" column, because the kit build breaks while a moved
symbol still has kit importers. A block moves its kit files and their tests in one suite commit and one kit commit.
Ranges are the kit file's lines at `b1b502701eb8`; "all" means the whole file. The kit-side remainder of a mixed file
(its config, answers, launcher or script part) is extracted by the same block. A suite module marked **new** does not
exist yet: `src/cli` run verbs, `src/harness/routes.ts`, `src/harness/page-driver.ts`,
`src/harness/recording-proxy.ts`, `src/harness/oauth-journey.ts`, `src/review/readings.ts`, `adapter-mapping-v2.ts`.
Every acceptance grep is scoped to the block's own moved files; the kit-wide grep is B11's acceptance, since files of
no block still carry the literals until then.

| Block | Kit files and ranges (code) | Test files moving | Suite destination, control | Depends on | Kit lines out (b) | Suite lines in (est.) | Why not relocation | Acceptance check |
| --- | --- | ---: | --- | --- | ---: | ---: | --- | --- |
| B1 Run, target loading | `run.sh` 1-90; `measure.sh` 57-368; `measure-par.sh` 41-306; `test.sh`; `scripts/suite.sh`; `scripts/move-pin.sh`; `vana-fan-f05.ts`; `vana-personal-server.ts` 121-479 (60-120 is (a): `src/targets` loader) | 3 | **new** `src/cli` `run`, `run --slots`, `run --compare`, `fetch`, `pin`; launcher runner; `target.json` loader and the six schemas | contract only | 1,646 | 1,150 | The shell runners become one CLI; Vana env names become `target.json` keys; target assembly collapses into the loader the suite has. | `pdpp-conformance run --launcher ./launch --target target.json` runs one group with no kit TypeScript; schemas reject a malformed `target.json`. |
| B2 Statements and pins | `scripts/sign-statements.mjs` 88-981; `declaration-slots.mjs` 30-101; `repin-static-rows.mjs` 33-230 (its `PIN`, `HELD`, `CITED_FILE` at 33-38 are used from 39); `subject-pins.mjs` 31-223; `subject-pins.d.mts`; `vana-ps-declared-build.ts`; (`declaration-ties.mjs` is (a): `admissions.ts`, and its `FEATURE_ITEMS` table stays as admissions config). Extract to config: `sign-statements.mjs:88` `DEFAULT_PARTY = "Vana Foundation"`; `repin-static-rows.mjs:151-155` default path to `vana-ps-inapplicable.ts`; `subject-pins.mjs:166-169` Vana file names; `subject-pins.d.mts` input names. Re-point `vana-personal-server.ts:9` (imports declared-build). `sign-declaration-ties.test.ts` stays with `declaration-ties.mjs`. | 9 | **new** `src/cli` `statements sign|slots|repin`, `subject-pins` | contract; admissions keeps `FEATURE_ITEMS` | 3,129 | 2,500 | Relocation, by admission: the engine moves nearly as is and gains a CLI. It is counted in the totals but not in any "not relocation" claim. | Byte-identical signatures for the 102 Vana statements (weak on its own: Ed25519 is deterministic); plus screening equivalence: run the admissions screen over the same report before and after, and the accepted and the refused sets, with refusal reasons, are equal. The declared build becomes a pin the suite checks against the captured build evidence, never a value the launcher's output decides. |
| B3 Suite-run peers | `vana-creg3-logo.ts`; `vana-ps-doc-host.ts`; `vana-ps-hosted-identity.ts`; `vana-ps-retrieval-canary.ts` | 4 | `src/harness/peers/*` behind `peers`; authorize endpoint from metadata | contract only | 729 | 580 | Listeners move whole; the Vana routes they posted to become metadata reads and route templates. | `grep -n '/pdpp/' ` over the moved modules is empty; logo, document-host and canary cases keep their verdicts. |
| B4 Launcher control and proxy | `vana-ps-recording-proxy.ts`; `vana-ps-lifecycle-hold.ts` 1-30; `vana-ps-whole-store.ts`; `vana-ctlchan.ts`; `vana-ps-disposable.ts` 246-800 minus 447-552 | 4 | **new** `src/harness/recording-proxy.ts` (hold, release, cutOver); `restart`/`deployment` via launcher verbs | B1 (launcher runner) | 1,761 | 1,060 | The per-case disposable wrapper shrinks to launcher calls; the proxy replaces two kit hold hooks. | `holdIntrospectionDecision`/`holdLifecycleRequest` cases pass through the suite proxy; `restart` cases call `launch restart`. |
| B5 Readings | `vana-page-readings.ts`; `vana-owner-notice-review.ts`; `vana-narrowing-review.ts`; `vana-recipient-review.ts`; `vana-ps-recovery-prose.ts` (not a lookup: an 8,192-character cap and verbatim relay, which becomes part of the page capture); all five `reviews/*.json`, including `prose-readings-lifesuite.json`, which `vana-ps-readings.ts:25,31-33` (the (a) `ProseReading` loader) reads. Re-point the importers that stay until B11: `vana-ps-families.ts:48,63,74`, `vana-ps-lifecycle.ts:34`, `vana-w3-tail2.ts:16`. `vana-ps-readings.test.ts` stays with its source. | 5 | **new** `src/review/readings.ts`: per-facet text extraction, then one digest lookup | contract; B11 re-points the family importers | 645 | 200 | Not relocation for the lookup, but each facet keeps its own extraction, which is the deciding step: page readings section extraction and masking of requester, handles, times and grant ids (`vana-page-readings.ts:41-77`, key sha256 of kind and subject); owner notice sha256(text); narrowing sha256(option and text); recipient sha256(facet and text) after the row join (`vana-recipient-review.ts:30-39`). Readings live in one suite file, `readings.json`, versioned with the suite release; a run records that file's digest, so a reading edited after capture changes the digest and the run's result names the reading set it used (PROMOTION-CHECKS P8). | Per facet: for every captured text in the last full run's private pack, the suite extraction yields the same digest the kit computed, and the same reading; no case flips to Not run for a missing reading; the kit holds no `reviews/`. |
| B6 Authorization journey and privacy | `vana-ps-adapter.ts` 54-1786 except config and script content; `vana-ps-privacy.ts` 53-571; `vana-ltrp1.ts` 74-281; `vana-ps-prompt-probes.ts` 17-66, 122-144; `vana-ps-public-entry.ts` 20-79, 101-139; `vana-ps-page-exchanges.ts`; `vana-ps-privacy-record.ts`; `vana-ps-privacy-archive.ts` | 6 | **new** `src/harness/oauth-journey.ts` (PAR, authorize, PKCE, code exchange) built on the request builder `src/tests/token-family.ts` already has; `authorizationPrivacyFixture` | B1 (`target.json` entry, ADAPTER-CONTRACT.md 5.5), B12 (browser tasks) | 3,452 | 1,730 | Request building already exists in the suite; the kit's journey code is mostly Vana route and shape handling that becomes metadata and templates. | `authorization.submit`/`exchange` (mapping: suite fixture) run with no kit member; privacy cases keep their verdicts. |
| B7a Core-route reads, spike (first) | `vana-ps-resource-observation.ts` ((a): rewire its kit callers to the suite symbol); `vana-s-disp.ts`; `vana-ps-lifecycle-reads.ts` (196 code lines). `vana-s-disp.ts:11,22` mint an owner token through `vana-ps-owner.ts`, which stays a kit member until B8; `vana-ps-lifecycle-reads.ts:99` `LIFECYCLE_EXPIRY_CLIENT_ID = "lifecycle_expiry"` becomes a `target.json` client. Old and new reads sit behind one dual-path switch in the suite (section 7). Built on `after/thin-b7-1212`, not here. | 3 | resources and tokens family reads over Core routes | contract; the kit's owner-token member (until B8) | 196 code + 185 tests | 150 | Not relocation: the reads exist in the suite as Core exchanges; the kit copies are deleted. | Moved files only: no `/pdpp/` path, no `PDPP_VANA_`/`VANA_SEED_` name; with the switch on, the per-rule verdict diff against the switch-off run is within the noise floor (section 7) and the reason-code diff is reported separately. |
| B7b Core-route reads, rest | `vana-ps-local-lifetime.ts`; `vana-fan-f35.ts` (imports `vana-ps-privacy.ts:15`, mints owner tokens `:14,108`); `vana-ps-subject-binding.ts`; `vana-ps-approved-grant.ts` (+ its test; its consumer `vana-ps-page.ts:25,1249` stays until B12); `vana-w5-intro.ts` (operator, seed and journey routes: `/pdpp/connections` `:116`, `/pdpp/v1/authorize` `:130,164,178`, `/pdpp/v1/token` `:191`); `vana-ps-resources-b6.ts` (edits stored grants and tokens, `:47-49`: those legs are white-box, dropped); `vana-ps-resources.ts` 175-1203, which includes the judging helpers `reviewShowsSelection` (175-205) and `handleDisagreement` (262-274) called at 731 and 818; its head constants (`VANA_RESOURCES_SOURCE_ID` :65, `VANA_SECOND_CONNECTION_ID` :85, `VANA_RESOURCES_LIMITS` :87-94, declaration and scopes :113-167) go to config; `vana-w4-build-a.ts` 15-20 (`W4_OWNER_VIEW`, used by resources :40). | 9 | as B7a, plus **new** owner-route and seed arrangements | B1 (config), B6 (journey), B8 (routes, owner token), B10 (seed fixtures), B12 (page consumer of approved-grant) | 2,168 code (the 2,056 of the old ranges plus resources 175-280 and w4-build-a 15-20) + 1,180 tests | 1,500 | Not relocation for the judging: `local-lifetime` gates and classifies (L51-55, L84-85) and the suite already judges (`lifetimeDecision`); the resources helpers decide selection agreement in the kit and move into suite readers of the captured review. Introspection keeps the owner-bearer co-located route as a route template (`introspectOwner`): switching to the metadata `introspection_endpoint` changes authentication and answers and is not part of the move (section 7, pre-registered if ever made). | Moved files only: no hard-coded `/pdpp/` call site (comments and evidence strings that quote a route are rewritten to name the route template); `reviewShowsSelection` and `handleDisagreement` exist only in the suite; the pre-registered records of section 7 change as listed and no other. |
| B8 Owner-route arrangements | `vana-ps-owner.ts` (the owner-token mint, `:29,51`, in no block before); `vana-ps-owner-scope.ts`; `vana-s-rsread.ts`; `vana-wrva.ts` (Spotify source `:16`, `WRVA_EQUIVALENT_VIEW` `:12` to config); `vana-ps-owner-inventory.ts`; `vana-ps-eligibility.ts` (reseed callback `:33-34,125` and product refusal strings `:44-50` to answers); `vana-elig3.ts` (runs an authorize journey, `:58,87-89`); `vana-s-secsrc.ts`; `vana-s-completion.ts` (snapshot digest, `:36-54`); `vana-fan-f34.ts` (finds the serving source from `grants/affected`, `:31`); `vana-ps-colocated-owner.ts` (credential gating); `vana-ps-second-owner.ts` 30-131 (all of `isOtherOwnersCredential`, which starts at 30; the old cut at 41 split it); `vana-ps-subject-fixtures.ts` 1-46, with `vanaInternalSubjectId` (48-50, `PDPP_VANA_OWNER_ADDRESS_DERIVED`) to config. `VANA_SEED_SOURCE_ID` uses (`s-rsread:12,63`, `elig3:13-73`, `s-secsrc:13-48`) become suite fixture ids. Re-point `vana-personal-server.ts:54-55`, `vana-ps-disposable.ts:36`, `vana-ps-families.ts:55-66`, `vana-ps-lifecycle.ts:40`, `vana-ps-resources.ts:39-54`. Split the second-owner and subject-fixtures tests: their head parts stay. | 7 | **new** `src/harness/routes.ts` executor (path relative to the target origin only, no absolute URL, env names from an allow-list, body placeholders filled from suite fixtures only) + arrangements for `identities`, `seed`, `lifecycle` | B1 (`target.json`), B4 (`up --owner second`), B6 (elig3 journey), B10 (seed fixtures) | 1,365 + `vana-ps-owner.ts` | 700 | Not relocation for seven files that are one call each; the other five are not single templates (a journey, a completion digest, a source lookup, credential gating, a second server with its own seed) and each keeps its own arrangement in the suite. 700 is an estimate until `routes.ts` is designed. | Moved files only: no `/pdpp/v1/owner/token` or `/pdpp/connections` call site; the routes appear in `target.json` (written by K2; it holds none today). |
| B9 Declarations and selection | `vana-s-held6.ts`; `vana-ctlchan-declare.ts`; `vana-ps-decl-ops.ts`; `vana-ps-declare.ts`; `vana-ps-views.ts`; `vana-s-decl.ts`; `vana-ps-recipient-terms.ts`; `vana-ps-b3.ts`; `vana-ps-selection-declarations.ts` 1-238 less source naming; `vana-ps-selection.ts`; `vana-ps-selection-s4.ts` | 7 | suite builds and publishes its own declarations (`selection-fixture.ts`) through `declare` routes or `up --fixtures` | B8 executor interface | 2,377 | 950 | The suite already owns the selection cast; the kit only serialised it. What moves is the serialiser once, not per variant. | The kit has no declaration document; `declare` cases publish the suite's declaration and keep their verdicts. |
| B10 Record fixtures | `vana-ps-seed-fixtures.ts` 112-845; `vana-ps-records-fixtures.ts`; `vana-ps-blobhttp.ts`; `vana-ps-operator.ts` 75-159; `vana-ps-owner-query.ts`; `vana-fan-f07.ts`; `vana-ps-passive.ts` 44-105; `vana-absence-probes.ts` 252-429 | 5 | suite-built synthetic records loaded by `up --fixtures`; fixtures read back through Core routes | B8 executor interface | 3,068 | 1,530 | Per-fixture seeding code becomes data the suite writes once; blob ids come from launcher output instead of `PDPP_VANA_*`. | `grep -n 'PDPP_VANA_\|VANA_SEED_'` over kit code is empty; record-fixture cases keep their verdicts. |
| B11 Families and lifecycle (nested members) | `vana-ps-families.ts` 183-2566; `vana-ps-lifecycle.ts` 191-1202; `vana-ps-owner-ending.ts`; `vana-ps-owner-history-ending.ts`; `vana-w3-tail2.ts` 16-171 (the moved function uses helpers at 22-39 and the owner-notice import at 16); `vana-w4-build-a.ts` 22-242; `vana-w5-hist.ts`. The moved ranges still carry owner routes (families: `/pdpp/v1/owner/grants/consent`, `/grants`, `/introspect`, `/owner/lifecycle/disable-tokens`, `/owner/grants/end`, `/revoke`, `/api/pdpp/par`; lifecycle: revoke, affected, end, erasure, decommission, reestablish, disable-tokens, history) that become route templates. Re-point the tests that import families or lifecycle and stay (account-review-1208, personal-server, asset-trace, clients, owner-choice-floor, page-*, recovery-1210, resources, retained-terms, review-refusal, selection-revision, w4-acc-b). | 5 | **new** `adapter-mapping-v2.ts` (every nested member, mapped before this block is estimated again) and the family contexts read from routes, metadata and browser tasks | every other block: families import about 30 kit modules (`:13-76`) and lifecycle about 15 (`:27-51`), including B5 readings, page, adapter, selection and declare | 5,140 | 1,320 | The family wiring is shims between Vana shapes and the suite's family interfaces; once the families read captures, the shims have no counterpart. The 141 family members are counted, not mapped, so 1,320 is provisional. | `adapter-mapping-v2` names every nested member; the 19 audited records (ADAPTER-CONTRACT.md 5.3) change exactly as pre-registered in section 7; the kit-wide greps of B3, B7, B8 and B10 are empty. |
| B12 Page driver | `vana-ps-page.ts` except the script (about 150 lines); `vana-ps-render.ts` 35-275 plus the driving logic; `vana-ps-page-read.ts` 1-260, 335-526 | 5 | **new** `src/harness/page-driver.ts` (headless browser, OpenID-style task runner, HTML and image capture); captured-text readers in `src/review` | B1 (script loading), B5 (readings) | 3,256 | 1,630 | A general task runner replaces Vana-specific page code; the readers that judged page text in the kit (page-read L120-160, L163-260, L402-420) move to the suite and decide only on captured text. | `owner-review.browser.json` drives every owner-review case; no case reads a kit-computed review projection. |

"Kit lines out (b)" counts code and tests. Before the corrections of section 2 the column summed to 30,500 against
14,470 suite lines in; after them, 30,185 against about 15,200. Section 8 gives each mixed file's parts as line counts; the source ranges are in this table. Kit-side blocks that need no builder (done by the move script with each suite
block): K0 answers and config extraction, K1 launcher flags, K2 route templates, K3 browser script, D white-box drops.

## 5. Order, and which block moves first

1. **B7a first, as a spike**: `vana-ps-resource-observation.ts`, `vana-s-disp.ts`, `vana-ps-lifecycle-reads.ts` (196
   code lines), with old and new reads behind one dual-path switch. Reason: the likeliest-wrong assumption in this plan
   is that a "generic" block is free of Vana routes and shapes; these three files have no route template, config route
   or page dependency, so a non-zero diff can be attributed to the move. The earlier slice of six files was 501 lines,
   not about 450, and three of its files (`local-lifetime`, `fan-f35`, `subject-binding`) need the owner-token mint,
   privacy config and judging changes, so they wait for B7b.
2. B1, B2, B5 (no dependence on route templates; B2 and B5 are low-risk and large or numerous).
3. B4, B3, B10, B8 (B8 delivers the route executor that B9 uses; B8 needs B4's `up --owner second` and B10's seed).
4. B6 and B12 together (the journey and the page driver meet at browser tasks), then B7b.
5. B9.
6. B11 last: it rewires families onto everything above and closes the nested-member mapping.

The early full Vana run happens after step 1 on a frozen kit head; the final run after step 6.

## 6. The move script

The move is a script, `scripts/thin-kit.mjs` in the suite, with a manifest `scripts/thin-kit.blocks.json` and a state
file `scripts/thin-kit.state.json`. It never edits by line number, so it re-applies to a newer kit head:

1. A block is a set of symbols, not a line range. The manifest lists, per block, the exported symbols it moves and,
   per kit file, whether the file moves whole or is split. The script computes each symbol's non-exported closure with
   the TypeScript compiler API (already a suite dependency): every non-exported function, constant, type and
   side-effect import the symbol reaches inside its file. A symbol in the closure of two blocks' sets stops both
   blocks and names it, so two blocks never split one helper (the second-owner and resources faults of the kit review
   are this case). The kit-side remainder of a split file is defined as the file minus the closure; if the remainder
   still references a moved symbol, the script stops.
2. Drift: the manifest records, per block, a digest of the closure's printed AST at `b1b502701eb8`. On another head the
   script recomputes it; a changed digest prints the AST diff of the changed declarations (the compiler API gives the
   nodes) and stops unless run with `--accept-drift <block>` by a person who read it.
3. Config extraction: for each listed constant (`VANA_SERVER_LIMITS`, `VANA_DECLARATION_ACCEPTANCE`,
   `VANA_INSTALLED_PROFILES`, ...) it evaluates a literal initializer with the compiler API. A non-literal initializer
   (an env read, an import, a spread) is not a stop: the script writes the constant's source text and the names it
   reads to `thin-kit.pending/<block>.json` and leaves a `{"todo": "<constant>"}` key in `answers.json` or
   `target.json`; schema validation (B1) then rejects the kit until a person fills it, so a run never starts on a
   half-extracted value.
4. Route extraction: each listed product route is written to `target.json.routes` under its route name. The script
   then searches the moved closure for the literal and for template-built or concatenated forms of its path segments,
   and stops if any remains. It writes the entry only; the executor semantics are B8's.
5. Imports: remaining kit imports of moved symbols are rewritten to `@pdpp/conformance-suite/<subpath>`, and the script
   checks that the subpath is in the suite package's `exports` map; a missing subpath stops the block (the block adds
   it in its suite commit).
6. Checks, in order: the kit typecheck; the block's moved tests in the suite; the kit tests that import any rewritten
   module; and a verdict smoke run of the block's cases (the suite's self-test target, and one shard of the Vana run
   with `--group <block>`), compared per rule with the same shard before the move. A typecheck alone never passes a
   block.
7. State: after each block it writes the block id, the kit head, the closure digests and the resulting kit commit to
   `thin-kit.state.json`. A second run on the same head reads the state, finds every block done and does nothing; on
   a newer head it applies only the blocks not yet in the state, and checks that the done blocks' symbols are absent
   from the kit.
8. One kit commit per block, signed off, naming the block and the suite commit it needs.

## 7. Proof per run

For each of the two runs (after B7a; after B11):

1. Fix the variables. Freeze one kit head H. The suite commit S contains both the old and the new code paths behind
   the block's dual-path switch (old: call the kit member; new: the suite's read), so S is the same for both arms and
   only the switch flips. The provenance flag (`enforceProvenance`, ADAPTER-CONTRACT.md 5.6) stays off in every
   migration run; its effect is measured separately (section 7.1).
2. Prove reset: before each run, the launcher's `reset` (or a fresh `up`) is checked by a suite read of discovery and an
   empty owner grant list; a run that cannot prove it is void.
3. Noise floor: run H with S, switch off, twice (R0a, R0b). Their per-rule diff is the floor: rules that differ there
   (timing cases, single-use artefacts consumed in another order, date-sensitive statement screening) are listed and
   excluded from the gate.
4. Run H with S, switch on: R1. Report two diffs against R0a, separately: verdicts per rule, and reason codes per
   rule. The verdict diff outside the floor must equal the pre-registered list below; a reason-code diff is reviewed
   but does not fail the gate.
5. A verdict change not pre-registered is investigated rule by rule: either the move was wrong (fix the block) or the
   kit was hiding a product answer; the second kind is added to the pre-registered list in a commit of its own, with
   the reason, before the block merges, never merged as a silent change.

Pre-registered expected verdict changes (each is a record whose deciding case calls the named kit code; the block's
builder computes the exact record ids with `git grep -l <symbol>` over the suite's cases and commits the list with
the block, before R1):

| Block | Kit code that judged or chose | Expected change |
| --- | --- | --- |
| B7a | none (the three files read and relay) | none |
| B7b | `vana-ps-local-lifetime.ts` gating and use labels; `vana-ps-subject-binding.ts` grant-list fallback; `vana-ps-resources.ts` `reviewShowsSelection`, `handleDisagreement`; `vana-ps-approved-grant.ts` choosing a grant | records decided by those cases may move between pass and Not run when the suite reads the capture itself |
| B6, B12 | `vana-fan-f25.ts` turning a refusal into "no grant"; page-read judging (`vana-ps-page-read.ts` L120-160, L163-260, L402-420) | the fan-in records report the product's refusal; page-text records decided on the suite's reading |
| B11 | the 19 audited kit-supplied passes (`audit/target-supplied-1212.tsv`, the rows ADAPTER-CONTRACT.md 5.3 refuses by 5.1) | each is decided on a capture or becomes Not run naming the missing capture |
| any | switching introspection to the metadata endpoint | not part of any block; if proposed, its own pre-registered change |

### 7.1 The provenance flag is measured on its own

The provenance rule changes verdicts by itself, so it is never inside a migration diff. Its effect is computed from a
finished run, without a new run: `assessPlan` re-assesses the run's private results pack with the flag off and on, and
the records that move are the flag's list (the lead's report carries the latest one). The flag turns on per product
when that list is empty or every entry on it is accepted.

## 8. Per-file table

Every kit code, script, root, docs and expected-results file. A file with several outcomes lists each part with its
line count. Block ids: B1-B12 suite blocks (section 4); K0-K3 kit-side extraction; D dropped. The table was generated before the kit
review's corrections: where it and section 4 disagree (ranges, the B7a/B7b split, B5's staying test, B8's added
`vana-ps-owner.ts`), section 4 governs; the table is regenerated with the move script's manifest. Notes record where an
inventory call was overturned or agreed with a qualification.

Groups not listed per file: `statements/` (102 files, 3,262 lines) all stay (signed statements); `reports/` (6 files,
142,004 lines) leave the kit (run output, published with the release); `reviews/` (5 files, 338 lines) leave the kit
(programme review input, block B5).

| File | Lines | Outcome | Note |
| --- | ---: | --- | --- |
| `.gitignore` | 1 | kit: config 1: kit housekeeping [K0] |  |
| `DECLARATION.md` | 73 | kit: statements 73: source table of the signed feature declarations [K0] |  |
| `README.md` | 130 | kit: launcher 130: launcher README (how to boot, pins) [K0] |  |
| `WORKLIST.md` | 207 | leaves kit 207: programme tracker; not an input to a run [K0] |  |
| `docs/account.md` | 75 | kit: launcher 75: launcher docs [K0] |  |
| `docs/vana-personal-server.md` | 237 | kit: launcher 237: launcher docs [K0] |  |
| `expected/vana-expected.json` | 2862 | kit: expected 2862: expected results [K0] |  |
| `measure-par.sh` | 306 | kit: launcher 40: per-slot ports/state as launcher env [B1]; (b) move 266: suite cli `run --slots K` (split/join) [B1] |  |
| `measure.sh` | 368 | kit: launcher 56: launcher hooks [B1]; (b) move 312: suite cli `run --group --compare` (scratch worktrees, outcome movement) [B1] |  |
| `package.json` | 6 | kit: config 6: kit housekeeping [K0] |  |
| `run.sh` | 186 | (b) move 90: suite cli `pdpp-conformance run --launcher` (flags, pin fetch, out-dir check) [B1]; kit: launcher 96: launcher verbs |  |
| `scripts/declaration-slots.mjs` | 101 | kit: statements 29: declaration table layout + answer sentence [B2]; (b) move 72: suite cli `statements slots` (table -> slot JSON) [B2] |  |
| `scripts/declaration-ties.mjs` | 113 | (a) in suite 113: suite admissions/attestation screening (src/report/admissions.ts, attestation.ts) ties a declaration to the cases it may close [B2] | inventory said generic-new; the suite already screens statements against observed cases |
| `scripts/move-pin.sh` | 25 | (b) move 25: suite cli `pin` [B1] |  |
| `scripts/repin-static-rows.mjs` | 230 | kit: statements 38: cited spans per static row [B2]; (b) move 192: suite cli `statements repin` (span pin/judge) [B2] |  |
| `scripts/sign-statements.mjs` | 981 | kit: statements 87: party, slots, statement texts as statements/config.json [B2]; (b) move 894: suite cli `statements sign` (Ed25519 signing, screening against report) [B2] |  |
| `scripts/subject-pins.d.mts` | 24 | (b) move 24: types of suite subject-pins [B2] |  |
| `scripts/subject-pins.mjs` | 223 | kit: config 30: PRODUCT_PATHS + config files to digest [B2]; (b) move 193: suite `subject-pins` (workload/config digest) [B2] |  |
| `scripts/suite.sh` | 58 | (b) move 58: suite cli `fetch --pin suite.env` [B1] |  |
| `scripts/vana-account.sh` | 290 | kit: launcher 290: launcher (Account + DB) [K1] |  |
| `scripts/vana-gateway-fake.mjs` | 53 | kit: launcher 53: launcher-side fake Gateway (product topology) [K1] | inventory: mixed generic fake-HTTP; overturned: the route and answer shape are the product's topology, so it is launcher |
| `scripts/vana-pics.mjs` | 29 | kit: answers 29: answers.json (generated) [K0] |  |
| `scripts/vana-target.sh` | 1975 | kit: launcher 1975: launcher (compose/build/boot/seed/stop); seed moves to suite-built fixtures loaded at `up --fixtures` [K1] | 1975 lines; seed 1565-1836 shrinks once fixtures are suite-built |
| `sign-statements.sh` | 29 | kit: statements 29: wrapper naming the key location [B2] |  |
| `src/vana-absence-probes.ts` | 428 | (b) move 240: suite absence-probe runner [B10]; kit: answers 188: answers.json: features not offered (the probe table) [K0] | inv4: probe table 68-253 is product-supply - but the expected result of each probe is the suite's (it judges); only 'not offered' is an answer |
| `src/vana-creg3-logo.ts` | 99 | (b) move 99: suite peers: logo host listener [B3] |  |
| `src/vana-ctlchan-declare.ts` | 68 | (b) move 68: suite declare revise via routes.declarationSubmit [B9] |  |
| `src/vana-ctlchan-status.ts` | 18 | kit: answers 18: answers.json privacyStatusChannels: [] [K0] |  |
| `src/vana-ctlchan.ts` | 59 | (b) move 59: suite maps launcher restart/restore verbs to the restart control [B4] |  |
| `src/vana-elig3.ts` | 102 | (b) move 102: suite second source instance via routes.connections [B8] | inventory: generic; overturned: product route + seed constants |
| `src/vana-fan-f03.ts` | 46 | kit: answers 46: answers.json boundsSentence wording [K0] | inventory: generic; overturned: the wording is product prose, an answer |
| `src/vana-fan-f04.ts` | 71 | (a) in suite 71: suite reads declared streams/fields from the declaration it built (DECLARATION_SELECTION_FIXTURE) [B8] | inv4: generic; the suite already builds the declaration, so the kit copy goes |
| `src/vana-fan-f05.ts` | 27 | (b) move 27: suite Not run text for a launcher that failed to start [B1] |  |
| `src/vana-fan-f07.ts` | 80 | (b) move 80: suite same-source reference legs [B10] |  |
| `src/vana-fan-f17.ts` | 73 | kit: config 73: target.json publishedDeclaration path + sha256 [K0] |  |
| `src/vana-fan-f25.ts` | 28 | kit: answers 28: answers.json fanIn: unsupported [K0] | inv4: mixed; the code literal is the product's refusal - the suite must capture it, not the kit translate it |
| `src/vana-fan-f32.ts` | 63 | kit: statements 63: signed not-applicable statements [B2] |  |
| `src/vana-fan-f34.ts` | 42 | (b) move 42: suite: which owner token serves a grant via routes.grantsAffected [B8] | inventory: generic; overturned: product route |
| `src/vana-fan-f35.ts` | 138 | (b) move 138: suite owner-review/issueGrant observations from captured exchanges; introspection endpoint from metadata [B7] | hard-codes /pdpp/v1/introspect |
| `src/vana-ltr20.ts` | 119 | dropped 119: statement or Not run (see white-box list) [D] |  |
| `src/vana-ltrp1.ts` | 280 | kit: config 44: Account entry config [K2]; (b) move 236: suite PAR entry via Account (script) [B6] |  |
| `src/vana-narrowing-review.ts` | 73 | (b) move 73: suite src/review/readings.ts (same digest lookup) [B5] |  |
| `src/vana-owner-notice-review.ts` | 89 | (b) move 89: suite src/review/readings.ts (same digest lookup) [B5] |  |
| `src/vana-p3-inapplicable.ts` | 313 | kit: statements 313: signed not-applicable statements, one per rule [B2] |  |
| `src/vana-page-readings.ts` | 130 | (b) move 130: suite src/review/readings.ts: lookup of an independent reading by captured-text digest [B5] | inventory: generic; agreed, but the readings file is the programme's, not the kit's |
| `src/vana-personal-server.ts` | 479 | (a) in suite 120: suite target loader (src/targets) resolves placeholders [B1]; kit: config 80: env + topology names -> target.json [K0]; (b) move 279: suite target assembly from target.json (wiring 121-479) [B1] | inventory: generic assembly; the suite already loads target configs (src/targets) |
| `src/vana-ps-adapter.ts` | 1785 | kit: config 60: routes for review/approve API, grant schema version (from 54-200) [K2]; (b) move 363: suite OAuth/PKCE/declaration machinery 54-476 [B6]; kit: script 100: journey 477-1786: review-API steps as script [K3]; (b) move 1262: suite authorization journey 477-1786 [B6] |  |
| `src/vana-ps-approved-grant.test.ts` | 24 | (b) move 24: moves with the above [B7] |  |
| `src/vana-ps-approved-grant.ts` | 27 | (b) move 27: suite: grant for a completed approval read from the token response, not the owner list [B7] | inventory: generic; overturned: it picks the grant from a product owner-list shape (grant_id, redirect_uri) - the kit deciding which grant answered; the suite must take grant_id from the token response it captured |
| `src/vana-ps-b3.ts` | 91 | (b) move 91: suite temporal sort declarations + client view [B9] |  |
| `src/vana-ps-bad-store.ts` | 135 | dropped 135: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-blobhttp.ts` | 721 | (b) move 721: suite blob/projection/time-window/field-refusal fixtures; blob ids -> launcher output [B10] | inventory: generic; overturned: PDPP_VANA_* env, media_pairs stream, owner ingest |
| `src/vana-ps-child-write-fault.ts` | 246 | dropped 246: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-clock-process.ts` | 402 | dropped 402: launcher `up --lifetimes` only; the faketime launch is dropped as a deciding clock (P7) [D] | inventory: generic; overturned: it moves the product's clock from outside, which may arrange but never decide a timing duty; the boot-time lifetimes become an answer |
| `src/vana-ps-colocated-owner.ts` | 51 | (b) move 51: suite second owner = launcher `up --owner second` [B8] |  |
| `src/vana-ps-decl-ops.ts` | 190 | (b) move 190: suite declaration publish/withdraw/time-revision [B9] |  |
| `src/vana-ps-declaration-pointer-probe.ts` | 100 | (a) in suite 100: suite DeclarationPointerProbe (src/harness/selection-fixture.ts:92) driven by the suite's own listener; product route -> target.json routes.declarationSubmit [B3] | inventory: generic; overturned: /pdpp/declarations and /pdpp/v1/authorize are product routes |
| `src/vana-ps-declare.ts` | 218 | (b) move 218: suite declaration selection fixtures (empty floor, fields-only, nullable time) [B9] |  |
| `src/vana-ps-declared-build.ts` | 29 | (b) move 29: suite reads the launcher's subject-pins output (LifecycleDeployment.declaredBuild) [B2] | inventory: mixed; the pin key is suite vocabulary once subject-pins moves |
| `src/vana-ps-deployment-events.ts` | 226 | dropped 226: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-disposable.ts` | 799 | kit: launcher 80: throwaway boot/restart flags [K1]; dropped 106: bad-store/stored-grant hooks 447-552 [D]; (b) move 613: suite per-case disposable wrapper [B4] |  |
| `src/vana-ps-doc-host.ts` | 98 | (b) move 98: suite peers: suite-run document host (peers control kind 'issuer'/'declaration-host') [B3] | state-file env name becomes config |
| `src/vana-ps-eligibility.ts` | 167 | (b) move 167: suite controls.setEligibility via routes.connections [B8] | inventory: generic; overturned: /pdpp/connections + connection_id |
| `src/vana-ps-failure-probes.ts` | 122 | dropped 122: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-families.ts` | 2566 | kit: answers 105: limits + declaration-acceptance answers 78-182 [K0]; (b) move 2461: suite family wiring 183-2566 [B11] | inventory: generic 183-2567 with Vana names throughout; the wiring dissolves once each family reads routes/metadata; most lines are adapter shims with no suite counterpart |
| `src/vana-ps-grant-integrity.ts` | 141 | dropped 141: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-history-devices.ts` | 47 | dropped 47: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-hosted-identity.ts` | 174 | (b) move 174: suite clients fixture for URL-hosted client documents; authorize endpoint from AS metadata [B3] | inventory: generic; overturned: hard-codes /pdpp/v1/authorize (Core names the endpoint only through metadata) |
| `src/vana-ps-http.ts` | 51 | kit: answers 51: answers.json HTTP facts (CORS, loopback posture) [K0] | inventory: mixed; the fixture shape is the suite's operatorHttpFixture already, the rest is answers |
| `src/vana-ps-inapplicable.ts` | 261 | kit: statements 261: signed not-applicable statements [B2] |  |
| `src/vana-ps-lifecycle-hold.ts` | 47 | (b) move 30: suite recording-proxy classifier [B4]; kit: config 17: target.json routes.lifecycleWrite [B4] | inv4: mixed; agreed |
| `src/vana-ps-lifecycle-reads.ts` | 130 | (b) move 130: suite lifecycle reads on Core /v1/streams routes [B7] | Core route; stream/client ids from config |
| `src/vana-ps-lifecycle.ts` | 1202 | kit: launcher 60: boot flags (from 1-190) [K1]; (b) move 1142: suite lifecycle fixture over launcher + routes + script [B11] |  |
| `src/vana-ps-lifetime-boot.ts` | 23 | kit: launcher 23: launcher `up --grant-lifetime` [K1] | inventory: generic; it is a launcher flag |
| `src/vana-ps-local-lifetime.ts` | 90 | (b) move 90: suite token-lifetime observation from captured introspection [B7] | inv4: mixed; kit judged active/exp at 51-53 - must be the suite's reading |
| `src/vana-ps-movable-clock-owner.ts` | 116 | dropped 116: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-operator-log.ts` | 159 | dropped 159: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-operator.ts` | 158 | kit: config 53: operator declaration as config [K2]; (b) move 105: suite recordOperatorFixture [B10] |  |
| `src/vana-ps-owner-ending.ts` | 138 | (b) move 138: suite narrowing/erasure-confirmation reads via routes [B11] |  |
| `src/vana-ps-owner-history-ending.ts` | 86 | (b) move 86: suite ownerHistory read/endingSurfaces via routes [B11] |  |
| `src/vana-ps-owner-inventory.ts` | 70 | (b) move 70: suite owner inventory via routes.connections [B8] | inventory: generic; overturned: /pdpp/connections is a product route |
| `src/vana-ps-owner-query.ts` | 100 | (b) move 100: suite owner-query view/order; view name -> config [B10] |  |
| `src/vana-ps-owner-scope.ts` | 65 | (b) move 65: suite owner-query scope witness; minting via routes.ownerToken [B8] | inventory: generic; overturned: POST /pdpp/v1/owner/token with source_id/instance_id is a product route |
| `src/vana-ps-owner.ts` | 72 | kit: config 72: target.json routes.ownerToken (POST, body template) [K2] |  |
| `src/vana-ps-page-exchanges.ts` | 38 | (b) move 38: suite owner-review capture: classify page requests by origin list from target.json [B6] |  |
| `src/vana-ps-page-read.ts` | 526 | (b) move 140: suite visible-text reader 335-401 + facet helpers [B12]; kit: answers 73: accepted disclosure wordings 261-333 [K0]; (b) move 313: suite term readers (regex over captured page) - reviewed per rule [B12] | inv4: kit judges at 120-160,163-260,402-420; those readers move to the suite and decide only on captured page text |
| `src/vana-ps-page.ts` | 1608 | kit: script 150: browser script: push, review, choose, approve/deny (URL match + selectors) [K3]; (b) move 1458: suite page driver (headless browser, capture HTML+image, retry/locked/refusal decisions) [B12] | inv4: kit decides retry/locked/refusal at 314-340,378,598 - those decisions move to the suite |
| `src/vana-ps-passive.ts` | 608 | (b) move 62: suite passive capture/canonicalisation [B10]; kit: config 546: request catalogue -> routes [K2] | passiveOperatorEvidence is mapped drop: white-box; the capture part survives only for Core routes |
| `src/vana-ps-pending-write-fault.ts` | 110 | dropped 110: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-persisted-reader.ts` | 49 | dropped 49: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-privacy-archive.ts` | 61 | (b) move 61: suite authorizationPrivacyFixture archive [B6] |  |
| `src/vana-ps-privacy-record.ts` | 156 | (b) move 156: suite reader of the published privacy record; the record itself is answers [B6] |  |
| `src/vana-ps-privacy.ts` | 570 | kit: config 24: auth route templates -> metadata/config [K2]; (b) move 546: suite authorization-privacy captures [B6] |  |
| `src/vana-ps-prompt-probes.ts` | 144 | (b) move 89: suite prompt=none probes [B6]; kit: config 55: entry points [K2] |  |
| `src/vana-ps-public-entry.ts` | 139 | (b) move 120: suite public-entry pairing [B6]; kit: config 19: entry URL + connection routes [K2] |  |
| `src/vana-ps-readings.ts` | 33 | (a) in suite 33: suite ProseReadings + judgeProseReading (src/tests/prose-reading.ts:21,79) [B5] | inventory: generic-new; overturned: the suite already has the reading type and judge; only the file loader is new |
| `src/vana-ps-recipient-terms.ts` | 78 | (b) move 78: suite recipient terms read before consent; review via script [B9] | inventory: generic; overturned: product review route |
| `src/vana-ps-record-store-fault.ts` | 75 | dropped 75: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-recording-proxy.ts` | 256 | (b) move 256: suite src/harness/recording-proxy.ts (hold/release/cutOver); replaces holdIntrospectionDecision/holdLifecycleRequest kit hooks [B4] |  |
| `src/vana-ps-records-fixtures.ts` | 437 | (b) move 437: suite record fixtures over launcher-loaded data [B10] | inventory: generic; overturned: Vana seed constants + owner-ingest kit |
| `src/vana-ps-recovery-prose.ts` | 11 | (b) move 11: suite: relay of a served statement (lifecycle-recovery.ts reads it) [B5] |  |
| `src/vana-ps-render.ts` | 569 | kit: script 60: owner-review browser script: open consent page, approve [K3]; (b) move 509: suite DOM extraction of the captured page + page driving [B12] |  |
| `src/vana-ps-resource-observation.ts` | 31 | (a) in suite 31: suite resource metadata fetch (oauth-protected-resource is read by 18 suite files) [B7] | inventory: generic-new; overturned: the suite already fetches RFC 9728 metadata |
| `src/vana-ps-resource-probes.ts` | 62 | kit: answers 62: answers.json installed profiles + token kinds [K0] |  |
| `src/vana-ps-resources-b6.ts` | 400 | (b) move 400: suite token revoke/introspect facet (RFC 7009/7662 endpoints from metadata) [B7] |  |
| `src/vana-ps-resources.ts` | 1203 | kit: config 40: route/field config [K2]; (b) move 1163: suite resources family over routes/metadata [B7] | inv4: kit judges at 173-205, 262-274 - move to the suite |
| `src/vana-ps-retrieval-canary.ts` | 134 | (b) move 134: suite peers: authority listener + control; accepted-source read -> target.json routes [B3] | inv4: mixed; product part 15-16,91-96 is a route template |
| `src/vana-ps-second-owner.ts` | 131 | kit: launcher 40: launcher second-instance verb [K1]; (b) move 91: suite second-owner arrangement [B8] |  |
| `src/vana-ps-security-ending.ts` | 30 | kit: answers 30: answers.json securityEnding [K0] |  |
| `src/vana-ps-seed-fixtures.ts` | 844 | kit: config 74: seed declaration as config [K2]; (b) move 770: suite sparse/single/multi-instance/exact-instant fixtures [B10] |  |
| `src/vana-ps-selection-declarations.ts` | 238 | (b) move 190: suite selection declaration variants [B9]; kit: config 48: source naming [K0] |  |
| `src/vana-ps-selection-s4.ts` | 311 | (b) move 133: suite minimum-refusal + projection-meaning flows [B9]; (b) move 178: same; routes from metadata + script [B9] |  |
| `src/vana-ps-selection.ts` | 333 | (b) move 230: suite writes its own SELECTION_FIXTURE as a Core declaration (the kit imports the cast from the suite and only serialises it) [B9]; (b) move 103: suite seeding via launcher fixtures [B9] | inv4: product-supply 24-204; overturned: the cast is imported from the suite (L15-20) and written in Core's shape, nothing product-specific |
| `src/vana-ps-store-completeness.ts` | 109 | dropped 109: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-store-restore-hook.ts` | 228 | dropped 228: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-stored-grant.ts` | 165 | dropped 165: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-stored-token.ts` | 37 | dropped 37: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-subject-binding.ts` | 77 | (b) move 77: suite: subject from captured introspection (endpoint from metadata); grant-list fallback -> config route [B7] | inventory: generic; overturned: /pdpp/v1/introspect hard-coded and /pdpp/v1/grants is a product owner route |
| `src/vana-ps-subject-fixtures.ts` | 50 | (b) move 46: suite ownerExportRecords from captured ingest answers [B8]; kit: answers 4: answers.json subject id shape [K0] |  |
| `src/vana-ps-system-clock.ts` | 60 | dropped 60: VM wall-clock rewind: Not run for timing duties (P7) [D] | inventory: generic; overturned: hard-codes the Vana issuer metadata path and moves the host clock |
| `src/vana-ps-token-storage.ts` | 60 | dropped 60: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-upgrade-families.ts` | 63 | dropped 63: statement or Not run (see white-box list) [D] |  |
| `src/vana-ps-views.ts` | 116 | (b) move 116: suite declaredViews/widenView via routes.declarationSubmit [B9] |  |
| `src/vana-ps-whole-store.ts` | 80 | (b) move 80: launcher `backup`/`restore` verbs; suite wholeStore arrangement [B4] |  |
| `src/vana-recipient-review.ts` | 77 | (b) move 77: suite src/review/readings.ts (same digest lookup) [B5] |  |
| `src/vana-registry-identity.ts` | 53 | kit: config 53: target.json clients registered at boot [K0] |  |
| `src/vana-s-completion.ts` | 66 | (b) move 66: suite collection-completion seed via routes.completion [B8] |  |
| `src/vana-s-decl.ts` | 139 | (b) move 139: suite declaration readers; review via on-screen script [B9] | inventory: generic; overturned: /pdpp/v1/authorize/{session}/review is the product's review API |
| `src/vana-s-disp.ts` | 35 | (b) move 35: suite owner count on Core /v1/streams/{s}/records [B7] |  |
| `src/vana-s-held6.ts` | 49 | (b) move 49: suite declare via routes.declarationSubmit [B9] | inventory: generic; overturned: /pdpp/declarations |
| `src/vana-s-rsread.ts` | 97 | (b) move 97: suite owner blob scope; minting via routes.ownerToken [B8] |  |
| `src/vana-s-secsrc.ts` | 55 | (b) move 55: suite second-source record via seed [B8] | inventory: generic; overturned: Vana seed constants |
| `src/vana-w3-tail2.ts` | 171 | kit: config 39: erasure stage field mapping [K2]; (b) move 132: suite erasure instruction read (owner grant list) - capture, not projection [B11] |  |
| `src/vana-w4-acc-b.ts` | 38 | kit: answers 38: answers.json review location + owner headers [K0] |  |
| `src/vana-w4-build-a.ts` | 242 | kit: config 21: owner view data [K2]; (b) move 221: suite owner views, narrowing, lifecycle seed [B11] |  |
| `src/vana-w5-hist.ts` | 233 | (b) move 233: suite owner-history readbacks via routes.history/grantsAffected/decommission [B11] |  |
| `src/vana-w5-intro.ts` | 377 | (b) move 377: suite separated-introspection fixture; introspection endpoint from metadata; connection mint -> identities route [B7] | inventory: generic; overturned: /pdpp/v1/introspect + conn_ ids + seed constants |
| `src/vana-wrva.ts` | 41 | (b) move 41: suite alias view arrangement; minting via routes.ownerToken [B8] |  |
| `suite.env` | 19 | kit: config 19: suite pin + product pins [K0] |  |
| `test.sh` | 31 | (b) move 31: suite cli `kit-test` (kit typecheck on pinned runtime) - disappears with the TS [B1] |  |
| `tsconfig.json` | 30 | dropped 30: no TypeScript left in the kit [K0] |  |
| `vana-entry.json` | 4 | kit: answers 4: entry route answer [K0] |  |
| `vana-personal-server.target.json` | 371 | kit: config 371: target.json: URLs, credential env refs, clients, owner route table; pics part -> answers.json [K0] |  |

### Kit tests

A test follows its module: it moves with a moved module, stays with the launcher, and is dropped with a dropped module or with a module whose content becomes JSON (the suite schema check of that file replaces it).

| File | Lines | Outcome [block] | Basis |
| --- | ---: | --- | --- |
| `test/fixtures/spawned-child.ts` | 42 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/fixtures/vana-final-review-0001.html` | 0 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/fixtures/vana-final-review-0003.html` | 0 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/move-pin.test.ts` | 39 | (b) move [B1] | suite statements/pin cli tests |
| `test/packages-declaration-draft.test.ts` | 14 | (b) move [B2] | suite statements/pin cli tests |
| `test/repin-static-rows.test.ts` | 228 | (b) move [B2] | suite statements/pin cli tests |
| `test/sign-accept-all.test.ts` | 210 | (b) move [B2] | suite statements/pin cli tests |
| `test/sign-declaration-ties.test.ts` | 218 | (b) move [B2] | suite statements/pin cli tests |
| `test/sign-declarations.test.ts` | 453 | (b) move [B2] | suite statements/pin cli tests |
| `test/sign-real-report.test.ts` | 126 | (b) move [B2] | suite statements/pin cli tests |
| `test/sign-statements.test.ts` | 293 | (b) move [B2] | suite statements/pin cli tests |
| `test/stops.ts` | 24 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/subject-pins.test.ts` | 140 | (b) move [B2] | suite statements/pin cli tests |
| `test/suite-link-concurrency.test.ts` | 68 | (b) move [B1] | suite statements/pin cli tests |
| `test/vana-absence-probes.test.ts` | 140 | (b) move [B10] | tests of vana-absence-probes |
| `test/vana-account-review-1208.test.ts` | 459 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-creg3-logo.test.ts` | 44 | (b) move [B3] | tests of vana-creg3-logo |
| `test/vana-ctlchan-declare.test.ts` | 77 | (b) move [B9] | tests of vana-ctlchan-declare |
| `test/vana-ctlchan.test.ts` | 65 | (b) move [B4] | tests of vana-ctlchan |
| `test/vana-elig3.test.ts` | 49 | (b) move [B8] | tests of vana-elig3 |
| `test/vana-fan-f03.test.ts` | 25 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-fan-f04.test.ts` | 58 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-fan-f17.test.ts` | 42 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-fan-f32.test.ts` | 38 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-fan-f35.test.ts` | 83 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-fan-in-attempt.test.ts` | 73 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ltr20.test.ts` | 125 | dropped [D] | tests of vana-ltr20 |
| `test/vana-ltrp1.test.ts` | 109 | (b) move [B6] | tests of vana-ltrp1 |
| `test/vana-ltrp9.test.ts` | 38 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-narrowing-review.test.ts` | 59 | (b) move [B5] | tests of vana-narrowing-review |
| `test/vana-owner-ending.test.ts` | 82 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-owner-notice-review.test.ts` | 60 | (b) move [B5] | tests of vana-owner-notice-review |
| `test/vana-p3-inapplicable.test.ts` | 47 | dropped [D] | tests of vana-p3-inapplicable: replaced by the suite's schema check of the kit file |
| `test/vana-page-readings.test.ts` | 41 | (b) move [B5] | tests of vana-page-readings |
| `test/vana-personal-server.test.ts` | 451 | (b) move [B1] | tests of vana-personal-server |
| `test/vana-pics.test.ts` | 53 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-prompt-probes.test.ts` | 114 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-adapter-fx3.test.ts` | 118 | (b) move [B6] | tests of vana-ps-adapter |
| `test/vana-ps-asset-trace.test.ts` | 29 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-b3.test.ts` | 73 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-bad-store.test.ts` | 146 | dropped [D] | tests of vana-ps-bad-store |
| `test/vana-ps-blobhttp.test.ts` | 45 | (b) move [B10] | tests of vana-ps-blobhttp |
| `test/vana-ps-child-write-fault.test.ts` | 212 | dropped [D] | tests of vana-ps-child-write-fault |
| `test/vana-ps-clients.test.ts` | 36 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-clock-process.integration.test.ts` | 111 | dropped [D] | tests of vana-ps-clock-process |
| `test/vana-ps-clock-process.test.ts` | 319 | dropped [D] | tests of vana-ps-clock-process |
| `test/vana-ps-colocated-owner.test.ts` | 43 | (b) move [B8] | tests of vana-ps-colocated-owner |
| `test/vana-ps-decl-ops.test.ts` | 42 | (b) move [B9] | tests of vana-ps-decl-ops |
| `test/vana-ps-declaration-pointer-probe.test.ts` | 44 | (b) move [B3] | tests of vana-ps-declaration-pointer-probe |
| `test/vana-ps-declare.test.ts` | 265 | (b) move [B9] | tests of vana-ps-declare |
| `test/vana-ps-declared-build.test.ts` | 43 | (b) move [B2] | tests of vana-ps-declared-build |
| `test/vana-ps-deployment-events.test.ts` | 330 | dropped [D] | tests of vana-ps-deployment-events |
| `test/vana-ps-disposable.test.ts` | 301 | (b) move [B4] | tests of vana-ps-disposable |
| `test/vana-ps-doc-host.test.ts` | 71 | (b) move [B3] | tests of vana-ps-doc-host |
| `test/vana-ps-eligibility.test.ts` | 92 | (b) move [B8] | tests of vana-ps-eligibility |
| `test/vana-ps-families-fx2.test.ts` | 153 | (b) move [B11] | tests of vana-ps-families |
| `test/vana-ps-grant-integrity.test.ts` | 107 | dropped [D] | tests of vana-ps-grant-integrity |
| `test/vana-ps-history-devices.test.ts` | 25 | dropped [D] | tests of vana-ps-history-devices |
| `test/vana-ps-http.test.ts` | 29 | dropped [D] | tests of vana-ps-http: replaced by the suite's schema check of the kit file |
| `test/vana-ps-inapplicable.test.ts` | 80 | dropped [D] | tests of vana-ps-inapplicable: replaced by the suite's schema check of the kit file |
| `test/vana-ps-legacy-authorization-probe.test.ts` | 67 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-lifecycle-hold.test.ts` | 58 | (b) move [B4] | tests of vana-ps-lifecycle-hold |
| `test/vana-ps-lifecycle-reads.test.ts` | 81 | (b) move [B7] | tests of vana-ps-lifecycle-reads |
| `test/vana-ps-lifecycle.test.ts` | 253 | (b) move [B11] | tests of vana-ps-lifecycle |
| `test/vana-ps-lifetime-boot.test.ts` | 59 | kit: launcher [K1] | tests of vana-ps-lifetime-boot |
| `test/vana-ps-local-lifetime.test.ts` | 54 | (b) move [B7] | tests of vana-ps-local-lifetime |
| `test/vana-ps-operator-log.test.ts` | 34 | dropped [D] | tests of vana-ps-operator-log |
| `test/vana-ps-operator.test.ts` | 114 | (b) move [B10] | tests of vana-ps-operator |
| `test/vana-ps-outbound-trace.test.ts` | 41 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-owner-choice-floor.test.ts` | 39 | dropped [D] | tests of vana-ps-owner: replaced by the suite's schema check of the kit file |
| `test/vana-ps-owner-history-ending.test.ts` | 101 | (b) move [B11] | tests of vana-ps-owner-history-ending |
| `test/vana-ps-owner-inventory.test.ts` | 35 | (b) move [B8] | tests of vana-ps-owner-inventory |
| `test/vana-ps-owner-query.test.ts` | 132 | (b) move [B10] | tests of vana-ps-owner-query |
| `test/vana-ps-owner.test.ts` | 38 | dropped [D] | tests of vana-ps-owner: replaced by the suite's schema check of the kit file |
| `test/vana-ps-page-exchanges-1210.test.ts` | 54 | (b) move [B6] | tests of vana-ps-page-exchanges |
| `test/vana-ps-page-locked-as53.test.ts` | 154 | (b) move [B12] | tests of vana-ps-page |
| `test/vana-ps-page-read-claims.test.ts` | 102 | (b) move [B12] | tests of vana-ps-page-read |
| `test/vana-ps-page-refusal-w3.test.ts` | 111 | (b) move [B12] | tests of vana-ps-page |
| `test/vana-ps-page.test.ts` | 397 | (b) move [B12] | tests of vana-ps-page |
| `test/vana-ps-passive.test.ts` | 236 | dropped [D] | tests of vana-ps-passive: replaced by the suite's schema check of the kit file |
| `test/vana-ps-pending-write-fault.test.ts` | 117 | dropped [D] | tests of vana-ps-pending-write-fault |
| `test/vana-ps-persisted-reader.test.ts` | 68 | dropped [D] | tests of vana-ps-persisted-reader |
| `test/vana-ps-preset-revision.test.ts` | 39 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-privacy-archive.test.ts` | 111 | (b) move [B6] | tests of vana-ps-privacy-archive |
| `test/vana-ps-privacy-record.test.ts` | 56 | (b) move [B6] | tests of vana-ps-privacy-record |
| `test/vana-ps-privacy.test.ts` | 133 | (b) move [B6] | tests of vana-ps-privacy |
| `test/vana-ps-private-variants.test.ts` | 56 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-readings.test.ts` | 64 | (b) move [B5] | tests of vana-ps-readings |
| `test/vana-ps-recipient-terms.test.ts` | 37 | (b) move [B9] | tests of vana-ps-recipient-terms |
| `test/vana-ps-record-store-fault.test.ts` | 76 | dropped [D] | tests of vana-ps-record-store-fault |
| `test/vana-ps-recording-proxy.test.ts` | 299 | (b) move [B4] | tests of vana-ps-recording-proxy |
| `test/vana-ps-records-fixtures.test.ts` | 122 | (b) move [B10] | tests of vana-ps-records-fixtures |
| `test/vana-ps-recovery-1210.test.ts` | 98 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-recovery-prose.test.ts` | 23 | (b) move [B5] | tests of vana-ps-recovery-prose |
| `test/vana-ps-reference-sync.test.ts` | 53 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-refused-review-return.test.ts` | 86 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-render.test.ts` | 72 | (b) move [B12] | tests of vana-ps-render |
| `test/vana-ps-resource-observation.test.ts` | 41 | (b) move [B7] | tests of vana-ps-resource-observation |
| `test/vana-ps-resources-b6.test.ts` | 214 | (b) move [B7] | tests of vana-ps-resources |
| `test/vana-ps-resources-hr2-1204.test.ts` | 152 | (b) move [B7] | tests of vana-ps-resources |
| `test/vana-ps-resources.test.ts` | 597 | (b) move [B7] | tests of vana-ps-resources |
| `test/vana-ps-retained-terms.test.ts` | 128 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-retrieval-canary.test.ts` | 65 | (b) move [B3] | tests of vana-ps-retrieval-canary |
| `test/vana-ps-review-refusal.test.ts` | 19 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-second-owner.test.ts` | 128 | (b) move [B8] | tests of vana-ps-second-owner |
| `test/vana-ps-selection-s4.test.ts` | 47 | (b) move [B9] | tests of vana-ps-selection |
| `test/vana-ps-store-completeness.test.ts` | 71 | dropped [D] | tests of vana-ps-store-completeness |
| `test/vana-ps-store-restore-hook.test.ts` | 254 | dropped [D] | tests of vana-ps-store-restore-hook |
| `test/vana-ps-stored-grant.test.ts` | 112 | dropped [D] | tests of vana-ps-stored-grant |
| `test/vana-ps-stored-token.test.ts` | 87 | dropped [D] | tests of vana-ps-stored-token |
| `test/vana-ps-subject-binding.test.ts` | 80 | (b) move [B7] | tests of vana-ps-subject-binding |
| `test/vana-ps-subject-fixtures.test.ts` | 68 | (b) move [B8] | tests of vana-ps-subject-fixtures |
| `test/vana-ps-system-clock.test.ts` | 13 | dropped [D] | tests of vana-ps-system-clock |
| `test/vana-ps-token-storage.test.ts` | 54 | dropped [D] | tests of vana-ps-token-storage |
| `test/vana-ps-trace.test.ts` | 56 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-ps-upgrade-families.test.ts` | 57 | dropped [D] | tests of vana-ps-upgrade-families |
| `test/vana-ps-views.test.ts` | 64 | (b) move [B9] | tests of vana-ps-views |
| `test/vana-recipient-review.test.ts` | 82 | (b) move [B5] | tests of vana-recipient-review |
| `test/vana-registry-identity.test.ts` | 48 | dropped [D] | tests of vana-registry-identity: replaced by the suite's schema check of the kit file |
| `test/vana-s-decl.test.ts` | 62 | (b) move [B9] | tests of vana-s-decl |
| `test/vana-s-disp.test.ts` | 63 | (b) move [B7] | tests of vana-s-disp |
| `test/vana-s-secsrc.test.ts` | 57 | (b) move [B8] | tests of vana-s-secsrc |
| `test/vana-security-ending-declaration.test.ts` | 16 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-selection-declaration-reset.test.ts` | 31 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-selection-revision-evidence.test.ts` | 49 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-served-handle-from-token-response.test.ts` | 145 | dropped [D] | fixture/helper or test of a removed kit-only path |
| `test/vana-target-compose-guard.test.ts` | 84 | kit: launcher [K1] | launcher tests |
| `test/vana-target-default.test.ts` | 79 | kit: launcher [K1] | launcher tests |
| `test/vana-target-env.test.ts` | 164 | kit: launcher [K1] | launcher tests |
| `test/vana-target-hardening.test.ts` | 423 | kit: launcher [K1] | launcher tests |
| `test/vana-target-identity.test.ts` | 85 | kit: launcher [K1] | launcher tests |
| `test/vana-target-ingest-short-1212.test.ts` | 47 | kit: launcher [K1] | launcher tests |
| `test/vana-target-launch.test.ts` | 479 | kit: launcher [K1] | launcher tests |
| `test/vana-target-owner-instance-1212.test.ts` | 36 | kit: launcher [K1] | launcher tests |
| `test/vana-target-owner.test.ts` | 65 | kit: launcher [K1] | launcher tests |
| `test/vana-target-ready.test.ts` | 48 | kit: launcher [K1] | launcher tests |
| `test/vana-target-seed-base-url.test.ts` | 71 | kit: launcher [K1] | launcher tests |
| `test/vana-target-seed-ownership.test.ts` | 32 | kit: launcher [K1] | launcher tests |
| `test/vana-target-stop.test.ts` | 41 | kit: launcher [K1] | launcher tests |
| `test/vana-target-teardown-hr2-1204.test.ts` | 99 | kit: launcher [K1] | launcher tests |
| `test/vana-w4-acc-b.test.ts` | 71 | dropped [D] | tests of vana-w4-acc-b: replaced by the suite's schema check of the kit file |
| `test/vana-w5-hist.test.ts` | 345 | (b) move [B11] | tests of vana-w5-hist |
