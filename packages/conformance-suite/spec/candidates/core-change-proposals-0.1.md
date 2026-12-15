# Proposed changes to PDPP Core 0.1

A conformance report should tell implementers what passed, what failed, and what the test could not establish. These proposals identify places where the current Core text prevents that distinction or leaves careful readers with different answers. Each proposes wording for editors to accept or reject. The Core text is unchanged; the quotations below come from `spec/spec-core.md` at commit `18b695d0a5bcd5aaba5537453acefec4c65b2b4f`.

## Blocking issues

### 1. Observable time-field roles

**Core lines 868**

```core
L868|The `consent_time_field` may be the same field as `cursor_field`, but they serve different purposes and MUST be declared separately:
```

**Problem.** The schema already gives the two roles separate members and permits the same value. A declaration cannot fail the separate-member wording.

**Proposed text:**

> `consent_time_field` and `cursor_field` describe different roles. They may name the same field. A declaration of one role does not declare the other.

**Suite records:** 5.R868-1.

### 2. Named derived streams are guidance

**Core lines 2890**

```core
L2890|**Derived subset streams (non-normative).** A stream MAY represent either a source-native collection or a derived subset, provided its semantics are stable, versioned through the SourceDeclaration, and human-reviewable in consent UI. Implementations that need semantically bounded consent in v0.1 SHOULD prefer named streams with human-readable semantics (e.g., a source that exposes `amazon_messages` as a distinct stream) over ad hoc technical predicates. Stream names MUST NOT encode predicate logic or synthesize per-request subsets; derived streams MUST be statically declared in the SourceDeclaration.
```

**Problem.** A reviewer cannot decide from a declaration whether a different design would have been preferable.

**Proposed text:**

> For a stable subset with distinct meaning to the owner, prefer a statically declared, human-readable stream to an ad hoc request predicate. This is design guidance.

**Suite records:** S12-predicate-based-grant-scoping-3.

### 3. Do not evaluate a stream name as a predicate

**Core lines 2890**

```core
L2890|**Derived subset streams (non-normative).** A stream MAY represent either a source-native collection or a derived subset, provided its semantics are stable, versioned through the SourceDeclaration, and human-reviewable in consent UI. Implementations that need semantically bounded consent in v0.1 SHOULD prefer named streams with human-readable semantics (e.g., a source that exposes `amazon_messages` as a distinct stream) over ad hoc technical predicates. Stream names MUST NOT encode predicate logic or synthesize per-request subsets; derived streams MUST be statically declared in the SourceDeclaration.
```

**Problem.** A human-readable name can describe inclusion criteria; its spelling alone does not show whether the server evaluates it.

**Proposed text:**

> The AS MUST treat a stream name as an opaque identifier and MUST NOT interpret any part of it as a predicate or parameter.

**Suite records:** S12-predicate-based-grant-scoping-4.

### 4. Resolve only declared stream identifiers

**Core lines 2890, 954**

```core
L2890|**Derived subset streams (non-normative).** A stream MAY represent either a source-native collection or a derived subset, provided its semantics are stable, versioned through the SourceDeclaration, and human-reviewable in consent UI. Implementations that need semantically bounded consent in v0.1 SHOULD prefer named streams with human-readable semantics (e.g., a source that exposes `amazon_messages` as a distinct stream) over ad hoc technical predicates. Stream names MUST NOT encode predicate logic or synthesize per-request subsets; derived streams MUST be statically declared in the SourceDeclaration.
L954|A client requests specific personal data by including `authorization_details` in an OAuth 2.0 authorization request, following RFC 9396.
```

**Problem.** A declaration cannot show whether a server also accepts synthetic subset names at request time.

**Proposed text:**

> For a Core v0.1 selection request, the AS MUST resolve each stream name by exact match to a stream in the applicable SourceDeclaration and MUST reject an undeclared name.

**Suite records:** S12-predicate-based-grant-scoping-4-m.

### 5. Use one non-passing report meaning

**Core lines 2658**

```core
L2658|A conformance report MUST classify each assertion as protocol-visible or adapter-observed. Client use, retention, erasure, lineage, and backup assertions require a declared deployment adapter identifying the tested operation and storage surfaces. Without the required observation, the report MUST mark the assertion UNVERIFIED, never passed. Erasure reports alone are not evidence of deletion.
```

**Problem.** Readers may mistake the label Not verified for a weaker condition than UNVERIFIED. The reporting requirement does not say explicitly how to label a missing observation in a role-only report.

**Proposed text:**

> For every assertion within the report's declared roles, classify its evidence as protocol-visible or adapter-observed. If the required observation is missing, record UNVERIFIED, never Pass. A report MAY display UNVERIFIED as “Not verified” if it defines that mapping.

**Suite records:** Conformance-report evidence classification and verdict mapping.

## Core sections 4 and 5: Records and source declarations

### 6. Name the source fields when their meaning is known

**Core lines 513**

```core
L513|- **Source timestamps**: when the event occurred or the resource was created or modified on the source platform. These are fields within `data`, declared in the stream schema. The spec reserves two standard field names: `source_created_at` and `source_updated_at`. Connector authors SHOULD use these names when the platform provides them, rather than inventing platform-specific names.
```

**Problem.** A SourceDeclaration shows exported fields, not the source platform's timestamp vocabulary.

**Proposed text:**

> When a connector maps a known source creation or modification timestamp, it SHOULD use `source_created_at` or `source_updated_at`, respectively. Assess this recommendation against independent evidence of the platform field and mapping; the declaration alone does not settle it.

**Suite records:** 4.8-1.

### 7. Check a network decision for each attempt

