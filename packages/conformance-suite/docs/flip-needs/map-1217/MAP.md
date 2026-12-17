# Why signed passes are not reproduced by the thin adapter

Inputs used (see "Inputs" for the deviations from the brief):
- Signed run: `~/.tmp/vana-lead-1209/next-12152103-s*` (35 shards). The folder `next-12152303` named in the brief does not exist; `next-12152103` (merged 12-15 21:03) is the nearest, and `next-12162040` (next day) is the only other `next-*` set.
- Thin run: per shard, `kt-flip-12171210` where it has results (14 of 16 shards); shard 8 from `kt-flip-12170924` (its original run, errors only) and shard 15 from `kt-flip-12170924-lost`. No `kt-flip-1217*` set is complete: 12171210 lacks s8 and s15 (host run ended exit 70), 12171203 has no results, 12170907 has no results. The `-lost` rerun of 12170924 covers 15 of 16 shards (not s8).
- Record = a Core requirement record (e.g. `4.3-2`) from `run/**/evidence/public/requirements.json`, state `selected`. A record that appears in several shards (one case each) is taken as the worst verdict across shards (fail > error > inconclusive > not-run > pass).

## Inputs and counts

- Signed run: 1021 selected records; **887 pass** under "all shard verdicts pass" (905 if any shard pass counts, 899 to 905 depending on merge rule). The brief says 903; no merge rule I tried gives exactly 903. L is built on the strict 887.
- **L = 734** records that pass in the signed run and are not pass in the thin run (brief said about 750). Thin outcomes in L: not-run 642, inconclusive 48, fail 21, absent 1, error 22.

- Kind totals: wiring 361, design 207, infra 124, product 41, unsure 1.

- Scripts: `build.py` (joins), `map.py` (classification and suite source file), `old.py` (git grep of old adapter at 97574667), `emit.py` (this file). All `python3 -I`, read only.

## Top table: groups (verdict, reason code, subgroup)

