# Move family contexts into the suite (B11)

A product can expose the Core resource routes and still get 319 required DataConnect records marked Not run at the same missing resource family. The suite should compose its own test context from discovery, ordinary exchanges, and declared fixture controls. The kit supplies target configuration and independent fixture expectations. A pass cites the product exchange that decides it.

## Baseline and what it can measure

The required-record rows in `first-cause-rows.tsv` give these counts. Each selected row has the same value in `first code` and `all codes`.

| First code | DataConnect | UU API |
| --- | ---: | ---: |
| `control:families.authorization` | 306 | 0 |
| `control:families.tokens` | 161 | 0 |
| `control:families.resources` | 319 | 0 |
| `control:families.heldData` | 0 | 169 |

The dispatch in `src/harness/runner.ts` stops before a case reads its first member. In the inventories below, each member inherits its family's potential population. The count individually unblocked by any member is unknown for the populated product column and zero for the other column. Counting a row against every member it might use would double-count. The next first cause requires a new assessment after dispatch succeeds.

Reproduce the baseline with `nice -n 19 ionice -c3 python3 -I ~/.tmp/after-vana/causes/first-cause.py --rows`. The script reads fixed product pins and archived evidence under `~/.local/state/pdpp-conformance/after-vana/evidence/kit-r2-1212`. A new DataConnect count requires the new kit's expected record map and its matching `assessment.json` and `requirements.json`. The other products' inputs and the UU API trace assertions can stay pinned.

## Resource family (319 DataConnect, 0 UU API)

| Case inputs in `ResourcesFamily` | Intended supplier |
| --- | --- |
| `resource`, `queryBase`, `protectedUrl`, `requireCoreVersion` | B7 configured discovery location, RFC 9728 receipt, and suite Core request construction. The advertised query base is a protocol input. A configured expected identifier stays independent of the reply. |
| `fixture.sourceId`, `fixture.cast`, `fixture.streams`, `fixture.blobs`, `fixture.storedInstances`, `fixture.ownerStreams`, `fixture.ownerAuthorizedInstances`, `fixture.ownerExportRecords` | B4 fixture load and B8/B10 arrangements. Expected keys, bytes, sort order and fields come from the independent fixture. Stream lists, record lists, detail, `changes_since` and blob results come from the suite's Core calls. |
| `fixture.ownerQuery` | B8 owner route and declaration arrangements for its `ownerSubjectExchange`, `blobScope`, `changeView`, `crossSourceReference`, `expansion`, `order`, `pageCursor`, `scope`, and `view`. The suite executes the sampled reads. |
| `fixture.evidenceProfile`, `fixture.evidenceTypeInventory`, `profileTokenKindProbes`, `authorizationServerInventory` | Independent deployment/profile config and B4 launcher inventory. The suite checks the actual metadata and detail exchanges against these inputs. |
| `fixture.internalSubjectId`, `fixture.ownerSubjectId`, `subjectIdForGrant` | B8 arranged identity, B7 captured issuer introspection or B8 owner grant listing. Check the grant binding before using a subject id as an absence probe. |
| `ownerSubjects`, `resourceTopology`, `limits`, `unavailable` | Config describing the deployment and observation limits. `kind` is suite-owned dispatch. |
| `ownerToken`, `ownerGrantList`, `servedSourceProbes`, `disconnectOwnerInstance` | B8 `identities` credential and declared owner-route templates. The suite calls the protected probe paths and compares their RFC 9728 challenges. |
| `grant`, `grantFromPreset` | B6 suite OAuth journey (B12 owner decision). The frozen grant and bearer come from the suite's token capture. Pairwise handles are matched from B7 introspection bindings or an independently captured B8 identity mapping. |
| `publishPreset`, `declareExpansion`, `publishTimeRevision`, `withdrawStream`, `submitDeclarationDocument` | B8/B9 `declare` through the normal admission route. Project-specific route and response field paths are config. |
| `beforeCase`, `controls.write`, `submitRecord`, `observeAppendOnlyConflict` | B4 reset and B8/B10 `seed` through a normal producer. Capture the producer decision and independent owner reads. |
| `controls.advanceTo`, `controls.crash`, `controls.restart`, `openCollectionTimeline`, `openContractChange`, `openExtensionDeployment`, `openFailureProbe`, `openOtherOwnerServer`, `openProtectedSources`, `openProvenanceProbe`, `openRecordReads`, `openSyncHistory`, `resumedSyncCursorLifetimeMs` | B4 deployment, clock, restart and independently observed inventory. A nested family is built by the suite for the new deployment. Health, clock, history loss, or diagnostic inputs need real launch/operator capabilities. |
| `introspection`, `openSeparatedResources`, `capturedLocalTokenValidation` | B4 peers, clock, proxy and deployment. B7 metadata selects the endpoint. The suite records peer calls and protected replies and compares them. Co-located internal observations require a real independent sink. |
| `openEvidenceProfile`, `openProviderAction`, `reviewReceipts` | B4 profile/peer setup, B6 grants, B8 ordinary access and B12 rendered review if applicable. Bind historical receipts to the actual exchange or leave the check undecided. |

