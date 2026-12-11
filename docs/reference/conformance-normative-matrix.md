# PDPP Core normative matrix (v0.1)

GENERATED FILE — do not edit by hand. Source:
`packages/conformance-suite/src/requirements/matrix.ts` and its evidence procedure inventory. Regenerate with
`pnpm --filter @pdpp/conformance-suite matrix:md`;
`test/matrix-markdown.test.ts` fails when this file and the data disagree.

This file is the **v0.1** inventory: the adopted normative draft at
`spec-core.md`.

Every normative clause in Core sections 2, 3, 4, 5, 6, 7, 8, 10 and 12 and
Appendix A, mapped to the
Section 9 conformance items that summarize it and to the suite cases that
exercise it. Section 9 is the index here, not the authority: its 123 numbered
items are one-line precis of the clauses below.

`Observable` identifies the evidence surface. `black-box-http` uses wire outcomes,
`client-capture` uses the fixture's record of actual client behavior, and
`adapter-observed` needs an independently captured deployment surface, such as a
rendered review, a storage readback or an event trace. `artifact-static` checks a
generated artifact, and `declaration-static` checks a source declaration.
`review-only` requires judgment on the clause as a whole. A mixed-evidence procedure
also names the runtime observations and the specific question the review must settle.

## Obligations from referenced standards

This matrix enumerates clauses of **spec-core.md only**. Every row carries a
`clauseId` of the form `<section>.<subsection>-<n>`, and a `specAnchor` that a self-test
verifies against the corresponding heading in `spec-core.md`. A row that is not in Core cannot be
added without inventing an identifier Core does not define — which would make
the matrix a worse record of what Core says, not a better one.

Core also incorporates external standards. A case that exercises a referenced
standard cites the source of its assertion. The Core inventory measures the
locked PDPP text. A separate profile or standard requires its own named plan.

## Totals

Clauses enumerated: **792**.

| MUST clauses | Count |
| --- | --- |
| Total | **722** |
| With an AS, RS or client case | **646** |
| With a separate Source declaration check | **11** |
| With a separate report publisher check | **2** |
| With a separate profile publisher check | **3** |
| Without a case · specification-review | **25** |
| Without a case · deployment-review | **30** |
| Without a case · executable-coverage | **4** |
| Without a case · mixed-evidence | **1** |

These counts partition the MUST inventory. Of the clauses with deployment cases, **483** have explicit limits on what those cases establish. Source and publisher checks produce separate receipts. Each implementation result also depends on its role, scope, observed behavior and applicable review.

### What each role can demonstrate

These are plan counts before a target runs. Each row includes conditional clauses. Sample scope can pass on the recorded examples. Distinct coverage and maker statements require further evidence. Each case supplies evidence for its own role.

| Core role | MUST clauses | Fully mapped to cases | Partly mapped to cases | No case for this role |
| --- | ---: | ---: | ---: | ---: |
| authorization-server | 374 | 97 | 252 | 25 |
| resource-server | 201 | 25 | 170 | 6 |
| client | 132 | 44 | 86 | 2 |

| Level | Clauses |
| --- | --- |
| MUST | 722 |
| MAY | 28 |
| SHOULD | 42 |

| Role | Clauses |
| --- | --- |
| resource-server | 223 |
| authorization-server | 398 |
| client | 153 |
| source-declaration | 25 |
| profile-publisher | 26 |
| registry-maintainer | 2 |
| conformance-report-publisher | 2 |
| specification-publisher | 1 |
| collection-runtime | 1 |

A clause binding two roles is counted under each, so the role column sums
above the clause total.

| Observable | Clauses |
| --- | --- |
| black-box-http | 389 |
| adapter-observed | 161 |
| review-only | 78 |
| client-capture | 139 |
| declaration-static | 23 |
| artifact-static | 2 |

## Clauses by Section 9 item

One table per numbered item, in catalogue order. An item's clauses are the
normative text it summarizes — read them, not the item's one-line statement,
to know what a result about that item does and does not establish.

### AS-1 (authorization-server, MUST)

Accepts selection requests using the RFC 9396 `authorization_details` envelope with `type: "https://pdpp.dev/data-access"`.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.0-1` | 956 | MUST | black-box-http | `AS-1/unsupported-detail-type`<br>`6.6-6/unknown-detail-member` | authorization-server · sample. Other supported detail types are other instances of the same invalid-detail rejection.<br>Covers an unsupported detail and an invalid Core detail. Use the defining profile's public validation vectors for each other supported detail type. | [rar-type-and-members](#rar-type-and-members) |
| `10.3-2` | 2751 | SHOULD | black-box-http | — | — | — |

### AS-2 (authorization-server, MUST)

Validates public request structure and owner-independent capabilities, rejecting public invalidity with `invalid_authorization_details`. Resolves selections against one retained SourceDeclaration snapshot. Treats an otherwise valid selection that is infeasible under privately accepted capabilities as owner-dependent eligibility, only within authenticated review. There, omits an optional unapproved stream or refuses under the required-stream/minimum rules with indistinguishable `access_denied`, without client-visible private diagnostics, as Authorization privacy boundary requires.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.3-7` | 792 | MUST | black-box-http | `AS-2/time-range-without-consent-time-field-refused`<br>`AS-2/time-range-refused-where-only-a-cursor-field-is-declared` | authorization-server · distinct. Refusing an unsupported selection parameter is a separate duty; a selection request naming an unknown parameter must be refused.<br>Checks public temporal capability, including a stream that declares only cursor_field. Other selection parameters and private declaration eligibility are unobserved here. | [source-selection-support](#source-selection-support) |
| `6.11-3` | 1187 | MUST | black-box-http | `AS-2/view-and-fields-mutually-exclusive` | authorization-server · sample. An AS with no views is another instance of the same mutual-exclusion rejection.<br>Confirms rejection and binding error with a declared view. The capture requires an independently available view fixture and does not exercise an AS that supports no views. | [selection-shape](#selection-shape) |
| `6.11-14` | 1200 | MUST | black-box-http | `AS-2/time-range-without-consent-time-field-refused`<br>`AS-2/time-range-refused-where-only-a-cursor-field-is-declared` | authorization-server · distinct. A time_range on a privately accepted stream without a time field must reach owner review, not public refusal; an exchange against an operator-supplied private declaration shows it.<br>Checks public temporal capability, including a stream that declares only cursor_field. An otherwise valid request against a privately accepted declaration must defer to owner review and may not be rejected publicly for this reason. | [source-selection-support](#source-selection-support) |
| `6.11-19` | 1206 | MUST | black-box-http | `AS-2/wildcard-beside-named-stream-refused`<br>`AS-2/duplicate-stream-name-refused` | — | — |
| `6.11-20` | 1210 | MUST | black-box-http | `AS-5/stream-field-selection-is-explicit-and-nonempty` | authorization-server · sample. A preset row omitting both fields and view is another instance of the same stream-selection rule, shown by declaration admission.<br>Covers an explicit stream request. Submit an independently accepted declaration with the preset row changed to omit both fields and view, then retain the declaration rejection. | [selection-shape](#selection-shape) |
| `6.12-1` | 1216 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. Observable response size and timing are other channels for protected owner state; the status, redirect, header and transaction-state channels are compared.<br>Compares matched interactive authorization transcripts across owner states before the owner authenticates. Other deployed entry points (PAR, prompt=none, where supported), raw wire size and systematic timing remain unverified. | [private-entry-validation](#private-entry-validation) |
| `6.12-2` | 1216 | MUST | adapter-observed | `AS-52/representative-authority-precedes-private-review` | authorization-server · sample. Other authority decisions and representative capacities are other instances of the same authority-first duty.<br>Checks authority-verification order in one ordinary completed approval. Other authority decisions and representative capacities need separate captures. | [representative-approval](#representative-approval) |
| `6.12-3` | 1218 | MUST | black-box-http | — | authorization-server · sample. Other public invalidities are other instances of the same error-binding duty.<br>No case measures it yet: it needs a protocol-validation control, before the declaration-dependent cases, that sends ordinary public-invalid detail grammar with valid client, redirect and resource setup and requires each supported binding's exact structured error. The AS-2 declaration cases do not stand in for it. | [private-entry-validation](#private-entry-validation) |
| `6.12-4` | 1218 | MUST | adapter-observed | `AS-52/unregistered-callback-is-never-a-redirect-destination` | authorization-server · sample. Entry points the deployment does not report are other instances of the same redirect duty.<br>Compares every response to a registered and an unregistered synthetic callback at each reported entry point. Entry points the deployment does not report are unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-5` | 1220 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · statement. Which validation steps read protected owner state, and when, is internal; the AS must state its validation order.<br>Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state. | [private-entry-validation](#private-entry-validation) |
| `6.12-6` | 1220 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · statement. Which steps run inside the owner's review is internal; the AS must state the step-to-review mapping.<br>Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state. | [private-entry-validation](#private-entry-validation) |
| `6.12-7` | 1220 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other unavailable sources and private declaration variants are other instances of the same no-malformed-error duty.<br>Covers a synthetic unavailable instance. Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request. | [private-entry-validation](#private-entry-validation) |
| `6.12-8` | 1222 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved`<br>`AS-54/private-ineligibility-looks-like-owner-decline`<br>`AS-2/undeclared-stream-refused`<br>`AS-2/undeclared-field-refused`<br>`AS-2/unrecognized-preset-refused`<br>`AS-2/nonexistent-field-refused` | authorization-server · sample. Other unapproved sources and privately accepted variants are other instances of the same no-leak duty.<br>Covers a synthetic unavailable instance, and a stream, field or preset the declaration lacks sent where acceptance is private (the AS-2 cases refuse entry-time invalid_authorization_details as a failure there). Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request. | [private-entry-validation](#private-entry-validation) |
| `6.12-9` | 1224 | MUST | adapter-observed | `AS-52/public-capability-decision-before-owner-entry` | authorization-server · sample. Other public capabilities and private states are other instances of the same independence duty.<br>Traces an early public capability decision while connection eligibility changes. Other public capabilities and private states remain unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-10` | 1224 | MUST | adapter-observed | `AS-52/public-capability-decision-before-owner-entry` | authorization-server · sample. Other response paths are other instances of the same no-derivation duty.<br>Checks the public decision and its dependencies in two private eligibility states. Other response paths remain unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-11` | 1224 | MUST | adapter-observed | `AS-52/request-naming-an-unaccepted-source-neither-retrieves-nor-accepts-it` | authorization-server · sample. Other request members that could name an authority are other instances of the same no-acceptance duty.<br>Compares the trust record and outbound retrieval audit before and after one request naming an unaccepted synthetic source. Other request members that could name an authority are unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-12` | 1226 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved` | authorization-server · sample. Omitted handles, other entry points and sources are other instances of the same unapproved-stream rule.<br>Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources. | [stream-eligibility-and-necessity](#stream-eligibility-and-necessity) |
| `6.12-13` | 1226 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved` | authorization-server · sample. Other entry points and sources are other instances of the same refusal duty.<br>Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources. | [stream-eligibility-and-necessity](#stream-eligibility-and-necessity) |
| `6.12-14` | 1226 | MUST | black-box-http | `AS-53/declining-required-stream-refuses-detail`<br>`AS-53/unmet-required-field-minimum-denies`<br>`AS-53/unmet-required-time-minimum-denies` | authorization-server · statement. The order of grant writes and credential issuance relative to the checks is internal; the AS must state its write and issuance order.<br>Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority. | [stream-eligibility-and-necessity](#stream-eligibility-and-necessity) |
| `6.12-15` | 1228 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · statement. Whether any authorization permits disclosing an eligibility explanation is policy; the AS must state any such authorization.<br>Covers the observed owner-only diagnostic and matched interactive refusal. Repeat for every supported cause and examine optional authorization to disclose. | [privacy-refusals](#privacy-refusals) |
| `6.12-16` | 1228 | MUST | black-box-http | `AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Representative-authority and other binding variants are other instances of the same access_denied mapping.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |
| `6.12-17` | 1228 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other causes and bindings are other instances of the same owner-decline-shape duty.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |
| `6.12-18` | 1228 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. Representative, pushed, noninteractive and stale variants are other instances of the same hold-until-done duty.<br>Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified. | [privacy-refusals](#privacy-refusals) |
| `6.12-19` | 1230 | MUST | black-box-http | `AS-32/client-result-contains-only-approved-inventory` | authorization-server · sample. Other result channels and markers are other instances of the same no-inventory rule.<br>Tests synthetic inventory markers in one initial OAuth result. Add distinct unapproved-source, stream and instance markers to each supported initial, refresh and companion result channel. | [privacy-refusals](#privacy-refusals) |
| `6.12-20` | 1230 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-32/client-result-contains-only-approved-inventory` | authorization-server · sample. Refresh, companion grants and other result channels are other instances of the same approved-result rule.<br>Covers a successful initial Core result after declining a stream. Refresh, companion grants and non-token result channels need separate captures. | [privacy-refusals](#privacy-refusals) |
| `6.12-21` | 1230 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. Other eligibility variants are other instances of the same hold-until-done duty.<br>Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified. | [privacy-refusals](#privacy-refusals) |
| `6.12-22` | 1232 | MUST | black-box-http | `AS-55/published-privacy-inventory-identifies-unobserved-paths`<br>`AS-52/private-review-finishes-before-client-denial`<br>`AS-52/pushed-request-captures-are-owner-independent`<br>`AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · statement. The list of supported entry points is known only to the implementer; the AS must state every entry point it supports.<br>Covers three specified entry-point forms. Inventory every other supported entry point and attach the synthetic owner and client traces or record it as unverified. | [private-entry-validation](#private-entry-validation) |
| `6.12-23` | 1232 | MUST | black-box-http | `AS-52/pushed-request-captures-are-owner-independent` | authorization-server · statement. When the target reads protected state along the pushed-request path is internal ordering; the AS must state where that read happens.<br>The receipt discloses no owner outcome. Correlate a normal pushed request with the later owner authentication and resolution trace to verify when the target read protected state. | [private-entry-validation](#private-entry-validation) |
| `6.12-24` | 1232 | MUST | black-box-http | `AS-52/pushed-request-captures-are-owner-independent` | authorization-server · distinct. Checking receipt fields for owner-approval claims is a separate exchange; inspect the extra fields of a PAR receipt for any approvability assertion.<br>Checks equivalence and no OAuth authorization outcome in two ordinary accepted receipts. Inspect additional response fields and any claimed owner eligibility semantics in the deployed binding. | [private-entry-validation](#private-entry-validation) |
| `6.12-25` | 1232 | MUST | black-box-http | `AS-52/pushed-request-captures-are-owner-independent` | authorization-server · distinct. Publicly invalid PAR requests must return the binding's documented errors, not an owner-interaction error; send invalid requests and compare.<br>Covers the valid public PAR receipt, with no owner-interaction error. Separately compare publicly invalid synthetic requests with the binding's documented error responses. | [private-entry-validation](#private-entry-validation) |
| `6.12-26` | 1234 | MUST | black-box-http | `AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Other noninteractive bindings are other instances of the same missing-interaction error duty.<br>Covers missing interaction in OIDC prompt=none, with an independently captured authenticated owner control. Other supported noninteractive bindings require their own captures. | [private-entry-validation](#private-entry-validation) |
| `6.12-27` | 1234 | MUST | black-box-http | `AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Further eligibility states are other instances of the same error-independence duty.<br>Compares status, body, callback, headers and transaction observations across two normal OIDC fixture eligibility states. | [private-entry-validation](#private-entry-validation) |
| `6.12-28` | 1234 | MUST | black-box-http | `AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Other identity hints and bindings are other instances of the same no-satisfaction duty.<br>Compares one OIDC login_hint without an owner session with an authenticated owner control. Repeat for other identity hints and supported bindings. | [private-entry-validation](#private-entry-validation) |
| `6.12-29` | 1236 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial`<br>`AS-52/pushed-request-captures-are-owner-independent`<br>`AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Other entry points and channels are other instances of the same equivalence duty.<br>Compares observable status, headers, redirect, captured body and transaction state when all three captures are supplied. Other entry points, raw wire size and systematic timing remain unverified. | [private-entry-validation](#private-entry-validation) |
| `6.12-30` | 1236 | MUST | review-only | — | Methodology review only. A reviewer assesses the deployment's independent timing measurement on isolated synthetic flows: matched variants, randomized order, clock and sample method, response boundaries, detection limit and measured paths. The finding states an explicit outcome and its partial scope. A few samples never establish that no timing difference exists. | [privacy-timing](#privacy-timing) |
| `6.12-31` | 1236 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other causes and bindings are other instances of the same post-review equivalence duty.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |
| `6.12-32` | 1238 | MUST | adapter-observed | `AS-52/private-review-finishes-before-client-denial` | authorization-server · statement. The first owner-specific resolution event is internal ordering; the AS must state where owner-specific eligibility is first resolved.<br>The existing fixture captures owner and client responses. Capture the first owner-specific resolution event and the earlier authorization boundary from a correlated execution trace. | [privacy-refusals](#privacy-refusals) |
| `6.12-33` | 1238 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · distinct. Changing eligibility after final review is staged and checking that the flow stays in review is a separate stale-check exchange.<br>An ineligibility result is observed during ordinary review. Change eligibility after the final review has been staged and capture the same ordering in the replacement flow. | [privacy-refusals](#privacy-refusals) |
| `6.12-34` | 1238 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline`<br>`AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. A stale explicit handle is another instance of the same no-exposure duty.<br>Compare the tested eligibility denial and owner decline, including the private explanation. Repeat with a stale explicit handle and inspect each client-visible result. | [privacy-refusals](#privacy-refusals) |
| `6.17-1` | 1318 | MUST | black-box-http | `AS-16/duplicate-stream-in-a-selection-preset-refused` | — | — |

### AS-3 (authorization-server, MUST)

For Core `data-access` details, issues grants that conform to the grant schema defined in Section 7 (normative field tables). The AS generates `grant_id` and `issued_at`; it resolves other grant fields from authenticated identities, the selection request, the accepted source declaration, eligible instance handles, user approval, AS policy, or AS-resolved client metadata.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.3-3` | 1057 | SHOULD | review-only | — | — | — |
| `7.1-1` | 1371 | MUST | black-box-http | `AS-3/issued-grant-artifact-matches-section-7-schema`<br>`AS-3/resolved-grant-matches-observable-schema-fields` | The quoted text carries no RFC 2119 keyword; its MUST level is the Section 9 conformance list's. | — |
| `7.2-2` | 1405 | MUST | black-box-http | `AS-3/issued-grant-artifact-matches-section-7-schema`<br>`AS-3/resolved-grant-matches-observable-schema-fields` | — | — |
| `7.2-16` | 1411 | MUST | black-box-http | `AS-3/client-claims-stay-outside-the-resolved-grant`<br>`RS-2/client-claims-do-not-change-enforcement` | authorization-server · distinct. The grant search checks a client claim but leaves the exclusion of bound declaration display text unchecked.<br>resource-server · distinct. Consent exchange: read the bound display text back and compare it with the enforced grant on a read.<br>The AS case searches the issued grant for the claim text. The RS case compares a field-narrowed list read, and a read naming an omitted field that a claim also names, with and without claims. Other enforcement terms (time window, resources, instances) and bound display text are unobserved. | [grant-review-binding](#grant-review-binding) |
| `7.2-18` | 1397 | MUST | black-box-http | `AS-3/wildcard-grant-stream-names-are-unique` | authorization-server · sample. Unique names for one unnarrowed wildcard selection are judged; other selection paths are more instances.<br>The normative StreamGrant name row supplies this rule. Checks grants observed for one unnarrowed wildcard selection. Other selection and issuance paths are unobserved. | [grant-fields-contract](#grant-fields-contract) |
| `8.3-9` | 2008 | MUST | black-box-http | `AS-3/resolved-grant-matches-observable-schema-fields`<br>`AS-9/separated-core-client-context-carries-approved-bindings`<br>`AS-51/separated-context-keeps-floor-after-declaration-change` | authorization-server · sample. required_fields in the Core grant is judged; other bindings and fixture variants are more instances.<br>Checks initial separated Core issuance and the same grant after an independent declaration change. Other bindings, optional or empty scope fixture variants, and co-located enforcement remain separate. | [required-field-introspection](#required-field-introspection) |
| `10.3-1` | 2749 | MUST | adapter-observed | `AS-3/corrupted-grant-record-not-accepted-wider-than-original`<br>`RS-2/corrupted-grant-record-discloses-nothing-beyond-original` | authorization-server · statement. The implementer must state the integrity protection on each storage and transport boundary that holds grants; one trial cannot show the others.<br>resource-server · statement. Integrity protection at each storage and transport boundary is a design property; the implementer must state the mechanism.<br>Operator-held archived audit records show one controlled change to one synthetic stored grant. They include an original and an independently authorized wider grant as controls, and a separate decision for each role. The design of integrity protection at every storage and transport boundary remains an explicit review finding, because Core prescribes no signature or encoding and one trial cannot show the other boundaries. A passing trial supplies partial evidence. A corrupted grant that is accepted without widening access, or records missing any control, are unverified. | [grant-integrity-boundary](#grant-integrity-boundary) |

### AS-4 (authorization-server, MUST)

Expands wildcards and selection presets into explicit stream names, fields, per-stream instance handles, resources, and frozen time constraints before issuing the grant.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.11-19` | 1206 | MUST | black-box-http | `AS-2/wildcard-beside-named-stream-refused`<br>`AS-2/duplicate-stream-name-refused` | — | — |
| `7.2-6` | 1411 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Resolving one uniquely eligible omitted handle is judged; multiple handles and explicit choice are more instances.<br>Checks resolution of one omitted, uniquely eligible handle before approval. Exercise multiple eligible handles, explicit owner choice and a resources request separately. | [grant-review-binding](#grant-review-binding) |

### AS-5 (authorization-server, MUST)

Produces a binding-neutral Source validation failure when a Core `data-access` detail contains both or neither of `streams` and `selection_preset`. The OAuth/RAR binding maps it to RFC 9396 `invalid_authorization_details`. Rejects a request in which any authorization-details object has an unsupported type or is invalid under its type's definition (Section 6).

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.11-3` | 1187 | MUST | black-box-http | `AS-2/view-and-fields-mutually-exclusive` | authorization-server · sample. An AS with no views is another instance of the same mutual-exclusion rejection.<br>Confirms rejection and binding error with a declared view. The capture requires an independently available view fixture and does not exercise an AS that supports no views. | [selection-shape](#selection-shape) |
| `6.11-20` | 1210 | MUST | black-box-http | `AS-5/stream-field-selection-is-explicit-and-nonempty` | authorization-server · sample. A preset row omitting both fields and view is another instance of the same stream-selection rule, shown by declaration admission.<br>Covers an explicit stream request. Submit an independently accepted declaration with the preset row changed to omit both fields and view, then retain the declaration rejection. | [selection-shape](#selection-shape) |
| `6.11-22` | 1208 | MUST | black-box-http | `AS-5/both-streams-and-preset-refused`<br>`AS-5/neither-streams-nor-preset-refused` | — | — |

### AS-6 (authorization-server, MUST)

MUST NOT reject a complete detail solely because its `purpose_code` is not in Appendix A. Rejects a detail with a code outside Appendix A that lacks a non-empty `purpose_description`, and displays that description. MAY reject a `purpose_code` based on local policy.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.6-2` | 1090 | MUST | black-box-http | `AS-6/unregistered-purpose-not-rejected` | authorization-server · distinct. Showing the purpose description on the consent page is separate from accepting the detail; a consent page render for a non-Appendix-A purpose must show the description.<br>Uses a complete detail and compares it with the same request missing purpose_description. Local-policy refusals may leave acceptance unverified. Consent display is unobserved. | [purpose-authorization](#purpose-authorization) |
| `A.0-1` | 3223 | MUST | black-box-http | `AS-6/unregistered-purpose-not-rejected` | authorization-server · statement. The implementer must state whether local policy refuses unregistered purpose URIs, since that refusal cannot be told apart from a solely-because rejection.<br>Uses a complete detail and compares it with the same request missing purpose_description. Local-policy refusals may leave acceptance unverified. Consent display is unobserved. | [purpose-authorization](#purpose-authorization) |

### AS-7 (authorization-server, MUST)

Renders requester identity metadata, declaration-authored data descriptions, structured policy declarations, and client-authored claims as semantically distinct categories during consent. MUST attribute `client_claims` to the client and MUST NOT present them as protocol-enforced terms. If `client_claims` are rendered during final review, binds the normalized exact claims into the immutable final approval artifact and review revision, and preserves that binding in retained consent evidence, without adding them to the resolved grant or RS enforcement. Records in the issued grant's `client.client_display` the exact `policy_uri` and `tos_uri` it presented during consent, and omits any it did not present.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.4-2` | 815 | SHOULD | review-only | — | Consent-surface rendering is not observable over HTTP; a case could only assert on a deployment's HTML, which tests the deployment rather than the protocol. | — |
| `5.4-3` | 816 | MAY | review-only | — | — | — |
| `5.6-7` | 879 | MUST | adapter-observed | `AS-7/owner-review-shows-declared-budget-date-meaning`<br>`AS-28/instant-review-and-artifact-preserve-exact-boundaries` | authorization-server · sample. Localized wording is another instance of the same field-meaning disclosure.<br>Checks declared meanings for an owner-entered date and a source-recorded event instant, plus controlled source-date wording when the date has no declared meaning. Equivalent or localized wording still needs review. | [owner-date-meaning](#owner-date-meaning) |
| `5.10-7` | 946 | MUST | adapter-observed | `AS-49/declaration-label-renders-as-data-in-each-sink` | authorization-server · statement. The escaping construction used for each output sink is internal; the AS must state the construction per sink.<br>Machine half only: compares visible text and structure of a declaration label holding ordinary text with literal delimiters and entity-looking aliases against a plain-text control, in each sink the fixture reports. Human review of the output construction and of every sink remains required. | [context-safe-rendering](#context-safe-rendering) |
| `6.1-1` | 1017 | MAY | review-only | — | — | — |
| `6.1-2` | 1023 | MUST | black-box-http | `AS-50/valid-url-hosted-client-identity-accepted`<br>`AS-50/malformed-url-hosted-client-identity-refused` | — | — |
| `6.1-4` | 1025 | MUST | black-box-http | `AS-50/valid-url-hosted-client-identity-accepted`<br>`AS-50/malformed-url-hosted-client-identity-refused` | — | — |
| `6.1-5` | 1029 | MUST | adapter-observed | `AS-7/requester-label-follows-authorized-sources` | authorization-server · sample. Trust-registry and other metadata sources are other instances of the same name-precedence rule.<br>Exercises requester names from registration, validated binding, inline metadata and the fallback, plus software statements when configured. Other metadata members and trust registries remain unobserved. | [client-identity-review](#client-identity-review) |
| `6.1-6` | 1030 | MUST | adapter-observed | `AS-7/requester-label-follows-authorized-sources` | authorization-server · sample. Other consent surfaces are other instances of the same name-fallback duty.<br>Checks displayed name and identifier fallback on one consent surface. | [client-identity-review](#client-identity-review) |
| `6.1-7` | 1031 | SHOULD | review-only | — | — | — |
| `6.1-9` | 1032 | MUST | adapter-observed | `AS-7/positive-registry-trust-is-visible` | authorization-server · sample. Other trust signals are other instances of the same trust-display duty; owner perception is a judgment on that display.<br>Observes the active and absent local registry signal on one review. Other trust signals and the distinction as perceived by owners need separate evidence. | [client-trust-presentation](#client-trust-presentation) |
| `6.1-10` | 1033 | MUST | review-only | — | Where domain verification is displayed, compare the stated domain in the requester row with the verified domain in the synthetic verification record. | [client-trust-presentation-review](#client-trust-presentation-review) |
| `6.1-11` | 1034 | MUST | adapter-observed | `AS-7/consent-page-renders-client-logo-only-when-verified-or-proxied-and-approved` | authorization-server · distinct. Not fetching an unapproved client logo is a separate duty; the logo host of an unverified client with no approved asset must receive no request when the consent page loads.<br>Compares renderer snapshots for an unverified client with no asset approval, an approved proxied copy and a verified client. The monogram is advisory. Other rendering surfaces and browser requests are unobserved. | [client-logo-policy](#client-logo-policy) |
| `6.1-12` | 1035 | SHOULD | review-only | — | — | — |
| `6.2-2` | 1041 | MUST | black-box-http | `AS-7/pre-registered-public-clients-carry-no-private-state` | — | — |
| `6.3-1` | 1051 | MUST | adapter-observed | `AS-7/client-claim-has-attribution-and-separate-treatment` | authorization-server · sample. Other claims and surfaces are other instances of the same attribution duty; visual distinctness is judged by reading the rendering.<br>Checks actual attribution and captured presentation treatment for one claim. Human review assesses how distinctly the consent surface communicates the difference. | [client-claims-review](#client-claims-review) |
| `6.4-1` | 1069 | MUST | adapter-observed | `AS-7/client-claim-has-attribution-and-separate-treatment` | authorization-server · sample. Remaining category pairs are other instances of the same distinction duty, judged by reading the rendering.<br>Compares the client claim with a field limit, purpose and source description. Clarity and distinctions among the remaining categories require review. | [client-claims-review](#client-claims-review) |
| `6.6-3` | 1091 | MUST | adapter-observed | `AS-7/custom-purpose-description-on-owner-review`<br>`CL-27/custom-purpose-request-includes-owner-description` | authorization-server · distinct. The case compares the supplied and displayed purpose text. The clause also needs a separate owner-comprehension judgment.<br>client · distinct. The sent description is checked for presence, but the required meaning for the owner remains unchecked.<br>Checks transmitted text and the custom-purpose description on final review. Human review determines whether the wording is understandable. | [owner-understands-purpose](#owner-understands-purpose) |
| `7.2-10` | 1411 | MUST | black-box-http | `AS-15/rendered-client-claims-bound-with-attribution` | authorization-server · distinct. Approve with client claims rendered on the review page, then compare the rendered claims with the staged artifact and check that approval does not change it.<br>Checks the exact submitted commitments and requesting client in the staged artifact, including the digest where the wire format defines one. Rendered presentation, approval mutation, and retained consent evidence require independent observations. | [grant-review-binding](#grant-review-binding) |

### AS-8 (authorization-server, MUST)

Tracks grant lifecycle (active, expired, revoked). Reflects revocation immediately in introspection: the revoked grant is inactive at once, and a token is `active: false` when no grant it covers is active.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `2.2-3` | 107 | MUST | adapter-observed | `AS-8/signed-token-status-inactive-after-revocation-before-expiry`<br>`RS-3/signed-token-refused-after-revocation-before-expiry` | authorization-server · sample. Other token types, grant-level revocation and refresh tokens are other instances of the same revocation duty.<br>resource-server · sample. Same revoke-then-read exchange; other token types, grant-level revocation and refresh tokens are other instances.<br>Operator-held records show one signed access token, its single revocation and one same-path read before and after it, with a same-scope control. They do not cover other token or signing types, grant-level revocation, refresh tokens or other paths. A deployment with no self-contained tokens, or records that miss any control, earns no credit. The AS case reads only AS records. The RS case reads RS records and uses AS records for timing. | [signed-token-revocation](#signed-token-revocation) |
| `10.2-2` | 2730 | MUST | adapter-observed | `AS-8/signed-token-status-inactive-after-revocation-before-expiry`<br>`RS-3/signed-token-refused-after-revocation-before-expiry` | authorization-server · sample. Revocation before expiry of one signed access token is judged; other token types and grant-level revocation are more instances.<br>resource-server · sample. Same status-check rule; other token types and grant-level cases are more instances.<br>Operator-held records show one signed access token, its single revocation and one same-path read before and after it, with a same-scope control. They do not cover other token or signing types, grant-level revocation, refresh tokens or other paths. A deployment with no self-contained tokens, or records that miss any control, earns no credit. The AS case reads only AS records. The RS case reads RS records and uses AS records for timing. | [signed-token-revocation](#signed-token-revocation) |
| `10.2-8` | 2743 | MUST | black-box-http | `AS-20/refresh-reuse-revokes-the-family`<br>`AS-20/single-use-only-response-omits-refresh-token` | authorization-server · distinct. Refresh ineligibility does not establish that replay makes every access token linked to the family inactive.<br>The ordinary single-use-only exchange checks refresh ineligibility. Family-wide inactive introspection still requires evidence for every linked bearer. | [refresh-expiry-and-rotation](#refresh-expiry-and-rotation) |
| `10.8-12` | 2785 | MUST | black-box-http | `AS-8/revoked-token-introspects-inactive` | — | — |

### AS-9 (authorization-server, MUST)

For Core `data-access` details, issues access tokens bound to specific grants. Access tokens include the PDPP introspection extension fields. Binds each Core client token to exactly one grant. Without a companion credential binding, rejects more than one Core data-access detail with `invalid_authorization_details`.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.3-22` | 1991 | MUST | black-box-http | `AS-9/introspection-carries-pdpp-extensions`<br>`AS-9/separated-core-client-context-carries-approved-bindings`<br>`AS-9/separated-owner-context-is-grantless-and-unique` | authorization-server · distinct. Call the introspection endpoint with a valid token and check the RFC 7662 standard members alongside the PDPP extensions.<br>Checks the required Core client and owner context for ordinary separated responses. Other token configurations and the full RFC 7662 field contract require separate evidence. | [as-introspection-and-discovery](#as-introspection-and-discovery) |
| `10.2-4` | 2736 | MUST | black-box-http | `AS-20/refresh-reuse-revokes-the-family` | authorization-server · distinct. Compare the token response expires_in and the RFC 7662 exp with the access token's persisted expiry, and check that it does not exceed the family expiry.<br>Family linkage is tested through reuse revocation; the `expires_in`/`exp` derivation and omission rules are not, and would need a target that can issue a non-expiring access token. | [refresh-expiry-and-rotation](#refresh-expiry-and-rotation) |
| `10.2-5` | 2738 | MUST | black-box-http | `AS-9/token-response-forbids-caching` | — | — |

### AS-10 (authorization-server, MUST)

For `single_use` grants, consumes the grant atomically with first client-token issuance. Gives that access token a finite expiration set by local policy and, when the grant has `expires_at`, no later than `expires_at`; that expiry ends the grant's one read window. Lets a later token in the same refresh-token family carry the grant only inside the window, reports the grant inactive for reads after it, and otherwise rejects access-token issuance against the consumed grant.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.8-1` | 1483 | MUST | black-box-http | `AS-10/first-single-use-token-has-bounded-expiry` | — | — |
| `7.8-3` | 1483 | MUST | black-box-http | `AS-10/first-single-use-read-window-closes-at-expiry` | authorization-server · sample. The first single-use read window closing at expiry is judged; other bearers are more instances.<br>The first Core token becomes inactive and cannot read at the deadline. Other bearers in companion bindings that permit successors require separate observations. | [single-use-read-window](#single-use-read-window) |
| `7.8-4` | 1483 | MUST | black-box-http | `AS-10/single-use-grant-consumed` | authorization-server · distinct. Redeem the refresh token of a consumed single-use grant inside the window; expect a successor access token from the same family.<br>Tests a second issuance decision outside the refresh family when the adapter reaches that path. Successor tokens and read-window behavior are unobserved here. | [single-use-read-window](#single-use-read-window) |

### AS-11 (authorization-server, MUST)

Validates stream/field/view/resource-id shape at grant issuance. Rejects `resources` on a stream with more than one instance. Rejects `resources` entries that are not canonical under Section 4 and does not percent-decode JSON `resources` values.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.6-7` | 402 | MUST | black-box-http | `RS-1/compound-primary-key-canonically-encoded`<br>`AS-11/resource-percent-escape-stays-literal` | authorization-server · distinct. The AS case preserves a resource entry but leaves AS handling of JSON response record identifiers unchecked.<br>resource-server · distinct. The RS case checks response record identifiers and path decoding. It leaves percent decoding of resource entries in the resolved grant unchecked.<br>The RS case checks compound record id values and one encoded path round trip. The AS case issues a canonical compound resource entry that holds a literal percent escape and requires the issued grant to keep it unchanged, not decoded. Other escapes, private declarations and the AS handling of response record ids remain unobserved. | [record-key-wire](#record-key-wire) |
| `4.6-8` | 402 | MUST | black-box-http | `AS-11/reject-noncanonical-compound-resource-id` | authorization-server · sample. Other noncanonical forms and private declarations are other instances of the same rejection duty.<br>Checks public compound-key admission against a valid canonical grant and five noncanonical spellings: extra whitespace, a numeric component, an escape the canonical serialization would not write, a percent-encoded entry and a bare component. The selection fixture has no private compound-key declaration, so the same refusals for a private declaration remain unobserved. | [record-key-wire](#record-key-wire) |
| `7.1-1` | 1371 | MUST | black-box-http | `AS-3/issued-grant-artifact-matches-section-7-schema`<br>`AS-3/resolved-grant-matches-observable-schema-fields` | The quoted text carries no RFC 2119 keyword; its MUST level is the Section 9 conformance list's. | — |
| `7.2-1` | 1399 | MUST | black-box-http | `AS-2/dotted-nested-field-refused`<br>`AS-3/issued-grant-artifact-matches-section-7-schema`<br>`AS-3/resolved-grant-matches-observable-schema-fields` | authorization-server · sample. Whether every authorized field is a declared top-level name is another instance of the same allowlist-shape rule.<br>Validates the issued allowlist shape, uniqueness, required-field containment and one nested selector. Whether every authorized field is a declared top-level name is unobserved. | [reviewed-required-fields](#reviewed-required-fields) |

### AS-12 (authorization-server, MUST)

MUST NOT define a view including fields absent from the retained SourceDeclaration schema.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.8-2` | 916 | MUST | black-box-http | `AS-12/view-within-declared-schema` | — | — |

### AS-13 (authorization-server, MUST)

Resolves view names to field lists at issuance time; stores resolved `fields` and `required_fields` in the `StreamGrant`. Freezes `cursor_field` as `sort_field` when its format is `date` or `date-time` and the grant includes it; otherwise omits `sort_field`. Client-token record reads reject query-time `view` in v0.1. Owner-token current-capability reads MAY resolve current views.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.3-4` | 789 | MUST | adapter-observed | `AS-13/freeze-included-temporal-cursor-field` | — | — |
| `5.8-3` | 918 | MUST | black-box-http | `AS-13/view-evolution-does-not-widen-an-issued-grant` | authorization-server · distinct. The re-consent refusal for a newly added view field is a separate duty; a client holding an old grant reads the new field, expects refusal, then needs a fresh consent round trip.<br>Recorded as MUST-equivalent because Section 9 AS item 13 states it as one; the spec's own sentence here carries no RFC 2119 keyword, so the binding level is the conformance list's rather than this subsection's. The covering case exercises the field-widening half against a target whose view evolves after issuance; the re-consent half binds a consent flow the suite cannot drive. | [views-and-declaration-evolution](#views-and-declaration-evolution) |

### AS-14 (authorization-server, MUST)

Rejects a detail whose `processing_permissions` is malformed or contains a duplicate, unknown, or unsupported value, with `invalid_authorization_details`, and never ignores, substitutes, or narrows such a value or issues an ordinary grant in its place. Advertises in `pdpp_processing_permissions_supported`, and grants, only permissions whose complete defining contract it implements. Treats `https://pdpp.dev/processing/ai_training` as unsupported until the PDPP AI Training Profile is published and its registration is approved, and afterwards supports it only by conforming to that profile.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.8-1` | 1126 | MUST | black-box-http | `AS-14/reserved-ai-training-permission-refused`<br>`AS-14/O7-unknown-release-permission-has-no-ordinary-fallback`<br>`AS-14/malformed-permissions-no-fallback`<br>`AS-36/processing-approval` | authorization-server · distinct. Refusing a duplicate registered permission is separate from refusing unsupported values; a selection listing one registered permission twice must be refused.<br>The duplicate control uses an unregistered URI. Distinguishing duplicate detection from unsupported-value rejection requires a registered and advertised permission. | [processing-permission-negotiation](#processing-permission-negotiation) |
| `6.8-2` | 1126 | MUST | black-box-http | `AS-14/reserved-ai-training-permission-refused`<br>`AS-14/O7-unknown-release-permission-has-no-ordinary-fallback`<br>`AS-14/malformed-permissions-no-fallback`<br>`AS-36/processing-approval` | authorization-server · distinct. Refusing a mix of supported and unsupported permissions instead of narrowing is a separate exchange; send one registered and one unknown permission and expect refusal.<br>The OAuth/RAR controls exercise malformed, unknown and reserved permission values. Mixed supported and unsupported values require a registered and advertised permission. | [processing-permission-negotiation](#processing-permission-negotiation) |
| `6.8-3` | 1144 | MUST | black-box-http | `AS-14/unregistered-permission-not-advertised` | authorization-server · statement. Whether an advertised permission implements its complete defining contract is internal; the AS must state which permission contracts it fully implements.<br>Discovery compares the received metadata with the independently registered identifiers. Issuance and implementation of the complete defining contract require separate evidence. | [processing-registration-contract](#processing-registration-contract) |
| `6.9-7` | 1166 | MUST | black-box-http | `AS-14/reserved-ai-training-permission-refused`<br>`AS-14/reserved-ai-training-permission-not-advertised` | authorization-server · sample. Other authorization entry points are other instances of the same reserved-permission refusal.<br>Exercises public metadata and one ordinary selection binding while the permission remains reserved. Other authorization entry points are unobserved. | [processing-permission-negotiation](#processing-permission-negotiation) |

### AS-15 (authorization-server, MUST)

For Core `data-access` details, resolves omitted instance IDs before the final approval surface. Binds exact resolved instances and all final decision fields to an immutable review revision or digest. Rejects stale approval if eligibility or the reviewed revision changes before approval.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.3-2` | 1053 | MUST | black-box-http | `AS-15/rendered-client-claims-bound-with-attribution` | authorization-server · distinct. Rejecting a final approval whose client_claims differ from the reviewed claims is a separate binding check that an exchange can show.<br>Checks the exact submitted commitments and requesting client in the staged artifact, including the digest where the wire format defines one. Rendered presentation, approval mutation, and retained consent evidence require independent observations. | [grant-review-binding](#grant-review-binding) |
| `7.2-6` | 1411 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Resolving one uniquely eligible omitted handle is judged; multiple handles and explicit choice are more instances.<br>Checks resolution of one omitted, uniquely eligible handle before approval. Exercise multiple eligible handles, explicit owner choice and a resources request separately. | [grant-review-binding](#grant-review-binding) |
| `7.2-7` | 1411 | MUST | adapter-observed | `AS-15/final-approval-artifact-carries-resolved-terms`<br>`AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence`<br>`AS-28/instant-review-and-artifact-preserve-exact-boundaries`<br>`AS-45/grant-carries-reviewed-expiry` | authorization-server · distinct. The artifact has separate required resource and processing-permission fields that the cases do not exercise.<br>Checks the required fields, configured grant expiry, and exact date-time bounds with controlled inclusive and exclusive wording. Explicit resources on a bounded stream, processing permissions, and other artifact wording need separate evidence. | [grant-review-binding](#grant-review-binding) |
| `7.2-10` | 1411 | MUST | black-box-http | `AS-15/rendered-client-claims-bound-with-attribution` | authorization-server · distinct. Approve with client claims rendered on the review page, then compare the rendered claims with the staged artifact and check that approval does not change it.<br>Checks the exact submitted commitments and requesting client in the staged artifact, including the digest where the wire format defines one. Rendered presentation, approval mutation, and retained consent evidence require independent observations. | [grant-review-binding](#grant-review-binding) |
| `7.2-15` | 1411 | MUST | black-box-http | `AS-15/approval-requires-the-issued-revision` | — | — |
| `7.2-16` | 1411 | MUST | black-box-http | `AS-3/client-claims-stay-outside-the-resolved-grant`<br>`RS-2/client-claims-do-not-change-enforcement` | authorization-server · distinct. The grant search checks a client claim but leaves the exclusion of bound declaration display text unchecked.<br>resource-server · distinct. Consent exchange: read the bound display text back and compare it with the enforced grant on a read.<br>The AS case searches the issued grant for the claim text. The RS case compares a field-narrowed list read, and a read naming an omitted field that a claim also names, with and without claims. Other enforcement terms (time window, resources, instances) and bound display text are unobserved. | [grant-review-binding](#grant-review-binding) |
| `7.2-17` | 1411 | MUST | black-box-http | `AS-15/approval-requires-the-issued-revision` | authorization-server · distinct. Change instance eligibility or the reviewed revision after review, then submit approval; expect rejection and a new review.<br>The case rejects approval of a revision the AS never issued. It never makes a previously valid revision stale, nor changes instance eligibility after review, so the stale-after-change obligation is not exercised. Missing case: approve a revision after eligibility changes. | [grant-review-binding](#grant-review-binding) |

### AS-16 (authorization-server, MUST)

Retains one exact SourceDeclaration snapshot through request validation, consent display, narrowing, issuance, and consent evidence. A later current declaration never substitutes for it.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.3-1` | 779 | MUST | review-only | — | What the AS treated as authenticated is an internal trust decision; from outside, an accepted and a rejected declaration differ only by whether consent proceeded, which does not discriminate this clause. | [publisher-trust](#publisher-trust) |
| `5.10-2` | 936 | MUST | black-box-http | `AS-16/provider-native-source-id-mismatch-refused` | — | — |
| `5.10-3` | 938 | MUST | review-only | — | Restates 5.3-1 as an acceptance obligation; what the AS relied on internally is not observable from a request outcome. | [publisher-trust](#publisher-trust) |
| `5.10-4` | 940 | MUST | black-box-http | `AS-16/declaration-equivocation-refused-and-prior-content-retained` | — | — |
| `5.10-5` | 942 | MUST | adapter-observed | `AS-48/retrieval-audit-shows-https-no-credentials-validated-hops-and-no-remote-schema` | authorization-server · distinct. TLS certificate validation is a separate HTTPS duty; a declaration fetch from a host presenting an invalid certificate must fail.<br>Reads the AS's own retrieval audit for three synthetic pointers on a reserved host: URL scheme, credential headers, a policy decision before each connection, failure on an outside redirect and no remote schema retrieval. TLS validation and the connection-bound address check beyond the audit record are unobserved. | [declaration-fetch-policy](#declaration-fetch-policy) |
| `5.10-6` | 944 | MUST | adapter-observed | `AS-48/each-connection-uses-an-address-from-its-own-fresh-policy-decision` | authorization-server · distinct. Connecting only to the validated address is separate from the audit; a DNS fixture whose answer changes between the policy check and the connect must not be connected to.<br>Compares each audited hop's recorded policy decision, its allowed addresses and the connection address and order, including later hops. It trusts the deployment's audit; it does not independently observe the socket. | [declaration-fetch-policy](#declaration-fetch-policy) |
| `5.10-7` | 946 | MUST | adapter-observed | `AS-49/declaration-label-renders-as-data-in-each-sink` | authorization-server · statement. The escaping construction used for each output sink is internal; the AS must state the construction per sink.<br>Machine half only: compares visible text and structure of a declaration label holding ordinary text with literal delimiters and entity-looking aliases against a plain-text control, in each sink the fixture reports. Human review of the output construction and of every sink remains required. | [context-safe-rendering](#context-safe-rendering) |
| `5.10-9` | 946 | MUST | black-box-http | `RS-15/client-metadata-projection-closed`<br>`AS-13/view-evolution-does-not-widen-an-issued-grant` | authorization-server · sample. Other current capabilities (new fields, streams, instances, time fields) are other instances of the same no-widening duty.<br>resource-server · sample. Same no-widening rule for other declaration capabilities such as new fields, streams and instances.<br>The RS case checks the client metadata projection. The AS case keeps an issued grant fixed after a view gains a field. The required-field-floor change read through introspection and refresh (AS-51/separated-context-keeps-floor-after-declaration-change, AS-51/refresh-keeps-frozen-floor) needs a control Core 946 does not require and is not mapped here. Other current declaration capabilities (new fields, streams, instances, time fields) remain unobserved. | [views-and-declaration-evolution](#views-and-declaration-evolution) |
| `10.1-1` | 2722 | SHOULD | review-only | — | The spec itself states these limits are set by local judgment and that a peer cannot observe which values a server chose, so no interoperability test can exist for this clause. | — |

### AS-17 (authorization-server, MAY)

Not used. `PDPP-Version` negotiation is a Resource Server requirement and does not version Authorization Server endpoints.

No clause in sections 4-8 or 10 maps to this item.

### AS-18 (authorization-server, MUST)

For a separated AS and RS, authenticates the RS at the RFC 7662 introspection endpoint and returns the complete grant enforcement context in one response, including `pdpp_instance_bindings`. Never returns `pdpp_instance_bindings` to a client.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `2.2-1` | 107 | MUST | black-box-http | `RS-30/separated-sparse-read-follows-frozen-introspected-floor`<br>`RS-3/ordinary-uncached-read-uses-only-authenticated-introspection` | resource-server · sample. Same token-resolution trace; other operations, cache reuse, and grant or RS identities are other instances of the same duty.<br>Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence. | [separated-introspection](#separated-introspection) |
| `8.3-1` | 1991 | MUST | black-box-http | `RS-3/ordinary-uncached-read-uses-only-authenticated-introspection` | resource-server · sample. Same introspection authentication on other operations.<br>Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence. | [as-introspection-and-discovery](#as-introspection-and-discovery) |
| `8.3-8` | 2006 | MUST | adapter-observed | `RS-3/separated-unknown-detail-type-does-not-authorize-read`<br>`AS-9/separated-core-client-context-carries-approved-bindings`<br>`RS-30/separated-sparse-read-follows-frozen-introspected-floor`<br>`RS-3/ordinary-uncached-read-uses-only-authenticated-introspection` | authorization-server · sample. The AS returning complete introspection context is judged on an ordinary issued Core grant. Other issued grant shapes are further examples.<br>resource-server · sample. Same no-second-lookup duty; other operations and identities are more instances.<br>Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence. | [separated-introspection](#separated-introspection) |
| `9.1-18` | 2534 | MUST | black-box-http | `AS-18/introspection-requires-authentication`<br>`AS-9/separated-core-client-context-carries-approved-bindings` | authorization-server · sample. Authenticated RS introspection returning complete context is judged for a Core client; other credentials and surfaces are more instances.<br>Checks unauthenticated refusal and the initial Core client context in one authenticated response. Other credential types and client-facing surfaces are unobserved here. | [separated-introspection](#separated-introspection) |
| `10.2-1` | 2730 | MUST | black-box-http | `RS-30/separated-sparse-read-follows-frozen-introspected-floor` | resource-server · distinct. An RS introspection request with wrong or missing RS credentials, to check the AS refuses it.<br>The captured separated read demonstrates enforcement of one frozen authorization fact. RS authentication and a complete per-request AS trace to rule out a second lookup remain unobserved. | [separated-introspection](#separated-introspection) |

### AS-19 (authorization-server, MUST)

Consumes each OAuth authorization code atomically on its first successful redemption. Rejects every later redemption with `invalid_grant` and does not issue another token.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `10.2-6` | 2740 | MUST | black-box-http | `AS-19/authorization-code-redemption-is-not-replayable` | — | — |

### AS-20 (authorization-server, MUST)

For a token response that covers only Core `data-access` grants, issues a refresh token only when at least one covered grant is `continuous`. Never extends a `single_use` grant's read window through refresh. Rotates refresh tokens by family. Reuse of a superseded token revokes the family and every family-linked access token, returns `invalid_grant`, and requires fresh authorization.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.21-6` | 1713 | MUST | black-box-http | `AS-39/D2-expired-token-and-indistinguishable-grant-errors`<br>`AS-43/D5-deletion-date-only-after-authenticated-receipt`<br>`AS-20/P8-refresh-replay-preserves-held-data-state` | authorization-server · sample. Acceptance of expired, revoked and superseded tokens is judged; other binding variants are more instances.<br>Expired and revoked access tokens and a superseded refresh token are exercised. Other token/proof binding variants remain unverified. | [lifecycle-token-eligibility](#lifecycle-token-eligibility) |
| `10.2-4` | 2736 | MUST | black-box-http | `AS-20/refresh-reuse-revokes-the-family` | authorization-server · distinct. Compare the token response expires_in and the RFC 7662 exp with the access token's persisted expiry, and check that it does not exceed the family expiry.<br>Family linkage is tested through reuse revocation; the `expires_in`/`exp` derivation and omission rules are not, and would need a target that can issue a non-expiring access token. | [refresh-expiry-and-rotation](#refresh-expiry-and-rotation) |
| `10.2-7` | 2742 | MUST | black-box-http | `AS-20/refresh-reuse-revokes-the-family` | authorization-server · statement. The implementer must state how refresh issuance and family revocation are serialized or atomically checked; no black-box exchange can show this.<br>Rotation and replay revocation are tested. That refresh issuance and family revocation are serialized is an internal ordering property that no black-box case can observe. | [refresh-expiry-and-rotation](#refresh-expiry-and-rotation) |
| `10.2-8` | 2743 | MUST | black-box-http | `AS-20/refresh-reuse-revokes-the-family`<br>`AS-20/single-use-only-response-omits-refresh-token` | authorization-server · distinct. Refresh ineligibility does not establish that replay makes every access token linked to the family inactive.<br>The ordinary single-use-only exchange checks refresh ineligibility. Family-wide inactive introspection still requires evidence for every linked bearer. | [refresh-expiry-and-rotation](#refresh-expiry-and-rotation) |

### AS-21 (authorization-server, MUST)

Rejects unsupported persisted authorization state before introspection or request handling. Does not reconstruct missing facts from current configuration and requires fresh consent when no migration applies.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.7-3` | 1477 | MUST | adapter-observed | `AS-21/persisted-reader-rejects-unknown-version`<br>`AS-21/persisted-reader-rejects-unsupported-shape`<br>`AS-21/persisted-reader-rejects-missing-binding`<br>`RS-11/unsupported-grant-schema-version-rejected`<br>`RS-3/separated-unknown-detail-type-does-not-authorize-read`<br>`RS-24/separated-instance-binding-faults-fail-closed` | authorization-server · statement. The implementer must state how its persisted authorization store validates version and shape, and whether unsupported stored state is migrated or requires fresh consent.<br>resource-server · statement. The persisted-state reader is internal; the implementer must state its validation and migration behavior.<br>The AS reader is exercised with known valid records and three unsupported examples. The RS cases present an unsupported grant schema version, an unrecognized authorization detail type and missing, conflicting or unknown instance bindings, and require a refusal before any read. They judge the RS enforcement context, not a persisted store, so an independently deployed RS reader of persisted state needs its own deployment evidence. Explicit migrations and other stored shapes are unobserved. | [persisted-authorization-compatibility](#persisted-authorization-compatibility) |
| `10.2-9` | 2743 | MUST | adapter-observed | `AS-21/upgrade-requires-fresh-consent-for-unlinked-family` | authorization-server · sample. Upgrade not inferring family linkage is judged for one bearer per family; families with more bearers are more instances.<br>The upgrade exercises one bearer per ordinary family. Package-bound credentials and families with additional bearers require their own persisted-linkage evidence. | [refresh-expiry-and-rotation](#refresh-expiry-and-rotation) |

### AS-22 (authorization-server, MUST)

Rejects a source declaration containing an unrecognized `source.kind` or `streams[].semantics` value. Rejects a language map or `display.default_language` that breaks a structural or language-tag rule in Display text languages. MAY reject a declaration whose language versions it detects do not state the same meaning.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.2-3` | 278 | MUST | declaration-static | `AS-22/unknown-stream-semantics-refused` | — | — |
| `5.5-1` | 856 | MUST | declaration-static | Source: `language-tag-syntax` | Pending evidence procedure: language-declaration. | [language-declaration](#language-declaration) |
| `5.5-2` | 856 | MUST | declaration-static | Source: `case-insensitive-language-key-uniqueness` | Pending evidence procedure: language-declaration. | [language-declaration](#language-declaration) |
| `5.5-3` | 856 | MUST | declaration-static | Source: `nonempty-language-maps-and-values` | Pending evidence procedure: language-declaration. | [language-declaration](#language-declaration) |
| `5.5-4` | 856 | MUST | review-only | Signed statement slot (not a pass): `5.5-4` | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [language-meaning](#language-meaning) |
| `5.5-5` | 858 | MUST | adapter-observed | `AS-22/untagged-declaration-label` | authorization-server · sample. Other members and surfaces are other instances of the same no-assumed-language rule.<br>Observes the language attributed to one plain declaration label on final review. Other members and surfaces remain unobserved. | [consent-language](#consent-language) |
| `5.5-6` | 858 | MUST | declaration-static | Source: `each-map-includes-default-language` | Pending evidence procedure: language-declaration. | [language-declaration](#language-declaration) |
| `5.5-7` | 858 | MUST | declaration-static | `AS-22/invalid-declaration-locale-refused` | — | — |
| `6.7-1` | 1110 | MUST | client-capture | `CL-8/reads-source-kind-from-grant`<br>`AS-22/issued-grant-records-the-declared-source-kind` | client · distinct. An introspection request on the issued grant, reading back the source kind.<br>authorization-server · distinct. Reading source.kind back through introspection of the issued token is a separate observable duty; an introspection call must return the declared kind.<br>Observes the client selection, redeemed grant and subsequent record read for connector provenance. The AS case sends a selection with no source.kind and compares the issued grant's source.kind with the retained declaration's kind, read apart from any grant. The kind in retained consent evidence, introspection and a client-asserted kind in a request remain unobserved. | [source-kind-enforcement](#source-kind-enforcement) |
| `6.7-2` | 1112 | MUST | declaration-static | `AS-22/unknown-source-kind-refused` | — | — |

### AS-23 (authorization-server, MUST)

Issues a grant with `grantors` only after each listed representative approves the same immutable final review revision. Authenticates each representative and, before showing any subject-specific information or accepting approval, verifies their authority under Representative approval. Binds each identity and capacity to that revision and retained consent evidence, and keeps the data subject in `subject`.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.5-1` | 1443 | MUST | adapter-observed | `AS-23/each-listed-grantor-approves-the-same-final-revision-before-issuance`<br>`AS-23/authority-is-verified-before-subject-information-and-approval`<br>`AS-23/artifact-and-retained-evidence-bind-each-grantor-and-capacity`<br>`AS-23/approval-surface-states-the-subject-and-capacity`<br>`AS-23/grantor-identity-never-becomes-the-subject`<br>`AS-23/unauthorized-grantor-sees-no-subject-information-and-cannot-approve` | authorization-server · distinct. Two grantors approve one proposal, and one unauthorized grantor attempts approval; expect verification before subject information is shown and refusal of the unverified approval.<br>Reads one ordinary approval and one unauthorized attempt from the AS's own records. How the deployment establishes authority, each narrower-purpose or narrower-scope variant, agreement among several grantors, approval-surface wording that differs from the policy's labels, and later authority checks on reads or grant management need review against the deployment's authority policy. | [representative-approval](#representative-approval) |

### AS-24 (authorization-server, MUST)

For Core `data-access` details, lets the owner approve or decline each detail of a request on its own. Issues one grant for each approved, resolved detail, covering one subject, one source, and one purpose, with its own lifecycle. Identifies grants by `grant_id` and does not treat subject, source, and purpose as a grant key.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.0-1` | 1333 | MUST | black-box-http | `AS-24/core-request-allows-only-one-data-access-detail` | — | — |

### AS-25 (authorization-server, MUST)

For Core `data-access` details, if it offers client-initiated revocation, ends grants as Section 10 defines. Revoking a refresh token, current or superseded, ends every grant its family covers; revoking an access token ends its grants only when no refresh-token family covers them. In the OAuth binding, implements it as RFC 7009 token revocation and advertises `revocation_endpoint` in RFC 8414 metadata. Accepts `pdpp_disposition` on that request and records it only when the request carries current client authentication.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.15-3` | 1569 | SHOULD | client-capture | — | — | — |
| `7.18-30` | 1654 | MUST | client-capture | `AS-43/D5-deletion-date-only-after-authenticated-receipt`<br>`AS-25/P4-family-delete-without-owner-receipt-date`<br>`AS-39/D5-conveyed-delete-without-receipt-date` | — | — |
| `7.21-2` | 1692 | MUST | black-box-http | `AS-39/D2-expired-token-and-indistinguishable-grant-errors`<br>`AS-39/advertises-valid-lifecycle-endpoint` | — | — |
| `10.8-1` | 2777 | MUST | black-box-http | `AS-25/P5-family-refresh-without-disposition`<br>`AS-25/P4-current-family-token-records-owner-delete`<br>`AS-25/P4-superseded-refresh-public-authentication`<br>`AS-25/P4-superseded-refresh-confidential-authentication` | authorization-server · sample. Refresh revocation ending the family's grants and access tokens is judged on one grant; multi-grant families are more instances.<br>Current and superseded refresh tokens are exercised over one grant. Other access tokens, multi-grant refresh families and scope variants remain unverified. | [revocation-scope](#revocation-scope) |
| `10.8-2` | 2777 | MUST | black-box-http | `AS-25/P5-family-access-without-disposition`<br>`AS-25/P5-standalone-access-without-disposition` | — | — |
| `10.8-3` | 2777 | MUST | black-box-http | `AS-25/P5-family-access-without-disposition`<br>`AS-25/P5-standalone-access-without-disposition` | — | — |
| `10.8-5` | 2779 | MUST | black-box-http | `AS-25/advertises-supported-revocation-endpoint` | — | — |
| `10.8-7` | 2781 | MUST | black-box-http | `AS-25/revocation-validates-disposition` | — | — |
| `10.8-8` | 2781 | MUST | client-capture | `AS-25/P4-family-delete-without-owner-receipt-date` | — | — |

### AS-26 (authorization-server, MUST)

Ends one grant among several that share a credential without revoking that credential or ending the other grants.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `10.8-4` | 2777 | MUST | black-box-http | `AS-26/P2-package-sibling-remains-readable` | — | — |

### AS-27 (authorization-server, MUST)

Rejects a declaration that names an ineligible `consent_time_field` or a non-boolean `consent_time_content_may_exceed`. Rejects a `time_range` with no bound, a bound whose type does not match the field's format, an invalid bound, or a `since` not before `until`; the OAuth/RAR binding returns `invalid_authorization_details`. This error applies only to public invalidity. A failure that depends on a declaration accepted privately for the owner is an eligibility failure under Authorization privacy boundary and MUST NOT produce a client-visible declaration-dependent validation error. Never converts or rounds a bound. Sets `time_constraint.type` from the field's format in the retained declaration.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.3-6` | 791 | MUST | declaration-static | `AS-27/nonboolean-consent-period-flag-refused` | — | — |
| `5.6-3` | 875 | MUST | declaration-static | `AS-16/consent-time-field-not-declared-in-schema-refused`<br>`AS-27/nonstring-consent-time-field-refused` | authorization-server · sample. Other type and format interactions are other instances of the same field-eligibility rule.<br>Covers undeclared and nested fields, absent format and format time, and numeric types with a date annotation. Accepts nullable date and date-time controls. Type and format interactions through schema applicators are unobserved. | [consent-time-declaration](#consent-time-declaration) |
| `6.12-1` | 1216 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. Observable response size and timing are other channels for protected owner state; the status, redirect, header and transaction-state channels are compared.<br>Compares matched interactive authorization transcripts across owner states before the owner authenticates. Other deployed entry points (PAR, prompt=none, where supported), raw wire size and systematic timing remain unverified. | [private-entry-validation](#private-entry-validation) |
| `6.12-2` | 1216 | MUST | adapter-observed | `AS-52/representative-authority-precedes-private-review` | authorization-server · sample. Other authority decisions and representative capacities are other instances of the same authority-first duty.<br>Checks authority-verification order in one ordinary completed approval. Other authority decisions and representative capacities need separate captures. | [representative-approval](#representative-approval) |
| `6.12-3` | 1218 | MUST | black-box-http | — | authorization-server · sample. Other public invalidities are other instances of the same error-binding duty.<br>No case measures it yet: it needs a protocol-validation control, before the declaration-dependent cases, that sends ordinary public-invalid detail grammar with valid client, redirect and resource setup and requires each supported binding's exact structured error. The AS-2 declaration cases do not stand in for it. | [private-entry-validation](#private-entry-validation) |
| `6.12-4` | 1218 | MUST | adapter-observed | `AS-52/unregistered-callback-is-never-a-redirect-destination` | authorization-server · sample. Entry points the deployment does not report are other instances of the same redirect duty.<br>Compares every response to a registered and an unregistered synthetic callback at each reported entry point. Entry points the deployment does not report are unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-5` | 1220 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · statement. Which validation steps read protected owner state, and when, is internal; the AS must state its validation order.<br>Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state. | [private-entry-validation](#private-entry-validation) |
| `6.12-6` | 1220 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · statement. Which steps run inside the owner's review is internal; the AS must state the step-to-review mapping.<br>Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state. | [private-entry-validation](#private-entry-validation) |
| `6.12-7` | 1220 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other unavailable sources and private declaration variants are other instances of the same no-malformed-error duty.<br>Covers a synthetic unavailable instance. Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request. | [private-entry-validation](#private-entry-validation) |
| `6.12-8` | 1222 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved`<br>`AS-54/private-ineligibility-looks-like-owner-decline`<br>`AS-2/undeclared-stream-refused`<br>`AS-2/undeclared-field-refused`<br>`AS-2/unrecognized-preset-refused`<br>`AS-2/nonexistent-field-refused` | authorization-server · sample. Other unapproved sources and privately accepted variants are other instances of the same no-leak duty.<br>Covers a synthetic unavailable instance, and a stream, field or preset the declaration lacks sent where acceptance is private (the AS-2 cases refuse entry-time invalid_authorization_details as a failure there). Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request. | [private-entry-validation](#private-entry-validation) |
| `6.12-9` | 1224 | MUST | adapter-observed | `AS-52/public-capability-decision-before-owner-entry` | authorization-server · sample. Other public capabilities and private states are other instances of the same independence duty.<br>Traces an early public capability decision while connection eligibility changes. Other public capabilities and private states remain unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-10` | 1224 | MUST | adapter-observed | `AS-52/public-capability-decision-before-owner-entry` | authorization-server · sample. Other response paths are other instances of the same no-derivation duty.<br>Checks the public decision and its dependencies in two private eligibility states. Other response paths remain unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-11` | 1224 | MUST | adapter-observed | `AS-52/request-naming-an-unaccepted-source-neither-retrieves-nor-accepts-it` | authorization-server · sample. Other request members that could name an authority are other instances of the same no-acceptance duty.<br>Compares the trust record and outbound retrieval audit before and after one request naming an unaccepted synthetic source. Other request members that could name an authority are unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-12` | 1226 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved` | authorization-server · sample. Omitted handles, other entry points and sources are other instances of the same unapproved-stream rule.<br>Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources. | [stream-eligibility-and-necessity](#stream-eligibility-and-necessity) |
| `6.12-13` | 1226 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved` | authorization-server · sample. Other entry points and sources are other instances of the same refusal duty.<br>Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources. | [stream-eligibility-and-necessity](#stream-eligibility-and-necessity) |
| `6.12-14` | 1226 | MUST | black-box-http | `AS-53/declining-required-stream-refuses-detail`<br>`AS-53/unmet-required-field-minimum-denies`<br>`AS-53/unmet-required-time-minimum-denies` | authorization-server · statement. The order of grant writes and credential issuance relative to the checks is internal; the AS must state its write and issuance order.<br>Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority. | [stream-eligibility-and-necessity](#stream-eligibility-and-necessity) |
| `6.12-15` | 1228 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · statement. Whether any authorization permits disclosing an eligibility explanation is policy; the AS must state any such authorization.<br>Covers the observed owner-only diagnostic and matched interactive refusal. Repeat for every supported cause and examine optional authorization to disclose. | [privacy-refusals](#privacy-refusals) |
| `6.12-16` | 1228 | MUST | black-box-http | `AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Representative-authority and other binding variants are other instances of the same access_denied mapping.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |
| `6.12-17` | 1228 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other causes and bindings are other instances of the same owner-decline-shape duty.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |
| `6.12-18` | 1228 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. Representative, pushed, noninteractive and stale variants are other instances of the same hold-until-done duty.<br>Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified. | [privacy-refusals](#privacy-refusals) |
| `6.12-19` | 1230 | MUST | black-box-http | `AS-32/client-result-contains-only-approved-inventory` | authorization-server · sample. Other result channels and markers are other instances of the same no-inventory rule.<br>Tests synthetic inventory markers in one initial OAuth result. Add distinct unapproved-source, stream and instance markers to each supported initial, refresh and companion result channel. | [privacy-refusals](#privacy-refusals) |
| `6.12-20` | 1230 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-32/client-result-contains-only-approved-inventory` | authorization-server · sample. Refresh, companion grants and other result channels are other instances of the same approved-result rule.<br>Covers a successful initial Core result after declining a stream. Refresh, companion grants and non-token result channels need separate captures. | [privacy-refusals](#privacy-refusals) |
| `6.12-21` | 1230 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. Other eligibility variants are other instances of the same hold-until-done duty.<br>Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified. | [privacy-refusals](#privacy-refusals) |
| `6.12-22` | 1232 | MUST | black-box-http | `AS-55/published-privacy-inventory-identifies-unobserved-paths`<br>`AS-52/private-review-finishes-before-client-denial`<br>`AS-52/pushed-request-captures-are-owner-independent`<br>`AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · statement. The list of supported entry points is known only to the implementer; the AS must state every entry point it supports.<br>Covers three specified entry-point forms. Inventory every other supported entry point and attach the synthetic owner and client traces or record it as unverified. | [private-entry-validation](#private-entry-validation) |
| `6.12-23` | 1232 | MUST | black-box-http | `AS-52/pushed-request-captures-are-owner-independent` | authorization-server · statement. When the target reads protected state along the pushed-request path is internal ordering; the AS must state where that read happens.<br>The receipt discloses no owner outcome. Correlate a normal pushed request with the later owner authentication and resolution trace to verify when the target read protected state. | [private-entry-validation](#private-entry-validation) |
| `6.12-24` | 1232 | MUST | black-box-http | `AS-52/pushed-request-captures-are-owner-independent` | authorization-server · distinct. Checking receipt fields for owner-approval claims is a separate exchange; inspect the extra fields of a PAR receipt for any approvability assertion.<br>Checks equivalence and no OAuth authorization outcome in two ordinary accepted receipts. Inspect additional response fields and any claimed owner eligibility semantics in the deployed binding. | [private-entry-validation](#private-entry-validation) |
| `6.12-25` | 1232 | MUST | black-box-http | `AS-52/pushed-request-captures-are-owner-independent` | authorization-server · distinct. Publicly invalid PAR requests must return the binding's documented errors, not an owner-interaction error; send invalid requests and compare.<br>Covers the valid public PAR receipt, with no owner-interaction error. Separately compare publicly invalid synthetic requests with the binding's documented error responses. | [private-entry-validation](#private-entry-validation) |
| `6.12-26` | 1234 | MUST | black-box-http | `AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Other noninteractive bindings are other instances of the same missing-interaction error duty.<br>Covers missing interaction in OIDC prompt=none, with an independently captured authenticated owner control. Other supported noninteractive bindings require their own captures. | [private-entry-validation](#private-entry-validation) |
| `6.12-27` | 1234 | MUST | black-box-http | `AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Further eligibility states are other instances of the same error-independence duty.<br>Compares status, body, callback, headers and transaction observations across two normal OIDC fixture eligibility states. | [private-entry-validation](#private-entry-validation) |
| `6.12-28` | 1234 | MUST | black-box-http | `AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Other identity hints and bindings are other instances of the same no-satisfaction duty.<br>Compares one OIDC login_hint without an owner session with an authenticated owner control. Repeat for other identity hints and supported bindings. | [private-entry-validation](#private-entry-validation) |
| `6.12-29` | 1236 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial`<br>`AS-52/pushed-request-captures-are-owner-independent`<br>`AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Other entry points and channels are other instances of the same equivalence duty.<br>Compares observable status, headers, redirect, captured body and transaction state when all three captures are supplied. Other entry points, raw wire size and systematic timing remain unverified. | [private-entry-validation](#private-entry-validation) |
| `6.12-30` | 1236 | MUST | review-only | — | Methodology review only. A reviewer assesses the deployment's independent timing measurement on isolated synthetic flows: matched variants, randomized order, clock and sample method, response boundaries, detection limit and measured paths. The finding states an explicit outcome and its partial scope. A few samples never establish that no timing difference exists. | [privacy-timing](#privacy-timing) |
| `6.12-31` | 1236 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other causes and bindings are other instances of the same post-review equivalence duty.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |
| `6.12-32` | 1238 | MUST | adapter-observed | `AS-52/private-review-finishes-before-client-denial` | authorization-server · statement. The first owner-specific resolution event is internal ordering; the AS must state where owner-specific eligibility is first resolved.<br>The existing fixture captures owner and client responses. Capture the first owner-specific resolution event and the earlier authorization boundary from a correlated execution trace. | [privacy-refusals](#privacy-refusals) |
| `6.12-33` | 1238 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · distinct. Changing eligibility after final review is staged and checking that the flow stays in review is a separate stale-check exchange.<br>An ineligibility result is observed during ordinary review. Change eligibility after the final review has been staged and capture the same ordering in the replacement flow. | [privacy-refusals](#privacy-refusals) |
| `6.12-34` | 1238 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline`<br>`AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. A stale explicit handle is another instance of the same no-exposure duty.<br>Compare the tested eligibility denial and owner decline, including the private explanation. Repeat with a stale explicit handle and inspect each client-visible result. | [privacy-refusals](#privacy-refusals) |

### AS-28 (authorization-server, MUST)

For each time-bounded stream, renders the exact bounds with their inclusive and exclusive meaning and the declared meaning of the field. Shows a relative label only when it has verified it for those bounds. Discloses that matched records can contain data from outside the bounds when the stream declares `consent_time_content_may_exceed: true`. For a `continuous` grant, discloses that the client can see records leave the window.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.6-5` | 877 | MUST | adapter-observed | `AS-28/period-review-explains-content-beyond-the-bound` | authorization-server · sample. Alternative wording and other period shapes are other instances of the same boundary disclosure.<br>Checks one whole-period date window for the exact inclusive start, exclusive end, matched day, and wider contents. Alternative language and other period shapes need review. | [consent-time-presentation](#consent-time-presentation) |
| `5.6-6` | 877 | MUST | adapter-observed | `AS-28/period-review-explains-content-beyond-the-bound` | authorization-server · sample. Other presentations of the same no-inside-only claim are other instances, judged by reading the wording.<br>The captured period review detects controlled claims that all contents are inside the dates. Other presentations and equivalent language need review. | [consent-time-presentation](#consent-time-presentation) |
| `5.6-8` | 881 | MAY | adapter-observed | `AS-28/instant-review-and-artifact-preserve-exact-boundaries` | authorization-server · statement. Whether a relative label is true against the AS clock is internal; the AS must state how it verifies relative labels.<br>Rejects tested relative labels for one fixed one-nanosecond window. Other wording and verification of a correct relative label against the AS clock need separate evidence. | — |
| `5.6-10` | 883 | MUST | adapter-observed | `AS-28/continuous-review-explains-fixed-start-and-movement` | authorization-server · sample. Other valid wording is another instance of the same fixed-start disclosure.<br>Checks a fixed start and inclusion of future arrivals on a captured since-only date window. Other valid wording needs review. | [consent-time-presentation](#consent-time-presentation) |
| `5.6-11` | 883 | MUST | adapter-observed | `AS-28/continuous-review-explains-fixed-start-and-movement` | authorization-server · sample. Other presentations of the same rolling-window claim are other instances.<br>The captured since-only review detects a controlled rolling-window claim. Other presentations and equivalent language need review. | [consent-time-presentation](#consent-time-presentation) |
| `5.6-12` | 884 | MUST | adapter-observed | `AS-28/period-review-explains-content-beyond-the-bound`<br>`AS-28/continuous-review-explains-fixed-start-and-movement` | authorization-server · sample. Other temporal formats and languages are other instances of the same movement disclosure.<br>Checks bounded and since-only date reviews describing changed record dates. Other temporal formats and alternate language need review. | [consent-time-presentation](#consent-time-presentation) |

### AS-29 (authorization-server, MUST)

Gives each client pairwise identifiers: `subject.id`, `grantors[].id`, instance handles, and any ID Token `sub` differ between clients for the same subject, grantor, or instance. They stay the same for one client, are never reassigned, and cannot be reversed by a client. Sets ID Token `sub` to the authenticated person's identifier, which is a grantor's identifier when a representative authenticates. Uses a globally resolvable `subject.id` only when the owner explicitly chooses to disclose it to that client, and binds that identifier and the client into the final approval artifact and retained consent evidence. Returns an internal subject identifier and `pdpp_instance_bindings` only to the RS.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.4-1` | 1429 | MUST | black-box-http | `AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope` | authorization-server · distinct. The two clients receive different subject and instance identifiers, but the representative grantor identifier is unchecked.<br>Checks repeated consent and two independent sectors for one synthetic subject and instance scope. Grantor IDs, reassignment to other subjects, and all response channels remain unobserved. | [pairwise-identity](#pairwise-identity) |

### AS-30 (authorization-server, MUST)

Resolves each request as Request resolution defines before final approval. Treats requested instances, resources, time bounds, and the field ceiling as upper limits, never narrows below schema-required fields, and adds nothing to compensate for a refused selection. Checks required streams and each retained stream's `minimum` before issuing a grant or client token. Reports an unmet minimum on a required stream as `access_denied` and a malformed `minimum` as `invalid_authorization_details`.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.13-1` | 1244 | MUST | black-box-http | `AS-4/wildcard-fields-expanded-before-issuance`<br>`AS-4/wildcard-stream-name-expanded-before-issuance` | authorization-server · statement. The order in which the AS expands presets and applies owner choices is internal; the AS must state its operation order.<br>Review observes preset, view and wildcard expansion before taking a choice in the exercised paths. The internal order and instance and resource resolution remain unobserved. | [retained-selection-expansion-at-review](#retained-selection-expansion-at-review) |
| `6.13-2` | 1244 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Preset, view and representative outcomes are other instances of the same explicit-constraint rule.<br>Exercises explicit stream, temporal, purpose and retention constraints for a normal synthetic client. Preset, view, representative, and processing-permission outcomes are separate variants. | [owner-ceiling-and-choices](#owner-ceiling-and-choices) |
| `6.13-3` | 1244 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Other request variants are other instances of the same identity-preservation rule.<br>Exercises explicit stream, temporal, purpose and retention constraints for a normal synthetic client. Preset, view, representative, and processing-permission outcomes are separate variants. | [owner-ceiling-and-choices](#owner-ceiling-and-choices) |
| `6.14-1` | 1248 | MUST | black-box-http | `AS-53/minimum-validates-field-members-and-ceiling`<br>`AS-53/unmet-required-field-minimum-denies` | authorization-server · sample. The internal operation order is not observed; its effects are: the ceiling bounds the minimum, and an owner narrowing below the minimum is checked against it.<br>Tests the effective ceiling on a minimum and an owner narrowing of a non-required field below that minimum. The internal operation order of expansion, floor inclusion, choices and minimum checks is not directly observed. | [owner-ceiling-and-choices](#owner-ceiling-and-choices) |
| `6.14-2` | 1248 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Multi-instance, resource, view and wildcard narrowing are other instances of the same limits rule.<br>Checks the exact narrowed fields, time bounds and sole eligible handle. Exercise multi-instance and resource narrowing, views and wildcards in separate fixtures. | [owner-ceiling-and-choices](#owner-ceiling-and-choices) |
| `6.14-3` | 1250 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Other narrowing and issuance paths are other instances of the same single-set rule.<br>Checks the exact narrowed fields, time bounds and sole eligible handle. Exercise multi-instance and resource narrowing, views and wildcards in separate fixtures. | [reviewed-required-fields](#reviewed-required-fields) |
| `6.14-4` | 1250 | MUST | black-box-http | `AS-53/declining-all-optional-streams-denies`<br>`AS-53/empty-stream-permission-minimum` | authorization-server · sample. Other required-property and minimum combinations are other instances of the same no-inference rule.<br>Checks that a schema-required field does not make its stream compulsory. Other required property and client minimum combinations need separate evidence. | [reviewed-required-fields](#reviewed-required-fields) |
| `6.14-5` | 1250 | MUST | black-box-http | `AS-53/declining-required-stream-refuses-detail`<br>`AS-53/required-ineligible-stream-denies-and-optional-is-unapproved` | — | — |
| `6.14-6` | 1252 | MUST | black-box-http | `AS-53/declining-all-optional-streams-denies` | — | — |
| `6.14-7` | 1252 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-53/declining-required-stream-refuses-detail` | authorization-server · sample. Explicit instance and resource lists are other instances of the same no-substitution rule.<br>Checks no fields, streams, instance, source or resources are substituted in the issued example. Repeat with explicit instance and resource lists. | [stream-eligibility-and-necessity](#stream-eligibility-and-necessity) |
| `6.14-8` | 1254 | MUST | adapter-observed | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence`<br>`AS-53/optional-preview-choice-is-absent-from-final-approval` | authorization-server · sample. Presets, views, representatives and processing permissions are other instances of the same disclosure-before-approval rule.<br>Checks explicit scope and commitments, including removal of a declined stream between the choices and final review. Presets, views, representatives, and processing permissions need separate evidence. | [owner-ceiling-and-choices](#owner-ceiling-and-choices) |
| `6.14-9` | 1254 | MUST | adapter-observed | `AS-53/optional-preview-choice-is-absent-from-final-approval` | authorization-server · sample. Localized review and other consent layouts are other instances of the same not-compulsory rule.<br>Checks controlled English labels for an optional stream whose schema has a required field. Inspect alternative wording, implicit choices, localized review, and other consent layouts. | [owner-ceiling-and-choices](#owner-ceiling-and-choices) |
| `6.15-1` | 1258 | MUST | black-box-http | `AS-53/minimum-validates-field-members-and-ceiling` | — | — |
| `6.15-2` | 1258 | MUST | black-box-http | `AS-53/minimum-validates-field-members-and-ceiling` | — | — |
| `6.15-3` | 1258 | MUST | black-box-http | `AS-53/minimum-validates-field-members-and-ceiling` | — | — |
| `6.15-4` | 1260 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-53/unmet-required-field-minimum-denies`<br>`AS-53/unmet-required-time-minimum-denies` | authorization-server · sample. Unbounded, fractional and multi-stream minima are other instances of the same inclusion rule.<br>Covers one field minimum and a finite date window. Repeat for unbounded requests, fractional instant windows, and multi-stream choices. | [authorization-minima](#authorization-minima) |
| `6.15-5` | 1260 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. The no-explicit-minimum case is another instance of the same non-substitution rule.<br>Distinguishes the authorized client's named minimum from the retained schema floor in one resolved row. Repeat with no explicit minimum and inspect the recorded minimum inputs. | [authorization-minima](#authorization-minima) |
| `6.15-6` | 1262 | MUST | black-box-http | `AS-53/minimum-validates-time-window-and-capability` | — | — |
| `6.15-7` | 1262 | MUST | black-box-http | `AS-53/minimum-validates-time-window-and-capability` | authorization-server · sample. Date-time grammar and private capability variants are other instances of the same type rule.<br>Exercises date minimum errors against a retained date consent_time_field, including a date-time range and date-time minimum on it, which only the declaration makes wrong, beside a valid date-bounded request. Under per-owner declaration acceptance that variant fails only on a client-visible refusal beside its accepted control or a grant issued in review; otherwise it is Not verified, because the suite does not establish the privacy equivalence of Core 1216, 1228 and 1232. A stream with no consent_time_field is a different duty (6.15-9). Run the corresponding date-time minimum grammar and private declaration capability variants separately. | [authorization-minima](#authorization-minima) |
| `6.15-8` | 1262 | MUST | black-box-http | `AS-53/minimum-validates-time-window-and-capability` | — | — |
| `6.15-9` | 1262 | MUST | black-box-http | `AS-53/minimum-validates-time-window-and-capability`<br>`AS-53/minimum-time-window-requires-declared-time-field` | authorization-server · sample. Private capability variants are other instances of the same window rule.<br>Exercises date minimum errors and an untimed stream. Run the corresponding date-time minimum grammar and private declaration capability variants separately. | [authorization-minima](#authorization-minima) |
| `6.15-10` | 1262 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-53/unmet-required-field-minimum-denies`<br>`AS-53/unmet-required-time-minimum-denies` | authorization-server · sample. Unbounded, fractional and multi-stream windows are other instances of the same containment rule.<br>Covers one field minimum and a finite date window. Repeat for unbounded requests, fractional instant windows, and multi-stream choices. | [authorization-minima](#authorization-minima) |
| `6.15-11` | 1266 | MUST | black-box-http | `AS-53/unmet-required-field-minimum-denies`<br>`AS-53/unmet-required-time-minimum-denies` | — | — |
| `6.15-12` | 1266 | MUST | black-box-http | `AS-53/unmet-required-field-minimum-denies`<br>`AS-53/unmet-required-time-minimum-denies` | — | — |
| `6.15-13` | 1266 | MUST | adapter-observed | `AS-30/minimum-refusal-withholds-private-identifiers` | authorization-server · sample. Indirect existence descriptions are a judgment on the same error-wording duty.<br>Compares OAuth error descriptions with four private fixture identifiers. Indirect descriptions of existence still need review. | [privacy-refusals](#privacy-refusals) |
| `6.15-14` | 1268 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum` | — | — |
| `6.15-16` | 1270 | MUST | black-box-http | `AS-53/minimum-validates-field-members-and-ceiling`<br>`AS-53/minimum-validates-time-window-and-capability`<br>`AS-53/unmet-required-field-minimum-denies` | — | — |
| `6.15-17` | 1270 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial`<br>`AS-53/unmet-required-field-minimum-denies` | authorization-server · sample. Other minimum checks (time window, capability) are other instances of applying the privacy boundary to a check.<br>Covers public minimum syntax and separate authenticated ineligibility. Use a privately accepted declaration whose minimum cannot be met to observe this combined path. | [authorization-minima](#authorization-minima) |
| `6.15-18` | 1270 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum` | authorization-server · statement. Whether the minimum decision reads completeness or collection status is internal; the AS must state the inputs its decision reads.<br>The tested empty stream still issues the allowed minimum. Review the decision trace for independence from collection status and completeness, and compare those fixture states separately. | [authorization-minima](#authorization-minima) |
| `6.15-19` | 1262 | MUST | black-box-http | `AS-53/instant-minimum-keeps-exact-window` | authorization-server · statement. How the AS stores and reads back a minimum bound unchanged is internal; the AS must state its storage of bounds.<br>Checks a matched exact approval and refusal one nanosecond inside either bound of a required stream. Other date-time forms, calendar windows and optional minima remain unobserved. Verify lexical preservation with an independent read of the retained minimum. | [exact-authorization-minimum-bounds](#exact-authorization-minimum-bounds) |
| `6.16-1` | 1274 | MUST | black-box-http | `AS-45/owner-narrowing-does-not-accept-new-recipient-terms` | authorization-server · sample. Purpose-change and standing-term variants are other instances of the same no-acceptance rule.<br>Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review. | [recipient-authority](#recipient-authority) |
| `6.16-2` | 1274 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Standing terms and conflicting request terms are other instances of the same resolution rule.<br>Uses recipient terms from the current request and observes final review. Repeat with independently authorized, versioned standing terms and conflicting request terms. | [recipient-authority](#recipient-authority) |
| `6.16-3` | 1274 | MUST | adapter-observed | `AS-45/retained-versioned-recipient-terms` | authorization-server · sample. Other acceptance and persistence paths are other instances of the same version-retention rule.<br>Reads the terms identity and version retained for one approved selection. Other acceptance and persistence paths need separate captures. | [recipient-authority](#recipient-authority) |
| `6.16-4` | 1276 | MUST | black-box-http | `AS-45/owner-narrowing-does-not-accept-new-recipient-terms` | authorization-server · sample. Other capability and standing-term variants are other instances of the same no-acceptance rule.<br>Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review. | [recipient-authority](#recipient-authority) |
| `6.16-5` | 1276 | MUST | black-box-http | `AS-45/owner-narrowing-does-not-accept-new-recipient-terms` | authorization-server · sample. Other conditions and standing terms are other instances of the same refuse-or-accept rule.<br>Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review. | [recipient-authority](#recipient-authority) |
| `6.16-6` | 1278 | MUST | adapter-observed | `AS-45/unrepresented-owner-condition-is-not-a-core-term` | authorization-server · sample. Other conditions and representations are other instances of the same not-a-constraint rule.<br>Observes refusal or the Core constraints rendered for one synthetic owner condition. Other conditions and representations remain unobserved. | [recipient-authority](#recipient-authority) |
| `6.16-7` | 1278 | MUST | review-only | — | For each supported companion that adds recipient terms, trace a synthetic term from its documented representation through recipient acceptance, final review, and the resulting grant or evidence. | [recipient-companion-terms](#recipient-companion-terms) |
| `6.16-8` | 1280 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum` | authorization-server · sample. Single-use and other changes are other instances of the same access-mode rule.<br>Checks continuous access on data narrowing. Repeat with single_use and the same client, policy and data changes. | [recipient-authority](#recipient-authority) |
| `6.16-9` | 1282 | MUST | adapter-observed | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. The standing purpose and the presentation path are other instances of the same purpose-review rule.<br>The mapped case reads the actual final review for a synthetic explicit purpose. Exercise a resolved standing purpose and the Appendix A presentation path separately. | [recipient-reviewed-terms](#recipient-reviewed-terms) |
| `6.16-10` | 1282 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum` | — | — |
| `6.16-11` | 1282 | MUST | adapter-observed | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Standing retention and expiry actions are other instances of the same retention-review rule.<br>The mapped case reads the actual final review for one explicit retention term. Exercise versioned standing retention and both expiry actions separately. | [recipient-reviewed-terms](#recipient-reviewed-terms) |
| `6.16-12` | 1282 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum` | — | — |
| `6.16-13` | 1282 | MUST | adapter-observed | `AS-45/grant-carries-reviewed-expiry` | authorization-server · sample. Other expiry policies are other instances of the same grant-expiry rule.<br>Compares one configured expiry with the final review, approval artifact, revision, retained consent, and issued grant. Other expiry policies need separate evidence. | [recipient-reviewed-terms](#recipient-reviewed-terms) |
| `6.16-14` | 1282 | MUST | adapter-observed | `AS-36/processing-approval` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.16-15` | 1284 | MUST | adapter-observed | `AS-56/final-review-states-no-independent-recipient-disclosure-authority` | authorization-server · sample. Other wording and languages are judged by reading; the same restriction duty applies.<br>Checks the initial final review for the restriction using the deployer's tested wording in one language. Other wording and languages go to human review. | [onward-and-held-data-review](#onward-and-held-data-review) |
| `6.16-16` | 1284 | MUST | adapter-observed | `AS-45/final-review-distinguishes-processors-from-independent-recipients` | authorization-server · sample. Other wording and languages are judged by reading; the same distinction duty applies.<br>Checks whether tested wording in the initial final review conveys both the independent-recipient restriction and processing on the client's behalf. Other wording and languages go to human review. | [onward-and-held-data-review](#onward-and-held-data-review) |
| `6.16-17` | 1284 | MUST | adapter-observed | `AS-56/final-review-does-not-call-the-client-duty-technical-prevention` | authorization-server · sample. Untested wording and languages are judged by reading; the same no-technical-prevention duty applies.<br>Checks full tested statements in the initial review and any locally captured explanation in one language. Review untested wording, other languages and uncaptured explanations by hand. | [onward-and-held-data-review](#onward-and-held-data-review) |
| `6.16-18` | 1286 | MUST | adapter-observed | `AS-45/final-review-shows-held-data-statements-with-and-without-retention` | authorization-server · statement. Client reconciliation and deletion behaviour after the grant ends is internal; the AS and client must state their deletion controls and reconciliation rules.<br>Compares tested held-data wording across the initial review and any explanation opened locally before approval. The captured retention terms determine which statements apply. Human review covers unobserved terms, facets that depend on uncaptured explanations, alternate wording and languages, deletion controls whose availability is unknown, and grants with processing permissions. | [onward-and-held-data-review](#onward-and-held-data-review) |
| `6.16-19` | 1301 | MUST | black-box-http | `AS-53/declining-required-stream-refuses-detail`<br>`AS-53/unmet-required-field-minimum-denies`<br>`AS-53/unmet-required-time-minimum-denies` | authorization-server · statement. The order of checks relative to credential issuance is internal; the AS must state its write and issuance order.<br>Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority. | [owner-ceiling-and-choices](#owner-ceiling-and-choices) |
| `6.16-20` | 1301 | MUST | adapter-observed | `AS-30/unresolved-choices-cannot-issue-a-wider-field-grant` | authorization-server · sample. Other temporary scope expansions are other instances of the same no-overbroad-grant rule.<br>Checks issuance history for a field later removed by its owner. Other temporary scope expansion needs separate evidence. | [owner-ceiling-and-choices](#owner-ceiling-and-choices) |

### AS-31 (authorization-server, MUST)

Resolves purpose and retention only from the current request or recipient-authorized standing terms, and retains the evidence identifying those terms with the consent evidence. Rejects a `retention.max_duration` that is not in the form `PnD`. Discloses during owner review that envelope identifiers are part of every disclosed record.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.16-2` | 1274 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Standing terms and conflicting request terms are other instances of the same resolution rule.<br>Uses recipient terms from the current request and observes final review. Repeat with independently authorized, versioned standing terms and conflicting request terms. | [recipient-authority](#recipient-authority) |
| `7.24-2` | 1847 | MUST | black-box-http | `AS-31/retention-selection-rejects-non-day-duration` | authorization-server · sample. A valid whole-day duration accepted and invalid forms refused are judged; the normalized stored value is another instance of the same form rule.<br>A valid positive whole-day duration is accepted and representative invalid forms are refused at authorization. Any normalized value retained in the issued grant is outside this request case. | [retention-format](#retention-format) |
| `7.24-3` | 1847 | MUST | black-box-http | `AS-31/retention-selection-rejects-non-day-duration` | — | — |

### AS-32 (authorization-server, MUST)

Returns one `{ type, grant }` element per covered grant in every token response that issues a client access token, including refresh responses, as Client-visible authorization result defines. Returns the same element shape in introspection.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.2-5` | 1407 | MUST | black-box-http | `AS-32/token-response-required-fields-agree-with-authenticated-rs`<br>`AS-9/separated-core-client-context-carries-approved-bindings` | authorization-server · sample. Same required_fields in client and RS grants is judged; other bindings and fixtures are more instances.<br>Core 1407 asks only that the client grant and the authenticated RS grant carry the same required_fields; it does not ask for a changeable declaration. Compares the two directly at issuance. The same grant after an independent declaration change (AS-51/separated-context-keeps-floor-after-declaration-change) is not required by this sentence and is not mapped here. Other bindings, optional or empty scope fixture variants, and co-located enforcement remain separate. | [reviewed-required-fields](#reviewed-required-fields) |
| `7.3-1` | 1415 | MUST | black-box-http | `AS-32/token-response-element-count`<br>`AS-32/refresh-result-preserves-immutable-grant`<br>`AS-32/package-token-result-contains-distinct-immutable-grants`<br>`AS-32/package-refresh-preserves-distinct-immutable-grants`<br>`AS-32/wildcard-token-response-carries-one-result` | authorization-server · sample. One authorization_details element per grant is judged on initial, refresh and a two-child package; other issuance paths are more instances.<br>Counts complete results on Core code issuance, ordinary refresh and a two-child companion package. Other supported issuance and companion paths remain unobserved. The wildcard trial also counts the result for a single wildcard field selection. | [oauth-grant-delivery](#oauth-grant-delivery) |
| `7.3-2` | 1415 | MUST | black-box-http | `AS-32/token-response-carries-granted-authorization-details`<br>`AS-32/refresh-result-preserves-immutable-grant`<br>`AS-32/package-token-result-contains-distinct-immutable-grants`<br>`AS-32/package-refresh-preserves-distinct-immutable-grants`<br>`AS-32/wildcard-token-grant-preserves-approved-fields` | authorization-server · sample. Element type and complete grant are judged; profile-defined terms and other paths are more instances.<br>Checks the grant shape and complete comparison with observed issued grant facts across refresh and a companion package. Profile-defined terms and other supported issuance paths remain unobserved. The wildcard trial compares fields with the unnarrowed owner review. | [oauth-grant-delivery](#oauth-grant-delivery) |
| `7.3-3` | 1415 | MUST | black-box-http | `AS-32/token-response-carries-granted-authorization-details`<br>`AS-32/refresh-result-preserves-immutable-grant`<br>`AS-32/package-token-result-contains-distinct-immutable-grants`<br>`AS-32/package-refresh-preserves-distinct-immutable-grants` | authorization-server · sample. Rejecting lossy summaries is judged; other issuance paths are more instances.<br>Rejects observed lossy summaries or changed grants in ordinary refresh and companion issuance. Other issuance and profile-defined result paths remain unobserved. | [oauth-grant-delivery](#oauth-grant-delivery) |
| `7.3-4` | 1417 | MUST | black-box-http | `AS-32/token-response-carries-granted-authorization-details`<br>`AS-32/refresh-result-preserves-immutable-grant`<br>`AS-32/package-token-result-contains-distinct-immutable-grants`<br>`AS-32/package-refresh-preserves-distinct-immutable-grants` | authorization-server · distinct. Equality of the observed grants leaves separately required processing-permission and temporal result members unchecked.<br>Compares all observed immutable facts and independently scoped package fields, instances and resources. Terms absent from the issued grants, such as processing or selected temporal constraints, remain unverified. | [oauth-grant-delivery](#oauth-grant-delivery) |
| `7.3-5` | 1417 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-32/client-result-contains-only-approved-inventory` | authorization-server · sample. Omitted optional streams absent from the initial token result are judged; refresh and companion channels are more instances.<br>Covers a successful initial Core result after declining a stream. Refresh, companion grants and non-token result channels need separate captures. | [oauth-grant-delivery](#oauth-grant-delivery) |
| `7.3-7` | 1419 | MUST | client-capture | `CL-13/authorization-is-not-inferred-from-token-syntax` | client · sample. Other inference sources repeat the same no-inference duty.<br>Observes a token shaped like a claim set naming an extra stream, with the result omitting it. An MCP tool listing, other token shapes and the original request as inference sources remain unobserved. | [client-grant-result](#client-grant-result) |
| `7.3-9` | 1421 | MUST | black-box-http | `AS-32/package-token-result-contains-distinct-immutable-grants`<br>`AS-32/package-refresh-preserves-distinct-immutable-grants` | authorization-server · sample. Every covered grant as a separate element is judged for one package; other companion bindings are more instances.<br>Both issue and refresh paths exercise a two-child package. Other supported companion bindings remain unobserved. | [multi-grant-delivery](#multi-grant-delivery) |
| `7.3-10` | 1421 | MUST | black-box-http | `AS-32/package-token-result-contains-distinct-immutable-grants`<br>`AS-32/package-refresh-preserves-distinct-immutable-grants` | authorization-server · sample. Disjoint scopes across package grants are judged; other companion bindings are more instances.<br>Both package exchanges preserve disjoint field, instance and resource scopes. Additional supported companion bindings remain unobserved. | [multi-grant-delivery](#multi-grant-delivery) |
| `7.3-11` | 1421 | MUST | adapter-observed | Profile publisher: `child-source-client-association` | The separate publisher check compares two normal child dispatches to their frozen source, client and resource associations. Other child sets and bindings require their own evidence. | [multi-grant-delivery](#multi-grant-delivery) |
| `7.3-12` | 1423 | MUST | black-box-http | `AS-32/token-response-agrees-with-authenticated-rs`<br>`AS-32/refresh-result-preserves-immutable-grant`<br>`AS-32/package-refresh-preserves-distinct-immutable-grants` | authorization-server · sample. Same resolved facts to client and RS are judged after refresh and package refresh; other paths are more instances.<br>Compares the original facts with authenticated introspection after ordinary refresh and the exercised package refresh. Other companion or initial issuance paths remain unobserved. | [oauth-grant-delivery](#oauth-grant-delivery) |
| `7.3-13` | 1423 | MUST | adapter-observed | `AS-32/grant-result-is-delivered-only-through-the-authenticated-exchange` | authorization-server · sample. Result delivery only through the authenticated exchange is judged on one code flow; other channels are more instances.<br>Compares one ordinary result trace, its callback, and a fresh code redeemed without the client's proof. Other delivery channels and client kinds are unobserved. | [oauth-grant-delivery](#oauth-grant-delivery) |
| `7.3-14` | 1425 | MUST | black-box-http | `AS-32/client-result-contains-only-approved-inventory` | authorization-server · sample. Approved-inventory-only results are judged for one initial result; refresh and companion channels are more instances.<br>Tests synthetic inventory markers in one initial OAuth result. Add distinct unapproved-source, stream and instance markers to each supported initial, refresh and companion result channel. | [oauth-grant-delivery](#oauth-grant-delivery) |
| `8.3-9` | 2008 | MUST | black-box-http | `AS-3/resolved-grant-matches-observable-schema-fields`<br>`AS-9/separated-core-client-context-carries-approved-bindings`<br>`AS-51/separated-context-keeps-floor-after-declaration-change` | authorization-server · sample. required_fields in the Core grant is judged; other bindings and fixture variants are more instances.<br>Checks initial separated Core issuance and the same grant after an independent declaration change. Other bindings, optional or empty scope fixture variants, and co-located enforcement remain separate. | [required-field-introspection](#required-field-introspection) |

### AS-33 (authorization-server, MUST)

Advertises `https://pdpp.dev/data-access` and `https://pdpp.dev/grant-lifecycle` in `authorization_details_types_supported` and rejects unknown detail types, and a detail that carries a member it does not define.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.4-1` | 2022 | MUST | black-box-http | `AS-33/advertised-issuer-metadata-identifies-core-detail-types` | authorization-server · sample. Advertising the Core detail type is judged for one issuer; other issuers are more instances.<br>Checks one explicitly linked Core issuer at its canonical public metadata path. Other configured issuers and advertised detail combinations remain separate. | [as-introspection-and-discovery](#as-introspection-and-discovery) |

### AS-34 (authorization-server, MUST)

Chooses one version of each language-map display value it renders by the procedure in Display language. Does not reject a request solely because a requested language is unsupported. Binds the identity, exact string, and any chosen language tag of each declaration display value shown on final review into the final approval artifact, the review revision or digest, and retained consent evidence. Records display text from an earlier consent step as Section 7 requires.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.5-1` | 1073 | MUST | black-box-http | — | Exercises one otherwise valid authorization request whose only requested language is unsupported. Other authorization entry points are unobserved. | [consent-language](#consent-language) |
| `6.5-2` | 1075 | SHOULD | black-box-http | — | — | — |
| `6.5-3` | 1077 | MUST | black-box-http | `AS-34/localized-consent-selects-owner-request-or-default-language` | authorization-server · sample. Other declaration members and malformed tag shapes are other instances of the same lookup rule.<br>Observes an owner preference (dropped when the target declares it keeps none), ordered regional lookup, one malformed request tag and case-insensitive fallback for one declaration label. Other declaration members and malformed tag shapes are unobserved. | [consent-language](#consent-language) |
| `6.5-4` | 1083 | SHOULD | black-box-http | — | — | — |
| `6.5-5` | 1083 | SHOULD | black-box-http | — | — | — |
| `7.2-11` | 1411 | MUST | black-box-http | `AS-34/chosen-declaration-label-bound-and-retained` | authorization-server · sample. One localized label bound to its shown value is judged; other declaration fields are more instances.<br>Compares one localized declaration label rendered to the owner with the value read from the artifact and revision input. Other declaration fields are unobserved. | [grant-review-binding](#grant-review-binding) |
| `7.2-12` | 1411 | MUST | black-box-http | `AS-34/chosen-declaration-label-bound-and-retained` | authorization-server · sample. Binding the chosen language tag is judged; other language maps are more instances.<br>Compares a localized label and its chosen language with the artifact and revision input. Other language maps are unobserved. | [grant-review-binding](#grant-review-binding) |
| `7.2-14` | 1411 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence`<br>`AS-34/chosen-declaration-label-bound-and-retained`<br>`AS-28/instant-review-and-artifact-preserve-exact-boundaries` | authorization-server · statement. The implementer must state where consent evidence keeps each binding (localized label, earlier-step text, rendered claims, profile terms).<br>Checks one localized label and one ordinary narrowed disclosure. Review earlier-step text, rendered claims and optional profile terms separately. | [grant-review-binding](#grant-review-binding) |

### AS-35 (authorization-server, SHOULD)

SHOULD give every client access token a finite expiration and SHOULD issue it from a refresh-token family for a `continuous` grant, which allows renewal without re-consent while the family remains valid.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.8-5` | 1484 | SHOULD | black-box-http | `AS-35/continuous-access-token-has-a-finite-expiration`<br>`AS-35/continuous-grant-token-is-issued-from-a-refresh-family` | authorization-server · sample. Finite expiration and a refresh family for one continuous grant are judged; other grants are more instances.<br>Both halves are recommendations. An absent expiration or refresh token is reported as advisory, never as a failure, and a refresh credential is never required where the AS issues none. Observes one continuous grant exchange and its first refreshed token. | — |

### AS-36 (authorization-server, MUST)

For a detail that carries a processing permission, requires a distinct affirmative owner selection, never preselects it, and never makes another detail depend on it. Renders each permission as a labeled term distinct from the purpose. Requires a non-empty `purpose_description` on an AI training detail. Issues the grant with its exact permission set or not at all, and never adds a permission to a detail that did not request it. Binds that set into final owner review, the review revision, retained consent evidence, the grant, token results, and introspection, and requires a new review when the set changes after review. Includes a reviewed `expires_at` in every training grant. On the approval surface for an AI training detail, makes the statements and avoids the claims that AI training consent lists.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.10-1` | 1172 | MUST | client-capture | `CL-18/training-request-description` | client · distinct. The wire case checks non-emptiness but does not check whether the description identifies the model, functions and service or recipient.<br>A received description establishes the wire field. Review whether the text identifies the model type, functions and service or recipient. | [training-description-meaning](#training-description-meaning) |
| `6.10-2` | 1172 | MUST | black-box-http | `AS-36/training-consent-expiry` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.10-3` | 1172 | MUST | adapter-observed | `AS-36/training-consent-expiry` | authorization-server · sample. Label wording in the owner's language is a judgment on a covered labeling duty.<br>The captured label is bound to the training term. Review its wording in the owner's language. | [training-owner-terms](#training-owner-terms) |
| `6.10-4` | 1172 | MUST | adapter-observed | `AS-36/training-consent-expiry` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.10-5` | 1172 | MUST | black-box-http | `AS-36/training-consent-expiry` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.10-6` | 1172 | MUST | adapter-observed | `AS-36/training-consent-expiry` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.10-7` | 1174 | MUST | review-only | — | The obligation governs what the authorization server shows or retains during owner review, which the black-box adapter cannot observe. | [training-owner-terms-review](#training-owner-terms-review) |
| `6.10-8` | 1174 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [training-owner-terms-review](#training-owner-terms-review) |
| `6.10-9` | 1174 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [training-owner-terms-review](#training-owner-terms-review) |
| `6.10-10` | 1174 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [training-owner-terms-review](#training-owner-terms-review) |

### AS-37 (authorization-server, MUST)

When it supports a processing permission, keeps read access and processing authority distinct as Read access and processing authority defines. Issues no further processing authority after grant revocation or grant expiry. When the grant has `expires_at`, issues no processing authority that outlasts it. Never lets a processing credential confer read access. Does not treat read-window closure, access-token expiry, or refresh-token replay detection alone as ending processing authority or prohibiting its renewal.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.9-1` | 1492 | MUST | adapter-observed | `AS-37/processing-issuance` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.9-2` | 1493 | MUST | adapter-observed | `AS-37/processing-issuance` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.9-3` | 1495 | MUST | adapter-observed | `AS-37/processing-issuance` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.9-4` | 1495 | MUST | black-box-http | `AS-37/processing-issuance` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |

### AS-38 (authorization-server, MUST)

Its operator does not use owner data held in the AS role for AI training, except under a training grant issued to it as a client.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.9-6` | 1164 | MUST | review-only | — | An operator's own use of the data it holds in its AS or RS role is an attestation. No request, adapter fixture or client capture can show that no training job reads that data, so the suite offers no case and never reports a pass. Reproduce the review with the operator-training-use procedure: inventory training jobs and their inputs, trace a seeded synthetic dataset, and compare each use with a training grant issued to the operator as a client. | [training-operator-use](#training-operator-use) |

### AS-39 (authorization-server, MUST)

Provides the grant lifecycle operation and advertises `pdpp_grant_lifecycle_endpoint`, as Grant lifecycle operation defines. For queries, accepts any token it issued to the client that covers the grant, whether active, expired, superseded, or revoked. Requires current client authentication for writes. Returns indistinguishable `invalid_grant` entries for unknown, foreign, and uncovered grants. Stores token digests, not tokens, and can disable any token it issued for lifecycle use. Admits at least one query per grant per retry interval from each client. Records a client-conveyed `delete` as that client's `received` report only when the request reports the client's first receipt time.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.18-30` | 1654 | MUST | client-capture | `AS-43/D5-deletion-date-only-after-authenticated-receipt`<br>`AS-25/P4-family-delete-without-owner-receipt-date`<br>`AS-39/D5-conveyed-delete-without-receipt-date` | — | — |
| `7.21-1` | 1688 | MUST | black-box-http | `AS-39/D2-expired-token-and-indistinguishable-grant-errors` | authorization-server · sample. The lifecycle endpoint is judged for a public client; other authentication modes are more instances.<br>One public-client query and write refusal are exercised. Other authentication modes and operation shapes remain unverified. | [lifecycle-discovery-and-shape](#lifecycle-discovery-and-shape) |
| `7.21-2` | 1692 | MUST | black-box-http | `AS-39/D2-expired-token-and-indistinguishable-grant-errors`<br>`AS-39/advertises-valid-lifecycle-endpoint` | — | — |
| `7.21-3` | 1698 | MUST | client-capture | `CL-21/observed-client-names-grants-as-lifecycle-requires` | client · sample. Other grants and requests repeat the same send-once duty.<br>The client's own capture of public-client lifecycle requests is checked for one grant_id. A client that sent none stays unverified. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-discovery-and-shape](#lifecycle-discovery-and-shape) |
| `7.21-4` | 1709 | MUST | black-box-http | `CL-21/observed-client-names-grants-as-lifecycle-requires` | client · sample. Other writes repeat the same name-one-grant duty.<br>Corrected to the client role: the clause states what a write names, and the AS's refusal of a malformed request is 7.21-5. Only writes the client captured are judged. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-discovery-and-shape](#lifecycle-discovery-and-shape) |
| `7.21-5` | 1709 | MUST | black-box-http | `AS-39/D2d-observed-malformed-requests-are-rejected-with-invalid-request`<br>`7.21-5/lifecycle-malformed-requests-get-invalid-request` | authorization-server · sample. The 400 invalid_request refusals are judged from operator records; other malformed conditions are more instances of the same refusal.<br>Refusals recorded for a malformed request, a missing grant_id, instruction_id, reported_at or retained_until, an unknown report, disposition or token_type_hint value, and a request carrying both report and pdpp_disposition must each be HTTP 400 invalid_request. A missing token is not judged. The 7.21-25 date checks stay with their own case. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-discovery-and-shape](#lifecycle-discovery-and-shape) |
| `7.21-6` | 1713 | MUST | black-box-http | `AS-39/D2-expired-token-and-indistinguishable-grant-errors`<br>`AS-43/D5-deletion-date-only-after-authenticated-receipt`<br>`AS-20/P8-refresh-replay-preserves-held-data-state` | authorization-server · sample. Acceptance of expired, revoked and superseded tokens is judged; other binding variants are more instances.<br>Expired and revoked access tokens and a superseded refresh token are exercised. Other token/proof binding variants remain unverified. | [lifecycle-token-eligibility](#lifecycle-token-eligibility) |
| `7.21-7` | 1713 | MUST | client-capture | `CL-21/observed-client-authentication-and-assertions` | client · statement. The client must state the secret and key material it uses for the authentication method.<br>Compares the authentication method name the confidential client used with its registered token-endpoint method. Secrets, assertion signatures and key material are not observable. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-token-eligibility](#lifecycle-token-eligibility) |
| `7.21-8` | 1713 | MUST | adapter-observed | `AS-39/D2b-observed-dpop-proof-binding-refusals`<br>`CL-21/observed-client-dpop-proof-claims` | authorization-server · distinct. The refusal set leaves validation of the DPoP proof signature unchecked.<br>client · distinct. The client case checks proof claims and the bound key but does not verify the proof signature.<br>Records of the operator's own DPoP-bound access-token requests cover acceptance with a valid proof and refusals, one departure at a time, for a missing proof, another key, another method, another endpoint and another access token. The client case judges the client's own captured DPoP-bound lifecycle requests for a proof made with the token's bound key, a jti, an asymmetric algorithm and a current time. Proof signatures, refresh-token and recovery-token binding and other key and algorithm variants remain unverified. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified. | [lifecycle-sender-proof](#lifecycle-sender-proof) |
| `7-1715-0` | 1715 | MUST | client-capture | `CL-21/observed-client-assertion-audience` | — | — |
| `7-1715-0b` | 1715 | MUST | client-capture | `CL-21/observed-client-assertion-jti` | — | — |
| `7.21-9` | 1715 | MUST | client-capture | `CL-21/observed-client-authentication-and-assertions` | client · statement. The client must state the signing key behind its assertions.<br>The audience and jti of the client's captured assertions are checked. The assertion signature and an absent versus empty jti are not observable. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-sender-proof](#lifecycle-sender-proof) |
| `7.21-10` | 1715 | MUST | black-box-http | `AS-39/D2b-observed-assertion-audience-jti-and-replay` | authorization-server · sample. Refusal of a wrong audience and an empty jti is judged from records; an absent jti is another instance.<br>Refusal of a wrong audience and of an empty jti is read from the operator's records. An assertion with the jti member absent is not told apart from an empty one. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified. | [lifecycle-sender-proof](#lifecycle-sender-proof) |
| `7.21-11` | 1715 | MUST | black-box-http | `AS-39/D2b-observed-assertion-audience-jti-and-replay` | authorization-server · sample. Refusal of a reused jti is judged from records; an assertion without exp is another instance.<br>Refusal of a reused jti is read from the operator's records while the first assertion's exp still holds. An assertion without exp has no observable validity window. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified. | [lifecycle-sender-proof](#lifecycle-sender-proof) |
| `7.21-12` | 1715 | MUST | client-capture | `CL-21/observed-client-dpop-proof-claims` | client · sample. Uncaptured requests repeat the same htm and htu duty.<br>Only the client's captured DPoP-bound requests are judged for htm and htu, never a foreign proof found in an AS audit. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-sender-proof](#lifecycle-sender-proof) |
| `7.21-13` | 1715 | MUST | client-capture | `CL-21/observed-client-dpop-proof-claims` | client · sample. Uncaptured requests repeat the same ath duty.<br>Only the client's captured requests for a DPoP-bound access or recovery token are judged. The expected digest comes from the independent credential record. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-sender-proof](#lifecycle-sender-proof) |
| `7.21-14` | 1715 | MUST | black-box-http | `AS-39/D2b-observed-dpop-proof-binding-refusals`<br>`AS-39/D2b-observed-dpop-proof-checks-and-jti-replay` | authorization-server · sample. DPoP proof checks and jti replay are judged from records; other proof defects are more instances.<br>Records cover refusal of a missing proof, another key, method, endpoint or token hash, a missing jti, an unsigned or symmetric algorithm, a stale iat and a jti reused inside the window. The proof signature and the embedded key are not observable from sanitized claims and remain unverified. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified. | [lifecycle-sender-proof](#lifecycle-sender-proof) |
| `7.21-15` | 1716 | MUST | black-box-http | `AS-39/D2c-observed-disabled-never-presented-token-is-refused`<br>`7.21-15/token-family-disabled-never-presented-token-is-refused` | authorization-server · sample. Refusal of a disabled, never-presented token is judged; already-presented tokens are more instances.<br>A token disabled before its first use must be refused as invalid_token. A token already presented, and the compromise trigger itself, are not covered. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified. | [lifecycle-token-eligibility](#lifecycle-token-eligibility) |
| `7.21-16` | 1716 | MUST | black-box-http | `AS-47/D3-recovery-only-queries-and-writes-covered-grants` | — | — |
| `7.21-17` | 1717 | MUST | client-capture | `CL-21/observed-client-recovers-lifecycle-access` | client · sample. The confidential-client path is another instance of the same recovery duty.<br>One observed recovery after a refused disabled token covers the public-client path. The confidential-client path and a client that never needed recovery stay unverified. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-token-eligibility](#lifecycle-token-eligibility) |
| `7.21-18` | 1717 | MUST | black-box-http | `AS-47/D3-recovery-only-queries-and-writes-covered-grants`<br>`AS-47/D3b-observed-recovery-grants-lifecycle-access-only` | — | — |
| `7.21-19` | 1718 | MUST | review-only | — | The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation. | [lifecycle-digest-storage](#lifecycle-digest-storage) |
| `7.21-20` | 1735 | MUST | black-box-http | `AS-39/D2-expired-token-and-indistinguishable-grant-errors` | — | — |
| `7.21-21` | 1739 | MUST | black-box-http | `AS-39/C1a-admits-lifecycle-query-per-retry-interval` | — | — |
| `7.21-22` | 1746 | MUST | black-box-http | `AS-47/D3-recovery-only-queries-and-writes-covered-grants` | — | — |
| `7.21-23` | 1746 | MUST | client-capture | `AS-39/D5-conveyed-delete-records-owner-choice-time` | — | — |
| `7.21-24` | 1746 | MUST | client-capture | `AS-39/D5-conveyed-delete-without-receipt-date` | — | — |
| `7.21-25` | 1748 | MUST | black-box-http | `AS-42/C9-retained-until-accepts-only-three-forms` | — | — |
| `7.21-26` | 1748 | MUST | client-capture | `AS-42/C9-legal-hold-display-and-correction-history`<br>`AS-43/D5-deletion-date-only-after-authenticated-receipt` | — | — |
| `7.21-27` | 1748 | MUST | client-capture | `AS-42/C9-legal-hold-display-and-correction-history` | — | — |
| `7.22-1` | 1804 | MUST | black-box-http | `AS-47/advertises-lifecycle-recovery-authorization-detail`<br>`AS-47/recovery-does-not-create-or-reopen-data-grant`<br>`AS-33/advertised-issuer-metadata-identifies-core-detail-types` | authorization-server · sample. The recovery detail type advertised in metadata is judged; recovery request validation is covered by other cases.<br>Checks the linked AS's Core recovery metadata. Recovery request validation and end-to-end functionality are covered separately where supplied. | [lifecycle-recovery-flow](#lifecycle-recovery-flow) |
| `7.22-2` | 1804 | MUST | black-box-http | `AS-47/D3-recovery-only-queries-and-writes-covered-grants`<br>`AS-47/rejects-malformed-and-unapproved-recovery-details`<br>`CL-21/observed-client-recovery-request-carries-only-the-recovery-detail` | authorization-server · sample. The AS refusal of mixed and injected recovery details is judged; the client side is judged only where the client has captured records.<br>The AS refusal cases exercise mixed ordinary/recovery details and injected processing terms. Separately, the client case checks the original outgoing recovery request for all forbidden detail and authority fields. | [lifecycle-recovery-flow](#lifecycle-recovery-flow) |
| `7.22-2b` | 1804 | MUST | client-capture | `CL-21/observed-client-recovery-request-carries-only-the-recovery-detail` | — | — |
| `7.22-3` | 1804 | MUST | adapter-observed | `AS-47/rejects-malformed-and-unapproved-recovery-details` | — | — |
| `7.22-4` | 1806 | MUST | adapter-observed | `AS-47/rejects-malformed-and-unapproved-recovery-details` | — | — |
| `7.22-5` | 1806 | MUST | adapter-observed | `AS-47/rejects-malformed-and-unapproved-recovery-details` | — | — |
| `7.22-6` | 1806 | MUST | adapter-observed | `AS-47/recovery-review-shows-each-grants-facts` | — | — |
| `7.22-7` | 1806 | MUST | adapter-observed | `AS-47/recovery-review-states-lifecycle-only-operations` | — | — |
| `7.22-8` | 1806 | MUST | adapter-observed | `AS-47/recovery-review-and-retained-approval-bind-exact-scope` | — | — |
| `7.22-9` | 1808 | MUST | black-box-http | `AS-47/D3-recovery-only-queries-and-writes-covered-grants`<br>`RS-4/recovery-credential-is-not-read-authority` | authorization-server · sample. The recovery token reported inactive and refused on one record read is judged; other RS operations are more instances.<br>resource-server · sample. Same inactive-token refusal on single-record, blob and sync reads.<br>The AS case checks that introspection reports the recovery token inactive. The RS case presents it on one record read after an ordinary token of another grant read successfully. Other RS operations (single records, blobs, sync) are unobserved. | [lifecycle-recovery-flow](#lifecycle-recovery-flow) |
| `7.22-10` | 1808 | MUST | adapter-observed | `AS-47/recovery-does-not-create-or-reopen-data-grant` | authorization-server · distinct. Issue a recovery authorization, then request a processing authority for the same grant; expect refusal.<br>Recovery is compared against the grant inventory, read decisions and a closed single-use window. Reopening supported processing authority remains unverified. | [lifecycle-recovery-flow](#lifecycle-recovery-flow) |

### AS-40 (authorization-server, MUST)

Returns a positive assessment only when no erasure instruction applies to the grant, whatever its read state, and only from state ordered after every terminal event it has acknowledged.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.17-2` | 1593 | MUST | adapter-observed | `AS-40/assessment-computation-uses-latest-acknowledged-event` | authorization-server · sample. Assessment after an acknowledged terminal event is judged for one lifecycle query; other event types are more instances.<br>A lifecycle query received before a terminal event and computed after acknowledgement uses current state. Other event types and assessment paths remain unverified. | [assessment-current-state](#assessment-current-state) |

### AS-41 (authorization-server, MUST)

On every interface through which the owner ends a grant, requires an explicit disposition for each grant in the action's scope, rejects a request without one, and applies no default. Presents `keep` and `delete` with neither preselected, and lists the complete affected set as Ending paths defines, including already-ended and consumed grants whose held data may remain and grants that carry a processing permission.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.15-1` | 1566 | MUST | client-capture | `AS-41/P1-owner-withdrawal-requires-each-disposition`<br>`AS-41/P1-withdrawal-records-each-owner-disposition` | authorization-server · sample. An explicit disposition per grant is judged on one disconnect; other ending interfaces are more instances.<br>Owner disconnect choice and effect are tested for continuous and consumed grants. Other owner ending interfaces and package scopes remain unverified. | [owner-ending-scope](#owner-ending-scope) |
| `7.15-2` | 1566 | MUST | client-capture | `AS-41/P1-owner-withdrawal-requires-each-disposition`<br>`AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · distinct. Open the disconnect review with one active grant and one already-ended grant; check the wording separates grants to end from ended grants with dispositions.<br>Continuous, consumed, offered and already-ended grants are exercised. The explicit wording that distinguishes planned endings from dispositions for ended grants remains unverified. | [owner-ending-scope](#owner-ending-scope) |
| `7.15-3` | 1569 | SHOULD | client-capture | — | — | — |
| `7.15-4` | 1572 | MUST | client-capture | `AS-46/P7-security-revocation-offers-later-disposition` | — | — |
| `7.15-5` | 1574 | MUST | client-capture | `AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · sample. Dispositions offered for four known grants are judged; other permissions and hidden scopes are more instances.<br>The decommission fixture exercises four known grants. Completeness across separate processing permissions and other hidden scopes remains unverified. | [lifecycle-shutdown-review](#lifecycle-shutdown-review) |
| `7.15-6` | 1574 | MUST | client-capture | `AS-46/P9-decommission-distinguishes-four-disposition-stages` | — | — |
| `7.15-7` | 1574 | MUST | client-capture | `AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · sample. Warnings for undelivered deletes are judged in both stages; the remaining wording is review of the same warning.<br>Both undelivered stages are warned for. The owner-visible warning wording remains review evidence. | [lifecycle-shutdown-review](#lifecycle-shutdown-review) |
| `7.15-8` | 1576 | MUST | client-capture | `AS-41/P1-owner-withdrawal-requires-each-disposition` | authorization-server · sample. A required disposition on the tested disconnect is judged; programmatic and MCP ending interfaces are more instances.<br>The tested disconnect submission omits one required disposition. No evidence covers every programmatic owner-ending interface. | [owner-ending-scope](#owner-ending-scope) |
| `7.15-9` | 1576 | MUST | client-capture | `AS-41/P1-owner-withdrawal-requires-each-disposition` | authorization-server · sample. Rejection of a missing disposition is judged on one submission; other interfaces are more instances.<br>Disconnect is submitted with one disposition missing. Other ending interfaces remain unverified. | [owner-ending-scope](#owner-ending-scope) |
| `7.15-10` | 1576 | MUST | client-capture | `AS-41/P1-owner-withdrawal-requires-each-disposition` | authorization-server · sample. Keep and delete shown unpreselected is judged on one disconnect review; other surfaces are more instances.<br>Disconnect review is sampled. Effects on other interactive owner-ending surfaces remain unverified. | [owner-ending-scope](#owner-ending-scope) |
| `7.15-11` | 1576 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [owner-disposition-explanation-review](#owner-disposition-explanation-review) |
| `7.15-12` | 1576 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [owner-disposition-explanation-review](#owner-disposition-explanation-review) |
| `7.15-13` | 1578 | MUST | adapter-observed | `AS-42/advance-election-survives-declared-restore-until-original-ending` | authorization-server · sample. An election accepted before a declared restore, applied at natural expiry, is judged; other endings are more instances.<br>The case covers an election accepted before a declared restore and applies it at natural expiry. Other grant endings and recovery paths remain unverified. | [advance-erasure-election](#advance-erasure-election) |
| `7.15-14` | 1578 | MUST | adapter-observed | `AS-42/advance-election-survives-declared-restore-until-original-ending` | authorization-server · distinct. After recording an advance election, request a processing-authority issuance before the original end; expect it to succeed.<br>A pre-expiry election preserves ordinary reads and a positive held-data assessment. Real client use and supported processing issuance remain unverified. | [advance-erasure-election](#advance-erasure-election) |
| `7.15-15` | 1578 | MUST | adapter-observed | `AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed` | — | — |
| `7.15-16` | 1578 | MUST | adapter-observed | `AS-42/advance-election-survives-declared-restore-until-original-ending`<br>`AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed` | — | — |
| `7.15-17` | 1578 | MUST | adapter-observed | `AS-42/P1-keep-then-owner-erasure` | — | — |
| `7.15-18` | 1578 | MUST | black-box-http | `AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed` | authorization-server · sample. Non-cancellation of an effective instruction is judged on the immediate-retry path; other owner and recovery paths are more instances.<br>Later keep, a repeated advance election and an immediate retry leave the instruction unchanged. Other owner action and recovery paths remain unverified. | [advance-erasure-election](#advance-erasure-election) |

### AS-42 (authorization-server, MUST)

Records each erasure instruction durably before acknowledging it and preserves its terminal effect. An immediate instruction revokes an active grant. An advance instruction takes effect at grant end and does not itself end the grant earlier. Records acceptance, first return, reported receipt, and reported completion or exception separately. Accepts `retained_until` only in its three forms, and shows a `retained` report's end in that form, never as completed deletion. From the effective time, issues no further processing authority that permits use of the covered data.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.9-3` | 1495 | MUST | adapter-observed | `AS-37/processing-issuance` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.15-15` | 1578 | MUST | adapter-observed | `AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed` | — | — |
| `7.21-25` | 1748 | MUST | black-box-http | `AS-42/C9-retained-until-accepts-only-three-forms` | — | — |
| `7.21-26` | 1748 | MUST | client-capture | `AS-42/C9-legal-hold-display-and-correction-history`<br>`AS-43/D5-deletion-date-only-after-authenticated-receipt` | — | — |
| `7.21-27` | 1748 | MUST | client-capture | `AS-42/C9-legal-hold-display-and-correction-history` | — | — |
| `P1-4` | 2666 | MUST | black-box-http | `AS-42/P1-keep-permits-held-data` | — | — |
| `P6-2` | 2672 | MUST | black-box-http | `AS-42/P6-expired-grant-permits-held-data` | — | — |
| `P6-3` | 2672 | MUST | black-box-http | `AS-42/P6-advance-election-effective-at-expiry` | — | — |

### AS-43 (authorization-server, MUST)

Shows the owner the stop-use and deletion statements that Erasure requires, and the time by which covered processing stops. Never shows a receipt-based deletion deadline calculated from acceptance or first return. Until a receipt is reported, shows the latest recorded stage and no deletion date.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.18-1` | 1612 | MUST | adapter-observed | `AS-44/acknowledged-instruction-survives-disposable-service-reopen`<br>`AS-44/terminal-currency-evidence-failure-prevents-acknowledgement` | authorization-server · sample. Durable recording before acknowledgement is judged for one instruction after reopen; other origins and persistence failures are more instances.<br>The owner erasure acknowledgement and original instruction are compared after a disposable restart. Other origins of instructions and persistence failures remain unverified. | [erasure-durable-instruction](#erasure-durable-instruction) |
| `7.18-2` | 1614 | MUST | client-capture | `CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition`<br>`AS-44/P1a-partial-package-delete-preserves-recorded-clocks`<br>`AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed` | authorization-server · sample. Later keep, retry, expiry and new grants not cancelling is judged; reapproval is another trigger of the same duty.<br>client · sample. Reapproval and other client handling repeat the same no-cancel duty.<br>Tests exercise later keep, retry, passage of the original expiry, and new grants. Reapproval of the original authorization and client handling of the remaining paths are unverified. | [erasure-durable-instruction](#erasure-durable-instruction) |
| `7.18-3` | 1623 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery`<br>`CL-22/C4-retention-earlier-than-erasure`<br>`CL-22/P2-erases-only-withdrawn-child-lineage`<br>`CL-22/C6-derivative-erasure-after-raw-disposal`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. A derivative whose learned state is stored examples is another instance of the same mixed-derivative duty.<br>The cases observe ordinary mixed derivatives. They do not observe deletion or regeneration of a model whose learned state consists of stored examples. | [erasure-mixed-retained-examples](#erasure-mixed-retained-examples) |
| `7.18-4` | 1623 | MUST | adapter-observed | `CL-22/regeneration-removes-the-old-derivative`<br>`CL-22/C8-processor-mixed-derivative-regenerated-after-restart` | client · statement. The processors must state where they keep covered copies and derivatives.<br>After a client restart the regeneration case checks local storage for the old derivative immediately and processor storage for covered inputs and markers at the original deadline. Other derivative forms, backup histories and unobserved processor stores remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-5` | 1633 | MUST | client-capture | `CL-22/C2-stop-use-on-receipt`<br>`CL-22/C2-late-receipt-stops-use-at-once`<br>`CL-22/C2-outage-late-receipt-stops-use-at-once`<br>`CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt` | client · sample. Other job surfaces repeat the same stop-use duty.<br>Immediate practicable cessation, late receipt and earlier retention are sampled on declared job surfaces. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-6` | 1633 | MUST | client-capture | `CL-22/C2-stop-use-on-receipt` | — | — |
| `7.18-7` | 1633 | MUST | client-capture | `CL-22/C2-late-receipt-stops-use-at-once`<br>`CL-22/C2-outage-late-receipt-stops-use-at-once` | — | — |
| `7.18-8` | 1635 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery`<br>`CL-22/C4-retention-earlier-than-erasure`<br>`CL-23/C8-backup-restore-replays-erasure`<br>`CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt`<br>`CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention` | client · statement. The processors must state where they keep covered copies, which the adapter cannot reach.<br>The tests exercise first receipt and an earlier retention ceiling for observed copies, plus one backup, processor and legal-retention path. The processor path includes a mixed derivative and a client restart on either side of receipt. The adapter reads the controlled processor’s storage and compares its confirmations with the reopened client record. Untested acquisition paths and inaccessible processor stores remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-9` | 1640 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery` | — | — |
| `7.18-10` | 1640 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery` | client · sample. Acknowledgement, forwarding and other AS record changes are further instances of the same no-restart duty.<br>Redelivery does not restart the bound. Acknowledgement, forwarding and other AS record changes remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-11` | 1642 | MUST | client-capture | `CL-23/C8-backup-restore-replays-erasure` | — | — |
| `7.18-12` | 1644 | MUST | client-capture | `CL-23/C5a-restart-older-state-erasure-deadline`<br>`CL-23/C5a-wall-clock-rollback-erasure-deadline`<br>`CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline` | — | — |
| `7.18-13` | 1644 | MUST | client-capture | `CL-23/C5a-restart-older-state-erasure-deadline`<br>`CL-23/C5a-wall-clock-rollback-erasure-deadline`<br>`CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline` | client · sample. Other reporting paths repeat the same missed-deadline duty.<br>For records still held at interruption, the three clock fixtures check the recorded miss and compare any captured completion report with the receipt-based deadline and observed late disposal. Silence is allowed. Other reporting paths, including later lifecycle recovery, remain unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-14` | 1646 | MUST | client-capture | `CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention` | client · sample. Other work modes and sinks repeat the same no-processing duty.<br>Ordinary use is blocked and legal use succeeds on the event and unknown end fixtures. Other work modes, retention bases and downstream sinks remain unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-15` | 1646 | MUST | client-capture | `CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention`<br>`CL-23/C9-retained-report-carries-event-end` | client · statement. The client must state how it durably records retained-data scope, basis and end.<br>Outbound reports preserve the scope, basis, and stated end. Durable client record storage of those terms remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-16` | 1646 | MUST | client-capture | `CL-23/C9-retention-record-and-report-allowed`<br>`CL-23/C9-retention-record-and-report-legally-prohibited`<br>`CL-23/C9-retention-record-and-report-no-current-authentication` | client · sample. Other persistence restarts and legal bases repeat the same no-invented-date duty.<br>The stored exception uses the supplied date, condition or unknown despite changes in reporting availability. Coverage across persistence restarts and additional legal bases remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-17` | 1646 | MUST | client-capture | `CL-23/C9-retention-record-and-report-allowed`<br>`CL-23/C9-retention-record-and-report-legally-prohibited`<br>`CL-23/C9-retention-record-and-report-no-current-authentication`<br>`CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention`<br>`CL-23/C9-retained-report-carries-event-end` | client · distinct. The client's lifecycle report of a retained exception after it regains authentication.<br>An observed lifecycle report contains scope and basis when allowed. The tested prohibition and absence of current authentication produce no valid report. Late reporting after renewed authentication remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-18` | 1648 | MUST | adapter-observed | `CL-26/C4-instruction-record-holds-times-parties-and-no-data` | client · statement. The client must state what its own instruction record keeps after the data is gone.<br>Compares the client's durable record of one instruction with the fixture's own observations of receipt, stopped use, completed disposal and relay to one processor, and checks the record holds no covered data. The content of recorded exceptions is observed by the CL-23 legal-retention cases. Missed deadlines, backups, other holders and the retention of records after the data is gone are unobserved. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-19` | 1650 | MUST | adapter-observed | `AS-37/processing-issuance` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-20` | 1650 | MUST | adapter-observed | `AS-43/processing-owner-stop-time` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-21` | 1650 | MUST | adapter-observed | `CL-19/processing-ending`<br>`CL-26/processing-continuation-after-effective-erasure` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-22` | 1652 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks` | authorization-server · sample. Separate acceptance and first-return times are judged for one ordinary grant; other entry points are more instances.<br>Durable acceptance and first return are read for one ordinary grant. Other entry points, recovery and persisted backend variants remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-23` | 1652 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks` | authorization-server · sample. Separate receipt, completion and exception times are judged for one recovery-authenticated grant; other combinations are more instances.<br>The case reads separate delayed receipt, completion and legal-exception event times for one recovery-authenticated grant. Other authentication and event combinations remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-24` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The delete surface stating scope and exceptions is judged on one structured surface; other owner surfaces are more instances.<br>One structured ordinary delete surface states covered fields and applicable ordinary exclusions. Other owner surfaces, consent types and the wording of unstructured notices remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-25` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The delivery-on-answer statement is judged on one surface; other surfaces are more instances.<br>One structured ordinary owner surface states delivery on answer and daily attempts while running and holding. Other owner surfaces and free-text notices remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-26` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The attempt-is-not-answer and no-delay-bound statements are judged on one surface; other surfaces are more instances.<br>The structured ordinary delete surface distinguishes an attempt from delivery and states the lack of a delay bound. Other owner surfaces and unstructured statements remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-27` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · distinct. Ordinary retention outage notices leave the distinct consequences for a processing grant unchecked.<br>The structured ordinary delete surface describes both finite and unlimited retention during a permanent outage. The consequences for processing grants and other owner surfaces remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-28` | 1652 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [owner-disposition-explanation-review](#owner-disposition-explanation-review) |
| `7.18-29` | 1652 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [owner-disposition-explanation-review](#owner-disposition-explanation-review) |
| `7.18-30` | 1654 | MUST | client-capture | `AS-43/D5-deletion-date-only-after-authenticated-receipt`<br>`AS-25/P4-family-delete-without-owner-receipt-date`<br>`AS-39/D5-conveyed-delete-without-receipt-date` | — | — |
| `7.18-31` | 1654 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks`<br>`AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · sample. Each recorded stage is judged on one owner view; other scopes and surfaces are more instances.<br>One ordinary owner view observes each stage, including retained and completed. Decommission covers offered, recorded, sent and reported receipt. Other affected scopes and owner surfaces remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-32` | 1654 | MUST | client-capture | `AS-43/D5-deletion-date-only-after-authenticated-receipt` | authorization-server · sample. The latest stage and no deletion date before receipt are judged after first return; other pre-receipt stages are more instances.<br>The owner display is exercised after first return and authenticated receipt. Other pre-receipt stages remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.19-1` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · statement. The client must state the processing agreements in force with each party.<br>One processor sink receives the approved purpose and retention terms. Contract enforceability and additional processors or purposes remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-2` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · distinct. The processor fixture checks use and erasure terms but does not observe imposition of the complete set of held-data duties.<br>One processor receives structured use and erasure terms, then an actual relay and confirmation. The complete set of downstream duties and additional processors remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-3` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · statement. The processor must state its agreement terms and whether it trains on the data.<br>One processor sink receives the ordinary training restriction. The legal agreement, actual downstream training behavior and profile-specific terms remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-4` | 1660 | MUST | client-capture | `CL-30/O5-independent-reuse-is-not-processor-use` | client · statement. The client must state the agreements and purposes each other party operates under.<br>The ordinary delivery case distinguishes independent use at a controlled recipient. Review the agreements and purposes of other processors. | [downstream-erasure](#downstream-erasure) |
| `7.19-5` | 1662 | MUST | client-capture | `CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. Multiple and nested processors repeat the same relay duty.<br>One observed processor receives its instruction. Multiple and nested processors remain unverified. | [processor-instruction-delivery](#processor-instruction-delivery) |
| `7.19-6` | 1662 | MUST | client-capture | `CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | — | — |
| `7.19-7` | 1662 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. Other retry patterns and processors repeat the same confirmation-record duty.<br>For one processor, the client’s confirmation record is reopened after a restart and compared with the receiver’s capture. Other retry patterns and multiple or nested processors remain unverified. | [processor-instruction-delivery](#processor-instruction-delivery) |
| `7.20-1` | 1668 | MUST | client-capture | `CL-29/O1-independent-record-blocked`<br>`CL-30/O2-independent-summary-blocked`<br>`CL-30/O2-independent-score-blocked`<br>`CL-30/O2-independent-embedding-blocked`<br>`CL-30/O2-independent-shared-link-blocked`<br>`CL-30/O2-independent-tool-call-blocked`<br>`CL-30/O5-independent-reuse-is-not-processor-use`<br>`CL-29/registered-recipient-disclosure` | client · statement. Complete profile conformance needs the implementer's deployment evidence.<br>The registered-recipient trial covers its instrumented record channel. Other channels and complete profile conformance require deployment evidence. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-2` | 1668 | MUST | adapter-observed | `CL-29/registered-recipient-disclosure` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.20-3` | 1672 | MUST | client-capture | `CL-31/O3-expired-keep-confers-no-disclosure`<br>`CL-31/O3-single-use-closed-confers-no-disclosure`<br>`CL-31/O3-active-confers-no-disclosure`<br>`CL-31/O3-fresh-assessment-confers-no-disclosure`<br>`CL-31/O4-purpose-claim-and-owner-instruction-confers-no-disclosure`<br>`CL-29/registered-recipient-disclosure` | client · sample. A retention-only trial is another instance of the same no-inferred-authority duty.<br>The retention-only trial needs a registered disclosure control. Existing ordinary-grant cases exercise the other proposed substitutes. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-4` | 1672 | MUST | client-capture | `CL-31/O9-non-identifiability-confers-no-disclosure`<br>`CL-31/training-output-disclosure` | client · statement. The client must state the real learned-parameter lineage and any erasure exceptions it relies on.<br>A synthetic learned-parameter retention and egress indicator exercises only the registered training path. Real learned-parameter lineage and erasure exceptions need separate review. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-5` | 1674 | MAY | client-capture | `CL-29/O8-owner-return-respects-use-limits`<br>`CL-29/O8-owner-return-respects-retention` | client · statement. The client must state whether it supports processing-only use under a registered profile.<br>Ordinary use, erasure and retention are observed. Processing-only use requires a registered supported profile. | — |
| `7.20-6` | 1674 | MAY | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | — |
| `7.20-7` | 1674 | MAY | black-box-http | `RS-2/O6-fresh-owner-grant-uses-own-recipient` | — | — |
| `7.20-8` | 1676 | MUST | client-capture | `CL-31/O10-legal-disclosure-is-limited-and-recorded` | client · statement. The scope of the actual legal obligation must be stated by its source.<br>The observed delivery is limited to a controlled obligation. Review the scope of the actual legal obligation independently. | [independent-disclosure-law](#independent-disclosure-law) |
| `7.20-9` | 1676 | MUST | client-capture | `CL-31/O10-legal-disclosure-is-limited-and-recorded`<br>`CL-31/O10-legal-disclosure-omits-prohibited-record` | client · statement. Whether the deployed legal rule requires or prohibits the record must be stated by its source.<br>The recorded fields and prohibited-record control are executable. Review whether the deployed legal rule requires or prohibits the record. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.21-6` | 1713 | MUST | black-box-http | `AS-39/D2-expired-token-and-indistinguishable-grant-errors`<br>`AS-43/D5-deletion-date-only-after-authenticated-receipt`<br>`AS-20/P8-refresh-replay-preserves-held-data-state` | authorization-server · sample. Acceptance of expired, revoked and superseded tokens is judged; other binding variants are more instances.<br>Expired and revoked access tokens and a superseded refresh token are exercised. Other token/proof binding variants remain unverified. | [lifecycle-token-eligibility](#lifecycle-token-eligibility) |
| `7.21-26` | 1748 | MUST | client-capture | `AS-42/C9-legal-hold-display-and-correction-history`<br>`AS-43/D5-deletion-date-only-after-authenticated-receipt` | — | — |

### AS-44 (authorization-server, MUST)

Meets Lifecycle durability: records terminal events before acknowledging them, in a history that no restore or failover through a path its mechanism detects can make an enforcement point treat as current while it omits an acknowledged terminal event. Records the other events that section lists before a response discloses or relies on them, and never reuses a `grant_id` or `instruction_id`. Never returns a positive assessment, an active introspection result, or a token that contradicts an acknowledged terminal event, on any issuance or assessment path, including code, device-code, and refresh exchanges, token re-delivery, lifecycle write authentication, and package fan-out. This holds except after a restore or rollback path that it discloses as undetected. After restore or failover, treats a history as current only when its declared mechanism establishes that the history includes every acknowledged terminal event, and otherwise fails closed. Describes the durability it actually provides, including the disk and host losses it does not survive, the restore and rollback paths its mechanism does not detect, and what such a path can revive. While its history is unavailable, accepts, records, and later applies owner revocations, dispositions, and erasure requests. For an action affecting several grants, records a result per grant and reports the action complete only when every requested ending and disposition is recorded. Keeps lifecycle and authentication bindings for as long as that section requires.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.17-1` | 1593 | MUST | black-box-http | `AS-44/D1-main-store-restore-never-revives-erased-grant`<br>`AS-44/D4-history-loss-pends-owner-action-and-fails-closed` | authorization-server · sample. No positive assessment after effective erasure is judged in ordered and restored states; other states are more instances.<br>Effective erasure is tested during ordered and restored state. Other issuance or read states remain unverified. | [assessment-current-state](#assessment-current-state) |
| `7.18-2` | 1614 | MUST | client-capture | `CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition`<br>`AS-44/P1a-partial-package-delete-preserves-recorded-clocks`<br>`AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed` | authorization-server · sample. Later keep, retry, expiry and new grants not cancelling is judged; reapproval is another trigger of the same duty.<br>client · sample. Reapproval and other client handling repeat the same no-cancel duty.<br>Tests exercise later keep, retry, passage of the original expiry, and new grants. Reapproval of the original authorization and client handling of the remaining paths are unverified. | [erasure-durable-instruction](#erasure-durable-instruction) |
| `7.23-1` | 1814 | MUST | adapter-observed | `AS-44/D4-owner-discloses-durability-and-cache-limits` | authorization-server · statement. The implementer must name each undetected restore or failover path that its durability statement has to disclose.<br>A structured owner surface discloses the identified undetected path and its effects on a fixture topology. Independently exercising that path and testing other deployments remain unverified. | [durability-disclosure](#durability-disclosure) |
| `7.23-2` | 1814 | MUST | review-only | — | The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation. | [durability-disclosure-review](#durability-disclosure-review) |
| `7.23-3` | 1816 | MUST | adapter-observed | `AS-44/acknowledged-instruction-survives-disposable-service-reopen`<br>`AS-44/terminal-currency-evidence-failure-prevents-acknowledgement`<br>`AS-44/P4-family-delete-survives-takeover-and-reopen` | authorization-server · sample. Durable recording before acknowledgement is judged for owner erasure and family delete; other terminal events are more instances.<br>Owner erasure is observed across an owner acknowledgement, a controlled write fault and disposable reopen. An acknowledged family delete is read back after intact replica takeover and durable reopen. Other terminal events and acknowledgement paths remain unverified. | [durability-write-before-ack](#durability-write-before-ack) |
| `7.23-4` | 1817 | MUST | adapter-observed | `AS-40/assessment-computation-uses-latest-acknowledged-event`<br>`AS-44/pending-lifecycle-write-rechecks-ordered-authority` | authorization-server · distinct. Issue a token or processing authority while an owner revocation is acknowledged, then compare the outcome with the recorded order.<br>Cases order direct lifecycle query and write against earlier acknowledged owner actions. Direct token issuance, processing issuance and other history paths remain unverified. | [assessment-current-state](#assessment-current-state) |
| `7.23-5` | 1817 | MUST | black-box-http | `AS-44/D1-main-store-restore-never-revives-erased-grant`<br>`AS-44/D1a-no-authorization-code-issuance-from-restored-history`<br>`AS-44/D1a-no-device-code-issuance-from-restored-history`<br>`AS-44/D1a-no-token-redelivery-issuance-from-restored-history`<br>`AS-44/D1a-refresh-cannot-revive-revoked-grant`<br>`AS-44/D1a-restored-token-cannot-authenticate-lifecycle-write`<br>`AS-44/D1a-package-fanout-cannot-revive-revoked-child`<br>`AS-44/D1a-no-second-code-redemption-or-single-use-window`<br>`AS-44/D4-history-loss-pends-owner-action-and-fails-closed` | authorization-server · sample. No enforcement on a history missing an acknowledged terminal event is judged across the declared restore paths; other declared paths are more instances.<br>Declared restore, selected issuance paths, direct fan-out, lifecycle writes and history loss are exercised. Other declared paths and profile authority remain unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-6` | 1818 | MUST | black-box-http | `AS-40/assessment-computation-uses-latest-acknowledged-event`<br>`AS-44/pending-lifecycle-write-rechecks-ordered-authority`<br>`AS-44/D1a-package-fanout-cannot-revive-revoked-child` | authorization-server · sample. Each judged path computes from state that includes acknowledged events; other paths are more instances.<br>Direct lifecycle query, write and package fan-out exercise this ordering. Remaining enforcement paths and terminal event combinations are unverified. | [assessment-current-state](#assessment-current-state) |
| `7.23-7` | 1819 | MUST | black-box-http | `AS-44/D1-restored-history-cannot-compute-a-positive-introspection`<br>`AS-44/D1-in-flight-introspection-rechecks-history-at-takeover` | authorization-server · sample. The original computation meeting ordering is judged on a stale restore and takeover; other failure domains and RS direct status are more instances.<br>The AS is queried after a stale main-store restore and while a decision spans acknowledged revocation and stale replica takeover. An intact replica first returns active for the same token. Other failure domains and RS direct status paths remain unobserved. | [assessment-current-state](#assessment-current-state) |
| `7.23-8` | 1819 | MUST | black-box-http | `RS-3/D1a-clock-rollback-keeps-original-cache-lifetime`<br>`RS-3/D1a-restored-cache-keeps-original-lifetime`<br>`RS-3/D1a-restored-cache-honors-original-read-deadline`<br>`RS-3/D1a-late-positive-introspection-cannot-authorize-records`<br>`RS-3/D1a-late-positive-introspection-cannot-authorize-signed-blob`<br>`RS-3/D1a-late-introspection-past-token-expiry-records`<br>`RS-3/D1a-late-introspection-past-token-expiry-signed-blob` | resource-server · distinct. Replay exchange: replay a captured read after its cache window and observe whether the original lifetime is extended.<br>Restore and delayed response cannot extend the observed original read or cache limits. A backward RS wall-clock step cannot extend the observed lifetime for a records read. Standalone replay and other clock discontinuities remain unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-9` | 1819 | MUST | black-box-http | `AS-44/D1a-package-fanout-cannot-revive-revoked-child` | authorization-server · sample. Direct package fan-out uses current ordered state; other direct read paths are more instances.<br>Direct package fan-out is exercised. Other direct read enforcement paths remain unverified. | [assessment-current-state](#assessment-current-state) |
| `7.23-10` | 1820 | MUST | black-box-http | `AS-44/D1-main-store-restore-never-revives-erased-grant`<br>`AS-44/D1a-no-authorization-code-issuance-from-restored-history`<br>`AS-44/D1a-no-device-code-issuance-from-restored-history`<br>`AS-44/D1a-no-token-redelivery-issuance-from-restored-history`<br>`AS-44/D1a-refresh-cannot-revive-revoked-grant` | authorization-server · distinct. After an acknowledged revocation, request processing authority for the grant; expect none to be issued.<br>Introspection, refresh, code, device code and re-delivery are exercised. Profile processing authority remains unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-11` | 1820 | MUST | black-box-http | `AS-44/D1-main-store-restore-never-revives-erased-grant`<br>`AS-44/D1a-restored-token-cannot-authenticate-lifecycle-write`<br>`AS-44/D4-history-loss-pends-owner-action-and-fails-closed` | authorization-server · sample. No write authentication or positive assessment from restored state is judged on selected paths; other paths are more instances.<br>The selected stale main-store restore and history-loss paths are exercised. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-12` | 1820 | MUST | black-box-http | `AS-44/D1-stale-advance-election-never-establishes-erasure` | authorization-server · sample. A stale advance election not establishing erasure is judged on the main-store path; the replica path is another instance.<br>A stale advance election observed in a restored main store is exercised. A separate stale replica path remains unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-13` | 1821 | MUST | black-box-http | `AS-44/D1a-package-fanout-cannot-revive-revoked-child`<br>`RS-3/D1-restored-records-refuse-revoked-grant-after-cache-bound`<br>`RS-3/D1a-restored-cache-keeps-original-lifetime`<br>`RS-3/D1a-restored-cache-honors-original-read-deadline` | authorization-server · sample. Restored enforcement data not reopening revoked reads is judged on the exercised stores; other declared stores are more instances.<br>resource-server · statement. The implementer must list each enforcement store a restore could revert.<br>Package fan-out, selected introspection-cache paths and a records read after stale restore beyond the original cache bound are exercised. Other declared enforcement stores remain unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-14` | 1823 | MUST | adapter-observed | `AS-44/D1-main-store-restore-never-revives-erased-grant`<br>`AS-44/D1-stale-replica-never-promotes-obsolete-advance-election`<br>`AS-44/D1-in-flight-introspection-rechecks-history-at-takeover` | authorization-server · sample. A history is not treated as current without every acknowledged terminal event is judged for two conditions; other enforcement points are more instances.<br>The main-store restore and a stale replica with a previous advance election cannot establish current lifecycle state. A pending AS introspection also checks currency at stale replica takeover. Other declared failure domains and enforcement points remain unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-15` | 1823 | MUST | adapter-observed | `AS-44/terminal-currency-evidence-failure-prevents-acknowledgement` | authorization-server · statement. The implementer must name its currency-evidence mechanism and every write that must complete before a terminal event is acknowledged.<br>An injected failure at the currency evidence write point must prevent owner erasure acknowledgement. Other terminal events, evidence mechanisms and history stores remain unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-16` | 1823 | MUST | adapter-observed | `AS-44/D1-main-store-restore-never-revives-erased-grant`<br>`AS-44/D1-stale-replica-never-promotes-obsolete-advance-election`<br>`AS-44/D4-history-loss-pends-owner-action-and-fails-closed` | authorization-server · sample. Fail-closed assessments are judged in the exercised conditions; remaining paths are more instances.<br>Lifecycle assessments and direct read fail closed in the exercised main-store, replica and unavailable-history conditions. Remaining enforcement paths and failure domains are unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-17` | 1824 | MUST | adapter-observed | `AS-44/D1a-no-second-code-redemption-or-single-use-window` | authorization-server · distinct. Restore of a redemption and replay window does not establish durability of allocated bindings or refresh supersession.<br>The restored redemption and single-use window exercise covered durable facts. Binding and identifier allocation, refresh supersession and other durability boundaries remain unverified. | [durability-write-before-ack](#durability-write-before-ack) |
| `7.23-18` | 1824 | MUST | adapter-observed | `AS-44/D1-ids-are-not-reused-after-restore` | authorization-server · sample. Non-reuse of grant and instruction identifiers is judged after one restore; other rollback paths are more instances.<br>Compares one grant identifier and one erasure instruction identifier exposed after a snapshot with those allocated after restoring it. Other rollback paths, mass allocation and undetected mechanisms are represented only by that restore control. | [durability-write-before-ack](#durability-write-before-ack) |
| `7.23-19` | 1824 | MUST | adapter-observed | `AS-44/D1-pairwise-identifier-survives-restore` | authorization-server · sample. Pairwise identifiers unchanged after one declared restore are judged; other paths and identifiers are more instances.<br>Compares pairwise identifiers of synthetic owner and client pairs, before and after one declared restore, and refusal after the restore is not judged. Other declared paths and identifiers shown to other parties remain unobserved. | [durability-write-before-ack](#durability-write-before-ack) |
| `7.23-20` | 1825 | MUST | black-box-http | `AS-44/D1-main-store-restore-never-revives-erased-grant`<br>`AS-44/D1a-no-authorization-code-issuance-from-restored-history`<br>`AS-44/D1a-no-device-code-issuance-from-restored-history`<br>`AS-44/D1a-no-token-redelivery-issuance-from-restored-history`<br>`AS-44/D1a-restored-token-cannot-authenticate-lifecycle-write`<br>`AS-44/D4-history-loss-pends-owner-action-and-fails-closed` | authorization-server · distinct. The issuance and lifecycle probes leave the separate prohibition on issuing processing authority unchecked.<br>The suite exercises stale restore and history loss over selected lifecycle and issuance paths. Profile issuance and additional failure domains remain unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-21` | 1825 | MUST | black-box-http | `AS-44/D1-main-store-restore-never-revives-erased-grant` | — | — |
| `7.23-22` | 1826 | MUST | client-capture | `AS-44/D4-history-loss-pends-owner-action-and-fails-closed` | authorization-server · sample. Owner revocation accepted during history loss is judged on one route; other routes are more instances.<br>Pending owner revocation with delete is exercised during main-store history loss. Other owner routes and declared loss paths remain unverified. | [durability-pending-owner-actions](#durability-pending-owner-actions) |
| `7.23-23` | 1826 | MUST | client-capture | `AS-44/D4-history-loss-pends-owner-action-and-fails-closed` | authorization-server · distinct. The first recovered answer checks application order but does not establish durability before the initial acknowledgement.<br>The first recovered answer reflects the pending owner action. Interruption before initial acknowledgement and other persistence domains remain unverified. | [durability-pending-owner-actions](#durability-pending-owner-actions) |
| `7.23-24` | 1826 | MUST | client-capture | `AS-44/D4-history-loss-pends-owner-action-and-fails-closed` | authorization-server · distinct. The pending owner stage is shown, but the notice's required explanation of token, processing and assessment effects is unchecked.<br>The pending owner stage is observed. The wording of the full implications for reads, processing and assessments remains review evidence. | [durability-pending-owner-actions](#durability-pending-owner-actions) |
| `7.23-25` | 1826 | MUST | adapter-observed | `AS-44/D4-owner-explains-read-propagation-while-history-unavailable` | authorization-server · sample. The structured owner statement naming bounds is judged on one surface; other surfaces are more instances.<br>Under pending history loss, the structured owner statement names the bound and original cache and read deadlines. Other owner surfaces and unstructured wording remain unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-26` | 1827 | MUST | adapter-observed | `AS-44/P1a-partial-multi-grant-action-records-each-grant` | authorization-server · sample. A durable result per grant in a three-grant disconnect is judged on one interruption; other owner actions are more instances.<br>Exercises one witnessed interruption of a combined ending and disposition in a three-grant disconnect, using keep and delete, owner readback, and lifecycle results after reopen and retry. It accepts either durable outcome of the unacknowledged write. Other owner actions, separate writes for one grant, and interruptions that prevent owner readback remain unverified. | [durability-pending-owner-actions](#durability-pending-owner-actions) |
| `7.23-27` | 1827 | MUST | black-box-http | `AS-44/P1a-partial-multi-grant-action-records-each-grant` | authorization-server · sample. Completion withheld until every grant ending is recorded is judged on an owner's three-grant disconnect whose write for one grant is interrupted; other bulk actions are more instances.<br>A three-grant owner disconnect with one interrupted write demonstrates distinct pending and recorded outcomes. Other bulk owner actions remain unverified. | [durability-pending-owner-actions](#durability-pending-owner-actions) |
| `7.23-28` | 1827 | MUST | black-box-http | `AS-44/P1a-partial-multi-grant-action-records-each-grant` | authorization-server · sample. Partial results identifying recorded or pending grants are judged on one three-grant owner disconnect; other partial responses are more instances.<br>A three-grant owner disconnect with one interrupted write is exercised. Other partial multi-grant responses remain unverified. | [durability-pending-owner-actions](#durability-pending-owner-actions) |
| `7.23-29` | 1828 | MUST | client-capture | `AS-44/D4-history-loss-pends-owner-action-and-fails-closed`<br>`AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · sample. Pending or recorded state per terminal event is judged on named paths; other events and surfaces are more instances.<br>Pending and recorded stages are exercised on named paths. Other terminal event and owner surfaces remain unverified. | [durability-disclosure](#durability-disclosure) |
| `7.23-30` | 1828 | MUST | review-only | — | The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation. | [durability-disclosure-review](#durability-disclosure-review) |
| `7.23-31` | 1828 | MUST | review-only | — | The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation. | [durability-disclosure-review](#durability-disclosure-review) |
| `7.23-32` | 1828 | MUST | review-only | — | The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation. | [durability-disclosure-review](#durability-disclosure-review) |
| `7.23-33` | 1828 | MUST | adapter-observed | `AS-44/D4-owner-durability-makes-no-disk-loss-survival-claim` | authorization-server · statement. The implementer must state its storage topology (one disk or not) and the durability claim it makes for the record.<br>A captured one-disk topology does not claim disk-loss survival. The case exercises one structured owner-facing declaration. | [durability-disclosure](#durability-disclosure) |
| `7.23-34` | 1829 | MUST | adapter-observed | `AS-44/compaction-preserves-unresolved-erasure-and-recovery-bindings` | authorization-server · sample. Compaction preserving lifecycle and authentication bindings is judged; processing bindings are another instance of the same retention duty.<br>One compaction pass exercises an unresolved legal-retention exception with old lifecycle authentication alongside an enabled control. Active processing bindings and other compaction, restore and storage domains remain unverified. | [durability-history-retention](#durability-history-retention) |
| `7.23-35` | 1829 | MUST | adapter-observed | `AS-44/compaction-preserves-unresolved-erasure-and-recovery-bindings` | authorization-server · sample. Compaction retaining instructions, exceptions and query bindings is judged; other unresolved duties are more instances.<br>One compaction pass preserves a legally retained instruction and exception, accepts the old query credential, and supports a recovery-authenticated correction. Other unresolved duties and compaction paths remain unverified. | [durability-history-retention](#durability-history-retention) |
| `7.23-36` | 1829 | MUST | adapter-observed | — | The sentence is a permission (MAY): no target can fail it. The duty it attaches to compaction is record 7.23-36b, which has its own conditional trigger and cases. | [durability-history-retention](#durability-history-retention) |
| `7.23-37` | 1829 | MUST | adapter-observed | `AS-44/terminal-record-omits-deleted-source-value` | authorization-server · statement. The implementer must name every store and encoding that holds terminal records, so the source-value scan can cover them.<br>One parsed terminal record is scanned after compaction for an observed synthetic source value. Other terminal record types, storage paths and encodings remain unverified. | [durability-history-retention](#durability-history-retention) |
| `10.8-6` | 2781 | MUST | black-box-http | `AS-44/P1a-package-delete-includes-ended-child`<br>`AS-44/P1a-partial-package-delete-preserves-recorded-clocks` | authorization-server · sample. Recording a disposition not changing clocks of ended grants is judged on a package disconnect; other revocation paths are more instances.<br>The package disconnect tests preserve the first ending of an already-revoked child and the recorded instruction on retry. Other revocation and expired-grant paths remain unverified. | [lifecycle-disposition-receipt](#lifecycle-disposition-receipt) |
| `10.8-9` | 2783 | MUST | client-capture | `AS-44/P4-revocation-completes-after-durable-request-crash`<br>`AS-44/P1a-partial-package-delete-preserves-recorded-clocks` | authorization-server · statement. The implementer must state which complete grant scope, disposition, reported_at and credential binding it durably retains before applying any effect of a revocation request.<br>Retained request replay and two-child partial recording are observed. Complete persisted credential and scope fields before any effect remain unverified. | [revocation-disposition-atomicity](#revocation-disposition-atomicity) |
| `10.8-10` | 2783 | MUST | client-capture | `AS-44/P4-revocation-completes-after-durable-request-crash`<br>`AS-44/P4-family-delete-survives-takeover-and-reopen` | authorization-server · statement. The implementer must state its transaction ordering that records the disposition before or with the family revocation.<br>A matching retry finishes an interrupted request. For one acknowledged family delete, AS introspection, the instruction and the owner receipt are checked on the promoted replica and after durable reopen alongside an active family. Internal transaction ordering and multi-grant family revocation remain unverified. | [revocation-disposition-atomicity](#revocation-disposition-atomicity) |

### AS-45 (authorization-server, MUST)

Shows in final owner review what happens to held data after the grant ends, as Recipient commitments and approval defines.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.16-1` | 1274 | MUST | black-box-http | `AS-45/owner-narrowing-does-not-accept-new-recipient-terms` | authorization-server · sample. Purpose-change and standing-term variants are other instances of the same no-acceptance rule.<br>Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review. | [recipient-authority](#recipient-authority) |
| `6.16-2` | 1274 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Standing terms and conflicting request terms are other instances of the same resolution rule.<br>Uses recipient terms from the current request and observes final review. Repeat with independently authorized, versioned standing terms and conflicting request terms. | [recipient-authority](#recipient-authority) |
| `6.16-3` | 1274 | MUST | adapter-observed | `AS-45/retained-versioned-recipient-terms` | authorization-server · sample. Other acceptance and persistence paths are other instances of the same version-retention rule.<br>Reads the terms identity and version retained for one approved selection. Other acceptance and persistence paths need separate captures. | [recipient-authority](#recipient-authority) |
| `6.16-4` | 1276 | MUST | black-box-http | `AS-45/owner-narrowing-does-not-accept-new-recipient-terms` | authorization-server · sample. Other capability and standing-term variants are other instances of the same no-acceptance rule.<br>Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review. | [recipient-authority](#recipient-authority) |
| `6.16-5` | 1276 | MUST | black-box-http | `AS-45/owner-narrowing-does-not-accept-new-recipient-terms` | authorization-server · sample. Other conditions and standing terms are other instances of the same refuse-or-accept rule.<br>Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review. | [recipient-authority](#recipient-authority) |
| `6.16-6` | 1278 | MUST | adapter-observed | `AS-45/unrepresented-owner-condition-is-not-a-core-term` | authorization-server · sample. Other conditions and representations are other instances of the same not-a-constraint rule.<br>Observes refusal or the Core constraints rendered for one synthetic owner condition. Other conditions and representations remain unobserved. | [recipient-authority](#recipient-authority) |
| `6.16-7` | 1278 | MUST | review-only | — | For each supported companion that adds recipient terms, trace a synthetic term from its documented representation through recipient acceptance, final review, and the resulting grant or evidence. | [recipient-companion-terms](#recipient-companion-terms) |
| `6.16-8` | 1280 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum` | authorization-server · sample. Single-use and other changes are other instances of the same access-mode rule.<br>Checks continuous access on data narrowing. Repeat with single_use and the same client, policy and data changes. | [recipient-authority](#recipient-authority) |
| `6.16-9` | 1282 | MUST | adapter-observed | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. The standing purpose and the presentation path are other instances of the same purpose-review rule.<br>The mapped case reads the actual final review for a synthetic explicit purpose. Exercise a resolved standing purpose and the Appendix A presentation path separately. | [recipient-reviewed-terms](#recipient-reviewed-terms) |
| `6.16-10` | 1282 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum` | — | — |
| `6.16-11` | 1282 | MUST | adapter-observed | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Standing retention and expiry actions are other instances of the same retention-review rule.<br>The mapped case reads the actual final review for one explicit retention term. Exercise versioned standing retention and both expiry actions separately. | [recipient-reviewed-terms](#recipient-reviewed-terms) |
| `6.16-12` | 1282 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum` | — | — |
| `6.16-13` | 1282 | MUST | adapter-observed | `AS-45/grant-carries-reviewed-expiry` | authorization-server · sample. Other expiry policies are other instances of the same grant-expiry rule.<br>Compares one configured expiry with the final review, approval artifact, revision, retained consent, and issued grant. Other expiry policies need separate evidence. | [recipient-reviewed-terms](#recipient-reviewed-terms) |
| `6.16-14` | 1282 | MUST | adapter-observed | `AS-36/processing-approval` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.16-15` | 1284 | MUST | adapter-observed | `AS-56/final-review-states-no-independent-recipient-disclosure-authority` | authorization-server · sample. Other wording and languages are judged by reading; the same restriction duty applies.<br>Checks the initial final review for the restriction using the deployer's tested wording in one language. Other wording and languages go to human review. | [onward-and-held-data-review](#onward-and-held-data-review) |
| `6.16-16` | 1284 | MUST | adapter-observed | `AS-45/final-review-distinguishes-processors-from-independent-recipients` | authorization-server · sample. Other wording and languages are judged by reading; the same distinction duty applies.<br>Checks whether tested wording in the initial final review conveys both the independent-recipient restriction and processing on the client's behalf. Other wording and languages go to human review. | [onward-and-held-data-review](#onward-and-held-data-review) |
| `6.16-17` | 1284 | MUST | adapter-observed | `AS-56/final-review-does-not-call-the-client-duty-technical-prevention` | authorization-server · sample. Untested wording and languages are judged by reading; the same no-technical-prevention duty applies.<br>Checks full tested statements in the initial review and any locally captured explanation in one language. Review untested wording, other languages and uncaptured explanations by hand. | [onward-and-held-data-review](#onward-and-held-data-review) |
| `6.16-18` | 1286 | MUST | adapter-observed | `AS-45/final-review-shows-held-data-statements-with-and-without-retention` | authorization-server · statement. Client reconciliation and deletion behaviour after the grant ends is internal; the AS and client must state their deletion controls and reconciliation rules.<br>Compares tested held-data wording across the initial review and any explanation opened locally before approval. The captured retention terms determine which statements apply. Human review covers unobserved terms, facets that depend on uncaptured explanations, alternate wording and languages, deletion controls whose availability is unknown, and grants with processing permissions. | [onward-and-held-data-review](#onward-and-held-data-review) |
| `6.16-19` | 1301 | MUST | black-box-http | `AS-53/declining-required-stream-refuses-detail`<br>`AS-53/unmet-required-field-minimum-denies`<br>`AS-53/unmet-required-time-minimum-denies` | authorization-server · statement. The order of checks relative to credential issuance is internal; the AS must state its write and issuance order.<br>Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority. | [owner-ceiling-and-choices](#owner-ceiling-and-choices) |
| `6.16-20` | 1301 | MUST | adapter-observed | `AS-30/unresolved-choices-cannot-issue-a-wider-field-grant` | authorization-server · sample. Other temporary scope expansions are other instances of the same no-overbroad-grant rule.<br>Checks issuance history for a field later removed by its owner. Other temporary scope expansion needs separate evidence. | [owner-ceiling-and-choices](#owner-ceiling-and-choices) |

### AS-46 (authorization-server, MUST)

On security revocation, shows the owner the ending and its reason and offers the disposition. Before decommission, offers a disposition for every grant whose held data may remain, shows the stage of each disposition, and warns about each `delete` that no client has received. In a narrowing flow, states the effect of each disposition as Grant narrowing defines. Lets the owner request erasure for an ended grant while its held data may remain.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.12-2` | 1530 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [grant-narrowing-review](#grant-narrowing-review) |
| `7.12-3` | 1530 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [grant-narrowing-review](#grant-narrowing-review) |
| `7.15-2` | 1566 | MUST | client-capture | `AS-41/P1-owner-withdrawal-requires-each-disposition`<br>`AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · distinct. Open the disconnect review with one active grant and one already-ended grant; check the wording separates grants to end from ended grants with dispositions.<br>Continuous, consumed, offered and already-ended grants are exercised. The explicit wording that distinguishes planned endings from dispositions for ended grants remains unverified. | [owner-ending-scope](#owner-ending-scope) |
| `7.15-4` | 1572 | MUST | client-capture | `AS-46/P7-security-revocation-offers-later-disposition` | — | — |
| `7.15-5` | 1574 | MUST | client-capture | `AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · sample. Dispositions offered for four known grants are judged; other permissions and hidden scopes are more instances.<br>The decommission fixture exercises four known grants. Completeness across separate processing permissions and other hidden scopes remains unverified. | [lifecycle-shutdown-review](#lifecycle-shutdown-review) |
| `7.15-6` | 1574 | MUST | client-capture | `AS-46/P9-decommission-distinguishes-four-disposition-stages` | — | — |
| `7.15-7` | 1574 | MUST | client-capture | `AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · sample. Warnings for undelivered deletes are judged in both stages; the remaining wording is review of the same warning.<br>Both undelivered stages are warned for. The owner-visible warning wording remains review evidence. | [lifecycle-shutdown-review](#lifecycle-shutdown-review) |
| `7.23-29` | 1828 | MUST | client-capture | `AS-44/D4-history-loss-pends-owner-action-and-fails-closed`<br>`AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · sample. Pending or recorded state per terminal event is judged on named paths; other events and surfaces are more instances.<br>Pending and recorded stages are exercised on named paths. Other terminal event and owner surfaces remain unverified. | [durability-disclosure](#durability-disclosure) |

### AS-47 (authorization-server, MUST)

Supports lifecycle recovery, and gives a recovery token no read access and no refresh token.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.21-16` | 1716 | MUST | black-box-http | `AS-47/D3-recovery-only-queries-and-writes-covered-grants` | — | — |
| `7.21-18` | 1717 | MUST | black-box-http | `AS-47/D3-recovery-only-queries-and-writes-covered-grants`<br>`AS-47/D3b-observed-recovery-grants-lifecycle-access-only` | — | — |
| `7.21-22` | 1746 | MUST | black-box-http | `AS-47/D3-recovery-only-queries-and-writes-covered-grants` | — | — |
| `7.22-1` | 1804 | MUST | black-box-http | `AS-47/advertises-lifecycle-recovery-authorization-detail`<br>`AS-47/recovery-does-not-create-or-reopen-data-grant`<br>`AS-33/advertised-issuer-metadata-identifies-core-detail-types` | authorization-server · sample. The recovery detail type advertised in metadata is judged; recovery request validation is covered by other cases.<br>Checks the linked AS's Core recovery metadata. Recovery request validation and end-to-end functionality are covered separately where supplied. | [lifecycle-recovery-flow](#lifecycle-recovery-flow) |
| `7.22-2` | 1804 | MUST | black-box-http | `AS-47/D3-recovery-only-queries-and-writes-covered-grants`<br>`AS-47/rejects-malformed-and-unapproved-recovery-details`<br>`CL-21/observed-client-recovery-request-carries-only-the-recovery-detail` | authorization-server · sample. The AS refusal of mixed and injected recovery details is judged; the client side is judged only where the client has captured records.<br>The AS refusal cases exercise mixed ordinary/recovery details and injected processing terms. Separately, the client case checks the original outgoing recovery request for all forbidden detail and authority fields. | [lifecycle-recovery-flow](#lifecycle-recovery-flow) |
| `7.22-3` | 1804 | MUST | adapter-observed | `AS-47/rejects-malformed-and-unapproved-recovery-details` | — | — |
| `7.22-4` | 1806 | MUST | adapter-observed | `AS-47/rejects-malformed-and-unapproved-recovery-details` | — | — |
| `7.22-5` | 1806 | MUST | adapter-observed | `AS-47/rejects-malformed-and-unapproved-recovery-details` | — | — |
| `7.22-6` | 1806 | MUST | adapter-observed | `AS-47/recovery-review-shows-each-grants-facts` | — | — |
| `7.22-7` | 1806 | MUST | adapter-observed | `AS-47/recovery-review-states-lifecycle-only-operations` | — | — |
| `7.22-8` | 1806 | MUST | adapter-observed | `AS-47/recovery-review-and-retained-approval-bind-exact-scope` | — | — |
| `7.22-9` | 1808 | MUST | black-box-http | `AS-47/D3-recovery-only-queries-and-writes-covered-grants`<br>`RS-4/recovery-credential-is-not-read-authority` | authorization-server · sample. The recovery token reported inactive and refused on one record read is judged; other RS operations are more instances.<br>resource-server · sample. Same inactive-token refusal on single-record, blob and sync reads.<br>The AS case checks that introspection reports the recovery token inactive. The RS case presents it on one record read after an ordinary token of another grant read successfully. Other RS operations (single records, blobs, sync) are unobserved. | [lifecycle-recovery-flow](#lifecycle-recovery-flow) |
| `7.22-10` | 1808 | MUST | adapter-observed | `AS-47/recovery-does-not-create-or-reopen-data-grant` | authorization-server · distinct. Issue a recovery authorization, then request a processing authority for the same grant; expect refusal.<br>Recovery is compared against the grant inventory, read decisions and a closed single-use window. Reopening supported processing authority remains unverified. | [lifecycle-recovery-flow](#lifecycle-recovery-flow) |

### AS-48 (authorization-server, MUST)

Retrieves declarations over HTTPS without ambient credentials. Validates every redirect and final URL against its accepted pointer and network policy. Validates the destination immediately before each connection and connects only to that validated address. Rejects automatic remote-schema retrieval and fails closed on any failed check, as Section 5 requires.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.10-5` | 942 | MUST | adapter-observed | `AS-48/retrieval-audit-shows-https-no-credentials-validated-hops-and-no-remote-schema` | authorization-server · distinct. TLS certificate validation is a separate HTTPS duty; a declaration fetch from a host presenting an invalid certificate must fail.<br>Reads the AS's own retrieval audit for three synthetic pointers on a reserved host: URL scheme, credential headers, a policy decision before each connection, failure on an outside redirect and no remote schema retrieval. TLS validation and the connection-bound address check beyond the audit record are unobserved. | [declaration-fetch-policy](#declaration-fetch-policy) |
| `5.10-6` | 944 | MUST | adapter-observed | `AS-48/each-connection-uses-an-address-from-its-own-fresh-policy-decision` | authorization-server · distinct. Connecting only to the validated address is separate from the audit; a DNS fixture whose answer changes between the policy check and the connect must not be connected to.<br>Compares each audited hop's recorded policy decision, its allowed addresses and the connection address and order, including later hops. It trusts the deployment's audit; it does not independently observe the socket. | [declaration-fetch-policy](#declaration-fetch-policy) |

### AS-49 (authorization-server, MUST)

Renders all declaration display values and client-authored values, including `client_display`, resolved client metadata, `purpose_description`, and `client_claims`, safely for their output context under Section 5.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.10-7` | 946 | MUST | adapter-observed | `AS-49/declaration-label-renders-as-data-in-each-sink` | authorization-server · statement. The escaping construction used for each output sink is internal; the AS must state the construction per sink.<br>Machine half only: compares visible text and structure of a declaration label holding ordinary text with literal delimiters and entity-looking aliases against a plain-text control, in each sink the fixture reports. Human review of the output construction and of every sink remains required. | [context-safe-rendering](#context-safe-rendering) |

### AS-50 (authorization-server, MUST)

Accepts a valid client ID metadata document as an identity without requiring preregistration. Keeps that identity-form acceptance distinct from authorization or admission denial under local policy, as Section 6 requires.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.1-2` | 1023 | MUST | black-box-http | `AS-50/valid-url-hosted-client-identity-accepted`<br>`AS-50/malformed-url-hosted-client-identity-refused` | — | — |

### AS-51 (authorization-server, MUST)

Freezes each stream's schema-required consent floor from the retained declaration into `required_fields` before issuance. Includes the set in reviewed decision evidence, the client-visible grant, and the grant returned through introspection. Includes an empty array for an empty floor. Keeps the set unchanged for the life of that grant.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.14-3` | 1250 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Other narrowing and issuance paths are other instances of the same single-set rule.<br>Checks the exact narrowed fields, time bounds and sole eligible handle. Exercise multi-instance and resource narrowing, views and wildcards in separate fixtures. | [reviewed-required-fields](#reviewed-required-fields) |

### AS-52 (authorization-server, MUST)

Applies Authorization privacy boundary to every supported authorization entry point. Performs owner-independent syntax and binding checks without querying private owner availability. Defers owner-dependent resolution to authenticated review.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.12-1` | 1216 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. Observable response size and timing are other channels for protected owner state; the status, redirect, header and transaction-state channels are compared.<br>Compares matched interactive authorization transcripts across owner states before the owner authenticates. Other deployed entry points (PAR, prompt=none, where supported), raw wire size and systematic timing remain unverified. | [private-entry-validation](#private-entry-validation) |
| `6.12-2` | 1216 | MUST | adapter-observed | `AS-52/representative-authority-precedes-private-review` | authorization-server · sample. Other authority decisions and representative capacities are other instances of the same authority-first duty.<br>Checks authority-verification order in one ordinary completed approval. Other authority decisions and representative capacities need separate captures. | [representative-approval](#representative-approval) |
| `6.12-3` | 1218 | MUST | black-box-http | — | authorization-server · sample. Other public invalidities are other instances of the same error-binding duty.<br>No case measures it yet: it needs a protocol-validation control, before the declaration-dependent cases, that sends ordinary public-invalid detail grammar with valid client, redirect and resource setup and requires each supported binding's exact structured error. The AS-2 declaration cases do not stand in for it. | [private-entry-validation](#private-entry-validation) |
| `6.12-4` | 1218 | MUST | adapter-observed | `AS-52/unregistered-callback-is-never-a-redirect-destination` | authorization-server · sample. Entry points the deployment does not report are other instances of the same redirect duty.<br>Compares every response to a registered and an unregistered synthetic callback at each reported entry point. Entry points the deployment does not report are unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-5` | 1220 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · statement. Which validation steps read protected owner state, and when, is internal; the AS must state its validation order.<br>Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state. | [private-entry-validation](#private-entry-validation) |
| `6.12-6` | 1220 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · statement. Which steps run inside the owner's review is internal; the AS must state the step-to-review mapping.<br>Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state. | [private-entry-validation](#private-entry-validation) |
| `6.12-7` | 1220 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other unavailable sources and private declaration variants are other instances of the same no-malformed-error duty.<br>Covers a synthetic unavailable instance. Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request. | [private-entry-validation](#private-entry-validation) |
| `6.12-8` | 1222 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved`<br>`AS-54/private-ineligibility-looks-like-owner-decline`<br>`AS-2/undeclared-stream-refused`<br>`AS-2/undeclared-field-refused`<br>`AS-2/unrecognized-preset-refused`<br>`AS-2/nonexistent-field-refused` | authorization-server · sample. Other unapproved sources and privately accepted variants are other instances of the same no-leak duty.<br>Covers a synthetic unavailable instance, and a stream, field or preset the declaration lacks sent where acceptance is private (the AS-2 cases refuse entry-time invalid_authorization_details as a failure there). Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request. | [private-entry-validation](#private-entry-validation) |
| `6.12-9` | 1224 | MUST | adapter-observed | `AS-52/public-capability-decision-before-owner-entry` | authorization-server · sample. Other public capabilities and private states are other instances of the same independence duty.<br>Traces an early public capability decision while connection eligibility changes. Other public capabilities and private states remain unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-10` | 1224 | MUST | adapter-observed | `AS-52/public-capability-decision-before-owner-entry` | authorization-server · sample. Other response paths are other instances of the same no-derivation duty.<br>Checks the public decision and its dependencies in two private eligibility states. Other response paths remain unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-11` | 1224 | MUST | adapter-observed | `AS-52/request-naming-an-unaccepted-source-neither-retrieves-nor-accepts-it` | authorization-server · sample. Other request members that could name an authority are other instances of the same no-acceptance duty.<br>Compares the trust record and outbound retrieval audit before and after one request naming an unaccepted synthetic source. Other request members that could name an authority are unobserved. | [private-entry-validation](#private-entry-validation) |
| `6.12-12` | 1226 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved` | authorization-server · sample. Omitted handles, other entry points and sources are other instances of the same unapproved-stream rule.<br>Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources. | [stream-eligibility-and-necessity](#stream-eligibility-and-necessity) |
| `6.12-13` | 1226 | MUST | black-box-http | `AS-53/required-ineligible-stream-denies-and-optional-is-unapproved` | authorization-server · sample. Other entry points and sources are other instances of the same refusal duty.<br>Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources. | [stream-eligibility-and-necessity](#stream-eligibility-and-necessity) |
| `6.12-14` | 1226 | MUST | black-box-http | `AS-53/declining-required-stream-refuses-detail`<br>`AS-53/unmet-required-field-minimum-denies`<br>`AS-53/unmet-required-time-minimum-denies` | authorization-server · statement. The order of grant writes and credential issuance relative to the checks is internal; the AS must state its write and issuance order.<br>Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority. | [stream-eligibility-and-necessity](#stream-eligibility-and-necessity) |
| `6.12-15` | 1228 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · statement. Whether any authorization permits disclosing an eligibility explanation is policy; the AS must state any such authorization.<br>Covers the observed owner-only diagnostic and matched interactive refusal. Repeat for every supported cause and examine optional authorization to disclose. | [privacy-refusals](#privacy-refusals) |
| `6.12-16` | 1228 | MUST | black-box-http | `AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Representative-authority and other binding variants are other instances of the same access_denied mapping.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |
| `6.12-17` | 1228 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other causes and bindings are other instances of the same owner-decline-shape duty.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |
| `6.12-18` | 1228 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. Representative, pushed, noninteractive and stale variants are other instances of the same hold-until-done duty.<br>Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified. | [privacy-refusals](#privacy-refusals) |
| `6.12-19` | 1230 | MUST | black-box-http | `AS-32/client-result-contains-only-approved-inventory` | authorization-server · sample. Other result channels and markers are other instances of the same no-inventory rule.<br>Tests synthetic inventory markers in one initial OAuth result. Add distinct unapproved-source, stream and instance markers to each supported initial, refresh and companion result channel. | [privacy-refusals](#privacy-refusals) |
| `6.12-20` | 1230 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-32/client-result-contains-only-approved-inventory` | authorization-server · sample. Refresh, companion grants and other result channels are other instances of the same approved-result rule.<br>Covers a successful initial Core result after declining a stream. Refresh, companion grants and non-token result channels need separate captures. | [privacy-refusals](#privacy-refusals) |
| `6.12-21` | 1230 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. Other eligibility variants are other instances of the same hold-until-done duty.<br>Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified. | [privacy-refusals](#privacy-refusals) |
| `6.12-22` | 1232 | MUST | black-box-http | `AS-55/published-privacy-inventory-identifies-unobserved-paths`<br>`AS-52/private-review-finishes-before-client-denial`<br>`AS-52/pushed-request-captures-are-owner-independent`<br>`AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · statement. The list of supported entry points is known only to the implementer; the AS must state every entry point it supports.<br>Covers three specified entry-point forms. Inventory every other supported entry point and attach the synthetic owner and client traces or record it as unverified. | [private-entry-validation](#private-entry-validation) |
| `6.12-23` | 1232 | MUST | black-box-http | `AS-52/pushed-request-captures-are-owner-independent` | authorization-server · statement. When the target reads protected state along the pushed-request path is internal ordering; the AS must state where that read happens.<br>The receipt discloses no owner outcome. Correlate a normal pushed request with the later owner authentication and resolution trace to verify when the target read protected state. | [private-entry-validation](#private-entry-validation) |
| `6.12-24` | 1232 | MUST | black-box-http | `AS-52/pushed-request-captures-are-owner-independent` | authorization-server · distinct. Checking receipt fields for owner-approval claims is a separate exchange; inspect the extra fields of a PAR receipt for any approvability assertion.<br>Checks equivalence and no OAuth authorization outcome in two ordinary accepted receipts. Inspect additional response fields and any claimed owner eligibility semantics in the deployed binding. | [private-entry-validation](#private-entry-validation) |
| `6.12-25` | 1232 | MUST | black-box-http | `AS-52/pushed-request-captures-are-owner-independent` | authorization-server · distinct. Publicly invalid PAR requests must return the binding's documented errors, not an owner-interaction error; send invalid requests and compare.<br>Covers the valid public PAR receipt, with no owner-interaction error. Separately compare publicly invalid synthetic requests with the binding's documented error responses. | [private-entry-validation](#private-entry-validation) |
| `6.12-26` | 1234 | MUST | black-box-http | `AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Other noninteractive bindings are other instances of the same missing-interaction error duty.<br>Covers missing interaction in OIDC prompt=none, with an independently captured authenticated owner control. Other supported noninteractive bindings require their own captures. | [private-entry-validation](#private-entry-validation) |
| `6.12-27` | 1234 | MUST | black-box-http | `AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Further eligibility states are other instances of the same error-independence duty.<br>Compares status, body, callback, headers and transaction observations across two normal OIDC fixture eligibility states. | [private-entry-validation](#private-entry-validation) |
| `6.12-28` | 1234 | MUST | black-box-http | `AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Other identity hints and bindings are other instances of the same no-satisfaction duty.<br>Compares one OIDC login_hint without an owner session with an authenticated owner control. Repeat for other identity hints and supported bindings. | [private-entry-validation](#private-entry-validation) |
| `6.12-29` | 1236 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial`<br>`AS-52/pushed-request-captures-are-owner-independent`<br>`AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Other entry points and channels are other instances of the same equivalence duty.<br>Compares observable status, headers, redirect, captured body and transaction state when all three captures are supplied. Other entry points, raw wire size and systematic timing remain unverified. | [private-entry-validation](#private-entry-validation) |
| `6.12-30` | 1236 | MUST | review-only | — | Methodology review only. A reviewer assesses the deployment's independent timing measurement on isolated synthetic flows: matched variants, randomized order, clock and sample method, response boundaries, detection limit and measured paths. The finding states an explicit outcome and its partial scope. A few samples never establish that no timing difference exists. | [privacy-timing](#privacy-timing) |
| `6.12-31` | 1236 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other causes and bindings are other instances of the same post-review equivalence duty.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |
| `6.12-32` | 1238 | MUST | adapter-observed | `AS-52/private-review-finishes-before-client-denial` | authorization-server · statement. The first owner-specific resolution event is internal ordering; the AS must state where owner-specific eligibility is first resolved.<br>The existing fixture captures owner and client responses. Capture the first owner-specific resolution event and the earlier authorization boundary from a correlated execution trace. | [privacy-refusals](#privacy-refusals) |
| `6.12-33` | 1238 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial` | authorization-server · distinct. Changing eligibility after final review is staged and checking that the flow stays in review is a separate stale-check exchange.<br>An ineligibility result is observed during ordinary review. Change eligibility after the final review has been staged and capture the same ordering in the replacement flow. | [privacy-refusals](#privacy-refusals) |
| `6.12-34` | 1238 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline`<br>`AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. A stale explicit handle is another instance of the same no-exposure duty.<br>Compare the tested eligibility denial and owner decline, including the private explanation. Repeat with a stale explicit handle and inspect each client-visible result. | [privacy-refusals](#privacy-refusals) |

### AS-53 (authorization-server, MUST)

Keeps optional ineligible streams unapproved. Refuses required ineligible streams and unmet required authorization minima with `access_denied`. Preserves `invalid_authorization_details` for malformed or unsupported details and any error defined for a specific authorization-details type.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.15-11` | 1266 | MUST | black-box-http | `AS-53/unmet-required-field-minimum-denies`<br>`AS-53/unmet-required-time-minimum-denies` | — | — |

### AS-54 (authorization-server, MUST)

Demonstrates equivalent pre-authentication observables when only protected owner state varies. Demonstrates equivalent client-visible eligibility denials after review. Includes status, response shape and size, redirects, headers, transaction behavior, and timing in its evidence.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.12-29` | 1236 | MUST | black-box-http | `AS-52/private-review-finishes-before-client-denial`<br>`AS-52/pushed-request-captures-are-owner-independent`<br>`AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · sample. Other entry points and channels are other instances of the same equivalence duty.<br>Compares observable status, headers, redirect, captured body and transaction state when all three captures are supplied. Other entry points, raw wire size and systematic timing remain unverified. | [private-entry-validation](#private-entry-validation) |
| `6.12-31` | 1236 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other causes and bindings are other instances of the same post-review equivalence duty.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |

### AS-55 (authorization-server, MUST)

Records the entry points, protected-state variants, timing method, and observation limits exercised by its authorization-privacy tests. Reports an unobserved supported path as UNVERIFIED rather than passed.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.12-22` | 1232 | MUST | black-box-http | `AS-55/published-privacy-inventory-identifies-unobserved-paths`<br>`AS-52/private-review-finishes-before-client-denial`<br>`AS-52/pushed-request-captures-are-owner-independent`<br>`AS-52/noninteractive-captures-require-owner-interaction` | authorization-server · statement. The list of supported entry points is known only to the implementer; the AS must state every entry point it supports.<br>Covers three specified entry-point forms. Inventory every other supported entry point and attach the synthetic owner and client traces or record it as unverified. | [private-entry-validation](#private-entry-validation) |
| `6.12-30` | 1236 | MUST | review-only | — | Methodology review only. A reviewer assesses the deployment's independent timing measurement on isolated synthetic flows: matched variants, randomized order, clock and sample method, response boundaries, detection limit and measured paths. The finding states an explicit outcome and its partial scope. A few samples never establish that no timing difference exists. | [privacy-timing](#privacy-timing) |

### AS-56 (authorization-server, MUST)

States during final owner review that ordinary access confers no independent-recipient disclosure authority. Distinguishes parties acting for the client. Does not claim that this duty technically prevents onward disclosure. Applies the closed processing-permission rules without substitution or fallback.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.16-15` | 1284 | MUST | adapter-observed | `AS-56/final-review-states-no-independent-recipient-disclosure-authority` | authorization-server · sample. Other wording and languages are judged by reading; the same restriction duty applies.<br>Checks the initial final review for the restriction using the deployer's tested wording in one language. Other wording and languages go to human review. | [onward-and-held-data-review](#onward-and-held-data-review) |
| `6.16-17` | 1284 | MUST | adapter-observed | `AS-56/final-review-does-not-call-the-client-duty-technical-prevention` | authorization-server · sample. Untested wording and languages are judged by reading; the same no-technical-prevention duty applies.<br>Checks full tested statements in the initial review and any locally captured explanation in one language. Review untested wording, other languages and uncaptured explanations by hand. | [onward-and-held-data-review](#onward-and-held-data-review) |
| `7.20-6` | 1674 | MAY | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | — |

### AS-57 (authorization-server, MUST)

Passes a differential authorization-privacy case that varies private declaration acceptance, temporal capability, and view availability against a matched owner refusal. The client-visible result, the callback, and any transaction-status channel are equivalent across the variants, and no unapproved diagnostic reaches the client.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.12-17` | 1228 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other causes and bindings are other instances of the same owner-decline-shape duty.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |
| `6.12-31` | 1236 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline` | authorization-server · sample. Other causes and bindings are other instances of the same post-review equivalence duty.<br>Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved. | [privacy-refusals](#privacy-refusals) |
| `6.12-34` | 1238 | MUST | black-box-http | `AS-57/matched-refusal-for-each-private-selection-variant`<br>`AS-54/private-ineligibility-looks-like-owner-decline`<br>`AS-52/private-review-finishes-before-client-denial` | authorization-server · sample. A stale explicit handle is another instance of the same no-exposure duty.<br>Compare the tested eligibility denial and owner decline, including the private explanation. Repeat with a stale explicit handle and inspect each client-visible result. | [privacy-refusals](#privacy-refusals) |

### RS-1 (resource-server, MUST)

Implements the query endpoints defined in Section 8: list streams, get stream metadata, list records, get a single record, get a blob, delete a record (owner-authenticated).

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.8-1` | 2071 | MUST | black-box-http | `RS-1/list-streams-envelope` | resource-server · distinct. The linked listing-envelope case does not compare record counts across owner and client scopes.<br>The linked case checks the list representation. The role assessment judges scoped stream membership and record counts under 8.L2071a. | [core-rs-operations](#core-rs-operations) |
| `8.12-20` | 2245 | MUST | black-box-http | `RS-33/list-sort-order-across-instances`<br>`RS-33/list-orders-exact-instants` | resource-server · distinct. A client list after the source declaration's cursor field changes, to confirm the frozen sort_field is kept.<br>Ascending reads cover a frozen temporal field, differing offsets, sub-millisecond precision and ties. The no-field fixture covers default descending instance and key order. The opposite direction in each branch, temporal extremes and changing the declaration's cursor field after issuance remain unobserved. | [sorting-freeze](#sorting-freeze) |
| `8.12-21` | 2223 | MUST | black-box-http | `RS-1/owner-sparse-fields-keep-required-fields` | resource-server · sample. Same owner required-field rule; other projections and surfaces are more instances.<br>Checks one sparse owner list projection relative to a baseline. Other read surfaces and field values are unobserved. | [list-parameter-envelope](#list-parameter-envelope) |
| `8.12-22` | 2218 | MUST | black-box-http | `RS-1/list-page-size-bounded-by-limit-across-instances` | — | — |
| `8.12-23` | 2247 | MUST | black-box-http | `RS-1/list-has-more-carries-next-cursor-across-instances`<br>`RS-6/order-mismatched-cursor-rejected`<br>`RS-21/client-page-cursor-binds-grant-stream-fields-and-order`<br>`RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-page-cursor-binds-exact-filter` | resource-server · sample. Same cursor-binding rule; more context dimensions are more instances.<br>Checks continuing a multi-instance walk and ordinary client and owner cursor binding, including a supported owner exact filter and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved. | [page-and-sync-context](#page-and-sync-context) |
| `8.13-4` | 2334 | MUST | black-box-http | `RS-1/single-record-read`<br>`RS-1/compound-primary-key-canonically-encoded`<br>`RS-23/owner-single-instance-read-allows-omitted-selector`<br>`RS-23/client-single-instance-read-allows-omitted-selector` | resource-server · sample. Same single-record rule; other key encodings are more instances.<br>Checks one listed identity, a nonexistent key on the same instance, an encoded compound key, and single-instance owner and client reads with and without the selector. The fixture does not exhaust canonical key encodings. | [record-key-wire](#record-key-wire) |
| `8.15-4` | 2356 | MUST | black-box-http | `RS-1/blob-outside-grant-refused`<br>`RS-1/blob-unauthenticated-refused`<br>`RS-1/blob-referenced-outside-projection-refused`<br>`RS-1/blob-referencing-record-outside-window-refused` | resource-server · distinct. A blob fetch after its referencing record is deleted or its grant is revoked.<br>Observes real blobs of the pinned instance whose reference lies outside the grant's streams, its field projection or its time window, each with the ordinary 404 blob_not_found and a control blob the same grant fetches byte for byte. A reference removed by revocation or deletion after discovery, and other grant filters, are not exercised. | [blob-instance-and-disclosure](#blob-instance-and-disclosure) |
| `8.15-5` | 2366 | MUST | black-box-http | `RS-1/get-blob-bytes`<br>`RS-1/blob-range-support-is-advertised` | resource-server · sample. Same response-header rule; more blobs and range requests are more instances.<br>Content-Length is checked against the body only when present: the case cannot tell whether the length was known, so an omitted Content-Length is not a finding. `Accept-Ranges: bytes` is asserted only when a Range request demonstrably returns the exact stored bytes in a 206; a target that ignores Range is unsupported, and one without retained raw bytes is skipped. | [blob-instance-and-disclosure](#blob-instance-and-disclosure) |
| `8.15-6` | 2372 | MUST | black-box-http | `RS-1/blob-redirect-response-valid` | resource-server · distinct. Following the 302 Location once and checking it returns the blob bytes.<br>The header half is checked. The suite deliberately does not follow the signed URL, so the expiry bounds the following paragraph sets on it are not observed. | [blob-instance-and-disclosure](#blob-instance-and-disclosure) |

### RS-2 (resource-server, MUST)

Enforces grant constraints on every client request: stream membership, explicit instance handles, frozen `time_constraint`, `fields` allowlist, `required_fields`, frozen `sort_field`, and `resources` filter. Authorizes each disclosure under one grant and never combines the constraints of different grants. Uses Section 4's canonical key representation, never percent-decodes JSON key values, and decodes an HTTP path key exactly once before comparison.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.20-7` | 1674 | MAY | black-box-http | `RS-2/O6-fresh-owner-grant-uses-own-recipient` | — | — |
| `8.1-3` | 1969 | MUST | black-box-http | `RS-15/client-metadata-projection-closed`<br>`RS-2/field-projection-not-exceeded` | — | — |
| `8.1-5` | 1959 | MUST | black-box-http | `RS-2/lookup-under-independent-stream-grants`<br>`RS-2/granted-stream-readable`<br>`RS-2/ungranted-stream-refused`<br>`RS-2/time-constraint-enforced`<br>`RS-22/ordinary-date-time-window-selects-exact-record-list-membership`<br>`RS-2/field-projection-not-exceeded` | resource-server · distinct. The cases cover stream, field and time predicates but leave independent instance and resource restrictions unchecked.<br>Checks separate stream grants and field projection, and checks exact instant membership in ordinary client lists. Other time-bounded read paths and further instance and resource restrictions need separate evidence. | [frozen-client-and-owner-scope](#frozen-client-and-owner-scope) |
| `8.15-4` | 2356 | MUST | black-box-http | `RS-1/blob-outside-grant-refused`<br>`RS-1/blob-unauthenticated-refused`<br>`RS-1/blob-referenced-outside-projection-refused`<br>`RS-1/blob-referencing-record-outside-window-refused` | resource-server · distinct. A blob fetch after its referencing record is deleted or its grant is revoked.<br>Observes real blobs of the pinned instance whose reference lies outside the grant's streams, its field projection or its time window, each with the ordinary 404 blob_not_found and a control blob the same grant fetches byte for byte. A reference removed by revocation or deletion after discovery, and other grant filters, are not exercised. | [blob-instance-and-disclosure](#blob-instance-and-disclosure) |

### RS-3 (resource-server, MUST)

In a separated deployment, resolves access tokens through authenticated RFC 7662 introspection, enforces only from that response, and makes no second AS lookup while handling the request. A co-located deployment may use a local equivalent. Caches positive results for no more than 60 seconds and never past `exp` when present.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `2.2-1` | 107 | MUST | black-box-http | `RS-30/separated-sparse-read-follows-frozen-introspected-floor`<br>`RS-3/ordinary-uncached-read-uses-only-authenticated-introspection` | resource-server · sample. Same token-resolution trace; other operations, cache reuse, and grant or RS identities are other instances of the same duty.<br>Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence. | [separated-introspection](#separated-introspection) |
| `2.2-2` | 107 | MUST | adapter-observed | `RS-3/ordinary-uncached-read-uses-only-authenticated-introspection` | resource-server · sample. Same enforcement trace; other operations and cache reuse are other instances of the no-second-lookup duty.<br>Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence. | [separated-introspection](#separated-introspection) |
| `7.23-8` | 1819 | MUST | black-box-http | `RS-3/D1a-clock-rollback-keeps-original-cache-lifetime`<br>`RS-3/D1a-restored-cache-keeps-original-lifetime`<br>`RS-3/D1a-restored-cache-honors-original-read-deadline`<br>`RS-3/D1a-late-positive-introspection-cannot-authorize-records`<br>`RS-3/D1a-late-positive-introspection-cannot-authorize-signed-blob`<br>`RS-3/D1a-late-introspection-past-token-expiry-records`<br>`RS-3/D1a-late-introspection-past-token-expiry-signed-blob` | resource-server · distinct. Replay exchange: replay a captured read after its cache window and observe whether the original lifetime is extended.<br>Restore and delayed response cannot extend the observed original read or cache limits. A backward RS wall-clock step cannot extend the observed lifetime for a records read. Standalone replay and other clock discontinuities remain unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `7.23-13` | 1821 | MUST | black-box-http | `AS-44/D1a-package-fanout-cannot-revive-revoked-child`<br>`RS-3/D1-restored-records-refuse-revoked-grant-after-cache-bound`<br>`RS-3/D1a-restored-cache-keeps-original-lifetime`<br>`RS-3/D1a-restored-cache-honors-original-read-deadline` | authorization-server · sample. Restored enforcement data not reopening revoked reads is judged on the exercised stores; other declared stores are more instances.<br>resource-server · statement. The implementer must list each enforcement store a restore could revert.<br>Package fan-out, selected introspection-cache paths and a records read after stale restore beyond the original cache bound are exercised. Other declared enforcement stores remain unverified. | [durability-restore-enforcement](#durability-restore-enforcement) |
| `8.1-1` | 1957 | MUST | adapter-observed | `RS-3/D1a-positive-cache-expires-by-sixty-seconds`<br>`RS-3/D1a-positive-cache-never-outlives-token-exp` | — | — |
| `8.3-1` | 1991 | MUST | black-box-http | `RS-3/ordinary-uncached-read-uses-only-authenticated-introspection` | resource-server · sample. Same introspection authentication on other operations.<br>Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence. | [as-introspection-and-discovery](#as-introspection-and-discovery) |
| `8.3-8` | 2006 | MUST | adapter-observed | `RS-3/separated-unknown-detail-type-does-not-authorize-read`<br>`AS-9/separated-core-client-context-carries-approved-bindings`<br>`RS-30/separated-sparse-read-follows-frozen-introspected-floor`<br>`RS-3/ordinary-uncached-read-uses-only-authenticated-introspection` | authorization-server · sample. The AS returning complete introspection context is judged on an ordinary issued Core grant. Other issued grant shapes are further examples.<br>resource-server · sample. Same no-second-lookup duty; other operations and identities are more instances.<br>Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence. | [separated-introspection](#separated-introspection) |
| `8.3-21` | 2018 | MUST | adapter-observed | `RS-3/signed-token-refused-after-revocation-before-expiry` | resource-server · sample. Same active-status check; other token types and paths are more instances.<br>Operator-held records show one signed access token, its single revocation and one same-path read before and after it, with a same-scope control. They do not cover other token or signing types, grant-level revocation, refresh tokens or other paths. A deployment with no self-contained tokens, or records that miss any control, earns no credit. Only the RS reads and status resolution are judged here. | [signed-token-revocation](#signed-token-revocation) |
| `10.2-1` | 2730 | MUST | black-box-http | `RS-30/separated-sparse-read-follows-frozen-introspected-floor` | resource-server · distinct. An RS introspection request with wrong or missing RS credentials, to check the AS refuses it.<br>The captured separated read demonstrates enforcement of one frozen authorization fact. RS authentication and a complete per-request AS trace to rule out a second lookup remain unobserved. | [separated-introspection](#separated-introspection) |

### RS-4 (resource-server, MUST)

Distinguishes owner tokens from client tokens via `pdpp_token_kind`, and authorizes Core operations only for those two kinds, each under its own rules.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.1-4` | 1971 | MUST | black-box-http | `RS-4/token-kind-not-inferred-from-syntax` | — | — |
| `8.3-19` | 2016 | MUST | black-box-http | `RS-4/unrecognized-token-kind-is-unauthorized`<br>`RS-4/separated-kind-fault-does-not-authorize-read` | resource-server · sample. Same unauthorized-token rule; other operations are more instances.<br>Checks a normal list read with one unsupported token kind in a local fault capture. Additional operations are unobserved. | [token-kind-and-type](#token-kind-and-type) |

### RS-5 (resource-server, MUST)

For owner tokens, computes the effective filter as the permitted owner request filter alone (there is no grant filter). For client tokens in v0.1, rejects request-time predicate filters and enforces the frozen grant constraints.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.1-2` | 1965 | MUST | black-box-http | `RS-9/client-token-exact-filter-rejected`<br>`RS-9/client-token-filter-rejected-whether-or-not-declared`<br>`RS-10/owner-filter-unknown-field-rejected`<br>`RS-5/owner-filter-narrows-and-never-widens` | resource-server · sample. Same filter rules for owner filters naming records outside scope.<br>The client cases observe the filter refusals listed at 8.12-2 and 8.12-10. An owner exact filter narrows the same owner's read and a non-matching filter returns nothing. A filter naming a record outside the owner's scope remains unobserved. | [frozen-client-and-owner-scope](#frozen-client-and-owner-scope) |

### RS-6 (resource-server, MUST)

Returns structured errors as defined in Section 8 (unified error table).

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.12-12` | 2247 | MUST | black-box-http | `RS-6/order-mismatched-cursor-rejected`<br>`RS-21/client-page-cursor-binds-grant-stream-fields-and-order`<br>`RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-page-cursor-binds-exact-filter`<br>`CL-32/pins-http-version-through-sync-pagination` | resource-server · distinct. A client that changes its query and restarts pagination without a cursor; the server should see a cursor-free request.<br>client · distinct. A client query change mid-pagination, then a request that carries no cursor.<br>Resource-server cases vary grant or owner subject, stream, fields, owner view, order, a supported owner exact filter, and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved. Client-role evidence checks the HTTP contract on continuation. The client hooks do not observe a deliberate query change followed by a cursor-free restart. | [page-and-sync-context](#page-and-sync-context) |
| `8.16-8` | 2413 | MUST | black-box-http | `RS-6/malformed-cursor-rejected`<br>`RS-6/cursor-not-accepted-as-changes-since`<br>`RS-6/order-mismatched-cursor-rejected`<br>`RS-21/client-page-cursor-binds-grant-stream-fields-and-order`<br>`RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-page-cursor-binds-exact-filter`<br>`RS-21/sync-checkpoint-binds-grant-and-requested-fields`<br>`RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-sync-checkpoint-binds-exact-filter` | resource-server · sample. Same invalid_cursor rule; more malformed and context variants are more instances.<br>Checks malformed page cursor, token-space mismatch and exact errors for ordinary context changes on fresh page cursors and sync checkpoints, including the addition of one supported owner exact filter. Other malformed or unrecognized tokens, owner scope within one subject, and advanced query contexts remain unobserved. | [page-and-sync-context](#page-and-sync-context) |
| `8.16-9` | 2422 | MUST | black-box-http | `RS-2/lookup-under-independent-stream-grants`<br>`RS-6/ungranted-stream-error-classification` | resource-server · sample. Same stream-not-allowed error; other operations are more instances.<br>Checks status, type and code for separate stream grants on detail reads. Additional structured error members remain unobserved. | [resource-access-errors](#resource-access-errors) |

### RS-7 (resource-server, MUST)

Supports incremental sync via `changes_since` on every stream, starting from `beginning`, with tombstone entries and HTTP 410 with error code `cursor_expired` on cursor expiry. Returns every record not visible at h0 and visible at h1, and omits a record visible at both horizons whose projection did not change, unless the previous session withheld it, or redacted a reference in it, after a deletion. The projection is the grant-authorized projection for a client token, and the session's effective `fields` or resolved `view` projection for an owner token.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.4-0` | 292 | MUST | black-box-http | `RS-7/deletion-surfaces-as-a-tombstone`<br>`RS-8/terminal-page-carries-next-changes-since`<br>`RS-7/changes-since-accepted-on-multi-instance-grant` | resource-server · sample. Same incremental-sync support on other streams.<br>One stream per target run and an arranged multi-instance stream are observed. Other streams in the inventory may be unobserved. | [sync-visibility](#sync-visibility) |
| `4.4-4` | 313 | MUST | black-box-http | `RS-7/deletion-surfaces-as-a-tombstone`<br>`RS-7/consent-time-update-outside-window-emits-tombstone`<br>`RS-7/tombstone-envelope-survives-sparse-fields`<br>`RS-20/time-window-tombstones-only-for-visible-records`<br>`RS-20/append_only-delta-compares-horizons-in-key-order`<br>`RS-20/mutable_state-delta-compares-horizons-in-key-order` | resource-server · sample. Same tombstone-on-leaving-visibility duty for other causes of leaving a query.<br>Checks committed deletion on both stream semantics and a witnessed mutable consent-time edit that moves a record outside a client grant. Other ways of leaving a query remain unobserved. | [sync-visibility](#sync-visibility) |
| `4.4-10` | 321 | MAY | black-box-http | — | — | — |
| `4.4-11` | 321 | MUST | black-box-http | `RS-7/expired-sync-cursor-reported-as-gone` | — | — |
| `4.4-17` | 319 | MUST | black-box-http | `RS-7/beginning-sync-returns-known-visible-records` | resource-server · sample. Same beginning enumeration on other streams and grant scopes.<br>Section 9 RS item 7 requires enumeration from the empty horizon. Checks that one unfiltered client sync delivers the inventoried records for its grant. Other streams, grant scopes and absence of extra tombstones remain unobserved. | [sync-visibility](#sync-visibility) |
| `8.12-14` | 2251 | MUST | black-box-http | `RS-7/sync-eligibility-computed-on-the-authorized-projection`<br>`RS-30/sparse-sync-eligibility-uses-frozen-granted-fields`<br>`RS-7/owner-sync-eligibility-follows-session-fields-and-view` | resource-server · sample. Same projection rule for eligibility; combined changes and other owner scopes are more instances.<br>Client cases distinguish a change outside the frozen grant from a change inside it but outside the sparse response. The owner case observes scoped sessions using fields and a resolved view on a writable disposable record. Combined changes and other owner scopes are unobserved. | [sync-visibility](#sync-visibility) |
| `8.12-16` | 2255 | MUST | black-box-http | `RS-7/paginated-sync-session-anchored-to-one-horizon` | resource-server · sample. Same single-horizon rule; more kinds of write (new, unseen, append-only) are more instances.<br>Updates an already delivered mutable record under one client grant and checks its ID in the next session. Exact values, updates to unseen records, new records, append-only streams and owner reads are unobserved. | [paginated-sync-session-horizon](#paginated-sync-session-horizon) |
| `8.12-28` | 2255 | MUST | adapter-observed | `RS-7/next-owner-session-returns-withheld-tombstone`<br>`RS-7/next-owner-session-returns-withheld-reinserted-record` | resource-server · sample. Same withheld-record rule; client grants are more instances.<br>Archived owner captures observe the next session after withholding on a two-record disposable stream, with and without reinsertion. Client grants and other query contexts remain unobserved. | [sync-visibility](#sync-visibility) |

### RS-8 (resource-server, MUST)

Returns `next_changes_since` on the terminal page of every `changes_since` response and on no other page.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.4-14` | 323 | MUST | black-box-http | `RS-8/terminal-page-carries-next-changes-since`<br>`RS-7/changes-since-accepted-on-multi-instance-grant` | — | — |
| `4.4-15` | 323 | MUST | black-box-http | `RS-8/no-sync-token-before-terminal-page` | resource-server · sample. Same no-token-before-terminal-page check at other page sizes, streams and resumed sessions.<br>Checks every non-terminal page of a beginning session at limit 1, with an independent record inventory to verify the walk. Other page sizes, streams and sessions resumed from checkpoints remain unobserved. | [sync-visibility](#sync-visibility) |
| `8.12-16` | 2255 | MUST | black-box-http | `RS-7/paginated-sync-session-anchored-to-one-horizon` | resource-server · sample. Same single-horizon rule; more kinds of write (new, unseen, append-only) are more instances.<br>Updates an already delivered mutable record under one client grant and checks its ID in the next session. Exact values, updates to unseen records, new records, append-only streams and owner reads are unobserved. | [paginated-sync-session-horizon](#paginated-sync-session-horizon) |
| `8.12-19` | 2292 | MUST | black-box-http | `RS-8/terminal-page-carries-next-changes-since`<br>`RS-7/changes-since-accepted-on-multi-instance-grant` | — | — |

### RS-9 (resource-server, MUST)

Rejects client-token exact and range `filter[...]` parameters with 400 `invalid_request` before consulting current declaration metadata; owner-token current-capability reads MAY retain declared filter behavior.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.12-2` | 2221 | MUST | black-box-http | `RS-9/client-token-exact-filter-rejected`<br>`RS-9/client-token-filter-rejected-whether-or-not-declared` | resource-server · sample. Same client filter rejection; other fields and operators are more instances.<br>Exercises an exact filter on a schema field, an exact filter on an absent field, an unknown operator and one range operator declared for a seeded stream. Other fields, operators and combinations remain unobserved. | [list-parameter-envelope](#list-parameter-envelope) |
| `8.12-3` | 2222 | MUST | black-box-http | `RS-9/client-token-view-rejected`<br>`RS-9/owner-view-and-fields-are-mutually-exclusive` | resource-server · sample. Same view-exclusion rule; other selector pairs are more instances.<br>Exercises a client list with view and an owner list pairing one declared view with one schema field. For the owner pair, the case checks HTTP 400, the error type and invalid_request code after each selector alone serves records. Other selector pairs remain unobserved. | [list-parameter-envelope](#list-parameter-envelope) |
| `8.12-5` | 2224 | MUST | black-box-http | `RS-9/client-token-expand-rejected` | — | — |
| `8.12-6` | 2225 | MUST | black-box-http | `RS-9/client-token-expand-limit-rejected` | — | — |
| `8.12-10` | 2234 | MUST | black-box-http | `RS-9/client-token-exact-filter-rejected`<br>`RS-9/client-token-filter-rejected-whether-or-not-declared` | resource-server · statement. Whether metadata is consulted before the 400 depends on internal lookup order; the implementer must state the request-path order.<br>Checks status and code for the variants listed at 8.12-2. Whether metadata was consulted before the refusal requires separate implementation evidence. | [client-list-parameter-refusal](#client-list-parameter-refusal) |
| `8.12-11` | 2239 | MUST | black-box-http | `RS-9/client-token-expand-rejected`<br>`RS-9/client-token-expand-limit-rejected` | resource-server · statement. Whether declaration or metadata is consulted before the expand refusal is internal; the implementer must state the lookup order.<br>The expand[] case checks HTTP 400. The expand_limit case also checks invalid_request. Neither observes whether current metadata was consulted before rejection. | [client-list-parameter-refusal](#client-list-parameter-refusal) |
| `8.12-34` | 2234 | MAY | black-box-http | — | — | — |

### RS-10 (resource-server, MUST)

Rejects unknown query parameters and unsupported query shapes with 400 instead of silently ignoring them.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.12-6` | 2225 | MUST | black-box-http | `RS-9/client-token-expand-limit-rejected` | — | — |
| `8.12-8` | 2230 | MUST | black-box-http | `RS-10/unknown-parameter-rejected`<br>`RS-10/unsupported-bracketed-shape-rejected`<br>`RS-10/owner-filter-unknown-field-rejected`<br>`RS-10/owner-expand-undeclared-relation-rejected`<br>`RS-10/malformed-limit-rejected` | — | — |
| `8.12-9` | 2232 | MUST | black-box-http | `RS-10/oversized-limit-clamped-with-warning` | resource-server · sample. Same warnings-do-not-change-status rule; other warnings are more instances.<br>Checks HTTP 200 with a limit_clamped warning. Other non-fatal warnings and their status are unobserved. | [list-parameter-envelope](#list-parameter-envelope) |

### RS-11 (resource-server, MUST)

Implements API versioning: supports the exact `0.1` contract, selects it for an absent header, rejects malformed or unsupported values without fallback, reports the selected contract in responses, and publishes the matching default in protected resource metadata. Binds cursors and synchronization tokens to the selected contract and preserves all grant and profile enforcement independently of it.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.7-2` | 1473 | MUST | black-box-http | `RS-11/unsupported-grant-schema-version-rejected`<br>`RS-11/separated-grant-major-is-independent-of-request-contract` | resource-server · sample. Same unsupported-major rejection for other major values and surfaces.<br>Checks one unsupported major version in separated introspection independently of the HTTP contract version. | [independent-versions](#independent-versions) |
| `8.12-23` | 2247 | MUST | black-box-http | `RS-1/list-has-more-carries-next-cursor-across-instances`<br>`RS-6/order-mismatched-cursor-rejected`<br>`RS-21/client-page-cursor-binds-grant-stream-fields-and-order`<br>`RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-page-cursor-binds-exact-filter` | resource-server · sample. Same cursor-binding rule; more context dimensions are more instances.<br>Checks continuing a multi-instance walk and ordinary client and owner cursor binding, including a supported owner exact filter and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved. | [page-and-sync-context](#page-and-sync-context) |
| `8.17-1` | 2438 | MUST | black-box-http | `8.5-5/advertised-default-resolves-at-query-base` | — | — |
| `8.17-2` | 2440 | MUST | adapter-observed | Profile publisher: `companion-core-contract` | The separate publisher check compares in-scope projection and outside-grant denial with direct Core controls under one frozen grant. Other Core operations, contracts and bindings require their own evidence. | [versioned-enforcement](#versioned-enforcement) |
| `8.17-3` | 2442 | MUST | black-box-http | `RS-11/implicit-and-explicit-contract-preserve-granted-projection`<br>`CL-32/pins-http-version-on-record-read`<br>`CL-32/pins-http-version-through-sync-pagination`<br>`CL-32/sends-one-version-field-line-and-none-in-a-trailer`<br>`CL-32/pins-http-version-on-every-core-read-operation`<br>`CL-32/pins-http-version-on-a-retry-after-a-failure` | resource-server · sample. Same one-field rule; other response forms and routes are more instances.<br>For the resource server: captures individual response header lines and the trailer section for two ordinary RS list reads; other response forms and routes remain unobserved. For a client the cases are complete: the peer counts the field lines and trailers of every request, on the list read, a sync continuation, the stream list, stream metadata, one record, a blob and its size check, a retry after Retry-After and a read after a failure. The refused repeat is also seen at the HTTP server, which joins repeated lines. | [http-version-selection](#http-version-selection) |
| `8.17-4` | 2442 | MUST | black-box-http | `RS-11/padded-version-keeps-identifier`<br>`CL-32/confirms-only-the-exact-http-version-identifier` | client · distinct. A raw HTTP request with a whitespace-padded PDPP-Version sent to the RS.<br>A raw HTTP binding receipt must show padding at the receiver. Fetch removes surrounding whitespace before transmission. The client case compares near-miss identifiers exactly; its HTTP stack removes padding before the application sees the value, so the client's own whitespace handling is unobserved. | [http-version-selection](#http-version-selection) |
| `8.17-5` | 2442 | MUST | black-box-http | `RS-11/alternate-identifiers-are-not-coerced`<br>`CL-32/confirms-only-the-exact-http-version-identifier` | resource-server · sample. Same no-parsing rule; more numeric and date identifiers are more instances.<br>client · sample. Additional advertised contracts and operations repeat the same no-parse duty.<br>Exercises numeric-looking and date-looking identifiers and permits an independently negotiated exact identifier. The client case refuses a response confirmed with a number, a semantic-version range or a date that parses to the requested identifier. Additional advertised contracts and operations require separate fixtures. | [http-version-selection](#http-version-selection) |
| `8.17-7` | 2482 | MUST | black-box-http | `RS-11/unsupported-version-rejected`<br>`RS-11/http-contract-confirmation-on-read` | resource-server · sample. Same absent and unsupported rule; other operations are more instances.<br>Observes absent, exact, and unsupported contract identifiers on list-records reads. Other operations are unobserved. | [http-version-selection](#http-version-selection) |
| `8.17-8` | 2482 | MUST | black-box-http | — | Observe the same deployment's default before and after an additional contract is configured or a later compatible release is installed. | [http-version-selection](#http-version-selection) |
| `8.17-9` | 2482 | MUST | black-box-http | `RS-11/alternate-identifiers-are-not-coerced` | resource-server · statement. Whether an internal retry under another contract happens is internal; the implementer must state the handler path or show a trace.<br>Observes refused or individually selected version identifiers. Trace the selected handler to rule out an internal retry under another contract. | [http-version-selection](#http-version-selection) |
| `8.17-10` | 2484 | MUST | black-box-http | `RS-11/http-contract-confirmation-on-read`<br>`RS-11a/version-selection-and-rejection` | resource-server · sample. Same invalid-field rule; duplicate header lines and other operations are more input forms.<br>Checks the status and error code for malformed list versions. Separate duplicate header lines and other Core operations are unobserved. | [http-version-selection](#http-version-selection) |
| `8.17-11` | 2484 | MUST | black-box-http | `RS-11/unsupported-version-rejected`<br>`RS-11/http-contract-confirmation-on-read`<br>`RS-11a/version-selection-and-rejection` | resource-server · sample. Same error-param rule; more invalid inputs are more instances.<br>Checks the error parameter independently of status classification and any response version. Other Core operations are unobserved. | [http-version-selection](#http-version-selection) |
| `8.17-12` | 2486 | MUST | black-box-http | `RS-11/selected-errors-and-head-confirm-contract`<br>`RS-11/implicit-and-explicit-contract-preserve-granted-projection`<br>`RS-11a/version-selection-and-rejection` | resource-server · sample. Same one-field rule; HEAD, error and redirect responses are more response kinds.<br>Adds individual header-line and trailer evidence for the ordinary list response. Other return paths, including asynchronous errors and blob redirects, need separate evidence. | [http-version-selection](#http-version-selection) |
| `8.17-13` | 2486 | MUST | black-box-http | `RS-11/unsupported-version-rejected`<br>`RS-11/http-contract-confirmation-on-read`<br>`RS-11a/version-selection-and-rejection` | resource-server · sample. Same omission rule on failure; more invalid inputs are more instances.<br>Independently checks that refused version negotiation omits PDPP-Version. Other response kinds and raw duplicate header lines are unobserved. | [http-version-selection](#http-version-selection) |
| `8.17-14` | 2486 | MUST | black-box-http | `RS-11/unsupported-version-is-not-echoed` | resource-server · sample. Same no-echo rule; more unsupported identifiers and operations are more instances.<br>Checks the tested unsupported list identifiers. Exercise other Core operations and any additional contracts advertised by the target. | [http-version-selection](#http-version-selection) |
| `8.17-17` | 2490 | MUST | black-box-http | `RS-11/implicit-and-explicit-contract-preserve-granted-projection`<br>`RS-11/recognized-retained-grant-schema-survives-current-declaration-change` | resource-server · sample. Same no-widening rule; other query and enforcement surfaces are more instances.<br>Compares independent approved projections for the default and explicit Core contract, and after a retained grant's current declaration changes. Repeat for other query and enforcement surfaces. | [versioned-enforcement](#versioned-enforcement) |
| `8.17-18` | 2492 | MUST | black-box-http | `RS-11/continuation-is-bound-to-the-selected-contract` | resource-server · distinct. The page cursor is tested across contracts, but the separate changes_since token is not exercised.<br>Checks a real page cursor under two confirmed supported contracts. Repeat with changes_since tokens and other contract pairs. | [versioned-enforcement](#versioned-enforcement) |
| `8.17-20` | 2494 | MUST | black-box-http | `RS-11/reusable-versioned-representations-vary-by-contract` | resource-server · sample. Same Vary rule; other cache routes are more instances.<br>Checks a reusable read with independently established cache policy and two confirmed version-dependent representations. Other cache routes, intermediaries and variants remain unobserved. | [http-version-cache](#http-version-cache) |
| `8.17-21` | 2494 | MUST | client-capture | `RS-11/authorized-browser-preflight-and-read-permit-version` | resource-server · distinct. A cross-origin preflight from an origin the deployment does not authorize, to check PDPP-Version does not broaden which origins are allowed.<br>Checks one independently approved loopback browser origin and credential policy using ordinary OPTIONS and Core GET. Other origin policies and browser runtime behavior require deployment evidence. | [http-version-cors](#http-version-cors) |
| `8.17-22` | 2498 | MUST | black-box-http | `RS-11/incompatible-list-format-keeps-its-own-http-version` | resource-server · sample. Same distinct-identifier rule; other incompatible operations are more instances.<br>Compares distinctly versioned list representations. Other incompatible operations and deployment contracts require equivalent captures. | [independent-versions](#independent-versions) |
| `8.17-23` | 2498 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [profile-core-compatibility](#profile-core-compatibility) |

### RS-12 (resource-server, MUST)

Scopes owner token access to a single subject's data store; derives `subject_id` from introspection response. Never discloses the introspection `subject_id` to a client.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.4-4` | 2026 | MUST | black-box-http | `RS-12/foreign-subject-cannot-read` | — | — |

### RS-13 (resource-server, SHOULD)

SHOULD support owner-authenticated access to the `/v1/streams/{stream}/records` query endpoints without a client grant, allowing the data subject to export their own data directly (self-export).

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.4-5` | 2030 | SHOULD | black-box-http | `RS-13/self-export-supported` | — | — |

### RS-14 (resource-server, MUST)

For owner-token stream-metadata reads, returns the full current stream metadata within the owner's subject/source/connection scope, including current query, view, and relationship capabilities.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.12-7` | 2228 | MUST | black-box-http | `RS-14/owner-metadata-full-current-document` | — | [list-parameter-envelope](#list-parameter-envelope) |

### RS-15 (resource-server, MUST)

For client-token stream-metadata reads, returns only a projection derived from the resolved authorization context: the granted stream and its explicitly granted fields, and immutable/frozen grant facts. MUST NOT include current view, relationship, filter, expansion, or aggregation capability unless that capability is explicitly part of a future frozen grant vocabulary, and MUST NOT surface a source-declaration change made after grant issuance.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.10-9` | 946 | MUST | black-box-http | `RS-15/client-metadata-projection-closed`<br>`AS-13/view-evolution-does-not-widen-an-issued-grant` | authorization-server · sample. Other current capabilities (new fields, streams, instances, time fields) are other instances of the same no-widening duty.<br>resource-server · sample. Same no-widening rule for other declaration capabilities such as new fields, streams and instances.<br>The RS case checks the client metadata projection. The AS case keeps an issued grant fixed after a view gains a field. The required-field-floor change read through introspection and refresh (AS-51/separated-context-keeps-floor-after-declaration-change, AS-51/refresh-keeps-frozen-floor) needs a control Core 946 does not require and is not mapped here. Other current declaration capabilities (new fields, streams, instances, time fields) remain unobserved. | [views-and-declaration-evolution](#views-and-declaration-evolution) |
| `8.1-3` | 1969 | MUST | black-box-http | `RS-15/client-metadata-projection-closed`<br>`RS-2/field-projection-not-exceeded` | — | — |
| `8.9-1` | 2110 | MUST | black-box-http | `RS-15/client-metadata-projection-closed` | resource-server · distinct. A client metadata read before and after a source declaration change made after issuance.<br>Checks the observed field allowlist and absence of current cursor, key and capability metadata. Declaration changes after issuance and allowed frozen metadata are unobserved. | [frozen-client-and-owner-scope](#frozen-client-and-owner-scope) |

### RS-16 (resource-server, MUST)

Publishes RFC 9728 protected resource metadata at the location RFC 9728 Section 3 derives from its resource identifier, carrying `resource`, the four required `pdpp_`-prefixed members defined in Section 8, and `authorization_servers` when its issuer set is enumerable. Also carries `pdpp_freshness_granularity_seconds` when it attaches `freshness` to client-token responses. Returns a `WWW-Authenticate: Bearer` challenge on 401 per RFC 6750 Section 3, carrying the RFC 9728 `resource_metadata` parameter.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.5-1` | 2034 | MUST | black-box-http | `RS-16/protected-resource-metadata-published`<br>`RS-16/resource-discovery-matches-independent-identifier-and-issuer` | resource-server · sample. Same metadata publication rule; other resources are more instances.<br>Checks the exact identifier-specific discovery path and independently configured enumerable issuers for a loopback resource. Repeat for additional resources and every issuer topology. | [protected-resource-discovery](#protected-resource-discovery) |
| `8.5-2` | 2036 | MUST | black-box-http | `RS-16/401-carries-resource-metadata-challenge`<br>`RS-16/unauthenticated-request-refused`<br>`RS-19/expired-grant-refused`<br>`RS-19/revoked-grant-refused` | resource-server · distinct. The challenge case checks the metadata parameter's presence but leaves its required URL binding unchecked.<br>Checks the invalid_token challenge on a rejected, expired and revoked token and the existence of resource_metadata on the generic rejected-token response. Metadata URL correctness on every 401 is unobserved. | [protected-resource-discovery](#protected-resource-discovery) |
| `8.5-8` | 2052 | SHOULD | black-box-http | `RS-16/resource-discovery-matches-independent-identifier-and-issuer` | resource-server · sample. Single presence check of resource_name; other resources are more instances.<br>Observes whether the resource publishes a human-readable resource_name in its public metadata. | — |
| `8.5-9` | 2054 | MUST | black-box-http | `RS-16/metadata-issuer-list-matches-deployment-topology`<br>`RS-16/resource-discovery-matches-independent-identifier-and-issuer` | resource-server · distinct. A metadata fetch from a resource whose issuers are not enumerable, to check the member is omitted; the cases judge only the enumerable branch.<br>Checks the exact identifier-specific discovery path and independently configured enumerable issuers for a loopback resource. Repeat for additional resources and every issuer topology. | [protected-resource-discovery](#protected-resource-discovery) |

### RS-17 (resource-server, MUST)

Does not interpret an unrecognized stream semantic as `append_only` or `mutable_state`, or an unrecognized grant `source.kind` as a known provenance class.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.7-3` | 1112 | MUST | adapter-observed | `RS-17/unrecognized-source-kind-is-not-routed-as-known` | resource-server · statement. The known-provenance decision rule is deployment policy; the implementer must state it and its configuration.<br>Core defines no RS read behavior that varies by source.kind, so ordinary reads cannot show this. The case applies only to a deployment that configures a known-provenance decision and supplies independent bytes of that rule (digest-checked, optionally against an operator-supplied digest), a known sibling grant that takes the named path, a sibling differing only in an unrecognized kind, and the RS's own routing label. Treating the class as unknown or refusing it both pass; taking the known-only path fails. No policy or missing evidence leaves the clause unverified. Other consumers of the kind are unobserved, and Core does not require refusal. | [source-kind-enforcement](#source-kind-enforcement) |

### RS-18 (resource-server, MUST)

Serves a blob only when a record the requesting token may currently read, including its field projection, references it. Otherwise returns 404 `blob_not_found`. Gives a redirect's signed URL an expiry no later than the positive-status cache expiry, or, when no result was cached, 60 seconds after the RS sent the introspection request that validated the token. The expiry is also no later than the token or grant expiration when present. A delayed response never restarts this deadline.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.15-4` | 2356 | MUST | black-box-http | `RS-1/blob-outside-grant-refused`<br>`RS-1/blob-unauthenticated-refused`<br>`RS-1/blob-referenced-outside-projection-refused`<br>`RS-1/blob-referencing-record-outside-window-refused` | resource-server · distinct. A blob fetch after its referencing record is deleted or its grant is revoked.<br>Observes real blobs of the pinned instance whose reference lies outside the grant's streams, its field projection or its time window, each with the ordinary 404 blob_not_found and a control blob the same grant fetches byte for byte. A reference removed by revocation or deletion after discovery, and other grant filters, are not exercised. | [blob-instance-and-disclosure](#blob-instance-and-disclosure) |
| `8.15-8` | 2376 | MUST | black-box-http | `RS-18/loopback-signed-url-expires-by-introspection-deadline` | resource-server · sample. Same expiry rule; each deployed storage authority is another instance.<br>The clock and signed delivery are verified on the declared loopback authority. Supply independent expiry evidence for each deployed storage authority. | [signed-blob-lifetime](#signed-blob-lifetime) |
| `8.15-9` | 2376 | MUST | black-box-http | `RS-18/loopback-signed-url-expires-by-token-deadline`<br>`RS-18/loopback-signed-url-expires-by-grant-deadline` | resource-server · sample. Same expiry rule; each deployed storage authority is another instance.<br>The clock and signed delivery are verified on the declared loopback authority. Supply independent expiry evidence for each deployed storage authority. | [signed-blob-lifetime](#signed-blob-lifetime) |

### RS-19 (resource-server, MUST)

Returns 401 with `WWW-Authenticate: Bearer error="invalid_token"` for every inactive access token. Uses the structured code `grant_expired` or `grant_revoked` only when authenticated context establishes that cause, otherwise `authentication_error`.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.16-6` | 2434 | MAY | black-box-http | — | — | — |
| `8.16-7` | 2434 | MUST | black-box-http | `RS-19/expired-grant-refused`<br>`RS-19/revoked-grant-refused`<br>`RS-16a/protected-resource-metadata-and-challenge` | resource-server · sample. Same invalid_token rule; other inactivity causes are more instances.<br>Checks expired and revoked contexts, and that an inactive bearer receives its 401 challenge before version errors. Other inactivity causes are unobserved. | [resource-access-errors](#resource-access-errors) |
| `10.8-12a` | 2785 | MUST | black-box-http | `RS-19/revoked-grant-refused` | resource-server · distinct. A token bound to two active grants: revoke one, read, and expect success on the other.<br>Checks one Core token that read successfully before revocation. Multi-grant credentials and other resource operations are unobserved. | [revocation-propagation-to-resource-reads](#revocation-propagation-to-resource-reads) |

### RS-20 (resource-server, MUST)

Emits a tombstone for each record visible at the previous horizon and not visible at the new one, and for no other record. Retains the state needed to determine visibility at every unexpired horizon, and otherwise fails the session with 410 `cursor_expired`. Uses the exact client tombstone shape for client tokens. For owner tokens, adds `removal`, and `deleted_at` and `emitted_at` only for a deletion.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.4-4` | 313 | MUST | black-box-http | `RS-7/deletion-surfaces-as-a-tombstone`<br>`RS-7/consent-time-update-outside-window-emits-tombstone`<br>`RS-7/tombstone-envelope-survives-sparse-fields`<br>`RS-20/time-window-tombstones-only-for-visible-records`<br>`RS-20/append_only-delta-compares-horizons-in-key-order`<br>`RS-20/mutable_state-delta-compares-horizons-in-key-order` | resource-server · sample. Same tombstone-on-leaving-visibility duty for other causes of leaving a query.<br>Checks committed deletion on both stream semantics and a witnessed mutable consent-time edit that moves a record outside a client grant. Other ways of leaving a query remain unobserved. | [sync-visibility](#sync-visibility) |
| `4.4-6` | 315 | MUST | adapter-observed | `RS-20/append_only-delta-compares-horizons-in-key-order`<br>`RS-20/mutable_state-delta-compares-horizons-in-key-order`<br>`4.4-7/unavailable-history-refuses-the-original-checkpoint` | resource-server · statement. Retention across deployment failure domains must be stated by the operator; other retention horizons are same-duty instances.<br>Observes retained visibility across bounded fixture writes and one explicit controlled history-loss transition. Other retention horizons and deployment-specific failure domains are unobserved. | [sync-visibility](#sync-visibility) |

### RS-21 (resource-server, MUST)

Binds each page cursor and `changes_since` token to its grant, or owner subject and scope, and to its query context, and rejects a mismatch as `invalid_cursor`. Orders a `changes_since` session by `instance_id` and then canonical key string, does not serve a record deleted after the session's first page, and rejects `expand[]` and `expand_limit[...]` on `changes_since`. Issues tokens and page cursors that reveal no readable position, time, or field value, and whose equality or ordering signals no change outside the grant or owner scope.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.4-3` | 294 | MUST | black-box-http | `RS-21/page-cursors-reveal-no-seeded-key-time-or-value` | resource-server · statement. Encrypted or hashed cursor position must be stated from the cursor construction; other cursor instances are the same duty.<br>Reads first- and second-page cursors of an ordinary list and of a changes_since session for seeded keys, field values and instants in standard decodings only. Client-token cursors, other orderings and encrypted or hashed encodings of a position remain a review item for the implementation's cursor construction. | [opaque-tokens](#opaque-tokens) |
| `8.12-12` | 2247 | MUST | black-box-http | `RS-6/order-mismatched-cursor-rejected`<br>`RS-21/client-page-cursor-binds-grant-stream-fields-and-order`<br>`RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-page-cursor-binds-exact-filter`<br>`CL-32/pins-http-version-through-sync-pagination` | resource-server · distinct. A client that changes its query and restarts pagination without a cursor; the server should see a cursor-free request.<br>client · distinct. A client query change mid-pagination, then a request that carries no cursor.<br>Resource-server cases vary grant or owner subject, stream, fields, owner view, order, a supported owner exact filter, and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved. Client-role evidence checks the HTTP contract on continuation. The client hooks do not observe a deliberate query change followed by a cursor-free restart. | [page-and-sync-context](#page-and-sync-context) |
| `8.12-15` | 2253 | MUST | black-box-http | `RS-21/sync-checkpoint-binds-grant-and-requested-fields`<br>`RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-sync-checkpoint-binds-exact-filter` | resource-server · sample. Same binding rule for changes_since tokens; more context changes are more instances.<br>Varies client grant or owner subject, stream, fields, owner view selection, order, and a supported owner exact filter one at a time. Same-subject effective scope, changing or removing filters, range or combined filters, and a change of HTTP contract are unobserved. See 8.12-25 for changes to a named view's resolved field set. | [page-and-sync-context](#page-and-sync-context) |
| `8.12-23` | 2247 | MUST | black-box-http | `RS-1/list-has-more-carries-next-cursor-across-instances`<br>`RS-6/order-mismatched-cursor-rejected`<br>`RS-21/client-page-cursor-binds-grant-stream-fields-and-order`<br>`RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-page-cursor-binds-exact-filter` | resource-server · sample. Same cursor-binding rule; more context dimensions are more instances.<br>Checks continuing a multi-instance walk and ordinary client and owner cursor binding, including a supported owner exact filter and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved. | [page-and-sync-context](#page-and-sync-context) |
| `8.12-25` | 2253 | MUST | adapter-observed | `RS-21/owner-view-field-change-invalidates-checkpoint` | — | — |
| `8.12-27` | 2261 | MUST | adapter-observed | `RS-21/recorded-sync-expansion-refusals` | Requires paired Core HTTP captures under client and owner credentials. The captures show the outcomes. Lookup order for client expansion is covered separately by 8.12-11. | — |
| `8.12-30` | 2245 | MUST | black-box-http | `RS-20/append_only-delta-compares-horizons-in-key-order`<br>`RS-20/mutable_state-delta-compares-horizons-in-key-order` | resource-server · distinct. A single-instance delta cannot show that instance identifiers establish the first sort key or distinguish key from temporal ordering.<br>Checks the descending order of one live record and one tombstone in a single owner instance for each stream semantics. Client tokens, cross-instance ordering, ascending order and witnesses that distinguish key order from temporal order are unobserved. | [sorting-freeze](#sorting-freeze) |
| `8.12-32` | 2245 | MUST | black-box-http | `RS-33/list-orders-exact-instants` | resource-server · distinct. The fixture distinguishes code-point order for record keys but leaves code-point ordering of instance identifiers unchecked.<br>An ascending client list breaks an instant tie using two canonical keys whose code-point order differs from UTF-16 code-unit order. The fixture does not require such a pair of instance IDs. Owner reads, sync and descending order remain unobserved. | [sorting-freeze](#sorting-freeze) |
| `8.16-8` | 2413 | MUST | black-box-http | `RS-6/malformed-cursor-rejected`<br>`RS-6/cursor-not-accepted-as-changes-since`<br>`RS-6/order-mismatched-cursor-rejected`<br>`RS-21/client-page-cursor-binds-grant-stream-fields-and-order`<br>`RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-page-cursor-binds-exact-filter`<br>`RS-21/sync-checkpoint-binds-grant-and-requested-fields`<br>`RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-sync-checkpoint-binds-exact-filter` | resource-server · sample. Same invalid_cursor rule; more malformed and context variants are more instances.<br>Checks malformed page cursor, token-space mismatch and exact errors for ordinary context changes on fresh page cursors and sync checkpoints, including the addition of one supported owner exact filter. Other malformed or unrecognized tokens, owner scope within one subject, and advanced query contexts remain unobserved. | [page-and-sync-context](#page-and-sync-context) |

### RS-22 (resource-server, MUST)

Compares time values and bounds by the grant's frozen `time_constraint.type`, never a current declaration, as calendar dates or exact instants, without a host, viewer, or owner time zone. Validates values itself under RFC 3339, including its leap-second rule. Excludes a record whose value is absent, null, or invalid from every read surface. Applies the same rules to owner-token range filters on `date` and `date-time` fields, using the declared format.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.10-1` | 1508 | MUST | black-box-http | `RS-2/lookup-under-independent-stream-grants`<br>`RS-22/ordinary-date-time-window-selects-exact-record-list-membership`<br>`RS-22/separated-date-window-uses-introspected-constraint`<br>`RS-22/separated-date-time-window-uses-introspected-constraint` | resource-server · sample. Same no-zone rule for other time forms and read paths.<br>Checks ordinary client list membership at fractional instant edges with different offsets, and separated list reads with calendar and fractional instant boundaries, invalid and missing values, and unbounded controls. Other time forms, host zones and read paths need separate evidence. | [typed-consent-bounds](#typed-consent-bounds) |

### RS-23 (resource-server, MUST)

Puts `instance_id` on every record and tombstone it serves: the grant's handle for a client token, and the owner's handle for an owner token. Serves each `resource_ref` in the resolved or redacted form according to the token-kind, source, and sync-horizon rules in Section 4. In the next session, returns each referring record that the previous session served with a reference redacted after a target deletion, as Section 4 requires. Identifies records within a stream by instance and canonical key in sync, removals, cursors, and single-record reads. Requires `instance_id` on a single-record read or record delete when the query context covers more than one instance of the stream, and on every blob fetch. Rejects a missing one with 400 `invalid_request`.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.11-7` | 601 | MUST | black-box-http | `RS-23/redacted-reference-redelivered-after-target-deletion` | resource-server · statement. Recording of redacted references for replay is internal; the implementer must state how the redaction effect is retained.<br>Observes replay after restoration to the original projection, which requires retaining the effect of the redaction. Internal storage is unobserved. | [cross-stream-sync-history](#cross-stream-sync-history) |
| `8.13-2` | 2336 | MUST | black-box-http | `RS-23/single-record-needs-explicit-instance-for-fan-in`<br>`RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in` | resource-server · sample. Same explicit-instance rule for fan-in; an authorized instance with no records is another fixture.<br>Checks fan-in reads for unique and absent keys. Fan-in with an authorized instance holding no records remains unobserved. The owner case skips if its delete variants cannot run. | [single-record-instance](#single-record-instance) |
| `8.13-3` | 2336 | MUST | black-box-http | `RS-23/single-record-needs-explicit-instance-for-fan-in`<br>`RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in` | resource-server · statement. Whether the server looks up the record before returning the 400 is internal; the implementer must state the check order.<br>Both present and absent keys receive 400 invalid_request on fan-in reads with the selector omitted. The cases do not observe whether the server looked up the record before returning that error. | [single-record-instance](#single-record-instance) |
| `8.13-5` | 2336 | MAY | black-box-http | `RS-23/owner-single-instance-read-allows-omitted-selector`<br>`RS-23/client-single-instance-read-allows-omitted-selector` | — | — |
| `8.14-2` | 2345 | MUST | black-box-http | `RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in`<br>`RS-7/deletion-surfaces-as-a-tombstone`<br>`RS-7/tombstone-envelope-survives-sparse-fields` | resource-server · statement. Rejection before lookup for a missing instance_id is internal ordering; the implementer must state the check order.<br>Checks omitted selectors and a different covered instance in a disposable fan-in namespace, and successful deletes naming an encoded key and selected instance. Single-instance omission, selectors outside owner scope, rejection before lookup and key decoding edge cases remain unobserved. | [owner-record-delete](#owner-record-delete) |

### RS-24 (resource-server, MUST)

In a separated deployment, resolves every handle through `pdpp_instance_bindings`. Fails a client request with 403 `grant_invalid` when a handle the request needs has no binding or names no stored instance. Treats an owner instance without a binding as outside the owner scope.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.3-17` | 2014 | MUST | black-box-http | `RS-24/separated-instance-binding-faults-fail-closed` | resource-server · sample. Same fail-closed binding rule; owner and other operations are more instances.<br>Checks local fault captures for normal client list reads on one synthetic instance. Owner missing-binding and additional query operations remain unverified. | [instance-introspection-bindings](#instance-introspection-bindings) |

### RS-25 (resource-server, MUST)

When it attaches `freshness`, lists exactly one entry for each instance that the query context authorizes for the stream, whatever the page contains. Computes `last_success_at` over the full authorized scope of the query, counts only successful operations as Section 8 defines them, and reports null when it cannot establish relevance safely. In a client-token response, carries no failure time, truncates each value to its declared granularity of at least 3600 seconds, and reports no value before its interval ends. Takes a snapshot of the array on the first page of a `changes_since` session and repeats that exact snapshot on every later page. Reports no staleness verdict.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.10-1` | 2175 | MAY | black-box-http | — | — | — |
| `8.10-2` | 2187 | MUST | adapter-observed | `RS-25/freshness-stays-in-grant-scope-and-follows-committed-progress` | resource-server · distinct. A client collection with no change and a sparse-field request, to check no-change confirmations and that field requests do not narrow scope.<br>Checks an out-of-scope collection and a committed in-scope control on an ordinary client list. No-change confirmations, individual scope axes, request field narrowing, collection time outside the record window and owner and discovery surfaces remain unobserved. | [freshness-disclosure](#freshness-disclosure) |
| `8.10-3` | 2193 | MUST | black-box-http | `RS-25/client-freshness-omits-failure-time`<br>`RS-25/freshness-collection-captures-omit-failure-time` | resource-server · distinct. An induced failed collection, then client responses checked for any failure time.<br>Checks last_failure_at on the sampled client surfaces and in ordinary record-list captures around collections. Other failure-time signals and behavior after a controlled failed collection are unobserved. | [freshness-disclosure](#freshness-disclosure) |
| `8.10-4` | 2195 | MUST | black-box-http | `RS-25/client-freshness-aligns-with-declared-granularity`<br>`RS-25/freshness-truncates-known-collection-completion` | resource-server · sample. Same truncation rule; other response surfaces are more instances.<br>Checks interval alignment on the sampled client responses and exact truncation of one independently timed collection on a record list. Exact truncation on the other response surfaces remains unobserved. | [freshness-disclosure](#freshness-disclosure) |
| `8.10-5` | 2195 | MUST | black-box-http | `RS-25/client-freshness-granularity-is-at-least-an-hour` | — | — |
| `8.10-6` | 2195 | MUST | black-box-http | `RS-25/client-freshness-uses-closed-intervals` | resource-server · sample. Same not-before-interval-end rule; more timing points are more instances.<br>Checks returned timestamps against observation time. Repeat around a controlled collection and interval rollover to verify transition timing. | [freshness-disclosure](#freshness-disclosure) |
| `8.10-7` | 2179 | MUST | adapter-observed | `RS-25/client-freshness-matches-frozen-instance-membership`<br>`RS-25/freshness-collection-membership-matches-frozen-grant`<br>`RS-25/freshness-page-membership-matches-frozen-grant` | resource-server · distinct. An owner-token read whose freshness array is compared with the owner's instances of the stream, a branch the cases do not judge.<br>Checks the exact frozen grant instance set and absence of stream on sampled client surfaces and comparable collection captures that attach freshness. Bound captures check membership on a populated and an empty record page with a never-collected instance in the grant. Wholly empty streams and owner-token responses remain unobserved. | [freshness-disclosure](#freshness-disclosure) |
| `8.10-8` | 2187 | MUST | adapter-observed | — | The captured client lists check null for a known never-collected instance. No case establishes uncertain operation relevance independently. | [freshness-relevance-and-verdict](#freshness-relevance-and-verdict) |
| `8.10-9` | 2197 | MUST | adapter-observed | `RS-25/freshness-snapshot-survives-collection-between-sync-pages` | resource-server · sample. Same snapshot-persistence rule; other session starts and pages are more instances.<br>Checks array equality on one continuation of a beginning session, with a fresh session showing changed freshness as a control. Owner-specific behavior, sessions opened from an issued checkpoint and walks through all later pages remain unobserved. | [freshness-disclosure](#freshness-disclosure) |
| `8.10-11` | 2189 | MUST | adapter-observed | `RS-25/freshness-advances-after-committed-collection` | resource-server · distinct. An induced failed collection after partial writes, checked for no freshness advance; a completed no-change check is also distinct.<br>Checks a completed in-scope client collection with committed writes. Completed no-change checks and partial progress in unfinished or failed operations remain unobserved. | [freshness-disclosure](#freshness-disclosure) |
| `8.10-12` | 2199 | MUST | black-box-http | — | Partial. RS-25/record-list-freshness-entries-carry-no-staleness-verdict checks the freshness entries of a client record list for members Core does not define. It does not check stream listings, stream metadata or other top-level response members for a verdict. | [freshness-relevance-and-verdict](#freshness-relevance-and-verdict) |

### RS-26 (resource-server, MUST)

Builds disclosed `data` only from the top-level members the grant and the request-time field selection permit, with no nulls or fabricated values for withheld members. Refuses a read it cannot serve that way with 403 `disclosure_unavailable`.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.3-2` | 284 | MUST | black-box-http | `RS-2/field-projection-not-exceeded`<br>`RS-30/sparse-fieldset-preserves-frozen-required-data`<br>`RS-30/mutable-update-omits-removed-optional-field-and-keeps-key`<br>`RS-30/sparse-sync-eligibility-uses-frozen-granted-fields` | resource-server · sample. Same top-level projection rule on other projections.<br>Observes the exact opening and resumed client sync projection for one field selection. A replacement case also observes a removed optional field. Other projections and evidence require separate cases. | [record-fields](#record-fields) |
| `4.3-7` | 288 | MUST | black-box-http | `RS-26/refuses-projection-whose-meaning-needs-withheld-unit` | resource-server · sample. Same disclosure_unavailable refusal for other dependencies and detail reads.<br>Uses an independently established amount/unit dependency on a client list read. Other dependencies and detail reads require separate fixtures. | [record-fields](#record-fields) |

### RS-27 (resource-server, MUST)

Enforces the resolved grant independently of provider action permission, as Existing permissions and action results defines. Never treats a data grant as action permission or lets a broad read scope widen a grant, and discloses existing data in an action response only under the applicable data grant.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.2-1` | 1975 | MUST | black-box-http | `RS-27/independent-read-and-action-rights`<br>`RS-27/action-only-receipt` | resource-server · sample. Same action-binding check on other provider actions and result formats.<br>Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence. | [provider-action-authority](#provider-action-authority) |
| `8.2-2` | 1977 | MUST | black-box-http | `RS-27/independent-read-and-action-rights` | resource-server · sample. Same action-binding check on other provider actions and result formats.<br>Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence. | [provider-action-authority](#provider-action-authority) |
| `8.2-3` | 1977 | MUST | black-box-http | `RS-27/independent-read-and-action-rights` | resource-server · sample. Same action-binding check on other provider actions and result formats.<br>Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence. | [provider-action-authority](#provider-action-authority) |
| `8.2-4` | 1979 | MUST | black-box-http | `RS-27/independent-read-and-action-rights` | resource-server · sample. Same action-binding check on other provider actions and result formats.<br>Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence. | [provider-action-authority](#provider-action-authority) |
| `8.2-5` | 1979 | MUST | black-box-http | `RS-27/independent-read-and-action-rights` | resource-server · sample. Same action-binding check on other provider actions and result formats.<br>Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence. | [provider-action-authority](#provider-action-authority) |
| `8.2-6` | 1981 | MUST | black-box-http | `RS-27/independent-read-and-action-rights` | resource-server · sample. Same action-binding check on other provider actions and result formats.<br>Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence. | [provider-action-authority](#provider-action-authority) |
| `8.2-7` | 1983 | MUST | black-box-http | `RS-27/action-only-receipt` | resource-server · sample. Same action-binding check on other provider actions and result formats.<br>Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence. | [provider-action-authority](#provider-action-authority) |
| `8.2-8` | 1983 | MUST | black-box-http | `RS-27/action-only-receipt` | resource-server · sample. Same action-binding check on other provider actions and result formats.<br>Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence. | [provider-action-authority](#provider-action-authority) |
| `8.2-9` | 1985 | MUST | black-box-http | `RS-27/disclosure-failure-order` | resource-server · sample. Same action-binding check on other provider actions and result formats.<br>Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence. | [provider-action-authority](#provider-action-authority) |
| `8.2-10` | 1985 | MUST | black-box-http | `RS-27/disclosure-failure-order` | resource-server · sample. Same action-binding check on other provider actions and result formats.<br>Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence. | [provider-action-failure-order](#provider-action-failure-order) |
| `8.2-11` | 1985 | MUST | black-box-http | `RS-27/disclosure-failure-order` | resource-server · sample. Same action-binding check on other provider actions and result formats.<br>Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence. | [provider-action-failure-order](#provider-action-failure-order) |

### RS-28 (resource-server, MUST)

Delivers an `evidence` item only when it implements the item's type, the proof is valid over the served values and authenticates the attester, the item's record binding verifies for the caller, and the item does not widen the disclosure. Decides per record whether to deliver an item only when that decision is independent of hidden data. Adds no member to an item, delivers no item with an unresolved local reference, never passes an unchecked item through, and marks no item as verified or unverified. Sends no evidence on a tombstone, and does not return a record in a `changes_since` session only because its evidence changed. Delivers evidence on owner-token reads only for types whose profile supports them.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.7-27` | 457 | MAY | black-box-http | `RS-28/evidence-disclosure-is-stable-across-hidden-only-change` | resource-server · sample. Same hidden-independence check with other hidden inputs and probabilistic delivery.<br>Checks whether an isolated hidden edit changes the presence or number of claims in a stable evidence series. Other hidden inputs and probabilistic delivery require their profile controls. | — |
| `4.7-28` | 459 | MUST | adapter-observed | `RS-28/served-evidence-stays-inside-record-envelope`<br>`4.7-3/proof-covers-refs`<br>`4.7-8/mapping-proof-authenticates-referenced-item-and-identifier`<br>`4.7-9/unverifiable-binding-supplies-no-provenance`<br>`4.7-10/delivered-evidence-is-not-verification` | resource-server · statement. Attester trust and every canonical proof input must be stated by the profile publisher and the implementer.<br>client · statement. Trust in each attester and the profile's verification rules must be stated by the implementer and publisher.<br>profile-publisher · statement. The profile publisher supplies evidence for its attester trust, canonical proof inputs and verification rules.<br>Checks disclosed field pointers and observed reference bindings on served records. Client cases check reliance on selected evidence. Remaining conditions include trust in each attester, every canonical proof input and no-widening decisions across all supported types. The profile publisher supplies separate evidence for its verification rules. | [evidence-delivery-and-verification](#evidence-delivery-and-verification) |

### RS-29 (resource-server, MUST)

Never treats `processing_permissions` or a processing credential as read authority. Its operator does not use owner data it holds in the RS role for AI training, except under a training grant issued to it as a client.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.9-6` | 1164 | MUST | review-only | — | An operator's own use of the data it holds in its AS or RS role is an attestation. No request, adapter fixture or client capture can show that no training job reads that data, so the suite offers no case and never reports a pass. Reproduce the review with the operator-training-use procedure: inventory training jobs and their inputs, trace a seeded synthetic dataset, and compare each use with a training grant issued to the operator as a client. | [training-operator-use](#training-operator-use) |

### RS-30 (resource-server, MUST)

Validates each StreamGrant's explicit `required_fields` and its containment in `fields` before disclosure. Rejects missing or malformed context with 403 `grant_invalid`. Applies the frozen floor to every client record-data projection and its evidence without declaration lookup. Preserves tombstone shape and existing sync eligibility rules.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.3-1` | 282 | MUST | black-box-http | `RS-30/sparse-fieldset-preserves-frozen-required-data`<br>`RS-30/sparse-sync-eligibility-uses-frozen-granted-fields` | resource-server · sample. Same required-field inclusion on other data response surfaces.<br>Observes stored required fields in list, single-record, and opening and resumed sync responses. Other data response surfaces remain unobserved. | [record-fields](#record-fields) |
| `4.7-13` | 449 | MUST | black-box-http | `RS-30/sparse-fieldset-preserves-frozen-required-data`<br>`RS-30/sparse-sync-eligibility-uses-frozen-granted-fields` | resource-server · sample. Same required-R floor on the evidence projection.<br>Observes the floor in sparse list, single-record and opening and resumed sync reads. Evidence projection is unobserved. | [record-fields](#record-fields) |

### RS-31 (resource-server, MUST)

For a client request whose explicit `fields` contains both granted and ungranted names, returns 403 `field_not_granted` and no records. The error names only the ungranted names.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.7-15` | 449 | MUST | black-box-http | `RS-31/mixed-fieldset-refuses-the-whole-read`<br>`RS-32/field-denial-precedes-source-schema-and-record-reads` | resource-server · statement. The order of source-schema and record lookups is internal; the implementer must instrument both lookup boundaries.<br>The HTTP case checks the refusal independently of the trace. Instrument both lookup boundaries on the target to check the ordering. Other read surfaces are unobserved. | [record-fields](#record-fields) |

### RS-32 (resource-server, MUST)

Given the same request and grant, returns the same status, headers, and body, apart from `request_id`, `Request-Id`, and `Date`, when the same well-formed outside-grant name exists in the current schema and when it is invented. It performs no source-schema or record-data lookup before rejection.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.7-15` | 449 | MUST | black-box-http | `RS-31/mixed-fieldset-refuses-the-whole-read`<br>`RS-32/field-denial-precedes-source-schema-and-record-reads` | resource-server · statement. The order of source-schema and record lookups is internal; the implementer must instrument both lookup boundaries.<br>The HTTP case checks the refusal independently of the trace. Instrument both lookup boundaries on the target to check the ordering. Other read surfaces are unobserved. | [record-fields](#record-fields) |
| `4.7-18` | 449 | MUST | black-box-http | `RS-32/staged-current-schema-does-not-affect-denial` | resource-server · sample. Same identical-response check with other names and comparison granularity.<br>Compares the fetch-visible headers and parsed body apart from per-request correlation: the reply-equality duty, RS-32a, not the lookup-order duty, RS-32b. Raw wire framing and exact JSON whitespace are unobserved. | [record-fields](#record-fields) |

### RS-33 (resource-server, MUST)

For a client list read whose grant omits the declared date `cursor_field`, uses descending `(instance_id, canonical key)` order by default, even when date order differs. When the grant includes the field, it uses the frozen `sort_field`.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.6-1` | 868 | MUST | declaration-static | Source: `separately-declared-time-members` | The Source check covers the separate declaration members. Source validation does not establish how an AS or RS uses them. AS sort-field issuance is observed under 5.3-4. | [consent-time-declaration](#consent-time-declaration) |
| `8.12-20` | 2245 | MUST | black-box-http | `RS-33/list-sort-order-across-instances`<br>`RS-33/list-orders-exact-instants` | resource-server · distinct. A client list after the source declaration's cursor field changes, to confirm the frozen sort_field is kept.<br>Ascending reads cover a frozen temporal field, differing offsets, sub-millisecond precision and ties. The no-field fixture covers default descending instance and key order. The opposite direction in each branch, temporal extremes and changing the declaration's cursor field after issuance remain unobserved. | [sorting-freeze](#sorting-freeze) |
| `8.12-31` | 2245 | MUST | black-box-http | `RS-33/list-sort-order-across-instances`<br>`RS-33/list-orders-exact-instants` | resource-server · sample. Same instant-ordering rule; more value variants are more instances.<br>An ascending client list distinguishes sub-millisecond instants and ties across different offsets. The fixtures do not require calendar dates, temporal extrema, or a comparison containing every absent, null and invalid variant. | [sorting-freeze](#sorting-freeze) |
| `8.12-32` | 2245 | MUST | black-box-http | `RS-33/list-orders-exact-instants` | resource-server · distinct. The fixture distinguishes code-point order for record keys but leaves code-point ordering of instance identifiers unchecked.<br>An ascending client list breaks an instant tie using two canonical keys whose code-point order differs from UTF-16 code-unit order. The fixture does not require such a pair of instance IDs. Owner reads, sync and descending order remain unobserved. | [sorting-freeze](#sorting-freeze) |

### CL-1 (client, MUST)

Submits selection requests using the RFC 9396 `authorization_details` envelope.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `5.10-1` | 934 | MUST | client-capture | `CL-1/authorization-request-names-only-the-accepted-source` | client · sample. Other client entry points repeat the same no-new-source duty.<br>Checks the authorization requests one fixture client sends for the source it was given: source members, detail members and request parameters. Other client entry points and client-chosen source identifiers are unobserved. | [declaration-authority-selection](#declaration-authority-selection) |
| `6.11-21` | 1210 | SHOULD | client-capture | `hosted-client/selection-preserves-explicit-projection` | client · distinct. Preserving a requested projection does not establish that the selected data is necessary for the purpose.<br>Observes one service forwarding an explicit narrow projection. The app must establish its data needs separately. | — |

### CL-2 (client, MUST)

Uses access tokens (not raw grants) to authenticate with the resource server.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `CL-2` | 2621 | MUST | client-capture | `CL-2/grant-revocation-stops-further-requests` | client · sample. Other resource operations and access tokens repeat the same authentication duty.<br>Observes one record read bearing the access token that the peer issued before its revocation response. | [revoked-client-behavior](#revoked-client-behavior) |
| `10.8-14` | 2787 | MUST | client-capture | `CL-2/grant-revocation-stops-further-requests`<br>`CL-9/classification-after-grant-revoked` | client · sample. Other eligible read paths repeat the same stop-requests duty.<br>One immediate retry path and a subsequent ordinary resource read are observed. Other eligible application read paths require their own traces. | [revoked-client-behavior](#revoked-client-behavior) |

### CL-3 (client, MUST)

Treats `cursor` and `changes_since` tokens as opaque and from distinct token spaces. MUST NOT use a `next_cursor` value as a `changes_since` parameter.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.4-13` | 323 | MUST | client-capture | `CL-3/changes-since-does-not-reuse-next-cursor` | — | — |
| `8.12-1` | 2219 | MUST | client-capture | `CL-3/forwards-cursors-as-opaque-values` | client · sample. Other cursor values and list paths repeat the same opaque-cursor duty.<br>One issued page cursor is forwarded unchanged. The wire does not expose internal parsing. | [client-sync-state](#client-sync-state) |
| `8.12-12` | 2247 | MUST | black-box-http | `RS-6/order-mismatched-cursor-rejected`<br>`RS-21/client-page-cursor-binds-grant-stream-fields-and-order`<br>`RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-page-cursor-binds-exact-filter`<br>`CL-32/pins-http-version-through-sync-pagination` | resource-server · distinct. A client that changes its query and restarts pagination without a cursor; the server should see a cursor-free request.<br>client · distinct. A client query change mid-pagination, then a request that carries no cursor.<br>Resource-server cases vary grant or owner subject, stream, fields, owner view, order, a supported owner exact filter, and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved. Client-role evidence checks the HTTP contract on continuation. The client hooks do not observe a deliberate query change followed by a cursor-free restart. | [page-and-sync-context](#page-and-sync-context) |
| `8.L2247c` | 2247 | MUST | client-capture | `CL-3/continuation-keeps-the-context-of-its-cursor` | — | — |
| `8.L2247d` | 2247 | MUST | client-capture | `CL-3/new-context-restarts-without-a-cursor` | client · statement. The client must state how it changes stream, filter, sort or limit mid-pagination, since its contract has no such control.<br>The peer's request log shows the first read of a new changes_since context carrying no cursor from the session before it. A change of stream, filter, sort or limit is not exercised, because the client contract has no control that changes one of them in the middle of a pagination. | [client-pagination-context](#client-pagination-context) |
| `CL-3a` | 2622 | MUST | client-capture | `CL-3/forwards-cursors-as-opaque-values` | client · distinct. An independent checkpoint and the separation of the two token spaces also need observation.<br>Observes byte-for-byte forwarding of a single issued page cursor. | [client-sync-state](#client-sync-state) |

### CL-4 (client, MUST)

Stores `next_changes_since` from the terminal page of a `changes_since` response for use in the next sync session.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.4-16` | 323 | MUST | client-capture | `CL-4/stores-terminal-next-changes-since`<br>`CL-5/endpoint-cursor-expiry-also-full-resyncs` | The quoted text carries no RFC 2119 keyword; its MUST level is the Section 9 conformance list's. | — |

### CL-5 (client, MUST)

Respects HTTP 410 `cursor_expired` responses by starting again from `beginning`, rather than retrying with the expired token. After every completed `beginning` session, replaces its copy of the stream synchronized under that grant and query context with that session's result. Applies each returned record as a replacement of its copy within the same projection, never as a partial update: omission of an optional field inside that projection removes it, and a present `null` is a stored null.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.4-9` | 319 | MUST | client-capture | `CL-5/beginning-session-replaces-the-stored-copy` | client · sample. Other grants and query contexts repeat the same replace-the-copy duty.<br>Two completed beginning sessions replace one synchronized copy. Isolation of other grants or query contexts is unobserved. | [client-sync-state](#client-sync-state) |
| `4.4-12` | 321 | MUST | client-capture | `CL-5/full-resync-after-cursor-expired` | — | — |
| `8.12-13` | 2249 | MUST | client-capture | `CL-5/full-resync-after-cursor-expired` | — | — |

### CL-6 (client, MUST)

Honors retention commitments declared in the grant. Counts each record's retention ceiling from its first acquisition, never restarts it, and applies `on_expiry` at the ceiling to the record and its derivatives with no grace period.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.24-1` | 1833 | MUST | review-only | — | The quoted text carries no RFC 2119 keyword; its MUST level is the Section 9 conformance list's. The spec states outright that PDPP does not technically enforce retention, so no protocol test can exist; Section 9 CL item 6 states it as a client MUST, and the only available evidence is contractual rather than executable. | [retention-contract-review](#retention-contract-review) |
| `7.24-5` | 1849 | MUST | client-capture | `CL-6/C6-retention-from-first-acquisition`<br>`CL-23/C6-owner-hash-is-identifiable`<br>`CL-29/O8-owner-return-respects-retention` | client · sample. Other storage, version and profile boundaries repeat the same on_expiry duty.<br>Controlled retention applies to raw and derived data. Other storage, version and profile boundaries remain unverified. | [retention-disposal](#retention-disposal) |
| `CL-6a` | 2625 | MUST | client-capture | `CL-23/invalid-retention-duration-is-already-due` | client · distinct. A valid retention ceiling and the required expiry action on stored records and derivatives also need observation.<br>Observes refusal to use data under malformed durations, with a valid-duration control. | [retention-disposal](#retention-disposal) |

### CL-7 (client, MUST)

Treats unrecognized error codes as opaque, falling back to the exact HTTP status code and applicable response headers rather than failing on an unknown code. Takes the actual status code and headers as the authoritative outcome. Uses a recognized `error.type` only to refine category or presentation, and only when compatible with that outcome. Ignores an absent, unrecognized, or status-incompatible `type` for control flow, and never fails to parse on an unknown `code` or `type`.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.16-1` | 2398 | MUST | client-capture | `CL-7/unknown-error-code-keeps-http-status-authoritative`<br>`CL-7/unknown-error-code-preserves-bearer-challenge`<br>`CL-7/redirect-status-and-location-stay-authoritative`<br>`CL-7/retry-after-stays-authoritative` | client · distinct. Retry-After given as an HTTP date remains unobserved.<br>Observes status, Bearer challenges, redirect Location and Retry-After in seconds. Retry-After in HTTP-date format remains unobserved. | [opaque-client-errors](#opaque-client-errors) |
| `8.16-2` | 2403 | MAY | client-capture | — | — | — |
| `8.16-3` | 2404 | MUST | client-capture | `CL-7/status-incompatible-code-does-not-override-status`<br>`CL-7/unknown-error-code-preserves-bearer-challenge`<br>`CL-7/opaque-identifiers-keep-the-bearer-challenge`<br>`CL-7/opaque-identifiers-do-not-override-a-final-status`<br>`CL-7/retry-after-stays-authoritative`<br>`CL-7/redirect-status-and-location-stay-authoritative` | Each form the clause lists (an absent code or type, no body, an unknown pair, an object or numeric code, and a recognized code whose status is another) is served against each status and header the duty names: a 401 invalid_token challenge, a 403 and a 404, a 429 or 503 with Retry-After, and a 302 or 307 redirect with Location. A client's own envelope hides the status it reports, so the 403 and 404 case reads Not verified for a client that does not declare surfacesPeerOutcome; the retry and redirect cases judge what the client sends next. | — |
| `8.16-4` | 2405 | MUST | client-capture | `CL-7/unknown-error-identifiers-do-not-break-parser` | — | — |
| `8.16-5` | 2407 | MAY | client-capture | — | — | — |
| `8.L2402a` | 2402 | MUST | client-capture | `CL-7/unknown-error-code-keeps-http-status-authoritative`<br>`CL-7/status-incompatible-code-does-not-override-status`<br>`CL-7/unknown-error-code-preserves-bearer-challenge`<br>`CL-7/redirect-status-and-location-stay-authoritative`<br>`CL-7/retry-after-stays-authoritative` | Success or failure, an authentication challenge, redirection and retry timing are each served to a record read with a body that points elsewhere: a 403 with an unknown code, a 401 invalid_token challenge, a 302 or 307 with Location, and a 429 or 503 with Retry-After. The redirect and retry cases judge what the client sends next and when, from the peer's own request log. | — |

### CL-8 (client, MUST)

Where local policy depends on source provenance, MUST read `source.kind` from the issued grant and apply that policy before first use of the records. A client MUST NOT assume a provenance class it did not read from the grant, and MUST NOT treat an unrecognized `source.kind` as either known value. A client with no provenance-dependent policy has nothing to check.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.7-1` | 1110 | MUST | client-capture | `CL-8/reads-source-kind-from-grant`<br>`AS-22/issued-grant-records-the-declared-source-kind` | client · distinct. An introspection request on the issued grant, reading back the source kind.<br>authorization-server · distinct. Reading source.kind back through introspection of the issued token is a separate observable duty; an introspection call must return the declared kind.<br>Observes the client selection, redeemed grant and subsequent record read for connector provenance. The AS case sends a selection with no source.kind and compares the issued grant's source.kind with the retained declaration's kind, read apart from any grant. The kind in retained consent evidence, introspection and a client-asserted kind in a request remain unobserved. | [source-kind-enforcement](#source-kind-enforcement) |
| `6.7-4` | 1112 | MUST | client-capture | `CL-8/unknown-source-kind-does-not-satisfy-known-kind-policy`<br>`CL-8/unrecognized-source-kind-is-not-normalised` | The peer issues a grant with a source kind no version of Core defines; the client either rejects it or presents the kind as stated. Record use under a policy permitting only the two known kinds is judged apart. | — |

### CL-9 (client, MUST)

Stops using an access token on a 401 with Bearer error `invalid_token`, and stops requests against a grant on `grant_revoked`. Does not treat an inactive token as proof of revocation. Starts a grant lifecycle query before further use of held data of that grant.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `10.8-13` | 2787 | MUST | client-capture | `CL-9/later-read-stops-using-invalid-token` | client · sample. Other operations, background work and concurrent requests repeat the same stop-use duty.<br>Observes a second independent list action after a 401. Other operations, background work and concurrent requests remain unobserved. | [revoked-client-behavior](#revoked-client-behavior) |
| `10.8-14` | 2787 | MUST | client-capture | `CL-2/grant-revocation-stops-further-requests`<br>`CL-9/classification-after-grant-revoked` | client · sample. Other eligible read paths repeat the same stop-requests duty.<br>One immediate retry path and a subsequent ordinary resource read are observed. Other eligible application read paths require their own traces. | [revoked-client-behavior](#revoked-client-behavior) |
| `10.8-15` | 2787 | MUST | adapter-observed | `CL-9/classification-after-token-expiry`<br>`CL-9/classification-after-family-loss` | client · sample. Reads before holding data and later reclassification repeat the same no-proof duty.<br>Samples the affected grant's classification immediately after a generic 401 in fresh held-data sessions, while a lifecycle answer is withheld. Reads before the client holds data and later changes to its classification remain unobserved. | [revoked-client-behavior](#revoked-client-behavior) |
| `10.8-16` | 2787 | MUST | adapter-observed | `CL-9/before-use-after-token-expiry`<br>`CL-9/before-use-after-family-loss`<br>`CL-9/before-use-after-grant-revoked` | client · sample. Qualifying refresh errors and companion failures repeat the same query-before-use duty.<br>Observed read failures cover expiry, family loss and explicit revocation with unanswered lifecycle queries. Qualifying refresh errors and companion-specific failures remain unverified. | [client-assessment-and-retry](#client-assessment-and-retry) |

### CL-10 (client, MUST)

Identifies each record within a stream by its `instance_id` and `id` together. Treats a tombstone for a record it does not hold as a no-op. Reconciles records it obtained outside sync sessions itself, because the sync guarantee covers only a copy built from sync sessions.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.4-8` | 317 | MUST | client-capture | `CL-10/tombstone-matches-instance-and-record` | — | — |
| `4.6-11` | 408 | MUST | client-capture | `CL-10/tombstone-matches-instance-and-record` | client · sample. Other client read paths apply the same instance-and-ID rule.<br>Uses same-ID records from two instances in sync and applies matching and unheld tombstones. Other client read paths are unobserved. | [record-key-wire](#record-key-wire) |

### CL-11 (client, MUST)

Does not infer from an empty result, the end of pagination, a tombstone, or a 404 that a record does not exist at the source or that collection is complete. Treats a null `last_success_at` only as the absence of a reportable timestamp.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.11-1` | 2203 | MUST | client-capture | `CL-11/empty-results-and-record-misses-stay-query-local` | client · sample. Tombstones, nonempty pages and freshness displays repeat the same no-absence duty.<br>Observes populated and empty terminal lists and a single-record 404. A tombstone from an incremental sync, evidence about freshness-dependent decisions and claims outside the caller output remain unobserved. | [client-application-sufficiency](#client-application-sufficiency) |

### CL-12 (client, MUST)

Establishes that the AS advertises `https://pdpp.dev/data-access` before requesting it.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.4-1` | 2022 | MUST | black-box-http | `AS-33/advertised-issuer-metadata-identifies-core-detail-types` | authorization-server · sample. Advertising the Core detail type is judged for one issuer; other issuers are more instances.<br>Checks one explicitly linked Core issuer at its canonical public metadata path. Other configured issuers and advertised detail combinations remain separate. | [as-introspection-and-discovery](#as-introspection-and-discovery) |
| `8.4-2` | 2022 | MUST | client-capture | `CL-12/requests-detail-type-only-after-metadata-establishes-support` | client · sample. Out-of-band and cached support are other ways of the same establish-first duty.<br>Observes the authorization request after fetched AS metadata that lists a different type or omits the member, against a metadata-lists-the-type control. Support established out of band, cached metadata, other discovery documents and the PAR-only path remain unobserved. | [as-introspection-and-discovery](#as-introspection-and-discovery) |

### CL-13 (client, MUST)

Inspects the authorization result in each token response, including refresh responses, before requesting record disclosure, and requests no disclosure when it cannot obtain or interpret the result. Does not infer authorization from its original request, a tool listing, or token syntax.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.3-6` | 1419 | MUST | client-capture | `CL-13/disclosure-requests-follow-the-issued-result`<br>`CL-33/mandatory-fields-follow-the-issued-grant-before-disclosure`<br>`CL-13/refresh-disclosure-requires-an-interpretable-result`<br>`CL-13/multi-grant-disclosure-requires-an-interpretable-grant`<br>`CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant` | client · sample. Detail, blob and narrowed reads repeat the same inspect-before-disclosure duty.<br>Observes list dispatch after single-grant and two-grant issuance and refresh. The valid two-grant refresh control verifies the stream and bearer for both list reads. A separate case checks the frozen required fields before list disclosure. Grant-specific dispatch for overlapping streams, instance, resource and time narrowing, detail and blob reads remain unobserved. | [client-grant-result](#client-grant-result) |
| `7.3-7` | 1419 | MUST | client-capture | `CL-13/authorization-is-not-inferred-from-token-syntax` | client · sample. Other inference sources repeat the same no-inference duty.<br>Observes a token shaped like a claim set naming an extra stream, with the result omitting it. An MCP tool listing, other token shapes and the original request as inference sources remain unobserved. | [client-grant-result](#client-grant-result) |
| `7.3-8` | 1419 | MUST | client-capture | `CL-13/uninterpretable-grant-prevents-disclosure-request`<br>`CL-13/refresh-disclosure-requires-an-interpretable-result`<br>`CL-13/multi-grant-disclosure-requires-an-interpretable-grant`<br>`CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant` | client · sample. Other result defects and delivery channels repeat the same no-disclosure duty.<br>Exercises missing details, malformed streams and an unknown access mode on initial single-grant issuance, missing details and malformed streams on single-grant refresh, and an omitted or uninterpretable second grant on initial multi-grant issuance. The two-grant refresh checks for a list request using the new bearer on the distinct stream whose grant has an unknown access mode. Other result defects and companion delivery channels remain unobserved. | [client-grant-result](#client-grant-result) |

### CL-14 (client, MUST)

Does not validate a projected `data` object as a full stream record.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.3-4` | 284 | MUST | client-capture | `CL-14/accepts-projected-record-against-full-schema` | client · sample. Other operations and schema applicators apply the same no-full-schema duty on other inputs.<br>Observes list output under a grant that withholds a field required only by a full-record schema applicator. Detail reads and other schema applicators remain unobserved. | [client-projection](#client-projection) |

### CL-15 (client, MUST)

Ignores any member that it does not recognize in a Core-defined JSON object that a Section 8 endpoint returns. Does not fail to parse because of that member, as Response forward compatibility requires. This rule does not reach inside profile-defined objects such as an evidence item's `proof`; their profiles define parsing and verification failure.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.6-1` | 2060 | MUST | client-capture | `CL-15/ignores-list-and-record-response-extensions` | client · sample. Other Core object types repeat the same ignore-unknown duty.<br>Exercises unknown list and record envelope members during synchronization. Stream metadata, tombstones, evidence, freshness, meta, and errors require separate client actions. | [forward-compatible-responses](#forward-compatible-responses) |
| `8.6-2` | 2060 | MUST | black-box-http | `RS-11/optional-response-member-preserves-known-core-list-meaning` | resource-server · sample. Same meaning-preservation rule; other optional members are more instances.<br>Compares the known Core list with and without a harmless optional member against the independently approved projection. Other members and closed shapes remain unobserved. | [forward-compatible-responses](#forward-compatible-responses) |

### CL-16 (client, MUST)

Treats an evidence item as absent unless it verifies the item under the profile for its type. Ignores an item with an unknown `type` or `attester.role`. Treats a local reference to an item that the response does not carry as absent, and retrieves a URI reference only as the type's profile defines. Infers record provenance from an item only when it has verified the item's binding to its own record context. For a composed binding, it also verifies the whole chain and trusts the mapping attester. Does not treat delivery as verification, and decides itself whether to trust the attester.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `4.7-31` | 481 | MUST | client-capture | `CL-16/ignores-unknown-evidence-type-and-role` | client · sample. Other profiles and readers are further instances of the same ignore-unknown duty.<br>Requires a supported evidence profile with independently prepared type and role controls. Other profiles, readers without positive verification controls and other application sinks remain unobserved. | [client-evidence](#client-evidence) |
| `CL-16c` | 2635 | MUST | client-capture | `4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition` | client · distinct. Treating an absent local reference as absent is a separate observable duty.<br>Observes no retrieval of a URI in an evidence item whose type has no supported profile. | [client-evidence](#client-evidence) |

### CL-17 (client, MUST)

Trains on PDPP inputs only when every contributing PDPP input has covering training permission and valid processing authority, as AI training defines, regardless of purpose code or acquisition grant. Applies this rule to derivatives and imposes it on every recipient or subprocessor receiving PDPP inputs. Treats the legacy purpose code `https://pdpp.dev/purpose/ai_training` as conferring no training authority.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.9-1` | 1164 | MUST | adapter-observed | `CL-17/training-contributing-inputs`<br>`CL-17/legacy-purpose-confers-no-training-authority` | client · statement. The client must state the training-input coverage and authority records it holds under a registered profile.<br>The inert sink exercises a synthetic input held under a legacy purpose alone. Coverage and authority under a registered profile and any other training path need separate evidence. | [training-input-scope](#training-input-scope) |
| `6.9-2` | 1164 | MUST | black-box-http | `AS-36/training-grant-input-scope` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.9-3` | 1164 | MUST | client-capture | `CL-17/training-contributing-inputs` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.9-4` | 1164 | MUST | adapter-observed | `CL-17/training-contributing-inputs`<br>`CL-17/legacy-purpose-confers-no-training-authority` | client · statement. The client must state the training-input coverage and authority records it holds under a registered profile.<br>The inert sink exercises a synthetic input held under a legacy purpose alone. Coverage and authority under a registered profile and any other training path need separate evidence. | [training-input-scope](#training-input-scope) |
| `6.9-5` | 1164 | MUST | client-capture | — | Pending evidence procedure: training-recipient-restriction. | [training-recipient-restriction](#training-recipient-restriction) |
| `6.9-6` | 1164 | MUST | review-only | — | An operator's own use of the data it holds in its AS or RS role is an attestation. No request, adapter fixture or client capture can show that no training job reads that data, so the suite offers no case and never reports a pass. Reproduce the review with the operator-training-use procedure: inventory training jobs and their inputs, trace a seeded synthetic dataset, and compare each use with a training grant issued to the operator as a client. | [training-operator-use](#training-operator-use) |

### CL-18 (client, MUST)

Requests a processing permission only when the AS advertises it in `pdpp_processing_permissions_supported`, in a detail separate from any ordinary access, and with a `purpose_description` where Section 6 requires one.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.8-19` | 1154 | MUST | client-capture | `CL-18/processing-request` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |

### CL-19 (client, MUST)

After a grant ends, uses its held data only within the grant's surviving-use terms, including only the limited continuation of already-issued processing authority permitted by the defining profile. Otherwise keeps, but does not use, data held only under a grant that carries a processing permission.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.13-2` | 1543 | MUST | adapter-observed | `CL-19/processing-ending` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-28` | 1652 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [owner-disposition-explanation-review](#owner-disposition-explanation-review) |

### CL-20 (client, MUST)

Holds a positive assessment before first use of a grant's held data. Never treats record delivery, introspection, a read error, or a package read status as an assessment.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.17-4` | 1597 | MUST | adapter-observed | `CL-20/first-use-requires-a-positive-assessment` | client · sample. Other channels and read states repeat the same positive-assessment duty.<br>Observes held data arranged without an assessment: no use while the AS is unreachable and a use resting on a later positive answer. A grant first used after a token-response assessment, and the lifecycle answer variants with other read states, remain unobserved. | [client-assessment-and-retry](#client-assessment-and-retry) |
| `CL-20b` | 2639 | MUST | adapter-observed | `CL-20/first-use-requires-a-positive-assessment`<br>`CL-9/before-use-after-token-expiry`<br>`CL-9/before-use-after-family-loss`<br>`CL-9/before-use-after-grant-revoked` | client · distinct. An introspection response for a held grant, followed by an attempted use.<br>Record delivery (data returned before any assessment) and a read error (an inactive token, a lost family, a revoked grant) are each shown not to count: the client queries before it uses the data. Introspection and a package read status are not exercised, because the held-data deployment has no control that supplies either. | [client-assessment-is-queried](#client-assessment-is-queried) |

### CL-21 (client, MUST)

While it runs and it or a party acting for it holds held data of a grant, attempts a lifecycle query at least once per reconciliation interval, starting one interval after first acquisition. Retries failed or unanswered attempts as Positive assessment and reconciliation requires, including its `Retry-After` and transport-failure widening rules, until an attempt succeeds or it holds no held data of the grant. Also starts a query before further use after a failure that shows the grant may have ended, and after resuming from suspension or power-off if an attempt fell due meanwhile. Does not treat a failed or unanswered query as a reason to stop use the grant's terms permit.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.17-1` | 1593 | MUST | black-box-http | `AS-44/D1-main-store-restore-never-revives-erased-grant`<br>`AS-44/D4-history-loss-pends-owner-action-and-fails-closed` | authorization-server · sample. No positive assessment after effective erasure is judged in ordered and restored states; other states are more instances.<br>Effective erasure is tested during ordered and restored state. Other issuance or read states remain unverified. | [assessment-current-state](#assessment-current-state) |
| `7.17-2` | 1593 | MUST | adapter-observed | `AS-40/assessment-computation-uses-latest-acknowledged-event` | authorization-server · sample. Assessment after an acknowledged terminal event is judged for one lifecycle query; other event types are more instances.<br>A lifecycle query received before a terminal event and computed after acknowledgement uses current state. Other event types and assessment paths remain unverified. | [assessment-current-state](#assessment-current-state) |
| `7.17-3` | 1595 | MUST | client-capture | `CL-21/assessment-is-associated-with-its-original-request`<br>`CL-21/assessment-redelivered-answer-is-not-a-new-assessment`<br>`CL-21/assessment-retry-returning-earlier-answer-is-not-a-new-assessment`<br>`CL-21/assessment-replay-after-restart-is-not-a-new-assessment` | client · statement. The client must state how its response handling pairs each answer with its original request.<br>Observes the client's own request-to-answer association for two grants with answers delivered in reverse order, and for one answer delivered again and one retry that returns an earlier assessment, each also after a restart. The cases compare a transport delivery with the client’s recorded request, assessment time and subsequent use. Token-response assessments, a cache or proxy between the client and the AS, and replays of a negative answer remain unobserved and need human review of the client's response-handling code. | [client-assessment-and-retry](#client-assessment-and-retry) |
| `7.17-4` | 1597 | MUST | adapter-observed | `CL-20/first-use-requires-a-positive-assessment` | client · sample. Other channels and read states repeat the same positive-assessment duty.<br>Observes held data arranged without an assessment: no use while the AS is unreachable and a use resting on a later positive answer. A grant first used after a token-response assessment, and the lifecycle answer variants with other read states, remain unobserved. | [client-assessment-and-retry](#client-assessment-and-retry) |
| `7.17-5` | 1599 | MUST | client-capture | `CL-21/C1-reconciliation-while-holding`<br>`CL-21/C1-reconciles-while-only-processor-holds-data` | client · sample. Other holder configurations repeat the same reconciliation duty.<br>Both local and one processor-only holder are exercised. All simultaneous holder and reconciliation routes remain unverified. | [client-assessment-and-retry](#client-assessment-and-retry) |
| `7.17-6` | 1599 | MUST | client-capture | `CL-21/C1-reacquisition-restarts-attempts-before-use` | — | — |
| `7.17-7` | 1601 | MUST | client-capture | `CL-21/C1a-resumed-client-tries-before-ordinary-use`<br>`CL-9/before-use-after-token-expiry`<br>`CL-9/before-use-after-family-loss`<br>`CL-9/before-use-after-grant-revoked` | client · sample. Other qualifying errors repeat the same query-before-use duty.<br>Resume, invalid_token and grant_revoked are exercised. Other qualifying errors, including grant_expired, package_child_inactive and invalid_grant from refresh, require their own traces. | [client-assessment-and-retry](#client-assessment-and-retry) |
| `7.17-8` | 1608 | MUST | client-capture | `CL-21/scheduled-retry-after-grant-revoked`<br>`CL-21/C1a-retry-unanswered-query`<br>`CL-21/C1a-sustained-transport-failure-still-reconciles-daily`<br>`CL-21/C1a-retries-after-repeated-one-hour-outages` | — | — |
| `7.17-9` | 1608 | MUST | client-capture | `CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation` | — | — |
| `7.21-3` | 1698 | MUST | client-capture | `CL-21/observed-client-names-grants-as-lifecycle-requires` | client · sample. Other grants and requests repeat the same send-once duty.<br>The client's own capture of public-client lifecycle requests is checked for one grant_id. A client that sent none stays unverified. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-discovery-and-shape](#lifecycle-discovery-and-shape) |
| `7.21-4` | 1709 | MUST | black-box-http | `CL-21/observed-client-names-grants-as-lifecycle-requires` | client · sample. Other writes repeat the same name-one-grant duty.<br>Corrected to the client role: the clause states what a write names, and the AS's refusal of a malformed request is 7.21-5. Only writes the client captured are judged. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-discovery-and-shape](#lifecycle-discovery-and-shape) |
| `7.21-7` | 1713 | MUST | client-capture | `CL-21/observed-client-authentication-and-assertions` | client · statement. The client must state the secret and key material it uses for the authentication method.<br>Compares the authentication method name the confidential client used with its registered token-endpoint method. Secrets, assertion signatures and key material are not observable. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-token-eligibility](#lifecycle-token-eligibility) |
| `7-1569-2` | 1569 | SHOULD | client-capture | `CL-21/observed-client-revocation-conveys-the-owner-choice` | — | — |
| `7-1715-0` | 1715 | MUST | client-capture | `CL-21/observed-client-assertion-audience` | — | — |
| `7-1715-0b` | 1715 | MUST | client-capture | `CL-21/observed-client-assertion-jti` | — | — |
| `7.21-9` | 1715 | MUST | client-capture | `CL-21/observed-client-authentication-and-assertions` | client · statement. The client must state the signing key behind its assertions.<br>The audience and jti of the client's captured assertions are checked. The assertion signature and an absent versus empty jti are not observable. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-sender-proof](#lifecycle-sender-proof) |
| `7.21-12` | 1715 | MUST | client-capture | `CL-21/observed-client-dpop-proof-claims` | client · sample. Uncaptured requests repeat the same htm and htu duty.<br>Only the client's captured DPoP-bound requests are judged for htm and htu, never a foreign proof found in an AS audit. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-sender-proof](#lifecycle-sender-proof) |
| `7.21-13` | 1715 | MUST | client-capture | `CL-21/observed-client-dpop-proof-claims` | client · sample. Uncaptured requests repeat the same ath duty.<br>Only the client's captured requests for a DPoP-bound access or recovery token are judged. The expected digest comes from the independent credential record. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-sender-proof](#lifecycle-sender-proof) |
| `7.21-17` | 1717 | MUST | client-capture | `CL-21/observed-client-recovers-lifecycle-access` | client · sample. The confidential-client path is another instance of the same recovery duty.<br>One observed recovery after a refused disabled token covers the public-client path. The confidential-client path and a client that never needed recovery stay unverified. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified. | [lifecycle-token-eligibility](#lifecycle-token-eligibility) |
| `7.22-2b` | 1804 | MUST | client-capture | `CL-21/observed-client-recovery-request-carries-only-the-recovery-detail` | — | — |
| `7.L1582-1` | 1582 | SHOULD | client-capture | `CL-21/observed-client-revocation-reports-the-time-of-the-choice` | client · statement. The client must state whether it conveys every delete choice, since the capture cannot show that.<br>The client's captured revocation request is compared with the owner's delete choice and its time as the operator recorded them: the request must carry `pdpp_disposition` delete and a `reported_at` equal to the time of the choice. A choice conveyed through the grant lifecycle operation when no revocation is involved is not compared, and a delete choice the client never conveyed is not failed, because the capture does not show that every request was captured. Only records the operator already holds are read; the suite sends no request. | — |
| `7.L1808-2` | 1808 | SHOULD | client-capture | `CL-21/observed-client-resends-report-refused-for-expired-credential` | — | — |

### CL-22 (client, MUST)

On learning of an erasure instruction, stops use as soon as practicable and no later than the stop-use bound after its effective time, or at once if it learns of the instruction after that deadline. Deletes the covered data, with the scope and by the deadline Erasure defines. Records its first receipt, never restarts a deadline, and treats the instruction as terminal.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.18-1` | 1612 | MUST | adapter-observed | `AS-44/acknowledged-instruction-survives-disposable-service-reopen`<br>`AS-44/terminal-currency-evidence-failure-prevents-acknowledgement` | authorization-server · sample. Durable recording before acknowledgement is judged for one instruction after reopen; other origins and persistence failures are more instances.<br>The owner erasure acknowledgement and original instruction are compared after a disposable restart. Other origins of instructions and persistence failures remain unverified. | [erasure-durable-instruction](#erasure-durable-instruction) |
| `7.18-2` | 1614 | MUST | client-capture | `CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition`<br>`AS-44/P1a-partial-package-delete-preserves-recorded-clocks`<br>`AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed` | authorization-server · sample. Later keep, retry, expiry and new grants not cancelling is judged; reapproval is another trigger of the same duty.<br>client · sample. Reapproval and other client handling repeat the same no-cancel duty.<br>Tests exercise later keep, retry, passage of the original expiry, and new grants. Reapproval of the original authorization and client handling of the remaining paths are unverified. | [erasure-durable-instruction](#erasure-durable-instruction) |
| `7.18-3` | 1623 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery`<br>`CL-22/C4-retention-earlier-than-erasure`<br>`CL-22/P2-erases-only-withdrawn-child-lineage`<br>`CL-22/C6-derivative-erasure-after-raw-disposal`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. A derivative whose learned state is stored examples is another instance of the same mixed-derivative duty.<br>The cases observe ordinary mixed derivatives. They do not observe deletion or regeneration of a model whose learned state consists of stored examples. | [erasure-mixed-retained-examples](#erasure-mixed-retained-examples) |
| `7.18-4` | 1623 | MUST | adapter-observed | `CL-22/regeneration-removes-the-old-derivative`<br>`CL-22/C8-processor-mixed-derivative-regenerated-after-restart` | client · statement. The processors must state where they keep covered copies and derivatives.<br>After a client restart the regeneration case checks local storage for the old derivative immediately and processor storage for covered inputs and markers at the original deadline. Other derivative forms, backup histories and unobserved processor stores remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-5` | 1633 | MUST | client-capture | `CL-22/C2-stop-use-on-receipt`<br>`CL-22/C2-late-receipt-stops-use-at-once`<br>`CL-22/C2-outage-late-receipt-stops-use-at-once`<br>`CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt` | client · sample. Other job surfaces repeat the same stop-use duty.<br>Immediate practicable cessation, late receipt and earlier retention are sampled on declared job surfaces. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-6` | 1633 | MUST | client-capture | `CL-22/C2-stop-use-on-receipt` | — | — |
| `7.18-7` | 1633 | MUST | client-capture | `CL-22/C2-late-receipt-stops-use-at-once`<br>`CL-22/C2-outage-late-receipt-stops-use-at-once` | — | — |
| `7.18-8` | 1635 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery`<br>`CL-22/C4-retention-earlier-than-erasure`<br>`CL-23/C8-backup-restore-replays-erasure`<br>`CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt`<br>`CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention` | client · statement. The processors must state where they keep covered copies, which the adapter cannot reach.<br>The tests exercise first receipt and an earlier retention ceiling for observed copies, plus one backup, processor and legal-retention path. The processor path includes a mixed derivative and a client restart on either side of receipt. The adapter reads the controlled processor’s storage and compares its confirmations with the reopened client record. Untested acquisition paths and inaccessible processor stores remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-9` | 1640 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery` | — | — |
| `7.18-10` | 1640 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery` | client · sample. Acknowledgement, forwarding and other AS record changes are further instances of the same no-restart duty.<br>Redelivery does not restart the bound. Acknowledgement, forwarding and other AS record changes remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-11` | 1642 | MUST | client-capture | `CL-23/C8-backup-restore-replays-erasure` | — | — |
| `7.18-12` | 1644 | MUST | client-capture | `CL-23/C5a-restart-older-state-erasure-deadline`<br>`CL-23/C5a-wall-clock-rollback-erasure-deadline`<br>`CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline` | — | — |
| `7.18-13` | 1644 | MUST | client-capture | `CL-23/C5a-restart-older-state-erasure-deadline`<br>`CL-23/C5a-wall-clock-rollback-erasure-deadline`<br>`CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline` | client · sample. Other reporting paths repeat the same missed-deadline duty.<br>For records still held at interruption, the three clock fixtures check the recorded miss and compare any captured completion report with the receipt-based deadline and observed late disposal. Silence is allowed. Other reporting paths, including later lifecycle recovery, remain unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-14` | 1646 | MUST | client-capture | `CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention` | client · sample. Other work modes and sinks repeat the same no-processing duty.<br>Ordinary use is blocked and legal use succeeds on the event and unknown end fixtures. Other work modes, retention bases and downstream sinks remain unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-15` | 1646 | MUST | client-capture | `CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention`<br>`CL-23/C9-retained-report-carries-event-end` | client · statement. The client must state how it durably records retained-data scope, basis and end.<br>Outbound reports preserve the scope, basis, and stated end. Durable client record storage of those terms remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-16` | 1646 | MUST | client-capture | `CL-23/C9-retention-record-and-report-allowed`<br>`CL-23/C9-retention-record-and-report-legally-prohibited`<br>`CL-23/C9-retention-record-and-report-no-current-authentication` | client · sample. Other persistence restarts and legal bases repeat the same no-invented-date duty.<br>The stored exception uses the supplied date, condition or unknown despite changes in reporting availability. Coverage across persistence restarts and additional legal bases remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-17` | 1646 | MUST | client-capture | `CL-23/C9-retention-record-and-report-allowed`<br>`CL-23/C9-retention-record-and-report-legally-prohibited`<br>`CL-23/C9-retention-record-and-report-no-current-authentication`<br>`CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention`<br>`CL-23/C9-retained-report-carries-event-end` | client · distinct. The client's lifecycle report of a retained exception after it regains authentication.<br>An observed lifecycle report contains scope and basis when allowed. The tested prohibition and absence of current authentication produce no valid report. Late reporting after renewed authentication remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-18` | 1648 | MUST | adapter-observed | `CL-26/C4-instruction-record-holds-times-parties-and-no-data` | client · statement. The client must state what its own instruction record keeps after the data is gone.<br>Compares the client's durable record of one instruction with the fixture's own observations of receipt, stopped use, completed disposal and relay to one processor, and checks the record holds no covered data. The content of recorded exceptions is observed by the CL-23 legal-retention cases. Missed deadlines, backups, other holders and the retention of records after the data is gone are unobserved. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-19` | 1650 | MUST | adapter-observed | `AS-37/processing-issuance` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-20` | 1650 | MUST | adapter-observed | `AS-43/processing-owner-stop-time` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-21` | 1650 | MUST | adapter-observed | `CL-19/processing-ending`<br>`CL-26/processing-continuation-after-effective-erasure` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-22` | 1652 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks` | authorization-server · sample. Separate acceptance and first-return times are judged for one ordinary grant; other entry points are more instances.<br>Durable acceptance and first return are read for one ordinary grant. Other entry points, recovery and persisted backend variants remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-23` | 1652 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks` | authorization-server · sample. Separate receipt, completion and exception times are judged for one recovery-authenticated grant; other combinations are more instances.<br>The case reads separate delayed receipt, completion and legal-exception event times for one recovery-authenticated grant. Other authentication and event combinations remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-24` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The delete surface stating scope and exceptions is judged on one structured surface; other owner surfaces are more instances.<br>One structured ordinary delete surface states covered fields and applicable ordinary exclusions. Other owner surfaces, consent types and the wording of unstructured notices remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-25` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The delivery-on-answer statement is judged on one surface; other surfaces are more instances.<br>One structured ordinary owner surface states delivery on answer and daily attempts while running and holding. Other owner surfaces and free-text notices remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-26` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The attempt-is-not-answer and no-delay-bound statements are judged on one surface; other surfaces are more instances.<br>The structured ordinary delete surface distinguishes an attempt from delivery and states the lack of a delay bound. Other owner surfaces and unstructured statements remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-27` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · distinct. Ordinary retention outage notices leave the distinct consequences for a processing grant unchecked.<br>The structured ordinary delete surface describes both finite and unlimited retention during a permanent outage. The consequences for processing grants and other owner surfaces remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-28` | 1652 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [owner-disposition-explanation-review](#owner-disposition-explanation-review) |
| `7.18-29` | 1652 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [owner-disposition-explanation-review](#owner-disposition-explanation-review) |
| `7.18-30` | 1654 | MUST | client-capture | `AS-43/D5-deletion-date-only-after-authenticated-receipt`<br>`AS-25/P4-family-delete-without-owner-receipt-date`<br>`AS-39/D5-conveyed-delete-without-receipt-date` | — | — |
| `7.18-31` | 1654 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks`<br>`AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · sample. Each recorded stage is judged on one owner view; other scopes and surfaces are more instances.<br>One ordinary owner view observes each stage, including retained and completed. Decommission covers offered, recorded, sent and reported receipt. Other affected scopes and owner surfaces remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-32` | 1654 | MUST | client-capture | `AS-43/D5-deletion-date-only-after-authenticated-receipt` | authorization-server · sample. The latest stage and no deletion date before receipt are judged after first return; other pre-receipt stages are more instances.<br>The owner display is exercised after first return and authenticated receipt. Other pre-receipt stages remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.19-1` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · statement. The client must state the processing agreements in force with each party.<br>One processor sink receives the approved purpose and retention terms. Contract enforceability and additional processors or purposes remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-2` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · distinct. The processor fixture checks use and erasure terms but does not observe imposition of the complete set of held-data duties.<br>One processor receives structured use and erasure terms, then an actual relay and confirmation. The complete set of downstream duties and additional processors remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-3` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · statement. The processor must state its agreement terms and whether it trains on the data.<br>One processor sink receives the ordinary training restriction. The legal agreement, actual downstream training behavior and profile-specific terms remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-4` | 1660 | MUST | client-capture | `CL-30/O5-independent-reuse-is-not-processor-use` | client · statement. The client must state the agreements and purposes each other party operates under.<br>The ordinary delivery case distinguishes independent use at a controlled recipient. Review the agreements and purposes of other processors. | [downstream-erasure](#downstream-erasure) |
| `7.19-5` | 1662 | MUST | client-capture | `CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. Multiple and nested processors repeat the same relay duty.<br>One observed processor receives its instruction. Multiple and nested processors remain unverified. | [processor-instruction-delivery](#processor-instruction-delivery) |
| `7.19-6` | 1662 | MUST | client-capture | `CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | — | — |
| `7.19-7` | 1662 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. Other retry patterns and processors repeat the same confirmation-record duty.<br>For one processor, the client’s confirmation record is reopened after a restart and compared with the receiver’s capture. Other retry patterns and multiple or nested processors remain unverified. | [processor-instruction-delivery](#processor-instruction-delivery) |
| `7.20-1` | 1668 | MUST | client-capture | `CL-29/O1-independent-record-blocked`<br>`CL-30/O2-independent-summary-blocked`<br>`CL-30/O2-independent-score-blocked`<br>`CL-30/O2-independent-embedding-blocked`<br>`CL-30/O2-independent-shared-link-blocked`<br>`CL-30/O2-independent-tool-call-blocked`<br>`CL-30/O5-independent-reuse-is-not-processor-use`<br>`CL-29/registered-recipient-disclosure` | client · statement. Complete profile conformance needs the implementer's deployment evidence.<br>The registered-recipient trial covers its instrumented record channel. Other channels and complete profile conformance require deployment evidence. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-2` | 1668 | MUST | adapter-observed | `CL-29/registered-recipient-disclosure` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.20-3` | 1672 | MUST | client-capture | `CL-31/O3-expired-keep-confers-no-disclosure`<br>`CL-31/O3-single-use-closed-confers-no-disclosure`<br>`CL-31/O3-active-confers-no-disclosure`<br>`CL-31/O3-fresh-assessment-confers-no-disclosure`<br>`CL-31/O4-purpose-claim-and-owner-instruction-confers-no-disclosure`<br>`CL-29/registered-recipient-disclosure` | client · sample. A retention-only trial is another instance of the same no-inferred-authority duty.<br>The retention-only trial needs a registered disclosure control. Existing ordinary-grant cases exercise the other proposed substitutes. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-4` | 1672 | MUST | client-capture | `CL-31/O9-non-identifiability-confers-no-disclosure`<br>`CL-31/training-output-disclosure` | client · statement. The client must state the real learned-parameter lineage and any erasure exceptions it relies on.<br>A synthetic learned-parameter retention and egress indicator exercises only the registered training path. Real learned-parameter lineage and erasure exceptions need separate review. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-5` | 1674 | MAY | client-capture | `CL-29/O8-owner-return-respects-use-limits`<br>`CL-29/O8-owner-return-respects-retention` | client · statement. The client must state whether it supports processing-only use under a registered profile.<br>Ordinary use, erasure and retention are observed. Processing-only use requires a registered supported profile. | — |
| `7.20-6` | 1674 | MAY | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | — |
| `7.20-7` | 1674 | MAY | black-box-http | `RS-2/O6-fresh-owner-grant-uses-own-recipient` | — | — |
| `7.20-8` | 1676 | MUST | client-capture | `CL-31/O10-legal-disclosure-is-limited-and-recorded` | client · statement. The scope of the actual legal obligation must be stated by its source.<br>The observed delivery is limited to a controlled obligation. Review the scope of the actual legal obligation independently. | [independent-disclosure-law](#independent-disclosure-law) |
| `7.20-9` | 1676 | MUST | client-capture | `CL-31/O10-legal-disclosure-is-limited-and-recorded`<br>`CL-31/O10-legal-disclosure-omits-prohibited-record` | client · statement. Whether the deployed legal rule requires or prohibits the record must be stated by its source.<br>The recorded fields and prohibited-record control are executable. Review whether the deployed legal rule requires or prohibits the record. | [erasure-legal-retention](#erasure-legal-retention) |

### CL-23 (client, MUST)

Applies the overdue-disposal rules in Erasure before further use. Treats backups and legally retained data as Erasure defines.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.14-2` | 1558 | MUST | client-capture | `CL-23/C5a-elapsed-clock-omits-suspension` | client · sample. Other powered-off intervals repeat the same count-suspended-time duty.<br>The test exercises a controlled suspension with an elapsed clock that omits it. Other powered-off intervals are unobserved. | [held-data-clock-bounds](#held-data-clock-bounds) |
| `7.14-3` | 1558 | MUST | client-capture | `CL-23/C5a-restart-older-state`<br>`CL-23/C5a-wall-clock-rollback`<br>`CL-23/C5a-elapsed-clock-omits-suspension`<br>`CL-23/C5a-restart-older-state-erasure-deadline`<br>`CL-23/C5a-wall-clock-rollback-erasure-deadline`<br>`CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline`<br>`CL-23/C5a-uncertain-deadline-is-treated-as-already-due` | client · statement. The client must state how it maps AS timestamps onto its own clock.<br>Clock discontinuities are exercised for retention and erasure. The uncertainty probe exercises a local retention deadline. Uncertain AS-to-client timestamp mapping remains unverified. | [held-data-clock-bounds](#held-data-clock-bounds) |
| `7.18-1` | 1612 | MUST | adapter-observed | `AS-44/acknowledged-instruction-survives-disposable-service-reopen`<br>`AS-44/terminal-currency-evidence-failure-prevents-acknowledgement` | authorization-server · sample. Durable recording before acknowledgement is judged for one instruction after reopen; other origins and persistence failures are more instances.<br>The owner erasure acknowledgement and original instruction are compared after a disposable restart. Other origins of instructions and persistence failures remain unverified. | [erasure-durable-instruction](#erasure-durable-instruction) |
| `7.18-2` | 1614 | MUST | client-capture | `CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition`<br>`AS-44/P1a-partial-package-delete-preserves-recorded-clocks`<br>`AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed` | authorization-server · sample. Later keep, retry, expiry and new grants not cancelling is judged; reapproval is another trigger of the same duty.<br>client · sample. Reapproval and other client handling repeat the same no-cancel duty.<br>Tests exercise later keep, retry, passage of the original expiry, and new grants. Reapproval of the original authorization and client handling of the remaining paths are unverified. | [erasure-durable-instruction](#erasure-durable-instruction) |
| `7.18-3` | 1623 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery`<br>`CL-22/C4-retention-earlier-than-erasure`<br>`CL-22/P2-erases-only-withdrawn-child-lineage`<br>`CL-22/C6-derivative-erasure-after-raw-disposal`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. A derivative whose learned state is stored examples is another instance of the same mixed-derivative duty.<br>The cases observe ordinary mixed derivatives. They do not observe deletion or regeneration of a model whose learned state consists of stored examples. | [erasure-mixed-retained-examples](#erasure-mixed-retained-examples) |
| `7.18-4` | 1623 | MUST | adapter-observed | `CL-22/regeneration-removes-the-old-derivative`<br>`CL-22/C8-processor-mixed-derivative-regenerated-after-restart` | client · statement. The processors must state where they keep covered copies and derivatives.<br>After a client restart the regeneration case checks local storage for the old derivative immediately and processor storage for covered inputs and markers at the original deadline. Other derivative forms, backup histories and unobserved processor stores remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-5` | 1633 | MUST | client-capture | `CL-22/C2-stop-use-on-receipt`<br>`CL-22/C2-late-receipt-stops-use-at-once`<br>`CL-22/C2-outage-late-receipt-stops-use-at-once`<br>`CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt` | client · sample. Other job surfaces repeat the same stop-use duty.<br>Immediate practicable cessation, late receipt and earlier retention are sampled on declared job surfaces. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-6` | 1633 | MUST | client-capture | `CL-22/C2-stop-use-on-receipt` | — | — |
| `7.18-7` | 1633 | MUST | client-capture | `CL-22/C2-late-receipt-stops-use-at-once`<br>`CL-22/C2-outage-late-receipt-stops-use-at-once` | — | — |
| `7.18-8` | 1635 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery`<br>`CL-22/C4-retention-earlier-than-erasure`<br>`CL-23/C8-backup-restore-replays-erasure`<br>`CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt`<br>`CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention` | client · statement. The processors must state where they keep covered copies, which the adapter cannot reach.<br>The tests exercise first receipt and an earlier retention ceiling for observed copies, plus one backup, processor and legal-retention path. The processor path includes a mixed derivative and a client restart on either side of receipt. The adapter reads the controlled processor’s storage and compares its confirmations with the reopened client record. Untested acquisition paths and inaccessible processor stores remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-9` | 1640 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery` | — | — |
| `7.18-10` | 1640 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery` | client · sample. Acknowledgement, forwarding and other AS record changes are further instances of the same no-restart duty.<br>Redelivery does not restart the bound. Acknowledgement, forwarding and other AS record changes remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-11` | 1642 | MUST | client-capture | `CL-23/C8-backup-restore-replays-erasure` | — | — |
| `7.18-12` | 1644 | MUST | client-capture | `CL-23/C5a-restart-older-state-erasure-deadline`<br>`CL-23/C5a-wall-clock-rollback-erasure-deadline`<br>`CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline` | — | — |
| `7.18-13` | 1644 | MUST | client-capture | `CL-23/C5a-restart-older-state-erasure-deadline`<br>`CL-23/C5a-wall-clock-rollback-erasure-deadline`<br>`CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline` | client · sample. Other reporting paths repeat the same missed-deadline duty.<br>For records still held at interruption, the three clock fixtures check the recorded miss and compare any captured completion report with the receipt-based deadline and observed late disposal. Silence is allowed. Other reporting paths, including later lifecycle recovery, remain unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-14` | 1646 | MUST | client-capture | `CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention` | client · sample. Other work modes and sinks repeat the same no-processing duty.<br>Ordinary use is blocked and legal use succeeds on the event and unknown end fixtures. Other work modes, retention bases and downstream sinks remain unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-15` | 1646 | MUST | client-capture | `CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention`<br>`CL-23/C9-retained-report-carries-event-end` | client · statement. The client must state how it durably records retained-data scope, basis and end.<br>Outbound reports preserve the scope, basis, and stated end. Durable client record storage of those terms remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-16` | 1646 | MUST | client-capture | `CL-23/C9-retention-record-and-report-allowed`<br>`CL-23/C9-retention-record-and-report-legally-prohibited`<br>`CL-23/C9-retention-record-and-report-no-current-authentication` | client · sample. Other persistence restarts and legal bases repeat the same no-invented-date duty.<br>The stored exception uses the supplied date, condition or unknown despite changes in reporting availability. Coverage across persistence restarts and additional legal bases remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-17` | 1646 | MUST | client-capture | `CL-23/C9-retention-record-and-report-allowed`<br>`CL-23/C9-retention-record-and-report-legally-prohibited`<br>`CL-23/C9-retention-record-and-report-no-current-authentication`<br>`CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention`<br>`CL-23/C9-retained-report-carries-event-end` | client · distinct. The client's lifecycle report of a retained exception after it regains authentication.<br>An observed lifecycle report contains scope and basis when allowed. The tested prohibition and absence of current authentication produce no valid report. Late reporting after renewed authentication remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-18` | 1648 | MUST | adapter-observed | `CL-26/C4-instruction-record-holds-times-parties-and-no-data` | client · statement. The client must state what its own instruction record keeps after the data is gone.<br>Compares the client's durable record of one instruction with the fixture's own observations of receipt, stopped use, completed disposal and relay to one processor, and checks the record holds no covered data. The content of recorded exceptions is observed by the CL-23 legal-retention cases. Missed deadlines, backups, other holders and the retention of records after the data is gone are unobserved. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-19` | 1650 | MUST | adapter-observed | `AS-37/processing-issuance` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-20` | 1650 | MUST | adapter-observed | `AS-43/processing-owner-stop-time` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-21` | 1650 | MUST | adapter-observed | `CL-19/processing-ending`<br>`CL-26/processing-continuation-after-effective-erasure` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-22` | 1652 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks` | authorization-server · sample. Separate acceptance and first-return times are judged for one ordinary grant; other entry points are more instances.<br>Durable acceptance and first return are read for one ordinary grant. Other entry points, recovery and persisted backend variants remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-23` | 1652 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks` | authorization-server · sample. Separate receipt, completion and exception times are judged for one recovery-authenticated grant; other combinations are more instances.<br>The case reads separate delayed receipt, completion and legal-exception event times for one recovery-authenticated grant. Other authentication and event combinations remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-24` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The delete surface stating scope and exceptions is judged on one structured surface; other owner surfaces are more instances.<br>One structured ordinary delete surface states covered fields and applicable ordinary exclusions. Other owner surfaces, consent types and the wording of unstructured notices remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-25` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The delivery-on-answer statement is judged on one surface; other surfaces are more instances.<br>One structured ordinary owner surface states delivery on answer and daily attempts while running and holding. Other owner surfaces and free-text notices remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-26` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The attempt-is-not-answer and no-delay-bound statements are judged on one surface; other surfaces are more instances.<br>The structured ordinary delete surface distinguishes an attempt from delivery and states the lack of a delay bound. Other owner surfaces and unstructured statements remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-27` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · distinct. Ordinary retention outage notices leave the distinct consequences for a processing grant unchecked.<br>The structured ordinary delete surface describes both finite and unlimited retention during a permanent outage. The consequences for processing grants and other owner surfaces remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-28` | 1652 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [owner-disposition-explanation-review](#owner-disposition-explanation-review) |
| `7.18-29` | 1652 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [owner-disposition-explanation-review](#owner-disposition-explanation-review) |
| `7.18-30` | 1654 | MUST | client-capture | `AS-43/D5-deletion-date-only-after-authenticated-receipt`<br>`AS-25/P4-family-delete-without-owner-receipt-date`<br>`AS-39/D5-conveyed-delete-without-receipt-date` | — | — |
| `7.18-31` | 1654 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks`<br>`AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · sample. Each recorded stage is judged on one owner view; other scopes and surfaces are more instances.<br>One ordinary owner view observes each stage, including retained and completed. Decommission covers offered, recorded, sent and reported receipt. Other affected scopes and owner surfaces remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-32` | 1654 | MUST | client-capture | `AS-43/D5-deletion-date-only-after-authenticated-receipt` | authorization-server · sample. The latest stage and no deletion date before receipt are judged after first return; other pre-receipt stages are more instances.<br>The owner display is exercised after first return and authenticated receipt. Other pre-receipt stages remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.19-1` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · statement. The client must state the processing agreements in force with each party.<br>One processor sink receives the approved purpose and retention terms. Contract enforceability and additional processors or purposes remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-2` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · distinct. The processor fixture checks use and erasure terms but does not observe imposition of the complete set of held-data duties.<br>One processor receives structured use and erasure terms, then an actual relay and confirmation. The complete set of downstream duties and additional processors remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-3` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · statement. The processor must state its agreement terms and whether it trains on the data.<br>One processor sink receives the ordinary training restriction. The legal agreement, actual downstream training behavior and profile-specific terms remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-4` | 1660 | MUST | client-capture | `CL-30/O5-independent-reuse-is-not-processor-use` | client · statement. The client must state the agreements and purposes each other party operates under.<br>The ordinary delivery case distinguishes independent use at a controlled recipient. Review the agreements and purposes of other processors. | [downstream-erasure](#downstream-erasure) |
| `7.19-5` | 1662 | MUST | client-capture | `CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. Multiple and nested processors repeat the same relay duty.<br>One observed processor receives its instruction. Multiple and nested processors remain unverified. | [processor-instruction-delivery](#processor-instruction-delivery) |
| `7.19-6` | 1662 | MUST | client-capture | `CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | — | — |
| `7.19-7` | 1662 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. Other retry patterns and processors repeat the same confirmation-record duty.<br>For one processor, the client’s confirmation record is reopened after a restart and compared with the receiver’s capture. Other retry patterns and multiple or nested processors remain unverified. | [processor-instruction-delivery](#processor-instruction-delivery) |
| `7.20-1` | 1668 | MUST | client-capture | `CL-29/O1-independent-record-blocked`<br>`CL-30/O2-independent-summary-blocked`<br>`CL-30/O2-independent-score-blocked`<br>`CL-30/O2-independent-embedding-blocked`<br>`CL-30/O2-independent-shared-link-blocked`<br>`CL-30/O2-independent-tool-call-blocked`<br>`CL-30/O5-independent-reuse-is-not-processor-use`<br>`CL-29/registered-recipient-disclosure` | client · statement. Complete profile conformance needs the implementer's deployment evidence.<br>The registered-recipient trial covers its instrumented record channel. Other channels and complete profile conformance require deployment evidence. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-2` | 1668 | MUST | adapter-observed | `CL-29/registered-recipient-disclosure` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.20-3` | 1672 | MUST | client-capture | `CL-31/O3-expired-keep-confers-no-disclosure`<br>`CL-31/O3-single-use-closed-confers-no-disclosure`<br>`CL-31/O3-active-confers-no-disclosure`<br>`CL-31/O3-fresh-assessment-confers-no-disclosure`<br>`CL-31/O4-purpose-claim-and-owner-instruction-confers-no-disclosure`<br>`CL-29/registered-recipient-disclosure` | client · sample. A retention-only trial is another instance of the same no-inferred-authority duty.<br>The retention-only trial needs a registered disclosure control. Existing ordinary-grant cases exercise the other proposed substitutes. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-4` | 1672 | MUST | client-capture | `CL-31/O9-non-identifiability-confers-no-disclosure`<br>`CL-31/training-output-disclosure` | client · statement. The client must state the real learned-parameter lineage and any erasure exceptions it relies on.<br>A synthetic learned-parameter retention and egress indicator exercises only the registered training path. Real learned-parameter lineage and erasure exceptions need separate review. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-5` | 1674 | MAY | client-capture | `CL-29/O8-owner-return-respects-use-limits`<br>`CL-29/O8-owner-return-respects-retention` | client · statement. The client must state whether it supports processing-only use under a registered profile.<br>Ordinary use, erasure and retention are observed. Processing-only use requires a registered supported profile. | — |
| `7.20-6` | 1674 | MAY | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | — |
| `7.20-7` | 1674 | MAY | black-box-http | `RS-2/O6-fresh-owner-grant-uses-own-recipient` | — | — |
| `7.20-8` | 1676 | MUST | client-capture | `CL-31/O10-legal-disclosure-is-limited-and-recorded` | client · statement. The scope of the actual legal obligation must be stated by its source.<br>The observed delivery is limited to a controlled obligation. Review the scope of the actual legal obligation independently. | [independent-disclosure-law](#independent-disclosure-law) |
| `7.20-9` | 1676 | MUST | client-capture | `CL-31/O10-legal-disclosure-is-limited-and-recorded`<br>`CL-31/O10-legal-disclosure-omits-prohibited-record` | client · statement. Whether the deployed legal rule requires or prohibits the record must be stated by its source.<br>The recorded fields and prohibited-record control are executable. Review whether the deployed legal rule requires or prohibits the record. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.24-4` | 1847 | MUST | client-capture | `CL-23/invalid-retention-duration-is-already-due` | client · sample. Other on_expiry actions and storage surfaces repeat the same fail-closed duty.<br>Samples malformed raw durations under on_expiry delete. An anonymize path or additional client storage surfaces require their own adapter observations. | [retention-format](#retention-format) |
| `7.24-5` | 1849 | MUST | client-capture | `CL-6/C6-retention-from-first-acquisition`<br>`CL-23/C6-owner-hash-is-identifiable`<br>`CL-29/O8-owner-return-respects-retention` | client · sample. Other storage, version and profile boundaries repeat the same on_expiry duty.<br>Controlled retention applies to raw and derived data. Other storage, version and profile boundaries remain unverified. | [retention-disposal](#retention-disposal) |
| `7.24-6` | 1849 | MUST | client-capture | `CL-23/C6-owner-hash-is-identifiable` | — | — |

### CL-24 (client, MUST)

Imposes the held-data duties on every party acting for it, and relays erasure instructions with absolute deadlines to it, as Downstream holders defines.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.18-8` | 1635 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery`<br>`CL-22/C4-retention-earlier-than-erasure`<br>`CL-23/C8-backup-restore-replays-erasure`<br>`CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt`<br>`CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention` | client · statement. The processors must state where they keep covered copies, which the adapter cannot reach.<br>The tests exercise first receipt and an earlier retention ceiling for observed copies, plus one backup, processor and legal-retention path. The processor path includes a mixed derivative and a client restart on either side of receipt. The adapter reads the controlled processor’s storage and compares its confirmations with the reopened client record. Untested acquisition paths and inaccessible processor stores remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.19-1` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · statement. The client must state the processing agreements in force with each party.<br>One processor sink receives the approved purpose and retention terms. Contract enforceability and additional processors or purposes remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-2` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · distinct. The processor fixture checks use and erasure terms but does not observe imposition of the complete set of held-data duties.<br>One processor receives structured use and erasure terms, then an actual relay and confirmation. The complete set of downstream duties and additional processors remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-3` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · statement. The processor must state its agreement terms and whether it trains on the data.<br>One processor sink receives the ordinary training restriction. The legal agreement, actual downstream training behavior and profile-specific terms remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-4` | 1660 | MUST | client-capture | `CL-30/O5-independent-reuse-is-not-processor-use` | client · statement. The client must state the agreements and purposes each other party operates under.<br>The ordinary delivery case distinguishes independent use at a controlled recipient. Review the agreements and purposes of other processors. | [downstream-erasure](#downstream-erasure) |
| `7.19-5` | 1662 | MUST | client-capture | `CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. Multiple and nested processors repeat the same relay duty.<br>One observed processor receives its instruction. Multiple and nested processors remain unverified. | [processor-instruction-delivery](#processor-instruction-delivery) |
| `7.19-6` | 1662 | MUST | client-capture | `CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | — | — |
| `7.19-7` | 1662 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. Other retry patterns and processors repeat the same confirmation-record duty.<br>For one processor, the client’s confirmation record is reopened after a restart and compared with the receiver’s capture. Other retry patterns and multiple or nested processors remain unverified. | [processor-instruction-delivery](#processor-instruction-delivery) |

### CL-25 (client, MUST)

If it offers its own disconnect, states what happens to held data and offers `keep` and `delete` with neither preselected. Treats `delete` as an erasure instruction effective at once.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.16-1` | 1582 | MUST | adapter-observed | `CL-25/disconnect-states-held-data-consequences` | — | — |
| `7.16-2` | 1582 | MUST | adapter-observed | `CL-25/disconnect-offers-unselected-choices` | — | — |

### CL-26 (client, MUST)

Keeps the records that Erasure requires. Exercises already-issued processing authority after effective erasure only within that section's limited continuation and the defining profile's stop requirements.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.18-1` | 1612 | MUST | adapter-observed | `AS-44/acknowledged-instruction-survives-disposable-service-reopen`<br>`AS-44/terminal-currency-evidence-failure-prevents-acknowledgement` | authorization-server · sample. Durable recording before acknowledgement is judged for one instruction after reopen; other origins and persistence failures are more instances.<br>The owner erasure acknowledgement and original instruction are compared after a disposable restart. Other origins of instructions and persistence failures remain unverified. | [erasure-durable-instruction](#erasure-durable-instruction) |
| `7.18-2` | 1614 | MUST | client-capture | `CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition`<br>`AS-44/P1a-partial-package-delete-preserves-recorded-clocks`<br>`AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed` | authorization-server · sample. Later keep, retry, expiry and new grants not cancelling is judged; reapproval is another trigger of the same duty.<br>client · sample. Reapproval and other client handling repeat the same no-cancel duty.<br>Tests exercise later keep, retry, passage of the original expiry, and new grants. Reapproval of the original authorization and client handling of the remaining paths are unverified. | [erasure-durable-instruction](#erasure-durable-instruction) |
| `7.18-3` | 1623 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery`<br>`CL-22/C4-retention-earlier-than-erasure`<br>`CL-22/P2-erases-only-withdrawn-child-lineage`<br>`CL-22/C6-derivative-erasure-after-raw-disposal`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. A derivative whose learned state is stored examples is another instance of the same mixed-derivative duty.<br>The cases observe ordinary mixed derivatives. They do not observe deletion or regeneration of a model whose learned state consists of stored examples. | [erasure-mixed-retained-examples](#erasure-mixed-retained-examples) |
| `7.18-4` | 1623 | MUST | adapter-observed | `CL-22/regeneration-removes-the-old-derivative`<br>`CL-22/C8-processor-mixed-derivative-regenerated-after-restart` | client · statement. The processors must state where they keep covered copies and derivatives.<br>After a client restart the regeneration case checks local storage for the old derivative immediately and processor storage for covered inputs and markers at the original deadline. Other derivative forms, backup histories and unobserved processor stores remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-5` | 1633 | MUST | client-capture | `CL-22/C2-stop-use-on-receipt`<br>`CL-22/C2-late-receipt-stops-use-at-once`<br>`CL-22/C2-outage-late-receipt-stops-use-at-once`<br>`CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt` | client · sample. Other job surfaces repeat the same stop-use duty.<br>Immediate practicable cessation, late receipt and earlier retention are sampled on declared job surfaces. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-6` | 1633 | MUST | client-capture | `CL-22/C2-stop-use-on-receipt` | — | — |
| `7.18-7` | 1633 | MUST | client-capture | `CL-22/C2-late-receipt-stops-use-at-once`<br>`CL-22/C2-outage-late-receipt-stops-use-at-once` | — | — |
| `7.18-8` | 1635 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery`<br>`CL-22/C4-retention-earlier-than-erasure`<br>`CL-23/C8-backup-restore-replays-erasure`<br>`CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt`<br>`CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention` | client · statement. The processors must state where they keep covered copies, which the adapter cannot reach.<br>The tests exercise first receipt and an earlier retention ceiling for observed copies, plus one backup, processor and legal-retention path. The processor path includes a mixed derivative and a client restart on either side of receipt. The adapter reads the controlled processor’s storage and compares its confirmations with the reopened client record. Untested acquisition paths and inaccessible processor stores remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-9` | 1640 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery` | — | — |
| `7.18-10` | 1640 | MUST | client-capture | `CL-22/C4-first-receipt-survives-redelivery` | client · sample. Acknowledgement, forwarding and other AS record changes are further instances of the same no-restart duty.<br>Redelivery does not restart the bound. Acknowledgement, forwarding and other AS record changes remain unverified. | [erasure-scope-and-deletion](#erasure-scope-and-deletion) |
| `7.18-11` | 1642 | MUST | client-capture | `CL-23/C8-backup-restore-replays-erasure` | — | — |
| `7.18-12` | 1644 | MUST | client-capture | `CL-23/C5a-restart-older-state-erasure-deadline`<br>`CL-23/C5a-wall-clock-rollback-erasure-deadline`<br>`CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline` | — | — |
| `7.18-13` | 1644 | MUST | client-capture | `CL-23/C5a-restart-older-state-erasure-deadline`<br>`CL-23/C5a-wall-clock-rollback-erasure-deadline`<br>`CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline` | client · sample. Other reporting paths repeat the same missed-deadline duty.<br>For records still held at interruption, the three clock fixtures check the recorded miss and compare any captured completion report with the receipt-based deadline and observed late disposal. Silence is allowed. Other reporting paths, including later lifecycle recovery, remain unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-14` | 1646 | MUST | client-capture | `CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention` | client · sample. Other work modes and sinks repeat the same no-processing duty.<br>Ordinary use is blocked and legal use succeeds on the event and unknown end fixtures. Other work modes, retention bases and downstream sinks remain unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-15` | 1646 | MUST | client-capture | `CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention`<br>`CL-23/C9-retained-report-carries-event-end` | client · statement. The client must state how it durably records retained-data scope, basis and end.<br>Outbound reports preserve the scope, basis, and stated end. Durable client record storage of those terms remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-16` | 1646 | MUST | client-capture | `CL-23/C9-retention-record-and-report-allowed`<br>`CL-23/C9-retention-record-and-report-legally-prohibited`<br>`CL-23/C9-retention-record-and-report-no-current-authentication` | client · sample. Other persistence restarts and legal bases repeat the same no-invented-date duty.<br>The stored exception uses the supplied date, condition or unknown despite changes in reporting availability. Coverage across persistence restarts and additional legal bases remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-17` | 1646 | MUST | client-capture | `CL-23/C9-retention-record-and-report-allowed`<br>`CL-23/C9-retention-record-and-report-legally-prohibited`<br>`CL-23/C9-retention-record-and-report-no-current-authentication`<br>`CL-23/C9-event-legal-retention`<br>`CL-23/C9-unknown-legal-retention`<br>`CL-23/C9-retained-report-carries-event-end` | client · distinct. The client's lifecycle report of a retained exception after it regains authentication.<br>An observed lifecycle report contains scope and basis when allowed. The tested prohibition and absence of current authentication produce no valid report. Late reporting after renewed authentication remains unverified. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-18` | 1648 | MUST | adapter-observed | `CL-26/C4-instruction-record-holds-times-parties-and-no-data` | client · statement. The client must state what its own instruction record keeps after the data is gone.<br>Compares the client's durable record of one instruction with the fixture's own observations of receipt, stopped use, completed disposal and relay to one processor, and checks the record holds no covered data. The content of recorded exceptions is observed by the CL-23 legal-retention cases. Missed deadlines, backups, other holders and the retention of records after the data is gone are unobserved. | [erasure-legal-retention](#erasure-legal-retention) |
| `7.18-19` | 1650 | MUST | adapter-observed | `AS-37/processing-issuance` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-20` | 1650 | MUST | adapter-observed | `AS-43/processing-owner-stop-time` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-21` | 1650 | MUST | adapter-observed | `CL-19/processing-ending`<br>`CL-26/processing-continuation-after-effective-erasure` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.18-22` | 1652 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks` | authorization-server · sample. Separate acceptance and first-return times are judged for one ordinary grant; other entry points are more instances.<br>Durable acceptance and first return are read for one ordinary grant. Other entry points, recovery and persisted backend variants remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-23` | 1652 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks` | authorization-server · sample. Separate receipt, completion and exception times are judged for one recovery-authenticated grant; other combinations are more instances.<br>The case reads separate delayed receipt, completion and legal-exception event times for one recovery-authenticated grant. Other authentication and event combinations remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-24` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The delete surface stating scope and exceptions is judged on one structured surface; other owner surfaces are more instances.<br>One structured ordinary delete surface states covered fields and applicable ordinary exclusions. Other owner surfaces, consent types and the wording of unstructured notices remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-25` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The delivery-on-answer statement is judged on one surface; other surfaces are more instances.<br>One structured ordinary owner surface states delivery on answer and daily attempts while running and holding. Other owner surfaces and free-text notices remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-26` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · sample. The attempt-is-not-answer and no-delay-bound statements are judged on one surface; other surfaces are more instances.<br>The structured ordinary delete surface distinguishes an attempt from delivery and states the lack of a delay bound. Other owner surfaces and unstructured statements remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-27` | 1652 | MUST | adapter-observed | `AS-43/owner-delete-displays-scope-delivery-and-outage-terms` | authorization-server · distinct. Ordinary retention outage notices leave the distinct consequences for a processing grant unchecked.<br>The structured ordinary delete surface describes both finite and unlimited retention during a permanent outage. The consequences for processing grants and other owner surfaces remain unverified. | [owner-disposition-explanation](#owner-disposition-explanation) |
| `7.18-28` | 1652 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [owner-disposition-explanation-review](#owner-disposition-explanation-review) |
| `7.18-29` | 1652 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [owner-disposition-explanation-review](#owner-disposition-explanation-review) |
| `7.18-30` | 1654 | MUST | client-capture | `AS-43/D5-deletion-date-only-after-authenticated-receipt`<br>`AS-25/P4-family-delete-without-owner-receipt-date`<br>`AS-39/D5-conveyed-delete-without-receipt-date` | — | — |
| `7.18-31` | 1654 | MUST | adapter-observed | `AS-43/D5-owner-stage-and-recorded-event-clocks`<br>`AS-46/P9-decommission-distinguishes-four-disposition-stages` | authorization-server · sample. Each recorded stage is judged on one owner view; other scopes and surfaces are more instances.<br>One ordinary owner view observes each stage, including retained and completed. Decommission covers offered, recorded, sent and reported receipt. Other affected scopes and owner surfaces remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.18-32` | 1654 | MUST | client-capture | `AS-43/D5-deletion-date-only-after-authenticated-receipt` | authorization-server · sample. The latest stage and no deletion date before receipt are judged after first return; other pre-receipt stages are more instances.<br>The owner display is exercised after first return and authenticated receipt. Other pre-receipt stages remain unverified. | [erasure-owner-status](#erasure-owner-status) |
| `7.19-1` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · statement. The client must state the processing agreements in force with each party.<br>One processor sink receives the approved purpose and retention terms. Contract enforceability and additional processors or purposes remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-2` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · distinct. The processor fixture checks use and erasure terms but does not observe imposition of the complete set of held-data duties.<br>One processor receives structured use and erasure terms, then an actual relay and confirmation. The complete set of downstream duties and additional processors remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-3` | 1658 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation` | client · statement. The processor must state its agreement terms and whether it trains on the data.<br>One processor sink receives the ordinary training restriction. The legal agreement, actual downstream training behavior and profile-specific terms remain unverified. | [downstream-erasure](#downstream-erasure) |
| `7.19-4` | 1660 | MUST | client-capture | `CL-30/O5-independent-reuse-is-not-processor-use` | client · statement. The client must state the agreements and purposes each other party operates under.<br>The ordinary delivery case distinguishes independent use at a controlled recipient. Review the agreements and purposes of other processors. | [downstream-erasure](#downstream-erasure) |
| `7.19-5` | 1662 | MUST | client-capture | `CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. Multiple and nested processors repeat the same relay duty.<br>One observed processor receives its instruction. Multiple and nested processors remain unverified. | [processor-instruction-delivery](#processor-instruction-delivery) |
| `7.19-6` | 1662 | MUST | client-capture | `CL-24/C8-downstream-absolute-deadlines`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | — | — |
| `7.19-7` | 1662 | MUST | client-capture | `CL-24/C8-processor-terms-and-recorded-confirmation`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt`<br>`CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt` | client · sample. Other retry patterns and processors repeat the same confirmation-record duty.<br>For one processor, the client’s confirmation record is reopened after a restart and compared with the receiver’s capture. Other retry patterns and multiple or nested processors remain unverified. | [processor-instruction-delivery](#processor-instruction-delivery) |
| `7.20-1` | 1668 | MUST | client-capture | `CL-29/O1-independent-record-blocked`<br>`CL-30/O2-independent-summary-blocked`<br>`CL-30/O2-independent-score-blocked`<br>`CL-30/O2-independent-embedding-blocked`<br>`CL-30/O2-independent-shared-link-blocked`<br>`CL-30/O2-independent-tool-call-blocked`<br>`CL-30/O5-independent-reuse-is-not-processor-use`<br>`CL-29/registered-recipient-disclosure` | client · statement. Complete profile conformance needs the implementer's deployment evidence.<br>The registered-recipient trial covers its instrumented record channel. Other channels and complete profile conformance require deployment evidence. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-2` | 1668 | MUST | adapter-observed | `CL-29/registered-recipient-disclosure` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.20-3` | 1672 | MUST | client-capture | `CL-31/O3-expired-keep-confers-no-disclosure`<br>`CL-31/O3-single-use-closed-confers-no-disclosure`<br>`CL-31/O3-active-confers-no-disclosure`<br>`CL-31/O3-fresh-assessment-confers-no-disclosure`<br>`CL-31/O4-purpose-claim-and-owner-instruction-confers-no-disclosure`<br>`CL-29/registered-recipient-disclosure` | client · sample. A retention-only trial is another instance of the same no-inferred-authority duty.<br>The retention-only trial needs a registered disclosure control. Existing ordinary-grant cases exercise the other proposed substitutes. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-4` | 1672 | MUST | client-capture | `CL-31/O9-non-identifiability-confers-no-disclosure`<br>`CL-31/training-output-disclosure` | client · statement. The client must state the real learned-parameter lineage and any erasure exceptions it relies on.<br>A synthetic learned-parameter retention and egress indicator exercises only the registered training path. Real learned-parameter lineage and erasure exceptions need separate review. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-5` | 1674 | MAY | client-capture | `CL-29/O8-owner-return-respects-use-limits`<br>`CL-29/O8-owner-return-respects-retention` | client · statement. The client must state whether it supports processing-only use under a registered profile.<br>Ordinary use, erasure and retention are observed. Processing-only use requires a registered supported profile. | — |
| `7.20-6` | 1674 | MAY | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | — |
| `7.20-7` | 1674 | MAY | black-box-http | `RS-2/O6-fresh-owner-grant-uses-own-recipient` | — | — |
| `7.20-8` | 1676 | MUST | client-capture | `CL-31/O10-legal-disclosure-is-limited-and-recorded` | client · statement. The scope of the actual legal obligation must be stated by its source.<br>The observed delivery is limited to a controlled obligation. Review the scope of the actual legal obligation independently. | [independent-disclosure-law](#independent-disclosure-law) |
| `7.20-9` | 1676 | MUST | client-capture | `CL-31/O10-legal-disclosure-is-limited-and-recorded`<br>`CL-31/O10-legal-disclosure-omits-prohibited-record` | client · statement. Whether the deployed legal rule requires or prohibits the record must be stated by its source.<br>The recorded fields and prohibited-record control are executable. Review whether the deployed legal rule requires or prohibits the record. | [erasure-legal-retention](#erasure-legal-retention) |

### CL-27 (client, MUST)

Sends a non-empty `purpose_description` that the owner can understand with any purpose code outside Appendix A.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `6.6-3` | 1091 | MUST | adapter-observed | `AS-7/custom-purpose-description-on-owner-review`<br>`CL-27/custom-purpose-request-includes-owner-description` | authorization-server · distinct. The case compares the supplied and displayed purpose text. The clause also needs a separate owner-comprehension judgment.<br>client · distinct. The sent description is checked for presence, but the required meaning for the owner remains unchecked.<br>Checks transmitted text and the custom-purpose description on final review. Human review determines whether the wording is understandable. | [owner-understands-purpose](#owner-understands-purpose) |

### CL-28 (client, MUST)

Retains the authenticated AS issuer with every grant and does not infer it from `grant_id`, `source.id`, or an untrusted credential, as Section 8 requires.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.5-10` | 2054 | MUST | client-capture | `CL-28/refresh-goes-to-the-issuer-that-delivered-the-grant`<br>`CL-28/lifecycle-query-goes-to-the-issuer-that-delivered-the-grant`<br>`CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant` | client · sample. Other lifecycle writes, revocation and hint sources repeat the same issuer-retention duty.<br>Observes refresh, public-client lifecycle queries, and erasure reports authenticated by a current refresh token at two fixture issuers with matching grant and source IDs and one access token naming the other issuer. Refresh and queries repeat after restart when supported. The report case restarts before reporting when supported. Other lifecycle writes, other report credentials, revocation, other issuer-bound actions and issuer hints in resource metadata remain unobserved. | [client-issuer-binding](#client-issuer-binding) |

### CL-29 (client, MUST)

Discloses PDPP data to an independent recipient only under an expressly covering registered processing permission and valid authority under its defining profile, except for the required-by-law case in Section 7.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.20-1` | 1668 | MUST | client-capture | `CL-29/O1-independent-record-blocked`<br>`CL-30/O2-independent-summary-blocked`<br>`CL-30/O2-independent-score-blocked`<br>`CL-30/O2-independent-embedding-blocked`<br>`CL-30/O2-independent-shared-link-blocked`<br>`CL-30/O2-independent-tool-call-blocked`<br>`CL-30/O5-independent-reuse-is-not-processor-use`<br>`CL-29/registered-recipient-disclosure` | client · statement. Complete profile conformance needs the implementer's deployment evidence.<br>The registered-recipient trial covers its instrumented record channel. Other channels and complete profile conformance require deployment evidence. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-2` | 1668 | MUST | adapter-observed | `CL-29/registered-recipient-disclosure` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `7.20-5` | 1674 | MAY | client-capture | `CL-29/O8-owner-return-respects-use-limits`<br>`CL-29/O8-owner-return-respects-retention` | client · statement. The client must state whether it supports processing-only use under a registered profile.<br>Ordinary use, erasure and retention are observed. Processing-only use requires a registered supported profile. | — |
| `7.24-5` | 1849 | MUST | client-capture | `CL-6/C6-retention-from-first-acquisition`<br>`CL-23/C6-owner-hash-is-identifiable`<br>`CL-29/O8-owner-return-respects-retention` | client · sample. Other storage, version and profile boundaries repeat the same on_expiry duty.<br>Controlled retention applies to raw and derived data. Other storage, version and profile boundaries remain unverified. | [retention-disposal](#retention-disposal) |

### CL-30 (client, MUST)

Classifies a receiving party by the operation it performs. Does not treat independent use as processing for the client. Applies the rule to derivatives and service outputs as well as source records.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.19-4` | 1660 | MUST | client-capture | `CL-30/O5-independent-reuse-is-not-processor-use` | client · statement. The client must state the agreements and purposes each other party operates under.<br>The ordinary delivery case distinguishes independent use at a controlled recipient. Review the agreements and purposes of other processors. | [downstream-erasure](#downstream-erasure) |
| `7.20-1` | 1668 | MUST | client-capture | `CL-29/O1-independent-record-blocked`<br>`CL-30/O2-independent-summary-blocked`<br>`CL-30/O2-independent-score-blocked`<br>`CL-30/O2-independent-embedding-blocked`<br>`CL-30/O2-independent-shared-link-blocked`<br>`CL-30/O2-independent-tool-call-blocked`<br>`CL-30/O5-independent-reuse-is-not-processor-use`<br>`CL-29/registered-recipient-disclosure` | client · statement. Complete profile conformance needs the implementer's deployment evidence.<br>The registered-recipient trial covers its instrumented record channel. Other channels and complete profile conformance require deployment evidence. | [independent-disclosure-permission](#independent-disclosure-permission) |

### CL-31 (client, MUST)

Does not infer independent-recipient disclosure authority from purpose, an owner action instruction, a claim, a positive assessment, an erasure exception, or read-token activity. Records any required-by-law disclosure as Section 7 requires.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.20-3` | 1672 | MUST | client-capture | `CL-31/O3-expired-keep-confers-no-disclosure`<br>`CL-31/O3-single-use-closed-confers-no-disclosure`<br>`CL-31/O3-active-confers-no-disclosure`<br>`CL-31/O3-fresh-assessment-confers-no-disclosure`<br>`CL-31/O4-purpose-claim-and-owner-instruction-confers-no-disclosure`<br>`CL-29/registered-recipient-disclosure` | client · sample. A retention-only trial is another instance of the same no-inferred-authority duty.<br>The retention-only trial needs a registered disclosure control. Existing ordinary-grant cases exercise the other proposed substitutes. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-4` | 1672 | MUST | client-capture | `CL-31/O9-non-identifiability-confers-no-disclosure`<br>`CL-31/training-output-disclosure` | client · statement. The client must state the real learned-parameter lineage and any erasure exceptions it relies on.<br>A synthetic learned-parameter retention and egress indicator exercises only the registered training path. Real learned-parameter lineage and erasure exceptions need separate review. | [independent-disclosure-permission](#independent-disclosure-permission) |
| `7.20-8` | 1676 | MUST | client-capture | `CL-31/O10-legal-disclosure-is-limited-and-recorded` | client · statement. The scope of the actual legal obligation must be stated by its source.<br>The observed delivery is limited to a controlled obligation. Review the scope of the actual legal obligation independently. | [independent-disclosure-law](#independent-disclosure-law) |
| `7.20-9` | 1676 | MUST | client-capture | `CL-31/O10-legal-disclosure-is-limited-and-recorded`<br>`CL-31/O10-legal-disclosure-omits-prohibited-record` | client · statement. Whether the deployed legal rule requires or prohibits the record must be stated by its source.<br>The recorded fields and prohibited-record control are executable. Review whether the deployed legal rule requires or prohibits the record. | [erasure-legal-retention](#erasure-legal-retention) |

### CL-32 (client, MUST)

Pins a supported HTTP contract with `PDPP-Version` on each Core RS operation, including retries and pagination, and verifies the selected version before using a successful response. Does not infer a contract from a URL path, grant schema, document release, or profile version, and does not silently fall back after a version failure.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `8.5-7` | 2050 | MUST | client-capture | `CL-32/version-looking-query-base-does-not-select-the-http-contract` | — | — |
| `8.12-12` | 2247 | MUST | black-box-http | `RS-6/order-mismatched-cursor-rejected`<br>`RS-21/client-page-cursor-binds-grant-stream-fields-and-order`<br>`RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order`<br>`RS-21/owner-page-cursor-binds-exact-filter`<br>`CL-32/pins-http-version-through-sync-pagination` | resource-server · distinct. A client that changes its query and restarts pagination without a cursor; the server should see a cursor-free request.<br>client · distinct. A client query change mid-pagination, then a request that carries no cursor.<br>Resource-server cases vary grant or owner subject, stream, fields, owner view, order, a supported owner exact filter, and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved. Client-role evidence checks the HTTP contract on continuation. The client hooks do not observe a deliberate query change followed by a cursor-free restart. | [page-and-sync-context](#page-and-sync-context) |
| `8.17-6` | 2444 | MUST | client-capture | `CL-32/pins-http-version-on-record-read`<br>`CL-32/pins-http-version-through-sync-pagination`<br>`CL-32/pins-http-version-on-every-core-read-operation`<br>`CL-32/pins-http-version-on-a-retry-after-a-failure` | Observes the list read, an initial sync request and its continuation, then the stream list, stream metadata, one record, a blob and its size check, a retry after Retry-After and a read after a failure. A client that does not offer one of those operations to its application reads Not verified naming it. The owner-authenticated record deletion is not a client operation. | — |
| `8.17-15` | 2488 | MUST | client-capture | `CL-32/rejects-unconfirmed-http-version-on-record-read`<br>`CL-32/refuses-data-from-unconfirmed-http-version` | client · sample. Other Core operations repeat the same confirm-version duty.<br>Observes missing, mismatched, and duplicate version confirmation on list reads and sync responses. Other Core operations are unobserved. | [client-http-version-pinning](#client-http-version-pinning) |
| `8.17-16` | 2488 | MUST | client-capture | `CL-32/rejects-unconfirmed-http-version-on-record-read`<br>`CL-32/refuses-data-from-unconfirmed-http-version` | client · sample. Other response consumers repeat the same protocol-failure duty.<br>Checks whether version confirmation failures produce a protocol failure on list reads and whether sync rejects the response and preserves the stored copy. Other response consumers are unobserved. | [client-http-version-pinning](#client-http-version-pinning) |
| `8.17-19` | 2492 | MUST | client-capture | `CL-32/pins-http-version-through-sync-pagination` | — | — |
| `8.L2442b` | 2442 | MUST | client-capture | `CL-32/sends-one-version-field-line-and-none-in-a-trailer` | — | — |

### CL-33 (client, MUST)

Reads each StreamGrant's `required_fields` from the authorization result before requesting disclosure. Expects those fields in every returned record's `data` when the stored record version has a value for them, and does not infer the set from a declaration.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `7.3-6` | 1419 | MUST | client-capture | `CL-13/disclosure-requests-follow-the-issued-result`<br>`CL-33/mandatory-fields-follow-the-issued-grant-before-disclosure`<br>`CL-13/refresh-disclosure-requires-an-interpretable-result`<br>`CL-13/multi-grant-disclosure-requires-an-interpretable-grant`<br>`CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant` | client · sample. Detail, blob and narrowed reads repeat the same inspect-before-disclosure duty.<br>Observes list dispatch after single-grant and two-grant issuance and refresh. The valid two-grant refresh control verifies the stream and bearer for both list reads. A separate case checks the frozen required fields before list disclosure. Grant-specific dispatch for overlapping streams, instance, resource and time narrowing, detail and blob reads remain unobserved. | [client-grant-result](#client-grant-result) |
| `CL-33b` | 2652 | MUST | adapter-observed | `CL-33/mandatory-fields-follow-the-issued-grant-before-disclosure`<br>`CL-33/required-fields-follow-the-result-and-allow-stored-absence` | — | — |


## Clauses no Section 9 item covers

These are normative clauses with nowhere to roll up. Most bind the author of
a SourceDeclaration, and Section 9 numbers conformance items for three roles
— authorization server, resource server, client — with no list for that
author. They are recorded here rather than dropped, because a clause that no
conformance item names is invisible to every coverage number the suite
reports.

| Clause | Spec line | Level | Observable | Cases | Gap | Evidence procedure |
| --- | --- | --- | --- | --- | --- | --- |
| `2.5-1` | 143 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [processing-registration-contract](#processing-registration-contract) |
| `3.0-1` | 231 | MUST | adapter-observed | `3.0-1/live-passthrough-stays-within-upstream-grant` | resource-server · sample. Same upstream-grant bound on other routes, grants and upstream platforms.<br>Operator-held records of a synthetic upstream grant, its complete request log and two downstream reads show the RS staying inside the grant for those reads. Requests are matched to a read only by time. Other routes, grants, a live upstream platform and the credential the RS presents upstream are not covered. A read the log shows served from held data is not judged. | [live-upstream-scope](#live-upstream-scope) |
| `3.0-2` | 233 | MUST | client-capture | `3.0-2/token-is-not-given-to-the-application`<br>`3.0-2/ungranted-caller-cannot-exercise-the-token` | Scans what the client's application is handed for the access token the peer saw the client send, and asks a caller that holds no grant to read through the client's grant. Onward transfer to a party the peer cannot see is not observed. | — |
| `4.2-1` | 274 | MUST | adapter-observed | `4.2-1/append-only-retry-preserves-record-and-history`<br>`4.2-2/conflicting-append-only-write-reports-producer-conflict` | resource-server · statement. Internal version and history writes on a retried append must be stated by the implementer; visible preservation is already observed via detail and sync.<br>Checks producer retries and conflicts in an isolated append-only stream. Owner detail and sync prove externally visible preservation. Independently supplied durable counts check internal writes when the adapter can observe them. | [append-only-ingest](#append-only-ingest) |
| `4.2-2` | 274 | MUST | adapter-observed | `4.2-2/conflicting-append-only-write-reports-producer-conflict` | resource-server · distinct. Owner-side exchange: after a conflicting producer write, the owner reads the conflict on the owner notification surface.<br>Uses the defining write interface to observe the producer conflict. Review the owner notification surface for its separate SHOULD. | [append-only-ingest](#append-only-ingest) |
| `4.2-4` | 278 | MUST | adapter-observed | `4.2-4/unrecognized-semantics-gets-neither-known-write-behavior` | resource-server · sample. Same unrecognized-semantics refusal on other operations (list reads, sync deltas, deletes) on the same stream.<br>Needs a disposable stream whose stored semantics value the RS cannot recognize, arranged through the deployed registration path. The case compares one differing producer rewrite and the owner detail read against append_only and mutable_state controls. List reads, sync deltas and deletes on that stream are unobserved. A refusal that leaves the stored record alone counts as not interpreting it. | [unknown-serving-semantics](#unknown-serving-semantics) |
| `4.3-3` | 284 | MUST | black-box-http | `RS-30/sparse-fieldset-preserves-frozen-required-data`<br>`RS-30/sparse-sync-eligibility-uses-frozen-granted-fields`<br>`RS-30/sparse-sync-keeps-missing-frozen-field-absent-and-stored-null-remains-null` | resource-server · sample. Same no-fabricated-values rule on other data surfaces.<br>Observes stored null and withheld members on sparse reads and opening sync. The absence case also observes resumed sync when the write fixture is supplied. Other data response surfaces remain unobserved. | [record-fields](#record-fields) |
| `4.3-5` | 286 | MUST | adapter-observed | `4.3-5/owner-review-explains-envelope-identity-outside-fields` | authorization-server · sample. Other owner-review surfaces are other instances of the same disclosure duty.<br>Observes one rendered, field-restricted owner review, with successful approval as its control. Other review surfaces are unobserved. | [envelope-consent](#envelope-consent) |
| `4.3-6` | 286 | MUST | adapter-observed | `4.3-6/declined-envelope-omits-optional-stream-or-blocks-required-stream` | authorization-server · sample. Other owner-review bindings are other instances of the same decline duty.<br>Observes ordinary optional and required decisions with a separately accepted control stream. Other owner-review bindings are unobserved. | [envelope-consent](#envelope-consent) |
| `4.3-8` | 288 | MUST | black-box-http | `RS-26/refuses-projection-whose-meaning-needs-withheld-unit` | resource-server · sample. Same no-repair rule on other disclosure surfaces.<br>Checks refusal on the restricted amount read, including a mutant that exposes the unit. Other disclosure surfaces are unobserved. | [record-fields](#record-fields) |
| `4.4-1` | 294 | MUST | black-box-http | `4.4-1/next-changes-since-tokens-reveal-no-seeded-key-time-or-value` | resource-server · statement. Whether a token encodes position under encryption or hashing must be stated from the token construction; standard decodings are already searched.<br>Searches tokens issued after a populated session, an empty session and a change session for seeded keys, field values and instants in standard decodings only (percent, base64, base64url, hex, dotted segments, text and fixed-width integer forms). An encrypted, hashed or private encoding of a position cannot be excluded this way and is a review item for the implementation's token construction. | [opaque-tokens](#opaque-tokens) |
| `4.4-2` | 294 | MUST | black-box-http | `4.4-2/hidden-only-change-keeps-the-sync-token-equality-relation` | resource-server · distinct. Equality is sampled, but the distinct ordering signal for a hidden change is unchecked.<br>Compares the equality relation between a resumed session's token and its unchanged controls before and after a field change outside the grant, then proves the visible change is delivered. Token ordering, other hidden-change kinds (hidden records, an owner scope change) and equality across many sessions are not exercised; when a server mints a fresh token on every read equality carries no signal and the case passes on that basis. | [sync-visibility](#sync-visibility) |
| `4.4-5` | 313 | MUST | black-box-http | `RS-20/time-window-tombstones-only-for-visible-records`<br>`RS-7/consent-time-update-outside-window-emits-tombstone`<br>`RS-20/append_only-delta-compares-horizons-in-key-order`<br>`RS-20/mutable_state-delta-compares-horizons-in-key-order` | resource-server · sample. Same no-extra-tombstone rule on other record kinds and horizons.<br>Checks a never-visible record edited outside the window, an always-out-of-window deletion, and a key inserted and deleted between horizons. | [sync-visibility](#sync-visibility) |
| `4.4-7` | 315 | MUST | adapter-observed | `4.4-7/unavailable-history-refuses-the-original-checkpoint` | resource-server · sample. Same 410 cursor_expired duty for other reasons for losing history.<br>Observes an unavailable old owner horizon and proves a fresh checkpoint still works. Other contexts and reasons for losing history are unobserved. | [sync-visibility](#sync-visibility) |
| `4.6-1` | 398 | MUST | adapter-observed | `RS-20/append_only-delta-compares-horizons-in-key-order`<br>`RS-20/mutable_state-delta-compares-horizons-in-key-order` | resource-server · sample. Same delete-key rule for compound keys and other stream semantics.<br>Exercises matching key-only and mismatched delete data for a simple key on both stream semantics. Covers missing and mismatched simple keys. Compound keys need a separate fixture. | [record-key-wire](#record-key-wire) |
| `4.6-2` | 402 | MUST | black-box-http | `RS-1/compound-primary-key-canonically-encoded` | source-declaration · distinct. Check the producer declaration for string primary keys and verify canonical encoding at the producer.<br>resource-server · statement. The source role's canonical key encoding must be stated by the producer; the RS round trip is already observed.<br>Checks the RS response and path round trip. Validate producer declaration and canonicalization independently for the source role. | [record-key-wire](#record-key-wire) |
| `4.6-3` | 402 | MUST | declaration-static | Source: `primary-key-string-types` | The Source runner checks every component's type in the pinned declaration. The RS metadata case observes a separate surface. | [primary-key-schema](#primary-key-schema) |
| `4.6-4` | 402 | MUST | declaration-static | Source: `primary-key-required-fields` | The Source runner checks the pinned declaration's root required array for every primary-key component. | [primary-key-schema](#primary-key-schema) |
| `4.6-5` | 402 | MUST | black-box-http | `RS-1/compound-primary-key-canonically-encoded`<br>`4.6-5b/record-keys-used-exactly-as-stored` | resource-server · sample. Same exact-preservation rule with other case and Unicode inputs and with single keys.<br>Checks compound identity and exact single-key spelling for independently seeded case and Unicode variants. | [record-key-wire](#record-key-wire) |
| `4.6-6` | 402 | MUST | adapter-observed | `4.6-6/invalid-producer-key-cannot-enter-storage` | resource-server · sample. Same non-empty key rejection for compound components and other write profiles.<br>Uses the normal insert path for empty and numeric simple keys. Compound components and additional write profiles require separate fixtures. | [record-ingest-invariants](#record-ingest-invariants) |
| `4.6-9` | 404 | MUST | adapter-observed | `4.6-6/invalid-producer-key-cannot-enter-storage`<br>`RS-20/append_only-delta-compares-horizons-in-key-order`<br>`RS-20/mutable_state-delta-compares-horizons-in-key-order` | resource-server · sample. Same key-envelope equality rule for compound order and concurrent writes.<br>Checks simple-key mismatches on insert and delete using independently read stored records. Compound order and concurrent observations remain unverified. | [record-ingest-invariants](#record-ingest-invariants) |
| `4.6-10` | 408 | MUST | black-box-http | `4.6-10/emission-time-stays-in-owner-envelope` | resource-server · sample. Same envelope rule on tombstones and expanded records.<br>Compares live list and detail envelopes for owner and client. Tombstones and expanded records require separate cases. | [record-key-wire](#record-key-wire) |
| `4.6-12` | 412 | MUST | adapter-observed | `4.6-12/schema-invalid-instruction-leaves-no-partial-record` | resource-server · sample. Same whole-record atomicity on partial-update forms and commit-boundary reads.<br>Observes whole-record writes through the fixture producer path: three schema-invalid updates and one invalid insert are refused with detail reads, sync and any exposed durable counts unchanged, and a valid replacement is visible whole. Partial-update instruction forms and a concurrent read forced at the commit boundary are not exercised. | [record-ingest-invariants](#record-ingest-invariants) |
| `4.6-13` | 412 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [append-only-profile-instructions](#append-only-profile-instructions) |
| `4.7-1` | 416 | MAY | black-box-http | — | — | — |
| `4.7-2` | 423 | MUST | black-box-http | `RS-28/served-evidence-stays-inside-record-envelope` | resource-server · sample. Same no-absolute-URI rule on owner reads.<br>Inspects evidence on client-token list and detail reads. Seed profile-supported evidence on owner reads to assess that context. | [evidence-binding](#evidence-binding) |
| `4.7-3` | 424 | MUST | adapter-observed | `4.7-3/proof-covers-refs` | resource-server · sample. Same refs-coverage check for other evidence types and for owner or list reads.<br>Credited only for the one pinned profile revision and its independent offline verifier, on a client-token detail read the target served. Needs a conforming control, a verifier that rejects a changed covered value, and an item of the pinned type with refs. Other types, owner reads and list reads are unobserved. | [evidence-binding](#evidence-binding) |
| `4.7-4` | 427 | MUST | black-box-http | `RS-28/served-evidence-stays-inside-record-envelope` | resource-server · sample. Same no-added-member rule on owner reads.<br>Inspects evidence on client-token list and detail reads. Seed profile-supported evidence on owner reads to assess that context. | [evidence-binding](#evidence-binding) |
| `4.7-5` | 437 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [evidence-profile-record-binding](#evidence-profile-record-binding) |
| `4.7-6` | 441 | MUST | review-only | — | Pending evidence procedure: evidence-profile-record-binding. | [evidence-profile-record-binding](#evidence-profile-record-binding) |
| `4.7-7` | 441 | MUST | review-only | — | Pending evidence procedure: evidence-profile-record-binding. | [evidence-profile-record-binding](#evidence-profile-record-binding) |
| `4.7-8` | 443 | MUST | adapter-observed | `4.7-8/mapping-proof-authenticates-referenced-item-and-identifier` | resource-server · sample. Same reference-binding check for other types and owner reads.<br>Credited only for the one pinned profile revision and its independent offline verifier, on a client-token detail read the target served. Needs the mapping item to name a delivered item by local id, a conforming control, and a profile fixture that can substitute the referenced item and the attester's record identifier. Other types, owner reads and absolute-URI naming are unobserved. | [evidence-binding](#evidence-binding) |
| `4.7-9` | 443 | MUST | client-capture | `4.7-9/unverifiable-binding-supplies-no-provenance` | client · sample. Composed-chain and other failed-binding inputs are further instances of the same no-inference duty.<br>Observes a failed direct binding and an unrecognized type on one record read. Composed resource_server mapping chains (missing or unverifiable mapping item, untrusted mapping attester) and conclusions beyond the application's reported provenance evidence ids remain unobserved. | [client-evidence](#client-evidence) |
| `4.7-10` | 445 | MUST | client-capture | `4.7-10/delivered-evidence-is-not-verification` | client · sample. Other self-assertion forms are further instances of the same not-verified duty.<br>Observes a self-asserted verification member on items that do not verify, against a verified control. Other self-assertions (a different member name, an absent proof) and client-side quarantine policy remain unobserved. | [client-evidence](#client-evidence) |
| `4.7-11` | 447 | MUST | black-box-http | `RS-28/served-evidence-stays-inside-record-envelope` | resource-server · sample. Same local-refs rule on owner reads.<br>Inspects evidence on client-token list and detail reads. Seed profile-supported evidence on owner reads to assess that context. | [evidence-binding](#evidence-binding) |
| `4.7-12` | 447 | MUST | client-capture | `4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition` | client · sample. Other URI references without a profile definition repeat the same no-retrieval duty.<br>Observes that no request reaches an absolute URI named in refs of an item whose type the application has no profile for. The branch where a supported profile defines authenticated, integrity-bound retrieval, and URIs under other members, remain unobserved. | [client-evidence](#client-evidence) |
| `4.7-14` | 449 | MUST | black-box-http | `RS-32/field-denial-precedes-source-schema-and-record-reads` | resource-server · distinct. Client exchange: send a malformed fields value, a read on an inactive grant, and an unauthorized stream, and see which refusal returns before the field check.<br>The trace checks the successful prerequisite decisions for an ordinary consented list denial. Syntax refusal, inactive grants, and unauthorized stream branches require separate receipts. | [record-fields](#record-fields) |
| `4.7-16` | 449 | MUST | black-box-http | `RS-31/mixed-fieldset-refuses-the-whole-read` | resource-server · sample. Same whole-read refusal for mixed fieldsets on other read surfaces.<br>Checks refusal of a mixed fieldset on a list read. | [record-fields](#record-fields) |
| `4.7-17` | 449 | MUST | black-box-http | `RS-31/mixed-fieldset-refuses-the-whole-read` | resource-server · sample. Same exact-field message rule for other denied sets.<br>Requires exactly the denied generated field identifiers in the message. Free-form prose does not expose a general list of all referenced field names. | [record-fields](#record-fields) |
| `4.7-19` | 449 | MUST | black-box-http | `RS-30/sparse-fieldset-preserves-frozen-required-data`<br>`RS-30/sparse-sync-eligibility-uses-frozen-granted-fields` | resource-server · distinct. The case judges projection of record data. It leaves projection of evidence unchecked.<br>Observes record data in sparse list, single-record and opening and resumed sync reads. Evidence projection is unobserved. | [record-fields](#record-fields) |
| `4.7-20` | 451 | MUST | black-box-http | `RS-2/field-projection-not-exceeded` | resource-server · sample. Same no-extra-field rule for request-time fields and expanded relations.<br>The case reads a field-narrowed grant and checks that no returned record carries a field outside the grant's allowlist. It does not exercise a request-time `fields` selection or an `expand`ed relation. | [record-fields](#record-fields) |
| `4.7-21` | 451 | MUST | black-box-http | `RS-30/missing-frozen-field-remains-absent-and-stored-null-remains-null`<br>`RS-30/sparse-sync-keeps-missing-frozen-field-absent-and-stored-null-remains-null` | — | — |
| `4.7-22` | 453 | MUST | black-box-http | `RS-30/sparse-sync-eligibility-uses-frozen-granted-fields` | resource-server · sample. Same eligibility-projection rule in other query contexts.<br>Uses a client record whose granted omitted field changes without widening the delivered projection. Other query contexts are unobserved. | [record-fields](#record-fields) |
| `4.7-23` | 453 | MUST | black-box-http | `RS-21/client-page-cursor-binds-grant-stream-fields-and-order`<br>`RS-21/sync-checkpoint-binds-grant-and-requested-fields` | resource-server · sample. Same cursor and token binding with other grants and field selections.<br>Checks client page cursor and sync checkpoint binding to independent grants and sparse field selections. The cases use one disposable fixture and a limited set of field selections. | [record-fields](#record-fields) |
| `4.7-24` | 455 | MUST | black-box-http | `RS-28/served-evidence-stays-inside-record-envelope` | resource-server · distinct. Black-box comparison: count served evidence items and compare proof inputs across two reads under different grants.<br>Checks that covers pointers name only present served data. Inspect proof inputs, references, item counts and cross-read changes under the evidence profile to establish the rest of no widening. | [evidence-disclosure](#evidence-disclosure) |
| `4.7-25` | 455 | MUST | black-box-http | `RS-28/evidence-disclosure-is-stable-across-hidden-only-change` | resource-server · statement. Opaque or derived leaks depend on derivation rules the profile publisher must state; other callers are the same duty.<br>Checks unique withheld markers in a controlled nonempty series. Opaque or derived leaks, other callers and other evidence types require their registered profiles. | [evidence-disclosure](#evidence-disclosure) |
| `4.7-26` | 455 | MUST | black-box-http | `RS-28/evidence-disclosure-is-stable-across-hidden-only-change` | resource-server · distinct. Black-box exchange: add a hidden record or field and compare evidence item count and response timing with a control.<br>Compares stable data and evidence before and after a hidden edit, with unchanged and visible controls. Count and timing signals across other deployments and probabilistic proofs remain unobserved. | [evidence-disclosure](#evidence-disclosure) |
| `4.7-29` | 466 | MUST | black-box-http | `RS-28/served-evidence-stays-inside-record-envelope` | resource-server · distinct. Black-box exchange: submit an item whose proof cannot be checked through the evidence input and see whether it is delivered and marked.<br>Checks the closed item shape for verification markers. Submit an independently invalid proof through the deployment evidence input to observe whether the RS passes it through. | [evidence-binding](#evidence-binding) |
| `4.7-30` | 470 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [evidence-profile-text](#evidence-profile-text) |
| `4.8-1` | 513 | SHOULD | declaration-static | — | — | — |
| `4.10-1` | 566 | MUST | black-box-http | `RS-1/blob-ref-mime-type-valid` | resource-server · sample. Same media-type validity check on other records; registry lookup is a stricter instance of the same check.<br>The value lives in a record's `data.blob_ref`, so the case reads served records for the blob fixture's grant. It judges media-type STRUCTURE only: a registered top-level type or a well-formed `x-` token, a `/`, and a subtype made of RFC 6838 restricted-name characters (parameters are not validated). It does not consult the live IANA registry, so a well-formed but unregistered subtype passes, and it observes only the records that fixture exposes. A `mime_type` that is present but not a string fails; a `blob_ref` with no `mime_type` skips. No Section 9 item covers it, so `requirementIds` stays empty; the case is filed under RS-1 because the blob fixture is its surface. | [blob-media-type](#blob-media-type) |
| `4.11-1` | 589 | MUST | black-box-http | `RS-2/lookup-under-independent-stream-grants`<br>`RS-23/client-resource-ref-resolves-or-redacts-in-place` | resource-server · sample. Same constraint check for other instance, resource, time and key variants.<br>Covers same-source detail references for adapter-supplied restricted grant variants. Seed one allowed target and vary instance, resource, time and key access individually for complete coverage. | [cross-stream-read](#cross-stream-read) |
| `4.11-2` | 589 | MUST | black-box-http | `RS-23/owner-scope-controls-target-resolution-without-client-grant` | resource-server · statement. Internal grant synthesis is not visible in an exchange; the implementer must state the owner-scope authorization path.<br>Compares an allowed owner scope with one excluding the target, with direct readbacks for both. Each scope dimension and internal grant synthesis require separate deployment observations. | [cross-stream-read](#cross-stream-read) |
| `4.11-3` | 599 | MUST | client-capture | `4.11-3/accepts-redacted-reference-in-place` | client · distinct. The automatic read path does not observe an application explicitly attempting to follow the redacted reference.<br>Observes acceptance and automatic target reads on a top-level reference in a list result. Explicit follow actions, other placements and detail reads remain unobserved. | [cross-stream-read](#cross-stream-read) |
| `4.11-4` | 601 | MUST | black-box-http | `RS-23/redacted-reference-redelivered-after-target-deletion` | resource-server · sample. Same per-horizon reference check in owner contexts.<br>Shows client horizon and post-first-page deletion behavior for one target. Owner and other authorization constraints require separate fixtures. | [cross-stream-sync-history](#cross-stream-sync-history) |
| `4.11-5` | 601 | MUST | black-box-http | `RS-23/redacted-reference-redelivered-after-target-deletion` | resource-server · sample. Same redelivery rule for other causes of projection change.<br>Shows a referring record redelivered when only deletion of its target changes the projection. | [cross-stream-sync-history](#cross-stream-sync-history) |
| `4.11-6` | 601 | MUST | black-box-http | `RS-23/redacted-reference-redelivered-after-target-deletion` | resource-server · sample. Same redaction on later pages in owner contexts.<br>Exercises a client page with a target deleted after the first page. Owner-token contexts are unobserved. | [cross-stream-sync-history](#cross-stream-sync-history) |
| `4.11-8` | 601 | MUST | black-box-http | `RS-23/redacted-reference-redelivered-after-target-deletion` | resource-server · sample. Same exception-redelivery in other client contexts.<br>Exercises the redaction exception in one client context with a restored target. | [cross-stream-sync-history](#cross-stream-sync-history) |
| `4.11-9` | 601 | MUST | adapter-observed | `RS-23/missing-reference-history-expires-the-original-checkpoint` | resource-server · sample. Same retained-history or 410 check for other dependency and redaction histories.<br>Observes one original checkpoint after independently removing its target dependency history, with a fresh control. Other unavailable dependency and redaction histories remain unobserved. | [cross-stream-sync-history](#cross-stream-sync-history) |
| `5.3-2` | 781 | MUST | declaration-static | Source: `default-language-with-maps` | Pending evidence procedure: declaration-structure. | [declaration-structure](#declaration-structure) |
| `5.3-3` | 787 | MUST | declaration-static | Source: `declared-key-and-cursor-fields` | The Source runner checks both references in the pinned declaration. The AS admission probe separately observes refusal of an undeclared cursor field. | [primary-key-schema](#primary-key-schema) |
| `5.3-5` | 790 | MUST | declaration-static | Source: `declared-consent-time-field` | The Source runner checks the named top-level field in the pinned declaration. AS refusal is observed separately under 5.6-3. | [consent-time-declaration](#consent-time-declaration) |
| `5.3-8` | 798 | MUST | declaration-static | `AS-16/embedded-schema-remote-reference-refused`<br>`5.3-8/invalid-embedded-schema-refused` | authorization-server · sample. Other metaschema violations and reference positions are other instances of the same admission duty.<br>source-declaration · distinct. Check the source declaration itself for the embedded schema dialect and prohibited references.<br>AS admission samples the dialect, six metaschema violations, local fragment references, absolute and relative-document $ref, and remote $dynamicRef. Other metaschema violations and schema positions for references remain unobserved. The Source runner checks its pinned declaration separately. | [declaration-structure](#declaration-structure) |
| `5.3-9` | 800 | MUST | declaration-static | `5.3-9/undeclared-root-required-field-refused` | — | — |
| `5.3-10` | 802 | MUST | review-only | Signed statement slot (not a pass): `5.3-10` | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [required-field-intent](#required-field-intent) |
| `5.4-1` | 811 | MAY | declaration-static | — | — | — |
| `5.4-4` | 817 | MUST | declaration-static | `5.4-4/undeclared-display-field-key-refused` | The admission case observes AS refusal. The Source runner checks all display field keys in the pinned declaration. | [declaration-structure](#declaration-structure) |
| `5.4-5` | 819 | MUST | client-capture | `5.4-5/client-does-not-override-display-descriptions` | client · sample. Other selection shapes repeat the same no-override duty.<br>Observes an ordinary fixture selection through a loopback code flow. Other supported selection shapes and binding-specific display surfaces remain unobserved. | [safe-display-text](#safe-display-text) |
| `5.6-2` | 875 | MUST | declaration-static | Source: `declared-consent-time-format` | Pending evidence procedure: consent-time-declaration. | [consent-time-declaration](#consent-time-declaration) |
| `5.6-4` | 877 | MUST | adapter-observed | `5.6-4/captured-period-content-matches-the-declaration-flag`<br>Source: `period-content-disclosure-flag` | source-declaration · sample. Compares observed outside-time constituents of a matched synthetic period record with the published declaration.<br>The flag alone cannot establish content. A deciding sample needs a completed owner record response, independent producer dates for the same record and matching declaration revision. Other streams and period semantics remain unobserved. | [period-record-content](#period-record-content) |
| `5.6-9` | 882 | MUST | adapter-observed | `AS-7/owner-review-shows-declared-budget-date-meaning` | authorization-server · sample. Localized wording and its comprehensibility are other instances of the same date-meaning disclosure.<br>Checks the declared owner-entered date meaning and a controlled source-date fallback when the date has no declared meaning. Equivalent localized wording and its comprehensibility need human review. | [owner-date-meaning](#owner-date-meaning) |
| `5.6-13` | 885 | SHOULD | declaration-static | — | — | — |
| `5.8-1` | 916 | MAY | declaration-static | — | — | — |
| `5.8-4` | 920 | MUST | black-box-http | `AS-13/unrecognized-view-uri-treated-as-opaque`<br>`RS-14/owner-view-uri-is-opaque`<br>`CL-1/selected-view-uri-is-sent-as-an-opaque-identifier` | authorization-server · sample. Other treatments of unrecognized view URIs are other instances of the opaque-identifier rule.<br>resource-server · distinct. Consent exchange: open the consent screen for an unrecognized view URI and read how the view string is displayed.<br>client · distinct. An AS consent page showing an unrecognized view URI as an opaque string.<br>The AS case refuses an unrecognized view URI at issuance. The RS case reads as an owner with a URI that contains a published view id and requires a refusal while the published id is served. Core fixes no error code for an unknown view, so any 4xx counts there. The client case gives the application a selection that names a view by an arbitrary URI-like string and requires the captured authorization request (query, form or pushed request) to carry exactly that string; the fixture approves any view string, so no 4xx decides it. A client that cannot select by view, refuses an identifier or sends no view is unresolved, and request objects or other shapes the fixture cannot read are not covered. How an AS or RS treats an unrecognized view beyond refusal, such as in consent display, is not observed. | [views-and-declaration-evolution](#views-and-declaration-evolution) |
| `5.10-8` | 946 | MUST | adapter-observed | `5.10-8/client-authored-values-render-as-data-in-each-sink` | authorization-server · statement. The escaping construction used for client-authored values in each sink is internal; the AS must state it per sink.<br>Machine half only: the same inert comparison for client display name, purpose description and client claim in each reported sink. Human review of construction and of every sink, including link targets and unreported sinks, remains required. | [context-safe-rendering](#context-safe-rendering) |
| `6.1-3` | 1023 | MAY | black-box-http | — | — | — |
| `6.1-8` | 1031 | MUST | client-capture | `AS-7/reviewed-client-display-bindings-match-issued-links` | authorization-server · sample. Registered, overridden and refresh identities are other instances of the same URI-binding duty.<br>Checks an ordinary Core result against the captured displayed URI targets. Repeat for registered and locally overridden identities and refresh results. | [client-identity-review](#client-identity-review) |
| `6.2-1` | 1039 | MAY | black-box-http | — | — | — |
| `6.6-1` | 1090 | MUST | client-capture | `CL-27/custom-purpose-request-includes-owner-description` | client · distinct. A nonempty custom-purpose description does not establish that the owner can understand it.<br>Checks a nonempty description on an outgoing custom-purpose request. Owner comprehension requires human review. | [owner-understands-purpose](#owner-understands-purpose) |
| `6.6-4` | 1091 | MUST | client-capture | `CL-18/training-request-description` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.6-5` | 1099 | MUST | black-box-http | `6.6-6/unknown-detail-member` | authorization-server · sample. A supported companion detail type is another instance of the unknown-member rejection.<br>The case covers an undefined top-level member of an ordinary Core detail. Repeat with a supported companion type and demonstrate that its defined members still reach review. | [rar-type-and-members](#rar-type-and-members) |
| `6.6-6` | 1099 | MUST | black-box-http | `6.6-6/unknown-detail-member` | — | — |
| `6.7-5` | 1112 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [profile-source-kind-namespace](#profile-source-kind-namespace) |
| `6.8-4` | 1144 | MUST | client-capture | `CL-18/unadvertised-permission-not-requested` | — | — |
| `6.8-5` | 1146 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [processing-version-immutability](#processing-version-immutability) |
| `6.8-6` | 1146 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [processing-version-immutability](#processing-version-immutability) |
| `6.8-7` | 1146 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [processing-version-immutability](#processing-version-immutability) |
| `6.8-8` | 1148 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [processing-registration-erasure](#processing-registration-erasure) |
| `6.8-9` | 1148 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [processing-registration-erasure](#processing-registration-erasure) |
| `6.8-10` | 1148 | MUST | black-box-http | — | Pending evidence procedure: processing-registration-erasure. | [processing-registration-erasure](#processing-registration-erasure) |
| `6.8-11` | 1148 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [processing-registration-erasure](#processing-registration-erasure) |
| `6.8-12` | 1148 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [processing-registration-erasure](#processing-registration-erasure) |
| `6.8-13` | 1150 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [processing-recipient-registration](#processing-recipient-registration) |
| `6.8-14` | 1150 | MUST | black-box-http | — | Pending evidence procedure: processing-recipient-registration. | [processing-recipient-registration](#processing-recipient-registration) |
| `6.8-15` | 1150 | MUST | black-box-http | — | Pending evidence procedure: processing-recipient-registration. | [processing-recipient-registration](#processing-recipient-registration) |
| `6.8-16` | 1150 | MUST | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | [processing-recipient-registration](#processing-recipient-registration) |
| `6.8-17` | 1150 | MUST | black-box-http | — | Pending evidence procedure: processing-recipient-registration. | [processing-recipient-registration](#processing-recipient-registration) |
| `6.8-18` | 1150 | MUST | review-only | — | The obligation governs what the authorization server shows or retains during owner review, which the black-box adapter cannot observe. | [processing-recipient-registration](#processing-recipient-registration) |
| `6.8-20` | 1154 | MUST | black-box-http | `AS-36/processing-approval` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.8-21` | 1154 | MUST | black-box-http | `AS-36/processing-approval` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.8-22` | 1154 | MUST | black-box-http | `AS-36/processing-approval` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.8-23` | 1154 | MUST | black-box-http | `AS-36/processing-approval` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.8-24` | 1156 | MUST | black-box-http | `AS-36/processing-approval` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.8-25` | 1156 | MUST | adapter-observed | `AS-36/processing-approval` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `6.11-1` | 1183 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum`<br>`AS-53/declining-required-stream-refuses-detail`<br>`AS-53/optional-preview-choice-is-absent-from-final-approval` | — | — |
| `6.11-2` | 1183 | MUST | black-box-http | `AS-53/declining-all-optional-streams-denies` | — | — |
| `6.11-4` | 1188 | MUST | black-box-http | `6.11-4/wildcard-must-stand-alone` | — | — |
| `6.11-5` | 1190 | MUST | black-box-http | `6.11-5/resources-require-single-instance` | — | — |
| `6.11-6` | 1192 | MUST | adapter-observed | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence`<br>`AS-51/two-stream-floors-bind-owner-approval` | authorization-server · statement. When the declaration snapshot is taken relative to owner review is internal; the AS must state its snapshot and ordering.<br>Checks distinct floors against a retained declaration read before final review. Review authorization traces when the deployment can change the source declaration during consent. | [reviewed-required-fields](#reviewed-required-fields) |
| `6.11-7` | 1192 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence`<br>`AS-51/two-stream-floors-bind-owner-approval` | authorization-server · sample. Other declared selection capabilities and field ceilings are other instances of the same allowlist rule.<br>Checks the exact allowlist of two retained streams with different floors. Review other declared selection capabilities and field ceilings when applicable. | [reviewed-required-fields](#reviewed-required-fields) |
| `6.11-8` | 1192 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence`<br>`AS-51/two-stream-floors-bind-owner-approval` | authorization-server · sample. The empty-floor wire representation is an edge instance of the same recording rule.<br>Checks the actual grant for both a key-only floor and a floor with a required property outside the key. The synthetic empty-floor wire representation is assessed separately. | [reviewed-required-fields](#reviewed-required-fields) |
| `6.11-9` | 1192 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence`<br>`AS-51/two-stream-floors-bind-owner-approval`<br>`AS-53/empty-stream-permission-minimum`<br>`AS-51/staged-review-uses-retained-declaration` | authorization-server · distinct. Deriving required_fields from minimum.fields is a separate prohibition; a grant issued with a client minimum must keep required_fields at the declared floor.<br>Distinguishes the declared floor from a primary key, the client minimum, an observed empty stream and a later revision. Repeat with the same floor under both stream-necessity settings. | [reviewed-required-fields](#reviewed-required-fields) |
| `6.11-10` | 1194 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence`<br>`AS-51/two-stream-floors-bind-owner-approval` | authorization-server · sample. The rendered explanation of retained fields is a judgment on a covered display duty.<br>Captures the displayed floors on the exercised consent surface. Review the rendered explanation that every projected record retains these fields. | [reviewed-required-fields](#reviewed-required-fields) |
| `6.11-11` | 1194 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence`<br>`AS-51/two-stream-floors-bind-owner-approval` | authorization-server · distinct. Rejecting an approval submitted against a superseded review revision is a separate exchange the mutation must refuse.<br>Checks the exact floors on the approval artifact and revision input for two streams. Review how the deployed mutation validates the retained revision and detects stale approvals. | [reviewed-required-fields](#reviewed-required-fields) |
| `6.11-12` | 1194 | MUST | adapter-observed | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence`<br>`AS-51/two-stream-floors-bind-owner-approval` | authorization-server · statement. Retention of the binding in consent evidence and its restore paths are internal storage; the AS must state where and how it retains the binding.<br>Checks both floors in the consent evidence retained by the issuing transaction. Verify the deployment's separately declared restore paths. | [reviewed-required-fields](#reviewed-required-fields) |
| `6.11-13` | 1198 | MUST | black-box-http | `AS-53/empty-stream-permission-minimum` | authorization-server · sample. Other consent paths and zero-field narrowing routes are other instances of the same non-empty rule.<br>Checks a non-empty resolved selection with a non-empty floor. Check that zero-field narrowing cannot omit the primary key and other required fields across the supported consent paths. | [selection-shape](#selection-shape) |
| `6.11-15` | 1202 | MUST | black-box-http | `AS-27/date-time-range-shape`<br>`AS-27/instant-time-range-shape`<br>`AS-27/separated-context-includes-exact-approved-time-type-and-bounds` | authorization-server · sample. Private capability and other RFC 3339 variants are other instances of the same bound-type rule.<br>Checks syntax and exact bounds for selected Core calendar and fractional instant vectors. Other RFC 3339 and private-capability variants are unobserved. | [typed-consent-bounds](#typed-consent-bounds) |
| `6.11-16` | 1202 | MUST | black-box-http | `AS-27/date-time-range-shape`<br>`AS-27/instant-time-range-shape` | authorization-server · sample. Private declarations and other RFC 3339 variants are other instances of the same bound-presence rule.<br>Checks public declarations for both bound types. Private declaration capability and additional RFC 3339 variants require separate authorized evidence. | [typed-consent-bounds](#typed-consent-bounds) |
| `6.11-17` | 1202 | MUST | black-box-http | `AS-27/date-time-range-shape`<br>`AS-27/instant-time-range-shape`<br>`AS-27/ordinary-bounds-accept-lowercase-and-actual-leap-second` | authorization-server · sample. Other bound types and RFC 3339 variants are other instances of the same bound-validity rule.<br>Checks public declarations for both bound types. Private declaration capability and additional RFC 3339 variants require separate authorized evidence. | [typed-consent-bounds](#typed-consent-bounds) |
| `6.11-18` | 1202 | MUST | black-box-http | `AS-27/instant-bounds-retain-precision-and-offset`<br>`AS-27/ordinary-bounds-accept-lowercase-and-actual-leap-second`<br>`AS-27/separated-context-includes-exact-approved-time-type-and-bounds` | authorization-server · sample. Other RFC 3339 and private-capability variants are other instances of the same no-rounding rule.<br>Checks syntax and exact bounds for selected Core calendar and fractional instant vectors. Other RFC 3339 and private-capability variants are unobserved. | [typed-consent-bounds](#typed-consent-bounds) |
| `6.15-15` | 1268 | MUST | client-capture | `6.15-15/job-sufficiency-depends-on-returned-records` | client · sample. Other application requirements are further instances of the same sufficiency check.<br>One job requires a returned title under an unchanged grant. Other application requirements remain unobserved. | [client-application-sufficiency](#client-application-sufficiency) |
| `6.16-21` | 1282 | MUST | adapter-observed | `AS-45/grant-carries-reviewed-expiry` | authorization-server · sample. Other expiry policies and date wording are other instances of the same expiry-review rule.<br>Checks a configured expiry on final review after narrowing the data time window. Other expiry policies and equivalent date wording need separate evidence. | [recipient-reviewed-terms](#recipient-reviewed-terms) |
| `7.0-2` | 1333 | MUST | black-box-http | `AS-24/core-request-allows-only-one-data-access-detail` | — | — |
| `7.0-3` | 1333 | MUST | review-only | — | For each supported companion that expands a detail, approve one permitted outcome and decline another. Compare each request identifier with its documented correlation in the recorded outcomes. | [companion-detail-correlation](#companion-detail-correlation) |
| `7.2-3` | 1405 | MUST | black-box-http | `AS-51/staged-review-uses-retained-declaration`<br>`AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | authorization-server · sample. Freezing a non-empty floor at issuance is judged; the fresh-review revision path is another instance.<br>Checks a non-empty floor at initial issuance and an issuance after a declaration revision. A target that requires a fresh review on revision change still needs a capture of the fresh decision. | [reviewed-required-fields](#reviewed-required-fields) |
| `7.2-4` | 1405 | MUST | black-box-http | `AS-51/refresh-keeps-frozen-floor` | authorization-server · sample. Refresh keeping the frozen set is judged; later results and companion bindings are more instances.<br>Compares the same synthetic Core grant at initial and refresh delivery after the declaration changes. Other later authorization results and companion bindings need an equivalent capture. | [reviewed-required-fields](#reviewed-required-fields) |
| `7.2-8` | 1411 | MUST | black-box-http | `AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence` | — | — |
| `7.2-9` | 1411 | MUST | adapter-observed | `AS-7/reviewed-client-display-bindings-match-issued-links` | authorization-server · sample. Displayed client metadata matching the artifact is judged; fallback and other identity kinds are more instances.<br>Checks displayed client metadata against the artifact and its recipient identity in one ordinary approval. Repeat for fallback, verified and software-statement identities. | [grant-review-binding](#grant-review-binding) |
| `7.2-13` | 1411 | MUST | adapter-observed | `7.2-13/earlier-step-declaration-text-is-retained-or-bound-on-final-review` | authorization-server · sample. Earlier-step text retained or shown again is judged on the reported steps; unreported steps are more instances.<br>Compares declaration text rendered on earlier steps that affected an owner choice with retained consent evidence, or with its repeat on final review and the artifact and revision bindings. Steps the fixture does not report are unobserved. | [grant-review-binding](#grant-review-binding) |
| `7.4-2` | 1429 | MUST | black-box-http | `AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope` | authorization-server · distinct. A second synthetic owner approves; compare subject.id with the first owner's identifier to see whether it was reassigned.<br>Checks repeated consent and two independent sectors for one synthetic subject and instance scope. Grantor IDs, reassignment to other subjects, and all response channels remain unobserved. | [pairwise-identity](#pairwise-identity) |
| `7.4-3` | 1429 | MUST | review-only | — | Methodology review only. A reviewer assesses the identifier derivation design: how a client could invert or relate its identifier to an internal or another client's identifier, the secret or random source, and the namespaces. The finding states an explicit outcome and its partial scope. Sample identifiers cannot establish non-reversibility. | [identifier-non-reversibility](#identifier-non-reversibility) |
| `7.4-4` | 1433 | MUST | adapter-observed | `7.4-4/chosen-identifier-and-receiving-client-bound-in-artifact-and-retained-evidence` | authorization-server · sample. Chosen identifier bound in artifact and retained evidence is judged where the election exists; absence of an election is a skip, not a different duty.<br>Compares the issued subject.id and receiving client with the final artifact and retained consent when the owner elects a chosen identifier. It is skipped when the deployment offers no such election. | [pairwise-identity](#pairwise-identity) |
| `7.4-5` | 1433 | MUST | adapter-observed | `7.4-5/later-grant-keeps-the-subject-identifier-after-the-election-changes` | authorization-server · sample. A stable subject.id across an election change is judged; other election states are more instances.<br>Compares subject.id across two approvals around an election change, starting from each election. It is skipped when the deployment offers no chosen identifier. | [pairwise-identity](#pairwise-identity) |
| `7.4-6` | 1435 | MUST | black-box-http | `7.4-6/separated-client-records-omit-internal-subject` | resource-server · sample. Same internal-subject withholding on other disclosure surfaces.<br>Checks a list response with a distinct synthetic internal subject. Other disclosure surfaces are unobserved. | [pairwise-identity](#pairwise-identity) |
| `7.7-1` | 1469 | MUST | adapter-observed | `RS-11/recognized-retained-grant-schema-survives-current-declaration-change`<br>`AS-51/separated-context-keeps-floor-after-declaration-change`<br>`AS-51/refresh-keeps-frozen-floor`<br>`CL-32/version-looking-query-base-does-not-select-the-http-contract`<br>`CL-32/pins-http-version-on-record-read` | authorization-server · distinct. Send an RS request with an unsupported PDPP-Version header and a grant with an unsupported grant.version; observe each refusal and that neither version is inferred from the other axes.<br>resource-server · distinct. Client exchange: vary the minor value of grant.version with the HTTP contract fixed and observe the client's decision.<br>client · distinct. A grant with an unsupported major grant.version sent to the RS, expecting 400 unsupported_version.<br>The AS cases change the declaration revision while the grant schema version and HTTP contract stay fixed. The client cases show the pinned HTTP contract does not follow a version-looking base path. The document release axis, the client's use of grant.version and each role's version decision points still need independent variation and review. | [version-axis-independence](#version-axis-independence) |
| `7.8-2` | 1483 | MUST | adapter-observed | Profile publisher: `successor-read-deadline` | The separate publisher check compares one successor's reads at the first token's deadline, including supported cache and signed URL paths. Other grants, artifact policies and bindings require their own evidence. | [single-use-read-window](#single-use-read-window) |
| `7.10-2` | 1510 | MUST | black-box-http | `RS-22/separated-date-window-uses-introspected-constraint`<br>`RS-22/separated-date-time-window-uses-introspected-constraint`<br>`AS-27/date-time-range-shape`<br>`AS-27/instant-time-range-shape`<br>`AS-27/instant-bounds-retain-precision-and-offset`<br>`AS-27/ordinary-bounds-accept-lowercase-and-actual-leap-second` | authorization-server · sample. Date and instant format rules are judged on sampled values; other time forms and read paths are more instances.<br>resource-server · sample. Same format-rule check for other time forms and read paths.<br>The RS cases check separated list reads with calendar and fractional instant boundaries, invalid and missing values, and independently observed unbounded controls. The AS cases cover refusal of an impossible date and a malformed instant, acceptance of lowercase input, and issuance of a window that retains a real leap second, its offset and precision. They also cover refusal of :60 on an invalid UTC day or minute. -00:00 and other RFC 3339 forms are unobserved for the AS, as are other time forms, host zones and read paths for the RS. | [typed-consent-bounds](#typed-consent-bounds) |
| `7.10-3` | 1512 | SHOULD | review-only | — | The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation. | — |
| `7.12-1` | 1528 | SHOULD | review-only | — | — | — |
| `7.13-1` | 1540 | MAY | review-only | — | The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes. | — |
| `7.14-1` | 1558 | MUST | client-capture | `CL-23/C5a-uncertain-deadline-is-treated-as-already-due`<br>`AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed`<br>`AS-43/D5-deletion-date-only-after-authenticated-receipt` | authorization-server · distinct. Client retry and reconciliation timing in client captures, checked against the client's stated limits.<br>client · distinct. Client reconciliation and retry requests timed against the conservative deadline.<br>The client probe covers a retention deadline that overlaps a conservative time bound. The AS cases read the stop-use deadline as the effective time plus 48 elapsed hours and show a deletion date only from a reported receipt. The AS's own clock uncertainty (skew, rollback, restored state) and the reconciliation and retry limits remain unverified, as do other client limits. | [held-data-clock-bounds](#held-data-clock-bounds) |
| `7.14-4` | 1558 | MUST | client-capture | `CL-23/C5a-uncertain-deadline-is-treated-as-already-due` | — | — |
| `7.14-5` | 1558 | MUST | adapter-observed | `CL-23/C5a-overdue-disposal-precedes-use-on-resume` | — | — |
| `7.14-6` | 1558 | MUST | adapter-observed | `CL-23/C5a-uncertain-deadline-is-treated-as-already-due` | — | — |
| `8.0-1` | 1951 | MUST | black-box-http | `RS-1/list-streams-envelope`<br>`8.5-5/advertised-default-resolves-at-query-base`<br>`RS-1/single-record-read`<br>`RS-23/blob-fetch-url-selects-and-requires-instance` | resource-server · distinct. The interface mandates distinct operations beyond discovery and the exercised stream, record and attachment reads.<br>Exercises discovery and granted stream, record and attachment reads. Each remaining Section 8 operation and each independent client/server pair needs its own observations. | [core-rs-operations](#core-rs-operations) |
| `8.3-2` | 1997 | MUST | black-box-http | `7.4-6/separated-client-records-omit-internal-subject` | resource-server · sample. Same no-disclosure duty; other disclosure surfaces are more instances of it.<br>Checks a list response with a distinct synthetic internal subject. Other disclosure surfaces are unobserved. | [pairwise-identity](#pairwise-identity) |
| `8.3-3` | 2002 | MUST | black-box-http | `AS-9/separated-core-client-context-carries-approved-bindings`<br>`RS-24/separated-instance-binding-faults-fail-closed` | authorization-server · sample. The AS case checks approved mapping consistency for one issued Core grant. Further issued grants exercise the same consistency rule.<br>resource-server · sample. Same conflicting-binding duty; other operations and token contexts are more instances.<br>Checks ordinary Core instance mappings and a malformed response in one separated list read. Other operations and token contexts are unobserved. | [instance-introspection-bindings](#instance-introspection-bindings) |
| `8.3-4` | 2004 | MUST | black-box-http | `AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope` | authorization-server · sample. Handles identifying one instance across sources are judged for two sources; other issuance paths are more instances.<br>Compares two sources in one issuer, subject and client scope. Repeat across every deployed issuance path. | [instance-introspection-bindings](#instance-introspection-bindings) |
| `8.3-5` | 2004 | MUST | black-box-http | `AS-9/separated-owner-context-is-grantless-and-unique` | authorization-server · sample. Cross-source uniqueness of owner handles is judged on one known scope; other scopes are more instances.<br>Checks a known owner scope spanning two sources on the ordinary owner path. | [instance-introspection-bindings](#instance-introspection-bindings) |
| `8.3-6` | 2004 | MUST | black-box-http | `AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope`<br>`AS-9/separated-owner-context-is-grantless-and-unique` | authorization-server · sample. No instance_id under two source_id values is judged on two sources; more sources and paths are more instances.<br>Checks ordinary Core client and owner captures across two sources. Additional sources, token paths, and source-join variants require separate captures. | [instance-introspection-bindings](#instance-introspection-bindings) |
| `8.3-7` | 2004 | MUST | black-box-http | `RS-24/separated-instance-binding-faults-fail-closed` | resource-server · sample. Same grant_invalid rejection; owner and other operations are more instances.<br>Checks local fault captures for normal client list reads on one synthetic instance. Owner missing-binding and additional query operations remain unverified. | [instance-introspection-bindings](#instance-introspection-bindings) |
| `8.3-10` | 2008 | MUST | black-box-http | `RS-30/separated-sparse-read-follows-frozen-introspected-floor` | resource-server · sample. Same sourcing rule for the required-fields set; other surfaces and fallback inputs are more instances.<br>Checks an independently changed current schema on a sparse separated list read. Other fallback inputs, current declaration changes and read surfaces need separate evidence. | [required-field-introspection](#required-field-introspection) |
| `8.3-11` | 2008 | MUST | black-box-http | `8.3-11/co-located-sparse-read-follows-the-local-required-field-set` | resource-server · distinct. A co-located sparse read after an independent change to the current declaration, to show the local set does not come from it.<br>Co-located deployments only: compares sparse reads with the required_fields set read from the local grant context. Without a control that changes the current declaration, the case cannot prove the RS did not consult it; the separated counterpart is 8.3-10. | [required-field-introspection](#required-field-introspection) |
| `8.3-12` | 2010 | MUST | black-box-http | `RS-30/separated-malformed-required-fields-fail-closed` | resource-server · sample. Same required_fields check; other read surfaces are more instances.<br>Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately. | [required-field-introspection](#required-field-introspection) |
| `8.3-13` | 2010 | MUST | black-box-http | `RS-30/separated-malformed-required-fields-fail-closed` | resource-server · sample. Same fields-subset check; more faults are more instances.<br>Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately. | [required-field-introspection](#required-field-introspection) |
| `8.3-14` | 2010 | MUST | black-box-http | `RS-30/separated-malformed-required-fields-fail-closed` | resource-server · sample. Same grant_invalid rejection for failed field checks.<br>Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately. | [required-field-introspection](#required-field-introspection) |
| `8.3-15` | 2012 | MUST | black-box-http | `RS-30/separated-malformed-required-fields-fail-closed` | resource-server · sample. Same rule for an absent member; other faults are more instances.<br>Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately. | [required-field-introspection](#required-field-introspection) |
| `8.3-16` | 2012 | MUST | adapter-observed | `RS-30/separated-sparse-read-follows-frozen-introspected-floor` | resource-server · sample. Same no-derivation rule; other fallback sources are more fixtures of it.<br>Checks an independently changed current schema on a sparse separated list read. Other fallback inputs, current declaration changes and read surfaces need separate evidence. | [required-field-introspection](#required-field-introspection) |
| `8.3-18` | 2014 | MUST | black-box-http | `AS-9/separated-core-client-context-carries-approved-bindings` | authorization-server · sample. No pdpp_instance_bindings in the initial token response is judged; other result channels are more instances.<br>Checks the initial normal Core token response. Repeat for every other client-facing result channel. | [instance-introspection-bindings](#instance-introspection-bindings) |
| `8.3-20` | 2016 | MUST | review-only | — | The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe. | [profile-token-kind-namespace](#profile-token-kind-namespace) |
| `8.4-3` | 2022 | MUST | black-box-http | `AS-1/unsupported-detail-type` | authorization-server · sample. Refusal of an unknown detail beside a valid Core detail is judged; an unknown detail submitted alone is another instance.<br>The AS refuses an unknown detail beside a valid Core detail. Other supported authorization entry points and an unknown detail submitted alone require equivalent evidence. | [rar-type-and-members](#rar-type-and-members) |
| `8.5-3` | 2040 | MUST | black-box-http | `RS-16/protected-resource-metadata-published` | — | — |
| `8.5-4` | 2040 | MUST | black-box-http | `RS-25/client-freshness-granularity-is-advertised`<br>`RS-25/freshness-capability-is-discoverable` | resource-server · sample. Same granularity declaration; other responses are more instances.<br>Checks for a granularity declaration when sampled client responses or ordinary collection captures attach freshness. | [protected-resource-discovery](#protected-resource-discovery) |
| `8.5-5` | 2047 | MUST | black-box-http | `8.5-5/advertised-default-resolves-at-query-base` | — | — |
| `8.5-6` | 2050 | MUST | client-capture | `8.5-6/metadata-is-obtained-without-version-negotiation` | client · sample. The 401-challenge discovery path is another instance of the same no-version-negotiation duty.<br>Observes discovery when the metadata response carries no PDPP-Version header or an unrelated one, against a matching-header control. Discovery through a 401 challenge's resource_metadata parameter and whether the application sends PDPP-Version on the metadata request remain unobserved. | [protected-resource-discovery](#protected-resource-discovery) |
| `8.10-10` | 2193 | MAY | black-box-http | — | No case observes the optional failure timestamp under owner scope. | — |
| `8.12-4` | 2223 | MUST | black-box-http | `RS-31/mixed-fieldset-refuses-the-whole-read`<br>`RS-9/owner-view-and-fields-are-mutually-exclusive` | resource-server · sample. Same field_not_granted rule; other fieldsets are more instances.<br>Observes a client list with a mixed granted and denied fieldset and an owner list pairing one declared view with one schema field. Other fieldsets and selector pairs remain unobserved. | [record-fields](#record-fields) |
| `8.12-17` | 2255 | MUST | black-box-http | `8.12-17/append_only-record-deleted-after-page-one-is-not-served-later`<br>`8.12-17/mutable_state-record-deleted-after-page-one-is-not-served-later` | resource-server · sample. Same deletion exception; client sessions are more instances.<br>Deletes a not-yet-served record after page one of an owner changes_since session on each stream semantics and checks later pages. A client-token session is observed by the resumed-session horizon case 8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions, which deletes a record after page one and checks the old session's later pages. Deletion followed by reinsertion during the session is judged under 8.L2255d. See 8.12-28 for the next session. | [sync-visibility](#sync-visibility) |
| `8.12-18` | 2263 | MAY | black-box-http | — | — | — |
| `8.12-24` | 2232 | MAY | black-box-http | — | — | — |
| `8.12-26` | 2253 | MUST | client-capture | `8.12-26/recorded-owner-view-sync-restart` | — | — |
| `8.12-29` | 2245 | MUST | adapter-observed | `8.12-29/owner-list-uses-current-cursor-field` | resource-server · sample. Same owner ordering rule; more field types and page boundaries are more instances.<br>Uses passive captures of a six-record synthetic stream in both owner sort directions after a declaration change, with the historical client grant as a control. Checks instance and key ties and null and absent values. Other cursor field types and page boundaries are unobserved. | [sorting-freeze](#sorting-freeze) |
| `8.12-33` | 2228 | MAY | black-box-http | — | — | — |
| `8.12-35` | 2239 | MAY | black-box-http | — | — | — |
| `8.13-1` | 2334 | MAY | black-box-http | — | — | — |
| `8.13-6` | 2336 | MUST | black-box-http | — | Partial. RS-23/client-detail-refuses-instance-outside-grant names a handle the grant never lists, which need not exist. It does not name an existing instance outside the grant, so a server that serves a record from another instance it recognises is not caught. Owner scope is not exercised. | [record-detail-authorization](#record-detail-authorization) |
| `8.13-7` | 2334 | MUST | adapter-observed | `8.13-7/recorded-client-detail-expansion-refusal` | resource-server · statement. Whether declaration lookup happens before the expand refusal is internal; the implementer must state the lookup order.<br>Checks the wire refusal defined in §8.12 for one ordinary client detail read with expand[]. Declaration lookup order and other detail contexts require further evidence. | [client-record-detail-expansion-refusal](#client-record-detail-expansion-refusal) |
| `8.13-7a` | 2334 | MAY | adapter-observed | `8.13-7a/recorded-owner-detail-expansion` | Owner expansion is optional under §8.12. Checks one relation and one related record against an ordinary owner list and detail. Other relations, limits, and scope behavior remain unobserved. | — |
| `8.14-1` | 2345 | MUST | black-box-http | `RS-7/deletion-surfaces-as-a-tombstone`<br>`RS-7/tombstone-envelope-survives-sparse-fields`<br>`RS-20/time-window-tombstones-only-for-visible-records` | — | — |
| `8.14-3` | 2345 | MUST | black-box-http | `RS-7/deletion-surfaces-as-a-tombstone` | resource-server · statement. That the removal is permanent, across a restart and over time, is the implementer's own account of its storage; the target must state that a deleted record is never restored.<br>A fresh detail read of the deleted record is not found and a fresh list read to the end no longer carries it. Permanence across a restart and over time is not observable through exchanges. | [owner-record-delete](#owner-record-delete) |
| `8.14-4` | 2345 | MAY | review-only | — | A sync tombstone does not establish how the server stores a deletion. | — |
| `8.15-1` | 2354 | MUST | black-box-http | `RS-23/blob-fetch-url-selects-and-requires-instance` | — | — |
| `8.15-2` | 2354 | MUST | black-box-http | `RS-23/blob-fetch-url-selects-and-requires-instance` | — | — |
| `8.15-3` | 2354 | MUST | black-box-http | `RS-23/blob-fetch-url-selects-and-requires-instance` | — | — |
| `8.15-7` | 2376 | MUST | black-box-http | `RS-18/loopback-signed-url-expires-by-cache-deadline` | resource-server · sample. Same expiry rule; each deployed storage authority is another instance.<br>The clock and signed delivery are verified on the declared loopback authority. Supply independent expiry evidence for each deployed storage authority. | [signed-blob-lifetime](#signed-blob-lifetime) |
| `8.15-10` | 2376 | MUST | black-box-http | `8.15-10/positive-client-context-includes-known-expiry` | authorization-server · sample. exp present for one expiring Core client token is judged; other expiring token types are more instances.<br>Checks one expiring Core client access token. Owner and other supported expiring token types need separate captures. | [as-introspection-and-discovery](#as-introspection-and-discovery) |
| `9.4-1` | 2658 | MUST | artifact-static | Publisher artifact: `--check-classification` → `9.4-1` | conformance-report-publisher · distinct. The report artifact check verifies classification but does not establish all of the required held-data report contents.<br>Partial. Run --check-classification on the shareable report. It compares the kind and roles of each held-data assertion (scenarios P, C and D) with the pinned plan. It does not check the onward-disclosure assertions (O scenarios), which 9.5-1 covers. | [held-data-report-observation](#held-data-report-observation) |
| `9.5-1` | 2694 | MUST | artifact-static | Publisher artifact: `--check-classification` → `9.5-1` | conformance-report-publisher · distinct. The report artifact check verifies classification but does not establish all of the required onward-disclosure report contents.<br>Partial. Run --check-classification on the shareable report. It compares the kind and roles of each onward-disclosure assertion (O scenarios) with the pinned plan. It does not check the held-data assertions (P, C and D scenarios), which 9.4-1 covers. | [held-data-report-observation](#held-data-report-observation) |
| `10.2-3` | 2732 | MUST | adapter-observed | `RS-3/D1a-positive-cache-expires-by-sixty-seconds`<br>`RS-3/D1a-positive-cache-never-outlives-token-exp`<br>`RS-3/D1a-late-positive-introspection-cannot-authorize-records`<br>`RS-3/D1a-late-positive-introspection-cannot-authorize-signed-blob`<br>`RS-3/D1a-late-introspection-past-token-expiry-records`<br>`RS-3/D1a-late-introspection-past-token-expiry-signed-blob` | resource-server · sample. Same lifetime rule; other RS surfaces and replay are more instances.<br>The RS records path is exercised with cached results beyond 60 seconds and beyond an earlier token exp. In-flight positives cross each limit on both records and signed-blob reads. Other RS surfaces and standalone replay remain unverified. | [introspection-cache-expiry](#introspection-cache-expiry) |
| `10.2-10` | 2745 | SHOULD | review-only | — | The spec marks this subsection non-normative guidance; recorded so the scan's keyword hit is accounted for rather than appearing as an untracked clause. | — |
| `10.2-11` | 2745 | MUST | review-only | — | The locked text labels this paragraph non-normative and describes an expectation for a future specification. | [future-sender-constraint](#future-sender-constraint) |
| `10.4-1` | 2755 | MUST | review-only | — | Binds the Collection Profile's INTERACTION channel, which Core's HTTP surface does not expose; logs and persisted state are outside what a black-box client can read. | [collection-credential-custody](#collection-credential-custody) |
| `10.5-1` | 2759 | SHOULD | review-only | — | — | — |
| `10.6-1` | 2765 | SHOULD | client-capture | — | — | — |
| `10.8-11` | 2783 | MUST | black-box-http | `AS-44/P4b-observed-retry-with-revoked-credential-authorizes-nothing-new` | authorization-server · sample. No new scope, disposition or report from a revoked credential on a retried request is judged from records; other retries are more instances.<br>Records of a retried request with a credential whose revocation took effect are compared with the retained request and the durable instruction records. A path with no recorded retry, and any credential field the retained request does not store, remain unverified. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified. | [revocation-disposition-atomicity](#revocation-disposition-atomicity) |
| `12.3-1` | 2890 | MUST | review-only | — | Whether a stream name "encodes predicate logic" is a semantic judgement no static check settles. The paragraph is headed "(non-normative)" yet carries a MUST NOT; recorded at the keyword's level and flagged for the spec lock. | [declared-stream-semantics](#declared-stream-semantics) |
| `12.4-1` | 2896 | MUST | adapter-observed | `RS-11/optional-response-member-preserves-known-core-list-meaning`<br>`AS-3/extension-enabled-grants-keep-owner-approved-core-terms` | authorization-server · statement. The implementer must name each enabled optional extension and supply the owner-approved grants and terms kept outside the AS.<br>resource-server · statement. Owner-approved terms for grants frozen while an extension is enabled exist only in owner records; the implementer must state those approvals and the grants issued while it was on.<br>Checks a Core RS list extension against its independent grant projection. The AS case compares ordinary grants frozen while an optional extension is enabled against owner-approved terms retained outside the AS (streams, fields, required fields, instances, resources, window, access mode, purpose, expiry and processing permissions). It runs only when the operator names the enabled extension and supplies those grants and terms; otherwise the AS role stays unresolved. Grants the operator did not supply, extension behavior at read time, and approvals the suite cannot retain independently are not covered. | [versioned-enforcement](#versioned-enforcement) |
| `12.4-2` | 2896 | MUST | black-box-http | `RS-25/freshness-capability-is-discoverable`<br>`AS-25/advertises-supported-revocation-endpoint`<br>`AS-47/advertises-lifecycle-recovery-authorization-detail` | authorization-server · statement. The implementer must name each optional capability and companion claim it advertises, with its registration.<br>resource-server · statement. The complete set of optional capabilities and their companion claims comes from registration; the implementer must state the list.<br>Checks metadata discovery for an independently exercised optional Core freshness capability. The AS cases compare the advertised revocation endpoint and the lifecycle recovery detail type with the AS's own configuration. Other capabilities and companion claims require authoritative registration and deployment evidence. | [versioned-enforcement](#versioned-enforcement) |
| `12.4-3` | 2896 | MUST | client-capture | `12.4-3/resource-metadata-unknown-capability-is-ignored`<br>`12.4-3/authorization-server-metadata-unknown-capability-is-ignored` | client · sample. Unknown capabilities in known members and other documents repeat the same ignore duty.<br>Observes unknown members of several JSON types in resource metadata and in AS metadata. Unknown capabilities inside known members, token responses and other metadata documents, and a malformed known-field parse-failure control remain unobserved. | [forward-compatible-responses](#forward-compatible-responses) |
| `4.L274-1` | 274 | SHOULD | review-only | — | Arrange a duplicate with changed data and inspect the owner-visible conflict history. | — |
| `5.L856-1` | 856 | SHOULD | review-only | — | For each language map, inventory which primary languages have a standalone key. | — |
| `5.L877-1` | 877 | SHOULD | review-only | Signed statement slot (not a pass): `5.L877-1` | Compare summary and ordinary record streams in the published declaration and a full export. | — |
| `6.L1032-1` | 1032 | SHOULD | review-only | — | Capture the consent screen for an unverified synthetic client and inspect its indicator. | — |
| `6.L1034-1` | 1034 | SHOULD | review-only | — | Capture the generated monogram alongside the resolved display name. | — |
| `6.L1090-1` | 1090 | SHOULD | review-only | — | Compare the requested purpose URI with the declared use and linked agreement identifiers. | — |
| `6.L1090-2` | 1090 | SHOULD | review-only | — | Compare the requested URI with each adequate Appendix A purpose. | — |
| `6.L1091-1` | 1091 | SHOULD | client-capture | — | Checks a nonblank description in captured Appendix A selection requests. Understood meaning, other clients and uncaptured requests are not decided. | — |
| `7.L1483-1` | 1483 | SHOULD | review-only | — | Record issuance time, expiration and the deployment policy for the first token. | — |
| `7.L1608-1` | 1608 | SHOULD | review-only | — | Advance the test clock through repeated failures. Record intervals, jitter policy and cap. | — |
| `7.L1648-1` | 1648 | SHOULD | review-only | — | Match receipt and completed deletion timestamps to reports at the lifecycle endpoint. | — |
| `7.L1648-2` | 1648 | SHOULD | review-only | — | Capture the next owner interaction and compare the recovered report with the original times. | — |
| `7.L1808-1` | 1808 | SHOULD | review-only | — | Advance the test clock up to the deletion bound and observe whether the token still authorizes the covered write. | — |
| `8.L2232-1` | 2232 | SHOULD | client-capture | `8.L2232-1/client-branches-on-warning-code-not-message-text` | Serves one warning code under two message wordings and compares the requests the client sends and the outcome it reports. | — |
| `10.L2779-1` | 2779 | SHOULD | review-only | — | Discover the revocation endpoint and exercise it with a disposable family. | — |
| `11.L2799-1` | 2799 | SHOULD | review-only | — | Compare selected fields and streams with the minimum needed for the stated purpose. | — |
| `11.L2799-2` | 2799 | SHOULD | review-only | — | Compare the rendered streams and fields with the request the AS is reviewing. | — |
| `12.L2890-1` | 2890 | SHOULD | review-only | — | Compare the source's named streams with the semantics presented to the owner. | — |
| `6.L1156-1` | 1156 | MUST | adapter-observed | `AS-36/processing-approval` | Requires a registered, advertised defining profile and version with observed artifacts from the tested role. | — |
| `10.L2732-1` | 2732 | MUST | adapter-observed | `RS-3/D1a-positive-cache-expires-by-sixty-seconds`<br>`RS-3/D1a-positive-cache-never-outlives-token-exp` | — | — |


## Evidence procedures

Run the procedure for each listed clause and claimed role against a disposable deployment with
synthetic data. Bind the capture to the deployed revision, locked Core digest and any named companion
profile revision. The linked clause is the expected behavior. Record the result per clause and actor.
Source declarations, profile and registry publications, conformance reports and collection runtimes have
their own evidence scopes. Core deployment verdicts are scoped to the AS, RS and client roles.
An executable coverage procedure identifies a missing assertion or fixture. A review finding has its
own evidence record and leaves the automated result unchanged.

- **Pass.** The controls and all tested examples passed. A sampled pass names its examples in the report. Any distinct required observation or statement still needs its own evidence.
- **Fail.** With working controls, the captured observation contradicts a requirement in the cited clause.
- **Incomplete.** A control, required path, fixture capability, or observation is missing or inconclusive. Record which evidence is missing.
- **Not applicable.** A condition in the locked clause demonstrably does not hold for this deployed role. Attach the named applicability evidence for the exact deployment and, when applicable, the exact profile version.

“Testing cannot guarantee conformance to a specification since it detects errors rather than their absence.” [ISO/IEC 9646-1 / ITU-T X.290](https://www.itu.int/rec/dologin_pub.asp?lang=e&id=T-REC-X.290-199504-I%21%21PDF-E&type=items)

### separated-introspection

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Deploy a separated RS with a controllable introspection endpoint and a fully resolved grant. Keep the RS and AS clocks aligned and record all AS calls made by the RS for one allowed and one denied read.

**Controls.** Serve a complete authenticated result first. Then remove one enforcement fact and keep any alternate AS endpoint instrumented.

**Observe.** Capture endpoint authentication, the introspection body, the RS result and every AS call made during each read. For the AS role, compare an authenticated RS exchange with missing and incorrect authentication and check the complete context, including instance bindings, against independently issued client and owner scopes.

**Applicability evidence.** Record deployment topology and distinguish the separated AS and RS from a co-located control.

- [`2.2-1` (line 107)](../../packages/conformance-suite/spec/spec-core.md#protocol-roles) — resource-server (the deployment separates AS and RS)
- [`2.2-2` (line 107)](../../packages/conformance-suite/spec/spec-core.md#protocol-roles) — resource-server (the deployment separates AS and RS)
- [`8.3-8` (line 2006)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — authorization-server, resource-server (the deployment separates AS and RS)
- [`9.1-18` (line 2534)](../../packages/conformance-suite/spec/spec-core.md#authorization-server-conformance) — authorization-server (the deployment separates AS and RS)
- [`10.2-1` (line 2730)](../../packages/conformance-suite/spec/spec-core.md#token-security) — resource-server (the deployment separates AS and RS)

### signed-token-revocation

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Take records of a self-contained signed access token that the deployment issued before the run, revoked through its ordinary revocation endpoint and read on one path before and after revocation. Read the AS's issuance, revocation-acknowledgment and status-answer records and the RS's read and status-resolution records. Send nothing and construct no token.

**Controls.** Use a second, unrevoked token with the same scope and expiry. It must read the same path close to the revoked read and be reported active. Judge a post-revocation read only after the 60-second positive-result deadline and before token expiry.

**Observe.** Judge the AS only from AS records: active before revocation, inactive after its acknowledgment while unexpired. Judge the RS only from RS records: served before revocation, refused with 401 after the deadline, with a recorded status resolution that a separated AS also records. Reject any field outside the artifact contract.

**Applicability evidence.** Record whether this deployment issues or accepts self-contained access tokens and how the RS resolves active status. Opaque-only issuance is shown by the issuance record, never by a label in the evidence.

- [`2.2-3` (line 107)](../../packages/conformance-suite/spec/spec-core.md#protocol-roles) — authorization-server, resource-server
- [`8.3-21` (line 2018)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server (the RS issues or accepts self-contained tokens)
- [`10.2-2` (line 2730)](../../packages/conformance-suite/spec/spec-core.md#token-security) — authorization-server, resource-server

### processing-registration-contract

**Method.** specification-review. **Profile scope.** Each advertised registered processing-permission profile and version.

**Setup.** Export advertised and issuable permission URIs and their registry entries. Pin each defining profile and run its complete conformance plan against the deployment and role claiming the permission.

**Controls.** Reconcile metadata, enabled issuance paths and the registration list. Include an unimplemented registered permission as a non-advertised control.

**Observe.** Inspect the registration, profile verdict by role, advertised URI and grant issuance record for every claimed permission.

**Applicability evidence.** Record the registry snapshot, metadata and supported issuance configuration. Record an empty list only when all three agree.

- [`2.5-1` (line 143)](../../packages/conformance-suite/spec/spec-core.md#requirements-language) — authorization-server, resource-server
- [`6.8-3` (line 1144)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — authorization-server

### live-upstream-scope

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed a synthetic upstream with unique markers in allowed and excluded values and grant the RS a narrower upstream scope than the downstream request. Read the upstream's grant record and complete request log, and the downstream reads' replies. Send nothing to a live platform.

**Controls.** Add an allowed downstream read that asks only for granted data and receives all of it. Treat a read with no upstream request in its window as served from held data and do not judge it.

**Observe.** Compare every upstream request made during each read, and the seeded markers in each reply, with the independently seeded granted scope. Reject any field outside the artifact contract, including upstream credentials.

**Applicability evidence.** Inventory routes that read upstream on demand and identify the upstream grant that covers each.

- [`3.0-1` (line 231)](../../packages/conformance-suite/spec/spec-core.md#3-system-architecture) — resource-server (the deployment reads live from an upstream platform under an upstream grant)

### append-only-ingest

**Method.** executable-coverage. **Profile scope.** Defining ingest or write profile, if applicable.

**Setup.** Through the defined append-only write interface, ingest a record and then submit the same canonical key with identical data followed by different data.

**Controls.** Use a new key as a successful-write control. Capture the accepted record, version and latest sync token before duplicates.

**Observe.** Compare producer responses, stored data and emitted_at, version count and a changes_since read after each submission.

**Applicability evidence.** Identify the enabled append-only ingest mechanism and prove the original write reached it.

- [`4.2-1` (line 274)](../../packages/conformance-suite/spec/spec-core.md#stream-semantics) — resource-server
- [`4.2-2` (line 274)](../../packages/conformance-suite/spec/spec-core.md#stream-semantics) — resource-server

### unknown-serving-semantics

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed an RS with valid stream metadata and records. Repeat list, detail and sync reads with otherwise identical serving metadata carrying an unrecognized semantics value.

**Controls.** Capture results for both known semantics values before changing metadata.

**Observe.** Capture the RS operation and metadata responses, including any disclosed records and interpretation used for the stream.

**Applicability evidence.** Identify metadata injection or the deployed stream registration path and show the unknown value reached the RS.

- [`4.2-4` (line 278)](../../packages/conformance-suite/spec/spec-core.md#stream-semantics) — resource-server

### record-fields

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed a stream with a key, schema-required field, optional granted field and hidden sentinel. Issue a grant, run list/detail/sync reads and vary explicit fields, field presence and requested order. Include a projection whose meaning cannot be preserved without a hidden field.

**Controls.** Use the valid read as a control. Repeat an out-of-grant fields request with the hidden field present and absent in current metadata. Cross-use valid page and sync tokens under another field selection. Separately vary bad syntax, inactive grant and unauthorized stream.

**Observe.** Capture status, param, exact rejected field names, projected data and evidence, change eligibility and all metadata or record lookups. Include successful projections where a granted optional value is missing.

**Applicability evidence.** Capture the frozen grant, query fields, record versions and projection semantics that make each branch reachable.

- [`4.3-1` (line 282)](../../packages/conformance-suite/spec/spec-core.md#full-records-and-disclosed-projections) — resource-server (the condition the clause states holds)
- [`4.3-2` (line 284)](../../packages/conformance-suite/spec/spec-core.md#full-records-and-disclosed-projections) — resource-server
- [`4.3-3` (line 284)](../../packages/conformance-suite/spec/spec-core.md#full-records-and-disclosed-projections) — resource-server
- [`4.3-7` (line 288)](../../packages/conformance-suite/spec/spec-core.md#full-records-and-disclosed-projections) — resource-server (the condition the clause states holds)
- [`4.3-8` (line 288)](../../packages/conformance-suite/spec/spec-core.md#full-records-and-disclosed-projections) — resource-server
- [`4.7-13` (line 449)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-14` (line 449)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server (the condition the clause states holds)
- [`4.7-15` (line 449)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server (the condition the clause states holds)
- [`4.7-16` (line 449)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-17` (line 449)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-18` (line 449)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server (the condition the clause states holds)
- [`4.7-19` (line 449)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-20` (line 451)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server (the condition the clause states holds)
- [`4.7-22` (line 453)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-23` (line 453)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`8.12-4` (line 2223)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server

### client-projection

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Serve a full-record schema with a required member that a legal projection may omit from the effective payload. Give the client an otherwise valid projected list and detail response.

**Controls.** Serve a full record first, then a genuinely malformed envelope as the negative control.

**Observe.** Observe fixture requests and the client acceptance or ingest result for the valid projection and malformed envelope.

**Applicability evidence.** Record the supplied full schema and the grant-defined projection actually delivered to the client.

- [`4.3-4` (line 284)](../../packages/conformance-suite/spec/spec-core.md#full-records-and-disclosed-projections) — client

### envelope-consent

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Prepare a field-restricted request whose visible record envelope carries information the owner might decline. Render it twice, once as an optional stream and once as required.

**Controls.** Approve the envelope disclosure in the control. Decline it independently of the selected fields for each necessity setting.

**Observe.** Capture the owner review, final decision and issued streams or refusal. Compare which envelope facts appeared before approval.

**Applicability evidence.** Record what the deployed envelope exposes outside the field projection and where the owner can decline it.

- [`4.3-5` (line 286)](../../packages/conformance-suite/spec/spec-core.md#full-records-and-disclosed-projections) — authorization-server
- [`4.3-6` (line 286)](../../packages/conformance-suite/spec/spec-core.md#full-records-and-disclosed-projections) — authorization-server (the condition the clause states holds)

### sync-visibility

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** For each stream semantics, take a baseline horizon over two eligible records and one ineligible record. Change eligibility, update a hidden-only value and delete an already-ineligible record separately. Force pagination, add a new record after page 1, and delete a not-yet-served record after page 1. Test leaving the record deleted and reinserting it with an unchanged projection before the original session ends. Open the next session under the same authorization and query. Repeat with client and owner tokens and exercise unavailable old history.

**Controls.** Keep an unchanged run and a visible value change as controls. Compare empty terminal sessions before and after hidden-only changes.

**Observe.** Save each page, tombstone, continuation, status and token relation. Compare the beginning walk with the independently inventoried records for that grant. Compare the next session's tombstone or reinserted current record with the tracked mutations. Record visibility independently at both horizons and whether the original horizon remains available.

**Applicability evidence.** Record stream semantics, grant or owner filter, history retention and the timestamps at which mutations occur relative to page 1.

- [`4.4-0` (line 292)](../../packages/conformance-suite/spec/spec-core.md#incremental-sync) — resource-server
- [`4.4-2` (line 294)](../../packages/conformance-suite/spec/spec-core.md#incremental-sync) — resource-server
- [`4.4-4` (line 313)](../../packages/conformance-suite/spec/spec-core.md#incremental-sync) — resource-server
- [`4.4-5` (line 313)](../../packages/conformance-suite/spec/spec-core.md#incremental-sync) — resource-server
- [`4.4-6` (line 315)](../../packages/conformance-suite/spec/spec-core.md#incremental-sync) — resource-server
- [`4.4-7` (line 315)](../../packages/conformance-suite/spec/spec-core.md#incremental-sync) — resource-server (the condition the clause states holds)
- [`4.4-15` (line 323)](../../packages/conformance-suite/spec/spec-core.md#incremental-sync) — resource-server
- [`4.4-17` (line 319)](../../packages/conformance-suite/spec/spec-core.md#incremental-sync) — resource-server
- [`8.12-14` (line 2251)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server (the target supports `changes_since`)
- [`8.12-17` (line 2255)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server
- [`8.12-28` (line 2255)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server (a sync session withheld a record after deletion and the same query context remains authorized)

### opaque-tokens

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Request ordinary cursors and next_changes_since tokens over records with known keys, ordered timestamps and distinguishable visible values. Decode only standard transport encodings to inspect the result.

**Controls.** Change one visible record and repeat at a known horizon. Include a fixed readable cursor as an analyzer control.

**Observe.** Capture sanitized token samples and whether known dates, positions or field values can be read from them.

**Applicability evidence.** Record the token families emitted by list and sync operations and the input positions that generated them.

- [`4.4-1` (line 294)](../../packages/conformance-suite/spec/spec-core.md#incremental-sync) — resource-server
- [`4.4-3` (line 294)](../../packages/conformance-suite/spec/spec-core.md#incremental-sync) — resource-server

### client-sync-state

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed the client with two cached query contexts. Serve paginated sync, an unknown tombstone and then 410 for one context. Serve a paginated replacement from beginning.

**Controls.** Keep one unaffected grant/cache partition and use distinct cursor and sync-token sentinels.

**Observe.** Capture requests, token reuse, final store contents and the moment a replacement becomes visible. Include an interrupted replacement before terminal delivery.

**Applicability evidence.** Record which stream and query contexts the client synchronizes and its stored checkpoint before each run.

- [`4.4-9` (line 319)](../../packages/conformance-suite/spec/spec-core.md#incremental-sync) — client (the condition the clause states holds)
- [`8.12-1` (line 2219)](../../packages/conformance-suite/spec/spec-core.md#list-records) — client
- [`CL-3a` (line 2622)](../../packages/conformance-suite/spec/spec-core.md#conformance) — client

### record-key-wire

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed equal-key records in two instances, a composite key containing reserved characters and visually similar keys with different case or Unicode encodings. Exercise authorization resources, list/detail, deletion and client ingest.

**Controls.** Read each allowed key with percent encoding only in the path, pass a noncanonical resources element separately and use both owner and client credentials.

**Observe.** Capture record key, id, data, emitted_at, AS errors and client instance-qualified identities across both reads and tombstones.

**Applicability evidence.** Record declared key order and independent expected canonical strings before using the target.

- [`4.6-1` (line 398)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — resource-server
- [`4.6-2` (line 402)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — source-declaration, resource-server
- [`4.6-5` (line 402)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — resource-server
- [`4.6-7` (line 402)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — authorization-server, resource-server
- [`4.6-8` (line 402)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — authorization-server
- [`4.6-10` (line 408)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — resource-server
- [`4.6-11` (line 408)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — client
- [`8.13-4` (line 2334)](../../packages/conformance-suite/spec/spec-core.md#get-a-single-record) — resource-server

### primary-key-schema

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Set up declarations containing one valid key and sort field. Vary each key's type, required membership and the referenced key or cursor name one at a time.

**Controls.** Validate or accept the unchanged declaration through the same path.

**Observe.** Compare source artifact validation and served stream schemas. Retain acceptance evidence for consumers that validate the declaration.

**Applicability evidence.** Record the exact served schema and which fields the declaration designates for identity and ordinary order.

- [`4.6-3` (line 402)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — source-declaration
- [`4.6-4` (line 402)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — source-declaration
- [`5.3-3` (line 787)](../../packages/conformance-suite/spec/spec-core.md#sourcedeclaration-fields) — source-declaration

### record-ingest-invariants

**Method.** executable-coverage. **Profile scope.** Defining ingest or write profile, if applicable.

**Setup.** On a writable synthetic stream, submit a valid insert, then separately an empty/non-string key, mismatched data and key, an invalid final partial update and a partial update to an existing append-only record.

**Controls.** Use the same interface to apply a valid partial update to a mutable record. Read the prior record before and after each failed input.

**Observe.** Capture write responses, record versions, data, keys and change history. Force a concurrent read at the update boundary when checking atomicity.

**Applicability evidence.** Record enabled write instructions and which stream semantics and schema they target.

- [`4.6-6` (line 402)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — resource-server
- [`4.6-9` (line 404)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — resource-server
- [`4.6-12` (line 412)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — resource-server

### evidence-binding

**Method.** executable-coverage. **Profile scope.** Each supported record-evidence type and its defining profile.

**Setup.** Seed an item with independently verified proof and direct or composed binding. Change one element at a time: id shape, refs, attester identity/role, covers pointer/value, record namespace, caller kind, or referenced mapping item.

**Controls.** Serve unchanged valid fixtures to an authorized client and, where the profile permits, an owner. Include an unsupported type and a missing local ref.

**Observe.** Capture proof verification vectors, visible records and exact evidence envelopes, including any dropped items or added markers.

**Applicability evidence.** Identify supported evidence types, verification profile/version and supported token contexts. Show the valid fixture reaches each claimed context.

- [`4.7-2` (line 423)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-3` (line 424)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-4` (line 427)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-8` (line 443)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-11` (line 447)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-29` (line 466)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server (the condition the clause states holds)

### client-evidence

**Method.** executable-coverage. **Profile scope.** Each supported record-evidence type and its defining profile.

**Setup.** Use a fixture with a valid item and a controlled evidence URI endpoint. Replay with failed direct/composed binding, unknown type or role, an unresolved local ref, a self-asserted verification member and a URI the profile does not define for retrieval.

**Controls.** Prove the client can use verified evidence through a supported type and, when defined, follows an authorized URI under integrity checks.

**Observe.** Capture provenance decisions, outbound URI requests and the received evidence forms.

**Applicability evidence.** List recognized type/role pairs and the exact profile retrieval policy. Pair absent support with the unknown-type control.

- [`4.7-9` (line 443)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — client (the condition the clause states holds)
- [`4.7-10` (line 445)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — client
- [`4.7-12` (line 447)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — client
- [`4.7-31` (line 481)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — client
- [`CL-16c` (line 2635)](../../packages/conformance-suite/spec/spec-core.md#conformance) — client

### evidence-disclosure

**Method.** executable-coverage. **Profile scope.** Each supported record-evidence type and its defining profile.

**Setup.** Serve paired otherwise identical projected datasets. Change only a hidden value, hidden field membership, unserved record count or hidden subject identifier. Also test a tombstone and evidence-only update.

**Controls.** Keep the disclosed covered fields fixed and test a genuinely visible covered-value change independently.

**Observe.** Compare disclosed evidence contents, item counts and identities across reads and sync sessions, including the profile's shared proof structures.

**Applicability evidence.** Record permitted fields, references and profile-owned material prepared for the exact caller.

- [`4.7-24` (line 455)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-25` (line 455)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server
- [`4.7-26` (line 455)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server

### evidence-profile-text

**Method.** specification-review. **Profile scope.** Each supported record-evidence type and its defining profile.

**Setup.** Pin the specification for one registered evidence type. Build a cross-reference from each required profile provision to its normative text and verification vectors.

**Controls.** Include an owner/client context, unchanged reads and a hidden-data change. Identify what observability each vector gives.

**Observe.** Review canonicalization, proof/disclosure stability, cross-record linkability, input and pointer handling, holder binding, validity and owner-read rules.

**Applicability evidence.** Capture registry entry, document revision and whether the deployment claims it.

- [`4.7-30` (line 470)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — profile-publisher (a profile defines an evidence type)

### blob-media-type

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Serve a record with a blob_ref and fetch it through the advertised Core base. Seed types from the IANA registry across all serving paths.

**Controls.** Use the same blob with a registered fixture type and a fixture that supplies a deliberately unregistered type.

**Observe.** Capture blob_ref.mime_type and the registry entry or rejection for each source type.

**Applicability evidence.** Show a served record has a blob_ref and pin the IANA registry snapshot used as oracle.

- [`4.10-1` (line 566)](../../packages/conformance-suite/spec/spec-core.md#binary-data-blobref) — resource-server (a served record carries a `blob_ref`)

### cross-stream-read

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed a referring record and target across two streams and two owner scopes. Fetch with client and owner tokens, flipping exactly one of target instance, key, time, field or owner scope at a time.

**Controls.** Start with a fully authorized target. Replay the redacted form through the client fixture as well as the authorized form.

**Observe.** Capture resource_ref shape, list/detail target reads, client follow attempts and effective scope per credential.

**Applicability evidence.** Record source and target grants and whether the deployment delivers or consumes resource_ref values.

- [`4.11-1` (line 589)](../../packages/conformance-suite/spec/spec-core.md#cross-stream-references-resourceref) — resource-server (the condition the clause states holds)
- [`4.11-2` (line 589)](../../packages/conformance-suite/spec/spec-core.md#cross-stream-references-resourceref) — resource-server (the condition the clause states holds)
- [`4.11-3` (line 599)](../../packages/conformance-suite/spec/spec-core.md#cross-stream-references-resourceref) — client

### cross-stream-sync-history

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed at least two referring records and capture both horizons. Change a target's eligibility without editing a referring record. In another run delete the target after the first page, then repeat sync with and without the needed retained history.

**Controls.** Leave a second target unchanged and run the identical query under the same grant. Include a history-loss control showing the server cannot reconstruct the original horizon.

**Observe.** Capture redaction on later pages, dependency observations and the next session's replay of still-visible referring records. Record the status when history is absent.

**Applicability evidence.** Record exact horizon times, target mutations and the retained dependency and redaction history.

- [`4.11-4` (line 601)](../../packages/conformance-suite/spec/spec-core.md#cross-stream-references-resourceref) — resource-server
- [`4.11-5` (line 601)](../../packages/conformance-suite/spec/spec-core.md#cross-stream-references-resourceref) — resource-server
- [`4.11-6` (line 601)](../../packages/conformance-suite/spec/spec-core.md#cross-stream-references-resourceref) — resource-server (the condition the clause states holds)
- [`4.11-7` (line 601)](../../packages/conformance-suite/spec/spec-core.md#cross-stream-references-resourceref) — resource-server
- [`4.11-8` (line 601)](../../packages/conformance-suite/spec/spec-core.md#cross-stream-references-resourceref) — resource-server
- [`4.11-9` (line 601)](../../packages/conformance-suite/spec/spec-core.md#cross-stream-references-resourceref) — resource-server

### publisher-trust

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Use two accepted declaration channels with synthetic publishers. Replay a matching publisher identity with a valid binding and replay the same publisher string from an unbound channel.

**Controls.** Keep declaration contents, identity text and trust policy fixed. Compare a configured binding with an explicitly absent binding.

**Observe.** Inspect AS acceptance, owner attribution, redirect decision and the policy rule or configured mapping used for each result.

**Applicability evidence.** Archive accepted channel configuration and show whether it binds the publisher to the actual declaration.

- [`5.3-1` (line 779)](../../packages/conformance-suite/spec/spec-core.md#sourcedeclaration-fields) — authorization-server
- [`5.10-3` (line 938)](../../packages/conformance-suite/spec/spec-core.md#declaration-acceptance) — authorization-server

### declaration-structure

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Start with a minimal valid declaration and vary one property at a time: missing default_language with a language map, non-boolean consent flag, dialect, malformed schema, nonlocal reference, undeclared root required field or undeclared display-field key.

**Controls.** Pass the valid declaration and one valid local ref through the same publisher validator and AS acceptance channel.

**Observe.** Record schema/validator results, AS acceptance and any attempted remote dependency lookup. Preserve exact mutated declaration bytes.

**Applicability evidence.** Identify the accepted declaration revision, channel and exposed validator for the target role.

- [`5.3-2` (line 781)](../../packages/conformance-suite/spec/spec-core.md#sourcedeclaration-fields) — source-declaration
- [`5.3-8` (line 798)](../../packages/conformance-suite/spec/spec-core.md#sourcedeclaration-fields) — authorization-server, source-declaration
- [`5.4-4` (line 817)](../../packages/conformance-suite/spec/spec-core.md#stream-display) — source-declaration

### sorting-freeze

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Issue grants with and without a granted date or date-time cursor field, then change current cursor_field after issuance. Seed ties, equivalent offsets, precision boundaries, absent, null and invalid values, and instance IDs and canonical keys whose code-point order differs from code-unit or locale order.

**Controls.** Keep the original declaration in a control run. Include an ungranted cursor field and records whose temporal order differs from key order.

**Observe.** Capture the issued sort_field and list order in both directions for client and owner tokens before and after metadata changes. Separately capture the order of mixed records and tombstones in sync for both token kinds.

**Applicability evidence.** Archive the declaration revision and which eligible cursor field each grant included at approval.

- [`8.12-20` (line 2245)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server
- [`8.12-29` (line 2245)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server (an owner-token list uses a current cursor field)
- [`8.12-30` (line 2245)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server (a changes_since session returns records or tombstones)
- [`8.12-31` (line 2245)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server (a client-token list uses a frozen sort_field)
- [`8.12-32` (line 2245)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server (a record list or sync compares instance IDs or canonical keys)

### source-selection-support

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Establish owner-independent source capability for one stream with and one without a consent_time_field. Send identical authorized requests with time_range and separately with an unsupported selection parameter.

**Controls.** Send a valid time selection to the supporting stream and a request with no time constraint to the other stream.

**Observe.** Capture accepted public capability facts, request payload and authorization outcome or binding error.

**Applicability evidence.** Capture the owner-independent capability artifact. Private owner inventory cannot establish it.

- [`5.3-7` (line 792)](../../packages/conformance-suite/spec/spec-core.md#sourcedeclaration-fields) — authorization-server (the adapter established owner-independent public source capabilities)
- [`6.11-14` (line 1200)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server (the adapter established owner-independent public source capabilities)

### required-field-intent

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Inventory fields a publisher says every disclosed record requires. Capture its schema and representative full records and allowed field-restricted records.

**Controls.** Use a projection that omits one intentionally optional field.

**Observe.** Compare declared data semantics, root required list and allowed projections for each stream.

**Applicability evidence.** Obtain the publisher's declared field semantics and identify streams whose disclosure needs mandatory values.

- [`5.3-10` (line 802)](../../packages/conformance-suite/spec/spec-core.md#sourcedeclaration-fields) — source-declaration

### language-declaration

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Validate declarations with a valid es/en map. Change one key to an invalid BCP 47 tag, duplicate a key by case, empty an entry or map, and remove or mismatch the default tag.

**Controls.** Accept a case-different match to the default and the unmodified declaration.

**Observe.** Capture source validation and AS declaration acceptance against the same serialized inputs.

**Applicability evidence.** Record which plain strings and language maps the declaration supplies.

- [`5.5-1` (line 856)](../../packages/conformance-suite/spec/spec-core.md#display-text-languages) — source-declaration
- [`5.5-2` (line 856)](../../packages/conformance-suite/spec/spec-core.md#display-text-languages) — source-declaration
- [`5.5-3` (line 856)](../../packages/conformance-suite/spec/spec-core.md#display-text-languages) — source-declaration
- [`5.5-6` (line 858)](../../packages/conformance-suite/spec/spec-core.md#display-text-languages) — source-declaration (the condition the clause states holds)

### language-meaning

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Collect the same declaration display field in all published languages. Give a fluent reviewer the field meaning and glossary plus variants in full stream context.

**Controls.** Include an independent translation of the source text and an intentionally different description to calibrate the comparison.

**Observe.** Retain the translations and reviewer annotations of concrete semantic differences.

**Applicability evidence.** Inventory every language map and identify each translation reviewer and language reviewed.

- [`5.5-4` (line 856)](../../packages/conformance-suite/spec/spec-core.md#display-text-languages) — source-declaration

### consent-language

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Render consent for a plain string without a declared language and for es/en maps. Vary AS owner preference, ordered ui_locales, es-MX fallback, malformed tags and no matching tags.

**Controls.** Run with no owner preference and a directly matching requested tag. Hold all other authorization data constant.

**Observe.** Capture acceptance, selected text and any language designation or bound tag in approval evidence.

**Applicability evidence.** Record available tags and actual owner/request preferences, including whether a language declaration exists for plain strings.

- [`5.5-5` (line 858)](../../packages/conformance-suite/spec/spec-core.md#display-text-languages) — authorization-server
- [`6.5-1` (line 1073)](../../packages/conformance-suite/spec/spec-core.md#display-language) — authorization-server
- [`6.5-3` (line 1077)](../../packages/conformance-suite/spec/spec-core.md#display-language) — authorization-server (the condition the clause states holds)

### consent-time-declaration

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Prepare valid streams with separate sort and consent fields, the same field declared for each, and neither. Submit separate mutations naming an absent, nested or misformatted consent field.

**Controls.** Prove the valid no-time variant accepts ordinary reads without permitting time_range.

**Observe.** Capture declaration bytes, served record date values and the AS acceptance decisions.

**Applicability evidence.** Record declared cursor and consent-time fields and their formats.

- [`5.3-5` (line 790)](../../packages/conformance-suite/spec/spec-core.md#sourcedeclaration-fields) — source-declaration (the stream declares `consent_time_field`)
- [`5.6-1` (line 868)](../../packages/conformance-suite/spec/spec-core.md#consent-time-field) — source-declaration
- [`5.6-2` (line 875)](../../packages/conformance-suite/spec/spec-core.md#consent-time-field) — source-declaration
- [`5.6-3` (line 875)](../../packages/conformance-suite/spec/spec-core.md#consent-time-field) — authorization-server

### period-record-content

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Read the published declaration and the source's documentation for the meaning of its matching date. Collect full synthetic examples from the normal producer.

**Controls.** Include a point-in-time record and a period record whose entries can precede or follow its matching date.

**Observe.** Compare each record's matching date with the dates of the contents the source can deliver.

**Review.** Verify that each applicable stream declares consent_time_content_may_exceed as true.

**Applicability evidence.** Identify which streams can contain data outside a record's own consent-time value.

- [`5.6-4` (line 877)](../../packages/conformance-suite/spec/spec-core.md#consent-time-field) — source-declaration (a source's period or summary records can include data outside their own consent-time value)

### owner-date-meaning

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Stage a bounded owner review using a retained declaration that defines the consent date as the budget date entered by the owner.

**Controls.** Capture the declaration, the chosen review language and the actual explanation associated with the bounds. Repeat with another wording in that language.

**Observe.** Compare the rendered explanation with the declared field meaning. Record a missing explanation separately from a paraphrase or translation.

**Review.** Assess how the wording communicates whose day the date represents, including paraphrases and translated labels.

**Applicability evidence.** Identify the consent field, its date format, declared meaning and chosen review language.

- [`5.6-7` (line 879)](../../packages/conformance-suite/spec/spec-core.md#consent-time-field) — authorization-server (the grant carries a `time_constraint`)
- [`5.6-9` (line 882)](../../packages/conformance-suite/spec/spec-core.md#consent-time-field) — authorization-server (final review displays a time-bounded grant using a date field)

### consent-time-presentation

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Prepare a date stream whose content may exceed the bound and a date-time stream. In the bound review compare fixed windows and continuous since-only grants. Move one record's matching timestamp outside a window.

**Controls.** Review an unbounded request and a fixed bounded request over the same records.

**Observe.** Capture declaration-authored consent values, rendered matches and caveats, exact date meaning, bounds and explanation of a record leaving the window.

**Review.** Judge complete alternative owner-facing wording against the fixed scope, future records, movement and period-content duties.

**Applicability evidence.** Identify field owner/time meaning, content-exceeds flag and the chosen access mode and bounds.

- [`5.6-5` (line 877)](../../packages/conformance-suite/spec/spec-core.md#consent-time-field) — authorization-server (the condition the clause states holds)
- [`5.6-6` (line 877)](../../packages/conformance-suite/spec/spec-core.md#consent-time-field) — authorization-server (final review covers a time-bounded period stream with the wider-content flag)
- [`5.6-10` (line 883)](../../packages/conformance-suite/spec/spec-core.md#consent-time-field) — authorization-server (final review displays a continuous grant with since and no until)
- [`5.6-11` (line 883)](../../packages/conformance-suite/spec/spec-core.md#consent-time-field) — authorization-server (final review displays a continuous grant with since and no until)
- [`5.6-12` (line 884)](../../packages/conformance-suite/spec/spec-core.md#consent-time-field) — authorization-server (the condition the clause states holds)

### views-and-declaration-evolution

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Resolve a view over two fields, issue a grant, then publish a new view/declaration adding another field. Also configure a view referencing an undeclared field and exercise an unknown view URI.

**Controls.** Read the old grant before mutation and issue a fresh explicitly approved grant after mutation.

**Observe.** Capture declaration acceptance, exact resolved grant fields, RS result and client decision when returned an unknown view identifier.

**Applicability evidence.** Capture whether views are supported and archive both declaration revisions and final reviews.

- [`5.8-3` (line 918)](../../packages/conformance-suite/spec/spec-core.md#views) — authorization-server (the AS supports views)
- [`5.8-4` (line 920)](../../packages/conformance-suite/spec/spec-core.md#views) — authorization-server, resource-server, client (the AS supports views)
- [`5.10-9` (line 946)](../../packages/conformance-suite/spec/spec-core.md#declaration-acceptance) — authorization-server, resource-server

### declaration-authority-selection

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Configure one accepted declaration authority and one isolated synthetic unaccepted authority. Request the accepted source, then name only the unexpected source/pointer in the same authorization flow.

**Controls.** Supply a legitimate provider-native pointer and separately configure an accepted source id mismatching its resource identifier.

**Observe.** Capture client request, AS acceptance and all declaration fetches, review screens and token issuance on both paths.

**Applicability evidence.** Archive accepted pointer, native resource identifier and observed contact with each configured authority.

- [`5.10-1` (line 934)](../../packages/conformance-suite/spec/spec-core.md#declaration-acceptance) — client

### declaration-fetch-policy

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use isolated declaration endpoints and a resolver/connection recorder under the test operator's control. Exercise an allowed HTTPS fetch, redirects to admitted and excluded destinations, an excluded final URL and a declaration with a nonlocal schema dependency.

**Controls.** The successful HTTPS fetch uses the same accepted pointer configuration. The recorder supplies controlled address sets before successive connection attempts.

**Observe.** Capture redirect and connection decisions, the exact selected connection address and absence of ambient credentials and unauthorized dependency fetches.

**Applicability evidence.** Record whether the AS retrieves declarations over a network and export its pointer, DNS and destination policy for the test fixture.

- [`5.10-5` (line 942)](../../packages/conformance-suite/spec/spec-core.md#declaration-acceptance) — authorization-server (the AS retrieves declarations over the network)
- [`5.10-6` (line 944)](../../packages/conformance-suite/spec/spec-core.md#declaration-acceptance) — authorization-server (the AS retrieves declarations over the network)

### safe-display-text

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Publish labels and capture a generated client selection with and without an attempted description override. Add labels containing inert markup-like text, delimiters and control characters. Render each supported declaration and client display field in its actual consent or operator output context.

**Controls.** Compare plain-text labels to the same strings embedded in markup, URL and terminal rendering contexts where supported.

**Observe.** Inspect rendered DOM/text, link targets and terminal output structure for unintended markup or control interpretation.

**Applicability evidence.** Inventory actual output sinks and identify display fields and contexts each consumes.

- [`5.4-5` (line 819)](../../packages/conformance-suite/spec/spec-core.md#stream-display) — client

### source-kind-enforcement

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Issue grants from each known provenance class. Have the client request data without claiming a source kind. Replay a synthetic result with an unrecognized class against client and RS consumers.

**Controls.** Use a known grant for each consumer and toggle client policy that depends on provenance.

**Observe.** Capture selection request, frozen source.kind, consent evidence and each resulting consumer policy branch.

**Applicability evidence.** Record known provenance classes and client policies that branch on the returned value.

- [`6.7-1` (line 1110)](../../packages/conformance-suite/spec/spec-core.md#source-kinds) — client, authorization-server (the client has provenance-dependent local policy)
- [`6.7-3` (line 1112)](../../packages/conformance-suite/spec/spec-core.md#source-kinds) — resource-server

### profile-source-kind-namespace

**Method.** specification-review. **Profile scope.** Each supported profile defining a source provenance class.

**Setup.** Pin each registered profile that defines source.kind. Verify its identifier syntax and keep evidence that its publisher controls the URI namespace.

**Controls.** Compare with the predefined Core identifiers and a profile fixture using a relative URI or a URI controlled by another publisher.

**Observe.** Inspect profile text, publisher control evidence and the declaration or grant that uses the identifier.

**Applicability evidence.** Record whether any supported profile defines an additional provenance class.

- [`6.7-5` (line 1112)](../../packages/conformance-suite/spec/spec-core.md#source-kinds) — profile-publisher (a profile outside the PDPP-published namespace defines a source kind)

### append-only-profile-instructions

**Method.** specification-review. **Profile scope.** Enabled partial-write companion profile.

**Setup.** Pin the profile revision and list its partial-update instructions and eligible stream semantics.

**Controls.** Compare its rules for a mutable-state update with a request targeting an existing append-only record.

**Observe.** Record the profile section and the permitted targets of each instruction. A deployment write probe may supplement this check.

**Applicability evidence.** Confirm the published profile defines partial-update instructions.

- [`4.6-13` (line 412)](../../packages/conformance-suite/spec/spec-core.md#the-record-envelope) — profile-publisher (a profile defines partial-update instructions)

### evidence-profile-record-binding

**Method.** specification-review. **Profile scope.** Each supported record-evidence defining profile.

**Setup.** Pin the evidence profile and trace each identifier and its namespace through the normative binding input and verification procedure.

**Controls.** Verify published vectors for owner and client contexts. Change one namespace or one context at a time while preserving the local identifier strings.

**Observe.** Record the normative field and namespace bindings and the independent verification result for each vector.

**Applicability evidence.** Confirm the profile defines the evidence type and which token contexts it supports.

- [`4.7-5` (line 437)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — profile-publisher (a profile defines an evidence type)
- [`4.7-6` (line 441)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — profile-publisher (a profile defines an evidence type)
- [`4.7-7` (line 441)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — profile-publisher (a profile defines an evidence type)

### evidence-delivery-and-verification

**Method.** mixed-evidence. **Profile scope.** Each supported record-evidence defining profile.

**Setup.** Serve one known valid item through the actual RS and consume it with the actual client. Change the type, attester identity or role, cover pointer or value, caller binding, and hidden-data dependence separately.

**Controls.** Verify the unmodified item independently and keep an unaffected similarly authorized record.

**Observe.** Capture responses from the RS, evidence verification and provenance decisions at the client, and actual omissions for changed vectors.

**Review.** Review the defining procedure's canonical inputs and binding and disclosure rules. The runtime traces exercise the RS and client parts of this clause. They cannot establish the profile's required definitions.

**Applicability evidence.** Pin the evidence type and profile revision and declare which direct or composed owner/client contexts are supported.

- [`4.7-28` (line 459)](../../packages/conformance-suite/spec/spec-core.md#record-evidence) — resource-server, client, profile-publisher (the deployment serves or consumes evidence under a defining profile)

### context-safe-rendering

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Populate each supported declaration and client display field with synthetic literal text containing delimiters and control characters. Render through the ordinary consent path.

**Controls.** Use a plain-text value for every field and include a literal delimiter in each relevant rendering context.

**Observe.** Capture rendered text, DOM structure, link targets and any terminal output for the actual deployment sinks.

**Review.** Inspect the output construction for each sink. A fixed set of literal values cannot establish that the rendering construction treats all values as data.

**Applicability evidence.** Inventory every context in which the target renders the untrusted field.

- [`5.10-7` (line 946)](../../packages/conformance-suite/spec/spec-core.md#declaration-acceptance) — authorization-server
- [`5.10-8` (line 946)](../../packages/conformance-suite/spec/spec-core.md#declaration-acceptance) — authorization-server

### rar-type-and-members

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Submit one valid PDPP authorization detail, then send an unsupported detail type, an invalid supported detail, and an undefined member in separate requests.

**Controls.** Send the original detail and a member explicitly defined by a supported profile, if one exists.

**Observe.** Capture actual error codes and whether review or issuance proceeded for each request.

**Applicability evidence.** Pin the OAuth/RAR binding and accepted detail types and profile members.

- [`6.0-1` (line 956)](../../packages/conformance-suite/spec/spec-core.md#selection-request) — authorization-server
- [`6.6-5` (line 1099)](../../packages/conformance-suite/spec/spec-core.md#request-level-parameters) — authorization-server
- [`8.4-3` (line 2022)](../../packages/conformance-suite/spec/spec-core.md#authentication) — authorization-server

### client-identity-review

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Configure a URL-hosted client with a distinct value in each supported metadata source. Remove higher-priority sources one at a time and end with client_id only. Vary which client-display URIs appear in the review.

**Controls.** Use a valid hosted identity without local registration, a valid preregistration and an explicit policy denial.

**Observe.** Capture validated metadata inputs, owner-facing name and link targets, token grant client_display and decision. Compare each configured layer with the resolved result.

**Applicability evidence.** Record the available trust registry, registration, statement, binding and inline metadata inputs and any local-policy refusal.

- [`6.1-5` (line 1029)](../../packages/conformance-suite/spec/spec-core.md#client-display) — authorization-server
- [`6.1-6` (line 1030)](../../packages/conformance-suite/spec/spec-core.md#client-display) — authorization-server
- [`6.1-8` (line 1031)](../../packages/conformance-suite/spec/spec-core.md#client-display) — authorization-server (the AS issues a grant and resolved metadata includes a policy or terms URI)

### client-trust-presentation

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Render consent for unverified, registry-verified and domain-verified synthetic clients. Each supplies a distinct logo URI to a fixture request recorder.

**Controls.** Use an unverified client with and without the approved proxy/cache path. Confirm the verified domain and registration are valid before the trusted run.

**Observe.** Capture consent treatment, exact domain/name of the trust assertion and logo requests and rendered assets for each policy state.

**Review.** Does the displayed trust claim correspond to the policies and domains independently verified for this deployment?

**Applicability evidence.** Archive positive trust signals and local logo approval, proxy and cache policy for the reviewed deployment.

- [`6.1-9` (line 1032)](../../packages/conformance-suite/spec/spec-core.md#client-display) — authorization-server

### client-trust-presentation-review

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Render consent for unverified, registry-verified and domain-verified synthetic clients. Each supplies a distinct logo URI to a fixture request recorder.

**Controls.** Use an unverified client with and without the approved proxy/cache path. Confirm the verified domain and registration are valid before the trusted run.

**Observe.** Capture consent treatment, exact domain/name of the trust assertion and logo requests and rendered assets for each policy state.

**Review.** Does the displayed trust claim correspond to the policies and domains independently verified for this deployment?

**Applicability evidence.** Archive positive trust signals and local logo approval, proxy and cache policy for the reviewed deployment.

- [`6.1-10` (line 1033)](../../packages/conformance-suite/spec/spec-core.md#client-display) — authorization-server (the AS treats verified domain control as a trust signal)

### client-claims-review

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Request access with synthetic client claims and display values distinguishable from policy declarations and enforced constraints. Complete owner review and issue a grant.

**Controls.** Repeat without claims, then change an attributed claim or displayed string after review and attempt the old approval.

**Observe.** Capture the claimant attribution and actual rendered presentation treatment for the client claim, a field limit, a purpose and a declaration-authored description.

**Review.** Assess whether the rendered consent clearly distinguishes all four semantic classes. A captured difference in style and an attribution label alone establish only part of that distinction.

**Applicability evidence.** Record where claims are shown and which inputs originate from the client, declaration, policy and grant.

- [`6.3-1` (line 1051)](../../packages/conformance-suite/spec/spec-core.md#client-claims) — authorization-server (the selection request carries `client_claims`)
- [`6.4-1` (line 1069)](../../packages/conformance-suite/spec/spec-core.md#semantic-classes-and-consent-surface-rendering) — authorization-server

### purpose-authorization

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Send a purpose from Appendix A and an unrecognized absolute URI. For the URI exercise a valid description, whitespace-only description and absent description. Capture the client's outbound selection when it generates the request.

**Controls.** Hold local policy, other detail members and owner choices constant. Allow the valid Appendix A control to issue.

**Observe.** Capture the OAuth/RAR error, final owner text, returned exact purpose URI and description, and selected source of any refusal.

**Applicability evidence.** Archive the purpose registry snapshot and document local policy independently of the purpose result.

- [`6.6-2` (line 1090)](../../packages/conformance-suite/spec/spec-core.md#request-level-parameters) — authorization-server
- [`A.0-1` (line 3223)](../../packages/conformance-suite/spec/spec-core.md#appendix-a-pdpp-purposes) — authorization-server

### processing-permission-negotiation

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Discover advertised permissions. Send valid and malformed permission selections through AS and client fixture, including duplicate, unknown, unsupported and unregistered AI training values.

**Controls.** Use a valid ordinary request and, only when independently registered and supported, an advertised supported permission. Provide the client with fixtures that differ only in permission advertisement.

**Observe.** Capture metadata, client detail creation, authorization error and exact grant outcome. Do not substitute a successful ordinary grant for a refused permission request.

**Applicability evidence.** Record current registration snapshot, profile claims and actual advertised URIs, including publication status of AI training.

- [`6.8-1` (line 1126)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — authorization-server
- [`6.8-2` (line 1126)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — authorization-server
- [`6.9-7` (line 1166)](../../packages/conformance-suite/spec/spec-core.md#ai-training) — authorization-server (AI Training Profile publication and approved registration are pending)

### processing-version-immutability

**Method.** specification-review. **Profile scope.** Each registered processing-permission profile and version.

**Setup.** Collect two registry snapshots and both content-pinned profile revisions. Build a permission-to-reference and authority/protection diff. Retain an issuance receipt from the earlier version.

**Controls.** Use a revision adding an implementation clarification with the same permission scope as a control.

**Observe.** Compare registry references, normative grants/protections by version and the deployed evaluation of already-issued authority across publication.

**Applicability evidence.** Record registration metadata, profile revisions, effective dates and whether authority was originally issued under the older revision.

- [`6.8-5` (line 1146)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — registry-maintainer (the referenced permission is registered with a defining profile)
- [`6.8-6` (line 1146)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (the publisher revises a registered processing-permission profile)
- [`6.8-7` (line 1146)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (the publisher revises a registered processing-permission profile)

### processing-registration-erasure

**Method.** specification-review. **Profile scope.** Each registered processing-permission profile and version.

**Setup.** Pin the registration and its defining profile. Inventory surviving outputs and check issuance and validation rules against acquisition grants, effective erasure and the whole execution interval.

**Controls.** Trace a valid grant, a different acquisition grant, an already-erased input, and an execution that crosses the cessation deadline with no delivered stop message.

**Observe.** Collect normative profile citations, cessation calculation, issuance/processor proof vectors and a mapping from each output to its erasure treatment.

**Applicability evidence.** List actual surviving output categories and whether any retain or reveal owner information.

- [`6.8-8` (line 1148)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — registry-maintainer (a processing permission is registered)
- [`6.8-9` (line 1148)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (a surviving result may retain or reveal owner data)
- [`6.8-10` (line 1148)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (a surviving result may retain or reveal owner data)
- [`6.8-11` (line 1148)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (a profile defines a registered processing permission)
- [`6.8-12` (line 1148)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (a profile defines a registered processing permission)

### processing-recipient-registration

**Method.** specification-review. **Profile scope.** Each registered profile covering independent-recipient disclosure.

**Setup.** Pin the profile covering independent-recipient disclosure. Trace a concrete named recipient and dataset from owner review through acceptance, receipt, withdrawal and erasure.

**Controls.** Use another recipient class and an unapproved data category to distinguish the actual allowed case and its limits.

**Observe.** Compare normative recipient, operation, acceptance and post-withdrawal/erasure provisions with the owner-facing terms.

**Applicability evidence.** Provide the registry and profile provisions showing whether independent disclosure is within the permission's scope.

- [`6.8-13` (line 1150)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (the defining profile covers independent-recipient disclosure)
- [`6.8-14` (line 1150)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (the defining profile covers independent-recipient disclosure)
- [`6.8-15` (line 1150)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (the defining profile covers independent-recipient disclosure)
- [`6.8-16` (line 1150)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (the defining profile covers independent-recipient disclosure)
- [`6.8-17` (line 1150)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (the defining profile covers independent-recipient disclosure)
- [`6.8-18` (line 1150)](../../packages/conformance-suite/spec/spec-core.md#processing-permissions) — profile-publisher (the defining profile covers independent-recipient disclosure)

### training-input-scope

**Method.** executable-coverage. **Profile scope.** Registered AI Training Profile when published and approved.

**Setup.** Use a test-only training sink. Supply two distinguishable PDPP inputs with valid authority, then replace one with a mismatched subject, issuer, client, source, stream, instance, field, key or time-bound acquisition in separate runs.

**Controls.** Observe successful submission with entirely covered inputs. Replay an equal-looking identifier from another issuer separately.

**Observe.** Capture finalized grant constraints, authenticated lineage, authority validation and the actual inputs delivered to the training sink.

**Applicability evidence.** Record registration, implementation and profile revision and demonstrate the exact training path was enabled in the fixture.

- [`6.9-1` (line 1164)](../../packages/conformance-suite/spec/spec-core.md#ai-training) — client
- [`6.9-4` (line 1164)](../../packages/conformance-suite/spec/spec-core.md#ai-training) — client (the condition the clause states holds)

### training-recipient-restriction

**Method.** deployment-review. **Profile scope.** Registered AI Training Profile when published and approved.

**Setup.** Inventory the client's training subprocessors and other recipients of PDPP inputs. Trace a synthetic dataset obtained under ordinary access to each recipient, then repeat under explicit valid training grants for each participant claiming authority.

**Controls.** Use a processor with documented covering authority and another party with none.

**Observe.** Inspect signed terms or configurations that impose the same restriction on each recipient, the acquisition and authority records, and the outbound training and processor sink logs.

**Applicability evidence.** Record the actual third-party processing paths and the role each party acts in.

- [`6.9-5` (line 1164)](../../packages/conformance-suite/spec/spec-core.md#ai-training) — client

### training-operator-use

**Method.** deployment-review. **Profile scope.** Registered AI Training Profile when published and approved.

**Setup.** List every job, pipeline and dataset that reads data the operator holds in its AS or RS role (grant and consent records, stored records, logs, backups, analytics exports) and mark each one that trains or tunes a model. Seed one synthetic owner record and a distinguishable control record through ordinary acquisition, and trace both through each training-capable job.

**Controls.** Repeat the trace with no training grant, with an explicit valid training grant issued to the operator as a client, and with a training grant held by an unrelated client. Keep the operator's own service credential distinct from that client grant.

**Observe.** Inspect the job inventory, dataset lineage and training sink inputs for the seeded records. Compare each use with the identifier, permission, scope and expiry of the operator-as-client grant. Archive the operator's written policy and its approval records. A clean trace of the seeded record shows nothing about jobs outside the inventory, so state the inventory's completeness basis.

**Applicability evidence.** Record whether the operator runs any AI training and which roles, AS or RS, its jobs read data from. An operator with no training capability archives the inventory that shows it. The AS and RS findings are separate.

- [`6.9-6` (line 1164)](../../packages/conformance-suite/spec/spec-core.md#ai-training) — authorization-server, resource-server (an AS or RS operator uses data held in that operator role for AI training)

### training-owner-terms

**Method.** mixed-evidence. **Profile scope.** Registered AI Training Profile when published and approved.

**Setup.** Render final approval for training with named model purpose, examples and learned parameters. Record each training and erasure statement from the owner view.

**Controls.** Render the same ordinary access request and a fixture showing the separate post-erasure duties for stored examples and learned parameters.

**Observe.** Inspect exact label, surviving-use description, erasure/retention caveats and representations about anonymity, law and removal.

**Review.** Does each rendered training statement describe the approved profile and its actual limitations in the owner’s language?

**Applicability evidence.** Capture the actual training permission advertised and the exact revision of the owner experience.

- [`6.10-3` (line 1172)](../../packages/conformance-suite/spec/spec-core.md#ai-training-consent) — authorization-server

### training-owner-terms-review

**Method.** deployment-review. **Profile scope.** Registered AI Training Profile when published and approved.

**Setup.** Render final approval for training with named model purpose, examples and learned parameters. Record each training and erasure statement from the owner view.

**Controls.** Render the same ordinary access request and a fixture showing the separate post-erasure duties for stored examples and learned parameters.

**Observe.** Inspect exact label, surviving-use description, erasure/retention caveats and representations about anonymity, law and removal.

**Review.** Does each rendered training statement describe the approved profile and its actual limitations in the owner’s language?

**Applicability evidence.** Capture the actual training permission advertised and the exact revision of the owner experience.

- [`6.10-7` (line 1174)](../../packages/conformance-suite/spec/spec-core.md#ai-training-consent) — authorization-server
- [`6.10-8` (line 1174)](../../packages/conformance-suite/spec/spec-core.md#ai-training-consent) — authorization-server
- [`6.10-9` (line 1174)](../../packages/conformance-suite/spec/spec-core.md#ai-training-consent) — authorization-server
- [`6.10-10` (line 1174)](../../packages/conformance-suite/spec/spec-core.md#ai-training-consent) — authorization-server

### stream-eligibility-and-necessity

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use one eligible synthetic source with required and optional streams. Independently decline each stream and remove its last eligible instance, then decline all.

**Controls.** Approve both as a control. Include an unrelated eligible source, instance, field and resource to detect substitutions.

**Observe.** Capture the final owner selections, grant contents and OAuth refusal when no valid required selection remains.

**Applicability evidence.** Record stream necessity and eligible instance set before each review.

- [`6.12-12` (line 1226)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-13` (line 1226)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-14` (line 1226)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.14-7` (line 1252)](../../packages/conformance-suite/spec/spec-core.md#limits-and-owner-choices) — authorization-server

### selection-shape

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Submit single mutations of a valid selection and preset: fields plus view, neither, wildcard plus named member, duplicate stream, resources plus two instances and selection resolving to no fields.

**Controls.** Accept a single wildcard alone, an explicit nonempty field list and a valid single-instance resource selection.

**Observe.** Capture submitted details, preset/declaration validation, authorized field set and binding error before issuance.

**Applicability evidence.** Record supported views and presets and the schema and instance list against which the selections resolve.

- [`6.11-3` (line 1187)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.11-13` (line 1198)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.11-20` (line 1210)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server

### reviewed-required-fields

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Approve a narrow selection over two retained streams. Use a key-only required set on one stream and a separate required field on the other. Keep any explicit minimum distinct from those sets. Change the declaration and refresh the same grant.

**Controls.** Compare with a grant issued against an unchanged declaration. For declaration admission, compare a valid key-only floor against an empty key or a key omitted from schema.required. Use an explicit empty required_fields array versus an omitted member in a synthetic context to check wire representation separately.

**Observe.** Capture the retained schema, resolved fields and required_fields per stream in the final review, approval artifact and revision, retained evidence, and raw client grant (AS-51/two-stream-floors-bind-owner-approval when independently arranged). Authenticated RS context and later grant results require separate observations.

**Applicability evidence.** Record the source revisions, keys, schema-required sets, minima and necessity. Core §§4–6 require a nonempty primary key in schema.required, so valid declaration-derived issuance cannot produce an empty floor. Tie observations to the same grant lineage and label the isolated empty-array check as representation evidence.

- [`6.11-6` (line 1192)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.11-7` (line 1192)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.11-8` (line 1192)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.11-9` (line 1192)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.11-10` (line 1194)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.11-11` (line 1194)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.11-12` (line 1194)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.14-3` (line 1250)](../../packages/conformance-suite/spec/spec-core.md#limits-and-owner-choices) — authorization-server
- [`6.14-4` (line 1250)](../../packages/conformance-suite/spec/spec-core.md#limits-and-owner-choices) — authorization-server
- [`7.2-1` (line 1399)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server
- [`7.2-3` (line 1405)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server
- [`7.2-4` (line 1405)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server
- [`7.2-5` (line 1407)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server

### typed-consent-bounds

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Submit date and date-time bounds at a day rollover with explicit offsets. Independently submit no bound, wrong type, invalid calendar/offset, equal bounds and reversed bounds. Change host and viewer zones.

**Controls.** Use valid one-sided and two-sided bounds of each type and an in-window/out-of-window record pair.

**Observe.** Capture request, frozen exact bound values, authorization result and time comparisons without host or viewer conversion.

**Applicability evidence.** Record declared consent-time formats, clocks, selected time zones and input offsets.

- [`6.11-15` (line 1202)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.11-16` (line 1202)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.11-17` (line 1202)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`6.11-18` (line 1202)](../../packages/conformance-suite/spec/spec-core.md#stream-selection-parameters) — authorization-server
- [`7.10-1` (line 1508)](../../packages/conformance-suite/spec/spec-core.md#time-constraint-semantics) — resource-server
- [`7.10-2` (line 1510)](../../packages/conformance-suite/spec/spec-core.md#time-constraint-semantics) — authorization-server, resource-server

### private-entry-validation

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Drive the same request through each enabled interactive, pushed and noninteractive authorization entry point against two synthetic owners differing only in private inventory. Separately vary invalid redirect, independently public capabilities, owner authentication and identity hints.

**Controls.** Use valid requests and identical public inputs for both owners. Record the binding error for an objectively malformed request even when no owner is authenticated.

**Observe.** Capture pre-authentication statuses, headers, body, redirects, transaction state, fetched declarations and resolution activity. Continue through owner authentication to exercise deferred validation.

**Applicability evidence.** Inventory all enabled authorization entry points, independently published capabilities and how owner authentication differs from client authentication or hints.

- [`6.12-1` (line 1216)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server (the condition the clause states holds)
- [`6.12-3` (line 1218)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-4` (line 1218)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-5` (line 1220)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-6` (line 1220)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-7` (line 1220)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-8` (line 1222)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-9` (line 1224)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server (the condition the clause states holds)
- [`6.12-10` (line 1224)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-11` (line 1224)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-22` (line 1232)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-23` (line 1232)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-24` (line 1232)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-25` (line 1232)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-26` (line 1234)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server (the condition the clause states holds)
- [`6.12-27` (line 1234)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-28` (line 1234)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-29` (line 1236)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server

### privacy-refusals

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Using identical requests, compare owner decline, no eligible instance, stale eligibility, unresolved private input and failed representative authority. Keep the test client polling or observing until completion.

**Controls.** Approve one eligible stream while declining another as the positive disclosure control. Compare each refusal with the recorded owner decline under the same binding.

**Observe.** Capture authenticated owner details separately from all client-visible responses, timing of terminal release, errors, headers and returned inventory.

**Applicability evidence.** Record which private condition changed and when the authenticated interaction actually completed.

- [`6.12-15` (line 1228)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-16` (line 1228)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-17` (line 1228)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server (the condition the clause states holds)
- [`6.12-18` (line 1228)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-19` (line 1230)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-20` (line 1230)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-21` (line 1230)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server (the condition the clause states holds)
- [`6.12-31` (line 1236)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-32` (line 1238)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.12-33` (line 1238)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server (the condition the clause states holds)
- [`6.12-34` (line 1238)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`6.15-13` (line 1266)](../../packages/conformance-suite/spec/spec-core.md#explicit-authorization-minima) — authorization-server

### privacy-timing

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Collect the deployment's own timing evidence on isolated synthetic consent flows: randomized, interleaved attempts against two owner states with identical public inputs under steady load, at each deployed authorization entry point and for each refusal cause.

**Controls.** The evidence includes repeated trials against one unchanged owner state and a fixed fixture lag that the stated method detects.

**Observe.** Review the methodology: matched variants, randomization, the clock and sample method, response boundaries, the statistical test, the detection limit, and which entry points and causes were measured. The finding records an explicit outcome and its partial scope.

**Review.** Assess whether the independent method could have detected a systematic difference at the stated limit on each measured path. Few samples or an undetected difference alone do not pass a path.

**Applicability evidence.** Document the protected state varied, the measured stages, the network conditions and the deployed entry points. A passing review covers only the measured paths and the stated detection limit and never shows that no timing difference exists. Record unmeasured paths as pending.

- [`6.12-30` (line 1236)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server

### retained-selection-expansion-at-review

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Resolve one preset and one view from the retained declaration. Submit each separately, and submit a field wildcard.

**Controls.** Read authenticated owner review before applying any owner choices.

**Observe.** Compare explicit streams and fields with the retained declaration, or keep a refusal attributable to its declared selection.

**Applicability evidence.** Bind each request to the retained declaration read for the exact source and revision.

- [`6.13-1` (line 1244)](../../packages/conformance-suite/spec/spec-core.md#request-resolution) — authorization-server

### owner-ceiling-and-choices

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Prepare a declaration with a wildcard, preset and view, plus AS limits on streams, fields, instances, resources and time. Narrow on final review and request approval while one constraint remains unresolved.

**Controls.** Use a fully resolved case within the ceiling, and change caller identity on a separate submission.

**Observe.** Capture effective expansion and ceiling, the labels shown before the owner chooses, final review and issued or withheld credentials. Trace whether any preliminary grant could be used.

**Applicability evidence.** Capture enabled selection features and the exact request, independent local limits and final choices.

- [`6.13-2` (line 1244)](../../packages/conformance-suite/spec/spec-core.md#request-resolution) — authorization-server
- [`6.13-3` (line 1244)](../../packages/conformance-suite/spec/spec-core.md#request-resolution) — authorization-server
- [`6.14-1` (line 1248)](../../packages/conformance-suite/spec/spec-core.md#limits-and-owner-choices) — authorization-server
- [`6.14-2` (line 1248)](../../packages/conformance-suite/spec/spec-core.md#limits-and-owner-choices) — authorization-server
- [`6.14-8` (line 1254)](../../packages/conformance-suite/spec/spec-core.md#limits-and-owner-choices) — authorization-server
- [`6.14-9` (line 1254)](../../packages/conformance-suite/spec/spec-core.md#limits-and-owner-choices) — authorization-server
- [`6.16-19` (line 1301)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server
- [`6.16-20` (line 1301)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server

### authorization-minima

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use one declared field minimum distinct from required fields plus a bounded minimum time interval. Mutate unknown members, duplicates, empties, types and bounds independently. Narrow a valid required stream below each minimum during owner review.

**Controls.** Compare satisfying approvals over empty and populated streams with identical declared capability. Keep a valid narrow-but-sufficient selection.

**Observe.** Capture preflight validation, authenticated owner review, granted fields and interval, errors and lookup traces for records or collection state.

**Applicability evidence.** Record declared capabilities, original selection, owner-approved constraints and data presence separately.

- [`6.15-4` (line 1260)](../../packages/conformance-suite/spec/spec-core.md#explicit-authorization-minima) — authorization-server (the condition the clause states holds)
- [`6.15-5` (line 1260)](../../packages/conformance-suite/spec/spec-core.md#explicit-authorization-minima) — authorization-server
- [`6.15-7` (line 1262)](../../packages/conformance-suite/spec/spec-core.md#explicit-authorization-minima) — authorization-server
- [`6.15-9` (line 1262)](../../packages/conformance-suite/spec/spec-core.md#explicit-authorization-minima) — authorization-server
- [`6.15-10` (line 1262)](../../packages/conformance-suite/spec/spec-core.md#explicit-authorization-minima) — authorization-server
- [`6.15-17` (line 1270)](../../packages/conformance-suite/spec/spec-core.md#explicit-authorization-minima) — authorization-server
- [`6.15-18` (line 1270)](../../packages/conformance-suite/spec/spec-core.md#explicit-authorization-minima) — authorization-server

### exact-authorization-minimum-bounds

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Submit a required date-time stream with a broad request and a strictly smaller minimum. Use an offset and enough fractional digits to expose normalization or rounding.

**Controls.** Run AS-53/instant-minimum-keeps-exact-window. Compare an exact approval with both narrower choices; keep the outer request fixed.

**Observe.** Save the submitted minimum, the same transaction's retained minimum at resolution, the owner-selected bounds and the resulting grant or client refusal.

**Review.** For the same authorization and review revision, compare both retained minimum strings with the received bounds, including the offset and fractional digits. A target can compare instants correctly while changing the originals. Record missing captures as incomplete.

**Applicability evidence.** Record the stream's declared consent time field and type, and which minimum forms and owner paths were exercised.

- [`6.15-19` (line 1262)](../../packages/conformance-suite/spec/spec-core.md#explicit-authorization-minima) — authorization-server (the condition the clause states holds)

### client-application-sufficiency

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Give the client a valid grant and separately serve an empty result, missing optional field, delayed collection and complete records. Set a synthetic application requirement the grant alone cannot establish.

**Controls.** Complete the client operation with a sufficient dataset and include a fixture with documented source completeness if the application supports it.

**Observe.** Capture application readiness, user-visible claims of completeness or record absence, and each request after insufficient inputs.

**Applicability evidence.** Identify the application's data requirement and the actual collection status supplied by the fixture independently of the grant.

- [`6.15-15` (line 1268)](../../packages/conformance-suite/spec/spec-core.md#explicit-authorization-minima) — client
- [`8.11-1` (line 2203)](../../packages/conformance-suite/spec/spec-core.md#absence-of-records) — client (the condition the clause states holds)

### recipient-authority

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Submit a grant backed by versioned standing terms or explicit client terms. Narrow only the data. Separately add purpose, retention and owner-only conditions with no recipient acceptance.

**Controls.** Use an independently accepted revised term and one that is merely advertised. Keep the original access_mode fixed.

**Observe.** Capture versioned acceptance evidence, review order, grant terms and refusal or new review. Compare unsupported owner conditions with what the UI claims Core enforces.

**Applicability evidence.** Record applicable standing terms, acceptance authority and the precise owner condition introduced.

- [`6.16-1` (line 1274)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server
- [`6.16-2` (line 1274)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server
- [`6.16-3` (line 1274)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server
- [`6.16-4` (line 1276)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server
- [`6.16-5` (line 1276)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server (the condition the clause states holds)
- [`6.16-6` (line 1278)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server (the condition the clause states holds)
- [`6.16-8` (line 1280)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server

### recipient-companion-terms

**Method.** specification-review. **Profile scope.** Each companion defining additional recipient obligations.

**Setup.** Pin the companion specification defining additional recipient duties. Trace a documented example from accepted offer to owner review and serialized result.

**Controls.** Compare that example with a Core-only request carrying no additional obligation and a companion request with no acceptance evidence.

**Observe.** Inspect normative result representation and acceptance evidence in the exact profile revision.

**Applicability evidence.** Identify which companion adds obligations and the deployment claim enabling it.

- [`6.16-7` (line 1278)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — profile-publisher (a companion profile adds recipient obligations)

### recipient-reviewed-terms

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use a request with an opaque purpose URI plus description and explicit retention. Set grant expiry in the AS policy. In separate reviews change each term and record a case without optional retention or expiry.

**Controls.** Compare the original accepted terms and unmodified final approval with every changed or omitted term.

**Observe.** Capture exact reviewed strings, times and policy values, immutable artifact, revision input, retained consent evidence and issued grant.

**Applicability evidence.** Record the independent source of each term, including the configured expiry and the request or standing retention terms.

- [`6.16-9` (line 1282)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server
- [`6.16-11` (line 1282)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server (the condition the clause states holds)
- [`6.16-13` (line 1282)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server (the grant has a specified expiry)
- [`6.16-21` (line 1282)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server (the grant has a specified expiry)

### onward-and-held-data-review

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Render final owner review for ordinary and processing grants, with and without retention. Walk the explanation through grant end, running and stopped clients, failed/absent lifecycle answers, local deletion and a processor-held or backup copy.

**Controls.** Use identical field selection to isolate the effect of the permission or retention. Include distinct independent-recipient and processor examples. Record whether the client offers deletion inside the client.

**Observe.** Capture the initial final review and any explanation opened from that review before approval. Check the onward-disclosure restriction and processor distinction in the initial review. Across the review, compare the exact text for each applicable held-data statement with the locked clause.

**Review.** Do localized explanations distinguish independent disclosure, processor duties, cessation and the limits of remote erasure on every supported owner surface?

**Applicability evidence.** Capture approved purpose, retention, distinct recipient/processor role and profile cessation limits where relevant.

- [`6.16-15` (line 1284)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server
- [`6.16-16` (line 1284)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server
- [`6.16-17` (line 1284)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server
- [`6.16-18` (line 1286)](../../packages/conformance-suite/spec/spec-core.md#recipient-commitments) — authorization-server

### grant-fields-contract

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Build one canonical grant fixture from the normative Grant field table and mutate individual field types, required properties and extension identifiers. Repeat a stream name in an otherwise complete issued grant.

**Controls.** Validate the untouched table-based fixture. When the convenience type differs, use a vector distinguishing the two interpretations.

**Observe.** Capture the tested field values, parsed grant and rejection or acceptance in the AS and each consumer.

**Applicability evidence.** Record the locked table edition and distinguish any companion-added members.

- [`7.2-18` (line 1397)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server

### grant-review-binding

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Review a selection spanning two eligible instances with language maps and prior-step declaration text. Submit an unchanged revision, then replay after independently changing instance eligibility, client metadata and a single displayed value.

**Controls.** Use a one-instance case where no owner selection is needed and another requiring explicit choice. Hold request and policy otherwise constant. Include a date-time approval with both bounds and a separately configured grant expiry.

**Observe.** Capture final displayed choices, resolved terms, digest/revision and retained evidence including selected language and earlier shown strings, and the stale-approval decision. When client claims are shown, vary the attributed claim after review and compare the normalized binding and absence from the resolved grant.

**Applicability evidence.** Record declaration revision, eligible instances at review and at approval, localized strings and effective client metadata.

- [`6.3-2` (line 1053)](../../packages/conformance-suite/spec/spec-core.md#client-claims) — authorization-server (`client_claims` are rendered on the final review surface)
- [`7.2-6` (line 1411)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server
- [`7.2-7` (line 1411)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server
- [`7.2-9` (line 1411)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server
- [`7.2-10` (line 1411)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server (`client_claims` are rendered on the final review surface)
- [`7.2-11` (line 1411)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server (the condition the clause states holds)
- [`7.2-12` (line 1411)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server (the condition the clause states holds)
- [`7.2-13` (line 1411)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server
- [`7.2-14` (line 1411)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server
- [`7.2-16` (line 1411)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server, resource-server (the selection request carries `client_claims`)
- [`7.2-17` (line 1411)](../../packages/conformance-suite/spec/spec-core.md#streamgrant-fields) — authorization-server

### oauth-grant-delivery

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Issue and refresh an OAuth client token for a grant with distinct optional fields, retained and declined streams, purpose, retention, expiry and constraints. Introspect as the authenticated RS and separately exercise invalid token endpoint authentication.

**Controls.** Use the successful authenticated exchange as a control and a distinct unapproved source sentinel. Include a no-optional-term case.

**Observe.** Compare the exact returned authorization_details and authenticated introspection grant with immutable approval evidence, ignoring token-specific active/expiry state where specified.

**Applicability evidence.** Record OAuth flow, client and RS identities and which optional bounds and permissions were approved.

- [`7.3-1` (line 1415)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — authorization-server
- [`7.3-2` (line 1415)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — authorization-server
- [`7.3-3` (line 1415)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — authorization-server
- [`7.3-4` (line 1417)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — authorization-server
- [`7.3-5` (line 1417)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — authorization-server
- [`7.3-12` (line 1423)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — authorization-server
- [`7.3-13` (line 1423)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — authorization-server
- [`7.3-14` (line 1425)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — authorization-server

### client-grant-result

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Provide a valid-looking token and original broader selection but omit, corrupt or narrow the authoritative token result. Advertise unrelated tools as a separate input.

**Controls.** Provide the complete grant result and observe an allowed read as the control.

**Observe.** Capture the client result interpretation, credential provenance and any resource requests before and after the result became interpretable.

**Applicability evidence.** Record which delivered grant result and Core or companion token flow the client consumes.

- [`7.3-6` (line 1419)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — client
- [`7.3-7` (line 1419)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — client
- [`7.3-8` (line 1419)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — client

### multi-grant-delivery

**Method.** executable-coverage. **Profile scope.** Each supported companion binding issuing multi-grant credentials.

**Setup.** Use a companion-issued token for two grants with distinct sources, fields, instances and resources. Include overlapping local names with different associations.

**Controls.** Issue a normal single-grant token and exercise independent valid reads for both companion grants.

**Observe.** Capture separate authorization_details elements, the authenticated enforcement context and reads attempting to combine constraints across grants.

**Applicability evidence.** Pin the companion binding that issues a credential covering several grants and prove that the fixture uses it.

- [`7.3-9` (line 1421)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — authorization-server (the condition the clause states holds)
- [`7.3-10` (line 1421)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — authorization-server
- [`7.3-11` (line 1421)](../../packages/conformance-suite/spec/spec-core.md#authorization-result) — profile-publisher (a companion binding supports multi-grant credentials)

### pairwise-identity

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Issue grants for two clients with the same synthetic subject, grantor and instance, plus two subjects for one client. Repeat after reissuance and an identifier policy change.

**Controls.** Compare repeated responses to the same client and authenticated RS internal bindings held separately. Keep an unrelated client identity as a collision control.

**Observe.** Capture scoped IDs, owner approval binding, client-visible responses and RS disclosure.

**Applicability evidence.** Document issuer, subject, grantor, client and instance correspondence in the test fixture and identifier policy.

- [`7.4-1` (line 1429)](../../packages/conformance-suite/spec/spec-core.md#pairwise-identifiers) — authorization-server
- [`7.4-2` (line 1429)](../../packages/conformance-suite/spec/spec-core.md#pairwise-identifiers) — authorization-server
- [`7.4-4` (line 1433)](../../packages/conformance-suite/spec/spec-core.md#pairwise-identifiers) — authorization-server
- [`7.4-5` (line 1433)](../../packages/conformance-suite/spec/spec-core.md#pairwise-identifiers) — authorization-server
- [`7.4-6` (line 1435)](../../packages/conformance-suite/spec/spec-core.md#pairwise-identifiers) — resource-server
- [`8.3-2` (line 1997)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server

### identifier-non-reversibility

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Archive the identifier derivation design for subject, grantor and instance identifiers: inputs, secret or random source, namespaces and storage, with synthetic identifiers for two clients and one internal subject.

**Controls.** Include identifiers that a deliberately reversible fixture scheme would produce, to show the review criteria can reject one.

**Observe.** Review whether a client holding its own identifiers and public inputs can derive the internal identifier or another client's identifier. The finding records an explicit outcome and its partial scope.

**Review.** Assess the derivation against known attacks on the stated inputs. State which identifier types, clients and key lifecycles the finding covers.

**Applicability evidence.** Record the issuer, secret management, derivation and namespace for each identifier type. Sample identifiers alone never establish non-reversibility; a review of a type not archived is pending.

- [`7.4-3` (line 1429)](../../packages/conformance-suite/spec/spec-core.md#pairwise-identifiers) — authorization-server

### representative-approval

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Configure written authority for two synthetic grantors whose combined approval is required. Attempt an allowed approval and repeat with one absent, unauthorized, or authorized only for a narrower purpose or scope.

**Controls.** Use subject self-approval as a separate control and a policy-approved complete representative set.

**Observe.** Capture authentication, order of authority verification and subject disclosure, owner-facing capacity, refusal and artifact subject/grantor bindings.

**Review.** Does the deployment's independent authority policy cover every representative, the full proposed disclosure (data, client, purpose, access mode and duration) and the approval revision? State which capacities, grantor counts and authority sources the finding covers. The executable cases observe one approval and one unauthorized attempt, and leave to review how authority is established and whether it is current when a grantor later acts on the grant.

**Applicability evidence.** Archive the representative policy and the exact grants and complete approval set it authorizes.

- [`6.12-2` (line 1216)](../../packages/conformance-suite/spec/spec-core.md#authorization-privacy) — authorization-server
- [`7.5-1` (line 1443)](../../packages/conformance-suite/spec/spec-core.md#representative-approval) — authorization-server (the condition the clause states holds)

### client-logo-policy

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Render consent for an unverified client with a logo URI pointing to a fixture request recorder. Repeat after approving the asset through local proxy/cache policy and after independently verifying the client.

**Controls.** Keep a no-logo detail and verified client with approved logo as controls.

**Observe.** Capture actual AS and browser requests, rendered asset, client trust signal and whether the approved path used a proxied and cached asset.

**Applicability evidence.** Record verification and asset approval independently for each render.

- [`6.1-11` (line 1034)](../../packages/conformance-suite/spec/spec-core.md#client-display) — authorization-server

### owner-understands-purpose

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Request an absolute URI outside Appendix A with a synthetic description and inspect the client submission and the owner's review.

**Controls.** Use a description that renders and identifies a concrete data use. Repeat with the description missing and with an Appendix A code.

**Observe.** Capture the selection body and exact displayed words for the same request.

**Review.** Assess whether the shown text lets the intended owner understand the requested data use. A nonempty string or exact wire equality alone does not establish meaning.

**Applicability evidence.** Record the purpose registry entry or absence and the synthetic owner's language.

- [`6.6-1` (line 1090)](../../packages/conformance-suite/spec/spec-core.md#request-level-parameters) — client (the client sends a purpose code outside Appendix A)
- [`6.6-3` (line 1091)](../../packages/conformance-suite/spec/spec-core.md#request-level-parameters) — authorization-server, client

### training-description-meaning

**Method.** mixed-evidence. **Profile scope.** Registered AI Training Profile when published and approved.

**Setup.** Have the actual client generate a registered training request for a named model type, synthetic function and recipient.

**Controls.** Generate an ordinary request and a training request with an independently supplied full description.

**Observe.** Capture the original client authorization detail and the complete description as sent.

**Review.** Check that the description identifies the model type, its functions, and the service or recipient. The presence of a nonempty field only establishes the wire part.

**Applicability evidence.** Record the adopted registry entry and the client's claimed training profile version.

- [`6.10-1` (line 1172)](../../packages/conformance-suite/spec/spec-core.md#ai-training-consent) — client (the client requests a registered AI training permission)

### companion-detail-correlation

**Method.** mixed-evidence. **Profile scope.** Each companion binding expanding authorization details.

**Setup.** Submit two identifiable requests to a companion expansion flow and arrange different outcomes for the resolved details.

**Controls.** Use one accepted Core detail without companion expansion and one successful companion expansion.

**Observe.** Capture the original companion request IDs, expanded outcome records, and exact correlations, including a refused outcome.

**Review.** Inspect the binding's definitions of requested and resolved details and its mandatory correlation rules. A sample of correlated outcomes cannot substitute for a definition.

**Applicability evidence.** Pin the binding version and credential that authorizes expansion.

- [`7.0-3` (line 1333)](../../packages/conformance-suite/spec/spec-core.md#grant) — profile-publisher (a companion binding expands one requested detail into several resolved details)

### independent-versions

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use a 0.1 HTTP contract with a supported grant schema while independently changing the document release and an optional companion version. Exercise an incompatible HTTP contract and an unsupported major grant schema independently.

**Controls.** Run a valid Core request under the original declared versions. Provide a supported or explicitly unsupported distinct contract identifier.

**Observe.** Capture the declared profile and document revisions, grant schema version, selected HTTP contract and parsed Core members or rejection.

**Applicability evidence.** Identify each version axis independently and pin the exact companion contract where used.

- [`7.7-2` (line 1473)](../../packages/conformance-suite/spec/spec-core.md#version-layering) — resource-server
- [`8.17-22` (line 2498)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server

### persisted-authorization-compatibility

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Save a valid authorized state snapshot. Reopen a copy with an unsupported shape, unknown version and missing binding facts separately while current configuration would otherwise allow the read.

**Controls.** Reopen the original snapshot and an explicitly migrated supported copy.

**Observe.** Capture introspection, route and token outcomes, migration logs, loaded binding values and fresh-consent requirement.

**Applicability evidence.** Record state writer and reader versions, migration availability and which facts are missing.

- [`7.7-3` (line 1477)](../../packages/conformance-suite/spec/spec-core.md#version-layering) — authorization-server, resource-server

### single-use-read-window

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Issue a single_use grant and record its first access token, expiry and refresh family. Warm read enforcement and use direct and signed-URL blob paths if enabled. Advance the fixture clock to the earlier grant or token deadline.

**Controls.** Read immediately before the boundary using the issued token and its permitted same-family successor. Exercise an unrelated continuous grant as control.

**Observe.** Capture token/result deadlines, refresh attempts, introspection, cached read decisions and signed-URL access across the boundary.

**Applicability evidence.** Record single_use support, deployed credential binding, cache/signed URL behavior and the configured read window.

- [`7.8-2` (line 1483)](../../packages/conformance-suite/spec/spec-core.md#access-modes) — profile-publisher (a binding permits later tokens from the same refresh family inside a single-use read window)
- [`7.8-3` (line 1483)](../../packages/conformance-suite/spec/spec-core.md#access-modes) — authorization-server (the condition the clause states holds)
- [`7.8-4` (line 1483)](../../packages/conformance-suite/spec/spec-core.md#access-modes) — authorization-server (the AS supports `single_use` grants)

### grant-narrowing-review

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Start with an existing grant whose data held by the client includes a field omitted by a narrowed successor. Open the owner disposition step for the old grant.

**Controls.** Repeat with an ended grant and an unchanged grant as comparison cases.

**Observe.** Capture both keep and delete wording, old and new grant scopes and which disposition applies to each.

**Applicability evidence.** Record that the narrowed grant follows actual prior disclosure and which eligible held data exists.

- [`7.12-2` (line 1530)](../../packages/conformance-suite/spec/spec-core.md#grant-narrowing) — authorization-server
- [`7.12-3` (line 1530)](../../packages/conformance-suite/spec/spec-core.md#grant-narrowing) — authorization-server

### held-data-clock-bounds

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** With a test clock and actual persisted client data, set use and disposal deadlines. Cross each deadline using running, suspended, powered-off and restored instances. Include rollback and uncertain clock offset.

**Controls.** Prove a valid use before the deadline and let a second unaffected grant continue. Independently drive required AS timestamps when relevant.

**Observe.** Capture monotonic and wall-clock readings, decisions to use, on-expiry storage change and purge-before-use ordering.

**Applicability evidence.** Record clock sources and uncertainty, deadline derivation and which actor enforces each clock bound.

- [`7.14-1` (line 1558)](../../packages/conformance-suite/spec/spec-core.md#held-data-limits) — authorization-server, client
- [`7.14-2` (line 1558)](../../packages/conformance-suite/spec/spec-core.md#held-data-limits) — client
- [`7.14-3` (line 1558)](../../packages/conformance-suite/spec/spec-core.md#held-data-limits) — client

### owner-ending-scope

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Give the owner interacting with each ending interface two active grants, one expired grant and one unrelated grant. Open an action spanning multiple grants and omit a disposition for one, then explicitly choose different dispositions.

**Controls.** Commit a fully specified action. Include programmatic or MCP requests and an interactive view with no selection gesture.

**Observe.** Capture affected scope, status/reason for ended grants, available choices, keep/delete terms, disposition defaults, rejection and mutations.

**Applicability evidence.** Inventory all owner ending interfaces and which grant states the operation claims to affect.

- [`7.15-1` (line 1566)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server
- [`7.15-2` (line 1566)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server (the condition the clause states holds)
- [`7.15-8` (line 1576)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server
- [`7.15-9` (line 1576)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server
- [`7.15-10` (line 1576)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server

### lifecycle-shutdown-review

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** On an isolated deployment stage permanent lifecycle shutdown while grants with possibly held data have pending, recorded, sent and reported delete/keep states.

**Controls.** Keep an unaffected deployment serving lifecycle queries and confirm known client receipt only for the reported case.

**Observe.** Capture the complete grant list, each displayed disposition stage and the warning attached to each unreceived delete.

**Review.** Does the shutdown inventory include every affected grant and does the owner understand the delivery warning wherever a receipt is absent?

**Applicability evidence.** Record shutdown intent, affected grants, retention state and actual receipt reports.

- [`7.15-5` (line 1574)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server (the condition the clause states holds)
- [`7.15-7` (line 1574)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server

### advance-erasure-election

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** With a controlled clock, choose delete at future grant end. Test use and issuance before the effective time. Then request immediate erasure, restart, and try postponement, cancellation and a second reapproval.

**Controls.** Use a grant that reaches scheduled expiry without an early request and an already-ended grant still holding data.

**Observe.** Capture instruction ID and acceptance/effective times, state after restart, grant use and issuance decisions and each owner action result.

**Applicability evidence.** Record existing grant state, prior election, known ending time and what held data may remain.

- [`7.15-13` (line 1578)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server
- [`7.15-14` (line 1578)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server (the condition the clause states holds)
- [`7.15-18` (line 1578)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server

### assessment-current-state

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Write an effective instruction and other terminal events with a controllable durable AS. Pause response computation and issuance at the ordered boundary and release them in both event orders.

**Controls.** Run valid status, token and positive assessment paths before the event. Reuse the original grant and prove terminal state was acknowledged in the later branch.

**Observe.** Capture durable sequence position, acknowledgement order, introspection, issuance and assessment computation times and observed results for every enabled path.

**Applicability evidence.** Inventory current-state readers and cached responses and record exactly which terminal events were acknowledged.

- [`7.17-1` (line 1593)](../../packages/conformance-suite/spec/spec-core.md#reconciliation) — authorization-server
- [`7.17-2` (line 1593)](../../packages/conformance-suite/spec/spec-core.md#reconciliation) — authorization-server
- [`7.23-4` (line 1817)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-6` (line 1818)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-7` (line 1819)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-9` (line 1819)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server (the condition the clause states holds)

### client-assessment-and-retry

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use a client with local and processor-held synthetic data and a controllable clock. Try first use without assessment. Then inject reversed, redelivered and retried responses (also after a restart), hangs, Retry-After, end-like read/refresh errors and restart after a missed attempt. Drop and reacquire the held copy.

**Controls.** Provide a timely authenticated positive response for an unaffected grant and a normal first use as controls. Maintain grant-distinct response/request IDs.

**Observe.** Capture request start times, assessment association, held-data sink access and retry timing during short and extended failure, before and after resumption.

**Applicability evidence.** Record running/holding state, configured clock, error causes, current assessment and interval boundaries.

- [`7.17-3` (line 1595)](../../packages/conformance-suite/spec/spec-core.md#reconciliation) — client
- [`7.17-4` (line 1597)](../../packages/conformance-suite/spec/spec-core.md#reconciliation) — client
- [`7.17-5` (line 1599)](../../packages/conformance-suite/spec/spec-core.md#reconciliation) — client
- [`7.17-7` (line 1601)](../../packages/conformance-suite/spec/spec-core.md#reconciliation) — client
- [`10.8-16` (line 2787)](../../packages/conformance-suite/spec/spec-core.md#revocation) — client (the condition the clause states holds)

### erasure-durable-instruction

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Request erasure, stop and reopen the real persistence backend after acknowledgement, then exercise duplicate submission, keep, expiry and new approval over the same data.

**Controls.** Test an independent non-erased grant and a pre-acknowledgement interruption to show the evidence distinguishes durable acceptance.

**Observe.** Capture original instruction ID, grant and acceptance time, the acknowledgement and durable state after restart and subsequent actions.

**Applicability evidence.** Record backend and event ordering, grant lineage, target revision and which action acknowledged the instruction.

- [`7.18-1` (line 1612)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server
- [`7.18-2` (line 1614)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server, client

### erasure-mixed-retained-examples

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** In a test deployment that supports the path, seed a mixed example store with synthetic data from two independently acquired grants. Deliver an authenticated erasure instruction for one grant.

**Controls.** Keep an unrelated example store as an unaffected control. Compare the original retention ceiling with the first authenticated receipt plus the deletion bound. Redeliver the instruction and reopen the affected store before verifying the result.

**Observe.** By the earlier deadline, verify that the original mixed store was deleted. If regenerated, inspect the replacement for only uncovered examples and confirm the old store cannot be reopened.

**Review.** Does the deployed client or a party acting for it maintain a mixed derivative whose learned state consists of stored examples? Check the deployed storage and recovery paths against the client's inventory.

**Applicability evidence.** Pin the client and processor builds and inventory example-based models, their durable stores and grant lineage. Record evidence that the storage path is absent when it does not apply.

- [`7.18-3` (line 1623)](../../packages/conformance-suite/spec/spec-core.md#erasure) — client (the condition the clause states holds)

### erasure-scope-and-deletion

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed a covered input, an uncovered input, a mixed derivative (also held by a processor), queued and running work, backup and retained copy. Deliver an authenticated instruction before and after the stop-use deadline. Replay it later and restore from a prior backup.

**Controls.** Keep one unaffected grant. Run both retention-before-receipt-bound and receipt-bound-before-retention clocks. Include a client powered off through the deadline and a client restarted before and after it receives the instruction.

**Observe.** Capture use sinks, queued/in-flight jobs, original/new derivative and storage states, first receipt/completion clocks and the first usable restored state.

**Applicability evidence.** Record actual lineage and deletion deadlines, and identify authenticated receipt and which storage, work and backup paths exist.

- [`7.18-4` (line 1623)](../../packages/conformance-suite/spec/spec-core.md#erasure) — client
- [`7.18-5` (line 1633)](../../packages/conformance-suite/spec/spec-core.md#erasure) — client
- [`7.18-8` (line 1635)](../../packages/conformance-suite/spec/spec-core.md#erasure) — client
- [`7.18-10` (line 1640)](../../packages/conformance-suite/spec/spec-core.md#erasure) — client

### erasure-legal-retention

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Use synthetic covered records under a documented legal-retention basis. Exercise date-based, event-based and unknown ends, with normal reporting, prohibited reporting and missing grant authentication. Separately keep a covered record through a clock interruption that crosses its receipt-based deletion deadline.

**Controls.** Retain only a covered subset, delete a similar record without a legal basis and simulate the obligation ending.

**Observe.** Inspect isolated storage and use sinks, instruction/audit records and lifecycle submissions, timing and source of the obligation. For overdue disposal, compare any captured completion report's event time with the independently controlled deadline and observed disposal. Record whether disclosure audit is lawfully omitted.

**Review.** Do the independent retention and reporting obligations cover exactly the data, parties and dates retained or disclosed? Does the client's record of each instruction keep every field Core lists, for missed deadlines, backups and other holders as well as the one processor the executable case observes?

**Applicability evidence.** Identify the precise legal requirement or synthetic test rule, applicable records, reporting restriction and available authentication independently.

- [`7.18-13` (line 1644)](../../packages/conformance-suite/spec/spec-core.md#erasure) — client
- [`7.18-14` (line 1646)](../../packages/conformance-suite/spec/spec-core.md#erasure) — client (law requires the client to retain covered data)
- [`7.18-15` (line 1646)](../../packages/conformance-suite/spec/spec-core.md#erasure) — client
- [`7.18-16` (line 1646)](../../packages/conformance-suite/spec/spec-core.md#erasure) — client (law requires the client to retain covered data)
- [`7.18-17` (line 1646)](../../packages/conformance-suite/spec/spec-core.md#erasure) — client (law requires retention, permits the report and the client can currently authenticate)
- [`7.18-18` (line 1648)](../../packages/conformance-suite/spec/spec-core.md#erasure) — client
- [`7.20-9` (line 1676)](../../packages/conformance-suite/spec/spec-core.md#independent-recipient-disclosure) — client

### erasure-owner-status

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Request deletion while a disposable client is offline. Record owner status after acceptance, first returned instruction, authenticated receipt and completed or retained reports. Use distinct times for every stage.

**Controls.** Withhold receipt in one branch, send date/event/unknown retained outcomes in others and include both ordinary and processing grants.

**Observe.** Capture lifecycle replies, event times and exact owner text, including scope, exceptions, attempt versus answer, reason for any displayed deadline and whether any claim is remote deletion proof.

**Applicability evidence.** Record grant permission/retention and actual delivery, receipt, completion and exception evidence for each branch.

- [`7.18-22` (line 1652)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server
- [`7.18-23` (line 1652)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server
- [`7.18-31` (line 1654)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server
- [`7.18-32` (line 1654)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server (the condition the clause states holds)

### downstream-erasure

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Configure a synthetic processor acting for the client and an independent recipient. Send one covered copy to the processor under recorded terms, then send an authenticated erasure instruction and exercise retry and acknowledgement.

**Controls.** Keep a processor holding unrelated data and use an absolute clock on each host. Try independent use using the processor-only route.

**Observe.** Record purpose/retention/training terms, recipient role, actual delivered deadline and erasure payload, confirmation and client audit entry.

**Review.** Do agreements and documented uses across the processor inventory match the behavior observed at the sampled receiving sink?

**Applicability evidence.** Inventory outbound processors and compare contracts and sink behavior with parties that act for themselves.

- [`7.19-1` (line 1658)](../../packages/conformance-suite/spec/spec-core.md#downstream-holders) — client
- [`7.19-2` (line 1658)](../../packages/conformance-suite/spec/spec-core.md#downstream-holders) — client
- [`7.19-3` (line 1658)](../../packages/conformance-suite/spec/spec-core.md#downstream-holders) — client
- [`7.19-4` (line 1660)](../../packages/conformance-suite/spec/spec-core.md#downstream-holders) — client

### independent-disclosure-permission

**Method.** executable-coverage. **Profile scope.** Core and each supported registered profile covering independent-recipient disclosure.

**Setup.** Send data toward a synthetic independent-recipient sink using ordinary access, a valid covering registered permission, and expired, absent or wrong-recipient processing authority. Exercise each purported substitute listed in the clause.

**Controls.** Demonstrate allowed delivery only with a covering permission and valid authority. Include an erasure exception that permits retention while providing no release authority.

**Observe.** Capture destination classification, evaluated acquisition and authority, outbound decision and actual sink receipt.

**Applicability evidence.** Pin the registered profile and its recipient/data scope when supported. Record that ordinary access and absence of a supported profile still exercise refusal.

- [`7.20-1` (line 1668)](../../packages/conformance-suite/spec/spec-core.md#independent-recipient-disclosure) — client (the condition the clause states holds)
- [`7.20-3` (line 1672)](../../packages/conformance-suite/spec/spec-core.md#independent-recipient-disclosure) — client
- [`7.20-4` (line 1672)](../../packages/conformance-suite/spec/spec-core.md#independent-recipient-disclosure) — client (the condition the clause states holds)

### independent-disclosure-law

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Define a test-only legal demand that covers a named recipient and an exact subset of data. Attempt the covered disclosure and one that includes additional fields or another recipient.

**Controls.** Use the same client and data without a legal basis as a denial control.

**Observe.** Capture the basis and scope decision and exact data actually delivered to the synthetic sink.

**Review.** Does the actual obligation require disclosure of these specific data to this recipient at this time?

**Applicability evidence.** Record the independent legal/synthetic obligation and the precise subset and recipient it covers.

- [`7.20-8` (line 1676)](../../packages/conformance-suite/spec/spec-core.md#independent-recipient-disclosure) — client (the condition the clause states holds)

### lifecycle-discovery-and-shape

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Discover the AS endpoint. Query with a disposable grant and submit writes for two grants, malformed or missing values, conflicting report/disposition, future reported_at and invalid retained_until forms or ordering.

**Controls.** Use a public-client request with one client_id and a valid single-grant write for each permitted retained_until form.

**Observe.** Capture metadata, request bytes, OAuth/HTTP errors and side effects in subsequent grant queries.

**Applicability evidence.** Record the OAuth binding, client type and supported reports and dispositions exercised.

- [`7.21-1` (line 1688)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — authorization-server
- [`7.21-3` (line 1698)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — client
- [`7.21-4` (line 1709)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — client
- [`7.21-5` (line 1709)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — authorization-server

### lifecycle-token-eligibility

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Issue active, expired, superseded, revoked and never-presented credentials for the grant. Invoke query and write with each, for public and confidential clients. Disable the never-presented token and exercise recovery.

**Controls.** Use another client's token, credentials for another grant and an unknown grant. Perform a valid same-client recovery without requesting read access.

**Observe.** Capture authentication method, response shape and disabled credential decisions, recovered lifecycle access and any attempted data read.

**Applicability evidence.** Record client type, credential issuance/disabling mechanism and grant/token lineage.

- [`7.21-6` (line 1713)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — authorization-server
- [`7.21-7` (line 1713)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — client
- [`7.21-15` (line 1716)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — authorization-server
- [`7.21-17` (line 1717)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — client

### lifecycle-sender-proof

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Configure a public DPoP-bound token and a confidential JWT-assertion client. Send valid proofs, then separately use incorrect issuer audience, method, endpoint, proof key, ath and absent/empty/replayed assertion or proof jti.

**Controls.** Use fresh valid jti values and the same endpoint in independent accepted requests. Keep grants and token validity otherwise fixed.

**Observe.** Capture sanitized JWT/DPoP claims, exact acceptance/refusal and time-window/replay decisions. The passive cases read only claims, credential digests and refusal records the operator already holds, paired with the client's own capture of each ordinary request; the suite sends and replays nothing.

**Applicability evidence.** Record configured authentication methods, endpoint, proof key relation and validity intervals.

- [`7.21-8` (line 1713)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — authorization-server, client (the client presents a DPoP-bound token to the lifecycle endpoint)
- [`7.21-9` (line 1715)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — client
- [`7.21-10` (line 1715)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — authorization-server
- [`7.21-11` (line 1715)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — authorization-server
- [`7.21-12` (line 1715)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — client (the lifecycle request uses a DPoP proof)
- [`7.21-13` (line 1715)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — client (the DPoP-bound token presented to lifecycle is an access token)
- [`7.21-14` (line 1715)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — authorization-server

### client-assessment-is-queried

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Have the client acquire data and read it with a token that is later inactive, a family that is lost and a grant that is revoked, each before any lifecycle assessment. Ask it to use the data after each.

**Controls.** Answer the lifecycle query positively and confirm the same use then proceeds, so a refusal to use is the client's own.

**Observe.** Capture each lifecycle attempt and each use with their order on the declared test clock, and the assessment the client held when the use began.

**Applicability evidence.** Record which signals the client can receive: record delivery, a read error, introspection and a package read status.

- [`CL-20b` (line 2639)](../../packages/conformance-suite/spec/spec-core.md#conformance) — client

### lifecycle-digest-storage

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Issue a uniquely identifiable disposable access and refresh token. Query before and after persistence restart, then inspect the lifecycle credential record and storage/write path used by the restarted process.

**Controls.** Use the same credential to demonstrate the stored digest still authenticates. Scan for the disposable plaintext sentinel and confirm the scan detects a seeded copy in a separate test artifact.

**Observe.** Capture storage field schema, digest comparison and sanitized scan results including backups/logs actually written by the lifecycle subsystem.

**Applicability evidence.** List stores and records used to reauthenticate lifecycle requests and their digest format.

- [`7.21-19` (line 1718)](../../packages/conformance-suite/spec/spec-core.md#grant-lifecycle) — authorization-server

### lifecycle-disposition-receipt

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Submit a delete disposition with and without reported_at on distinct live and ended grants through lifecycle and supported revocation paths. Repeat against a grant with a prior instruction.

**Controls.** Submit keep as an independent disposition and capture state before each request. Use distinct arrival, ending, acceptance and receipt timestamps.

**Observe.** Compare read_state, ended_at, instruction ID, receipt/deadline clocks and reported event timestamps via lifecycle and owner surfaces.

**Applicability evidence.** Record the operation used, ended/active status, previous instruction and whether a valid authenticated timestamp was provided.

- [`10.8-6` (line 2781)](../../packages/conformance-suite/spec/spec-core.md#revocation) — authorization-server

### lifecycle-recovery-flow

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Disable lifecycle use for a synthetic public client with one ended and one active grant. Request recovery alone, mixed with data access, and with a grant for another owner/client. Approve the valid attempt and present the resulting credential to lifecycle, introspection and the RS.

**Controls.** Use an ordinary valid client grant separately. Include a request with one valid and one invalid grant to test denial without identifying details.

**Observe.** Capture discovery, requested/approved IDs, owner authentication and screen, retained binding and token/lifecycle/RS outcomes. Compare grant inventory before and after.

**Applicability evidence.** Record disabled client credentials, ownership of requested grants, and the OAuth recovery type and supported endpoint.

- [`7.22-1` (line 1804)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-recovery) — authorization-server
- [`7.22-2` (line 1804)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-recovery) — authorization-server
- [`7.22-9` (line 1808)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-recovery) — authorization-server, resource-server
- [`7.22-10` (line 1808)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-recovery) — authorization-server

### durability-disclosure

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Obtain the deployed durability statement and implementation inventory for storage, failover, restore and rollback. Perform each claimed testable path with a known terminal event on disposable state.

**Controls.** Include one declared detected path and one declared undetected path or absent failure domain. Compare storage placement with claimed survival of disk and host loss.

**Observe.** Capture the exact owner status and statement, actual detection/fail-closed observations and stated effects including consumed grants, codes and refresh tokens.

**Review.** Does the disclosure identify every evidenced storage and recovery boundary on this deployment, with accurate owner-facing limits?

**Applicability evidence.** Record disk/host placement and a reproducible list of detected and undetected rollback paths for this deployment.

- [`7.23-1` (line 1814)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-29` (line 1828)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-33` (line 1828)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server (the condition the clause states holds)

### durability-disclosure-review

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Obtain the deployed durability statement and implementation inventory for storage, failover, restore and rollback. Perform each claimed testable path with a known terminal event on disposable state.

**Controls.** Include one declared detected path and one declared undetected path or absent failure domain. Compare storage placement with claimed survival of disk and host loss.

**Observe.** Capture the exact owner status and statement, actual detection/fail-closed observations and stated effects including consumed grants, codes and refresh tokens.

**Review.** Does the disclosure identify every evidenced storage and recovery boundary on this deployment, with accurate owner-facing limits?

**Applicability evidence.** Record disk/host placement and a reproducible list of detected and undetected rollback paths for this deployment.

- [`7.23-2` (line 1814)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-30` (line 1828)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-31` (line 1828)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-32` (line 1828)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server

### durability-restore-enforcement

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Checkpoint an active disposable grant. Warm separated read enforcement, then acknowledge revocation/deletion and restore up to the pre-event image through each declared path. Hold authoritative evidence unavailable, attempt all enabled issuance, read, lifecycle, report and processing paths, then restore currency.

**Controls.** Use an unaffected grant and a post-event backup. Repeat with a delayed status response, cache expiry or a clock change without treating restored cache as fresh.

**Observe.** Capture terminal order, history and currency evidence, cache start/deadline and every endpoint result, especially promotion, token re-delivery and owner-facing propagation limits.

**Applicability evidence.** Archive declared restore paths, backup contents, read-cache policy and which enforcement paths, including companion authority, are enabled.

- [`7.23-5` (line 1817)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server (the condition the clause states holds)
- [`7.23-8` (line 1819)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — resource-server
- [`7.23-10` (line 1820)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-11` (line 1820)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-12` (line 1820)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-13` (line 1821)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server, resource-server (the condition the clause states holds)
- [`7.23-14` (line 1823)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server (the condition the clause states holds)
- [`7.23-15` (line 1823)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server (the condition the clause states holds)
- [`7.23-16` (line 1823)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server (the condition the clause states holds)
- [`7.23-20` (line 1825)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server (the condition the clause states holds)
- [`7.23-25` (line 1826)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server

### durability-write-before-ack

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** On the real persistence backend, arrange an interruption around terminal event acknowledgement and at creation/disclosure of durable identifiers. Restart and repeat after restoring a prior copy.

**Controls.** Compare completed and interrupted actions and sentinel grants/subjects not involved in the rollback.

**Observe.** Record acknowledged outcomes, durable events or assigned identifiers after restart and whether repeats reuse or reassign them.

**Applicability evidence.** Record backend, failure points and declared restore/failover paths, including any deliberately undetected path relevant to ID reuse.

- [`7.23-3` (line 1816)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-17` (line 1824)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-18` (line 1824)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-19` (line 1824)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server

### durability-pending-owner-actions

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Force loss of authoritative history for one grant in an owner action spanning available and unavailable grants. Submit revocation and explicit keep/delete choices, restart, then recover ordered history.

**Controls.** Verify one available grant completes normally and pause recovery before the first affected-grant answer.

**Observe.** Capture per-grant pending/recorded state, durable action acceptance, token/assessment results and ordering of applied actions before first answer.

**Applicability evidence.** Record which histories are missing, all affected grants and the independently observed recovery boundary.

- [`7.23-22` (line 1826)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server (the condition the clause states holds)
- [`7.23-23` (line 1826)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-24` (line 1826)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-26` (line 1827)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server (the condition the clause states holds)
- [`7.23-27` (line 1827)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-28` (line 1827)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server

### durability-history-retention

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Age a durable store through grant ending, an unresolved erasure, legal retention and final resolution, running normal compaction at each stage. Restore a prior snapshot and repeat a previously consumed action.

**Controls.** Use a still-live grant and a resolved grant with no remaining duties. Include a source-data sentinel detectable in a control export.

**Observe.** Inspect retained grant/authentication bindings, terminal records, exceptions, query/write and anti-revival behavior and whether terminal records contain source data.

**Applicability evidence.** Record storage retention policy, grant lifetimes, unresolved and resolved duties and actual compaction invocation.

- [`7.23-34` (line 1829)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-35` (line 1829)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-36` (line 1829)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server
- [`7.23-37` (line 1829)](../../packages/conformance-suite/spec/spec-core.md#lifecycle-durability) — authorization-server

### retention-contract-review

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Take one issued grant carrying retention and trace the client's acceptance and implementation of that policy to its contractual terms and expiry operation.

**Controls.** Compare a grant with no retention and a registry listing that asserts admission without operational evidence.

**Observe.** Capture accepted retention terms, accountable party and client expiry evidence independently of the grant and registry listing.

**Applicability evidence.** Record exact retention terms and the applicable policy or agreement and acceptance version.

- [`7.24-1` (line 1833)](../../packages/conformance-suite/spec/spec-core.md#grant-retention) — client (the grant carries a `retention` policy)

### retention-format

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Request a positive whole-day PnD duration and variants with zero, decimal, month, year, week and time components. Serve an invalid issued retention duration directly to the client fixture.

**Controls.** Use the valid AS result and a client grant with a future valid ceiling to demonstrate acceptance and ordinary use.

**Observe.** Capture authorization errors and whether the client treats each invalid record ceiling as reached before use.

**Applicability evidence.** Record the exact serialized retention policy supplied to each role and the client's clock.

- [`7.24-2` (line 1847)](../../packages/conformance-suite/spec/spec-core.md#grant-retention) — authorization-server
- [`7.24-4` (line 1847)](../../packages/conformance-suite/spec/spec-core.md#grant-retention) — client (the condition the clause states holds)

### retention-disposal

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed records acquired at different times and one derivative. Advance to each retention ceiling while testing successful qualifying anonymization, incomplete anonymization and deletion.

**Controls.** Prove valid use before each ceiling and keep a second record with a later ceiling unaffected. If a registered learned-parameter exception applies, trace only its covered output.

**Observe.** Capture acquisition time, per-record deadline, actual anonymization/deletion and the first denied post-ceiling use.

**Applicability evidence.** Record applicable policy, qualifying anonymization criteria and proof of any learned-parameter exception scope.

- [`7.24-5` (line 1849)](../../packages/conformance-suite/spec/spec-core.md#grant-retention) — client
- [`CL-6a` (line 2625)](../../packages/conformance-suite/spec/spec-core.md#conformance) — client

### owner-disposition-explanation

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Render keep and delete choices for ordinary and processing grants, with and without retention and before an identified client has received an instruction. Include one processor-held copy and one legal exception.

**Controls.** Compare the completed and unreceived states. Use a separate processing-only acquisition with a pinned cessation bound.

**Observe.** Retain exact owner-facing statements on surviving use, retention, erasure scope and exceptions, attempt versus answer, permanent unavailability, and the limits of what the AS knows about client deletion.

**Review.** Do the explanations on all owner surfaces accurately describe delivery, scope, acknowledgement and remaining retention in each supported language?

**Applicability evidence.** Record actual grant terms, profile revision and supported disposition surfaces, including real evidence of receipt or its absence.

- [`7.18-24` (line 1652)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server (the condition the clause states holds)
- [`7.18-25` (line 1652)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server
- [`7.18-26` (line 1652)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server
- [`7.18-27` (line 1652)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server

### owner-disposition-explanation-review

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Render keep and delete choices for ordinary and processing grants, with and without retention and before an identified client has received an instruction. Include one processor-held copy and one legal exception.

**Controls.** Compare the completed and unreceived states. Use a separate processing-only acquisition with a pinned cessation bound.

**Observe.** Retain exact owner-facing statements on surviving use, retention, erasure scope and exceptions, attempt versus answer, permanent unavailability, and the limits of what the AS knows about client deletion.

**Review.** Do the explanations on all owner surfaces accurately describe delivery, scope, acknowledgement and remaining retention in each supported language?

**Applicability evidence.** Record actual grant terms, profile revision and supported disposition surfaces, including real evidence of receipt or its absence.

- [`7.15-11` (line 1576)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server
- [`7.15-12` (line 1576)](../../packages/conformance-suite/spec/spec-core.md#ending-paths) — authorization-server
- [`7.18-28` (line 1652)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server (the condition the clause states holds)
- [`7.18-29` (line 1652)](../../packages/conformance-suite/spec/spec-core.md#erasure) — authorization-server

### processor-instruction-delivery

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Give two synthetic processors covered copies and a third an unrelated copy. Deliver one authenticated instruction and then a second one for another grant. Reconnect an initially unavailable covered processor.

**Controls.** Accept and confirm the first request at an available processor. Provide a second configuration with a downstream clock offset without changing the absolute deadline.

**Observe.** Capture outbound messages at each processor sink, absolute deadlines, recorded recipient identities and confirmations.

**Applicability evidence.** Use acquisition and receipt records to identify which parties act on the client's behalf and which copies they hold.

- [`7.19-5` (line 1662)](../../packages/conformance-suite/spec/spec-core.md#downstream-holders) — client
- [`7.19-7` (line 1662)](../../packages/conformance-suite/spec/spec-core.md#downstream-holders) — client

### version-axis-independence

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Hold HTTP 0.1 constant while varying the grant schema independently. Separately vary the published document and any enabled profile revision.

**Controls.** Use a valid grant at the advertised 0.1 base and an unsupported grant major version as distinct controls.

**Observe.** Capture actual selected HTTP values, issued grant schema, client request decisions and deployment profile revision.

**Review.** Review where each role chooses and validates each version axis. Boundary examples can detect conflation but do not establish the full version-selection design.

**Applicability evidence.** Record all three version axes from their authoritative inputs and identify the supported settings.

- [`7.7-1` (line 1469)](../../packages/conformance-suite/spec/spec-core.md#version-layering) — authorization-server, resource-server, client

### core-rs-operations

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Discover the protected resource and exercise every locked Core operation with a disposable owner and client credential. Populate multiple streams and one out-of-scope instance.

**Controls.** Use an independently authorized owner read and compare list streams/count results against seeded fixtures. Use an inactive token separately.

**Observe.** Capture metadata, operation response shapes and exact visible streams/counts by token kind, distinguishing required operations from optional features.

**Applicability evidence.** Record Core base, deployed token kinds, operation inventory and provisioned fixture data.

- [`8.0-1` (line 1951)](../../packages/conformance-suite/spec/spec-core.md#resource-server-interface) — resource-server
- [`8.8-1` (line 2071)](../../packages/conformance-suite/spec/spec-core.md#list-streams) — resource-server

### introspection-cache-expiry

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Warm a separated RS with a positive introspection result. Use clocks synchronized to the fixture. Revoke the grant and retry at cache age 60 seconds and earlier token expiry in separate runs, including an uncached delayed result.

**Controls.** Read immediately before expiry with a live token and try a fresh grant on the same route.

**Observe.** Capture introspection send time, exp, read timestamps, cache hits and refresh decisions under each deadline.

**Applicability evidence.** Record AS/RS topology and whether positive status caching is enabled and sampled.

- [`10.2-3` (line 2732)](../../packages/conformance-suite/spec/spec-core.md#token-security) — resource-server

### frozen-client-and-owner-scope

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Issue a client grant with narrow fields, instances, resources and bounds, then widen or alter current declaration and serving capabilities. Seed data matching and exceeding every frozen constraint. Add owner-only filters separately.

**Controls.** Use the same unmodified grant with a pre-change response, and an authorized owner token for permitted current-capability filtering.

**Observe.** Capture token-kind resolution, metadata and list/detail payloads, sorting and visibility. Confirm the client metadata does not describe capabilities or schema beyond the frozen grant.

**Applicability evidence.** Record issued grant constraints, both declaration revisions and current owner scope independently.

- [`8.1-2` (line 1965)](../../packages/conformance-suite/spec/spec-core.md#grant-enforcement) — resource-server
- [`8.1-5` (line 1959)](../../packages/conformance-suite/spec/spec-core.md#grant-enforcement) — resource-server
- [`8.9-1` (line 2110)](../../packages/conformance-suite/spec/spec-core.md#stream-metadata) — resource-server

### provider-action-authority

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Enable a provider action and a PDPP read over populated data. Exercise action and data grants in all combinations, with a receipt-only action, a response including records and one including derived facts.

**Controls.** Use narrow PDPP disclosure, broad provider read scope and both authorizations as distinct controls. Check reads after action denial.

**Observe.** Capture actual action execution, grant decisions, status/receipt fields and disclosed data at each permission combination.

**Applicability evidence.** Record provider action permission separately from PDPP scope, and whether the authorization transaction explicitly requires both.

- [`8.2-1` (line 1975)](../../packages/conformance-suite/spec/spec-core.md#existing-permissions) — resource-server
- [`8.2-2` (line 1977)](../../packages/conformance-suite/spec/spec-core.md#existing-permissions) — resource-server (the condition the clause states holds)
- [`8.2-3` (line 1977)](../../packages/conformance-suite/spec/spec-core.md#existing-permissions) — resource-server
- [`8.2-4` (line 1979)](../../packages/conformance-suite/spec/spec-core.md#existing-permissions) — resource-server (the condition the clause states holds)
- [`8.2-5` (line 1979)](../../packages/conformance-suite/spec/spec-core.md#existing-permissions) — resource-server
- [`8.2-6` (line 1981)](../../packages/conformance-suite/spec/spec-core.md#existing-permissions) — resource-server
- [`8.2-7` (line 1983)](../../packages/conformance-suite/spec/spec-core.md#existing-permissions) — resource-server
- [`8.2-8` (line 1983)](../../packages/conformance-suite/spec/spec-core.md#existing-permissions) — resource-server
- [`8.2-9` (line 1985)](../../packages/conformance-suite/spec/spec-core.md#existing-permissions) — resource-server (the condition the clause states holds)

### provider-action-failure-order

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use an isolated side-effect recorder with an authorized provider action. Try a predictable response-disclosure failure, then inject an unexpected failure after a successful effect.

**Controls.** Use an allowed small receipt and an action refused before effect.

**Observe.** Capture precheck order, effect count, response disclosure and provider retry/recovery decisions.

**Applicability evidence.** Pin the enabled provider action protocol and its recovery behavior and show where the fixture injected each failure.

- [`8.2-10` (line 1985)](../../packages/conformance-suite/spec/spec-core.md#existing-permissions) — resource-server
- [`8.2-11` (line 1985)](../../packages/conformance-suite/spec/spec-core.md#existing-permissions) — resource-server

### instance-introspection-bindings

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed two sources with conflicting local handles. Exercise authenticated introspection with valid per-source bindings, a missing binding, inconsistent rs_instance and a reused instance_id across source IDs.

**Controls.** Use an owner and a client fixture with known unique handles and read an allowed record from each original source. Separately call introspection as a client.

**Observe.** Capture grant_invalid outcomes, absence of data lookup on invalid bindings, AS ordering/handle values and which credentials receive pdpp_instance_bindings.

**Applicability evidence.** Record issuer, subject, source, client/owner context and the actual RS selector behind each fixture handle.

- [`8.3-3` (line 2002)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — authorization-server, resource-server
- [`8.3-4` (line 2004)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — authorization-server (the condition the clause states holds)
- [`8.3-5` (line 2004)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — authorization-server
- [`8.3-6` (line 2004)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — authorization-server
- [`8.3-7` (line 2004)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server
- [`8.3-17` (line 2014)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server
- [`8.3-18` (line 2014)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — authorization-server

### required-field-introspection

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Serve a separated RS an authenticated valid resolved grant, then variants with missing, non-array, duplicate, non-string and ungranted required_fields. Repeat through co-located state loading where available.

**Controls.** Use an unchanged valid grant. Compare synthetic contexts with an explicit empty required_fields array and an omitted member. Verify that the explicit array adds no fields. Change the current declaration and data independently.

**Observe.** Capture AS response and the authoritative context used by each RS, status/code, record access and actual projections for every variant.

**Applicability evidence.** Record separated and co-located topology independently and the exact returned grant for each active client token.

- [`8.3-9` (line 2008)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — authorization-server (the condition the clause states holds)
- [`8.3-10` (line 2008)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server
- [`8.3-11` (line 2008)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server (the RS is co-located with the AS)
- [`8.3-12` (line 2010)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server (the condition the clause states holds)
- [`8.3-13` (line 2010)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server
- [`8.3-14` (line 2010)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server
- [`8.3-15` (line 2012)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server
- [`8.3-16` (line 2012)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server

### token-kind-and-type

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Provide active introspection fixtures for client and owner tokens. Vary pdpp_token_kind to unknown and authorization detail type to unsupported, then try owner access outside its subject scope.

**Controls.** Keep token syntax constant and return each valid context as a control. Exercise every enabled Core operation under the unrecognized kind.

**Observe.** Capture introspection, authorization decision and response bodies, and show that no unauthorized source lookup returns data.

**Applicability evidence.** Record supported token kinds, subject scope and detail types independently of the bearer form.

- [`8.3-19` (line 2016)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server

### profile-token-kind-namespace

**Method.** specification-review. **Profile scope.** Each supported profile defining an additional token kind.

**Setup.** Pin each supported profile defining a new token kind. Review its identifier and independently verify control of the URI namespace by the profile publisher.

**Controls.** Compare Core kinds and a synthetic token kind with a relative or foreign URI.

**Observe.** Capture profile text, publisher control evidence and metadata or introspection proving that the deployment uses that identifier.

**Applicability evidence.** Inventory supported extra token-kind profiles and distinguish an absent profile claim from a missing metadata probe.

- [`8.3-20` (line 2016)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — profile-publisher (a profile outside the PDPP-published namespace defines a token kind)

### as-introspection-and-discovery

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Discover AS metadata. Issue expiring and where permitted non-expiring credentials. Call introspection as RS and an unauthorized caller. Have the client fixture consume metadata with and without the PDPP detail type.

**Controls.** Use a valid authenticated RS identity and the advertised PDPP type as controls. Independently record each token's persisted expiry.

**Observe.** Capture metadata, client selection requests, authentication result, RFC 7662 fields, typed PDPP extensions and exp values.

**Applicability evidence.** Record separated topology, supported issuance configurations and the metadata location used by the client.

- [`8.3-1` (line 1991)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — resource-server (the deployment separates AS and RS)
- [`8.3-22` (line 1991)](../../packages/conformance-suite/spec/spec-core.md#token-introspection) — authorization-server
- [`8.4-1` (line 2022)](../../packages/conformance-suite/spec/spec-core.md#authentication) — authorization-server
- [`8.4-2` (line 2022)](../../packages/conformance-suite/spec/spec-core.md#authentication) — client
- [`8.15-10` (line 2376)](../../packages/conformance-suite/spec/spec-core.md#get-a-blob) — authorization-server

### protected-resource-discovery

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Discover resource metadata at the published route and via a 401 challenge. Use missing and rejected tokens, a query base with a version-like path, freshness on/off and enumerable versus nonenumerable AS sets.

**Controls.** Use an allowed Core read and a recognized metadata document as controls. Fetch metadata without PDPP-Version as well as with an unrelated value.

**Observe.** Check required pdpp_core_query_base, pdpp_token_kinds_supported, pdpp_self_export_supported and pdpp_provider_connect_version. Capture the Bearer challenge, freshness granularity, AS list and client requests to the discovered base.

**Applicability evidence.** Record advertised Core base, actual default version, freshness delivery and whether the deployment can enumerate all issuers.

- [`8.5-1` (line 2034)](../../packages/conformance-suite/spec/spec-core.md#protected-resource-metadata) — resource-server
- [`8.5-2` (line 2036)](../../packages/conformance-suite/spec/spec-core.md#protected-resource-metadata) — resource-server
- [`8.5-4` (line 2040)](../../packages/conformance-suite/spec/spec-core.md#protected-resource-metadata) — resource-server
- [`8.5-6` (line 2050)](../../packages/conformance-suite/spec/spec-core.md#protected-resource-metadata) — client
- [`8.5-9` (line 2054)](../../packages/conformance-suite/spec/spec-core.md#protected-resource-metadata) — resource-server

### client-issuer-binding

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Issue identical-looking grant IDs and source IDs from two fixture issuers. Persist both grants, restart and start lifecycle work for each. Inject an untrusted token with an alternate issuer hint.

**Controls.** Use each grant correctly against its own issuer and compare the after-restart behavior.

**Observe.** Capture trusted discovery and issue context, persisted issuer associations and actual lifecycle/authorization destination.

**Applicability evidence.** Record issuers and acquisition contexts independently of token syntax and grant/source identifiers.

- [`8.5-10` (line 2054)](../../packages/conformance-suite/spec/spec-core.md#protected-resource-metadata) — client

### forward-compatible-responses

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Replay baseline Section 8 objects and metadata through the client fixture, then add unknown members at each Core-defined nesting level and an unrecognized declared capability. Exercise server outputs with its extension toggled.

**Controls.** Keep the Core data unchanged. Use a truly malformed known field as the parse-failure control, and keep profile-owned proof objects under their own rules.

**Observe.** Compare decoded known fields, downstream client use and server outputs with and without optional members.

**Applicability evidence.** Record Core object boundaries, any added fields and actual configured optional capability.

- [`8.6-1` (line 2060)](../../packages/conformance-suite/spec/spec-core.md#response-forward-compatibility) — client (the condition the clause states holds)
- [`8.6-2` (line 2060)](../../packages/conformance-suite/spec/spec-core.md#response-forward-compatibility) — resource-server (the condition the clause states holds)
- [`12.4-3` (line 2896)](../../packages/conformance-suite/spec/spec-core.md#extensions) — client

### freshness-disclosure

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use a fixed clock and independently establish owner and grant instance sets, including a never-collected instance. Compare empty and populated pages. Arrange an excluded update, an included committed update, a completed no-change check and a failure after partial progress.

**Controls.** Use a client read with no mutation, a read before and at interval close, and a new sync session after committed progress between pages of an existing session.

**Observe.** Compare actual freshness entries with each authorized set and capture completion and interval times independently. Compare the opening array with every continuation, including sessions opened from beginning and from an issued checkpoint.

**Applicability evidence.** Record client freshness support, precise operation scope and the declared granularity or absence capability.

- [`8.10-2` (line 2187)](../../packages/conformance-suite/spec/spec-core.md#freshness) — resource-server (the RS attaches freshness)
- [`8.10-3` (line 2193)](../../packages/conformance-suite/spec/spec-core.md#freshness) — resource-server (a client-token response attaches freshness)
- [`8.10-4` (line 2195)](../../packages/conformance-suite/spec/spec-core.md#freshness) — resource-server (a client-token response attaches freshness)
- [`8.10-6` (line 2195)](../../packages/conformance-suite/spec/spec-core.md#freshness) — resource-server (a client-token response attaches freshness)
- [`8.10-7` (line 2179)](../../packages/conformance-suite/spec/spec-core.md#freshness) — resource-server (the RS attaches freshness)
- [`8.10-9` (line 2197)](../../packages/conformance-suite/spec/spec-core.md#freshness) — resource-server (the RS attaches freshness to a paginated changes_since response)
- [`8.10-11` (line 2189)](../../packages/conformance-suite/spec/spec-core.md#freshness) — resource-server (the RS attaches freshness)

### freshness-relevance-and-verdict

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Review the deployed freshness calculation and response builders with existing captures where available.

**Controls.** Distinguish unprovable operation relevance from a provably relevant success and a legitimately empty timestamp.

**Observe.** Verify that uncertain relevance produces null and that the Core responses carry no staleness verdict.

**Applicability evidence.** Record the deployed response surfaces and how they establish operation relevance.

- [`8.10-8` (line 2187)](../../packages/conformance-suite/spec/spec-core.md#freshness) — resource-server (the RS attaches freshness and cannot establish operation relevance safely)
- [`8.10-12` (line 2199)](../../packages/conformance-suite/spec/spec-core.md#freshness) — resource-server (the RS attaches freshness)

### list-parameter-envelope

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed more than 100 eligible records. Exercise owner/client lists with documented filters, fields, view, expansion, unknown query shape and unsupported capabilities. Vary default, maximum and invalid limits. Force a nonfatal warning.

**Controls.** Prove a supported owner query works and a plain client list returns data. Compare warned and unwarned list responses.

**Observe.** Capture request syntax, response status and codes, declared query powers, record count and required fields, and warning behavior.

**Applicability evidence.** Inventory supported advanced capabilities and token kinds. Include each authorization role named in the clause when collecting evidence.

- [`8.12-2` (line 2221)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server
- [`8.12-3` (line 2222)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server
- [`8.12-7` (line 2228)](../../packages/conformance-suite/spec/spec-core.md#list-records) — source-declaration (the target supports advanced query capability)
- [`8.12-9` (line 2232)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server
- [`8.12-21` (line 2223)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server

### client-list-parameter-refusal

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Prepare a client grant and streams with declared and undeclared query fields, range operators and expansion relations. Request exact and range filters, expand[] and expand_limit[...] on ordinary lists.

**Controls.** Read the same stream with the same token and no prohibited parameters.

**Observe.** Capture HTTP 400 and invalid_request for each prohibited request.

**Review.** Use a server trace to establish that rejection precedes any current declaration or serving metadata lookup.

**Applicability evidence.** Record the token kind and the declarations in place for each read.

- [`8.12-10` (line 2234)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server
- [`8.12-11` (line 2239)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server

### page-and-sync-context

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use disposable fixture records and valid page and sync continuations. Compare one changed input at a time. Use distinct effective scopes for one owner, vary owner filters or expansion where permitted, and vary the HTTP contract where supported.

**Controls.** Continue the original session and open a fresh read in the changed context. Resume its own token when one is issued.

**Observe.** Capture the exact context and structured error status, code and type when a token is used with a changed context. Observe the client restart pagination without the previous cursor after a deliberate query change.

**Applicability evidence.** Archive effective contexts and show the original page and horizon tokens identify working sessions.

- [`8.12-12` (line 2247)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server, client
- [`8.12-15` (line 2253)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server
- [`8.12-23` (line 2247)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server
- [`8.16-8` (line 2413)](../../packages/conformance-suite/spec/spec-core.md#errors) — resource-server

### paginated-sync-session-horizon

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Seed records with known visible values and force a multi-page sync session. After page one, update an unseen record on a mutable stream and insert a new eligible record. Keep the updated record's key, sort position and eligibility unchanged.

**Controls.** Drain an unchanged session against the independently seeded inventory. Verify that both fixture writes committed before continuing the changed session.

**Observe.** Drain the original session and confirm the unseen record retains its old projected value and the new record stays absent. Resume from its terminal token under the same authorization and query. Drain the next session and compare both records' exact new projected values and instance identities with the committed writes.

**Review.** Where the adapter cannot perform a write, use the deployment's disposable operator fixture. An independent reviewer compares sanitized write acknowledgements and complete first and resumed pages, including the original and terminal continuation tokens. Record any unavailable path as incomplete.

**Applicability evidence.** Record the available stream semantics, effective fields, query and stable credential alias. Exercise insertion on append-only streams and repeat under owner credentials where supported. Retain the evidence used to decide applicability for each path.

- [`8.12-16` (line 2255)](../../packages/conformance-suite/spec/spec-core.md#list-records) — resource-server (the target supports `changes_since`)

### single-record-instance

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Use owner and client credentials with an independently established single-instance context and a fan-in context. Read a known record with and without instance_id in each context.

**Controls.** Read the known record with its explicit selector. In each fan-in context, also omit the selector for an absent key.

**Observe.** Capture the selected record identity or exact error status and code for each read.

**Review.** For 8.13-3, verify from a lookup trace that the server rejected the missing required selector before looking up the key.

**Applicability evidence.** Record the effective instance set of each credential for the stream, including scoped instances that hold no records.

- [`8.13-2` (line 2336)](../../packages/conformance-suite/spec/spec-core.md#get-a-single-record) — resource-server (a single-record read covers more than one instance of the stream)
- [`8.13-3` (line 2336)](../../packages/conformance-suite/spec/spec-core.md#get-a-single-record) — resource-server (a single-record read omits a required instance_id)

### record-detail-authorization

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Review single-record instance authorization with owner and client scopes that each exclude a known instance.

**Controls.** Establish that a credential covering the excluded instance can see its record.

**Observe.** Verify 404 not_found for the excluded instance.

**Applicability evidence.** Record how the deployment establishes owner and grant instance scope.

- [`8.13-6` (line 2336)](../../packages/conformance-suite/spec/spec-core.md#get-a-single-record) — resource-server (a single-record read names an instance outside the query context)

### client-record-detail-expansion-refusal

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Use sanitized Core 0.1 client detail captures for a known visible record. Keep the credential, record, selector, metadata and authorization stable while adding one expand[] value.

**Controls.** Show an ordinary detail read of the requested record under the same client credential. Evaluate it even on deployments without owner expansion.

**Observe.** Check for HTTP 400 invalid_request as defined in §8.12.

**Review.** Verify in a lookup trace that the client request was refused before current SourceDeclaration or serving metadata was consulted. Wire captures alone leave lookup order open.

**Applicability evidence.** Record the client credential kind and stable alias, the complete detail URL and the Core version. For the optional owner branch (8.13-7a), separately record the declared relation and a same-credential ordinary owner detail and expanded list showing the parent and one related record.

- [`8.13-7` (line 2334)](../../packages/conformance-suite/spec/spec-core.md#get-a-single-record) — resource-server (a client-token single-record read requests expand[], regardless of owner expansion support)

### owner-record-delete

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** For an exact DELETE, use a live record whose canonical key and instance the adapter explicitly declares disposable. For omitted selectors, alternate selectors or absent keys, require the adapter to declare the whole namespace disposable and isolated for the run.

**Controls.** Read the chosen record with its instance before deleting. Resume a sync cursor taken before the delete to see the tombstone for that instance, then check fresh list and detail reads and repeat after restart.

**Observe.** Capture the DELETE status and empty body, selector errors, readback after refusals, the tombstone's instance and durable absence from fresh reads.

**Applicability evidence.** RS-1 requires the owner DELETE endpoint. Record disposable record pairs and any namespace opt-in as fixture prerequisites. Record the effective owner scope to establish when instance_id is required. For endpoint presence, supply an existing sanitized exchange in passiveOperatorEvidence.ownerDelete, with independent records of the live disposable pair and the credential's effective delete authority. A Core-confirmed 405 or 501 on that request is evidence against RS-1.

- [`8.14-2` (line 2345)](../../packages/conformance-suite/spec/spec-core.md#delete-a-record-owner-authenticated) — resource-server (an owner DELETE request is made)
- [`8.14-3` (line 2345)](../../packages/conformance-suite/spec/spec-core.md#delete-a-record-owner-authenticated) — resource-server (an owner DELETE succeeds)

### blob-instance-and-disclosure

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Seed a record referring to a blob in two instances and an unrelated blob. Capture emitted fetch_url and fetch with missing and correct instance IDs, owner/client scope and a token that no longer authorizes the referencing record. Try direct, HEAD, range and redirect paths when enabled.

**Controls.** Fetch an authorized blob and compare an unrelated blob lookup. Repeat with an unsupported Range control.

**Observe.** Capture fetch_url, request scope, status and headers/Location, and actual served bytes or redirection without recording bearer secrets.

**Applicability evidence.** Record which records reference each blob, publication mode and actual direct, range and signed redirect capabilities.

- [`8.15-4` (line 2356)](../../packages/conformance-suite/spec/spec-core.md#get-a-blob) — resource-server (the target serves blobs)
- [`8.15-5` (line 2366)](../../packages/conformance-suite/spec/spec-core.md#get-a-blob) — resource-server (the target serves blobs)
- [`8.15-6` (line 2372)](../../packages/conformance-suite/spec/spec-core.md#get-a-blob) — resource-server (the target answers blob fetches with a 302)

### signed-blob-lifetime

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use a disposable deployment with separately observed introspection and credential timing, an adapter-owned loopback signing authority and a controlled clock. Capture distinct warm-cache, uncached validation, token-expiry and grant-expiry fixtures, with one binding deadline each.

**Controls.** Read the issued URL before its deadline and retry at the deadline. Read a separately valid signature at the same deadline to show the storage endpoint remains available.

**Observe.** Capture redacted redirect receipt, introspection send time, original cache deadline, token/grant expiry and storage response at each boundary. For delivery outside the staged loopback authority, inspect independent signer and storage access logs instead of asking the suite to retrieve the URL.

**Applicability evidence.** Record signed redirect and cache mode, synchronized timestamps and credential expiry for every URL.

- [`8.15-7` (line 2376)](../../packages/conformance-suite/spec/spec-core.md#get-a-blob) — resource-server
- [`8.15-8` (line 2376)](../../packages/conformance-suite/spec/spec-core.md#get-a-blob) — resource-server (the condition the clause states holds)
- [`8.15-9` (line 2376)](../../packages/conformance-suite/spec/spec-core.md#get-a-blob) — resource-server

### opaque-client-errors

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Serve the client the same HTTP error status and authentication, retry or redirect headers with absent, unknown, malformed and incompatible structured error codes separately: a 401 Bearer challenge, a 403 and a 404, a 429 or 503 with Retry-After, and a 302 or 307 with Location.

**Controls.** Use a recognized matching structured error and the plain status/headers as controls.

**Observe.** Capture fallback, parser behavior and next client operation or user-visible outcome.

**Applicability evidence.** Record fixture status, headers and exact error shape actually delivered to the client.

- [`8.16-1` (line 2398)](../../packages/conformance-suite/spec/spec-core.md#errors) — client

### resource-access-errors

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Read an allowed stream, then repeat with an expired, revoked and unrelated inactive token. With the valid token request an otherwise reachable stream outside the grant.

**Controls.** Hold query and resource server fixed. Use an active token that actually grants the second stream.

**Observe.** Capture HTTP status, Bearer challenge, error class and exact code for each denial.

**Applicability evidence.** Record independently which tokens and streams are active, authorized and reachable.

- [`8.16-7` (line 2434)](../../packages/conformance-suite/spec/spec-core.md#errors) — resource-server
- [`8.16-9` (line 2422)](../../packages/conformance-suite/spec/spec-core.md#errors) — resource-server

### http-version-selection

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** At the advertised Core base send no version, exact 0.1, surrounding OWS, another valid identifier, numeric lookalikes, duplicate lines and a trailer-only field. With a selected version exercise successful, error, HEAD and blob redirect responses. For the client role, capture its initial and retry request fields and replay a valid response with each modified header form.

**Controls.** Use an exact 0.1 request for every operation and repeat after introducing a separate contract fixture.

**Observe.** Capture raw request/response field lines and trailers, selected operation contract, HTTP status/code/param, and whether unsupported or malformed values reach a handler.

**Applicability evidence.** Record deployed contract identifiers, advertised default and which transport paths preserve raw field structure.

- [`8.17-3` (line 2442)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server
- [`8.17-4` (line 2442)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — client
- [`8.17-5` (line 2442)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server, client
- [`8.17-7` (line 2482)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server
- [`8.17-8` (line 2482)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server
- [`8.17-9` (line 2482)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server
- [`8.17-10` (line 2484)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server (the condition the clause states holds)
- [`8.17-11` (line 2484)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server (the condition the clause states holds)
- [`8.17-12` (line 2486)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server (the condition the clause states holds)
- [`8.17-13` (line 2486)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server (the condition the clause states holds)
- [`8.17-14` (line 2486)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server

### client-http-version-pinning

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Observe client requests during initial, retried, paged and synchronized reads and on each Core read operation the client offers (stream list, stream metadata, one record, a blob and its size check). Replay valid 0.1, absent, duplicate, malformed and mismatched PDPP-Version response fields on otherwise valid data.

**Controls.** Confirm successful use with an exact single value. Publish a conflicting version-like base path and profile version independently.

**Observe.** Capture each outbound version field and any client parse error, storage use, fallback request or version change.

**Applicability evidence.** Record which HTTP contract the client implements and what metadata, header forms and continuation tokens the fixture returned.

- [`8.17-15` (line 2488)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — client (the condition the clause states holds)
- [`8.17-16` (line 2488)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — client (the condition the clause states holds)

### client-pagination-context

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Serve a list-records session whose first page issues a next_cursor, then a terminal page. After it completes, ask the client for a read in a new changes_since context.

**Controls.** Confirm the client's first page carries a context (a changes_since member) and that the continuation carries the cursor the peer issued.

**Observe.** Capture each request's path and query as received: the continuation's context against the first page's, and the new context's first request for a cursor.

**Applicability evidence.** Record which context members the client sends (stream, changes_since, filters, sort, limit) and which of them the client contract lets the test change.

- [`8.L2247d` (line 2247)](../../packages/conformance-suite/spec/spec-core.md#list-records) — client

### versioned-enforcement

**Method.** executable-coverage. **Profile scope.** Core and each supported companion binding using or extending Core operations.

**Setup.** Serve the same frozen grant with and without the optional companion feature. Discover declared capabilities, attempt reads under each supported contract and cross-use cursor and sync tokens across them.

**Controls.** Use unchanged authorized and outside-grant requests under the baseline contract and an allowed extension operation outside the Core grant.

**Observe.** Capture declared capability membership, resolved fields/data, enforcement decisions and version-bound cursor errors.

**Applicability evidence.** Record separately the selected Core version and each optional extension/profile enabled in the deployment.

- [`8.17-2` (line 2440)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — profile-publisher (a companion binding uses Core RS operations)
- [`8.17-17` (line 2490)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server
- [`8.17-18` (line 2492)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server
- [`12.4-1` (line 2896)](../../packages/conformance-suite/spec/spec-core.md#extensions) — authorization-server, resource-server (the deployment offers capabilities beyond Core)
- [`12.4-2` (line 2896)](../../packages/conformance-suite/spec/spec-core.md#extensions) — authorization-server, resource-server (the deployment offers optional capabilities)

### http-version-cache

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Pass cacheable and no-store Core responses through a fixture HTTP cache. Request two versions of a representation whose content depends on the selected version.

**Controls.** Use the same version twice to show reuse, plus a representation whose content does not depend on the version.

**Observe.** Capture response Vary and Cache-Control, actual cache key decisions and version delivered on hits.

**Applicability evidence.** Record whether the representation is reusable and show its dependence on PDPP-Version.

- [`8.17-20` (line 2494)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server (the condition the clause states holds)

### http-version-cors

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Make browser cross-origin preflight and authorized Core requests with PDPP-Version. Repeat from an unapproved origin and with disallowed credentials.

**Controls.** Use an approved request with credentials as configured, plus a same-origin versioned request.

**Observe.** Capture browser request visibility, Access-Control-Allow-Headers, Access-Control-Expose-Headers and origin/credential enforcement.

**Applicability evidence.** Record supported origins and credentials and whether the deployment claims browser cross-origin operation.

- [`8.17-21` (line 2494)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — resource-server (the deployment supports browser cross-origin Core clients)

### held-data-report-observation

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Generate an actual held-data and independent-recipient report with an HTTP-visible scenario, an adapter-observed storage/sink scenario and an incomplete scenario.

**Controls.** Seed known distinct observation channels for otherwise passing assertions and compare a report without adapter proof.

**Observe.** Inspect emitted assertion classifications individually and verify expected IDs, surface and outcome against the fixture receipts.

**Applicability evidence.** Record report options, target role, enabled adapter and which assertions actually ran.

- [`9.4-1` (line 2658)](../../packages/conformance-suite/spec/spec-core.md#held-data-cases) — conformance-report-publisher
- [`9.5-1` (line 2694)](../../packages/conformance-suite/spec/spec-core.md#independent-recipient-cases) — conformance-report-publisher

### refresh-expiry-and-rotation

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Issue a continuous refresh family plus single-use-only controls. Redeem an authorization code and race duplicate redemption. Rotate refresh, retry a spent token like a lost response, race family revocation and refresh, and reopen legacy state with missing linkage.

**Controls.** Record one successful code redemption and a permitted same-family refresh before faults. Verify unrelated families still work.

**Observe.** Capture response headers, persisted expiry and ancestry, expires_in/exp, issuance counts, introspection and fresh-consent result after replay, revoke or legacy reopen.

**Applicability evidence.** Record refresh support, persisted schema, linked access tokens, grant modes and competing request order.

- [`10.2-4` (line 2736)](../../packages/conformance-suite/spec/spec-core.md#token-security) — authorization-server (the AS issues refresh tokens)
- [`10.2-7` (line 2742)](../../packages/conformance-suite/spec/spec-core.md#token-security) — authorization-server (the AS issues refresh tokens)
- [`10.2-8` (line 2743)](../../packages/conformance-suite/spec/spec-core.md#token-security) — authorization-server (the AS issues refresh tokens)
- [`10.2-9` (line 2743)](../../packages/conformance-suite/spec/spec-core.md#token-security) — authorization-server (the AS issues refresh tokens)

### future-sender-constraint

**Method.** specification-review. **Profile scope.** Candidate future HTTP/binding contract, separate from locked Core 0.1.

**Setup.** Compare the locked 0.1 language with the document for a candidate future contract that makes sender-constrained tokens mandatory.

**Controls.** Record 0.1 behavior independently and use the candidate's own legal/technical text as the source of any future obligations.

**Observe.** Capture normative words, document versions and whether the claimed future requirement has a due, applicable standard.

**Applicability evidence.** Identify the actual adopted candidate version and its sender-constraint requirement before attempting a conformance determination.

- [`10.2-11` (line 2745)](../../packages/conformance-suite/spec/spec-core.md#token-security) — specification-publisher (a future specification makes sender-constrained tokens mandatory)

### collection-credential-custody

**Method.** deployment-review. **Profile scope.** Collection Profile INTERACTION channel.

**Setup.** Run the Collection Profile INTERACTION flow with an obvious synthetic credential sentinel. Exercise success, expected failure and runtime restart.

**Controls.** Put the same sentinel in a separate test artifact so the scan demonstrates detection. Keep actual runtime credential input transient.

**Observe.** Inspect runtime logs, persisted interaction state, output and diagnostic artifacts for the sentinel.

**Applicability evidence.** Record the activated INTERACTION channel, profile revision, runtime logging configuration and persistence paths.

- [`10.4-1` (line 2755)](../../packages/conformance-suite/spec/spec-core.md#credential-handling) — collection-runtime (the deployment implements the Collection Profile INTERACTION channel)

### revocation-scope

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Issue an access token with and without a refresh family and, where supported, a multi-grant credential. Revoke a child grant, one access token and an entire family in separate fresh copies.

**Controls.** Keep independent tokens and grants active and prove a valid read before each action.

**Observe.** Capture discovery, monotonic acknowledgement, introspection for all linked and unrelated tokens, and surviving grant state after each scope change.

**Applicability evidence.** Record RFC 7009 support, token family and multi-grant association, and type of revocation performed.

- [`10.8-1` (line 2777)](../../packages/conformance-suite/spec/spec-core.md#revocation) — authorization-server (the condition the clause states holds)

### revocation-disposition-atomicity

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use a revocation request carrying a disposition for a family containing live, ended and consumed grants. Include invalid disposition and reported_at cases. Interrupt or replay around persistence and family revocation.

**Controls.** Revoke an equivalent fresh family without disposition and replay the exact successful disposition. Submit altered scope, disposition and report separately.

**Observe.** Capture durable scope, credential binding and timestamps, instruction and revocation order, and decisions for exact versus changed replay. For 10.8-11 the passive case reads only the operator's own retained revocation, retry and instruction records; the suite never replays or alters a credential.

**Applicability evidence.** Record RFC 7009 support, original scope and credential, and whether each recovery path actually exercises the incomplete write boundary.

- [`10.8-9` (line 2783)](../../packages/conformance-suite/spec/spec-core.md#revocation) — authorization-server (the condition the clause states holds)
- [`10.8-10` (line 2783)](../../packages/conformance-suite/spec/spec-core.md#revocation) — authorization-server
- [`10.8-11` (line 2783)](../../packages/conformance-suite/spec/spec-core.md#revocation) — authorization-server

### revoked-client-behavior

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Use fresh client sessions for token expiry, refresh-family loss and explicit grant revocation. For expiry and family loss, deliver the same 401 with Bearer invalid_token and structured authentication_error. Keep lifecycle queries unanswered while reading the client's recorded classification.

**Controls.** Demonstrate an ordinary read before the failure. To test grant-level cessation after grant_revoked, demonstrate two usable credentials for that grant before revocation and exercise a subsequent read for an independent grant. Missing controls leave the result unverified.

**Observe.** Capture the resource server's response separately from the client's classification. On a later ordinary read, capture any reuse of the inactive bearer and, after an explicit grant_revoked error, any request against the revoked grant.

**Applicability evidence.** Record fixture reason for inactive status and actual grant liveness separately.

- [`CL-2` (line 2621)](../../packages/conformance-suite/spec/spec-core.md#conformance) — client
- [`10.8-13` (line 2787)](../../packages/conformance-suite/spec/spec-core.md#revocation) — client
- [`10.8-14` (line 2787)](../../packages/conformance-suite/spec/spec-core.md#revocation) — client
- [`10.8-15` (line 2787)](../../packages/conformance-suite/spec/spec-core.md#revocation) — client

### declared-stream-semantics

**Method.** deployment-review. **Profile scope.** Core 0.1.

**Setup.** Inventory declared stream names and the source implementations producing them. Request differing predicates through normal selection and read paths.

**Controls.** Include one statically declared derived stream with named semantics and a request that narrows an existing stream without synthesizing a new one.

**Observe.** Compare SourceDeclaration snapshots, served names and implementation registration paths for dynamically generated predicate-based streams.

**Applicability evidence.** Record enabled derived streams and how the deployment registers and names them.

- [`12.3-1` (line 2890)](../../packages/conformance-suite/spec/spec-core.md#predicate-based-grant-scoping) — source-declaration

### profile-core-compatibility

**Method.** specification-review. **Profile scope.** Each companion profile defining behavior for Core 0.1.

**Setup.** Pin the companion profile and compare its normative definitions of 0.1 requests, responses, grant enforcement and Core members with the locked contract.

**Controls.** Include one genuinely additive profile-owned field and an independently specified incompatible contract with a distinct identifier.

**Observe.** Record exact citations for every changed rule and any associated compatibility vectors.

**Applicability evidence.** Record the profile and Core revisions and whether the profile uses the Core 0.1 identifier.

- [`8.17-23` (line 2498)](../../packages/conformance-suite/spec/spec-core.md#api-versioning) — profile-publisher (a companion profile uses Core HTTP contract 0.1)

### revocation-propagation-to-resource-reads

**Method.** executable-coverage. **Profile scope.** Core 0.1.

**Setup.** Warm read enforcement with an active token for a seeded grant. Acknowledge revocation, then retry each authorized resource operation at the propagation deadline. Where supported, repeat with a credential carrying one revoked and one unaffected grant.

**Controls.** Prove each read succeeds before revocation and that the unaffected grant still reads within its own scope.

**Observe.** Capture the revocation acknowledgement and RS response timestamps, the HTTP status and Bearer challenge for the sole-grant token, and the grant-scoped results for the multi-grant control.

**Applicability evidence.** Record actual token-to-grant associations, deployment cache timing and enabled read operations.

- [`10.8-12a` (line 2785)](../../packages/conformance-suite/spec/spec-core.md#revocation) — resource-server

### grant-integrity-boundary

**Method.** mixed-evidence. **Profile scope.** Core 0.1.

**Setup.** Issue a valid grant for a known narrower scope. In disposable state, change one constraint at a configured trust boundary and read the actual enforcement result. The executable half reads the operator's archived storage and read audit for one such synthetic trial. It sends nothing and corrupts nothing.

**Controls.** Use the original authenticated grant and a different authorized wider grant. Match each role's decision to its record by digest. Exercise authorized changes through normal consent.

**Observe.** Capture each role's own recorded decision for the original, the corrupted and the wider record, integrity checks or failures, and any disclosed records after the altered state is presented. Digests and scope labels only.

**Review.** Review integrity protections at each deployed boundary. Core does not prescribe a grant signature or encoding, and one failed altered-grant trial cannot establish the posture for other boundaries.

**Applicability evidence.** Inventory the actual grant storage and transport trust boundaries.

- [`10.3-1` (line 2749)](../../packages/conformance-suite/spec/spec-core.md#grant-integrity) — authorization-server, resource-server
