# Vana worklist: what the Personal Server, Vana Account and this adapter must do

Run 3 of `conformance/run.sh` on 2026-12-09, suite `d8681679ed` (PDP-Connect/pdpp, `lane/int-b2-worklist-1209` result model, report v3), Personal Server `fe4271e1a44edadb50b884a32acab82abb21f056` (v1.53.1), Vana Account at unity-surfaces `main` `0e717e04650de3145dec6694ed6e5c7735e40773`, adapter at the commit that carries this file. Evidence: `reports/assessment.json` (public pack). The private exchanges stay with the operator.

PDPP has no reference implementation. A Fail is a result about this product at these commits, not about PDPP.

## Counts

| Verdict | This run (v3, suite d868) | v2 run 12-08/09 (suite 371899ba) | Last published (suite 3fe23437) |
| --- | ---: | ---: | ---: |
| Pass | 223 | 254 | 238 |
| Warning (SHOULD departure) | 1 | n/a | counted in Fail (1 of 11) |
| Fail | 2 | 21 | 11 |
| Inconclusive | 48 | n/a | n/a |
| Not run | 835 | n/a | n/a |
| Error (suite cannot judge) | 66 | n/a | n/a |
| Not verified (old model = Inconclusive + Not run + Error) | 949 | 903 | 929 |
| Not applicable (capability 32, role 351) | 383 | n/a | 28 |
| Uncovered (permission 69, no duty 2) | 71 | n/a | counted in Not verified |

Selected records: 1175 (223 + 1 + 2 + 48 + 835 + 66). The old report's 1278 in-scope included the optional and not-tested records that v3 counts as Uncovered or Not applicable, so compare Pass, Fail and Not verified, not the totals. Exit code 1.

What moved against the 12-08/09 v2 run (254 Pass, 21 Fail):

- 21 Fail → 2 Fail + 1 Warning. Of the 21, 6 were suite-reader wording false Fails (AS-45, 6.R1290-1, 6.R1298-1, AS-56b, AS-31c, S11-data-minimization-2): under v3 they are Not run `input:review:owner-review-wording`, waiting for a judgement of the captured page. The 4 suspected Account gaps (AS-28a/c/d, 5.R879-1) are confirmed as product behavior: 5.R879-1 is a Fail; AS-28a/c/d are Error rows because the suite observed the violation but names no record to carry it (AS-28a: the time explanation omits the declared meaning; AS-28c: the review does not disclose that matched records can hold content from outside the window; AS-28d: it does not disclose that the client can see records leave the window).
- Pass 254 → 223 (−31). I did not decompose the loss record by record: the two reports use different record sets (v2 1278 in scope, v3 1175 selected), so a per-record diff needs the v2 ledger mapped onto v3 ids. Not claimed as a regression.
- The Account page change (the "Purpose ID:" label added after the 12-08 run) made 4 records Fail in the first v3 run (6.R1090-5a, 6.R1090-5b, 6.R1091-2, 6.16-9). That was a fault in this adapter's page reader, fixed here; they pass in run 3.

## The two Fails and the Warning (genuine, each with evidence)

- **5.R879-1** (Core 879): Account's consent page renders the time field as "(the date the source records)", not the meaning the source declares ("The statement's posted day."). Genuine Vana Account gap. AS-28a is the same defect seen from the review; AS-28c and AS-28d are two further missing disclosures on the same screen (see above).
- **8.0-1** (Core 1951) is the aggregate of two genuine Personal Server gaps: **8.L2223e** (Core 2223) an owner read with `fields=name` drops the schema-required `id` (exchange: GET records, then `fields=name` answered 200 without `id` for record `art_5`); **8.L2416a** (Core 2416) an unknown field on an owner-current read answers 200 where Core requires 400 `unknown_field`.
- **8.L2052a** (Core 2052, Warning, SHOULD): resource metadata has no `resource_name`. One line in the metadata document.