| # | group (verdict, code, subgroup) | rules | flip-needs item | old adapter files (git grep hits) | kind |
|---|---|---|---|---|---|
| 1 | not-run `control:owner-review` / wallet-signature-rejected | 67 | packages/conformance-suite/docs/flip-needs/pages.md "Package auth" (l.20-33: presentOwnerSession, installOwnerSigner) + packages/conformance-suite/docs/flip-needs/auth.md item 3 (l.34-47, owner presentation) | vana-ps-page.ts(14), vana-ps-lifecycle.ts(5), vana-ps-signed-declarations.ts(3) | wiring |
| 2 | not-run `control:tokens.openOwnerLifecycle` | 65 | packages/conformance-suite/docs/flip-needs/life.md need 8 (l.48-50: ownerHistory, erasureEvidence builder) + pages.md "Package life" (l.35-39) | vana-w5-hist.ts(3), vana-ps-movable-clock-owner.ts(3), vana-ps-lifecycle.ts(3) | wiring |
| 3 | not-run `control:kit.template` | 41 | packages/conformance-suite/docs/flip-needs/res.md item 1 (l.7-14: intake-3.ts CASE_VALUES/LOOPS, free names); unsure which row | none found (grep: \{record\}|routeTemplate) | wiring |
| 4 | not-run `control:kit.pages` / pushed-request-session-lost | 25 | packages/conformance-suite/docs/flip-needs/auth.md items 1 and 2 (l.6-32: pushedOwner member, pageAddresses); unsure | vana-ps-families.ts(44), vana-ps-page.ts(34), vana-ps-real-client-entry.ts(27) | wiring |
| 5 | not-run `control:kit.pages` / wallet-signature-rejected | 23 | packages/conformance-suite/docs/flip-needs/pages.md "Package auth" (l.20-33: presentOwnerSession, installOwnerSigner) + packages/conformance-suite/docs/flip-needs/auth.md item 3 (l.34-47, owner presentation) | vana-ps-page.ts(14), vana-ps-lifecycle.ts(5), vana-ps-signed-declarations.ts(3) | wiring |
| 6 | not-run `control:controls.identityClient` | 23 | none: new (needs provisioned clients: parameters.clients / hosted identity) | vana-registry-identity.ts(6), vana-ps-families.ts(5), vana-personal-server.ts(4) | infra |
| 7 | not-run `fixture:completed-observation` | 22 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: completed[-_]?observation|completedObservation) | wiring |
| 8 | inconclusive `rerun` / no-decoded-review-decision | 22 | packages/conformance-suite/docs/flip-needs/auth.md "Not built" l.51-53 (review reader, selection choose) | none found | design |
| 9 | fail `violation` / product-answered-wrongly | 21 | none: product answered wrongly (fail verdict) | none found | product |
| 10 | not-run `control:owner-review.narrow` | 16 | packages/conformance-suite/docs/flip-needs/pages.md Trunk item 1 (l.9-14: decision.* selectors incl. set-language, narrow) and "Not built" l.51-52 (one task per name); unsure | vana-account-owner-controls.ts(37), vana-ps-families.ts(35), vana-ps-owner-ending.ts(20) | wiring |
| 11 | not-run `fixture:seed` / no-browser | 14 | none: new (run setup: Chromium on the run host, PDPP_CONFORMANCE_BROWSER) | vana-ps-page.ts(19), vana-ps-families.ts(1) | infra |
| 12 | not-run `control:resources.introspection` | 13 | none: new (control with no kit route form) | vana-ps-resources-b6.ts(44), vana-w5-intro.ts(12), vana-ps-disposable.ts(11) | design |
| 13 | not-run `fixture:consent-retention-variants` | 12 | packages/conformance-suite/docs/flip-needs/pages.md "Not built" l.45-50 (reading rendered owner review) ; also needs owner sign-in (see wallet-signature group) | none found (grep: consent[-_]?retention[-_]?variants|consentRetentionVariants) | design |
| 14 | not-run `fixture:decoded-referencing-record-fetch-url` | 11 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: blobUpload as owner) ; unsure | none found (grep: decoded[-_]?referencing[-_]?record[-_]?fetch[-_]?url|decodedReferencingRecordFetchUrl) | wiring |
| 15 | not-run `control:seed` | 10 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | vana-ps-blobhttp.ts(16), vana-ps-records-fixtures.ts(6), vana-ps-operator.ts(6) | wiring |
| 16 | not-run `fixture:approval-terms-comparison` | 10 | packages/conformance-suite/docs/flip-needs/auth.md "Not built" l.51-53 (review reader) + pages.md "Not built" l.49-50 | none found (grep: approval[-_]?terms[-_]?comparison|approvalTermsComparison) | design |
| 17 | not-run `fixture:second-instance-declaration` | 10 | packages/conformance-suite/docs/flip-needs/decl.md l.13-15 (multi-instance probe writes via ingest/instanceRegister); selection declared on 2nd instance: unsure | none found (grep: second[-_]?instance[-_]?declaration|secondInstanceDeclaration) | wiring |
| 18 | error `adapter-error` / no-browser | 10 | none: new (run setup: Chromium on the run host, PDPP_CONFORMANCE_BROWSER) | vana-ps-page.ts(19), vana-ps-families.ts(1) | infra |
| 19 | not-run `control:owner-review` / source-not-connected | 9 | none: new (fixture source not connected to the Personal Server under test) | none found (grep: seedSource|connectSource|sourceFixture) | infra |
| 20 | inconclusive `rerun` / response-decided-nothing | 9 | unsure | none found | product |
| 21 | not-run `control:owner-review.set-language` | 8 | packages/conformance-suite/docs/flip-needs/pages.md Trunk item 1 (l.9-14: decision.* selectors incl. set-language, narrow) and "Not built" l.51-52 (one task per name); unsure | vana-ps-families.ts(10), vana-ps-owner-history-ending.ts(2), vana-ltrp1.ts(2) | wiring |
| 22 | not-run `control:lifecycleDeployment.open.ownerReview` | 8 | none: new (no kit route or flip-needs item for this member) | vana-ps-families.ts(12), vana-ps-lifecycle.ts(6), vana-ps-owner-ending.ts(4) | design |
| 23 | not-run `input:detected-restore-paths` | 8 | none: new (kit declaration input) | none found (grep: detected-restore-paths) | infra |
| 24 | not-run `input:role-manifest` | 8 | packages/conformance-suite/docs/flip-needs/decl.md "Not built" l.45-48 (not-applicable records from discovery/topology) | none found (grep: role-manifest) | design |
| 25 | not-run `fixture:confidential-client` / confidential-client | 8 | unsure (default rule, group not individually read) | vana-ps-lifecycle.ts(10), vana-ps-disposable.ts(7), vana-ps-clock-process.ts(2) | infra |
| 26 | inconclusive `rerun` / no-admission-decision | 7 | unsure | none found | wiring |
| 27 | not-run `control:otherClient` | 7 | none: new (needs provisioned clients: parameters.clients / hosted identity) | vana-personal-server.ts(6), vana-ps-lifecycle.ts(4), vana-w5-intro.ts(3) | infra |
| 28 | error `suite-error` / no-decommission-controls | 7 | packages/conformance-suite/docs/flip-needs/life.md needs 1,2,5 (l.23-42, decided not built) + zero.md l.15-32 | none found | design |
| 29 | not-run `input:declaration-acceptance` | 6 | none: new (kit declaration or capability input) | vana-ps-selection-declarations.ts(4), vana-ps-privacy-record.ts(2), vana-ps-families.ts(2) | infra |
| 30 | inconclusive `rerun` / rerun-other | 6 | unsure | none found | product |
| 31 | not-run `fixture:rendered-owner-review` | 6 | packages/conformance-suite/docs/flip-needs/auth.md "Not built" l.51-53 (review reader) + pages.md "Not built" l.49-50 | none found (grep: rendered[-_]?owner[-_]?review|renderedOwnerReview) | design |
| 32 | not-run `control:tokens.controls.disableLifecycleToken` | 6 | none: new (no kit route or flip-needs item for this member) | vana-ps-families.ts(4) | design |
| 33 | not-run `control:lifecycleDeployment.issue.identity` / second-client | 6 | none: new (no kit route or flip-needs item for this member) | vana-ps-lifecycle.ts(53), vana-ps-adapter.ts(46), vana-ps-seed-fixtures.ts(28) | design |
| 34 | not-run `control:declarations.admit` | 5 | packages/conformance-suite/docs/flip-needs/res.md item 1 (declarationSubmit body, l.12-14) ; unsure | vana-ps-families.ts(5), vana-s-decl.ts(2), vana-ps-selection.ts(2) | wiring |
| 35 | not-run `control:controls.publishNextDeclaration` | 5 | none: new (no kit route or flip-needs item for this member) | vana-ps-selection-declarations.ts(6), vana-ps-families.ts(2) | design |
| 36 | not-run `control:controls.setEligibility` | 5 | none: new (no kit route or flip-needs item for this member) | vana-ps-families.ts(6), vana-ps-eligibility.ts(5), vana-ps-public-entry.ts(4) | design |
| 37 | not-run `control:controls.loadAuthorizationState` | 5 | none: new (no kit route or flip-needs item for this member) | vana-ps-disposable.ts(1), vana-ps-bad-store.ts(1) | design |
| 38 | not-run `control:lifecycleDeployment.open.recoveryProbe` | 5 | none: new (no kit route or flip-needs item for this member) | vana-ps-lifecycle.ts(4) | design |
| 39 | not-run `control:resourceReferenceFixture` | 4 | none: new (no kit route or flip-needs item for this member) | vana-ps-whole-store.ts(3), vana-ps-records-fixtures.ts(3), vana-fan-f07.ts(3) | design |
| 40 | not-run `control:declare` | 4 | packages/conformance-suite/docs/flip-needs/res.md item 1 (declarationSubmit body, l.12-14) ; unsure | none found (grep: declare\(|declarationSubmit) | wiring |
| 41 | not-run `fixture:completed-observation` / wallet-signature-rejected | 4 | packages/conformance-suite/docs/flip-needs/pages.md "Package auth" (l.20-33: presentOwnerSession, installOwnerSigner) + packages/conformance-suite/docs/flip-needs/auth.md item 3 (l.34-47, owner presentation) | vana-ps-page.ts(14), vana-ps-lifecycle.ts(5), vana-ps-signed-declarations.ts(3) | wiring |
| 42 | not-run `fixture:producer-accepted-revision-witness` | 4 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: producer[-_]?accepted[-_]?revision[-_]?witness|producerAcceptedRevisionWitness) | wiring |
| 43 | not-run `control:introspect` | 4 | none: new (no kit route or flip-needs item for this member) | vana-ps-resources-b6.ts(51), vana-ps-disposable.ts(24), vana-w5-intro.ts(21) | design |
| 44 | error `suite-error` / passed-without-recorded-exchange | 4 | none: new (suite defect: case passes without recording its exchange) | none found | design |
| 45 | not-run `control:lifecycleDeployment.open.revokeToken` | 4 | none: new (no kit route or flip-needs item for this member) | vana-ps-resources-b6.ts(3), vana-ps-lifecycle.ts(3) | design |
| 46 | not-run `control:lifecycleDeployment.open.erasureEvidence.ownerDeleteProse` | 4 | packages/conformance-suite/docs/flip-needs/pages.md "Not built" l.45-48 (dialog text, ownerDeleteProse) | vana-w3-tail2.ts(11), vana-ps-lifecycle.ts(4) | design |
| 47 | not-run `control:lifecycleDeployment.open.recover` | 4 | none: new (no kit route or flip-needs item for this member) | vana-ps-lifecycle.ts(53), vana-ps-page.ts(24), vana-ps-families.ts(13) | design |
| 48 | not-run `fixture:read-missing` | 4 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: read[-_]?missing|readMissing) | wiring |
| 49 | not-run `fixture:owner-query-expansion-fixture` | 4 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: owner[-_]?query[-_]?expansion[-_]?fixture|ownerQueryExpansionFixture) | wiring |
| 50 | not-run `control:selectionFixture.disclosureTemplate` | 3 | none: new (no kit route or flip-needs item for this member) | vana-ps-families.ts(11), vana-ps-render.ts(10), vana-fan-f03.ts(6) | design |
| 51 | not-run `control:owner-review` / page-did-not-move | 3 | unsure | vana-ps-families.ts(22), vana-ps-lifecycle.ts(6), vana-ps-page.ts(4) | product |
| 52 | not-run `control:hostedClients` | 3 | none: new (needs provisioned clients: parameters.clients / hosted identity) | vana-ps-families.ts(6), vana-ps-disposable.ts(3), vana-personal-server.ts(2) | infra |
| 53 | not-run `control:lifecycleDeployment.open.loseHistory` | 3 | packages/conformance-suite/docs/flip-needs/life.md need 1 (l.23-28) + zero.md l.15-32 (stored-state fault verb) | vana-ps-resources.ts(3), vana-ps-deployment-events.ts(3), vana-ps-owner-history-ending.ts(1) | design |
| 54 | not-run `control:lifecycleDeployment.open.failNextChildWrite` | 3 | packages/conformance-suite/docs/flip-needs/life.md need 2 (l.29-35: child-write storeFault) | vana-ps-child-write-fault.ts(5), vana-ps-lifecycle.ts(2), vana-ps-deployment-events.ts(1) | design |
| 55 | not-run `control:tokens.controls.advanceTo` | 3 | unsure (clock: launcher verb exists; no flip-needs item) | vana-ps-lifecycle.ts(5), vana-ps-disposable.ts(3), vana-ps-movable-clock-owner.ts(1) | wiring |
| 56 | not-run `fixture:family-resourcetopology-co-located-local` | 3 | unsure (default rule, group not individually read) | none found (grep: family[-_]?resourcetopology[-_]?co[-_]?located[-_]?local|familyResourcetopologyCoLocatedLocal) | infra |
| 57 | not-run `fixture:accepted-producer-writes-two-current` | 3 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: accepted[-_]?producer[-_]?writes[-_]?two[-_]?current|acceptedProducerWritesTwoCurrent) | wiring |
| 58 | not-run `control:openExtensionDeployment` | 3 | none: new (no kit route or flip-needs item for this member) | vana-ps-resource-probes.ts(5), vana-ps-resources.ts(2) | design |
| 59 | not-run `control:resources.openFailureProbe` | 3 | none: new (control with no kit route form) | vana-ps-failure-probes.ts(5), vana-ps-resources.ts(3), vana-ps-resource-probes.ts(1) | design |
| 60 | not-run `fixture:retained-selection-declaration` | 3 | unsure (default rule, group not individually read) | none found (grep: retained[-_]?selection[-_]?declaration|retainedSelectionDeclaration) | infra |
| 61 | not-run `fixture:completed-observation` / second-client | 3 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: completed[-_]?observation|completedObservation) | wiring |
| 62 | not-run `control:tokens.observeOwnerReceiptView` | 3 | none: new (no kit route or flip-needs item for this member) | vana-ps-families.ts(1) | design |
| 63 | not-run `control:declarations.read` | 2 | packages/conformance-suite/docs/flip-needs/res.md item 1 (declarationSubmit body, l.12-14) ; unsure | vana-ps-adapter.ts(22), vana-ps-families.ts(19), vana-ps-selection-declarations.ts(18) | wiring |
| 64 | not-run `input:statement-list` | 2 | none: new (kit declaration or capability input) | none found (grep: statement-list) | infra |
| 65 | not-run `input:not-measurable-as-shipped` | 2 | none: new (kit declaration or capability input) | none found (grep: not-measurable-as-shipped) | infra |
| 66 | inconclusive `rerun` / HTTP-201-not-refusal | 2 | unsure | none found | product |
| 67 | not-run `fixture:reviewed-grant-expiry` | 2 | unsure (default rule, group not individually read) | none found (grep: reviewed[-_]?grant[-_]?expiry|reviewedGrantExpiry) | infra |
| 68 | not-run `fixture:rendered-requester-metadata` | 2 | packages/conformance-suite/docs/flip-needs/auth.md "Not built" l.51-53 (review reader) + pages.md "Not built" l.49-50 | none found (grep: rendered[-_]?requester[-_]?metadata|renderedRequesterMetadata) | design |
| 69 | not-run `control:controls.declareEmptyRequiredFloor` | 2 | none: new (no kit route or flip-needs item for this member) | vana-ps-declare.ts(3) | design |
| 70 | not-run `fixture:two-eligible-instances` | 2 | unsure (default rule, group not individually read) | none found (grep: two[-_]?eligible[-_]?instances|twoEligibleInstances) | infra |
| 71 | not-run `control:narrowing` | 2 | none: new (no kit route or flip-needs item for this member) | vana-account-owner-controls.ts(37), vana-ps-families.ts(25), vana-ps-owner-ending.ts(20) | design |
| 72 | inconclusive `rerun` / recovery-request-no-review | 2 | packages/conformance-suite/docs/flip-needs/pages.md "Package auth" (l.20-33: presentOwnerSession, installOwnerSigner) + packages/conformance-suite/docs/flip-needs/auth.md item 3 (l.34-47, owner presentation) | none found | wiring |
| 73 | not-run `control:reviewReceipts.firstLookupOrder` | 2 | none: new (no kit route or flip-needs item for this member) | vana-ps-resources.ts(6), vana-ps-lookup-capture.ts(3), vana-ps-session-comparison.ts(1) | design |
| 74 | not-run `fixture:blob-fetch-url-test-record` | 2 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: blobUpload as owner) ; unsure | none found (grep: blob[-_]?fetch[-_]?url[-_]?test[-_]?record|blobFetchUrlTestRecord) | wiring |
| 75 | not-run `fixture:positive-control` | 2 | unsure (default rule, group not individually read) | vana-creg3-logo.ts(1) | infra |
| 76 | not-run `fixture:withdrawn-stream-declaration` | 2 | unsure (default rule, group not individually read) | none found (grep: withdrawn[-_]?stream[-_]?declaration|withdrawnStreamDeclaration) | infra |
| 77 | not-run `fixture:callback-binding-observation` | 2 | unsure (default rule, group not individually read) | none found (grep: callback[-_]?binding[-_]?observation|callbackBindingObservation) | infra |
| 78 | not-run `fixture:rendered-owner-disclosure` | 2 | packages/conformance-suite/docs/flip-needs/auth.md "Not built" l.51-53 (review reader) + pages.md "Not built" l.49-50 | none found (grep: rendered[-_]?owner[-_]?disclosure|renderedOwnerDisclosure) | design |
| 79 | not-run `control:resources.openSyncHistory` | 2 | none: new (control with no kit route form) | vana-ps-resources.ts(5) | design |
| 80 | not-run `fixture:independently-read-blob-reference-valid` | 2 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: blobUpload as owner) ; unsure | none found (grep: independently[-_]?read[-_]?blob[-_]?reference[-_]?valid|independentlyReadBlobReferenceValid) | wiring |
| 81 | not-run `control:restart` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-disposable.ts(33), vana-ps-clock-process.ts(23), vana-ps-lifecycle.ts(15) | design |
| 82 | not-run `control:owner-review` | 1 | packages/conformance-suite/docs/flip-needs/pages.md "Package auth" (l.20-33: presentOwnerSession, installOwnerSigner) + packages/conformance-suite/docs/flip-needs/auth.md item 3 (l.34-47, owner presentation) ; fixture lacks ordinary review: unsure | vana-ps-families.ts(22), vana-ps-lifecycle.ts(6), vana-ps-page.ts(4) | wiring |
| 83 | not-run `input:capability:RS-7/expired-sync-cursor-reported-as-gone` | 1 | none: new (kit declaration or capability input) | vana-ps-disposable.ts(1) | infra |
| 84 | not-run `control:reviewReceipts.sessionComparison` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-session-comparison.ts(6), vana-ps-resources.ts(6), vana-ps-lookup-capture.ts(2) | design |
| 85 | not-run `fixture:complete-baseline-list-containing-valid` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: complete[-_]?baseline[-_]?list[-_]?containing[-_]?valid|completeBaselineListContainingValid) | wiring |
| 86 | not-run `control:reviewReceipts.fieldLookupOrder` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-resources.ts(6), vana-ps-lookup-capture.ts(3), vana-ps-session-comparison.ts(1) | design |
| 87 | not-run `control:widenView` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-views.ts(2) | design |
| 88 | not-run `control:controls.declareFieldsOnlySelection` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-declare.ts(3) | design |
| 89 | not-run `control:controls.declareNullableConsentTime` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-declare.ts(2) | design |
| 90 | not-run `input:capability:views` | 1 | none: new (kit declaration or capability input) | vana-ps-families.ts(35), vana-ps-disposable.ts(17), vana-ps-page.ts(13) | infra |
| 91 | not-run `control:selectionFixture.choose` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-families.ts(20), vana-ps-render.ts(11), vana-ps-selection-s4.ts(8) | design |
| 92 | not-run `fixture:trusted-https-client-document` | 1 | unsure (default rule, group not individually read) | none found (grep: trusted[-_]?https[-_]?client[-_]?document|trustedHttpsClientDocument) | infra |
| 93 | not-run `control:selectionFixture.declarationActivity` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-render.ts(10), vana-ps-families.ts(10), vana-ps-retrieval-canary.ts(6) | design |
| 94 | absent `(none)` | 1 | none: record not selected in thin shards | none found | infra |
| 95 | not-run `control:selectionFixture.redirectValidation` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-render.ts(10), vana-ps-families.ts(10), vana-personal-server.ts(7) | design |
| 96 | not-run `fixture:authenticated-owner-review-terms` | 1 | packages/conformance-suite/docs/flip-needs/auth.md "Not built" l.51-53 (review reader) + pages.md "Not built" l.49-50 | none found (grep: authenticated[-_]?owner[-_]?review[-_]?terms|authenticatedOwnerReviewTerms) | design |
| 97 | not-run `input:owner-narrowing-is-the-subject` | 1 | none: new (kit declaration or capability input) | none found (grep: owner-narrowing-is-the-subject) | infra |
| 98 | not-run `control:authorization.minimumCollectionEvidence` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-families.ts(130), vana-ps-adapter.ts(55), vana-ps-resources.ts(36) | design |
| 99 | not-run `control:clients` | 1 | none: new (needs provisioned clients: parameters.clients / hosted identity) | vana-ps-families.ts(11), vana-ps-records-fixtures.ts(7), vana-personal-server.ts(7) | infra |
| 100 | not-run `fixture:reviewed-and-retained-terms` | 1 | packages/conformance-suite/docs/flip-needs/auth.md "Not built" l.51-53 (review reader) + pages.md "Not built" l.49-50 | none found (grep: reviewed[-_]?and[-_]?retained[-_]?terms|reviewedAndRetainedTerms) | design |
| 101 | error `suite-error` / suite-error-other | 1 | unsure | none found | unsure |
| 102 | not-run `fixture:issuer-metadata-binding` | 1 | unsure (default rule, group not individually read) | none found (grep: issuer[-_]?metadata[-_]?binding|issuerMetadataBinding) | infra |
| 103 | not-run `fixture:semantic-access-mode-capture` | 1 | packages/conformance-suite/docs/flip-needs/auth.md "Not built" l.51-53 (review reader) + pages.md "Not built" l.49-50 | none found (grep: semantic[-_]?access[-_]?mode[-_]?capture|semanticAccessModeCapture) | design |
| 104 | not-run `fixture:same-review-and-issued-commitments` | 1 | packages/conformance-suite/docs/flip-needs/auth.md "Not built" l.51-53 (review reader) + pages.md "Not built" l.49-50 | none found (grep: same[-_]?review[-_]?and[-_]?issued[-_]?commitments|sameReviewAndIssuedCommitments) | design |
| 105 | not-run `fixture:approved-issued-purpose-evidence` | 1 | packages/conformance-suite/docs/flip-needs/auth.md "Not built" l.51-53 (review reader) + pages.md "Not built" l.49-50 | none found (grep: approved[-_]?issued[-_]?purpose[-_]?evidence|approvedIssuedPurposeEvidence) | design |
| 106 | not-run `fixture:preset-change-in-effect` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: preset[-_]?change[-_]?in[-_]?effect|presetChangeInEffect) | wiring |
| 107 | not-run `fixture:independent-multiple-instance-handles` | 1 | unsure (default rule, group not individually read) | none found (grep: independent[-_]?multiple[-_]?instance[-_]?handles|independentMultipleInstanceHandles) | infra |
| 108 | not-run `control:families.tokens` | 1 | none: new (needs provisioned clients: parameters.clients / hosted identity) | vana-ps-families.ts(17), vana-personal-server.ts(15), vana-ps-upgrade-families.ts(9) | infra |
| 109 | not-run `control:lifecycleDeployment.open.read` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-page.ts(224), vana-ps-families.ts(213), vana-ps-adapter.ts(123) | design |
| 110 | not-run `control:lifecycleDeployment.open.failNextTerminalEvidenceWrite` | 1 | packages/conformance-suite/docs/flip-needs/life.md need 5 (l.39-42: held request across a crash) | vana-ps-deployment-events.ts(4), vana-ps-lifecycle.ts(1) | design |
| 111 | not-run `control:lifecycleDeployment.open.erasureEvidence` | 1 | none: new (no kit route or flip-needs item for this member) | vana-w3-tail2.ts(10), vana-ps-lifecycle.ts(4) | design |
| 112 | not-run `control:tokens.observeOwnerErasureConfirmation` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-owner-ending.ts(1), vana-ps-families.ts(1) | design |
| 113 | not-run `control:renderLocalizedConsent` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-render.ts(6), vana-ps-families.ts(2) | design |
| 114 | not-run `control:lifecycleDeployment.open.readAsRecipient` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-lifecycle-reads.ts(4) | design |
| 115 | not-run `control:tokens.openOwnerLifecycleMovableClock` | 1 | packages/conformance-suite/docs/flip-needs/life.md need 8 / pages.md "Not built" l.45-50; unsure | vana-ps-movable-clock-owner.ts(3), vana-ps-families.ts(1) | design |
| 116 | not-run `control:selectionFixture.resultDelivery` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-render.ts(10), vana-ps-families.ts(10), vana-personal-server.ts(7) | design |
| 117 | not-run `fixture:reviewed-declaration-revision` | 1 | unsure (default rule, group not individually read) | none found (grep: reviewed[-_]?declaration[-_]?revision|reviewedDeclarationRevision) | infra |
| 118 | not-run `fixture:read-introspection-controls` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: read[-_]?introspection[-_]?controls|readIntrospectionControls) | wiring |
| 119 | not-run `fixture:openseparatedresources` | 1 | unsure (default rule, group not individually read) | none found (grep: openseparatedresources|openseparatedresources) | infra |
| 120 | not-run `input:capability:multi-instance` | 1 | none: new (kit declaration or capability input) | vana-ps-seed-fixtures.ts(4), vana-fan-f25.ts(1) | infra |
| 121 | not-run `control:reviewReceipts.contractInventory.routing` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-contract-capture.ts(9), vana-ps-resources.ts(7) | design |
| 122 | not-run `control:resources.ownerGrantList` | 1 | none: new (control with no kit route form) | vana-ps-seed-fixtures.ts(5), vana-ps-families.ts(4), vana-ps-resources.ts(1) | design |
| 123 | not-run `control:openProtectedSources` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-resource-probes.ts(1) | design |
| 124 | not-run `fixture:owner-credential-independently-arranged-stream` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: owner[-_]?credential[-_]?independently[-_]?arranged[-_]?stream|ownerCredentialIndependentlyArrangedStream) | wiring |
| 125 | not-run `fixture:owner-credentials-varying-just-subject` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: owner[-_]?credentials[-_]?varying[-_]?just[-_]?subject|ownerCredentialsVaryingJustSubject) | wiring |
| 126 | not-run `fixture:seed-not-present` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: seed[-_]?not[-_]?present|seedNotPresent) | wiring |
| 127 | not-run `fixture:same-grant-blob-size` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: blobUpload as owner) ; unsure | none found (grep: same[-_]?grant[-_]?blob[-_]?size|sameGrantBlobSize) | wiring |
| 128 | not-run `control:resources.introspection.localEquivalent` | 1 | none: new (control with no kit route form) | vana-ps-resources-b6.ts(45), vana-w5-intro.ts(12), vana-ps-disposable.ts(11) | design |
| 129 | not-run `control:capability:rate-limit` | 1 | none: new (no kit route or flip-needs item for this member) | none found (grep: capability:rate-limit) | design |
| 130 | not-run `control:reviewReceipts.contractInventory.approved` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-families.ts(87), vana-ps-contract-capture.ts(19), vana-ps-lifecycle.ts(14) | design |
| 131 | not-run `control:openClientView` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-b3.ts(2) | design |
| 132 | not-run `control:owner-review` / pushed-request-session-lost | 1 | packages/conformance-suite/docs/flip-needs/auth.md items 1 and 2 (l.6-32: pushedOwner member, pageAddresses); unsure | vana-ps-families.ts(44), vana-ps-page.ts(34), vana-ps-real-client-entry.ts(27) | wiring |
| 133 | not-run `control:tokens.controls.endGrants` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-families.ts(3), vana-ps-child-write-fault.ts(1) | design |
| 134 | not-run `control:lifecycleDeployment.open.securityRevoke` | 1 | none: new (no kit route or flip-needs item for this member) | vana-ps-lifecycle.ts(3) | design |
| 135 | not-run `fixture:subject-id-not-observable` | 1 | unsure (default rule, group not individually read) | vana-ps-subject-binding.ts(1) | infra |
| 136 | not-run `control:resources.reviewReceipts.ownerRemoval` | 1 | none: new (control with no kit route form) | vana-ps-resources.ts(6), vana-ps-owner-removal-observe.ts(6), vana-ps-owner-removal.ts(4) | design |
| 137 | not-run `fixture:owner-query-page-cursor-narrower-scope-token` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: owner[-_]?query[-_]?page[-_]?cursor[-_]?narrower[-_]?scope[-_]?token|ownerQueryPageCursorNarrowerScopeToken) | wiring |
| 138 | not-run `fixture:write-not-applied` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: write[-_]?not[-_]?applied|writeNotApplied) | wiring |
| 139 | not-run `fixture:independently-granted-read-decoded-action-refusal` | 1 | unsure (default rule, group not individually read) | none found (grep: independently[-_]?granted[-_]?read[-_]?decoded[-_]?action[-_]?refusal|independentlyGrantedReadDecodedActionRefusal) | infra |
| 140 | not-run `fixture:independently-granted-read-decided-action-refusals` | 1 | unsure (default rule, group not individually read) | none found (grep: independently[-_]?granted[-_]?read[-_]?decided[-_]?action[-_]?refusals|independentlyGrantedReadDecidedActionRefusals) | infra |
| 141 | not-run `fixture:ordinary-decoded-record-read-observe` | 1 | unsure (default rule, group not individually read) | none found (grep: ordinary[-_]?decoded[-_]?record[-_]?read[-_]?observe|ordinaryDecodedRecordReadObserve) | infra |
| 142 | not-run `fixture:starting-sparse-row-including-required` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: starting[-_]?sparse[-_]?row[-_]?including[-_]?required|startingSparseRowIncludingRequired) | wiring |
| 143 | not-run `fixture:missinginput` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: missinginput|missinginput) | wiring |
| 144 | not-run `fixture:complete-opening-sync-two-seeded` | 1 | packages/conformance-suite/docs/flip-needs/res.md item 4 (l.32-36: owner-scoped ingest/ingestDelete, T-srctok) ; unsure | none found (grep: complete[-_]?opening[-_]?sync[-_]?two[-_]?seeded|completeOpeningSyncTwoSeeded) | wiring |
| 145 | not-run `control:lifecycleDeployment.open.crashDuringRevocation` | 1 | packages/conformance-suite/docs/flip-needs/life.md need 5 (l.39-42: held request across a crash) | vana-ps-deployment-events.ts(3) | design |
| 146 | not-run `fixture:rendered-requested-streams` | 1 | packages/conformance-suite/docs/flip-needs/auth.md "Not built" l.51-53 (review reader) + pages.md "Not built" l.49-50 | none found (grep: rendered[-_]?requested[-_]?streams|renderedRequestedStreams) | design |

