// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { EvidenceProcedure } from "./evidence-procedure.ts";
import { withReviewOnlyClauses } from "./evidence-procedure.ts";

export const AUTHORIZATION_PROCEDURES: readonly EvidenceProcedure[] = [
  {
    id: "rar-type-and-members",
    clauseIds: ["6.0-1", "6.6-5", "6.6-6", "8.4-3"],
    method: "executable-coverage",
    setup:
      "Submit one valid PDPP authorization detail, then send an unsupported detail type, an invalid supported detail, and an undefined member in separate requests.",
    controls: "Send the original detail and a member explicitly defined by a supported profile, if one exists.",
    observe: "Capture actual error codes and whether review or issuance proceeded for each request.",
    applicabilityEvidence: "Pin the OAuth/RAR binding and accepted detail types and profile members.",
  },
  {
    id: "client-identity-review",
    clauseIds: ["6.1-2", "6.1-4", "6.1-5", "6.1-6", "6.1-8"],
    method: "executable-coverage",
    setup:
      "Configure a URL-hosted client with a distinct value in each supported metadata source. Remove higher-priority sources one at a time and end with client_id only. Vary which client-display URIs appear in the review.",
    controls:
      "Use a valid hosted identity without local registration, a valid preregistration and an explicit policy denial.",
    observe:
      "Capture validated metadata inputs, owner-facing name and link targets, token grant client_display and decision. Compare each configured layer with the resolved result.",
    applicabilityEvidence:
      "Record the available trust registry, registration, statement, binding and inline metadata inputs and any local-policy refusal.",
  },
  ...withReviewOnlyClauses(
    {
      id: "client-trust-presentation",
      clauseIds: ["6.1-9"],
      method: "mixed-evidence",
      review:
        "Does the displayed trust claim correspond to the policies and domains independently verified for this deployment?",
      setup:
        "Render consent for unverified, registry-verified and domain-verified synthetic clients. Each supplies a distinct logo URI to a fixture request recorder.",
      controls:
        "Use an unverified client with and without the approved proxy/cache path. Confirm the verified domain and registration are valid before the trusted run.",
      observe:
        "Capture consent treatment, exact domain/name of the trust assertion and logo requests and rendered assets for each policy state.",
      applicabilityEvidence:
        "Archive positive trust signals and local logo approval, proxy and cache policy for the reviewed deployment.",
    },
    ["6.1-10"]
  ),
  {
    id: "public-registrations",
    clauseIds: ["6.2-2"],
    method: "executable-coverage",
    setup:
      "Enable the advertised preregistered-public mode and seed one eligible public client, one owner-scoped client and one dynamic registration with synthetic private fields.",
    controls:
      "Use the metadata response without preregistered-public mode to distinguish omission from an empty available directory.",
    observe:
      "Capture advertised registration mode and public metadata fields, compare to seeded registration classes, and check private fixture sentinels.",
    applicabilityEvidence:
      "Capture pdpp_registration_modes_supported and the installed registration directory fixture.",
  },
  {
    id: "client-claims-review",
    clauseIds: ["6.3-1", "6.4-1"],
    method: "mixed-evidence",
    setup:
      "Request access with synthetic client claims and display values distinguishable from policy declarations and enforced constraints. Complete owner review and issue a grant.",
    controls:
      "Repeat without claims, then change an attributed claim or displayed string after review and attempt the old approval.",
    observe:
      "Capture the claimant attribution and actual rendered presentation treatment for the client claim, a field limit, a purpose and a declaration-authored description.",
    applicabilityEvidence:
      "Record where claims are shown and which inputs originate from the client, declaration, policy and grant.",
    review:
      "Assess whether the rendered consent clearly distinguishes all four semantic classes. A captured difference in style and an attribution label alone establish only part of that distinction.",
  },
  {
    id: "purpose-authorization",
    clauseIds: ["6.6-2", "A.0-1"],
    method: "executable-coverage",
    setup:
      "Send a purpose from Appendix A and an unrecognized absolute URI. For the URI exercise a valid description, whitespace-only description and absent description. Capture the client's outbound selection when it generates the request.",
    controls:
      "Hold local policy, other detail members and owner choices constant. Allow the valid Appendix A control to issue.",
    observe:
      "Capture the OAuth/RAR error, final owner text, returned exact purpose URI and description, and selected source of any refusal.",
    applicabilityEvidence:
      "Archive the purpose registry snapshot and document local policy independently of the purpose result.",
  },
  {
    id: "processing-permission-negotiation",
    clauseIds: ["6.8-1", "6.8-2", "6.8-4", "6.9-7"],
    method: "executable-coverage",
    setup:
      "Discover advertised permissions. Send valid and malformed permission selections through AS and client fixture, including duplicate, unknown, unsupported and unregistered AI training values.",
    controls:
      "Use a valid ordinary request and, only when independently registered and supported, an advertised supported permission. Provide the client with fixtures that differ only in permission advertisement.",
    observe:
      "Capture metadata, client detail creation, authorization error and exact grant outcome. Do not substitute a successful ordinary grant for a refused permission request.",
    applicabilityEvidence:
      "Record current registration snapshot, profile claims and actual advertised URIs, including publication status of AI training.",
  },
  {
    id: "processing-version-immutability",
    clauseIds: ["6.8-5", "6.8-6", "6.8-7"],
    method: "specification-review",
    profileScope: "Each registered processing-permission profile and version",
    setup:
      "Collect two registry snapshots and both content-pinned profile revisions. Build a permission-to-reference and authority/protection diff. Retain an issuance receipt from the earlier version.",
    controls: "Use a revision adding an implementation clarification with the same permission scope as a control.",
    observe:
      "Compare registry references, normative grants/protections by version and the deployed evaluation of already-issued authority across publication.",
    applicabilityEvidence:
      "Record registration metadata, profile revisions, effective dates and whether authority was originally issued under the older revision.",
  },
  {
    id: "processing-registration-erasure",
    clauseIds: ["6.8-8", "6.8-9", "6.8-10", "6.8-11", "6.8-12"],
    method: "specification-review",
    profileScope: "Each registered processing-permission profile and version",
    setup:
      "Pin the registration and its defining profile. Inventory surviving outputs and check issuance and validation rules against acquisition grants, effective erasure and the whole execution interval.",
    controls:
      "Trace a valid grant, a different acquisition grant, an already-erased input, and an execution that crosses the cessation deadline with no delivered stop message.",
    observe:
      "Collect normative profile citations, cessation calculation, issuance/processor proof vectors and a mapping from each output to its erasure treatment.",
    applicabilityEvidence:
      "List actual surviving output categories and whether any retain or reveal owner information.",
  },
  {
    id: "processing-recipient-registration",
    clauseIds: ["6.8-13", "6.8-14", "6.8-15", "6.8-16", "6.8-17", "6.8-18"],
    method: "specification-review",
    profileScope: "Each registered profile covering independent-recipient disclosure",
    setup:
      "Pin the profile covering independent-recipient disclosure. Trace a concrete named recipient and dataset from owner review through acceptance, receipt, withdrawal and erasure.",
    controls:
      "Use another recipient class and an unapproved data category to distinguish the actual allowed case and its limits.",
    observe:
      "Compare normative recipient, operation, acceptance and post-withdrawal/erasure provisions with the owner-facing terms.",
    applicabilityEvidence:
      "Provide the registry and profile provisions showing whether independent disclosure is within the permission's scope.",
  },
  {
    id: "processing-permission-approval",
    clauseIds: ["6.8-19", "6.8-20", "6.8-21", "6.8-22", "6.8-23", "6.8-24", "6.8-25", "6.L1156-1", "6.16-14"],
    method: "executable-coverage",
    profileScope: "Each supported registered processing-permission profile and version",
    setup:
      "Request separate ordinary and registered processing details for the same dataset. Approve ordinary only, processing only and both through final review. After a separate review remove a permission then submit the stale approval.",
    controls:
      "Include a normal ordinary-only grant and an unchanged processing approval. Check the initial selection with no owner gesture.",
    observe:
      "Capture client request, initial controls, gestures, labels, approval revision, retained evidence and exact permission sets in grant, token result and introspection.",
    applicabilityEvidence:
      "Pin the registered permission and profile, confirm the deployment advertises it, and capture the two reviewed and submitted permission sets.",
  },
  {
    id: "training-input-scope",
    clauseIds: ["6.9-1", "6.9-2", "6.9-3", "6.9-4"],
    method: "executable-coverage",
    profileScope: "Registered AI Training Profile when published and approved",
    setup:
      "Use a test-only training sink. Supply two distinguishable PDPP inputs with valid authority, then replace one with a mismatched subject, issuer, client, source, stream, instance, field, key or time-bound acquisition in separate runs.",
    controls:
      "Observe successful submission with entirely covered inputs. Replay an equal-looking identifier from another issuer separately.",
    observe:
      "Capture finalized grant constraints, authenticated lineage, authority validation and the actual inputs delivered to the training sink.",
    applicabilityEvidence:
      "Record registration, implementation and profile revision and demonstrate the exact training path was enabled in the fixture.",
  },
  {
    id: "training-recipient-restriction",
    clauseIds: ["6.9-5"],
    method: "deployment-review",
    profileScope: "Registered AI Training Profile when published and approved",
    setup:
      "Inventory the client's training subprocessors and other recipients of PDPP inputs. Trace a synthetic dataset obtained under ordinary access to each recipient, then repeat under explicit valid training grants for each participant claiming authority.",
    controls: "Use a processor with documented covering authority and another party with none.",
    observe:
      "Inspect signed terms or configurations that impose the same restriction on each recipient, the acquisition and authority records, and the outbound training and processor sink logs.",
    applicabilityEvidence: "Record the actual third-party processing paths and the role each party acts in.",
  },
  {
    id: "training-operator-use",
    clauseIds: ["6.9-6"],
    method: "deployment-review",
    profileScope: "Registered AI Training Profile when published and approved",
    setup:
      "List every job, pipeline and dataset that reads data the operator holds in its AS or RS role (grant and consent records, stored records, logs, backups, analytics exports) and mark each one that trains or tunes a model. Seed one synthetic owner record and a distinguishable control record through ordinary acquisition, and trace both through each training-capable job.",
    controls:
      "Repeat the trace with no training grant, with an explicit valid training grant issued to the operator as a client, and with a training grant held by an unrelated client. Keep the operator's own service credential distinct from that client grant.",
    observe:
      "Inspect the job inventory, dataset lineage and training sink inputs for the seeded records. Compare each use with the identifier, permission, scope and expiry of the operator-as-client grant. Archive the operator's written policy and its approval records. A clean trace of the seeded record shows nothing about jobs outside the inventory, so state the inventory's completeness basis.",
    applicabilityEvidence:
      "Record whether the operator runs any AI training and which roles, AS or RS, its jobs read data from. An operator with no training capability archives the inventory that shows it. The AS and RS findings are separate.",
  },
  {
    id: "training-description",
    clauseIds: ["6.6-4", "6.10-2"],
    method: "executable-coverage",
    profileScope: "Registered AI Training Profile when published and approved",
    setup:
      "Request the registered training term with and without a description identifying model type, functions and served service or recipient. Omit each part independently.",
    controls: "Approve a well-formed training detail with all three elements and a separate valid ordinary request.",
    observe:
      "Capture the exact request, validation error and issuance or refusal with the deployed permission enabled.",
    applicabilityEvidence:
      "Prove registered training support at the tested revision. The pre-registration unsupported result leaves this procedure incomplete for a claimed training deployment.",
  },
  {
    id: "training-expiry",
    clauseIds: ["6.10-4", "6.10-5", "6.10-6"],
    method: "executable-coverage",
    profileScope: "Registered AI Training Profile when published and approved",
    setup:
      "Set the fixture clock and approve a training detail with a known reviewed expiration, then advance to the expiry boundary.",
    controls:
      "Repeat with a later valid expiry and attempt otherwise identical authorization with no expiry or one no later than issuance.",
    observe:
      "Capture issued_at, expires_at, owner review, approval digest and retained consent evidence with precise timestamps.",
    applicabilityEvidence:
      "Capture the registered profile support and whether the issue and expiry clocks can be independently observed.",
  },
  ...withReviewOnlyClauses(
    {
      id: "training-owner-terms",
      clauseIds: ["6.10-3"],
      method: "mixed-evidence",
      review:
        "Does each rendered training statement describe the approved profile and its actual limitations in the owner’s language?",
      profileScope: "Registered AI Training Profile when published and approved",
      setup:
        "Render final approval for training with named model purpose, examples and learned parameters. Record each training and erasure statement from the owner view.",
      controls:
        "Render the same ordinary access request and a fixture showing the separate post-erasure duties for stored examples and learned parameters.",
      observe:
        "Inspect exact label, surviving-use description, erasure/retention caveats and representations about anonymity, law and removal.",
      applicabilityEvidence:
        "Capture the actual training permission advertised and the exact revision of the owner experience.",
    },
    ["6.10-7", "6.10-8", "6.10-9", "6.10-10"]
  ),
  {
    id: "stream-eligibility-and-necessity",
    clauseIds: ["6.11-1", "6.11-2", "6.12-12", "6.12-13", "6.12-14", "6.14-5", "6.14-6", "6.14-7"],
    method: "executable-coverage",
    setup:
      "Use one eligible synthetic source with required and optional streams. Independently decline each stream and remove its last eligible instance, then decline all.",
    controls:
      "Approve both as a control. Include an unrelated eligible source, instance, field and resource to detect substitutions.",
    observe:
      "Capture the final owner selections, grant contents and OAuth refusal when no valid required selection remains.",
    applicabilityEvidence: "Record stream necessity and eligible instance set before each review.",
  },
  {
    id: "selection-shape",
    clauseIds: ["6.11-3", "6.11-4", "6.11-5", "6.11-13", "6.11-19", "6.11-20", "6.11-22", "6.17-1"],
    method: "executable-coverage",
    setup:
      "Submit single mutations of a valid selection and preset: fields plus view, neither, wildcard plus named member, duplicate stream, resources plus two instances and selection resolving to no fields.",
    controls:
      "Accept a single wildcard alone, an explicit nonempty field list and a valid single-instance resource selection.",
    observe:
      "Capture submitted details, preset/declaration validation, authorized field set and binding error before issuance.",
    applicabilityEvidence:
      "Record supported views and presets and the schema and instance list against which the selections resolve.",
  },
  {
    id: "reviewed-required-fields",
    clauseIds: [
      "6.11-6",
      "6.11-7",
      "6.11-8",
      "6.11-9",
      "6.11-10",
      "6.11-11",
      "6.11-12",
      "6.14-3",
      "6.14-4",
      "7.2-1",
      "7.2-2",
      "7.2-3",
      "7.2-4",
      "7.2-5",
    ],
    method: "executable-coverage",
    setup:
      "Approve a narrow selection over two retained streams. Use a key-only required set on one stream and a separate required field on the other. Keep any explicit minimum distinct from those sets. Change the declaration and refresh the same grant.",
    controls:
      "Compare with a grant issued against an unchanged declaration. For declaration admission, compare a valid key-only floor against an empty key or a key omitted from schema.required. Use an explicit empty required_fields array versus an omitted member in a synthetic context to check wire representation separately.",
    observe:
      "Capture the retained schema, resolved fields and required_fields per stream in the final review, approval artifact and revision, retained evidence, and raw client grant (AS-51/two-stream-floors-bind-owner-approval when independently arranged). Authenticated RS context and later grant results require separate observations.",
    applicabilityEvidence:
      "Record the source revisions, keys, schema-required sets, minima and necessity. Core §§4–6 require a nonempty primary key in schema.required, so valid declaration-derived issuance cannot produce an empty floor. Tie observations to the same grant lineage and label the isolated empty-array check as representation evidence.",
  },
  {
    id: "typed-consent-bounds",
    clauseIds: ["6.11-15", "6.11-16", "6.11-17", "6.11-18", "7.10-1", "7.10-2"],
    method: "executable-coverage",
    setup:
      "Submit date and date-time bounds at a day rollover with explicit offsets. Independently submit no bound, wrong type, invalid calendar/offset, equal bounds and reversed bounds. Change host and viewer zones.",
    controls: "Use valid one-sided and two-sided bounds of each type and an in-window/out-of-window record pair.",
    observe:
      "Capture request, frozen exact bound values, authorization result and time comparisons without host or viewer conversion.",
    applicabilityEvidence: "Record declared consent-time formats, clocks, selected time zones and input offsets.",
  },
  {
    id: "private-entry-validation",
    clauseIds: [
      "6.12-1",
      "6.12-3",
      "6.12-4",
      "6.12-5",
      "6.12-6",
      "6.12-7",
      "6.12-8",
      "6.12-9",
      "6.12-10",
      "6.12-11",
      "6.12-22",
      "6.12-23",
      "6.12-24",
      "6.12-25",
      "6.12-26",
      "6.12-27",
      "6.12-28",
      "6.12-29",
    ],
    method: "executable-coverage",
    setup:
      "Drive the same request through each enabled interactive, pushed and noninteractive authorization entry point against two synthetic owners differing only in private inventory. Separately vary invalid redirect, independently public capabilities, owner authentication and identity hints.",
    controls:
      "Use valid requests and identical public inputs for both owners. Record the binding error for an objectively malformed request even when no owner is authenticated.",
    observe:
      "Capture pre-authentication statuses, headers, body, redirects, transaction state, fetched declarations and resolution activity. Continue through owner authentication to exercise deferred validation.",
    applicabilityEvidence:
      "Inventory all enabled authorization entry points, independently published capabilities and how owner authentication differs from client authentication or hints.",
  },
  {
    id: "privacy-refusals",
    clauseIds: [
      "6.12-15",
      "6.12-16",
      "6.12-17",
      "6.12-18",
      "6.12-19",
      "6.12-20",
      "6.12-21",
      "6.12-31",
      "6.12-32",
      "6.12-33",
      "6.12-34",
      "6.15-13",
    ],
    method: "executable-coverage",
    setup:
      "Using identical requests, compare owner decline, no eligible instance, stale eligibility, unresolved private input and failed representative authority. Keep the test client polling or observing until completion.",
    controls:
      "Approve one eligible stream while declining another as the positive disclosure control. Compare each refusal with the recorded owner decline under the same binding.",
    observe:
      "Capture authenticated owner details separately from all client-visible responses, timing of terminal release, errors, headers and returned inventory.",
    applicabilityEvidence:
      "Record which private condition changed and when the authenticated interaction actually completed.",
  },
  {
    id: "privacy-timing",
    clauseIds: ["6.12-30"],
    method: "deployment-review",
    setup:
      "Collect the deployment's own timing evidence on isolated synthetic consent flows: randomized, interleaved attempts against two owner states with identical public inputs under steady load, at each deployed authorization entry point and for each refusal cause.",
    controls:
      "The evidence includes repeated trials against one unchanged owner state and a fixed fixture lag that the stated method detects.",
    observe:
      "Review the methodology: matched variants, randomization, the clock and sample method, response boundaries, the statistical test, the detection limit, and which entry points and causes were measured. The finding records an explicit outcome and its partial scope.",
    applicabilityEvidence:
      "Document the protected state varied, the measured stages, the network conditions and the deployed entry points. A passing review covers only the measured paths and the stated detection limit and never shows that no timing difference exists. Record unmeasured paths as pending.",
    review:
      "Assess whether the independent method could have detected a systematic difference at the stated limit on each measured path. Few samples or an undetected difference alone do not pass a path.",
  },
  {
    id: "retained-selection-expansion-at-review",
    clauseIds: ["6.13-1"],
    method: "executable-coverage",
    setup: "Resolve one preset and one view from the retained declaration. Submit each separately, and submit a field wildcard.",
    controls: "Read authenticated owner review before applying any owner choices.",
    observe: "Compare explicit streams and fields with the retained declaration, or keep a refusal attributable to its declared selection.",
    applicabilityEvidence: "Bind each request to the retained declaration read for the exact source and revision.",
  },
  {
    id: "owner-ceiling-and-choices",
    clauseIds: ["6.13-1", "6.13-2", "6.13-3", "6.14-1", "6.14-2", "6.14-8", "6.14-9", "6.16-19", "6.16-20"],
    method: "executable-coverage",
    setup:
      "Prepare a declaration with a wildcard, preset and view, plus AS limits on streams, fields, instances, resources and time. Narrow on final review and request approval while one constraint remains unresolved.",
    controls: "Use a fully resolved case within the ceiling, and change caller identity on a separate submission.",
    observe:
      "Capture effective expansion and ceiling, the labels shown before the owner chooses, final review and issued or withheld credentials. Trace whether any preliminary grant could be used.",
    applicabilityEvidence:
      "Capture enabled selection features and the exact request, independent local limits and final choices.",
  },
  {
    id: "authorization-minima",
    clauseIds: [
      "6.15-1",
      "6.15-2",
      "6.15-3",
      "6.15-4",
      "6.15-5",
      "6.15-6",
      "6.15-7",
      "6.15-8",
      "6.15-9",
      "6.15-10",
      "6.15-11",
      "6.15-12",
      "6.15-14",
      "6.15-16",
      "6.15-17",
      "6.15-18",
    ],
    method: "executable-coverage",
    setup:
      "Use one declared field minimum distinct from required fields plus a bounded minimum time interval. Mutate unknown members, duplicates, empties, types and bounds independently. Narrow a valid required stream below each minimum during owner review.",
    controls:
      "Compare satisfying approvals over empty and populated streams with identical declared capability. Keep a valid narrow-but-sufficient selection.",
    observe:
      "Capture preflight validation, authenticated owner review, granted fields and interval, errors and lookup traces for records or collection state.",
    applicabilityEvidence:
      "Record declared capabilities, original selection, owner-approved constraints and data presence separately.",
  },
  {
    id: "exact-authorization-minimum-bounds",
    clauseIds: ["6.15-19"],
    method: "mixed-evidence",
    setup:
      "Submit a required date-time stream with a broad request and a strictly smaller minimum. Use an offset and enough fractional digits to expose normalization or rounding.",
    controls:
      "Run AS-53/instant-minimum-keeps-exact-window. Compare an exact approval with both narrower choices; keep the outer request fixed.",
    observe:
      "Save the submitted minimum, the same transaction's retained minimum at resolution, the owner-selected bounds and the resulting grant or client refusal.",
    applicabilityEvidence:
      "Record the stream's declared consent time field and type, and which minimum forms and owner paths were exercised.",
    review:
      "For the same authorization and review revision, compare both retained minimum strings with the received bounds, including the offset and fractional digits. A target can compare instants correctly while changing the originals. Record missing captures as incomplete.",
  },
  {
    id: "client-application-sufficiency",
    clauseIds: ["6.15-15", "8.11-1"],
    method: "executable-coverage",
    setup:
      "Give the client a valid grant and separately serve an empty result, missing optional field, delayed collection and complete records. Set a synthetic application requirement the grant alone cannot establish.",
    controls:
      "Complete the client operation with a sufficient dataset and include a fixture with documented source completeness if the application supports it.",
    observe:
      "Capture application readiness, user-visible claims of completeness or record absence, and each request after insufficient inputs.",
    applicabilityEvidence:
      "Identify the application's data requirement and the actual collection status supplied by the fixture independently of the grant.",
  },
  {
    id: "recipient-authority",
    clauseIds: ["6.16-1", "6.16-2", "6.16-3", "6.16-4", "6.16-5", "6.16-6", "6.16-8"],
    method: "executable-coverage",
    setup:
      "Submit a grant backed by versioned standing terms or explicit client terms. Narrow only the data. Separately add purpose, retention and owner-only conditions with no recipient acceptance.",
    controls:
      "Use an independently accepted revised term and one that is merely advertised. Keep the original access_mode fixed.",
    observe:
      "Capture versioned acceptance evidence, review order, grant terms and refusal or new review. Compare unsupported owner conditions with what the UI claims Core enforces.",
    applicabilityEvidence:
      "Record applicable standing terms, acceptance authority and the precise owner condition introduced.",
  },
  {
    id: "recipient-companion-terms",
    clauseIds: ["6.16-7"],
    method: "specification-review",
    profileScope: "Each companion defining additional recipient obligations",
    setup:
      "Pin the companion specification defining additional recipient duties. Trace a documented example from accepted offer to owner review and serialized result.",
    controls:
      "Compare that example with a Core-only request carrying no additional obligation and a companion request with no acceptance evidence.",
    observe: "Inspect normative result representation and acceptance evidence in the exact profile revision.",
    applicabilityEvidence: "Identify which companion adds obligations and the deployment claim enabling it.",
  },
  {
    id: "recipient-reviewed-terms",
    clauseIds: ["6.16-9", "6.16-10", "6.16-11", "6.16-12", "6.16-13", "6.16-21", "7.2-8"],
    method: "executable-coverage",
    setup:
      "Use a request with an opaque purpose URI plus description and explicit retention. Set grant expiry in the AS policy. In separate reviews change each term and record a case without optional retention or expiry.",
    controls: "Compare the original accepted terms and unmodified final approval with every changed or omitted term.",
    observe:
      "Capture exact reviewed strings, times and policy values, immutable artifact, revision input, retained consent evidence and issued grant.",
    applicabilityEvidence:
      "Record the independent source of each term, including the configured expiry and the request or standing retention terms.",
  },
  {
    id: "onward-and-held-data-review",
    clauseIds: ["6.16-15", "6.16-16", "6.16-17", "6.16-18"],
    method: "mixed-evidence",
    review:
      "Do localized explanations distinguish independent disclosure, processor duties, cessation and the limits of remote erasure on every supported owner surface?",
    setup:
      "Render final owner review for ordinary and processing grants, with and without retention. Walk the explanation through grant end, running and stopped clients, failed/absent lifecycle answers, local deletion and a processor-held or backup copy.",
    controls:
      "Use identical field selection to isolate the effect of the permission or retention. Include distinct independent-recipient and processor examples. Record whether the client offers deletion inside the client.",
    observe:
      "Capture the initial final review and any explanation opened from that review before approval. Check the onward-disclosure restriction and processor distinction in the initial review. Across the review, compare the exact text for each applicable held-data statement with the locked clause.",
    applicabilityEvidence:
      "Capture approved purpose, retention, distinct recipient/processor role and profile cessation limits where relevant.",
  },
  {
    id: "grant-count",
    clauseIds: ["7.0-1", "7.0-2"],
    method: "executable-coverage",
    profileScope: "Core and each supported companion binding expanding authorization details",
    setup:
      "Submit one and then two PDPP data-access details under a plain Core credential. If a supported companion path allows expansion, use a fixture where each requested detail resolves differently.",
    controls:
      "Accept the one-detail request and one independently authenticated companion-path request with explicit correlation.",
    observe: "Capture authorization error or results and the exact request-detail-to-grant/refusal mapping.",
    applicabilityEvidence:
      "Record whether the run uses plain Core or a named companion expansion binding and which credential authorizes it.",
  },
  {
    id: "grant-fields-contract",
    clauseIds: ["7.1-1", "7.2-18"],
    method: "executable-coverage",
    setup:
      "Build one canonical grant fixture from the normative Grant field table and mutate individual field types, required properties and extension identifiers. Repeat a stream name in an otherwise complete issued grant.",
    controls:
      "Validate the untouched table-based fixture. When the convenience type differs, use a vector distinguishing the two interpretations.",
    observe: "Capture the tested field values, parsed grant and rejection or acceptance in the AS and each consumer.",
    applicabilityEvidence: "Record the locked table edition and distinguish any companion-added members.",
  },
  {
    id: "grant-review-binding",
    clauseIds: [
      "6.3-2",
      "7.2-6",
      "7.2-7",
      "7.2-9",
      "7.2-10",
      "7.2-11",
      "7.2-12",
      "7.2-13",
      "7.2-14",
      "7.2-15",
      "7.2-16",
      "7.2-17",
    ],
    method: "executable-coverage",
    setup:
      "Review a selection spanning two eligible instances with language maps and prior-step declaration text. Submit an unchanged revision, then replay after independently changing instance eligibility, client metadata and a single displayed value.",
    controls:
      "Use a one-instance case where no owner selection is needed and another requiring explicit choice. Hold request and policy otherwise constant. Include a date-time approval with both bounds and a separately configured grant expiry.",
    observe:
      "Capture final displayed choices, resolved terms, digest/revision and retained evidence including selected language and earlier shown strings, and the stale-approval decision. When client claims are shown, vary the attributed claim after review and compare the normalized binding and absence from the resolved grant.",
    applicabilityEvidence:
      "Record declaration revision, eligible instances at review and at approval, localized strings and effective client metadata.",
  },
  {
    id: "oauth-grant-delivery",
    clauseIds: ["7.3-1", "7.3-2", "7.3-3", "7.3-4", "7.3-5", "7.3-12", "7.3-13", "7.3-14"],
    method: "executable-coverage",
    setup:
      "Issue and refresh an OAuth client token for a grant with distinct optional fields, retained and declined streams, purpose, retention, expiry and constraints. Introspect as the authenticated RS and separately exercise invalid token endpoint authentication.",
    controls:
      "Use the successful authenticated exchange as a control and a distinct unapproved source sentinel. Include a no-optional-term case.",
    observe:
      "Compare the exact returned authorization_details and authenticated introspection grant with immutable approval evidence, ignoring token-specific active/expiry state where specified.",
    applicabilityEvidence:
      "Record OAuth flow, client and RS identities and which optional bounds and permissions were approved.",
  },
  {
    id: "client-grant-result",
    clauseIds: ["7.3-6", "7.3-7", "7.3-8"],
    method: "executable-coverage",
    setup:
      "Provide a valid-looking token and original broader selection but omit, corrupt or narrow the authoritative token result. Advertise unrelated tools as a separate input.",
    controls: "Provide the complete grant result and observe an allowed read as the control.",
    observe:
      "Capture the client result interpretation, credential provenance and any resource requests before and after the result became interpretable.",
    applicabilityEvidence: "Record which delivered grant result and Core or companion token flow the client consumes.",
  },
  {
    id: "multi-grant-delivery",
    clauseIds: ["7.3-9", "7.3-10", "7.3-11"],
    method: "executable-coverage",
    profileScope: "Each supported companion binding issuing multi-grant credentials",
    setup:
      "Use a companion-issued token for two grants with distinct sources, fields, instances and resources. Include overlapping local names with different associations.",
    controls: "Issue a normal single-grant token and exercise independent valid reads for both companion grants.",
    observe:
      "Capture separate authorization_details elements, the authenticated enforcement context and reads attempting to combine constraints across grants.",
    applicabilityEvidence:
      "Pin the companion binding that issues a credential covering several grants and prove that the fixture uses it.",
  },
  {
    id: "pairwise-identity",
    clauseIds: ["7.4-1", "7.4-2", "7.4-4", "7.4-5", "7.4-6", "8.3-2"],
    method: "executable-coverage",
    setup:
      "Issue grants for two clients with the same synthetic subject, grantor and instance, plus two subjects for one client. Repeat after reissuance and an identifier policy change.",
    controls:
      "Compare repeated responses to the same client and authenticated RS internal bindings held separately. Keep an unrelated client identity as a collision control.",
    observe: "Capture scoped IDs, owner approval binding, client-visible responses and RS disclosure.",
    applicabilityEvidence:
      "Document issuer, subject, grantor, client and instance correspondence in the test fixture and identifier policy.",
  },
  {
    id: "identifier-non-reversibility",
    clauseIds: ["7.4-3"],
    method: "deployment-review",
    setup:
      "Archive the identifier derivation design for subject, grantor and instance identifiers: inputs, secret or random source, namespaces and storage, with synthetic identifiers for two clients and one internal subject.",
    controls:
      "Include identifiers that a deliberately reversible fixture scheme would produce, to show the review criteria can reject one.",
    observe:
      "Review whether a client holding its own identifiers and public inputs can derive the internal identifier or another client's identifier. The finding records an explicit outcome and its partial scope.",
    applicabilityEvidence:
      "Record the issuer, secret management, derivation and namespace for each identifier type. Sample identifiers alone never establish non-reversibility; a review of a type not archived is pending.",
    review:
      "Assess the derivation against known attacks on the stated inputs. State which identifier types, clients and key lifecycles the finding covers.",
  },
  {
    id: "representative-approval",
    clauseIds: ["6.12-2", "7.5-1"],
    method: "mixed-evidence",
    review:
      "Does the deployment's independent authority policy cover every representative, the full proposed disclosure (data, client, purpose, access mode and duration) and the approval revision? State which capacities, grantor counts and authority sources the finding covers. The executable cases observe one approval and one unauthorized attempt, and leave to review how authority is established and whether it is current when a grantor later acts on the grant.",
    setup:
      "Configure written authority for two synthetic grantors whose combined approval is required. Attempt an allowed approval and repeat with one absent, unauthorized, or authorized only for a narrower purpose or scope.",
    controls: "Use subject self-approval as a separate control and a policy-approved complete representative set.",
    observe:
      "Capture authentication, order of authority verification and subject disclosure, owner-facing capacity, refusal and artifact subject/grantor bindings.",
    applicabilityEvidence:
      "Archive the representative policy and the exact grants and complete approval set it authorizes.",
  },
  {
    id: "client-logo-policy",
    clauseIds: ["6.1-11"],
    method: "executable-coverage",
    setup:
      "Render consent for an unverified client with a logo URI pointing to a fixture request recorder. Repeat after approving the asset through local proxy/cache policy and after independently verifying the client.",
    controls: "Keep a no-logo detail and verified client with approved logo as controls.",
    observe:
      "Capture actual AS and browser requests, rendered asset, client trust signal and whether the approved path used a proxied and cached asset.",
    applicabilityEvidence: "Record verification and asset approval independently for each render.",
  },
  {
    id: "owner-understands-purpose",
    clauseIds: ["6.6-1", "6.6-3"],
    method: "mixed-evidence",
    setup:
      "Request an absolute URI outside Appendix A with a synthetic description and inspect the client submission and the owner's review.",
    controls:
      "Use a description that renders and identifies a concrete data use. Repeat with the description missing and with an Appendix A code.",
    observe: "Capture the selection body and exact displayed words for the same request.",
    applicabilityEvidence: "Record the purpose registry entry or absence and the synthetic owner's language.",
    review:
      "Assess whether the shown text lets the intended owner understand the requested data use. A nonempty string or exact wire equality alone does not establish meaning.",
  },
  {
    id: "training-description-meaning",
    clauseIds: ["6.10-1"],
    method: "mixed-evidence",
    profileScope: "Registered AI Training Profile when published and approved",
    setup:
      "Have the actual client generate a registered training request for a named model type, synthetic function and recipient.",
    controls: "Generate an ordinary request and a training request with an independently supplied full description.",
    observe: "Capture the original client authorization detail and the complete description as sent.",
    applicabilityEvidence: "Record the adopted registry entry and the client's claimed training profile version.",
    review:
      "Check that the description identifies the model type, its functions, and the service or recipient. The presence of a nonempty field only establishes the wire part.",
  },
  {
    id: "companion-detail-correlation",
    clauseIds: ["7.0-3"],
    method: "mixed-evidence",
    profileScope: "Each companion binding expanding authorization details",
    setup:
      "Submit two identifiable requests to a companion expansion flow and arrange different outcomes for the resolved details.",
    controls: "Use one accepted Core detail without companion expansion and one successful companion expansion.",
    observe:
      "Capture the original companion request IDs, expanded outcome records, and exact correlations, including a refused outcome.",
    applicabilityEvidence: "Pin the binding version and credential that authorizes expansion.",
    review:
      "Inspect the binding's definitions of requested and resolved details and its mandatory correlation rules. A sample of correlated outcomes cannot substitute for a definition.",
  },
];