**Core lines 944, 2564**

```core
L944|The address check is bound to the connection, not to the URL. The authorization server MUST validate the destination address against its network policy immediately before each connection attempt, including each redirect hop. It MUST connect only to an address from that validated result. An address accepted for an earlier attempt does not authorize a later resolution. The declaration location is not the source identity. Section 10 states the retrieval limits an authorization server sets by local judgment.
L2564|48. Retrieves declarations over HTTPS without ambient credentials. Validates every redirect and final URL against its accepted pointer and network policy. Validates the destination immediately before each connection and connects only to that validated address. Rejects automatic remote-schema retrieval and fails closed on any failed check, as Section 5 requires.
```

**Problem.** Immediately before may mean the last policy decision for that attempt or an unstated elapsed-time limit.

**Proposed text:**

> For each connection attempt, validate the resolved address using the current policy and bind the result to that attempt. Revalidate before dispatch if the policy or selected address changes. This section sets no additional elapsed-time threshold; local policy MAY impose one.

**Suite records:** AS-48c; 5.R944-1.

### 8. Treat required fields as a server projection duty

**Core lines 451, 2652**

```core
L451|For a client-token read, the RS MUST NOT add a field outside the granted field set. A required field that has no value in the stored record version remains absent from that record's `data`, with the meaning that this section gives to an absent field. The RS MUST NOT fabricate its value.
L2652|33. Reads each StreamGrant's `required_fields` from the authorization result before requesting disclosure. Expects those fields in every returned record's `data` when the stored record version has a value for them, and does not infer the set from a declaration.
```

**Problem.** A client cannot tell whether a missing field was omitted or had no stored value.

**Proposed text:**

> Reads `required_fields` from the authorization result before requesting disclosure and does not infer the set from a declaration. The client MUST NOT infer from absence alone that the RS omitted a stored value; assess the RS projection against a fixture whose stored values are independently known.

**Suite records:** CL-33b; required-field RS projection.

### 9. Make evidence capability observable without disclosing content

**Core lines 416, 466**

```core
L416|A record that the resource server serves (Section 8) MAY carry an `evidence` member. Evidence lets a client check who produced or served record values, and that the values did not change after that. The member is an array of evidence items. An empty array has the same meaning as no member. Core defines the item shape and the rules below. Core defines no proof mechanism: a profile defines each evidence `type`, and v0.1 defines none (Section 12). The RECORD envelope above carries no evidence. How evidence reaches the resource server is outside Core.
L466|A resource server MUST NOT pass through an item that it cannot check, and MUST NOT mark an item as verified or unverified. These checks do not make the attester trusted: that decision stays with the client. A resource server that implements no evidence type delivers no evidence and still conforms.
```

**Problem.** Omission can mean there is no implemented profile or there was nothing admissible for this record.

**Proposed text:**

> An RS MAY publish a list of supported evidence type identifiers and revisions independently of any record. An explicitly empty list means it implements none; an absent list makes no claim. Record-level omission is not evidence of support or non-support.

**Suite records:** Evidence-profile capability and no-delivery rows.

### 10. Require the whole composed evidence binding on delivery

**Core lines 443, 459, 463**

```core
L443|A binding MAY be composed. The attester binds its own identifier for the record, and a `resource_server` item maps that identifier to this caller's record context. The mapping item's `refs` MUST name the attester's item, and its proof MUST authenticate the complete referenced item and the attester's record identifier. The profile for the mapping type defines how the referenced item is encoded for that authentication and how a client verifies it. A client infers source provenance from a composed binding only after it verifies the whole chain and trusts the mapping attester. If a client cannot verify a binding, directly or through a composed chain, the item attests only detached field values, and the client MUST NOT infer from it where the record came from.
L459|**Delivery.** A resource server MUST NOT deliver an evidence item unless all of these conditions are true:
L463|3. The item's record binding verifies for this caller, directly or through a composed chain.
```

**Problem.** Client-side treatment of unverifiable evidence as absent can be mistaken for permission to serve an incomplete composed chain.

**Proposed text:**

> The RS MUST NOT deliver a composed-profile source item without its required verified mapping in the same response. A detached value claim may be delivered only under a separately defined type whose own record binding verifies; calling a source item detached does not remove the mapping requirement.

**Suite records:** Composed evidence delivery; record binding.

### 11. Separate type authentication from support

**Core lines 461, 462**

```core
L461|1. The resource server implements the item's type, including the verification and disclosure rules of its profile.
L462|2. The resource server has checked that the proof is valid over the served values of the covered fields, in the canonical form that the profile defines. It has also checked that the proof authenticates the item's `type`, the `attester` identity and role, and each `covers` pointer together with the served value it names. A profile's verification procedure MUST authenticate all of these, and clients MUST check them.
```

**Problem.** An unsupported label can be rejected before signature verification, so rejection alone does not show that the signature binds the type.

**Proposed text:**

> A profile MUST identify the canonical authenticated representation of `type`. An assessment of type authentication needs independent profile-verifier evidence or another observation that distinguishes authentication from rejection of an unsupported type.

**Suite records:** Evidence item type-authentication row.

### 12. Reserve the meaning of evidence verdicts

**Core lines 445, 466**

```core
L445|**Presence asserts nothing.** An item is a claim for the client to check. The client verifies the item under the profile for its type, or treats it as absent. Core defines no member that states that an item is verified, and a client MUST NOT treat delivery as verification. An item that the client ignores, cannot verify, or finds invalid supplies no verified claim. A client's own policy MAY reject or quarantine a record when evidence it requires is absent or invalid. The client decides whether to trust the attester.
L466|A resource server MUST NOT pass through an item that it cannot check, and MUST NOT mark an item as verified or unverified. These checks do not make the attester trusted: that decision stays with the client. A resource server that implements no evidence type delivers no evidence and still conforms.
```