## Groups by reason code (all subgroups summed)

| verdict | code | rules |
|---|---|---|
| not-run | `control:owner-review` | 81 |
| not-run | `control:tokens.openOwnerLifecycle` | 65 |
| not-run | `control:kit.pages` | 48 |
| inconclusive | `rerun` | 48 |
| not-run | `control:kit.template` | 41 |
| not-run | `fixture:completed-observation` | 29 |
| not-run | `control:controls.identityClient` | 23 |
| fail | `violation` | 21 |
| not-run | `control:owner-review.narrow` | 16 |
| not-run | `fixture:seed` | 14 |
| not-run | `control:resources.introspection` | 13 |
| error | `suite-error` | 12 |
| not-run | `fixture:consent-retention-variants` | 12 |
| not-run | `fixture:decoded-referencing-record-fetch-url` | 11 |
| not-run | `control:seed` | 10 |
| not-run | `fixture:approval-terms-comparison` | 10 |
| not-run | `fixture:second-instance-declaration` | 10 |
| error | `adapter-error` | 10 |
| not-run | `control:owner-review.set-language` | 8 |
| not-run | `control:lifecycleDeployment.open.ownerReview` | 8 |
| not-run | `input:detected-restore-paths` | 8 |
| not-run | `input:role-manifest` | 8 |
| not-run | `fixture:confidential-client` | 8 |
| not-run | `control:otherClient` | 7 |
| not-run | `input:declaration-acceptance` | 6 |
| not-run | `fixture:rendered-owner-review` | 6 |
| not-run | `control:tokens.controls.disableLifecycleToken` | 6 |
| not-run | `control:lifecycleDeployment.issue.identity` | 6 |
| not-run | `control:declarations.admit` | 5 |
| not-run | `control:controls.publishNextDeclaration` | 5 |
| not-run | `control:controls.setEligibility` | 5 |
| not-run | `control:controls.loadAuthorizationState` | 5 |
| not-run | `control:lifecycleDeployment.open.recoveryProbe` | 5 |
| not-run | `control:resourceReferenceFixture` | 4 |
| not-run | `control:declare` | 4 |
| not-run | `fixture:producer-accepted-revision-witness` | 4 |
| not-run | `control:introspect` | 4 |
| not-run | `control:lifecycleDeployment.open.revokeToken` | 4 |
| not-run | `control:lifecycleDeployment.open.erasureEvidence.ownerDeleteProse` | 4 |
| not-run | `control:lifecycleDeployment.open.recover` | 4 |
| not-run | `fixture:read-missing` | 4 |
| not-run | `fixture:owner-query-expansion-fixture` | 4 |
| not-run | `control:selectionFixture.disclosureTemplate` | 3 |
| not-run | `control:hostedClients` | 3 |
| not-run | `control:lifecycleDeployment.open.loseHistory` | 3 |
| not-run | `control:lifecycleDeployment.open.failNextChildWrite` | 3 |
| not-run | `control:tokens.controls.advanceTo` | 3 |
| not-run | `fixture:family-resourcetopology-co-located-local` | 3 |
| not-run | `fixture:accepted-producer-writes-two-current` | 3 |
| not-run | `control:openExtensionDeployment` | 3 |
| not-run | `control:resources.openFailureProbe` | 3 |
| not-run | `fixture:retained-selection-declaration` | 3 |
| not-run | `control:tokens.observeOwnerReceiptView` | 3 |
| not-run | `control:declarations.read` | 2 |
| not-run | `input:statement-list` | 2 |
| not-run | `input:not-measurable-as-shipped` | 2 |
| not-run | `fixture:reviewed-grant-expiry` | 2 |
| not-run | `fixture:rendered-requester-metadata` | 2 |
| not-run | `control:controls.declareEmptyRequiredFloor` | 2 |
| not-run | `fixture:two-eligible-instances` | 2 |
| not-run | `control:narrowing` | 2 |
| not-run | `control:reviewReceipts.firstLookupOrder` | 2 |
| not-run | `fixture:blob-fetch-url-test-record` | 2 |
| not-run | `fixture:positive-control` | 2 |
| not-run | `fixture:withdrawn-stream-declaration` | 2 |
| not-run | `fixture:callback-binding-observation` | 2 |
| not-run | `fixture:rendered-owner-disclosure` | 2 |
| not-run | `control:resources.openSyncHistory` | 2 |
| not-run | `fixture:independently-read-blob-reference-valid` | 2 |
| not-run | `control:restart` | 1 |
| not-run | `input:capability:RS-7/expired-sync-cursor-reported-as-gone` | 1 |
| not-run | `control:reviewReceipts.sessionComparison` | 1 |
| not-run | `fixture:complete-baseline-list-containing-valid` | 1 |
| not-run | `control:reviewReceipts.fieldLookupOrder` | 1 |
| not-run | `control:widenView` | 1 |
| not-run | `control:controls.declareFieldsOnlySelection` | 1 |
| not-run | `control:controls.declareNullableConsentTime` | 1 |
| not-run | `input:capability:views` | 1 |
| not-run | `control:selectionFixture.choose` | 1 |
| not-run | `fixture:trusted-https-client-document` | 1 |
| not-run | `control:selectionFixture.declarationActivity` | 1 |
| absent | `(none)` | 1 |
| not-run | `control:selectionFixture.redirectValidation` | 1 |
| not-run | `fixture:authenticated-owner-review-terms` | 1 |
| not-run | `input:owner-narrowing-is-the-subject` | 1 |
| not-run | `control:authorization.minimumCollectionEvidence` | 1 |
| not-run | `control:clients` | 1 |
| not-run | `fixture:reviewed-and-retained-terms` | 1 |
| not-run | `fixture:issuer-metadata-binding` | 1 |
| not-run | `fixture:semantic-access-mode-capture` | 1 |
| not-run | `fixture:same-review-and-issued-commitments` | 1 |
| not-run | `fixture:approved-issued-purpose-evidence` | 1 |
| not-run | `fixture:preset-change-in-effect` | 1 |
| not-run | `fixture:independent-multiple-instance-handles` | 1 |
| not-run | `control:families.tokens` | 1 |
| not-run | `control:lifecycleDeployment.open.read` | 1 |
| not-run | `control:lifecycleDeployment.open.failNextTerminalEvidenceWrite` | 1 |
| not-run | `control:lifecycleDeployment.open.erasureEvidence` | 1 |
| not-run | `control:tokens.observeOwnerErasureConfirmation` | 1 |
| not-run | `control:renderLocalizedConsent` | 1 |
| not-run | `control:lifecycleDeployment.open.readAsRecipient` | 1 |
| not-run | `control:tokens.openOwnerLifecycleMovableClock` | 1 |
| not-run | `control:selectionFixture.resultDelivery` | 1 |
| not-run | `fixture:reviewed-declaration-revision` | 1 |
| not-run | `fixture:read-introspection-controls` | 1 |
| not-run | `fixture:openseparatedresources` | 1 |
| not-run | `input:capability:multi-instance` | 1 |
| not-run | `control:reviewReceipts.contractInventory.routing` | 1 |
| not-run | `control:resources.ownerGrantList` | 1 |
| not-run | `control:openProtectedSources` | 1 |
| not-run | `fixture:owner-credential-independently-arranged-stream` | 1 |
| not-run | `fixture:owner-credentials-varying-just-subject` | 1 |
| not-run | `fixture:seed-not-present` | 1 |
| not-run | `fixture:same-grant-blob-size` | 1 |
| not-run | `control:resources.introspection.localEquivalent` | 1 |
| not-run | `control:capability:rate-limit` | 1 |
| not-run | `control:reviewReceipts.contractInventory.approved` | 1 |
| not-run | `control:openClientView` | 1 |
| not-run | `control:tokens.controls.endGrants` | 1 |
| not-run | `control:lifecycleDeployment.open.securityRevoke` | 1 |
| not-run | `fixture:subject-id-not-observable` | 1 |
| not-run | `control:resources.reviewReceipts.ownerRemoval` | 1 |
| not-run | `fixture:owner-query-page-cursor-narrower-scope-token` | 1 |
| not-run | `fixture:write-not-applied` | 1 |
| not-run | `fixture:independently-granted-read-decoded-action-refusal` | 1 |
| not-run | `fixture:independently-granted-read-decided-action-refusals` | 1 |
| not-run | `fixture:ordinary-decoded-record-read-observe` | 1 |
| not-run | `fixture:starting-sparse-row-including-required` | 1 |
| not-run | `fixture:missinginput` | 1 |
| not-run | `fixture:complete-opening-sync-two-seeded` | 1 |
| not-run | `control:lifecycleDeployment.open.crashDuringRevocation` | 1 |
| not-run | `fixture:rendered-requested-streams` | 1 |

