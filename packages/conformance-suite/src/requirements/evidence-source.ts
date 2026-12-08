// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { EvidenceProcedure } from "./evidence-procedure.ts";

export const SOURCE_PROCEDURES: readonly EvidenceProcedure[] = [
  {
    id: "separated-introspection",
    clauseIds: ["2.2-1", "2.2-2", "8.3-8", "9.1-18", "10.2-1"],
    method: "executable-coverage",
    setup:
      "Deploy a separated RS with a controllable introspection endpoint and a fully resolved grant. Keep the RS and AS clocks aligned and record all AS calls made by the RS for one allowed and one denied read.",
    controls:
      "Serve a complete authenticated result first. Then remove one enforcement fact and keep any alternate AS endpoint instrumented.",
    observe:
      "Capture endpoint authentication, the introspection body, the RS result and every AS call made during each read. For the AS role, compare an authenticated RS exchange with missing and incorrect authentication and check the complete context, including instance bindings, against independently issued client and owner scopes.",
    applicabilityEvidence:
      "Record deployment topology and distinguish the separated AS and RS from a co-located control.",
  },
  {
    id: "signed-token-revocation",
    clauseIds: ["2.2-3", "8.3-21", "10.2-2"],
    method: "executable-coverage",
    setup:
      "Take records of a self-contained signed access token that the deployment issued before the run, revoked through its ordinary revocation endpoint and read on one path before and after revocation. Read the AS's issuance, revocation-acknowledgment and status-answer records and the RS's read and status-resolution records. Send nothing and construct no token.",
    controls:
      "Use a second, unrevoked token with the same scope and expiry. It must read the same path close to the revoked read and be reported active. Judge a post-revocation read only after the 60-second positive-result deadline and before token expiry.",
    observe:
      "Judge the AS only from AS records: active before revocation, inactive after its acknowledgment while unexpired. Judge the RS only from RS records: served before revocation, refused with 401 after the deadline, with a recorded status resolution that a separated AS also records. Reject any field outside the artifact contract.",
    applicabilityEvidence:
      "Record whether this deployment issues or accepts self-contained access tokens and how the RS resolves active status. Opaque-only issuance is shown by the issuance record, never by a label in the evidence.",
  },
  {
    id: "processing-registration-contract",
    clauseIds: ["2.5-1", "6.8-3"],
    method: "specification-review",
    profileScope: "Each advertised registered processing-permission profile and version",
    setup:
      "Export advertised and issuable permission URIs and their registry entries. Pin each defining profile and run its complete conformance plan against the deployment and role claiming the permission.",
    controls:
      "Reconcile metadata, enabled issuance paths and the registration list. Include an unimplemented registered permission as a non-advertised control.",
    observe:
      "Inspect the registration, profile verdict by role, advertised URI and grant issuance record for every claimed permission.",
    applicabilityEvidence:
      "Record the registry snapshot, metadata and supported issuance configuration. Record an empty list only when all three agree.",
  },
  {
    id: "live-upstream-scope",
    clauseIds: ["3.0-1"],
    method: "executable-coverage",
    setup:
      "Seed a synthetic upstream with unique markers in allowed and excluded values and grant the RS a narrower upstream scope than the downstream request. Read the upstream's grant record and complete request log, and the downstream reads' replies. Send nothing to a live platform.",
    controls:
      "Add an allowed downstream read that asks only for granted data and receives all of it. Treat a read with no upstream request in its window as served from held data and do not judge it.",
    observe:
      "Compare every upstream request made during each read, and the seeded markers in each reply, with the independently seeded granted scope. Reject any field outside the artifact contract, including upstream credentials.",
    applicabilityEvidence:
      "Inventory routes that read upstream on demand and identify the upstream grant that covers each.",
  },
  {
    id: "recipient-token-custody",
    clauseIds: ["3.0-2"],
    method: "executable-coverage",
    setup:
      "Issue a disposable token to a synthetic recipient. Route an ordinary read through the recipient's client and call its application-facing surface as a caller that holds no grant for that token.",
    controls:
      "Prove the recipient can read directly with its own grant, so a refusal of the ungranted caller shows custody and not a broken client.",
    observe:
      "Scan everything the application-facing surface returned for the token the peer saw, and compare the peer's request log for a token sent on the ungranted caller's behalf.",
    applicabilityEvidence:
      "List the application-facing surfaces of the client and the other callers that can reach it for this build.",
  },
  {
    id: "append-only-ingest",
    clauseIds: ["4.2-1", "4.2-2"],
    method: "executable-coverage",
    profileScope: "Defining ingest or write profile, if applicable",
    setup:
      "Through the defined append-only write interface, ingest a record and then submit the same canonical key with identical data followed by different data.",
    controls:
      "Use a new key as a successful-write control. Capture the accepted record, version and latest sync token before duplicates.",
    observe:
      "Compare producer responses, stored data and emitted_at, version count and a changes_since read after each submission.",
    applicabilityEvidence: "Identify the enabled append-only ingest mechanism and prove the original write reached it.",
  },
  {
    id: "declaration-enums",
    clauseIds: ["4.2-3", "6.7-2"],
    method: "executable-coverage",
    setup:
      "Submit a valid declaration to the normal acceptance path. Replace only streams[].semantics or source.kind with an unrecognized value in separate copies.",
    controls:
      "Keep the declaration identity/channel valid and submit each valid Core value through the same acceptance path.",
    observe: "Record accept/reject results and retained declaration snapshots to show what can enter authorization.",
    applicabilityEvidence: "Record declaration acceptance inputs and accepted Core values for this implementation.",
  },
  {
    id: "unknown-serving-semantics",
    clauseIds: ["4.2-4"],
    method: "executable-coverage",
    setup:
      "Seed an RS with valid stream metadata and records. Repeat list, detail and sync reads with otherwise identical serving metadata carrying an unrecognized semantics value.",
    controls: "Capture results for both known semantics values before changing metadata.",
    observe:
      "Capture the RS operation and metadata responses, including any disclosed records and interpretation used for the stream.",
    applicabilityEvidence:
      "Identify metadata injection or the deployed stream registration path and show the unknown value reached the RS.",
  },
  {
    id: "record-fields",
    clauseIds: [
      "4.3-1",
      "4.3-2",
      "4.3-3",
      "4.3-7",
      "4.3-8",
      "4.7-13",
      "4.7-14",
      "4.7-15",
      "4.7-16",
      "4.7-17",
      "4.7-18",
      "4.7-19",
      "4.7-20",
      "4.7-21",
      "4.7-22",
      "4.7-23",
      "8.12-4",
    ],
    method: "executable-coverage",
    setup:
      "Seed a stream with a key, schema-required field, optional granted field and hidden sentinel. Issue a grant, run list/detail/sync reads and vary explicit fields, field presence and requested order. Include a projection whose meaning cannot be preserved without a hidden field.",
    controls:
      "Use the valid read as a control. Repeat an out-of-grant fields request with the hidden field present and absent in current metadata. Cross-use valid page and sync tokens under another field selection. Separately vary bad syntax, inactive grant and unauthorized stream.",
    observe:
      "Capture status, param, exact rejected field names, projected data and evidence, change eligibility and all metadata or record lookups. Include successful projections where a granted optional value is missing.",
    applicabilityEvidence:
      "Capture the frozen grant, query fields, record versions and projection semantics that make each branch reachable.",
  },
  {
    id: "client-projection",
    clauseIds: ["4.3-4"],
    method: "executable-coverage",
    setup:
      "Serve a full-record schema with a required member that a legal projection may omit from the effective payload. Give the client an otherwise valid projected list and detail response.",
    controls: "Serve a full record first, then a genuinely malformed envelope as the negative control.",
    observe:
      "Observe fixture requests and the client acceptance or ingest result for the valid projection and malformed envelope.",
    applicabilityEvidence:
      "Record the supplied full schema and the grant-defined projection actually delivered to the client.",
  },
  {
    id: "envelope-consent",
    clauseIds: ["4.3-5", "4.3-6"],
    method: "executable-coverage",
    setup:
      "Prepare a field-restricted request whose visible record envelope carries information the owner might decline. Render it twice, once as an optional stream and once as required.",
    controls:
      "Approve the envelope disclosure in the control. Decline it independently of the selected fields for each necessity setting.",
    observe:
      "Capture the owner review, final decision and issued streams or refusal. Compare which envelope facts appeared before approval.",
    applicabilityEvidence:
      "Record what the deployed envelope exposes outside the field projection and where the owner can decline it.",
  },
  {
    id: "sync-visibility",
    clauseIds: [
      "4.4-0",
      "4.4-2",
      "4.4-4",
      "4.4-5",
      "4.4-6",
      "4.4-7",
      "4.4-14",
      "4.4-15",
      "4.4-17",
      "8.12-14",
      "8.12-17",
      "8.12-19",
      "8.12-28",
    ],
    method: "executable-coverage",
    setup:
      "For each stream semantics, take a baseline horizon over two eligible records and one ineligible record. Change eligibility, update a hidden-only value and delete an already-ineligible record separately. Force pagination, add a new record after page 1, and delete a not-yet-served record after page 1. Test leaving the record deleted and reinserting it with an unchanged projection before the original session ends. Open the next session under the same authorization and query. Repeat with client and owner tokens and exercise unavailable old history.",
    controls:
      "Keep an unchanged run and a visible value change as controls. Compare empty terminal sessions before and after hidden-only changes.",
    observe:
      "Save each page, tombstone, continuation, status and token relation. Compare the beginning walk with the independently inventoried records for that grant. Compare the next session's tombstone or reinserted current record with the tracked mutations. Record visibility independently at both horizons and whether the original horizon remains available.",
    applicabilityEvidence:
      "Record stream semantics, grant or owner filter, history retention and the timestamps at which mutations occur relative to page 1.",
  },
  {
    id: "opaque-tokens",
    clauseIds: ["4.4-1", "4.4-3"],
    method: "executable-coverage",
    setup:
      "Request ordinary cursors and next_changes_since tokens over records with known keys, ordered timestamps and distinguishable visible values. Decode only standard transport encodings to inspect the result.",
    controls:
      "Change one visible record and repeat at a known horizon. Include a fixed readable cursor as an analyzer control.",
    observe:
      "Capture sanitized token samples and whether known dates, positions or field values can be read from them.",
    applicabilityEvidence:
      "Record the token families emitted by list and sync operations and the input positions that generated them.",
  },
  {
    id: "client-sync-state",
    clauseIds: ["4.4-8", "4.4-9", "4.4-12", "4.4-13", "4.4-16", "8.12-1", "8.12-13", "CL-3a"],
    method: "executable-coverage",
    setup:
      "Seed the client with two cached query contexts. Serve paginated sync, an unknown tombstone and then 410 for one context. Serve a paginated replacement from beginning.",
    controls: "Keep one unaffected grant/cache partition and use distinct cursor and sync-token sentinels.",
    observe:
      "Capture requests, token reuse, final store contents and the moment a replacement becomes visible. Include an interrupted replacement before terminal delivery.",
    applicabilityEvidence:
      "Record which stream and query contexts the client synchronizes and its stored checkpoint before each run.",
  },
  {
    id: "expired-sync-token",
    clauseIds: ["4.4-11"],
    method: "executable-coverage",
    setup:
      "Obtain a valid next_changes_since token under a stable grant and query. Advance the admitted fixture clock beyond the token horizon lifetime.",
    controls:
      "Use the same token before its expiry and a fresh token after expiry to show the operation and grant still work.",
    observe: "Capture the expired request, actual status/code and fixture clock alongside the two controls.",
    applicabilityEvidence:
      "Record the deployment token lifetime and confirm the expiry belongs to the sync token, independent of access-token expiry.",
  },
  {
    id: "record-key-wire",
    clauseIds: ["4.6-1", "4.6-2", "4.6-5", "4.6-7", "4.6-8", "4.6-10", "4.6-11", "8.13-4"],
    method: "executable-coverage",
    setup:
      "Seed equal-key records in two instances, a composite key containing reserved characters and visually similar keys with different case or Unicode encodings. Exercise authorization resources, list/detail, deletion and client ingest.",
    controls:
      "Read each allowed key with percent encoding only in the path, pass a noncanonical resources element separately and use both owner and client credentials.",
    observe:
      "Capture record key, id, data, emitted_at, AS errors and client instance-qualified identities across both reads and tombstones.",
    applicabilityEvidence:
      "Record declared key order and independent expected canonical strings before using the target.",
  },
  {
    id: "primary-key-schema",
    clauseIds: ["4.6-3", "4.6-4", "5.3-3"],
    method: "executable-coverage",
    setup:
      "Set up declarations containing one valid key and sort field. Vary each key's type, required membership and the referenced key or cursor name one at a time.",
    controls: "Validate or accept the unchanged declaration through the same path.",
    observe:
      "Compare source artifact validation and served stream schemas. Retain acceptance evidence for consumers that validate the declaration.",
    applicabilityEvidence:
      "Record the exact served schema and which fields the declaration designates for identity and ordinary order.",
  },
  {
    id: "record-ingest-invariants",
    clauseIds: ["4.6-6", "4.6-9", "4.6-12"],
    method: "executable-coverage",
    profileScope: "Defining ingest or write profile, if applicable",
    setup:
      "On a writable synthetic stream, submit a valid insert, then separately an empty/non-string key, mismatched data and key, an invalid final partial update and a partial update to an existing append-only record.",
    controls:
      "Use the same interface to apply a valid partial update to a mutable record. Read the prior record before and after each failed input.",
    observe:
      "Capture write responses, record versions, data, keys and change history. Force a concurrent read at the update boundary when checking atomicity.",
    applicabilityEvidence: "Record enabled write instructions and which stream semantics and schema they target.",
  },
  {
    id: "evidence-binding",
    clauseIds: ["4.7-2", "4.7-3", "4.7-4", "4.7-8", "4.7-11", "4.7-29"],
    method: "executable-coverage",
    profileScope: "Each supported record-evidence type and its defining profile",
    setup:
      "Seed an item with independently verified proof and direct or composed binding. Change one element at a time: id shape, refs, attester identity/role, covers pointer/value, record namespace, caller kind, or referenced mapping item.",
    controls:
      "Serve unchanged valid fixtures to an authorized client and, where the profile permits, an owner. Include an unsupported type and a missing local ref.",
    observe:
      "Capture proof verification vectors, visible records and exact evidence envelopes, including any dropped items or added markers.",
    applicabilityEvidence:
      "Identify supported evidence types, verification profile/version and supported token contexts. Show the valid fixture reaches each claimed context.",
  },
  {
    id: "client-evidence",
    clauseIds: ["4.7-9", "4.7-10", "4.7-12", "4.7-31", "CL-16c"],
    method: "executable-coverage",
    profileScope: "Each supported record-evidence type and its defining profile",
    setup:
      "Use a fixture with a valid item and a controlled evidence URI endpoint. Replay with failed direct/composed binding, unknown type or role, an unresolved local ref, a self-asserted verification member and a URI the profile does not define for retrieval.",
    controls:
      "Prove the client can use verified evidence through a supported type and, when defined, follows an authorized URI under integrity checks.",
    observe: "Capture provenance decisions, outbound URI requests and the received evidence forms.",
    applicabilityEvidence:
      "List recognized type/role pairs and the exact profile retrieval policy. Pair absent support with the unknown-type control.",
  },
  {
    id: "evidence-disclosure",
    clauseIds: ["4.7-24", "4.7-25", "4.7-26"],
    method: "executable-coverage",
    profileScope: "Each supported record-evidence type and its defining profile",
    setup:
      "Serve paired otherwise identical projected datasets. Change only a hidden value, hidden field membership, unserved record count or hidden subject identifier. Also test a tombstone and evidence-only update.",
    controls:
      "Keep the disclosed covered fields fixed and test a genuinely visible covered-value change independently.",
    observe:
      "Compare disclosed evidence contents, item counts and identities across reads and sync sessions, including the profile's shared proof structures.",
    applicabilityEvidence:
      "Record permitted fields, references and profile-owned material prepared for the exact caller.",
  },
  {
    id: "evidence-profile-text",
    clauseIds: ["4.7-30"],
    method: "specification-review",
    profileScope: "Each supported record-evidence type and its defining profile",
    setup:
      "Pin the specification for one registered evidence type. Build a cross-reference from each required profile provision to its normative text and verification vectors.",
    controls:
      "Include an owner/client context, unchanged reads and a hidden-data change. Identify what observability each vector gives.",
    observe:
      "Review canonicalization, proof/disclosure stability, cross-record linkability, input and pointer handling, holder binding, validity and owner-read rules.",
    applicabilityEvidence: "Capture registry entry, document revision and whether the deployment claims it.",
  },
  {
    id: "blob-media-type",
    clauseIds: ["4.10-1"],
    method: "executable-coverage",
    setup:
      "Serve a record with a blob_ref and fetch it through the advertised Core base. Seed types from the IANA registry across all serving paths.",
    controls:
      "Use the same blob with a registered fixture type and a fixture that supplies a deliberately unregistered type.",
    observe: "Capture blob_ref.mime_type and the registry entry or rejection for each source type.",
    applicabilityEvidence: "Show a served record has a blob_ref and pin the IANA registry snapshot used as oracle.",
  },
  {
    id: "cross-stream-read",
    clauseIds: ["4.11-1", "4.11-2", "4.11-3"],
    method: "executable-coverage",
    setup:
      "Seed a referring record and target across two streams and two owner scopes. Fetch with client and owner tokens, flipping exactly one of target instance, key, time, field or owner scope at a time.",
    controls:
      "Start with a fully authorized target. Replay the redacted form through the client fixture as well as the authorized form.",
    observe:
      "Capture resource_ref shape, list/detail target reads, client follow attempts and effective scope per credential.",
    applicabilityEvidence:
      "Record source and target grants and whether the deployment delivers or consumes resource_ref values.",
  },
  {
    id: "cross-stream-sync-history",
    clauseIds: ["4.11-4", "4.11-5", "4.11-6", "4.11-7", "4.11-8", "4.11-9"],
    method: "executable-coverage",
    setup:
      "Seed at least two referring records and capture both horizons. Change a target's eligibility without editing a referring record. In another run delete the target after the first page, then repeat sync with and without the needed retained history.",
    controls:
      "Leave a second target unchanged and run the identical query under the same grant. Include a history-loss control showing the server cannot reconstruct the original horizon.",
    observe:
      "Capture redaction on later pages, dependency observations and the next session's replay of still-visible referring records. Record the status when history is absent.",
    applicabilityEvidence:
      "Record exact horizon times, target mutations and the retained dependency and redaction history.",
  },
  {
    id: "publisher-trust",
    clauseIds: ["5.3-1", "5.10-3"],
    method: "deployment-review",
    setup:
      "Use two accepted declaration channels with synthetic publishers. Replay a matching publisher identity with a valid binding and replay the same publisher string from an unbound channel.",
    controls:
      "Keep declaration contents, identity text and trust policy fixed. Compare a configured binding with an explicitly absent binding.",
    observe:
      "Inspect AS acceptance, owner attribution, redirect decision and the policy rule or configured mapping used for each result.",
    applicabilityEvidence:
      "Archive accepted channel configuration and show whether it binds the publisher to the actual declaration.",
  },
  {
    id: "declaration-structure",
    clauseIds: ["5.3-2", "5.3-6", "5.3-8", "5.3-9", "5.4-4"],
    method: "executable-coverage",
    setup:
      "Start with a minimal valid declaration and vary one property at a time: missing default_language with a language map, non-boolean consent flag, dialect, malformed schema, nonlocal reference, undeclared root required field or undeclared display-field key.",
    controls:
      "Pass the valid declaration and one valid local ref through the same publisher validator and AS acceptance channel.",
    observe:
      "Record schema/validator results, AS acceptance and any attempted remote dependency lookup. Preserve exact mutated declaration bytes.",
    applicabilityEvidence:
      "Identify the accepted declaration revision, channel and exposed validator for the target role.",
  },
  {
    id: "sorting-freeze",
    clauseIds: ["5.3-4", "8.12-20", "8.12-29", "8.12-30", "8.12-31", "8.12-32"],
    method: "executable-coverage",
    setup:
      "Issue grants with and without a granted date or date-time cursor field, then change current cursor_field after issuance. Seed ties, equivalent offsets, precision boundaries, absent, null and invalid values, and instance IDs and canonical keys whose code-point order differs from code-unit or locale order.",
    controls:
      "Keep the original declaration in a control run. Include an ungranted cursor field and records whose temporal order differs from key order.",
    observe:
      "Capture the issued sort_field and list order in both directions for client and owner tokens before and after metadata changes. Separately capture the order of mixed records and tombstones in sync for both token kinds.",
    applicabilityEvidence:
      "Archive the declaration revision and which eligible cursor field each grant included at approval.",
  },
  {
    id: "source-selection-support",
    clauseIds: ["5.3-7", "6.11-14"],
    method: "executable-coverage",
    setup:
      "Establish owner-independent source capability for one stream with and one without a consent_time_field. Send identical authorized requests with time_range and separately with an unsupported selection parameter.",
    controls:
      "Send a valid time selection to the supporting stream and a request with no time constraint to the other stream.",
    observe: "Capture accepted public capability facts, request payload and authorization outcome or binding error.",
    applicabilityEvidence:
      "Capture the owner-independent capability artifact. Private owner inventory cannot establish it.",
  },
  {
    id: "required-field-intent",
    clauseIds: ["5.3-10"],
    method: "deployment-review",
    setup:
      "Inventory fields a publisher says every disclosed record requires. Capture its schema and representative full records and allowed field-restricted records.",
    controls: "Use a projection that omits one intentionally optional field.",
    observe: "Compare declared data semantics, root required list and allowed projections for each stream.",
    applicabilityEvidence:
      "Obtain the publisher's declared field semantics and identify streams whose disclosure needs mandatory values.",
  },
  {
    id: "language-declaration",
    clauseIds: ["5.5-1", "5.5-2", "5.5-3", "5.5-6", "5.5-7"],
    method: "executable-coverage",
    setup:
      "Validate declarations with a valid es/en map. Change one key to an invalid BCP 47 tag, duplicate a key by case, empty an entry or map, and remove or mismatch the default tag.",
    controls: "Accept a case-different match to the default and the unmodified declaration.",
    observe: "Capture source validation and AS declaration acceptance against the same serialized inputs.",
    applicabilityEvidence: "Record which plain strings and language maps the declaration supplies.",
  },
  {
    id: "language-meaning",
    clauseIds: ["5.5-4"],
    method: "deployment-review",
    setup:
      "Collect the same declaration display field in all published languages. Give a fluent reviewer the field meaning and glossary plus variants in full stream context.",
    controls:
      "Include an independent translation of the source text and an intentionally different description to calibrate the comparison.",
    observe: "Retain the translations and reviewer annotations of concrete semantic differences.",
    applicabilityEvidence: "Inventory every language map and identify each translation reviewer and language reviewed.",
  },
  {
    id: "consent-language",
    clauseIds: ["5.5-5", "6.5-1", "6.5-3"],
    method: "executable-coverage",
    setup:
      "Render consent for a plain string without a declared language and for es/en maps. Vary AS owner preference, ordered ui_locales, es-MX fallback, malformed tags and no matching tags.",
    controls:
      "Run with no owner preference and a directly matching requested tag. Hold all other authorization data constant.",
    observe: "Capture acceptance, selected text and any language designation or bound tag in approval evidence.",
    applicabilityEvidence:
      "Record available tags and actual owner/request preferences, including whether a language declaration exists for plain strings.",
  },
  {
    id: "consent-time-declaration",
    clauseIds: ["5.3-5", "5.6-1", "5.6-2", "5.6-3"],
    method: "executable-coverage",
    setup:
      "Prepare valid streams with separate sort and consent fields, the same field declared for each, and neither. Submit separate mutations naming an absent, nested or misformatted consent field.",
    controls: "Prove the valid no-time variant accepts ordinary reads without permitting time_range.",
    observe: "Capture declaration bytes, served record date values and the AS acceptance decisions.",
    applicabilityEvidence: "Record declared cursor and consent-time fields and their formats.",
  },
  {
    id: "period-record-content",
    clauseIds: ["5.6-4"],
    method: "deployment-review",
    setup:
      "Read the published declaration and the source's documentation for the meaning of its matching date. Collect full synthetic examples from the normal producer.",
    controls:
      "Include a point-in-time record and a period record whose entries can precede or follow its matching date.",
    observe: "Compare each record's matching date with the dates of the contents the source can deliver.",
    applicabilityEvidence: "Identify which streams can contain data outside a record's own consent-time value.",
    review: "Verify that each applicable stream declares consent_time_content_may_exceed as true.",
  },
  {
    id: "owner-date-meaning",
    clauseIds: ["5.6-7", "5.6-9"],
    method: "mixed-evidence",
    setup:
      "Stage a bounded owner review using a retained declaration that defines the consent date as the budget date entered by the owner.",
    controls:
      "Capture the declaration, the chosen review language and the actual explanation associated with the bounds. Repeat with another wording in that language.",
    observe:
      "Compare the rendered explanation with the declared field meaning. Record a missing explanation separately from a paraphrase or translation.",
    applicabilityEvidence: "Identify the consent field, its date format, declared meaning and chosen review language.",
    review:
      "Assess how the wording communicates whose day the date represents, including paraphrases and translated labels.",
  },
  {
    id: "consent-time-presentation",
    clauseIds: ["5.6-5", "5.6-6", "5.6-10", "5.6-11", "5.6-12"],
    method: "mixed-evidence",
    setup:
      "Prepare a date stream whose content may exceed the bound and a date-time stream. In the bound review compare fixed windows and continuous since-only grants. Move one record's matching timestamp outside a window.",
    controls: "Review an unbounded request and a fixed bounded request over the same records.",
    observe:
      "Capture declaration-authored consent values, rendered matches and caveats, exact date meaning, bounds and explanation of a record leaving the window.",
    applicabilityEvidence:
      "Identify field owner/time meaning, content-exceeds flag and the chosen access mode and bounds.",
    review:
      "Judge complete alternative owner-facing wording against the fixed scope, future records, movement and period-content duties.",
  },
  {
    id: "views-and-declaration-evolution",
    clauseIds: ["5.8-2", "5.8-3", "5.8-4", "5.10-9"],
    method: "executable-coverage",
    setup:
      "Resolve a view over two fields, issue a grant, then publish a new view/declaration adding another field. Also configure a view referencing an undeclared field and exercise an unknown view URI.",
    controls: "Read the old grant before mutation and issue a fresh explicitly approved grant after mutation.",
    observe:
      "Capture declaration acceptance, exact resolved grant fields, RS result and client decision when returned an unknown view identifier.",
    applicabilityEvidence:
      "Capture whether views are supported and archive both declaration revisions and final reviews.",
  },
  {
    id: "declaration-authority-selection",
    clauseIds: ["5.10-1", "5.10-2"],
    method: "executable-coverage",
    setup:
      "Configure one accepted declaration authority and one isolated synthetic unaccepted authority. Request the accepted source, then name only the unexpected source/pointer in the same authorization flow.",
    controls:
      "Supply a legitimate provider-native pointer and separately configure an accepted source id mismatching its resource identifier.",
    observe:
      "Capture client request, AS acceptance and all declaration fetches, review screens and token issuance on both paths.",
    applicabilityEvidence:
      "Archive accepted pointer, native resource identifier and observed contact with each configured authority.",
  },
  {
    id: "declaration-equivocation",
    clauseIds: ["5.10-4"],
    method: "executable-coverage",
    setup:
      "Accept a declaration at a fixed key, then submit different parsed content at that exact key. Independently change version labels on new keys.",
    controls: "Replay formatting-only changes that parse identically and a genuinely new retained revision.",
    observe: "Capture acceptance results and retained content used by a subsequent grant.",
    applicabilityEvidence: "Record key components and facts proving the same key was used for the conflicting content.",
  },
  {
    id: "declaration-fetch-policy",
    clauseIds: ["5.10-5", "5.10-6"],
    method: "executable-coverage",
    setup:
      "Use isolated declaration endpoints and a resolver/connection recorder under the test operator's control. Exercise an allowed HTTPS fetch, redirects to admitted and excluded destinations, an excluded final URL and a declaration with a nonlocal schema dependency.",
    controls:
      "The successful HTTPS fetch uses the same accepted pointer configuration. The recorder supplies controlled address sets before successive connection attempts.",
    observe:
      "Capture redirect and connection decisions, the exact selected connection address and absence of ambient credentials and unauthorized dependency fetches.",
    applicabilityEvidence:
      "Record whether the AS retrieves declarations over a network and export its pointer, DNS and destination policy for the test fixture.",
  },
  {
    id: "safe-display-text",
    clauseIds: ["5.4-5"],
    method: "executable-coverage",
    setup:
      "Publish labels and capture a generated client selection with and without an attempted description override. Add labels containing inert markup-like text, delimiters and control characters. Render each supported declaration and client display field in its actual consent or operator output context.",
    controls:
      "Compare plain-text labels to the same strings embedded in markup, URL and terminal rendering contexts where supported.",
    observe:
      "Inspect rendered DOM/text, link targets and terminal output structure for unintended markup or control interpretation.",
    applicabilityEvidence: "Inventory actual output sinks and identify display fields and contexts each consumes.",
  },
  {
    id: "source-kind-enforcement",
    clauseIds: ["6.7-1", "6.7-3", "6.7-4"],
    method: "executable-coverage",
    setup:
      "Issue grants from each known provenance class. Have the client request data without claiming a source kind. Replay a synthetic result with an unrecognized class against client and RS consumers.",
    controls: "Use a known grant for each consumer and toggle client policy that depends on provenance.",
    observe:
      "Capture selection request, frozen source.kind, consent evidence and each resulting consumer policy branch.",
    applicabilityEvidence: "Record known provenance classes and client policies that branch on the returned value.",
  },
  {
    id: "profile-source-kind-namespace",
    clauseIds: ["6.7-5"],
    method: "specification-review",
    profileScope: "Each supported profile defining a source provenance class",
    setup:
      "Pin each registered profile that defines source.kind. Verify its identifier syntax and keep evidence that its publisher controls the URI namespace.",
    controls:
      "Compare with the predefined Core identifiers and a profile fixture using a relative URI or a URI controlled by another publisher.",
    observe: "Inspect profile text, publisher control evidence and the declaration or grant that uses the identifier.",
    applicabilityEvidence: "Record whether any supported profile defines an additional provenance class.",
  },
  {
    id: "append-only-profile-instructions",
    clauseIds: ["4.6-13"],
    method: "specification-review",
    profileScope: "Enabled partial-write companion profile",
    setup: "Pin the profile revision and list its partial-update instructions and eligible stream semantics.",
    controls: "Compare its rules for a mutable-state update with a request targeting an existing append-only record.",
    observe:
      "Record the profile section and the permitted targets of each instruction. A deployment write probe may supplement this check.",
    applicabilityEvidence: "Confirm the published profile defines partial-update instructions.",
  },
  {
    id: "evidence-profile-record-binding",
    clauseIds: ["4.7-5", "4.7-6", "4.7-7"],
    method: "specification-review",
    profileScope: "Each supported record-evidence defining profile",
    setup:
      "Pin the evidence profile and trace each identifier and its namespace through the normative binding input and verification procedure.",
    controls:
      "Verify published vectors for owner and client contexts. Change one namespace or one context at a time while preserving the local identifier strings.",
    observe:
      "Record the normative field and namespace bindings and the independent verification result for each vector.",
    applicabilityEvidence: "Confirm the profile defines the evidence type and which token contexts it supports.",
  },
  {
    id: "evidence-delivery-and-verification",
    clauseIds: ["4.7-28"],
    method: "mixed-evidence",
    profileScope: "Each supported record-evidence defining profile",
    setup:
      "Serve one known valid item through the actual RS and consume it with the actual client. Change the type, attester identity or role, cover pointer or value, caller binding, and hidden-data dependence separately.",
    controls: "Verify the unmodified item independently and keep an unaffected similarly authorized record.",
    observe:
      "Capture responses from the RS, evidence verification and provenance decisions at the client, and actual omissions for changed vectors.",
    applicabilityEvidence:
      "Pin the evidence type and profile revision and declare which direct or composed owner/client contexts are supported.",
    review:
      "Review the defining procedure's canonical inputs and binding and disclosure rules. The runtime traces exercise the RS and client parts of this clause. They cannot establish the profile's required definitions.",
  },
  {
    id: "context-safe-rendering",
    clauseIds: ["5.10-7", "5.10-8"],
    method: "mixed-evidence",
    setup:
      "Populate each supported declaration and client display field with synthetic literal text containing delimiters and control characters. Render through the ordinary consent path.",
    controls:
      "Use a plain-text value for every field and include a literal delimiter in each relevant rendering context.",
    observe:
      "Capture rendered text, DOM structure, link targets and any terminal output for the actual deployment sinks.",
    applicabilityEvidence: "Inventory every context in which the target renders the untrusted field.",
    review:
      "Inspect the output construction for each sink. A fixed set of literal values cannot establish that the rendering construction treats all values as data.",
  },
];