## Authorization family (306 DataConnect, 0 UU API)

| Case inputs in `AuthorizationFamily` | Intended supplier |
| --- | --- |
| `metadataUrl`, `request`, `authorizationEntry` | B6 suite metadata and OAuth transport. Config identifies when a deployed direct entry exists. Capture advertised-entry refusals before any owner-specific journey. |
| `client`, `otherClient`, `hostedClients`, `ordinaryDetail` (token family) | Suite constructs the request. Config and B6 `clients` supply identifiers, redirect addresses, registration and synthetic source. |
| `review`, `observeReviewEntry`, `reviewNarrowingDisclosure`, `ownerExpiryChoice`, `ownerLanguagePreference`, `representativeSessions`, `observeRepresentativeIdentities` | B6 journey, B8 identity and B12 owner interactions and captures. Read displayed terms and resulting protocol response. |
| `playedEntry`, `entryPoints`, `authorizationPrivacyCorrelation`, `observePrivacyStatus`, `privacyStatusChannels`, `privacyReport`, `publicRegistrationInventory` | B6 list of client entry points, paired requests and replies, and independent inventory of status surfaces. The suite compares observable channels. |
| `publicDeclaration`, `declarationAcceptance`, `declarations`, `declarationSnapshots`, `declarationRevision` | B8/B9 declared admission/retained-state routes plus B7 public declaration reads. Capture the published and retained revisions separately. |
| `instanceRecords`, `introspect` | B7 Core record reads and issuer metadata/introspection. B8 identities and fixture material supply credentials and expected keys. |
| `narrowing`, `companionAuthorization`, `openClientView` | B4 deployment and peers, B6 separate sessions, B8 lifecycle changes, and B12 review. Judge with independent reads of affected grants. |
| `processingPermission`, `deployment`, `limits`, `unavailable`, `kind` | Profile/deployment config and suite-owned dispatch. |
| `controls.declareEmptyRequiredFloor`, `controls.declareFieldsOnlySelection`, `controls.declareNullableConsentTime`, `controls.publishNextDeclaration`, `controls.setDeclarationLabel`, `controls.setLocalizedDeclarationName`, `controls.setEligibility`, `controls.setSecondInstance`, `controls.otherSourceInstance` | B8/B9 declared arrange and publish routes. Seed the fixture independently the same way the product admits data. |
| `controls.identityClient`, `controls.identifierForElection`, `controls.setIdentifierElection` | B8 identities and B12 owner-review when election is a page action. |
| `beforeCase` (legacy fixture), `controls.advanceTo`, `controls.crash`, `controls.restart`, `controls.loadAuthorizationState`, `controls.loadStateMissingBindingFact` | B4 reset, clock, restart and supported restore/fixture inputs. |

## Token family (161 DataConnect, 0 UU API)