No false Fail remains in run 3. The false Fails found on the way (purpose text reader, owner-token scoping of a lifecycle recovery request, nested `summary` selector) were adapter defects, fixed in this lane and covered by tests.

## Top 10 items by records cleared

1. **adapter** · 107 records · `control:lifecycleDeployment` (not-run). Declare an isolated lifecycle deployment (failure domains, restore path) for the run; the target launcher starts one Personal Server and declares none. Needs Vana to say what its deployment isolates (product answer) before the adapter can state it. Core 1154–2672.
2. **suite** · 66 records · `suite-error` (error). Suite cannot judge: no adapter member exists yet for these observations (restore fixtures, durability statement, lookup traces, receipt view), or the suite names no governing record for an observed violation (AS-11a/c, AS-27a, AS-28a/c/d, AS-51a/b, 8.L2223e, 8.L2416a). Suite work; list in "Suite defects" below. Core 455–2783.
3. **adapter** · 48 records · `rerun` (inconclusive). Rerun after the review step stops answering 400/201 (see the `authorization.review` item) and after cursor handling: 8 are `cursor_expired` 410s on continuation pages, which Core allows; adapter must page within the session window. Core 956–2600.
4. **adapter** · 47 records · `control:tokens.openOwnerLifecycle` (not-run). Add `tokens.openOwnerLifecycle` over the Personal Server owner revoke / erase routes. If the server has no owner erasure-history read, that part is a product gap. Core 1572–2690.
5. **product** · 46 records · `input:statement-list` (not-run). Supply signed statements (`statements` list) for the attested duties: a registered, signed statement per record. Product or programme decision. Core 779–2890.
6. **adapter/product** · 43 historical records · `control:owner-page.control`. The Account adapter can drive v0.2 stream, field, and time narrowing. Owner language and expiry selection are still distinct gaps. Client `ui_locales` and declaration text lookup should be observed without requiring an owner language picker. Core 1057–2550.
7. **adapter** · 31 records · `fixture:completed-observation` (not-run). Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Core 274–2783.
8. **adapter** · 27 records · `control:seed` (not-run). Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Core 278–2494.
9. **adapter** · 24 records · `control:controls.setClientIdentityNames` (not-run). Add `controls.setClientIdentityNames` (isolated requester metadata and trust control) through the Personal Server's client registry. Core 1029–2520.
10. **adapter** · 24 historical records · `control:resources.second-instance`. The bootstrap supplies one initial connection; the fixture now registers a second. Re-run to establish which two-instance paths are captured. Core 1398–2612.

## Product (Vana Personal Server and Account) must do