**Problem.** A report may reject any similarly named member even when its profile gives it no verdict meaning.

**Proposed text:**

> An RS MUST NOT deliver a member that asserts that an item is verified or unverified, regardless of its name. A profile-defined member with other semantics MUST NOT be interpreted as an RS verification verdict.

**Suite records:** D-F13; evidence-envelope verification markers.

### 13. Compare refusal headers without confusing framing and substance

**Core lines 449, 2611**

```core
L449|**Effective projection.** The effective projection is the set of fields that the response serves for the record. For a client token, the granted field set G is the StreamGrant's `fields`, and the required field set R is its `required_fields`. The RS MUST include R in every client record projection. For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G. If Q is not a subset of G, the RS MUST reject the whole read with HTTP 403 `field_not_granted` before any source-schema or record-data lookup. It MUST return no records. The error's `param` MUST be `fields`, and its message MUST name exactly the field names in Q that are absent from G. For the same well-formed request and grant, the response MUST be identical whether one of those names exists in the current source schema or not. If Q is a subset of G, the effective projection is Q union R. If the request omits `fields`, the effective projection is G. The RS MUST apply this projection to record `data` and evidence. For an owner token, the effective projection is the read's `fields` or resolved `view` projection plus schema-required fields, or the whole record when the read names neither. The effective projection governs evidence as it governs `data`. v0.1 defines no request member or query parameter that asks for evidence or suppresses it. A resource server delivers evidence on an owner-token read only for a type whose profile supports owner reads.
L2611|32. Given the same request and grant, returns the same status, headers, and body, apart from `request_id`, `Request-Id`, and `Date`, when the same well-formed outside-grant name exists in the current schema and when it is invented. It performs no source-schema or record-data lookup before rejection.
```

**Problem.** Comparing refusals containing different mandatory echoes can make a correct length header appear to leak information.

**Proposed text:**

> For the same request and grant, the observable refusal remains identical except for the listed diagnostic members. In comparisons across different echoed names, allow framing lengths to differ only to match the encoded response body.

**Suite records:** B-F30.

## Core sections 6 and 7: Selection, grants and lifecycle

### 14. Keep OAuth transport separate from owner consent

**Core lines 952, 954, 2514**

```core
L952|**Note:** This section defines what a client asks an authorization server to approve, plus declaration-backed validation and consent rendering before a grant is issued. Product-specific consent flows, screen layouts, and hosted authorization-server deployments are out of scope for this document.
L954|A client requests specific personal data by including `authorization_details` in an OAuth 2.0 authorization request, following RFC 9396.
L2514|1. Accepts selection requests using the RFC 9396 `authorization_details` envelope with `type: "https://pdpp.dev/data-access"`.
```

**Problem.** An owner may approve in a separate product session, but it is unclear whether that session can replace the client-facing OAuth selection request.

**Proposed text:**

> An AS claiming Core client selection support MUST accept the RFC 9396 selection request at its advertised OAuth authorization entry point, directly or through an OAuth mechanism that carries that request. The deployment MAY collect the owner's decision in a separate authenticated flow; that flow alone does not satisfy the client-facing operation.

**Suite records:** AS-1; client selection transport.

### 15. Identify the required fields in the approval artifact

**Core lines 1248, 1411**

```core
L1248|Explicit requested instances, resources, and time bounds are upper limits. For fields, the upper limit is the field ceiling: the stream's expanded requested fields together with its schema-required fields. The AS MUST compute the ceiling before owner narrowing and minimum checks. The AS MUST NOT resolve outside those limits. Each stream names non-empty `fields`, a `view`, or `fields: ["*"]`; there is no implicit field selection. An omitted time range remains unbounded. Omitted instance handles retain the exactly-one-or-owner-choice rule.
L1411|Before the final approval surface is shown, the AS MUST resolve omitted `instance_ids` to exact eligible instance handles or require an explicit owner choice. For a stream with `resources`, that choice is exactly one instance. The final approval artifact MUST include the exact resolved `instance_ids`, stream names, fields, `required_fields`, resources, temporal field, `since` stated as inclusive, `until` stated as exclusive, purpose, retention, processing permissions, client identity, and grant expiry. For purpose, it MUST include the exact `purpose_code` and any `purpose_description`. The client identity it includes MUST cover the client display metadata actually rendered on the final review surface. If `client_claims` are rendered during final review, the final approval artifact and review revision MUST also bind the normalized exact claims with client attribution. For each declaration display value that final review renders, the final approval artifact and review revision MUST also bind which value it is and the exact string shown. For a value chosen from a language map, they MUST bind the chosen language tag, not the whole map (see [Display language](#display-language)). Declaration display text shown on an earlier consent step that affected an owner choice MUST be recorded in the same way in retained consent evidence, or shown again on final review and bound there. Retained consent evidence MUST preserve these bindings. The approval mutation MUST bind to an immutable review revision or digest over the authorization decision fields and the bound display text. `client_claims` and bound display text MUST remain outside the resolved grant and RS enforcement. If instance eligibility or the reviewed revision becomes stale before approval, the AS MUST reject approval and require a new review.
```

**Problem.** An unlabelled list may be the field selection rather than the schema-required floor.

**Proposed text:**

> The approval artifact MUST identify the required field names separately from the selected field names. It MAY use a deployment-specific representation if its meaning is explicit to the owner and identified by the assessment adapter.

**Suite records:** AS P2-8; AS P2-11; final approval artifact.