## Group detail (reason text, suite source files, example rules)

### 1. not-run `control:owner-review` wallet-signature-rejected (67)
- text: The product's own pages did not open the owner's review: The page offers nothing matching [data-testid="pdpp-consent-review"], [data-testid="pdpp-consent-fatal"]. The page said: "Sign in to Vana Try again Your Personal Server didn’t accept your wallet’s signat
- suite source: `src/tests/case-judgements.ts` (36), `src/tests/token-family.ts` (31)
- rules: 7-1484-4, 7-1484-4b, 7-1714-0, 7-1714-3, 7-1720-0, 7-1720-1, 7-1731-0, 7-1731-3, 7-1746-3, 7-1748-6, 7-1808-0, 7-1808-11 ...

### 2. not-run `control:tokens.openOwnerLifecycle`  (65)
- text: The target exposes no owner-ending and erasure-history operation.
- suite source: `src/tests/owner-lifecycle-reports.ts` (17), `src/tests/owner-lifecycle-ending.ts` (15), `src/tests/owner-lifecycle-restore.ts` (15), `src/tests/owner-lifecycle-durability.ts` (7)
- rules: 7-1652-0, 7-1654-1, 7-1746-2, 7-1746-4, 7-1748-1, 7-1748-2, 7-1748-3, 7.15-11, 7.15-4b, 7.15-9b, 7.22-9b, 7.23-14b ...