| Case inputs in `TokenLifecycleFamily` | Intended supplier |
| --- | --- |
| `metadataUrl`, `request`, `authorizationEntry`, `client`, `expiryClient`, `ordinaryDetail` | B6 OAuth requests and registration with config. Token, refresh and revocation requests use suite transport and advertised endpoints. |
| `approve` | B6 authorization journey and B12 owner decision. Return the code only from the captured redirect. |
| `introspect`, `introspectAsClient`, `ownerIntrospectionScope`, `read`, `legacyGrantIdForSetup`, `observeTokenIssuedAt` | B7 metadata, credentialed introspection and Core protected reads. B8 owner scope arrangement and grant state where the Core response lacks it. |
| `observeOwnerReceiptView`, `observeOwnerErasureConfirmation`, `capturedOwnerDeleteNotices`, `controls.disableLifecycleToken`, `controls.endGrant`, `controls.endGrants` | B8 lifecycle routes or B12 owner controls. Suite captures rendered terms, intervention and subsequent protocol effect. |
| `capturedIntrospectionLifecycle`, `capturedLifecycleDuties`, `openOwnerLifecycle`, `openOwnerLifecycleMovableClock`, `openPackageLifecycle`, `controls.crashAfterNextRevocation`, `controls.advanceTo`, `controls.crash`, `controls.restart` | B4 disposable launch, clock, fault and peer trace. Use B7 for before/after reads and B8 for legitimate operator setup. |
| `kind`, `limits`, `unavailable` | Suite dispatch and deployment observation declarations. |

## Held-data family (0 DataConnect, 169 UU API)

| Case inputs in `HeldDataFamily` | Intended supplier |
| --- | --- |
| `openClient` and its `ClientUnderTest`, `ordinaryRead`, `ordinaryCopy` | B4 bootstrap with suite-controlled AS and RS peer addresses, then B12 or declared `app-driver` actions. The suite observes authorization, reads, sync, refresh and lifecycle exchanges at its peers, and observes the client display or stored copy independently. A client-only product has no RS route for its local copy. |
| `observedSelectionExchanges`, `observedEvidenceChecks` | Suite peer request and response plus separately observed client outputs on synthetic fixtures. Match profile, audience and record identity before using the witness. |
| `controls.advanceTo`, `controls.crash`, `controls.restart`, `kind`, `limits`, `unavailable` | B4 clock and lifecycle, suite dispatch and config. |

## Vana boundary

Line references below are to `conformance/src/vana-ps-families.ts` at kit base `9314bfea5`. The owner-session endpoint, Account page/routes, admission, owner records, and response projections are deployment bindings. Their templates and selectors belong in config or the on-screen script. They cannot become Core assumptions.

| Lines and symbols | Product-specific route or shape |
| --- | --- |
| 77–180, `VanaFamilyConfig` and limits | Expiry fixture client, bootstrap token, Account cookie/origin and server-origin header, declaration operator token, page fallbacks and supported features. |
| 184–313, `sentDetail`, `openOwnerSession`, `openSession` | Surrogate owner-authenticated JSON `POST /pdpp/v1/authorize`, JSON parameters, workflow redirect handling and seeded subject/source inputs. Preserve the actual outbound request alongside its reply. |
| 318–669, `sessionOf`, `reviewLocation`, review and retention readers | Session id in path, Account `/api/pdpp-consent/:id/review` versus service `/pdpp/v1/authorize/:id/review`, nested declaration labels, revision/digest fields, grant stage and `/pdpp/v1/owner/grants/consent` response. |
| 679–925, approval and `jsonOwnerReview` | Account or server owner headers, `owner_choices`, instance picks, decline/fields/time selections, interactive endpoints resolved from review links, JSON/raw redirect conversion, and asset/render projections. |
| 931–1243, `ownerReviewOrReturn` | Account pushed entry `/api/pdpp/par` and rendered consent scripts, comparison of pending/approved terms, Vana-specific decline/lock/fallback and text extraction. Capture which surface was actually exercised. |
| 1249–1362, retained display/listings and `ownerBearer` | AS metadata location includes issuer path; owner grant consent and listing shapes, grant ids and counts, owner bootstrap to per-source credentials. |
| 1377–1510, introspection and `tokenFamily` | Literal `/pdpp/v1/introspect` and owner-scope inputs, JSON owner authorization and an unadvertised PAR path, protected `/v1/streams` origin/base. Use advertised metadata for Core calls. |
| 1513–1626, `ownerEndingRoutes`, `disableLifecycleToken`, `endGrants`, `endGrant` | `/pdpp/v1/owner/lifecycle/disable-tokens`, `/pdpp/v1/owner/grants/end`, `/pdpp/v1/revoke`, Vana grant ids, keep/delete disposition, acknowledgement and retention fields. |
| 1630–1864, `authorizationFamily` | Owner-session fallback, hosted client config, unauthenticated stream probes, retained-consent and declaration admission on `/pdpp/declarations`, Vana admission acknowledgements and source revision conditions. |
| 1876–2032, selection matching and outcomes | Vana floor/selection semantics, `retention` and Vana choice form, approval outcomes and error JSON conventions. Keep suite assertions separate from selectors. |
| 2034–2392, `vanaSelectionFixture` | Selection origin, grant/introspection shapes, JSON owner approval, `/pdpp/v1/authorize`, `/pdpp/v1/token`, re-redemption checks, and Account public entry. B6/B8/B12 must provide the exchanges. |
| 2397–2567, `vanaFamiliesWithSetup` | Vana's dedicated resources source, out-of-band second-instance and declaration setup, separate selection fixture and Account page hooks. Resource-specific producer and owner shapes are in `vana-ps-resources.ts`, not this wrapper. |