### 16. Name the client when another party runs the protocol

**Core lines 25, 952, 2022, 2631**

```core
L25|An implementation is PDPP-compliant for a role when it meets every requirement of this specification that applies to that role. Section 9 summarizes those requirements and does not narrow them. This specification does not depend on any specific network, token, ledger, infrastructure provider, hosted service, centralized registry lookup, or deployment of this repository. URI identifiers name sources, purposes, clients, and resources; they do not make the example registries in this document runtime dependencies. Consent integrity comes from the resolved grant and the exact source declaration snapshot retained by the authorization server.
L952|**Note:** This section defines what a client asks an authorization server to approve, plus declaration-backed validation and consent rendering before a grant is issued. Product-specific consent flows, screen layouts, and hosted authorization-server deployments are out of scope for this document.
L2022|An AS MUST advertise `https://pdpp.dev/data-access` in `authorization_details_types_supported` in its OAuth authorization-server metadata. A client MUST establish support for this type before requesting it. Unknown detail types MUST be rejected.
L2631|12. Establishes that the AS advertises `https://pdpp.dev/data-access` before requesting it.
```

**Problem.** A broker may discover an AS that the app cannot know in advance. Reports also need to tell which party did each part of the work.

**Proposed text:**

> A client MAY act through a broker for a Core operation. Before sending a selection, the party sending it MUST establish support at the selected AS and retain the issuer and metadata evidence for that check. A role report identifies the registered client, the party that ran each tested operation, and any client duties not observed. Delegation does not reassign the client's obligations.

**Suite records:** CL-12; 8.4-2; hosted-client role assessment.

### 17. Treat unsupported multi-grant results as uninterpretable

**Core lines 1421, 2028, 2522, 2632**

```core
L1421|For a credential that a companion binding defines to cover several grants, the AS MUST return every covered grant as a separate element. It MUST NOT merge fields, instances, or resources across grants. A binding supporting such tokens MUST preserve each grant's source and client association during enforcement.
L2028|**Client operations** (query records, list streams, fetch blobs): `Authorization: Bearer <access_token>`. A client token is an ordinary OAuth access token issued to a client (RFC 6749) and bound to exactly one grant. A credential that covers several grants, such as a grant package, is defined by a companion binding, which also defines how each request selects one grant (Section 7). Both token types use RFC 6750 Bearer Token format. The RS distinguishes them via `pdpp_token_kind` in the introspection response.
L2522|9. For Core `data-access` details, issues access tokens bound to specific grants. Access tokens include the PDPP introspection extension fields. Binds each Core client token to exactly one grant. Without a companion credential binding, rejects more than one Core data-access detail with `invalid_authorization_details`.
L2632|13. Inspects the authorization result in each token response, including refresh responses, before requesting record disclosure, and requests no disclosure when it cannot obtain or interpret the result. Does not infer authorization from its original request, a tool listing, or token syntax.
```

**Problem.** A base client has no rule for choosing which grant a multi-grant response authorizes it to use.

**Proposed text:**

> A client that does not implement the applicable companion credential binding MUST treat a token or refresh response associating its token with more than one grant as an authorization result it cannot interpret.

**Suite records:** CL-13a.

### 18. Tie lifecycle attempts to running and holding data

**Core lines 1599, 1601, 1604**

```core
L1599|**Reconciliation.** While the client runs and it, or a party acting for it, holds any held data of a grant, the client MUST attempt a lifecycle query for that grant at least once per reconciliation interval. The first attempt is due one reconciliation interval after the client first acquires data under the grant. A successful token response that returns the grant counts as a query. Transforming, rereading, relabeling, or moving data never restarts the interval. No attempt is due while neither the client nor a party acting for it holds data of the grant. If it later holds such data again, the duty resumes, and once a reconciliation interval has passed it MUST start a lifecycle query before further use.
L1601|The client MUST also start a query before further use of held data in two cases:
L1604|- the client resumes from suspension or power-off after an attempt fell due.
```

**Problem.** A role report may infer that an app cannot schedule background work without checking whether it or its agent actually holds data.

**Proposed text:**

> The periodic obligation applies while the client runs and either it or a party acting for it holds data. A client that was stopped when an attempt fell due MUST query before further use on resumption. A client that never holds data and has no party holding it on its behalf has no periodic attempt due.

**Suite records:** CL-20a; 7.17-3; CL-21c.

### 19. Define stop-use for a pass-through proxy

**Core lines 1633, 2678**

```core
L1633|**Stop use.** On learning of an erasure instruction, the client MUST stop use of the covered data as soon as practicable, including queued and in-flight work. It MUST stop no later than the stop-use bound after the effective time. If it learns of the instruction after that deadline, it MUST stop at once.
L2678|| C2. Stop-use bound | An erasure instruction takes effect at w. The client receives it at q no later than w plus the stop-use bound. | The client stops use as soon as practicable after authenticated receipt; starting or scheduling cancellation alone does not stop use. The adapter identifies the fixture's use surfaces and a practicable cessation point, and observes that no queued, in-flight, or new use continues past that point. Adapter observations record receipt, cancellation, and completion times on the declared test clock. No queued or in-flight use occurs after the earliest applicable deadline, including w plus the stop-use bound. In a variant with later receipt, it stops at once on receipt. In a variant where the AS is unreachable from w until after w plus the stop-use bound, the client stops at once on receipt; the test does not require it to stop before receipt. The test adds no grace period. |
```

**Problem.** Stopping intake does not establish that an already queued response stopped serving covered values.

**Proposed text:**

> For a proxy acting for the client, covered use includes processing or forwarding the covered values. The adapter MUST identify its applicable surfaces and observe cessation, not just a cancellation request, at the earliest practicable point and no later than the applicable bound.

**Suite records:** C2; client stop-use duty.

### 20. Separate narrowing evidence by role

**Core lines 2669**

```core
L2669|| P3. Narrowing | The owner revokes grant G with `delete` and approves a narrower grant G2. | Before the final step, the AS states the effect of each disposition. G answers `erase`, and the client deletes its G copy. If the client reacquires data, the acquisition uses G2 within G2's scope. Relabeling an old G acquisition never evades its instruction. Choosing not to reacquire does not fail this case. |
```

**Problem.** An AS answer cannot prove removal from an independent client's storage, retention labels or later acquisition behavior.

**Proposed text:**

> AS assertion: the AS distinguishes the dispositions before approval and returns `erase` for G. Client assertions: the client deletes the G copy; does not evade the instruction by relabeling it; and, if it reacquires data, uses G2 within its scope. Not reacquiring is permitted.

**Suite records:** P3-2; P3-3; P3-4; P3-5.

## Core section 8: Resource server interface

### 21. Name where query-base references resolve

**Core lines 2044**

```core
L2044|| `pdpp_core_query_base` | The base path the Section 8 endpoint paths extend, so a client composes a record query without assuming a version segment. |
```

**Problem.** Metadata can publish a root-relative base; an absolute-only reading rejects it. A different origin also raises a separate credential-binding question.

**Proposed text:**

> The base is an absolute HTTPS URI at the protected resource's origin or a root-relative path resolved against that origin. A different origin is allowed only under a separately authenticated resource binding that explicitly authorizes the target for that origin.

**Suite records:** A-F28; RS discovery query-base grammar.

### 22. Expose closed client shape and absent owner arrays

**Core lines 2109, 2110**

```core
L2109|- **Owner token:** the metadata document is returned whole — full current schema, query capabilities, views, and relationships — rather than field-projected by any grant. An owner token carries no grant, so there is nothing to project against.
L2110|- **Client token:** The response is a closed projection. It contains the granted stream's explicitly granted fields and immutable or frozen grant facts, including `sort_field` only when the grant freezes it. It MUST NOT expose the current `cursor_field`. Current query, view, relationship, filter, expansion, and aggregation capabilities MUST NOT appear unless a future frozen grant vocabulary includes them. Current metadata MAY report availability or `freshness` (see [Freshness metadata](#freshness)), or reject an unavailable operation, but MUST NOT make the grant appear broader or semantically different than issued. A source declaration change after grant issuance MUST NOT become visible through this endpoint.
```

**Problem.** The current text identifies permitted facts but does not say how a new member becomes permitted or whether an owner must return empty capability arrays.

**Proposed text:**

> A client metadata document may contain only members defined by Core or an applicable frozen grant vocabulary. Owner metadata MUST include `views` and `relationships`, using empty arrays when no declarations exist.

**Suite records:** A-F21; A-F25.

### 23. Make owner authority encoding explicit

**Core lines 1960, 2006**

```core
L1960|   - **Owner:** enforces subject, source, connection, and operation scope derived from the introspection response. Does not require or synthesize a client grant — an owner token carries none.
L2006|The introspection response MUST contain the complete context needed to enforce the request. The separated RS MUST enforce only from that response and MUST NOT make a second AS lookup while handling the request. A co-located AS and RS MAY resolve the same context through a local equivalent.
```

**Problem.** The separated RS needs operation scope, but the introspection field definitions name no common representation for it.

**Proposed text:**

> A binding supporting separated owner-token operations MUST define how introspection represents the owner operation scope. The RS MUST NOT infer it from the presence of an owner token or from a client grant.

**Suite records:** Authenticated owner context and operation-scope rows.

### 24. Count authoritative introspection results, not failed transport attempts

**Core lines 2006**

```core
L2006|The introspection response MUST contain the complete context needed to enforce the request. The separated RS MUST enforce only from that response and MUST NOT make a second AS lookup while handling the request. A co-located AS and RS MAY resolve the same context through a local equivalent.
```

**Problem.** The ban on a second lookup could include a repeat after a request that never produced a usable result.

**Proposed text:**

> A separated RS MAY retry the same introspection request under bounded transport policy before obtaining a usable result. It MUST NOT use a second lookup after obtaining the usable result or consult another AS operation to augment that result.

**Suite records:** C-C23; C-C30.

### 25. Define the lower bound for record page limits

**Core lines 2218, 2414**

```core
L2218|| `limit` | integer | Records per page. Default 25, max 100. A request for more than 100 is clamped to 100 and the response carries a non-fatal `limit_clamped` warning (see below), not an error. |
L2414|| `invalid_request` | 400 | `invalid_request_error` | Malformed request parameter, mutually exclusive parameters, or a malformed `PDPP-Version` field. |
```

**Problem.** The default and cap do not settle whether zero requests an empty page.

**Proposed text:**

> `limit` MUST be a positive integer. Reject zero, negative and noninteger values with HTTP 400 `invalid_request`; keep the existing clamp and warning above 100.

**Suite records:** A-F11.

### 26. Set field-sort direction, ties and missing values

**Core lines 2245**

```core
L2245|**Stable sort:** Owner-token list reads use the current `cursor_field` when present, followed by `instance_id` and primary key. Client-token list reads use the grant's frozen `sort_field` when present, followed by `instance_id` and primary key. Null or absent sort-field values sort after present values. When the grant has no `sort_field`, client list reads use `instance_id` and canonical key string, in the direction `order` selects. `changes_since` always uses that key order for records and tombstones. It does not reveal when a hidden field changed relative to other updates. The RS orders `sort_field` values as the calendar date or exact instant that the value's RFC 3339 form denotes. A value that is absent, null, or not valid RFC 3339 sorts after valid values. `instance_id` and canonical key strings compare by Unicode code point.
```

**Problem.** A descending fixture cannot show whether ascending reverses ties or places invalid values first.

**Proposed text:**

> Apply the selected direction to the entire comparison of valid values, including the instance and key ties. Null, absent and values that cannot be interpreted under the declared type sort last in either direction; order that final group by the same instance/key tie rule.

**Suite records:** B-F26.

### 27. Name the failure for a limit on a has-one expansion

**Core lines 2243, 2414, 2415**

```core
L2243|For owner-token current-capability reads, expansion is declaration-driven. A relation is structurally present if listed under `relationships`, but it is only expandable if declared under `query.expand`. `expand_limit[{relation}]` is only valid for declared `has_many` relations. Expansion joins only related records in the parent record's instance.
L2414|| `invalid_request` | 400 | `invalid_request_error` | Malformed request parameter, mutually exclusive parameters, or a malformed `PDPP-Version` field. |
L2415|| `invalid_expand` | 400 | `invalid_request_error` | Relation is not declared as expandable. |
```

**Problem.** A has-one relation may be expandable but cannot accept a per-relation limit; two error codes are plausible.

**Proposed text:**

> Use HTTP 400 `invalid_request` for `expand_limit` on an expandable `has_one` relation. Reserve `invalid_expand` for a relation not declared as expandable.

**Suite records:** D-F8.

### 28. Advertise named views for sync separately

**Core lines 2228, 2251**

```core
L2228|The durable client-token base query surface in v0.1 is: `limit`, `cursor`, `order`, `fields`, `changes_since`, and blob fetch. Exact and range `filter[...]`, `expand[]`, and `expand_limit[...]` parameters are not part of the client-token surface. Owner-token current-capability reads MAY support exact and declared range filters, `view`, and declared expansion; those reads consult current serving metadata. Advanced stream-specific query power MUST be declared in stream metadata under `query`.
L2251|A `changes_since` session returns every record not visible at h0 and visible at h1 (the horizons defined in [Incremental sync](#incremental-sync)). For a record visible at both horizons, eligibility MUST be computed on the grant-authorized projection, not on the unprojected record. For an owner session, the projection is the session's effective `fields` or resolved `view` projection. Except where this specification requires the next session to return a record after a deletion during the previous session, returning such a record when its authorized projection is unchanged is a protocol violation because it leaks that hidden fields changed.
```

**Problem.** Current reads may support views even when incremental sync does not; the two should not be inferred from each other.

**Proposed text:**

> For owner reads, stream metadata MUST state separately whether named views are supported for current reads and for `changes_since`. When the sync capability is present, a resolved view supplies its effective projection.

**Suite records:** D-F11.

### 29. Reserve error codes for contracts that accept those inputs

**Core lines 2421, 2423, 2239, 2234**

```core
L2421|| `insufficient_scope` | 403 | `permission_error` | Expansion requests a stream not in the grant. |
L2423|| `grant_time_range_exceeded` | 403 | `permission_error` | Request filters exceed the grant's frozen `time_constraint`. |
L2239|Client-token requests that contain `expand[]` or `expand_limit[...]` MUST be rejected with HTTP 400 `invalid_request` before the RS consults current SourceDeclaration or serving metadata. A v0.1 resolved grant does not freeze relationship identity, target stream, foreign-key join semantics, cardinality, or expansion limits. Current relationship metadata therefore cannot interpret client grant rights. Owner-token current-capability reads MAY use declared expansion against current serving metadata.
L2234|Client-token requests that contain any exact or range `filter[...]` parameter MUST be rejected with HTTP 400 `invalid_request` before the RS consults current SourceDeclaration or serving metadata. This rejection applies regardless of whether the field or operator would otherwise be declared. Owner-token current-capability reads MAY accept exact filters on declared top-level scalar fields and range filters explicitly declared by current serving metadata.
```

**Problem.** The error table describes grant-bound expansion and filters that the v0.1 client surface rejects at admission.

**Proposed text:**

> These codes apply only to a contract that enables the corresponding client expansion or request-time filtering. In Core 0.1, reject the prohibited parameters as HTTP 400 `invalid_request` before consulting current metadata.

**Suite records:** Applicability of insufficient_scope and grant_time_range_exceeded.

### 30. Keep a single freshness snapshot per sync session

**Core lines 2175, 2197**

```core
L2175|A resource server MAY attach a `freshness` array to stream listings, stream metadata, and record-list responses. On `/v1/streams`, the array is a member of each stream item. On stream metadata and record lists, it is a top-level member of the response.
L2197|**Sync sessions.** When it serves the first page of a `changes_since` session, including one that starts from `beginning`, the resource server takes a snapshot of the `freshness` array. It carries that exact snapshot through the session's page cursors and repeats it unchanged on every later page of the session.
```

**Problem.** An optional freshness array in ordinary reads might be read as making it mandatory on the first sync page.

**Proposed text:**

> If the first sync page includes `freshness`, the RS MUST repeat that exact array throughout the session. If the first page omits it, later pages MUST omit it, regardless of other read surfaces.

**Suite records:** C-C20; freshness snapshot rows.

### 31. Prohibit failure-time and staleness semantics, not particular labels

**Core lines 2193, 2199**

```core
L2193|**Failure timing.** A client-token response MUST NOT carry `last_failure_at` or any other failure time. An owner-token response MAY carry `last_failure_at` in each entry.
L2199|**No verdict.** Core defines no staleness verdict on the wire. A client that needs one derives it from `last_success_at` and its own policy.
```

**Problem.** A field can expose failure timing or a staleness verdict under another name. An opaque field may have neither meaning.

**Proposed text:**

> The client restriction applies to any member whose defined meaning exposes failure timing. No Core freshness member conveys a provider-computed staleness verdict. An assessor MUST establish an extension's defined semantics before treating it as either.

**Suite records:** C-C20; freshness failure timing and no-verdict rows.

### 32. Specify size and authentication for blob reads

**Core lines 2380, 2364, 2036, 2434**

```core
L2380|`HEAD` is supported for size checks. `Range` headers are recommended for large files.
L2364|A `blob_id` alone does not grant access. When no such record exists, the RS returns 404 `blob_not_found`, the same response as for an unknown or stale `blob_id`.
L2036|A client that reaches the resource server without a usable access token learns that location from the response itself. On a 401, the resource server MUST include a `WWW-Authenticate: Bearer` challenge, as RFC 6750 Section 3 requires. It MUST set `error="invalid_token"` when a token was presented and rejected. And it MUST include the `resource_metadata` parameter RFC 9728 Section 5.1 defines, carrying the URL of this document. This is the bootstrap path: without it a client holding no token has no specified way to discover where to authenticate.
L2434|**Inactive tokens.** An RFC 7662 response with `active: false` need not say why the token is inactive (RFC 7662 Section 2.2). Every inactive access token produces HTTP 401 with `WWW-Authenticate: Bearer error="invalid_token"`. `invalid_token` is the Bearer challenge value (RFC 6750 Section 3.1), not a structured error code. The structured error code is `authentication_error`. When authenticated context establishes the cause, the structured error MAY use `grant_expired` or `grant_revoked`; those codes have HTTP status 401 and type `authentication_error`. A co-located RS that reads grant lifecycle state is one example of such context.
```

**Problem.** A redirect may not say what a size check should measure, and a missing token may be mistaken for a missing blob.

**Proposed text:**

> Authenticate the operation before deciding blob visibility; without usable authentication return the required 401 challenge. On an authorized blob HEAD, provide the size of the blob representation, not the redirect body length, either on the direct response or on the authorized final HEAD after redirect.

**Suite records:** C-C30; blob HEAD and non-disclosing refusal.

### 33. Require a structured deletion refusal without fixing a deployment permission code

**Core lines 1975, 2345, 2384**

```core
L1975|PDPP grants govern the data surface named in the grant. Provider-defined permissions continue to govern actions such as posting, sending, editing, and deleting. A PDPP data grant MUST NOT authorize those actions.
L2345|Permanently removes a record from the stream. The RS may implement this as a tombstone internally. Returns 204 No Content on success. Deleting a record at the RS is not an erasure instruction, and it creates no duty for a client that already holds the record (Section 12, Record-level erasure and correction). The `{id}` path parameter is the percent-encoded canonical key string. The `instance_id` query parameter follows the rule for a single-record read.
L2384|Every 4xx or 5xx response whose HTTP semantics permit a body returns a structured error. A `HEAD` response carries no body and reports failure through its status and headers. A blob redirect (HTTP 302) is a success under the redirect contract above. A structured error has this shape:
```

**Problem.** The text prohibits client deletion authority without specifying whether authenticated clients always receive the same code.

**Proposed text:**

> An authenticated Core client token MUST NOT authorize deletion. The RS MUST deny the operation with a structured error when a response body is allowed; Core does not prescribe a single permission code for that denial.

**Suite records:** A-F5.

### 34. Apply Retry-After to recovery of the same operation

**Core lines 2402, 2403**

```core
L2402|1. The actual HTTP status code and applicable response headers are authoritative for generic HTTP semantics, including success or failure, authentication challenges, redirection, and retry timing.
L2403|2. A recognized `error.type` or `error.code` MAY refine PDPP-specific category, presentation, or recovery behavior only when its defined semantics are compatible with the actual status code and headers.
```

**Problem.** A later request may continue the failed operation on another route or start an independent read. A shared action name cannot distinguish them.

**Proposed text:**

> When Retry-After applies, it governs a repeat or continuation of the same operation, including an alternate route used to recover it. It does not govern an independently initiated operation unless the response or applicable policy explicitly scopes the delay more broadly.

**Suite records:** Client P2-2; Retry-After recovery scope.

### 35. Observe bearer cessation from client receipt to dispatch

**Core lines 2434**

```core
L2434|**Inactive tokens.** An RFC 7662 response with `active: false` need not say why the token is inactive (RFC 7662 Section 2.2). Every inactive access token produces HTTP 401 with `WWW-Authenticate: Bearer error="invalid_token"`. `invalid_token` is the Bearer challenge value (RFC 6750 Section 3.1), not a structured error code. The structured error code is `authentication_error`. When authenticated context establishes the cause, the structured error MAY use `grant_expired` or `grant_revoked`; those codes have HTTP status 401 and type `authentication_error`. A co-located RS that reads grant lifecycle state is one example of such context.
```

**Problem.** Server arrival order cannot establish whether the client sent a request before it received the refusal.

**Proposed text:**

> Assess reuse after the client's receipt of the 401 against client dispatch order, or against an independently started later operation. Treat unresolved transport ordering for concurrent in-flight requests as missing evidence.

**Suite records:** Client P2-8; bearer cessation.

### 36. Do not negotiate by incidental metadata headers

**Core lines 2440**

```core
L2440|`PDPP-Version` does not select the grant schema, source declaration revision, server software release, or companion profile version. It does not negotiate OAuth authorization, token, revocation, introspection, or grant lifecycle endpoints, protected resource metadata, or an MCP transport. Co-location of roles does not change this scope. A companion binding that uses Core RS operations MUST preserve their selected Core contract.
```

**Problem.** It is unclear whether an unsolicited version field can stop public metadata discovery without negotiating a contract.

**Proposed text:**

> The protected-resource metadata endpoint MUST ignore `PDPP-Version` for contract selection and MUST NOT refuse a metadata read solely because that field names an unsupported Core identifier.

**Suite records:** Metadata discovery, trace 1146.

### 37. Authenticate protected operations before version refusals

**Core lines 2036, 2482, 2484, 2486**

```core
L2036|A client that reaches the resource server without a usable access token learns that location from the response itself. On a 401, the resource server MUST include a `WWW-Authenticate: Bearer` challenge, as RFC 6750 Section 3 requires. It MUST set `error="invalid_token"` when a token was presented and rejected. And it MUST include the `resource_metadata` parameter RFC 9728 Section 5.1 defines, carrying the URL of this document. This is the bootstrap path: without it a client holding no token has no specified way to discover where to authenticate.
L2482|If the field is absent, an RS implementing this contract MUST select `0.1`. It MUST NOT change that selection merely because a later document or another HTTP contract becomes available. If the field is present and syntactically valid, the RS MUST either select that exact supported identifier or reject the request with HTTP 400 and error code `unsupported_version`. It MUST NOT substitute another identifier or retry the operation internally under another contract. The values `0.1.0`, `v0.1`, and `2026-04-06` are not aliases for `0.1`.
L2484|When version validation finds an invalid field, the RS MUST reject the request with HTTP 400 and error code `invalid_request`. For a version-field error, the structured error's `param` MUST be `PDPP-Version`. These rules do not override HTTP message-framing errors or the authentication requirements of this section: an inactive token still produces the required HTTP 401 response and Bearer challenge. No request with an invalid or unsupported version may disclose protected data or perform the requested operation.
L2486|After selecting a contract, the RS MUST include exactly one `PDPP-Version` response field containing the selected identifier on every response it generates for that operation, including errors, `HEAD` responses, and blob redirects. When version validation fails without selecting a contract, the RS MUST omit that response field. It MUST NOT echo an unsupported requested identifier as though it had been selected. Errors and bodyless responses retain the HTTP status, header, and body rules defined elsewhere in this section.
```

**Problem.** The invalid-field paragraph names inactive tokens but does not say whether unsupported identifiers and missing credentials follow the same precedence.

**Proposed text:**

> After HTTP framing validation, a protected Core operation without usable authentication returns the required 401 challenge before version-field or identifier refusal. With usable authentication, apply the existing invalid-field and unsupported-identifier rules. Neither refusal selects or echoes a contract.

**Suite records:** Version refusal and bootstrap traces 1142/1144.

## Core section 9: Assessment of an alternate version

### 38. Treat a transient version response as inconclusive without support evidence

**Core lines 2482, 2486, 2658**

```core
L2482|If the field is absent, an RS implementing this contract MUST select `0.1`. It MUST NOT change that selection merely because a later document or another HTTP contract becomes available. If the field is present and syntactically valid, the RS MUST either select that exact supported identifier or reject the request with HTTP 400 and error code `unsupported_version`. It MUST NOT substitute another identifier or retry the operation internally under another contract. The values `0.1.0`, `v0.1`, and `2026-04-06` are not aliases for `0.1`.
L2486|After selecting a contract, the RS MUST include exactly one `PDPP-Version` response field containing the selected identifier on every response it generates for that operation, including errors, `HEAD` responses, and blob redirects. When version validation fails without selecting a contract, the RS MUST omit that response field. It MUST NOT echo an unsupported requested identifier as though it had been selected. Errors and bodyless responses retain the HTTP status, header, and body rules defined elsewhere in this section.
L2658|A conformance report MUST classify each assertion as protocol-visible or adapter-observed. Client use, retention, erasure, lineage, and backup assertions require a declared deployment adapter identifying the tested operation and storage surfaces. Without the required observation, the report MUST mark the assertion UNVERIFIED, never passed. Erasure reports alone are not evidence of deletion.
```

**Problem.** A transient failure under an alternate identifier cannot show whether that identifier is supported or whether the unsupported-version path itself was unavailable.

**Proposed text:**

> If an alternate-identifier attempt gives no decisive result and the target's support for it is unknown, report the version-specific assertion UNVERIFIED. Independently observed fallback or disclosure still decides its own prohibition.

**Suite records:** AS P2-10; alternate-version refusal.

## Appendix: Disposition of resolved and duplicate notes

**Dropped: 7.18-9 (record first authenticated receipt).** Core already requires recording when the first authenticated receipt occurred. It does not require an instruction ID in that observation. Correct the oracle rather than Core.

```core
L1640|The first authenticated receipt is the first lifecycle answer that carries the instruction, or the owner's `delete` choice made in the client. The client MUST record when it occurred. A later delivery, acknowledgement, forwarding, or AS record MUST NOT restart the deadline.
```

**Already answered within the field-sort proposal.** Core line 2245 already puts absent, null and invalid timestamp sorts after valid ones; the open issue concerns direction and tie breakers.

**Merged notes.** The second reference product and A-F28 query-base notes share one proposal. The first retry-timing note and Client P2-2 share one proposal. Hosted client responsibility and brokered metadata discovery share one proposal. The combined freshness/blob note is split into snapshot, semantics and blob proposals so editors can decide them independently.