- **Fix the three genuine failures above** (5.R879-1; 8.L2223e and 8.L2416a under 8.0-1). Clears 2 Fail and the Error rows AS-28a, 8.L2223e, 8.L2416a; AS-28c/d need the two extra disclosures on the review; AS-51a/b (frozen required-field floor in the issued grant) are probably the same family as 8.L2223e but unconfirmed. Core 879, 2223, 2416.
- **Add `resource_name` to resource metadata.** Clears the Warning 8.L2052a. Core 2052.
- **Decide what the Personal Server does for AS-11a / AS-11c** (Core 1222): it answers a client-visible `invalid_authorization_details` before review for a resource key whose validity depends on the owner's accepted source declaration; Core forbids a client-visible declaration-dependent error. Observed in run 3, filed by the suite as Error with no governing record.
- **AS-27a** (Core 2543): a declaration whose `consent_time_field` is an integer carrying a date annotation was accepted; Core requires refusal.
- **Legacy ledger disagrees with the v3 assessment** (see suite defects): the old per-case report in `suite.stdout` lists failed MUSTs 6.8-1, 6.8-2, 6.9-7, 7.2-1, 8.12-16, 8.12-21 from cases AS-14 (reserved AI training permission accepted with 201 at the pushed request), AS-2 (dotted nested-field selector accepted with 201) and RS-7 (following `next_cursor` inside a `changes_since` session answered 400). v3 records 6.8-1 and 6.8-2 pass because the refusal comes at owner review. Treat AS-14, AS-2 and RS-7 as unconfirmed Personal Server gaps until the suite says which view is authoritative.
- Supply signed statements (`statements` list) for the attested duties: a registered, signed statement per record. Product or programme decision. Clears 46 not-run records (`input:statement-list`): 5.3-1, 5.3-1-mn, 5.3-10, 5.4-2, 5.4-3, 5.R868-1, … (+40). Core 779–2890.
- For the historical `control:owner-page.control` rows, separate v0.2 narrowing, owner expiry choices, and approval-page language. The adapter can drive v0.2 narrowing; a missing owner preference picker does not make client `ui_locales` lookup inapplicable. Capture the precise page/protocol observation the case needs. Core 1057–2550.
- The resources fixture registers a second connection (`vana-ps-resources.ts:347–359`). Verify the historical `control:resources.second-instance` and multi-instance inputs against a new run; do not mark the capability unsupported to dismiss those rows. Core 1398–2612.
- Ship the deployment's real source declarations (the run only has launcher-written fixtures). Point `sourceDeclaration` at the production document. Clears 22 not-run records (`input:source-declaration`): 4.6-3, 4.6-4, 5.3-2, 5.3-3, 5.3-5, 5.R798-1, … (+16). Core 402–2890.
- PICS records `owner-narrowing` as supported for v0.2, not v0.1. The 22 historical rows naming that input still need new run evidence where applicable. Core 1031–1411.
- Final approval on the page with an owner choice below the request's minimum ends on Account's "Request could not be completed — Start the request again from the app" page; the app is not sent back with an OAuth error. Core 2546 expects a refusal the client can read. Account/PS gap, probable; adapter cannot tell because the decision call is server-side. Clears 15 not-run records (`control:owner-decision.page`): 4.3-6a, 4.3-6b, 6.11-1a, 6.11-1b, 6.11-2, 6.11-9, … (+9). Core 286–2546.
- Evidence profiles now has a scoped worksheet answer. The 3 historical `input:capability:evidence-profiles` rows need a new assessment before claiming a different outcome.
- Signed blob redirects now has a scoped worksheet answer. The 3 historical `input:capability:signed-blob-redirect` rows need a new assessment before claiming a different outcome.
- Live upstream passthrough now has a scoped worksheet answer. The 2 historical `input:capability:live-passthrough` rows need a new assessment before claiming a different outcome.
- The pushed-request path now has a scoped worksheet answer. The 2 historical `input:capability:par` rows need a new assessment before claiming a different outcome.
- Multi-instance now has a scoped worksheet answer. The 2 historical `input:capability:multi-instance` rows need a new assessment before claiming a different outcome.
- Supply the input named in the reason (capability answer, role manifest or source document). Clears 1 not-run record (`input:platformFieldNames`): 4.8-1. Core 513.
- Supply the input named in the reason (capability answer, role manifest or source document). Clears 1 not-run record (`input:capability:AS-12/view-within-declared-schema`): 5.8-2. Core 916.
- Supply the input named in the reason (capability answer, role manifest or source document). Clears 1 not-run record (`input:capability:AS-13/unrecognized-view-uri-treated-as-opaque`): 5.8-4. Core 920.
- Supply the input named in the reason (capability answer, role manifest or source document). Clears 1 not-run record (`input:capability:AS-13/view-evolution-does-not-widen-an-issued-grant`): 5.10-9. Core 946.
- Declaration labels use `ui_locales` Lookup. The worksheet's `localized-review` question is about approval-page languages, and stays unanswered until the rendered UI is verified. This is not a No to `ui_locales` (6.5-2).
- Supply the input named in the reason (capability answer, role manifest or source document). Clears 1 not-run record (`input:capability:provenance-policy`): 6.7-3. Core 1112.
- Representative approval now has a scoped worksheet answer. The 1 historical `input:capability:representative-approval` row needs a new assessment before claiming a different outcome.
- Separated topology now has a scoped worksheet answer. The 1 historical `input:capability:separated-topology` row needs a new assessment before claiming a different outcome.
- Supply the input named in the reason (capability answer, role manifest or source document). Clears 1 not-run record (`input:http-target`): AS-1. Core 2514.
- Supply the input named in the reason (capability answer, role manifest or source document). Clears 1 not-run record (`input:role-manifest`): S10-grant-integrity-2. Core 2751.