### 3. not-run `control:kit.template`  (41)
- text: The kit's route template repeats with the name "record", which is not a free name (it is one the suite supplies or is not a plain word).
- suite source: `src/tests/resource-family-owner-query.ts` (8), `src/tests/resource-family-sync.ts` (6), `src/tests/resource-family-authenticated-scope.ts` (4), `src/tests/resource-family-producer.ts` (3)
- rules: 4.6-7b, 7-1403-6, 7-1469-1, 7.10-3, 8.16-8, 8.4-4a, 8.4-4b, 8.L1957a, 8.L1960a, 8.L2014c, 8.L2028b, 8.L2030b ...

### 4. not-run `control:kit.pages` pushed-request-session-lost (25)
- text: The kit's page tasks did not take the owner's decision on the product's own pages: The page offers nothing matching [data-testid="pdpp-consent-review"], [data-testid="pdpp-consent-fatal"]. The page said: "Try again We couldn’t open this request on your Persona
- suite source: `src/tests/resource-family-client-order.ts` (8), `src/tests/resource-family-sync-horizons.ts` (8), `src/tests/case-judgements.ts` (6), `src/tests/cross-stream-lookup.ts` (1)
- rules: 4.11-1, 7-1398-7, 7-1401-5, 8.12-17, 8.13-6, 8.L2212a, 8.L2220a, 8.L2245b, 8.L2245c, 8.L2245d, 8.L2245e, 8.L2245h ...

### 5. not-run `control:kit.pages` wallet-signature-rejected (23)
- text: The kit's page tasks did not open the owner's review of the pushed request on the product's own page: The page offers nothing matching [data-testid="pdpp-consent-review"], [data-testid="pdpp-consent-fatal"]. The page said: "Sign in to Vana Try again Your Perso
- suite source: `src/tests/resource-metadata.ts` (5), `src/tests/grant-delivery.ts` (4), `src/tests/resource-server.ts` (3), `src/tests/grant-integrity.ts` (3)
- rules: 4.10-1, 4.6-10, 7.15-17, 7.17-2, 7.2-18, 7.2-5, 7.21-21, 7.21-25, 7.23-6, 7.3-1, 7.3-12, 7.3-2 ...

### 6. not-run `control:controls.identityClient`  (23)
- text: Registered clients in each requester identity state
- suite source: `src/tests/case-judgements.ts` (14)
- rules: 6.1-12, 6.1-7, 6.1-8, 6.5-5, 6.L1032-1, 6.L1034-1, 6.R1029-1, 6.R1030-1, 6.R1030-2, 6.R1032-1, 6.R1033-1-m, 6.R1033-2 ...

### 7. not-run `fixture:completed-observation`  (22)
- text: Requires an independently observed empty append-only instance using the normal producer path.
- suite source: `src/tests/case-judgements.ts` (22), `src/tests/query-surface.ts` (2), `src/tests/record-operator.ts` (2), `src/tests/resource-server.ts` (1)
- rules: 4.2-1a, 4.2-1b, 4.3-8, 4.4-4, 4.4-5, 4.4-6, 4.7-23, 5.8-4-rs, 7-1739-3, 7.10-2, 8.14-1, 8.5-1 ...

### 8. inconclusive `rerun` no-decoded-review-decision (22)
- text: The valid selection produced no decoded owner-review decision.
- suite source: `src/tests/selection-resolution.ts` (22), `src/tests/minimum-collection-independence.ts` (4), `src/tests/consent-artifact.ts` (2), `src/tests/selection-validation.ts` (1)
- rules: 6.11-10, 6.12-12, 6.12-13, 6.12-14, 6.12-7, 6.12-8, 6.13-2, 6.13-3, 6.14-2, 6.14-3, 6.14-4, 6.14-6 ...

### 9. fail `violation` product-answered-wrongly (21)
- text: The observed behavior failed this check. Sparse client list and single-record reads retain the frozen required fields and omit the other optional fields.
- suite source: `src/tests/case-judgements.ts` (7), `src/tests/record-sync.ts` (6), `src/tests/resource-server.ts` (3), `src/tests/resource-family-access.ts` (2)
- rules: 4.3-2, 4.6-5b, 4.7-13, 4.7-19, 4.7-21, 4.7-22, 7-1398-6, 8.12-14, 8.15-3, 8.L1962a, 8.L1967a, 8.L2109a ...

### 10. not-run `control:owner-review.narrow`  (16)
- text: A page task for this owner choice, which the product's page tasks do not offer
- suite source: `src/tests/case-judgements.ts` (14)
- rules: 4.3-6a, 4.3-6b, 6.11-1a, 6.11-1b, 6.11-2, 6.14-5, 6.15-10, 6.15-11, 6.15-12, 6.15-4, 7.2-13, AS-30a ...

### 11. not-run `fixture:seed` no-browser (14)
- text: No browser found. Install Chrome or Chromium, or set PDPP_CONFORMANCE_BROWSER.
- suite source: `src/tests/case-judgements.ts` (5), `src/tests/resource-family-sync.ts` (4), `src/tests/resource-family-access.ts` (1), `src/tests/resource-family-owner-query.ts` (1)
- rules: 4.3-3, 4.4-14, 4.4-15, 4.7-14c, 4.7-20, 8.12-19, 8.12-32, 8.3-2b, 8.L1959c, 8.L1997b, 8.L2245g, 8.L2431b ...

### 12. not-run `control:resources.introspection`  (13)
- text: A cooperating AS control for an inactive answer to the same grant
- suite source: `src/tests/resource-family-introspection.ts` (8), `src/tests/case-judgements.ts` (4), `src/tests/resource-family-access.ts` (1)
- rules: 4.7-14b, 8.3-12, 8.3-13, 8.3-14, 8.3-15, 8.L1957b, 8.L2014b, 8.L2018a, 8.L2426a, RS-30a, RS-30b, RS-3c ...

### 13. not-run `fixture:consent-retention-variants`  (12)
- text: Captured rendered owner disclosure for the grant with a retention limit
- suite source: 
- rules: 6.R1286-1, 6.R1288-1, 6.R1290-1, 6.R1291-1, 6.R1292-1, 6.R1293-1, 6.R1294-1, 6.R1295-1, 6.R1297-1, 6.R1298-1, 6.R1299-1, AS-45

### 14. not-run `fixture:decoded-referencing-record-fetch-url`  (11)
- text: A decoded referencing record with a fetch_url, to test the refusals against
- suite source: `src/tests/case-judgements.ts` (11)
- rules: 8.15-4, 8.L2358a, 8.L2360a, 8.L2364a, 8.L2364b, 8.L2367a, 8.L2369a, 8.L2380a, 8.L2384b, 8.L2428a, RS-18b

### 15. not-run `control:seed`  (10)
- text: Requires an independently observed empty mutable-state instance using the normal producer path.
- suite source: `src/tests/minimum-collection-independence.ts` (4), `src/tests/operator-http.ts` (3), `src/tests/record-operator.ts` (2), `src/tests/consent-artifact.ts` (2)
- rules: 4.4-7, 4.6-12, 4.6-6, 6.12-20, 6.15-14, 6.16-8, 7.10-1, 7.3-5, 8.17-17, 8.17-21

### 16. not-run `fixture:approval-terms-comparison`  (10)
- text: The terms the final owner review shows for the current request
- suite source: `src/tests/case-judgements.ts` (10)
- rules: 6.11-11, 6.12-33, 6.16-11, 7.2-15, 7.2-17, 7.2-6, 7.2-8, AS-15a, AS-15b, AS-15c

### 17. not-run `fixture:second-instance-declaration`  (10)
- text: the suite's selection source declared on the second instance
- suite source: `src/tests/authorization-review-privacy.ts` (6), `src/tests/consent-artifact.ts` (6), `src/tests/selection-resolution.ts` (1)
- rules: 6.12-1, 6.12-15, 6.12-16, 6.12-17, 6.12-18, 6.12-19, 6.12-21, 6.12-34, 6.15-17, 7.3-14

### 18. error `adapter-error` no-browser (10)
- text: request threw: No browser found. Install Chrome or Chromium, or set PDPP_CONFORMANCE_BROWSER.
- suite source: `src/tests/case-judgements.ts` (5)
- rules: 6.6-5, 6.6-6, 7-1376-4, AS-24a, AS-24b, AS-24c, AS-49, AS-52a, AS-52b, AS-52c

### 19. not-run `control:owner-review` source-not-connected (9)
- text: The product's own pages did not take the owner's decision: The page offers nothing matching [data-testid="pdpp-approve"]. The page said: "This request cannot be approved Your Personal Server doesn't have the data this app asked for. Connect that source to your
- suite source: 
- rules: 6.12-3, AS-2a, AS-2b, AS-2c, AS-2d, AS-30e, AS-53a, AS-53b, AS-53c

### 20. inconclusive `rerun` response-decided-nothing (9)
- text: The response decided nothing about An independently provisioned inventory of profile token kinds for this resource. Run the case again once the server answers it.
- suite source: `src/tests/case-judgements.ts` (7), `src/tests/resource-family-change-tracking.ts` (2)
- rules: 8.L2045a, 8.L2054a, 8.L2221a, 8.L2234b, 8.L2356b, 8.L2359a, RS-16a, RS-18a, RS-23e

### 21. not-run `control:owner-review.set-language`  (8)
- text: A page task for this owner choice, which the product's page tasks do not offer
- suite source: `src/tests/case-judgements.ts` (8)
- rules: 6.5-2, 6.R1077-1, 6.R1079-1, 6.R1080-1, 6.R1081-1, 7.2-12, AS-34a, AS-34b

### 22. not-run `control:lifecycleDeployment.open.ownerReview`  (8)
- text: No observation of the actual owner disconnect surface.
- suite source: `src/tests/lifecycle-durability.ts` (5), `src/tests/case-judgements.ts` (2), `src/tests/lifecycle-retention-reports.ts` (2)
- rules: 7.15-1, 7.15-8, 7.15-9, 7.18-32, 7.21-23, 7.21-24, 7.21-26, 7.21-27

### 23. not-run `input:detected-restore-paths`  (8)
- text: The deployment declares no list of restore paths its mechanism detects, so whether the database-only restore binds the AS is not known (Core 1814).
- suite source: `src/tests/lifecycle-election.ts` (2), `src/tests/lifecycle-durability.ts` (2), `src/tests/lifecycle-issuance.ts` (2), `src/tests/lifecycle-recorded-events.ts` (2)
- rules: 7.15-14, 7.15-16, 7.23-12, 7.23-13, 7.23-18, 7.23-19, 7.23-21, 7.23-4

