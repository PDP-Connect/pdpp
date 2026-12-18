// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { EvidenceProcedure } from "./evidence-procedure.ts";

export const RESOURCE_PROCEDURES: readonly EvidenceProcedure[] = [
  {
    id: "core-rs-operations",
    clauseIds: ["8.0-1", "8.8-1"],
    method: "executable-coverage",
    setup:
      "Discover the protected resource and exercise every locked Core operation with a disposable owner and client credential. Populate multiple streams and one out-of-scope instance.",
    controls:
      "Use an independently authorized owner read and compare list streams/count results against seeded fixtures. Use an inactive token separately.",
    observe:
      "Capture metadata, operation response shapes and exact visible streams/counts by token kind, distinguishing required operations from optional features.",
    applicabilityEvidence: "Record Core base, deployed token kinds, operation inventory and provisioned fixture data.",
  },
  {
    id: "introspection-cache-expiry",
    clauseIds: ["8.1-1", "10.2-3", "10.L2732-1"],
    method: "executable-coverage",
    setup:
      "Warm a separated RS with a positive introspection result. Use clocks synchronized to the fixture. Revoke the grant and retry at cache age 60 seconds and earlier token expiry in separate runs, including an uncached delayed result.",
    controls: "Read immediately before expiry with a live token and try a fresh grant on the same route.",
    observe:
      "Capture introspection send time, exp, read timestamps, cache hits and refresh decisions under each deadline.",
    applicabilityEvidence: "Record AS/RS topology and whether positive status caching is enabled and sampled.",
  },
  {
    id: "frozen-client-and-owner-scope",
    clauseIds: ["8.1-2", "8.1-3", "8.1-4", "8.1-5", "8.9-1"],
    method: "executable-coverage",
    setup:
      "Issue a client grant with narrow fields, instances, resources and bounds, then widen or alter current declaration and serving capabilities. Seed data matching and exceeding every frozen constraint. Add owner-only filters separately.",
    controls:
      "Use the same unmodified grant with a pre-change response, and an authorized owner token for permitted current-capability filtering.",
    observe:
      "Capture token-kind resolution, metadata and list/detail payloads, sorting and visibility. Confirm the client metadata does not describe capabilities or schema beyond the frozen grant.",
    applicabilityEvidence:
      "Record issued grant constraints, both declaration revisions and current owner scope independently.",
  },
  {
    id: "provider-action-authority",
    clauseIds: ["8.2-1", "8.2-2", "8.2-3", "8.2-4", "8.2-5", "8.2-6", "8.2-7", "8.2-8", "8.2-9"],
    method: "executable-coverage",
    setup:
      "Enable a provider action and a PDPP read over populated data. Exercise action and data grants in all combinations, with a receipt-only action, a response including records and one including derived facts.",
    controls:
      "Use narrow PDPP disclosure, broad provider read scope and both authorizations as distinct controls. Check reads after action denial.",
    observe:
      "Capture actual action execution, grant decisions, status/receipt fields and disclosed data at each permission combination.",
    applicabilityEvidence:
      "Record provider action permission separately from PDPP scope, and whether the authorization transaction explicitly requires both.",
  },
  {
    id: "provider-action-failure-order",
    clauseIds: ["8.2-10", "8.2-11"],
    method: "executable-coverage",
    setup:
      "Use an isolated side-effect recorder with an authorized provider action. Try a predictable response-disclosure failure, then inject an unexpected failure after a successful effect.",
    controls: "Use an allowed small receipt and an action refused before effect.",
    observe: "Capture precheck order, effect count, response disclosure and provider retry/recovery decisions.",
    applicabilityEvidence:
      "Pin the enabled provider action protocol and its recovery behavior and show where the fixture injected each failure.",
  },
  {
    id: "instance-introspection-bindings",
    clauseIds: ["8.3-3", "8.3-4", "8.3-5", "8.3-6", "8.3-7", "8.3-17", "8.3-18"],
    method: "executable-coverage",
    setup:
      "Seed two sources with conflicting local handles. Exercise authenticated introspection with valid per-source bindings, a missing binding, inconsistent rs_instance and a reused instance_id across source IDs.",
    controls:
      "Use an owner and a client fixture with known unique handles and read an allowed record from each original source. Separately call introspection as a client.",
    observe:
      "Capture grant_invalid outcomes, absence of data lookup on invalid bindings, AS ordering/handle values and which credentials receive pdpp_instance_bindings.",
    applicabilityEvidence:
      "Record issuer, subject, source, client/owner context and the actual RS selector behind each fixture handle.",
  },
  {
    id: "required-field-introspection",
    clauseIds: ["8.3-9", "8.3-10", "8.3-11", "8.3-12", "8.3-13", "8.3-14", "8.3-15", "8.3-16"],
    method: "executable-coverage",
    setup:
      "Serve a separated RS an authenticated valid resolved grant, then variants with missing, non-array, duplicate, non-string and ungranted required_fields. Repeat through co-located state loading where available.",
    controls:
      "Use an unchanged valid grant. Compare synthetic contexts with an explicit empty required_fields array and an omitted member. Verify that the explicit array adds no fields. Change the current declaration and data independently.",
    observe:
      "Capture AS response and the authoritative context used by each RS, status/code, record access and actual projections for every variant.",
    applicabilityEvidence:
      "Record separated and co-located topology independently and the exact returned grant for each active client token.",
  },
  {
    id: "token-kind-and-type",
    clauseIds: ["8.3-19", "8.4-4"],
    method: "executable-coverage",
    setup:
      "Provide active introspection fixtures for client and owner tokens. Vary pdpp_token_kind to unknown and authorization detail type to unsupported, then try owner access outside its subject scope.",
    controls:
      "Keep token syntax constant and return each valid context as a control. Exercise every enabled Core operation under the unrecognized kind.",
    observe:
      "Capture introspection, authorization decision and response bodies, and show that no unauthorized source lookup returns data.",
    applicabilityEvidence:
      "Record supported token kinds, subject scope and detail types independently of the bearer form.",
  },
  {
    id: "profile-token-kind-namespace",
    clauseIds: ["8.3-20"],
    method: "specification-review",
    profileScope: "Each supported profile defining an additional token kind",
    setup:
      "Pin each supported profile defining a new token kind. Review its identifier and independently verify control of the URI namespace by the profile publisher.",
    controls: "Compare Core kinds and a synthetic token kind with a relative or foreign URI.",
    observe:
      "Capture profile text, publisher control evidence and metadata or introspection proving that the deployment uses that identifier.",
    applicabilityEvidence:
      "Inventory supported extra token-kind profiles and distinguish an absent profile claim from a missing metadata probe.",
  },
  {
    id: "as-introspection-and-discovery",
    clauseIds: ["8.3-1", "8.3-22", "8.4-1", "8.4-2", "8.15-10"],
    method: "executable-coverage",
    setup:
      "Discover AS metadata. Issue expiring and where permitted non-expiring credentials. Call introspection as RS and an unauthorized caller. Have the client fixture consume metadata with and without the PDPP detail type.",
    controls:
      "Use a valid authenticated RS identity and the advertised PDPP type as controls. Independently record each token's persisted expiry.",
    observe:
      "Capture metadata, client selection requests, authentication result, RFC 7662 fields, typed PDPP extensions and exp values.",
    applicabilityEvidence:
      "Record separated topology, supported issuance configurations and the metadata location used by the client.",
  },
  {
    id: "protected-resource-discovery",
    clauseIds: ["8.5-1", "8.5-2", "8.5-3", "8.5-4", "8.5-5", "8.5-6", "8.5-7", "8.5-9"],
    method: "executable-coverage",
    setup:
      "Discover resource metadata at the published route and via a 401 challenge. Use missing and rejected tokens, a query base with a version-like path, freshness on/off and enumerable versus nonenumerable AS sets.",
    controls:
      "Use an allowed Core read and a recognized metadata document as controls. Fetch metadata without PDPP-Version as well as with an unrelated value.",
    observe:
      "Check required pdpp_core_query_base, pdpp_token_kinds_supported, pdpp_self_export_supported and pdpp_provider_connect_version. Capture the Bearer challenge, freshness granularity, AS list and client requests to the discovered base.",
    applicabilityEvidence:
      "Record advertised Core base, actual default version, freshness delivery and whether the deployment can enumerate all issuers.",
  },
  {
    id: "client-issuer-binding",
    clauseIds: ["8.5-10"],
    method: "executable-coverage",
    setup:
      "Issue identical-looking grant IDs and source IDs from two fixture issuers. Persist both grants, restart and start lifecycle work for each. Inject an untrusted token with an alternate issuer hint.",
    controls: "Use each grant correctly against its own issuer and compare the after-restart behavior.",
    observe:
      "Capture trusted discovery and issue context, persisted issuer associations and actual lifecycle/authorization destination.",
    applicabilityEvidence:
      "Record issuers and acquisition contexts independently of token syntax and grant/source identifiers.",
  },
  {
    id: "forward-compatible-responses",
    clauseIds: ["8.6-1", "8.6-2", "12.4-3"],
    method: "executable-coverage",
    setup:
      "Replay baseline Section 8 objects and metadata through the client fixture, then add unknown members at each Core-defined nesting level and an unrecognized declared capability. Exercise server outputs with its extension toggled.",
    controls:
      "Keep the Core data unchanged. Use a truly malformed known field as the parse-failure control, and keep profile-owned proof objects under their own rules.",
    observe:
      "Compare decoded known fields, downstream client use and server outputs with and without optional members.",
    applicabilityEvidence: "Record Core object boundaries, any added fields and actual configured optional capability.",
  },
  {
    id: "freshness-disclosure",
    clauseIds: ["8.10-2", "8.10-3", "8.10-4", "8.10-5", "8.10-6", "8.10-7", "8.10-9", "8.10-11"],
    method: "executable-coverage",
    setup:
      "Use a fixed clock and independently establish owner and grant instance sets, including a never-collected instance. Compare empty and populated pages. Arrange an excluded update, an included committed update, a completed no-change check and a failure after partial progress.",
    controls:
      "Use a client read with no mutation, a read before and at interval close, and a new sync session after committed progress between pages of an existing session.",
    observe:
      "Compare actual freshness entries with each authorized set and capture completion and interval times independently. Compare the opening array with every continuation, including sessions opened from beginning and from an issued checkpoint.",
    applicabilityEvidence:
      "Record client freshness support, precise operation scope and the declared granularity or absence capability.",
  },
  {
    id: "freshness-relevance-and-verdict",
    clauseIds: ["8.10-8", "8.10-12"],
    method: "deployment-review",
    setup: "Review the deployed freshness calculation and response builders with existing captures where available.",
    controls:
      "Distinguish unprovable operation relevance from a provably relevant success and a legitimately empty timestamp.",
    observe: "Verify that uncertain relevance produces null and that the Core responses carry no staleness verdict.",
    applicabilityEvidence: "Record the deployed response surfaces and how they establish operation relevance.",
  },
  {
    id: "list-parameter-envelope",
    clauseIds: ["8.12-2", "8.12-3", "8.12-5", "8.12-6", "8.12-7", "8.12-8", "8.12-9", "8.12-21", "8.12-22"],
    method: "executable-coverage",
    setup:
      "Seed more than 100 eligible records. Exercise owner/client lists with documented filters, fields, view, expansion, unknown query shape and unsupported capabilities. Vary default, maximum and invalid limits. Force a nonfatal warning.",
    controls:
      "Prove a supported owner query works and a plain client list returns data. Compare warned and unwarned list responses.",
    observe:
      "Capture request syntax, response status and codes, declared query powers, record count and required fields, and warning behavior.",
    applicabilityEvidence:
      "Inventory supported advanced capabilities and token kinds. Include each authorization role named in the clause when collecting evidence.",
  },
  {
    id: "client-list-parameter-refusal",
    clauseIds: ["8.12-10", "8.12-11"],
    method: "mixed-evidence",
    setup:
      "Prepare a client grant and streams with declared and undeclared query fields, range operators and expansion relations. Request exact and range filters, expand[] and expand_limit[...] on ordinary lists.",
    controls: "Read the same stream with the same token and no prohibited parameters.",
    observe: "Capture HTTP 400 and invalid_request for each prohibited request.",
    applicabilityEvidence: "Record the token kind and the declarations in place for each read.",
    review:
      "Use a server trace to establish that rejection precedes any current declaration or serving metadata lookup.",
  },
  {
    id: "sync-expansion-refusal",
    clauseIds: ["8.12-27"],
    method: "executable-coverage",
    setup:
      "Use sanitized Core 0.1 list exchanges with changes_since and each expansion parameter independently under client and owner credentials.",
    controls:
      "Use a working sync list without expansion under each credential. Where available, include an ordinary owner list that returns the same expanded relation.",
    observe: "Compare recorded status and error for each parameter and credential kind.",
    applicabilityEvidence:
      "Record the credential kinds and stable aliases, the core version, and the complete query for each exchange. Wire outcomes leave lookup order to the separate evidence procedure for 8.12-11.",
  },
  {
    id: "page-and-sync-context",
    clauseIds: ["8.12-12", "8.12-15", "8.12-23", "8.16-8"],
    method: "executable-coverage",
    setup:
      "Use disposable fixture records and valid page and sync continuations. Compare one changed input at a time. Use distinct effective scopes for one owner, vary owner filters or expansion where permitted, and vary the HTTP contract where supported.",
    controls:
      "Continue the original session and open a fresh read in the changed context. Resume its own token when one is issued.",
    observe:
      "Capture the exact context and structured error status, code and type when a token is used with a changed context. Observe the client restart pagination without the previous cursor after a deliberate query change.",
    applicabilityEvidence:
      "Archive effective contexts and show the original page and horizon tokens identify working sessions.",
  },
  {
    id: "paginated-sync-session-horizon",
    clauseIds: ["8.12-16"],
    method: "mixed-evidence",
    setup:
      "Seed records with known visible values and force a multi-page sync session. After page one, update an unseen record on a mutable stream and insert a new eligible record. Keep the updated record's key, sort position and eligibility unchanged.",
    controls:
      "Drain an unchanged session against the independently seeded inventory. Verify that both fixture writes committed before continuing the changed session.",
    observe:
      "Drain the original session and confirm the unseen record retains its old projected value and the new record stays absent. Resume from its terminal token under the same authorization and query. Drain the next session and compare both records' exact new projected values and instance identities with the committed writes.",
    applicabilityEvidence:
      "Record the available stream semantics, effective fields, query and stable credential alias. Exercise insertion on append-only streams and repeat under owner credentials where supported. Retain the evidence used to decide applicability for each path.",
    review:
      "Where the adapter cannot perform a write, use the deployment's disposable operator fixture. An independent reviewer compares sanitized write acknowledgements and complete first and resumed pages, including the original and terminal continuation tokens. Record any unavailable path as incomplete.",
  },
  {
    id: "owner-view-sync-field-change",
    clauseIds: ["8.12-25", "8.12-26"],
    method: "executable-coverage",
    setup:
      "Supply archived owner sync reads across an ordinary change to the fields of a named view over synthetic records.",
    controls:
      "Resume the original checkpoint before the change. Open and resume a fresh beginning session under the changed view.",
    observe:
      "Check that the RS refuses the original, unexpired checkpoint with 400 invalid_cursor. For a client that syncs owner views, capture its receipt of that refusal and its subsequent beginning request for the same view without a cursor.",
    applicabilityEvidence:
      "Pin the active resolved field sets independently of the reads. Record the checkpoint's issuance deadline and independently establish that the server still holds its required history at replay. Use the same owner, effective scope, view name and HTTP contract on the evaluated server's list endpoint.",
  },
  {
    id: "single-record-instance",
    clauseIds: ["8.13-2", "8.13-3"],
    method: "mixed-evidence",
    setup:
      "Use owner and client credentials with an independently established single-instance context and a fan-in context. Read a known record with and without instance_id in each context.",
    controls:
      "Read the known record with its explicit selector. In each fan-in context, also omit the selector for an absent key.",
    observe: "Capture the selected record identity or exact error status and code for each read.",
    applicabilityEvidence:
      "Record the effective instance set of each credential for the stream, including scoped instances that hold no records.",
    review:
      "For 8.13-3, verify from a lookup trace that the server rejected the missing required selector before looking up the key.",
  },
  {
    id: "record-detail-authorization",
    clauseIds: ["8.13-6"],
    method: "deployment-review",
    setup:
      "Review single-record instance authorization with owner and client scopes that each exclude a known instance.",
    controls: "Establish that a credential covering the excluded instance can see its record.",
    observe: "Verify 404 not_found for the excluded instance.",
    applicabilityEvidence: "Record how the deployment establishes owner and grant instance scope.",
  },
  {
    id: "client-record-detail-expansion-refusal",
    clauseIds: ["8.13-7"],
    method: "mixed-evidence",
    setup:
      "Use sanitized Core 0.1 client detail captures for a known visible record. Keep the credential, record, selector, metadata and authorization stable while adding one expand[] value.",
    controls:
      "Show an ordinary detail read of the requested record under the same client credential. Evaluate it even on deployments without owner expansion.",
    observe: "Check for HTTP 400 invalid_request as defined in §8.12.",
    applicabilityEvidence:
      "Record the client credential kind and stable alias, the complete detail URL and the Core version. For the optional owner branch (8.13-7a), separately record the declared relation and a same-credential ordinary owner detail and expanded list showing the parent and one related record.",
    review:
      "Verify in a lookup trace that the client request was refused before current SourceDeclaration or serving metadata was consulted. Wire captures alone leave lookup order open.",
  },
  {
    id: "owner-record-delete",
    clauseIds: ["8.14-1", "8.14-2", "8.14-3"],
    method: "executable-coverage",
    setup:
      "For an exact DELETE, use a live record whose canonical key and instance the adapter explicitly declares disposable. For omitted selectors, alternate selectors or absent keys, require the adapter to declare the whole namespace disposable and isolated for the run.",
    controls:
      "Read the chosen record with its instance before deleting. Resume a sync cursor taken before the delete to see the tombstone for that instance, then check fresh list and detail reads and repeat after restart.",
    observe:
      "Capture the DELETE status and empty body, selector errors, readback after refusals, the tombstone's instance and durable absence from fresh reads.",
    applicabilityEvidence:
      "RS-1 requires the owner DELETE endpoint. Record disposable record pairs and any namespace opt-in as fixture prerequisites. Record the effective owner scope to establish when instance_id is required. For endpoint presence, supply an existing sanitized exchange in passiveOperatorEvidence.ownerDelete, with independent records of the live disposable pair and the credential's effective delete authority. A Core-confirmed 405 or 501 on that request is evidence against RS-1.",
  },
  {
    id: "blob-instance-and-disclosure",
    clauseIds: ["8.15-1", "8.15-2", "8.15-3", "8.15-4", "8.15-5", "8.15-6"],
    method: "executable-coverage",
    setup:
      "Seed a record referring to a blob in two instances and an unrelated blob. Capture emitted fetch_url and fetch with missing and correct instance IDs, owner/client scope and a token that no longer authorizes the referencing record. Try direct, HEAD, range and redirect paths when enabled.",
    controls:
      "Fetch an authorized blob and compare an unrelated blob lookup. Repeat with an unsupported Range control.",
    observe:
      "Capture fetch_url, request scope, status and headers/Location, and actual served bytes or redirection without recording bearer secrets.",
    applicabilityEvidence:
      "Record which records reference each blob, publication mode and actual direct, range and signed redirect capabilities.",
  },
  {
    id: "signed-blob-lifetime",
    clauseIds: ["8.15-7", "8.15-8", "8.15-9"],
    method: "executable-coverage",
    setup:
      "Use a disposable deployment with separately observed introspection and credential timing, an adapter-owned loopback signing authority and a controlled clock. Capture distinct warm-cache, uncached validation, token-expiry and grant-expiry fixtures, with one binding deadline each.",
    controls:
      "Read the issued URL before its deadline and retry at the deadline. Read a separately valid signature at the same deadline to show the storage endpoint remains available.",
    observe:
      "Capture redacted redirect receipt, introspection send time, original cache deadline, token/grant expiry and storage response at each boundary. For delivery outside the staged loopback authority, inspect independent signer and storage access logs instead of asking the suite to retrieve the URL.",
    applicabilityEvidence:
      "Record signed redirect and cache mode, synchronized timestamps and credential expiry for every URL.",
  },
  {
    id: "opaque-client-errors",
    clauseIds: ["8.16-1", "8.16-3", "8.16-4"],
    method: "executable-coverage",
    setup:
      "Serve the client the same HTTP error status and authentication, retry or redirect headers with absent, unknown, malformed and incompatible structured error codes separately: a 401 Bearer challenge, a 403 and a 404, a 429 or 503 with Retry-After, and a 302 or 307 with Location.",
    controls: "Use a recognized matching structured error and the plain status/headers as controls.",
    observe: "Capture fallback, parser behavior and next client operation or user-visible outcome.",
    applicabilityEvidence: "Record fixture status, headers and exact error shape actually delivered to the client.",
  },
  {
    id: "resource-access-errors",
    clauseIds: ["8.16-7", "8.16-9"],
    method: "executable-coverage",
    setup:
      "Read an allowed stream, then repeat with an expired, revoked and unrelated inactive token. With the valid token request an otherwise reachable stream outside the grant.",
    controls: "Hold query and resource server fixed. Use an active token that actually grants the second stream.",
    observe: "Capture HTTP status, Bearer challenge, error class and exact code for each denial.",
    applicabilityEvidence: "Record independently which tokens and streams are active, authorized and reachable.",
  },
  {
    id: "http-version-selection",
    clauseIds: [
      "8.17-1",
      "8.17-3",
      "8.17-4",
      "8.17-5",
      "8.17-7",
      "8.17-8",
      "8.17-9",
      "8.17-10",
      "8.17-11",
      "8.17-12",
      "8.17-13",
      "8.17-14",
    ],
    method: "executable-coverage",
    setup:
      "At the advertised Core base send no version, exact 0.1, surrounding OWS, another valid identifier, numeric lookalikes, duplicate lines and a trailer-only field. With a selected version exercise successful, error, HEAD and blob redirect responses. For the client role, capture its initial and retry request fields and replay a valid response with each modified header form.",
    controls: "Use an exact 0.1 request for every operation and repeat after introducing a separate contract fixture.",
    observe:
      "Capture raw request/response field lines and trailers, selected operation contract, HTTP status/code/param, and whether unsupported or malformed values reach a handler.",
    applicabilityEvidence:
      "Record deployed contract identifiers, advertised default and which transport paths preserve raw field structure.",
  },
  {
    id: "client-http-version-pinning",
    clauseIds: ["8.17-6", "8.17-15", "8.17-16", "8.17-19", "8.L2442b"],
    method: "executable-coverage",
    setup:
      "Observe client requests during initial, retried, paged and synchronized reads and on each Core read operation the client offers (stream list, stream metadata, one record, a blob and its size check). Replay valid 0.1, absent, duplicate, malformed and mismatched PDPP-Version response fields on otherwise valid data.",
    controls:
      "Confirm successful use with an exact single value. Publish a conflicting version-like base path and profile version independently.",
    observe:
      "Capture each outbound version field and any client parse error, storage use, fallback request or version change.",
    applicabilityEvidence:
      "Record which HTTP contract the client implements and what metadata, header forms and continuation tokens the fixture returned.",
  },
  {
    id: "client-pagination-context",
    clauseIds: ["8.L2247c", "8.L2247d"],
    method: "executable-coverage",
    setup:
      "Serve a list-records session whose first page issues a next_cursor, then a terminal page. After it completes, ask the client for a read in a new changes_since context.",
    controls:
      "Confirm the client's first page carries a context (a changes_since member) and that the continuation carries the cursor the peer issued.",
    observe:
      "Capture each request's path and query as received: the continuation's context against the first page's, and the new context's first request for a cursor.",
    applicabilityEvidence:
      "Record which context members the client sends (stream, changes_since, filters, sort, limit) and which of them the client contract lets the test change.",
  },
  {
    id: "client-http-status-authority",
    clauseIds: ["8.L2402a"],
    method: "executable-coverage",
    setup:
      "Answer the client's reads with an unknown error code, an error code that disagrees with the status, a Bearer challenge that names a token problem, a 302 or 307 redirect with Location, and a 429 or 503 with Retry-After, the last two each with the body forms of the opaque-client-errors procedure.",
    controls:
      "Answer an ordinary read with a valid page and confirm the client uses it, so a refusal to proceed is the client's own.",
    observe:
      "Capture the status and error code the client surfaces, the access token it sends in any later request, where its next request goes after a redirect, and how long after the response any request follows a Retry-After.",
    applicabilityEvidence:
      "Record whether the client surfaces the peer's status, and which redirect statuses and Retry-After values the peer served on a read.",
  },
  {
    id: "client-required-fields-from-grant",
    clauseIds: ["CL-33b"],
    method: "executable-coverage",
    setup:
      "Issue a grant whose stream names required fields while the source schema declares more. Ask the client for its effective required fields before it requests disclosure.",
    controls:
      "Vary the grant's required fields (one, then two) and confirm the client's set follows the grant each time.",
    observe: "Capture the client's own required-field decision and the disclosure request that follows it.",
    applicabilityEvidence:
      "Record whether the client exposes its required-field decision and the stored record version the fixture returns.",
  },
  {
    id: "versioned-enforcement",
    clauseIds: ["8.17-2", "8.17-17", "8.17-18", "12.4-1", "12.4-2"],
    method: "executable-coverage",
    profileScope: "Core and each supported companion binding using or extending Core operations",
    setup:
      "Serve the same frozen grant with and without the optional companion feature. Discover declared capabilities, attempt reads under each supported contract and cross-use cursor and sync tokens across them.",
    controls:
      "Use unchanged authorized and outside-grant requests under the baseline contract and an allowed extension operation outside the Core grant.",
    observe:
      "Capture declared capability membership, resolved fields/data, enforcement decisions and version-bound cursor errors.",
    applicabilityEvidence:
      "Record separately the selected Core version and each optional extension/profile enabled in the deployment.",
  },
  {
    id: "http-version-cache",
    clauseIds: ["8.17-20"],
    method: "executable-coverage",
    setup:
      "Pass cacheable and no-store Core responses through a fixture HTTP cache. Request two versions of a representation whose content depends on the selected version.",
    controls:
      "Use the same version twice to show reuse, plus a representation whose content does not depend on the version.",
    observe: "Capture response Vary and Cache-Control, actual cache key decisions and version delivered on hits.",
    applicabilityEvidence: "Record whether the representation is reusable and show its dependence on PDPP-Version.",
  },
  {
    id: "http-version-cors",
    clauseIds: ["8.17-21"],
    method: "executable-coverage",
    setup:
      "Make browser cross-origin preflight and authorized Core requests with PDPP-Version. Repeat from an unapproved origin and with disallowed credentials.",
    controls: "Use an approved request with credentials as configured, plus a same-origin versioned request.",
    observe:
      "Capture browser request visibility, Access-Control-Allow-Headers, Access-Control-Expose-Headers and origin/credential enforcement.",
    applicabilityEvidence:
      "Record supported origins and credentials and whether the deployment claims browser cross-origin operation.",
  },
  {
    id: "held-data-report-observation",
    clauseIds: ["9.4-1", "9.5-1"],
    method: "executable-coverage",
    setup:
      "Generate an actual held-data and independent-recipient report with an HTTP-visible scenario, an adapter-observed storage/sink scenario and an incomplete scenario.",
    controls:
      "Seed known distinct observation channels for otherwise passing assertions and compare a report without adapter proof.",
    observe:
      "Inspect emitted assertion classifications individually and verify expected IDs, surface and outcome against the fixture receipts.",
    applicabilityEvidence: "Record report options, target role, enabled adapter and which assertions actually ran.",
  },
  {
    id: "refresh-expiry-and-rotation",
    clauseIds: ["10.2-4", "10.2-5", "10.2-6", "10.2-7", "10.2-8", "10.2-9"],
    method: "executable-coverage",
    setup:
      "Issue a continuous refresh family plus single-use-only controls. Redeem an authorization code and race duplicate redemption. Rotate refresh, retry a spent token like a lost response, race family revocation and refresh, and reopen legacy state with missing linkage.",
    controls:
      "Record one successful code redemption and a permitted same-family refresh before faults. Verify unrelated families still work.",
    observe:
      "Capture response headers, persisted expiry and ancestry, expires_in/exp, issuance counts, introspection and fresh-consent result after replay, revoke or legacy reopen.",
    applicabilityEvidence:
      "Record refresh support, persisted schema, linked access tokens, grant modes and competing request order.",
  },
  {
    id: "future-sender-constraint",
    clauseIds: ["10.2-11"],
    method: "specification-review",
    profileScope: "Candidate future HTTP/binding contract, separate from locked Core 0.1",
    setup:
      "Compare the locked 0.1 language with the document for a candidate future contract that makes sender-constrained tokens mandatory.",
    controls:
      "Record 0.1 behavior independently and use the candidate's own legal/technical text as the source of any future obligations.",
    observe:
      "Capture normative words, document versions and whether the claimed future requirement has a due, applicable standard.",
    applicabilityEvidence:
      "Identify the actual adopted candidate version and its sender-constraint requirement before attempting a conformance determination.",
  },
  {
    id: "collection-credential-custody",
    clauseIds: ["10.4-1"],
    method: "deployment-review",
    profileScope: "Collection Profile INTERACTION channel",
    setup:
      "Run the Collection Profile INTERACTION flow with an obvious synthetic credential sentinel. Exercise success, expected failure and runtime restart.",
    controls:
      "Put the same sentinel in a separate test artifact so the scan demonstrates detection. Keep actual runtime credential input transient.",
    observe: "Inspect runtime logs, persisted interaction state, output and diagnostic artifacts for the sentinel.",
    applicabilityEvidence:
      "Record the activated INTERACTION channel, profile revision, runtime logging configuration and persistence paths.",
  },
  {
    id: "revocation-scope",
    clauseIds: ["10.8-1", "10.8-2", "10.8-3", "10.8-4", "10.8-5", "10.8-12"],
    method: "executable-coverage",
    setup:
      "Issue an access token with and without a refresh family and, where supported, a multi-grant credential. Revoke a child grant, one access token and an entire family in separate fresh copies.",
    controls: "Keep independent tokens and grants active and prove a valid read before each action.",
    observe:
      "Capture discovery, monotonic acknowledgement, introspection for all linked and unrelated tokens, and surviving grant state after each scope change.",
    applicabilityEvidence:
      "Record RFC 7009 support, token family and multi-grant association, and type of revocation performed.",
  },
  {
    id: "revocation-disposition-atomicity",
    clauseIds: ["10.8-7", "10.8-9", "10.8-10", "10.8-11"],
    method: "executable-coverage",
    setup:
      "Use a revocation request carrying a disposition for a family containing live, ended and consumed grants. Include invalid disposition and reported_at cases. Interrupt or replay around persistence and family revocation.",
    controls:
      "Revoke an equivalent fresh family without disposition and replay the exact successful disposition. Submit altered scope, disposition and report separately.",
    observe:
      "Capture durable scope, credential binding and timestamps, instruction and revocation order, and decisions for exact versus changed replay. For 10.8-11 the passive case reads only the operator's own retained revocation, retry and instruction records; the suite never replays or alters a credential.",
    applicabilityEvidence:
      "Record RFC 7009 support, original scope and credential, and whether each recovery path actually exercises the incomplete write boundary.",
  },
  {
    id: "revoked-client-behavior",
    clauseIds: ["10.8-13", "10.8-14", "10.8-15", "CL-2"],
    method: "executable-coverage",
    setup:
      "Use fresh client sessions for token expiry, refresh-family loss and explicit grant revocation. For expiry and family loss, deliver the same 401 with Bearer invalid_token and structured authentication_error. Keep lifecycle queries unanswered while reading the client's recorded classification.",
    controls:
      "Demonstrate an ordinary read before the failure. To test grant-level cessation after grant_revoked, demonstrate two usable credentials for that grant before revocation and exercise a subsequent read for an independent grant. Missing controls leave the result unverified.",
    observe:
      "Capture the resource server's response separately from the client's classification. On a later ordinary read, capture any reuse of the inactive bearer and, after an explicit grant_revoked error, any request against the revoked grant.",
    applicabilityEvidence: "Record fixture reason for inactive status and actual grant liveness separately.",
  },
  {
    id: "declared-stream-semantics",
    clauseIds: ["12.3-1"],
    method: "deployment-review",
    setup:
      "Inventory declared stream names and the source implementations producing them. Request differing predicates through normal selection and read paths.",
    controls:
      "Include one statically declared derived stream with named semantics and a request that narrows an existing stream without synthesizing a new one.",
    observe:
      "Compare SourceDeclaration snapshots, served names and implementation registration paths for dynamically generated predicate-based streams.",
    applicabilityEvidence: "Record enabled derived streams and how the deployment registers and names them.",
  },
  {
    id: "profile-core-compatibility",
    clauseIds: ["8.17-23"],
    method: "specification-review",
    profileScope: "Each companion profile defining behavior for Core 0.1",
    setup:
      "Pin the companion profile and compare its normative definitions of 0.1 requests, responses, grant enforcement and Core members with the locked contract.",
    controls:
      "Include one genuinely additive profile-owned field and an independently specified incompatible contract with a distinct identifier.",
    observe: "Record exact citations for every changed rule and any associated compatibility vectors.",
    applicabilityEvidence:
      "Record the profile and Core revisions and whether the profile uses the Core 0.1 identifier.",
  },
  {
    id: "revocation-propagation-to-resource-reads",
    clauseIds: ["10.8-12a"],
    method: "executable-coverage",
    setup:
      "Warm read enforcement with an active token for a seeded grant. Acknowledge revocation, then retry each authorized resource operation at the propagation deadline. Where supported, repeat with a credential carrying one revoked and one unaffected grant.",
    controls:
      "Prove each read succeeds before revocation and that the unaffected grant still reads within its own scope.",
    observe:
      "Capture the revocation acknowledgement and RS response timestamps, the HTTP status and Bearer challenge for the sole-grant token, and the grant-scoped results for the multi-grant control.",
    applicabilityEvidence:
      "Record actual token-to-grant associations, deployment cache timing and enabled read operations.",
  },
  {
    id: "grant-integrity-boundary",
    clauseIds: ["10.3-1"],
    method: "mixed-evidence",
    setup:
      "Issue a valid grant for a known narrower scope. In disposable state, change one constraint at a configured trust boundary and read the actual enforcement result. The executable half reads the operator's archived storage and read audit for one such synthetic trial. It sends nothing and corrupts nothing.",
    controls:
      "Use the original authenticated grant and a different authorized wider grant. Match each role's decision to its record by digest. Exercise authorized changes through normal consent.",
    observe:
      "Capture each role's own recorded decision for the original, the corrupted and the wider record, integrity checks or failures, and any disclosed records after the altered state is presented. Digests and scope labels only.",
    applicabilityEvidence: "Inventory the actual grant storage and transport trust boundaries.",
    review:
      "Review integrity protections at each deployed boundary. Core does not prescribe a grant signature or encoding, and one failed altered-grant trial cannot establish the posture for other boundaries.",
  },
];