## Adapter (this repo, `conformance/`) must do

Each line names a control or fixture the adapter does not supply yet. Where the Personal Server or Account has no surface for it, the item turns into a product item; say so when you take it.

- Declare an isolated lifecycle deployment (failure domains, restore path) for the run; the target launcher starts one Personal Server and declares none. Needs Vana to say what its deployment isolates (product answer) before the adapter can state it. Clears 107 not-run records (`control:lifecycleDeployment`): 6.8-20, 6.8-21, 6.8-22, 6.8-23, 6.8-25, 6.L1156-1, … (+101). Core 1154–2672.
- Rerun after the review step stops answering 400/201 (see the `authorization.review` item) and after cursor handling: 8 are `cursor_expired` 410s on continuation pages, which Core allows; adapter must page within the session window. Clears 48 inconclusive records (`rerun`): 6.0-1, 6.R1187-1, 6.R1206-1, 6.R1206-2, 6.R1210-1, 6.15-1, … (+42). Core 956–2600.
- Add `tokens.openOwnerLifecycle` over the Personal Server owner revoke / erase routes. If the server has no owner erasure-history read, that part is a product gap. Clears 47 not-run records (`control:tokens.openOwnerLifecycle`): 7.15-4b, 7.15-9b, 7.15-11, 7.15-12, 7-1652-0, 7.21-21b, … (+41). Core 1572–2690.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 31 not-run records (`fixture:completed-observation`): 4.2-1a, 4.2-1b, 4.4-5, 4.4-6, 4.7-23, 5.8-4-rs, … (+25). Core 274–2783.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 27 not-run records (`control:seed`): 4.2-4, 4.3-2, 4.6-6, 4.6-12, 4.7-13, 4.7-15, … (+21). Core 278–2494.
- Add `controls.setClientIdentityNames` (isolated requester metadata and trust control) through the Personal Server's client registry. Clears 24 not-run records (`control:controls.setClientIdentityNames`): 6.R1029-1, 6.R1030-1, 6.R1030-2, 6.R1032-1, 6.R1033-1-m, 6.R1033-2, … (+18). Core 1029–2520.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 20 not-run records (`fixture:client-response-carries-freshness`): 8.L2048a, 8.10-1, 8.L2179a, 8.L2179b, 8.L2179c, 8.L2179d, … (+14). Core 2048–2595.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 19 not-run records (`control:declare`): 4.3-7, 4.3-8, 4.6-8, 5.5-5, 5.6-5, 5.6-6, … (+13). Core 288–2228.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 17 not-run records (`control:owner-review`): 4.3-5, 6.12-1, 6.12-5, 6.12-6, 6.12-15, 6.12-16, … (+11). Core 286–1425.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 14 not-run records (`fixture:family-resourcetopology-co-located-local`): 7-1469-1, 7-1387-5, 7-1391-5, 8.L1958a, 8.L1959c, 8.L1960a, … (+8). Core 1387–2732.
- The Personal Server answers HTTP 400 at owner review for the control selection (messages such as "view 'chronological' is not defined for this source", "selection preset 'basic' is not defined by the retained snapshot"). Make the adapter's controls name views and presets the Vana declarations define, or confirm a product gap (the retained snapshot may key them by `name`, Core by `id`). Clears 13 not-run records (`product-answered:authorization.review`): 5.3-4, 7-1399-5, 7-1400-4, 7-1400-5, 7-1401-4, 7-1808-0, … (+7). Core 789–2688.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 13 not-run records (`control:controls.setEligibility`): 6.12-29, 6.12-31, AS-27c, AS-27d, AS-30e, AS-52a, … (+7). Core 1236–2573.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 13 not-run records (`fixture:capture`): 8.L1957a, 8.3-1, 8.L2002d, 8.3-7, 8.3-12, 8.3-13, … (+7). Core 1957–2609.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 12 not-run records (`control:resources.introspection`): 4.7-14b, 8.L1957b, 8.L1959a, 8.L1961a, 8.1-4, 8.3-17a, … (+6). Core 449–2732.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 12 not-run records (`control:representativeSessions`): 7.5-1a, 7.5-1b, 7.5-1c, 7.5-1d, 7.5-1e, 7.5-1f, … (+6). Core 1390–2539.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 11 not-run records (`control:declarations.read`): 5.R942-1, 5.R942-2, 5.R942-3a, 5.R942-3b, 5.R944-1, 5.R944-2, … (+5). Core 942–2564.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 11 not-run records (`fixture:disposable-record-read-fixture`): 8.L2247a, 8.L2362a, 8.L2373a, RS-7a, RS-7c, RS-18e, … (+5). Core 2247–2609.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 10 not-run records (`control:openProviderAction`): 8.2-2, 8.2-3, 8.2-4, 8.2-5, 8.2-6, 8.2-7, … (+4). Core 1977–1985.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 9 not-run records (`control:resources.openFailureProbe`): 7.10-3, 8.L2419a, 8.L2420b, 8.L2427a, 8.L2430a, 8.L2431a, … (+3). Core 1512–2611.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 9 not-run records (`control:narrowing`): 7.12-1, 7.12-2, 7.12-3, 7.15-10, AS-46a, AS-46b, … (+3). Core 1528–2669.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 8 not-run records (`control:resources.submitRecord`): 4.6-7b, 4.6-9b, 8.L1965a, 8.L1965b, 8.L2245f, 8.L2245g, … (+2). Core 402–2583.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 8 not-run records (`fixture:independently-prepared-evidence-item-positive`): 4.7-28.1, 4.7-28.2a, 4.7-28.2b, 4.7-28.3, 4.7-28.4, RS-28a, … (+2). Core 461–2607.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 8 not-run records (`fixture:ordinary-purpose-grant`): 6.8-24a, 6.8-24b, AS-36d, AS-37c, AS-37d, C7-3, … (+2). Core 1156–2682.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 8 not-run records (`fixture:disposable-fixture-independently-arranged-owner`): 8.L2236a, 8.L2243a, 8.L2243b, 8.L2243c, 8.L2245a, 8.L2253b, … (+2). Core 2236–2259.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 7 not-run records (`control:submitDeclarationDocument`): 4.2-3, 5.3-6, 5.3-9, 5.4-4, 5.5-7, 5.6-3, … (+1). Core 278–1112.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 7 not-run records (`fixture:local-equivalent-capture`): 7.4-6, 7.2-5, 8.3-3, 8.3-4, 8.3-5, 8.3-6, … (+1). Core 1407–2376.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 7 not-run records (`fixture:confidential-client`): AS-25, P4-2, P4-6, P4-8, P4-9, S10-revocation-12a, … (+1). Core 2541–2781.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 6 not-run records (`fixture:positive-control`): 8.L2235a, 8.L2241a, 8.L2241b, 8.L2251c, 8.L2257a, RS-22d. Core 2235–2601.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 5 not-run records (`control:resourceReferenceFixture`): 4.11-4, 4.11-5, 4.11-6, 4.11-7, 4.11-8. Core 601.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 5 not-run records (`control:declarations.ack`): 5.R798-2, 5.10-4, 5.10-4-mn, AS-22a, AS-22b. Core 798–2538.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 5 not-run records (`control:resources.publishTimeRevision`): 5.10-9-rs, 7-1381-5, 8.L1969a, 8.L1969c, 8.L2110g. Core 946–2110.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 5 not-run records (`control:controls.loadAuthorizationState`): 7-1477-0, 7-1477-1, 7-1477-2, AS-21a, AS-21b. Core 1477–2537.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 5 not-run records (`control:openExtensionDeployment`): 8.L2056a, 8.L2060c, 8.L2060d, S12-extensions-1, S12-extensions-2. Core 2056–2896.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 4 not-run records (`control:sparseProjectionFixture`): 4.4-2, 4.7-22, 8.3-11, 8.12-14. Core 294–2251.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 4 not-run records (`fixture:seeded-streams`): 4.4-4, 7.2-7, 8.14-3, 8.14-1. Core 313–2345.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 4 not-run records (`fixture:independently-observed-evidence-type-inventory`): 4.7-8a, 4.7-8b, 4.7-29a, RS-28b. Core 443–2607.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 4 not-run records (`control:identities`): 4.11-2, 6.12-26, 6.12-27, 6.12-28. Core 589–1234.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 4 not-run records (`fixture:owner-eligibility-states`): 6.11-14, 6.R1202-1, 6.11-17, AS-27b. Core 1200–2543.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 4 not-run records (`control:tokens.controls.advanceTo`): 7.L1483-1, 8.L2000a, AS-10, AS-44c. Core 1483–2560.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 4 not-run records (`control:controls.publishNextDeclaration`): 7-1381-4, AS-16a, AS-16b, AS-51d. Core 1381–2567.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 4 not-run records (`control:resources.separatedIntrospectionFixture`): 8.L2002a, 8.L2002b, 8.L2006a, AS-18a. Core 2002–2534.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 3 not-run records (`fixture:evidence-record`): 4.7-2, 4.7-4, 4.7-11. Core 423–447.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 3 not-run records (`control:hostedClients`): 6.R1023-1, AS-50a, AS-50b. Core 1023–2566.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 3 not-run records (`control:selectionFixture.disclosureTemplate`): 6.16-15, 6.16-16, 6.16-17. Core 1284.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 3 not-run records (`fixture:registered-confidential-client-wrong-secret`): 7-1739-0, 7-1739-1, D3-1. Core 1739–2688.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 3 not-run records (`fixture:registered-confidential-client-tokenless-query`): 7.23-34, 7.23-35, AS-44i. Core 1829–2560.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 3 not-run records (`control:resources.openProviderAction`): 8.2-1, RS-27a, RS-27b. Core 1975–2606.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 3 not-run records (`fixture:independently-configured-private-subject-identifier`): 8.3-2b, 8.L1997b, RS-12b. Core 1997–2591.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 3 not-run records (`fixture:missinginput`): RS-3b, RS-24b, RS-24c. Core 2581–2603.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 3 not-run records (`control:lifecycle.upgradeFamilies`): S10-token-security-20, S10-token-security-21a, S10-token-security-21b. Core 2743.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 2 not-run records (`control:clock`): 4.4-7, 6.16-13. Core 315–1282.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 2 not-run records (`control:renderLocalizedConsent`): 6.5-1, 7.2-11. Core 1073–1411.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 2 not-run records (`fixture:staged-wildcard-selection`): 6.13-1, 7.2-18. Core 1244–1397.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 2 not-run records (`control:controls.setIdentifierElection`): 7.4-4, 7.4-5. Core 1433.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 2 not-run records (`control:controls.declareEmptyRequiredFloor`): 7-1400-6, AS-51c. Core 1400–2567.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 2 not-run records (`fixture:two-eligible-instances`): 7-1403-5, AS-11b. Core 1403–2524.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 2 not-run records (`fixture:independently-arranged-records-authorized-tested`): 8.L2030b, RS-13. Core 2030–2592.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 2 not-run records (`fixture:published-view-distinct-plain-field`): 8.L2222b, 8.L2223d. Core 2222–2223.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 2 not-run records (`control:openContractChange`): 8.17-8, RS-11b. Core 2482–2590.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 2 not-run records (`fixture:private-capability`): AS-2c, AS-2d. Core 2515.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 2 not-run records (`control:companionAuthorization`): AS-24a, AS-24b. Core 2540.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 2 not-run records (`control:openCollectionTimeline`): RS-25b, RS-25c. Core 2604.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:expireSyncCursor`): 4.4-11. Core 321.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:evidenceBindingFixture`): 4.7-3. Core 424.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:evidence-profile`): 4.7-29b. Core 466.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:controls.declareFieldsOnlySelection`): 5.3-7. Core 792.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:controls.declareNullableConsentTime`): 5.6-13. Core 885.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:declarations.protected-resource`): 5.R936-2. Core 936.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:selectionFixture.renderInert`): 5.10-7. Core 946.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:offerUrlHostedClientIdentity`): 6.1-4. Core 1025.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:publicRegistrationInventory`): 6.R1041-1. Core 1041.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:selectionCapabilitiesArePublic`): 6.12-3. Core 1218.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:selectionFixture.redirectValidation`): 6.12-4. Core 1218.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:selectionFixture.declarationActivity`): 6.12-11. Core 1224.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:clients`): 6.16-3. Core 1274.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:earlier-review-and-retained-consent`): 7.2-13. Core 1411.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:bound-declaration-label`): 7.2-16. Core 1411.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:processingPermission`): 7.3-4. Core 1417.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:selectionFixture.resultDelivery`): 7.3-13. Core 1423.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:representative-grantors`): 7.4-1. Core 1429.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:repeat-representative-grants`): 7.4-2. Core 1429.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:second-subject`): 7.4-2b. Core 1429.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:reissueAgainstConsumedGrant`): 7.8-4. Core 1483.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:multi-source-subject`): 7-1398-5. Core 1398.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:tokens.observeOwnerErasureConfirmation`): 7.18-29. Core 1652.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:tokens.controls.disableLifecycleToken`): 7-1717-0. Core 1717.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:confidential-client-ended-grant-s`): 7-1746-3. Core 1746.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:openProtectedSources`): 8.L2038b. Core 2038.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:owner-credential-independently-arranged-stream`): 8.L2071a. Core 2071.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:successful-restart-changed`): 8.16-8. Core 2413.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:advertised-expansion-exercise-positive-control`): 8.L2415a. Core 2415.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:observation-8-17-18-second`): 8.17-18. Core 2492.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:openClientView`): AS-13c. Core 2526.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:relative-time-label-clock`): AS-28b. Core 2544.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:grant-and-id-token`): AS-29a. Core 2545.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:login-and-id-token`): AS-29c. Core 2545.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:subject-disclosure-choice`): AS-29d. Core 2545.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:authenticated-introspection-context`): AS-29e. Core 2545.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:reviewed-and-retained-terms`): AS-31a. Core 2547.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:controls.setDeclarationLabel`): AS-49. Core 2565.
- Add the adapter control named in the reason; if the Personal Server or Account has no surface for it, it is a product gap. Clears 1 not-run record (`control:openProvenanceProbe`): RS-17. Core 2596.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:current-owner-query-declaring-range`): RS-20d. Core 2599.
- Provide the fixture the reason names; if the product cannot make it (e.g. a disposable record), it is a product item. Clears 1 not-run record (`fixture:ordinary-client-listing-stream-metadata`): RS-25e. Core 2604.

## Suite (parent) must do

- Suite cannot judge: no adapter member exists yet for these observations (restore fixtures, durability statement, lookup traces, receipt view), or the suite names no governing record for an observed violation (AS-11a/c, AS-27a, AS-28a/c/d, AS-51a/b, 8.L2223e, 8.L2416a). Suite work; list in "Suite defects" below. Clears 66 error records (`suite-error`): 4.7-24, 4.7-28, 7-1390-4, 7-1390-10, 7.23-2, 7-1822-0, … (+60). Core 455–2783.
- Judgment of the captured page ("maker" evidence): the suite needs a reviewer to read the captured owner page for the held-data wording. Not a product gap until judged. Clears 14 not-run records (`input:review:owner-review-wording`): 6.R1286-1, 6.R1288-1, 6.R1290-1, 6.R1291-1, 6.R1292-1, 6.R1293-1, … (+8). Core 1286–2572.
- Suite or adapter to review. Clears 2 fail records (`violation`): 5.R879-1, 8.0-1. Core 879–1951.
- Suite or adapter to review. Clears 1 warning record (`should-departure`): 8.L2052a. Core 2052.

## Suite defects found (evidence for the parent; the suite package is not changed here)

1. **Observed violations end as Error with no record to carry them.** AS-11a, AS-11c, AS-27a, AS-28a, AS-28c, AS-28d, AS-51a, AS-51b, 8.L2223e, 8.L2416a read "Product behaviour was observed that this record cannot judge … File it under the governing MUST record" and, for AS-11a/c, AS-27a, AS-51a/b, name no record at all. 8.L2223e and 8.L2416a do roll up into the Fail 8.0-1, but the others stay Error, so a real violation never reaches the Fail count. Design §6.4/§8.3 says a stubbed 400 gives fail or error, never not-run; this is the same gap seen from the other side.
2. **A refused review is Not run, not attributed.** A `ProductAnswer` thrown for `authorization.review` (HTTP 400) becomes Not run `product-answered:authorization.review` (13 records) or Inconclusive `rerun` (6.R1187-1, 6.R1206-1, 6.R1206-2, 6.R1210-1, AS-5b, AS-5c). The adapter has no receipt to attribute it; only suite code that holds one (`reviewFrom`) can. §6.4 and §8.3 expect these to be attributed A2/A3/C1.
3. **Suite hard-codes names the target may not publish.** 8.L2222a: "the probe names the view 'basic', which the target may not publish". The Personal Server answers 400 at review for "view 'chronological' is not defined for this source" and "selection preset 'basic' is not defined by the retained snapshot". The suite should take view and preset names from the declaration the adapter supplies.
4. **Legacy per-case ledger and v3 assessment disagree.** `suite.stdout` lists Failed MUST clauses 6.8-1, 6.8-2, 6.9-7, 7.2-1, 8.12-16, 8.12-21 (cases AS-2, AS-14, AS-11, RS-1, RS-7, RS-8) while `assessment.json` records 6.8-1, 6.8-2 and 6.9-7 as Pass and has no records 7.2-1, 8.12-16, 8.12-21. Two authorities in one run; the page reads only the assessment.
5. **The public pack's redactor eats ordinary text.** `Bearer error="invalid_token"` became `Bearer [redacted]"invalid_token"`, and "The response is a closed projection" became `"[redacted]" response is a closed projection` in `evidence/public/assessment.json` and `report.json` (records 8.L2110a, 8.L2109a and the inactive-token statements).
6. **Cases that return no outcome.** 7-1390-4 and 7-1390-10 (AS-29a "returned no outcome for it"), 8.L2374a (RS-12 "decided its run but returned none for this record"), AS-26 / S10-revocation-7 (the token stand-in issues one grant per credential).
7. **`selectionFixture.submit` has no `sent` in its type** although the design doc says the product's sent parameters are recorded; the Vana adapter works around it with `playedEntry.sentParameters`.
8. **Not run reasons with a long inventory of adapter members** (about 110 distinct `control:` and `fixture:` names) are not grouped by who builds them: the report says "developer acts" for all, but a PICS/capability answer, an adapter hook and a product feature are three different jobs.

## Every group, by owner

The sections above list each group once with its action. Full record ids per group are in `reports/assessment.json`; the groups are one line each in the sections above.