### 24. not-run `input:role-manifest`  (8)
- text: A topology flag alone cannot remove this duty. Supply a role manifest or verified metadata showing the deployment is co-located. Set applicability.topology with the observed topology evidence, or expose a separatedIntrospectionFixture when the separated bounda
- suite source: `src/tests/separated-introspection.ts` (8), `src/tests/resource-server.ts` (1)
- rules: 7.4-6, 7.7-2, 8.15-10, 8.3-16, 8.3-3, 8.3-4, 8.3-5, 8.3-6

### 25. not-run `fixture:confidential-client` confidential-client (8)
- text: Registered confidential client with token-endpoint authentication
- suite source: `src/tests/case-judgements.ts` (7), `src/tests/token-family.ts` (2)
- rules: AS-25, P4-2, P4-6, P4-8, P4-9, S10-revocation-12a, S10-revocation-12b, S10-revocation-19

### 26. inconclusive `rerun` no-admission-decision (7)
- text: Could not observe a declaration admission decision for the baseline fixture.
- suite source: `src/tests/declaration-admission.ts` (7), `src/tests/declaration-validity.ts` (1)
- rules: 4.2-3, 5.3-6, 5.3-9, 5.4-4, 5.5-7, 5.6-3, 6.7-2

### 27. not-run `control:otherClient`  (7)
- text: A second synthetic client for the same owner and instance
- suite source: 
- rules: 7-1378-6, 7-1390-4, 7.4-1, 7.4-2, AS-29b, AS-29d, AS-29e

### 28. error `suite-error` no-decommission-controls (7)
- text: No decommission review and lifecycle recovery controls.
- suite source: `src/tests/case-judgements.ts` (7), `src/tests/lifecycle-durability.ts` (1), `src/tests/lifecycle-erasure-evidence.ts` (1)
- rules: 7.15-2, 7.15-5, 7.15-6, 7.15-7, 7.18-31, 7.23-29, AS-46b

### 29. not-run `input:declaration-acceptance`  (6)
- text: Whose state the acceptance of the fixture source's declaration is (the authorization family's declarationAcceptance): a request that only the declaration makes invalid is refused in public when acceptance is public, and deferred to the owner's review when it i
- suite source: `src/tests/case-judgements.ts` (1)
- rules: 6.11-14, 6.11-17, 6.R1202-1, AS-11a, AS-27b, AS-27d

### 30. inconclusive `rerun` rerun-other (6)
- text: A decision on a declared minimum field outside the request ceiling from the target: HTTP 201, which is neither a refusal as invalid_authorization_details nor an owner interaction.
- suite source: `src/tests/case-judgements.ts` (4), `src/tests/token-family.ts` (1), `src/tests/multi-instance.ts` (1)
- rules: 6.15-2, 6.15-3, 7-1718-0, 8.13-5, AS-19a, S10-token-security-11

### 31. not-run `fixture:rendered-owner-review`  (6)
- text: Authenticated owner review of the complete request: authenticated owner review
- suite source: 
- rules: 6.R1090-5a, 6.R1090-5b, AS-28a, AS-28c, AS-28d, AS-6b

### 32. not-run `control:tokens.controls.disableLifecycleToken`  (6)
- text: Synthetic disable control for a lifecycle token
- suite source: `src/tests/token-family.ts` (6)
- rules: 7-1717-0, 7-1739-0, 7-1739-1, 7.21-15, 7.21-16, D3-1

### 33. not-run `control:lifecycleDeployment.issue.identity` second-client (6)
- text: A second separately provisioned client in this fixture (parameters.clients)
- suite source: `src/tests/lifecycle-election.ts` (2), `src/tests/case-judgements.ts` (2), `src/tests/lifecycle-durability.ts` (2)
- rules: 7.15-15, 7.15-18, 7.21-1, 7.21-20, P6-2, P6-3

### 34. not-run `control:declarations.admit`  (5)
- text: A route that submits a declaration document to the product's own admission
- suite source: `src/tests/case-judgements.ts` (3)
- rules: 5.R798-2, AS-12, AS-22a, AS-22b, AS-27a

### 35. not-run `control:controls.publishNextDeclaration`  (5)
- text: Install the next synthetic declaration
- suite source: `src/tests/case-judgements.ts` (1)
- rules: 6.11-9, 7-1381-4, AS-16a, AS-16b, AS-51d

### 36. not-run `control:controls.setEligibility`  (5)
- text: Isolated owner eligibility control
- suite source: `src/tests/case-judgements.ts` (4)
- rules: 6.12-29, 6.12-31, AS-27c, AS-57a, AS-57b

### 37. not-run `control:controls.loadAuthorizationState`  (5)
- text: Isolated persisted authorization state loader
- suite source: 
- rules: 7-1477-0, 7-1477-1, 7-1477-2, AS-21a, AS-21b

### 38. not-run `control:lifecycleDeployment.open.recoveryProbe`  (5)
- text: No ordinary staged recovery and mixed-selection request probes.
- suite source: `src/tests/lifecycle-recovery.ts` (5)
- rules: 7.22-3, 7.22-4, 7.22-5, 7.22-6, 7.22-8

### 39. not-run `control:resourceReferenceFixture`  (4)
- text: Requires resourceReferenceFixture.
- suite source: `src/tests/case-judgements.ts` (4)
- rules: 4.11-4, 4.11-5, 4.11-6, 4.11-8

### 40. not-run `control:declare`  (4)
- text: Requires the public compound-key declaration and its independently seeded record in one instance.
- suite source: `src/tests/selection-resolution.ts` (4)
- rules: 4.6-8, 5.5-5, 6.15-13, 7.2-4

### 41. not-run `fixture:completed-observation` wallet-signature-rejected (4)
- text: The kit's page tasks did not open the owner's review of the pushed request on the product's own page: The page offers nothing matching [data-testid="pdpp-consent-review"], [data-testid="pdpp-consent-fatal"]. The page said: "Sign in to Vana Try again Your Perso
- suite source: `src/tests/case-judgements.ts` (4)
- rules: 4.7-28, 8.L2425a, AS-46d, RS-19-revoked

### 42. not-run `fixture:producer-accepted-revision-witness`  (4)
- text: The producer accepted each revision witness
- suite source: `src/tests/resource-family-declaration-revision.ts` (4), `src/tests/case-judgements.ts` (1)
- rules: 5.10-9-rs, 7-1381-5, 8.L1969c, RS-15b

### 43. not-run `control:introspect`  (4)
- text: Authenticated RS grant observation
- suite source: 
- rules: 6.11-12, 7.2-16, AS-51a, AS-51b

### 44. error `suite-error` passed-without-recorded-exchange (4)
- text: A recorded exchange from the same run that decides 6.15-1; AS-53/minimum-validates-field-members-and-ceiling passed without recording one
- suite source: `src/tests/case-judgements.ts` (4)
- rules: 6.15-1, 6.15-6, 6.15-8, 6.15-9

### 45. not-run `control:lifecycleDeployment.open.revokeToken`  (4)
- text: A client revocation and the owner's display of the ended grant.
- suite source: `src/tests/case-judgements.ts` (4), `src/tests/lifecycle-durability.ts` (1), `src/tests/lifecycle-revocation.ts` (1)
- rules: 7.15-4, 7.18-30, P4-7, S10-revocation-17

### 46. not-run `control:lifecycleDeployment.open.erasureEvidence.ownerDeleteProse`  (4)
- text: The words of the actual delete surface were not captured; a structured notice the adapter built from them does not stand in for them.
- suite source: `src/tests/lifecycle-erasure-evidence.ts` (4)
- rules: 7.18-24, 7.18-25, 7.18-26, 7.18-27

### 47. not-run `control:lifecycleDeployment.open.recover`  (4)
- text: No recovery, compromise, introspection and read controls.
- suite source: `src/tests/case-judgements.ts` (4), `src/tests/lifecycle-wire-observation.ts` (1), `src/tests/lifecycle-processing-authority.ts` (1), `src/tests/lifecycle-recovery.ts` (1)
- rules: 7.21-18, 7.21-22, 7.22-10, 7.22-9

### 48. not-run `fixture:read-missing`  (4)
- text: The resource server's RS-to-AS introspection capture, with a cooperating authorization server
- suite source: `src/tests/case-judgements.ts` (4)
- rules: 8.3-19, 8.L1959a, 8.L1961a, 8.L2016e

### 49. not-run `fixture:owner-query-expansion-fixture`  (4)
- text: An owner query expansion fixture with related, other-instance and out-of-scope witnesses
- suite source: `src/tests/resource-family-owner-query.ts` (4)
- rules: 8.L2243a, 8.L2243b, 8.L2243c, 8.L2259b

### 50. not-run `control:selectionFixture.disclosureTemplate`  (3)
- text: Requires the disposable OAuth/RAR selectionFixture with this observation hook.
- suite source: `src/tests/consent-language-evidence.ts` (3)
- rules: 6.16-15, 6.16-16, 6.16-17

### 51. not-run `control:owner-review` page-did-not-move (3)
- text: The product's own pages did not take the owner's decision: Every task for this page ran and the page did not move on.
- suite source: 
- rules: 6.8-24a, 6.8-24b, AS-36d

### 52. not-run `control:hostedClients`  (3)
- text: Synthetic valid, malformed and policy-denied hosted client IDs
- suite source: `src/tests/case-judgements.ts` (3)
- rules: 6.R1023-1, AS-50a, AS-50b

### 53. not-run `control:lifecycleDeployment.open.loseHistory`  (3)
- text: No history loss, authoritative recovery, and enforcement probes.
- suite source: `src/tests/case-judgements.ts` (3), `src/tests/lifecycle-durability.ts` (2), `src/tests/lifecycle-issuance.ts` (1)
- rules: 7.17-1, 7.23-11, 7.23-22

### 54. not-run `control:lifecycleDeployment.open.failNextChildWrite`  (3)
- text: No witnessed child write interruption, durable reopen and independent owner status view.
- suite source: `src/tests/lifecycle-recorded-events.ts` (3)
- rules: 7.23-26, 7.23-27, 7.23-28

### 55. not-run `control:tokens.controls.advanceTo`  (3)
- text: Controlled clock for the single-use read window
- suite source: `src/tests/case-judgements.ts` (3)
- rules: 7.8-4, 8.L2000a, AS-10

### 56. not-run `fixture:family-resourcetopology-co-located-local`  (3)
- text: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.
- suite source: `src/tests/resource-family-separated.ts` (3)
- rules: 8.L1958a, RS-4, S10-token-security-5

### 57. not-run `fixture:accepted-producer-writes-two-current`  (3)
- text: Accepted producer writes for the two current-scope owner records
- suite source: `src/tests/resource-family-owner-filter.ts` (3)
- rules: 8.L1965a, 8.L1965b, RS-5a

### 58. not-run `control:openExtensionDeployment`  (3)
- text: A deployment-provided complete inventory of installed extension profiles
- suite source: `src/tests/resource-extension-contracts.ts` (3)
- rules: 8.L2056a, 8.L2060d, S12-extensions-2