The resource implementation has additional product dependencies in `vana-ps-resources.ts` at the same pin. Lines 320–474 acquire owner credentials, authorize privately and register/inspect connections. Lines 475–685 ingest NDJSON, write/reset the cast, upload a blob and prepare declarations. Lines 686–861 redeem codes, decode issuance and resolve pairwise handles. Lines 862–1064 write fixture records, read owner-query facts and open sync history. Lines 1065–1180 assemble the family, including the Vana owner-source and owner-grant list projections. A route-only move cannot replace these arrangements. Carry route templates and synthetic input data forward, and keep existing controls until the suite can reproduce their effects.

## OpenID Foundation precedent

The OpenID FAPI suite plays the client of the authorization server under test. It calls the token endpoint, keeps the reply, then validates the status in a distinct test step. The target config supplies an issuer, registered clients, and a protected endpoint. Where user participation is needed, the config can supply browser commands. When testing a relying party, the suite plays the identity provider and receives discovery, authorization, token and UserInfo calls. [FAPI OP test instructions](https://openid.net/certification/certification-fapi_op_testing/) · [Token exchange and validation split](https://gitlab.com/openid/conformance-suite/-/merge_requests/1863) · [RP test instructions](https://openid.net/certification/connect_rp_testing/)

Use the same separation for Core exchanges. PDPP also exercises seeded resource histories, independent owner state, and restart/restore conditions, so controls v1 declares those inputs separately. A launcher observation may establish readiness. It cannot decide a Core pass.

## Implementation boundary

Start with the Core resource reads. The resource cases already send the list, detail, cursor and blob requests through the suite HTTP layer. Move how the cases obtain their resource location and fixtures without replacing those case assertions. Keep metadata under test separate from independent configuration and expected values. The first slice can run with an independently declared expected identifier and discovery, while the grant-dependent cases require B6 issuance. The complete Vana move requires B4/B8/B10 controls to preserve its fixture coverage.

Enable the generic HTTP path with `PDPP_CONFORMANCE_SUITE_RESOURCES=suite`. It takes the expected resource identifier from the launcher configuration and follows a valid query base on that origin. DataConnect's disposable launcher reports its configured `localhost` origin in this mode. The archived reply advertised that origin even when the kit directed the suite to `127.0.0.1`. Both names address the same fixture listener.

The metadata and challenge case covers seven rows in the DataConnect baseline that stopped at `control:families.resources`: `RS-16a`, `RS-16c`, `8.L2036a`, `8.L2036b`, `8.L2036c`, `8.L2038a`, and `8.16-7`. Their verdicts and next first causes require a new assessment. The generic family reports `fixture:resource-cast` or `control:owner-review` when a case reaches a fixture or grant input this slice cannot arrange. A recount needs to classify any new codes it encounters.

Expect this to work because B7 already demonstrated raw HTTP capture and verified kit replay, and the existing resource case code already handles Core reads. The dependency inventory above identifies the Vana-specific prerequisites that discovery alone cannot supply. Focused tests must demonstrate the suites' new entry path and evidence provenance. Per-rule Vana replay on a cloud fixture remains the gate for removing the remaining kit context.