### 59. not-run `control:resources.openFailureProbe`  (3)
- text: Target exposes no openFailureProbe expired-checkpoint control with an independently retired checkpoint and a correlated expiry trace, and no whole-store backup to lose history with instead.
- suite source: `src/tests/resource-family-storage-decisions.ts` (3)
- rules: 8.L2430a, 8.L2432a, RS-32b

### 60. not-run `fixture:retained-selection-declaration`  (3)
- text: The retained source declaration for the selection fixture and revision.
- suite source: 
- rules: AS-5a, AS-5b, AS-5c

### 61. not-run `fixture:completed-observation` second-client (3)
- text: A second separately provisioned client in this fixture (parameters.clients)
- suite source: `src/tests/case-judgements.ts` (3)
- rules: D2-1, D2-2, D2-3

### 62. not-run `control:tokens.observeOwnerReceiptView`  (3)
- text: The owner's view of an erasure instruction: its latest stage, receipt time and deletion date
- suite source: `src/tests/token-family.ts` (3)
- rules: P4-3, P4-4, S10-revocation-15

### 63. not-run `control:declarations.read`  (2)
- text: What the product serves back for an accepted declaration revision
- suite source: `src/tests/case-judgements.ts` (2)
- rules: 5.10-4, 5.10-4-mn

### 64. not-run `input:statement-list`  (2)
- text: Requires a traced public capability decision on the ordinary authorization path.
- suite source: `src/tests/selection-resolution.ts` (2)
- rules: 6.12-10, 6.12-9

### 65. not-run `input:not-measurable-as-shipped`  (2)
- text: Not measurable as shipped: the owner's approval with only the non-minimum fields unticked did not reach a decision and token exchange on this page / A decision on a declared minimum field outside the request ceiling from the target: HTTP 201, which is neither 
- suite source: `src/tests/selection-resolution.ts` (2), `src/tests/case-judgements.ts` (1), `src/tests/minimum-collection-independence.ts` (1)
- rules: 6.14-1, 6.14-7

### 66. inconclusive `rerun` HTTP-201-not-refusal (2)
- text: A decision on date-time bounds on a date consent_time_field from the target: HTTP 201, which is neither a refusal as invalid_authorization_details nor an owner interaction.
- suite source: `src/tests/case-judgements.ts` (2), `src/tests/selection-resolution.ts` (1)
- rules: 6.15-16, 6.15-7

### 67. not-run `fixture:reviewed-grant-expiry`  (2)
- text: The observed expiry on the final review and issued Core grant
- suite source: 
- rules: 6.16-13, 6.16-21

### 68. not-run `fixture:rendered-requester-metadata`  (2)
- text: Requester metadata actually shown in the matched consent review.
- suite source: `src/tests/case-judgements.ts` (2)
- rules: 7-1379-5, 7-1379-7

### 69. not-run `control:controls.declareEmptyRequiredFloor`  (2)
- text: Source declaration control for a stream whose schema requires no field
- suite source: 
- rules: 7-1400-6, AS-51c

### 70. not-run `fixture:two-eligible-instances`  (2)
- text: A second instance handle the AS issued to this client (the controls.otherSourceInstance member), to name beside the stream's own handle in one resources request. The two handles need not both be eligible: the rule counts the handles listed beside resources.
- suite source: `src/tests/case-judgements.ts` (2)
- rules: 7-1403-5, AS-11b

### 71. not-run `control:narrowing`  (2)
- text: Owner withdrawal to narrow a grant
- suite source: 
- rules: 7.12-1, 7.15-10

### 72. inconclusive `rerun` recovery-request-no-review (2)
- text: The target's final answer to a recovery request naming a grant this client holds, with the owner approving it (a correlated authorization code): pushed authorization request: no observed owner review or terminal authorization refusal after the page the pushed 
- suite source: 
- rules: 7.22-1, AS-33

### 73. not-run `control:reviewReceipts.firstLookupOrder`  (2)
- text: Each requested category needs a matched refusal, complete same-build trace, and a separate same-fixture lookup control.
- suite source: `src/tests/resource-lookup-boundaries.ts` (2)
- rules: 8.12-11, 8.13-3

### 74. not-run `fixture:blob-fetch-url-test-record`  (2)
- text: A blob fetch_url to test, from the record read
- suite source: `src/tests/case-judgements.ts` (2)
- rules: 8.15-1, 8.15-2

### 75. not-run `fixture:positive-control`  (2)
- text: A positive control for a typed range declaration
- suite source: `src/tests/resource-family-owner-query.ts` (2)
- rules: 8.L2241b, RS-22d

### 76. not-run `fixture:withdrawn-stream-declaration`  (2)
- text: The product reporting the primary stream withdrawn from its retained declaration
- suite source: `src/tests/case-judgements.ts` (2)
- rules: 8.L2259a, 8.L2334c

### 77. not-run `fixture:callback-binding-observation`  (2)
- text: A recorded exchange for the callback the browser landed on, with its extra parameters
- suite source: 
- rules: AS-3a, AS-3b

### 78. not-run `fixture:rendered-owner-disclosure`  (2)
- text: Captured rendered owner disclosure for independent recipients and processors
- suite source: 
- rules: AS-56a, AS-56b

### 79. not-run `control:resources.openSyncHistory`  (2)
- text: The target supplies no independent stream inventory and horizon-retention controls.
- suite source: `src/tests/resource-family-sync-retention.ts` (2)
- rules: RS-20b, RS-7a

### 80. not-run `fixture:independently-read-blob-reference-valid`  (2)
- text: An independently read blob reference with a valid consent time
- suite source: `src/tests/case-judgements.ts` (2)
- rules: RS-22b, RS-22c

### 81. not-run `control:restart`  (1)
- text: Losing history needs a whole-store backup taken before the checkpoint and restored afterwards; the deployment offers no such control. Partial history loss is not allowed under the restore ruling.
- suite source: `src/tests/record-sync.ts` (1)
- rules: 4.11-9

### 82. not-run `control:owner-review`  (1)
- text: Requires an ordinary rendered owner review for the field-restricted fixture stream.
- suite source: `src/tests/record-disclosure.ts` (1)
- rules: 4.3-5

### 83. not-run `input:capability:RS-7/expired-sync-cursor-reported-as-gone`  (1)
- text: A role manifest or verified metadata showing the capability this requirement is conditional on. A capability declaration alone does not remove the duty.
- suite source: `src/tests/case-judgements.ts` (1)
- rules: 4.4-11

### 84. not-run `control:reviewReceipts.sessionComparison`  (1)
- text: Matched populated and zero-output comparisons for both exact effective scopes.
- suite source: `src/tests/resource-family-cursor-privacy.ts` (1)
- rules: 4.4-2

### 85. not-run `fixture:complete-baseline-list-containing-valid`  (1)
- text: A complete baseline list containing the valid control and no conflicting identity
- suite source: `src/tests/resource-family-producer.ts` (1)
- rules: 4.6-9b

### 86. not-run `control:reviewReceipts.fieldLookupOrder`  (1)
- text: A matched 403 field_not_granted trace and a distinct same-build, same-fixture, same-scope granted control observing both lookups.
- suite source: `src/tests/resource-lookup-boundaries.ts` (1)
- rules: 4.7-15

### 87. not-run `control:widenView`  (1)
- text: The adapter has no widenView hook, so the view cannot be evolved after issuance and the obligation has nothing to act on. An unevolved view is consistent with both a correct server and one that would widen.
- suite source: `src/tests/views.ts` (1)
- rules: 5.10-9

### 88. not-run `control:controls.declareFieldsOnlySelection`  (1)
- text: Source declaration control for a stream whose selection supports only fields
- suite source: 
- rules: 5.3-7

### 89. not-run `control:controls.declareNullableConsentTime`  (1)
- text: An eligible nullable date or date-time field from the target's retained source declaration
- suite source: 
- rules: 5.6-13

### 90. not-run `input:capability:views`  (1)
- text: The owner stream metadata publishes no view to test against.
- suite source: `src/tests/authorization-family-admission.ts` (1)
- rules: 5.8-2

### 91. not-run `control:selectionFixture.choose`  (1)
- text: The fixture's consent surface did not open the staged review.
- suite source: `src/tests/views.ts` (1)
- rules: 5.8-4

### 92. not-run `fixture:trusted-https-client-document`  (1)
- text: A valid client identity document fetched over HTTPS from its client_id URL.
- suite source: `src/tests/client-identity.ts` (1)
- rules: 6.1-4

### 93. not-run `control:selectionFixture.declarationActivity`  (1)
- text: Requires the disposable OAuth/RAR selectionFixture with this observation hook.
- suite source: `src/tests/consent-identity-evidence.ts` (1)
- rules: 6.12-11

### 94. absent `(none)`  (1)
- text: record not selected in any thin shard
- suite source: 
- rules: 6.12-24

### 95. not-run `control:selectionFixture.redirectValidation`  (1)
- text: Requires the disposable OAuth/RAR selectionFixture with this observation hook.
- suite source: `src/tests/consent-identity-evidence.ts` (1)
- rules: 6.12-4

### 96. not-run `fixture:authenticated-owner-review-terms`  (1)
- text: The expanded streams and fields shown in authenticated owner review.
- suite source: `src/tests/case-judgements.ts` (1)
- rules: 6.13-1

### 97. not-run `input:owner-narrowing-is-the-subject`  (1)
- text: The owner's narrowing is the subject of this case, and Core 1250 only lets the AS offer it (MAY); the owner page did not carry the edit through to a decision.
- suite source: `src/tests/selection-resolution.ts` (1)
- rules: 6.14-9

### 98. not-run `control:authorization.minimumCollectionEvidence`  (1)
- text: Independent complete owner reads of an empty stream and declarations of both collection states, paired with two approvals of the same exact request and minimum.
- suite source: `src/tests/collection-removal-evidence.ts` (1)
- rules: 6.15-18

### 99. not-run `control:clients`  (1)
- text: Requires independently read versioned recipient terms.
- suite source: `src/tests/selection-resolution.ts` (1)
- rules: 6.16-3

### 100. not-run `fixture:reviewed-and-retained-terms`  (1)
- text: The terms the final owner review shows for the current request
- suite source: `src/tests/case-judgements.ts` (1)
- rules: 6.16-9

### 101. error `suite-error` suite-error-other (1)
- text: Decoded authorization exchange bound to this record
- suite source: 
- rules: 6.5-1

### 102. not-run `fixture:issuer-metadata-binding`  (1)
- text: RFC 8414 metadata that decodes to a JSON object whose issuer derives the assessed metadata URL
- suite source: 
- rules: 6.8-3

### 103. not-run `fixture:semantic-access-mode-capture`  (1)
- text: Semantic captures of AS-authored access-mode prose from independently configured continuous and single-use ordinary reviews, each with its rendered capture.
- suite source: 
- rules: 6.R1057-1

### 104. not-run `fixture:same-review-and-issued-commitments`  (1)
- text: A captured final owner review with the shown terms and the exact issued grant.
- suite source: `src/tests/notest-vac-04-1211.ts` (1)
- rules: 6.R1254-1

### 105. not-run `fixture:approved-issued-purpose-evidence`  (1)
- text: The same ordinary approved exchange with a retained review artifact and issued grant.
- suite source: `src/tests/notest-n2-01-1211.ts` (1)
- rules: 7-1382-4

### 106. not-run `fixture:preset-change-in-effect`  (1)
- text: A source preset change shown in effect by a declaration or metadata read before the client read
- suite source: `src/tests/resource-family-separated.ts` (1)
- rules: 7-1387-5

### 107. not-run `fixture:independent-multiple-instance-handles`  (1)
- text: A reviewed grant with at least two independently verified eligible instances of one stream.
- suite source: 
- rules: 7-1398-4

### 108. not-run `control:families.tokens`  (1)
- text: The target supplies no tokens family adapter.
- suite source: `src/tests/owner-lifecycle-authority.ts` (1)
- rules: 7-1739-2

### 109. not-run `control:lifecycleDeployment.open.read`  (1)
- text: No ordinary read of the grant's token that reports whether its reply was a decision, which shows that the owner's ending ends reads (Core 2785, 2789).
- suite source: `src/tests/lifecycle-election.ts` (1)
- rules: 7.15-13

### 110. not-run `control:lifecycleDeployment.open.failNextTerminalEvidenceWrite`  (1)
- text: No bounded fault at the actual persistence point for terminal-event currency evidence.
- suite source: `src/tests/lifecycle-ordering.ts` (1)
- rules: 7.18-1

### 111. not-run `control:lifecycleDeployment.open.erasureEvidence`  (1)
- text: No independent instruction record, owner view and current recovery authentication.
- suite source: `src/tests/lifecycle-erasure-evidence.ts` (1)
- rules: 7.18-23

### 112. not-run `control:tokens.observeOwnerErasureConfirmation`  (1)
- text: Owner-facing erasure confirmation capture
- suite source: `src/tests/token-family.ts` (1)
- rules: 7.18-29

### 113. not-run `control:renderLocalizedConsent`  (1)
- text: Requires the renderLocalizedConsent hook to read the review and its approval bindings.
- suite source: `src/tests/consent-artifact.ts` (1)
- rules: 7.2-11

### 114. not-run `control:lifecycleDeployment.open.readAsRecipient`  (1)
- text: No enforced grant and client identity observation on normal reads.
- suite source: `src/tests/case-judgements.ts` (1)
- rules: 7.20-7

### 115. not-run `control:tokens.openOwnerLifecycleMovableClock`  (1)
- text: The target offers no throwaway server whose clock is moved inside its own process.
- suite source: `src/tests/owner-quota-movable-clock.ts` (1)
- rules: 7.21-21b

### 116. not-run `control:selectionFixture.resultDelivery`  (1)
- text: Requires the disposable OAuth/RAR selectionFixture with this observation hook.
- suite source: `src/tests/consent-identity-evidence.ts` (1)
- rules: 7.3-13

### 117. not-run `fixture:reviewed-declaration-revision`  (1)
- text: The final owner review did not independently report one source declaration revision.
- suite source: 
- rules: 7.3-4

### 118. not-run `fixture:read-introspection-controls`  (1)
- text: No decoded normal-read observation and introspection control.
- suite source: `src/tests/token-lifecycle.ts` (1)
- rules: 7.8-3

### 119. not-run `fixture:openseparatedresources`  (1)
- text: Target exposes no separated resource fixture, which the suite's peer authorization server needs to point the resource server at it
- suite source: `src/tests/case-judgements.ts` (1)
- rules: 8.1-4

### 120. not-run `input:capability:multi-instance`  (1)
- text: Requires an owner token whose scope is not narrowed to one instance and a disposable stream holding records in at least two instances.
- suite source: `src/tests/multi-instance.ts` (1)
- rules: 8.13-2

### 121. not-run `control:reviewReceipts.contractInventory.routing`  (1)
- text: One independently attributable, same-release complete attempt sequence for the exact observed request and approved original contract.
- suite source: `src/tests/case-judgements.ts` (1)
- rules: 8.17-9

### 122. not-run `control:resources.ownerGrantList`  (1)
- text: The owner's own list of the client grants held for this store
- suite source: `src/tests/resource-family-authenticated-scope.ts` (1)
- rules: 8.L1960b

### 123. not-run `control:openProtectedSources`  (1)
- text: An operator inventory of multiple independently reachable protected sources in one deployment
- suite source: `src/tests/resource-protected-sources.ts` (1)
- rules: 8.L2038b

### 124. not-run `fixture:owner-credential-independently-arranged-stream`  (1)
- text: An owner credential and independently arranged stream inventory for its store
- suite source: `src/tests/resource-family-access.ts` (1)
- rules: 8.L2071a

### 125. not-run `fixture:owner-credentials-varying-just-subject`  (1)
- text: The target supplies no owner credentials varying just subject or effective scope, and no equivalent view.
- suite source: `src/tests/resource-family-page-context.ts` (1)
- rules: 8.L2247a

### 126. not-run `fixture:seed-not-present`  (1)
- text: The product does not hold the suite's seeded shared record, so a case that needs it cannot be judged
- suite source: `src/tests/resource-family-owner-query.ts` (1)
- rules: 8.L2259c

### 127. not-run `fixture:same-grant-blob-size`  (1)
- text: The resource server published no unambiguous, exactly known size for this blob in the sampled same-grant record.
- suite source: `src/tests/resource-family-change-tracking.ts` (1)
- rules: 8.L2368a

### 128. not-run `control:resources.introspection.localEquivalent`  (1)
- text: A co-located server whose operator control stores a grant in the pre-lock shape
- suite source: `src/tests/resource-family-introspection.ts` (1), `src/tests/resource-family-storage-decisions.ts` (1)
- rules: 8.L2419a

### 129. not-run `control:capability:rate-limit`  (1)
- text: 150 identical reads were all admitted, which does not rule out a limit above 150; a declaration that the target offers no read rate limit decides this record
- suite source: `src/tests/resource-family-failure-probes.ts` (1)
- rules: 8.L2431a

### 130. not-run `control:reviewReceipts.contractInventory.approved`  (1)
- text: A separately attributed, complete owner-approved two-contract mapping for the exact release.
- suite source: `src/tests/case-judgements.ts` (1)
- rules: 8.L2498c

### 131. not-run `control:openClientView`  (1)
- text: A companion Resource Server that trusts the assessed issuer and serves a published current view
- suite source: `src/tests/authorization-family-client-view.ts` (1)
- rules: AS-13c

### 132. not-run `control:owner-review` pushed-request-session-lost (1)
- text: The product's own pages did not open the owner's review: The page offers nothing matching [data-testid="pdpp-consent-review"], [data-testid="pdpp-consent-fatal"]. The page said: "Try again We couldn’t open this request on your Personal Server."
- suite source: `src/tests/case-judgements.ts` (1)
- rules: AS-4

### 133. not-run `control:tokens.controls.endGrants`  (1)
- text: Owner action that ends several grants of one client
- suite source: `src/tests/token-family.ts` (1)
- rules: AS-44h

### 134. not-run `control:lifecycleDeployment.open.securityRevoke`  (1)
- text: No security revocation and owner display probes.
- suite source: `src/tests/case-judgements.ts` (1)
- rules: AS-46a

### 135. not-run `fixture:subject-id-not-observable`  (1)
- text: The internal subject id the product bound to this grant, read from its own introspection, owner grant listing or a read-only store query. No such answer named this grant, so the id's absence from client responses would show nothing
- suite source: `src/tests/resource-family-blobs.ts` (1)
- rules: RS-12b

### 136. not-run `control:resources.reviewReceipts.ownerRemoval`  (1)
- text: Matched owner query, live-store and tombstone readbacks of both removal reasons on one exact fixture binding, with independent observations for each reason.
- suite source: `src/tests/collection-removal-evidence.ts` (1), `src/tests/resource-family-sync.ts` (1)
- rules: RS-20d

### 137. not-run `fixture:owner-query-page-cursor-narrower-scope-token`  (1)
- text: The target supplies no restricted owner scope for the outside-instance comparison.
- suite source: `src/tests/resource-family-cursor-privacy.ts` (1)
- rules: RS-21c

### 138. not-run `fixture:write-not-applied`  (1)
- text: The product does not hold the test record as it was written
- suite source: `src/tests/resource-family-references.ts` (1)
- rules: RS-23b

### 139. not-run `fixture:independently-granted-read-decoded-action-refusal`  (1)
- text: An independently granted read and a decided refusal of an action-class request from the same caller
- suite source: `src/tests/resource-provider-actions.ts` (1)
- rules: RS-27a

### 140. not-run `fixture:independently-granted-read-decided-action-refusals`  (1)
- text: An independently granted read and a decided answer to each action-class request from the same caller
- suite source: `src/tests/resource-provider-actions.ts` (1)
- rules: RS-27b

### 141. not-run `fixture:ordinary-decoded-record-read-observe`  (1)
- text: An ordinary decoded record read to observe delivery without an evidence profile
- suite source: `src/tests/resource-family-evidence-profile.ts` (1)
- rules: RS-28d

### 142. not-run `fixture:starting-sparse-row-including-required`  (1)
- text: A starting sparse row including the required id alongside the explicitly requested creation time.
- suite source: `src/tests/resource-family-read-gaps.ts` (1)
- rules: RS-30d

### 143. not-run `fixture:missinginput`  (1)
- text: Target exposes no correlated local-equivalent lookup and resource reply.
- suite source: `src/tests/resource-family-separated.ts` (1)
- rules: RS-3b

### 144. not-run `fixture:complete-opening-sync-two-seeded`  (1)
- text: A complete opening sync with the two seeded witnesses under frozen client grant.
- suite source: `src/tests/resource-family-read-gaps.ts` (1)
- rules: RS-7c

### 145. not-run `control:lifecycleDeployment.open.crashDuringRevocation`  (1)
- text: The lifecycle deployment adapter's crashDuringRevocation member: a kill of the server from outside a chosen time after a revocation request reached it, answered or not, with restartAfterRevocationCrash
- suite source: `src/tests/case-judgements.ts` (1)
- rules: S10-revocation-16

### 146. not-run `fixture:rendered-requested-streams`  (1)
- text: An independently captured list of requested streams and fields on the final owner review
- suite source: 
- rules: S11-data-minimization-2

## Caveats
- "unsure" and "default rule" entries in the item column were not individually read. The kind is by rule: a flip-needs item or kit route exists = wiring; in a "Not built" section, decided-not-built, or no named place in the contract = design; Vana's own wrong answer (fail verdict) = product; Chromium missing, unprovisioned clients or sources, kit inputs = infra.
- Old-adapter files are the top three files by `git grep -c -i -E <terms>` hits; generic terms give noisy files. The terms used are in map.tsv column `old_grep_terms`.
- Per-case source file is the first `src/tests/*.ts` (else `src/harness/families/*.ts`) containing the case slug.
- The wallet-signature group (the biggest single cause) is shown as wiring: the thin run's owner signer or page session is not accepted by Vana's Account page. Whether the cause is the kit's owner key or the unwired signer is not settled here.
