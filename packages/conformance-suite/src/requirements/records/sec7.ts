// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { RequirementRecord } from "../catalog.ts";

export const SEC7_RECORDS: readonly RequirementRecord[] = [
  {
    id: "7.2-13", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Declaration display text shown on an earlier consent step that affected an owner choice MUST be recorded in the same way in retained consent evidence, or shown again on final review and bound there.",
    trigger: { kind: "core-condition", coreLine: 1411, condition: "Earlier declaration display text affected an owner choice." },
  },
  {
    id: "7.4-4", coreLine: 1433, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The final approval artifact MUST bind the exact identifier and the receiving client, and retained consent evidence MUST preserve that binding.",
    trigger: { kind: "core-condition", coreLine: 1433, condition: "The owner chooses to disclose a global subject identifier." },
  },
  {
    id: "7.4-5", coreLine: 1433, level: "must-not", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST NOT change a client's `subject.id` between the pairwise value and the chosen identifier in a later grant.",
    trigger: { kind: "core-condition", coreLine: 1433, condition: "A client has a fixed subject identifier." },
  },
  {
    id: "7.4-6", coreLine: 1435, level: "must-not", role: "resource-server", evidenceMethod: "exchange",
    text: "The RS MUST NOT disclose it to a client.",
    trigger: { kind: "core-condition", coreLine: 1435, condition: "The RS holds an internal subject identifier." },
  },
  {
    id: "7.5-1a", coreLine: 1445, leadInLine: 1443, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "authenticate each listed grantor;",
    trigger: { kind: "core-condition", coreLine: 1443, condition: "The AS issues a grant with grantors." },
  },
  {
    id: "7.5-1b", coreLine: 1446, leadInLine: 1443, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "verify, before showing a prospective grantor any subject-specific information or accepting their approval, that the grantor may approve the complete proposed disclosure under an explicit deployment or profile policy.",
    trigger: { kind: "core-condition", coreLine: 1443, condition: "The AS issues a grant with grantors." },
  },
  {
    id: "7.5-1c", coreLine: 1446, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST reject approval when verification fails.",
    trigger: { kind: "core-condition", coreLine: 1446, condition: "Grantor authority verification fails." },
  },
  {
    id: "7.5-1d", coreLine: 1447, leadInLine: 1443, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "show each grantor, on the approval surface, that they approve on the subject's behalf and in which capacity;",
    trigger: { kind: "core-condition", coreLine: 1443, condition: "The AS issues a grant with grantors." },
  },
  {
    id: "7.5-1e", coreLine: 1448, leadInLine: 1443, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "bind each grantor and capacity into the final approval artifact with the other decision fields;",
    trigger: { kind: "core-condition", coreLine: 1443, condition: "The AS issues a grant with grantors." },
  },
  {
    id: "7.5-1f", coreLine: 1449, leadInLine: 1443, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "never record a grantor's identity as the subject.",
    trigger: { kind: "core-condition", coreLine: 1443, condition: "The AS issues a grant with grantors." },
  },
  {
    id: "7-reconciliation-1603", coreLine: 1603, leadInLine: 1601, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "a read or refresh fails in a way that shows the grant may have ended, such as HTTP 401 with Bearer error `invalid_token`, `grant_revoked`, `grant_expired`, `package_child_inactive`, or `invalid_grant` from the token endpoint;",
    trigger: { kind: "core-condition", coreLine: 1603, condition: "A read or refresh fails in a way that shows the grant may have ended." },
  },
  {
    id: "7-reconciliation-1604", coreLine: 1604, leadInLine: 1601, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "the client resumes from suspension or power-off after an attempt fell due.",
    trigger: { kind: "core-condition", coreLine: 1604, condition: "The client resumes after an attempt fell due." },
  },
  {
    id: "7-erasure-1637", coreLine: 1637, leadInLine: 1635, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "its first authenticated receipt of the instruction plus the deletion bound;",
    trigger: { kind: "core-condition", coreLine: 1635, condition: "An erasure instruction applies." },
  },
  {
    id: "7-erasure-1638", coreLine: 1638, leadInLine: 1635, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "each record's [retention ceiling](#grant-retention).",
    trigger: { kind: "core-condition", coreLine: 1635, condition: "An erasure instruction applies." },
  },
  {
    id: "7-1333-1", coreLine: 1333, level: "may", role: "authorization-server", evidenceMethod: "exchange",
    text: "This is a granularity rule, not an identity rule: `grant_id` identifies a grant, and two grants MAY have the same subject, source, and purpose.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1333-2", coreLine: 1333, level: "may", role: "client", evidenceMethod: "isolated-control",
    text: "An authorization request MAY carry several `authorization_details` entries.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.0-1", coreLine: 1333, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "Without such a credential, the AS MUST accept at most one `https://pdpp.dev/data-access` element in an authorization request.",
    trigger: { kind: "core-condition", coreLine: 1333, condition: "No companion binding defines a credential covering several grants." },
  },
  {
    id: "7.0-2", coreLine: 1333, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "It MUST reject a request with more than one with `invalid_authorization_details`.",
    trigger: { kind: "core-condition", coreLine: 1333, condition: "An authorization request carries more than one data-access element." },
  },
  {
    id: "7.0-3", coreLine: 1333, level: "must", role: "profile-publisher", evidenceMethod: "signed-statement",
    text: "A companion binding that expands one requested detail into several resolved details MUST define them and MUST correlate every requested detail with its outcome.",
    trigger: { kind: "core-condition", coreLine: 1333, condition: "A companion binding expands one requested detail into several resolved details." },
  },
  {
    id: "7.0-3b", coreLine: 1333, level: "must", role: "profile-publisher", evidenceMethod: "signed-statement",
    text: "A companion binding that expands one requested detail into several resolved details MUST define them and MUST correlate every requested detail with its outcome.",
    trigger: { kind: "core-condition", coreLine: 1333, condition: "A companion binding expands one requested detail into several resolved details." },
  },
  {
    id: "7.2-2", coreLine: 1405, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST include `required_fields` in every StreamGrant, including when its value is an empty array.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.2-3", coreLine: 1405, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST freeze this set at issuance.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.2-4", coreLine: 1405, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST NOT change the set when it refreshes a token or returns a later authorization result.",
    trigger: { kind: "core-condition", coreLine: 1405, condition: "The AS refreshes a token or returns a later authorization result." },
  },
  {
    id: "7.2-5", coreLine: 1407, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST return the same `required_fields` set in the complete grant delivered to the client and to the authenticated RS.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.2-6", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Before the final approval surface is shown, the AS MUST resolve omitted `instance_ids` to exact eligible instance handles or require an explicit owner choice.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.2-7", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The final approval artifact MUST include the exact resolved `instance_ids`, stream names, fields, `required_fields`, resources, temporal field, `since` stated as inclusive, `until` stated as exclusive, purpose, retention, processing permissions, client identity, and grant expiry.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.2-8", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "For purpose, it MUST include the exact `purpose_code` and any `purpose_description`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.2-9", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The client identity it includes MUST cover the client display metadata actually rendered on the final review surface.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.2-10", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "If `client_claims` are rendered during final review, the final approval artifact and review revision MUST also bind the normalized exact claims with client attribution.",
    trigger: { kind: "core-condition", coreLine: 1411, condition: "`client_claims` are rendered during final review." },
  },
  {
    id: "7.2-11", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "For each declaration display value that final review renders, the final approval artifact and review revision MUST also bind which value it is and the exact string shown.",
    trigger: { kind: "core-condition", coreLine: 1411, condition: "Final review renders a declaration display value." },
  },
  {
    id: "7.2-12", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "For a value chosen from a language map, they MUST bind the chosen language tag, not the whole map (see [Display language](#display-language)).",
    trigger: { kind: "core-condition", coreLine: 1411, condition: "A displayed value is chosen from a language map." },
  },
  {
    id: "7.2-14", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Retained consent evidence MUST preserve these bindings.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.2-15", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The approval mutation MUST bind to an immutable review revision or digest over the authorization decision fields and the bound display text.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.2-16", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "`client_claims` and bound display text MUST remain outside the resolved grant and RS enforcement.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.2-17", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "If instance eligibility or the reviewed revision becomes stale before approval, the AS MUST reject approval and require a new review.",
    trigger: { kind: "core-condition", coreLine: 1411, condition: "Instance eligibility or the reviewed revision becomes stale before approval." },
  },
  {
    id: "7.3-1", coreLine: 1415, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST return one `authorization_details` element per covered grant in every successful OAuth token response that issues a client access token, including refresh responses.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.3-2", coreLine: 1415, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "Each element MUST contain `type` equal to `https://pdpp.dev/data-access` and `grant` containing the complete immutable grant defined by this section.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.3-3", coreLine: 1415, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST NOT substitute the original selection request or a lossy summary.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.3-4", coreLine: 1417, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The result MUST include source provenance, declaration revision, resolved streams, instance handles, fields, the frozen required-field subsets, resource and time constraints, recipient commitments, access mode, and processing permissions and grant expiry when present.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.3-5", coreLine: 1417, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "Omitted optional streams are not grants and MUST NOT appear as authorized in the result.",
    trigger: { kind: "core-condition", coreLine: 1417, condition: "An optional stream was omitted from the grant." },
  },
  {
    id: "7.3-6", coreLine: 1419, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "The client MUST inspect the result before requesting record disclosure.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.3-7", coreLine: 1419, level: "must-not", role: "client", evidenceMethod: "isolated-control",
    text: "It MUST NOT infer authorization from its original request, an MCP tool listing, or a token's syntax.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.3-8", coreLine: 1419, level: "must-not", role: "client", evidenceMethod: "isolated-control",
    text: "A client unable to obtain or interpret the result MUST NOT request disclosure.",
    trigger: { kind: "core-condition", coreLine: 1419, condition: "The client cannot obtain or interpret the result." },
  },
  {
    id: "7-1419-3", coreLine: 1419, level: "may", role: "authorization-server", evidenceMethod: "exchange",
    text: "An AS MAY omit only values that the grant definition itself makes optional.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.3-9", coreLine: 1421, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "For a credential that a companion binding defines to cover several grants, the AS MUST return every covered grant as a separate element.",
    trigger: { kind: "core-condition", coreLine: 1421, condition: "A companion binding defines a credential covering several grants." },
  },
  {
    id: "7.3-10", coreLine: 1421, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "It MUST NOT merge fields, instances, or resources across grants.",
    trigger: { kind: "core-condition", coreLine: 1421, condition: "A companion binding defines a credential covering several grants." },
  },
  {
    id: "7.3-11", coreLine: 1421, level: "must", role: "profile-publisher", evidenceMethod: "signed-statement",
    text: "A binding supporting such tokens MUST preserve each grant's source and client association during enforcement.",
    trigger: { kind: "core-condition", coreLine: 1421, condition: "A companion binding supports tokens covering several grants." },
  },
  {
    id: "7.3-12", coreLine: 1423, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST return the same resolved grant facts to the client and to an authenticated RS, apart from token-specific active-state and expiry fields.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.3-13", coreLine: 1423, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST protect result delivery as part of the authenticated OAuth exchange.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.3-14", coreLine: 1425, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST NOT include inventory for unapproved sources or instances.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.4-1", coreLine: 1429, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST give different clients different identifiers for the same subject, grantor, or instance.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.4-2", coreLine: 1429, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "It MUST give one client the same identifier for that subject, grantor, or instance in every grant and response, and MUST NOT reassign the identifier to another subject, grantor, or instance.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.4-2b", coreLine: 1429, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "It MUST give one client the same identifier for that subject, grantor, or instance in every grant and response, and MUST NOT reassign the identifier to another subject, grantor, or instance.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.4-3", coreLine: 1429, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "The identifier MUST NOT be reversible by clients: a client cannot derive the internal identifier, or another client's identifier, from it.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1433-0", coreLine: 1433, level: "may", role: "authorization-server", evidenceMethod: "exchange",
    text: "A per-client decentralized identifier (DID), such as a pairwise or peer DID, meets this rule and MAY serve as the pairwise identifier.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1433-2", coreLine: 1433, level: "may", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MAY use a globally resolvable identifier, such as a DID, as a client's `subject.id` only when the owner explicitly chooses to disclose it to that client.",
    trigger: { kind: "core-condition", coreLine: 1433, condition: "The owner explicitly chooses to disclose a global identifier to a client." },
  },
  {
    id: "7-1435-0", coreLine: 1435, level: "may", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS and RS MAY also keep an internal subject identifier, which passes only between them.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1469-1", coreLine: 1469, level: "must-not", role: "resource-server", evidenceMethod: "exchange",
    text: "They MUST NOT be conflated:",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.7-2", coreLine: 1473, level: "must", role: "resource-server", evidenceMethod: "exchange",
    text: "RS MUST reject grants with unsupported major versions, returning 400 `unsupported_version`.",
    trigger: { kind: "core-condition", coreLine: 1473, condition: "A grant carries an unsupported major version." },
  },
  {
    id: "7-1477-0", coreLine: 1477, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The current persisted-authorization-state reader MUST reject any persisted authorization state whose version or shape it cannot validate against a supported contract before its caller continues introspection or route handling.",
    trigger: { kind: "core-condition", coreLine: 1477, condition: "Persisted authorization state has an unsupported version or an unvalidatable shape." },
  },
  {
    id: "7-1477-1", coreLine: 1477, level: "must-not", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The reader MUST NOT reconstruct missing authorization or binding facts from current configuration.",
    trigger: { kind: "core-condition", coreLine: 1477, condition: "Persisted authorization state is missing authorization or binding facts." },
  },
  {
    id: "7-1477-2", coreLine: 1477, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "A deployment that cannot support or explicitly migrate such state MUST require fresh consent.",
    trigger: { kind: "core-condition", coreLine: 1477, condition: "A deployment can neither support nor migrate persisted authorization state." },
  },
  {
    id: "7.8-1", coreLine: 1483, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The first token MUST have a finite expiration, set by AS local policy and, when the grant has `expires_at`, no later than `expires_at`.",
    trigger: { kind: "core-condition", coreLine: 1483, condition: "The AS issues the first token of a single_use grant." },
  },
  {
    id: "7.L1483-1", coreLine: 1483, level: "should", role: "authorization-server", evidenceMethod: "exchange",
    text: "That expiration SHOULD be short.",
    trigger: { kind: "core-condition", coreLine: 1483, condition: "The AS issues the first token of a single_use grant." },
  },
  {
    id: "7-1483-6", coreLine: 1483, level: "may", role: "client", evidenceMethod: "exchange",
    text: "The window does not limit the client to one request: the client MAY use the token for repeated reads, retries, and pagination until the window ends or the grant is revoked.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1483-7", coreLine: 1483, level: "may", role: "authorization-server", evidenceMethod: "exchange",
    text: "A later access token in the same refresh-token family MAY carry the grant, but only inside the window.",
    trigger: { kind: "core-condition", coreLine: 1483, condition: "A later token in the same refresh-token family is issued inside the window." },
  },
  {
    id: "7.8-2", coreLine: 1483, level: "must", role: "resource-server", evidenceMethod: "exchange",
    text: "A binding that allows this MUST let the resource server enforce the window end, including under a cached introspection result and for a signed blob URL.",
    trigger: { kind: "core-condition", coreLine: 1483, condition: "A binding lets a later token carry a single_use grant." },
  },
  {
    id: "7.8-3", coreLine: 1483, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "After the window ends, no access token carries the grant, and introspection MUST NOT report the grant active for reads.",
    trigger: { kind: "core-condition", coreLine: 1483, condition: "The single_use read window has ended." },
  },
  {
    id: "7.8-4", coreLine: 1483, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "After first issuance, the AS MUST reject further access-token issuance against the consumed grant, except a successor access token from the same refresh-token family issued before the window ends.",
    trigger: { kind: "core-condition", coreLine: 1483, condition: "A single_use grant has been consumed." },
  },
  {
    id: "7-1484-4", coreLine: 1484, level: "should", role: "authorization-server", evidenceMethod: "exchange",
    text: "Each client access token issued against it SHOULD have a finite expiration; the AS SHOULD issue such a token from a refresh-token family, which allows renewal without re-consent while the family remains valid.",
    trigger: { kind: "core-condition", coreLine: 1484, condition: "The AS issues a token for a continuous grant." },
  },
  {
    id: "7-1484-4b", coreLine: 1484, level: "should", role: "authorization-server", evidenceMethod: "exchange",
    text: "Each client access token issued against it SHOULD have a finite expiration; the AS SHOULD issue such a token from a refresh-token family, which allows renewal without re-consent while the family remains valid.",
    trigger: { kind: "core-condition", coreLine: 1484, condition: "The AS issues a token for a continuous grant." },
  },
  {
    id: "7.9-1", coreLine: 1492, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "When a grant is revoked, read access ends and the AS MUST issue no further processing authority under it.",
    trigger: { kind: "core-condition", coreLine: 1492, condition: "A grant is revoked." },
  },
  {
    id: "7.9-2", coreLine: 1493, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST NOT issue processing authority that outlasts it.",
    trigger: { kind: "core-condition", coreLine: 1493, condition: "The grant has `expires_at`." },
  },
  {
    id: "7.9-3", coreLine: 1495, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "An erasure instruction is the exception: from its effective time, the AS MUST issue no further processing authority, under any grant of the same client, that permits use of the data the instruction covers ([Erasure](#erasure)).",
    trigger: { kind: "core-condition", coreLine: 1495, condition: "An erasure instruction takes effect." },
  },
  {
    id: "7.9-4", coreLine: 1495, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "Authority MUST NOT outlast a known future effective time of an advance instruction.",
    trigger: { kind: "core-condition", coreLine: 1495, condition: "An advance erasure instruction has a known future effective time." },
  },
  {
    id: "7.10-1", coreLine: 1508, level: "must-not", role: "resource-server", evidenceMethod: "exchange",
    text: "It MUST NOT apply a host, viewer, or owner time zone.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.10-2", coreLine: 1510, level: "must", role: "resource-server", evidenceMethod: "exchange",
    text: "JSON Schema `format` is an annotation by default, so implementations MUST apply these rules themselves.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.10-3", coreLine: 1512, level: "should", role: "resource-server", evidenceMethod: "isolated-control",
    text: "The resource server SHOULD report a present but invalid stored value to the operator.",
    trigger: { kind: "core-condition", coreLine: 1512, condition: "A stored time-field value is present but invalid." },
  },
  {
    id: "7.12-1", coreLine: 1528, level: "should", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Authorization server UIs SHOULD model this flow as revocation followed by a new grant request.",
    trigger: { kind: "core-condition", coreLine: 1528, condition: "The owner narrows a grant." },
  },
  {
    id: "7.12-2", coreLine: 1530, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "On that surface the AS MUST state that `delete` makes the client delete its copy from the old grant, subject to the exclusions in [Erasure](#erasure).",
    trigger: { kind: "core-condition", coreLine: 1530, condition: "The owner withdraws a grant in the narrowing flow." },
  },
  {
    id: "7.12-3", coreLine: 1530, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST state that `keep` leaves the client's existing copy usable under the old grant's surviving-use terms, including data that the new grant does not cover.",
    trigger: { kind: "core-condition", coreLine: 1530, condition: "The owner withdraws a grant in the narrowing flow." },
  },
  {
    id: "7-1375-5", coreLine: 1375, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "This contract requires exactly `0.1.0`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1376-4", coreLine: 1376, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Unique identifier.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1378-4", coreLine: 1378, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Exactly `{ id }`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1378-5", coreLine: 1378, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "The `subject.id` is an opaque string, unique within the issuing AS's namespace.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1378-6", coreLine: 1378, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "It is the subject's pairwise identifier for the grant's client (see [Pairwise identifiers](#pairwise-identifiers)).",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1379-4", coreLine: 1379, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Exactly `{ client_id }` or `{ client_id, client_display }`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1379-5", coreLine: 1379, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "`client_display`, when retained, contains requester metadata presented during consent.",
    trigger: { kind: "core-condition", coreLine: 1379, condition: "`client_display` is retained." },
  },
  {
    id: "7-1379-7", coreLine: 1379, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "A displayed `policy_uri` or `tos_uri` is retained as its exact URI target.",
    trigger: { kind: "core-condition", coreLine: 1379, condition: "A `policy_uri` or `tos_uri` is displayed." },
  },
  {
    id: "7-1380-4", coreLine: 1380, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Exact `{ kind, id }` retained from the accepted SourceDeclaration.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1381-4", coreLine: 1381, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "`{ version }` records the opaque revision of the exact declaration snapshot used for consent and issuance.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1381-5", coreLine: 1381, leadInLine: 1371, level: "normative-statement", role: "resource-server", evidenceMethod: "exchange",
    text: "It is evidence metadata, not a live lookup authority.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1382-4", coreLine: 1382, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Machine-readable purpose (see Appendix A).",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1383-5", coreLine: 1383, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Present whenever `purpose_code` is outside Appendix A.",
    trigger: { kind: "core-condition", coreLine: 1383, condition: "`purpose_code` is outside Appendix A." },
  },
  {
    id: "7-1384-4", coreLine: 1384, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "`single_use` or `continuous`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1385-4", coreLine: 1385, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "The exact set of processing permissions the owner approved, as unique absolute URIs.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1385-5", coreLine: 1385, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Present only when non-empty; absent means none.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1386-5", coreLine: 1386, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Always expanded; no wildcards.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1387-5", coreLine: 1387, leadInLine: 1371, level: "normative-statement", role: "resource-server", evidenceMethod: "exchange",
    text: "The resolved streams and fields remain authoritative.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1389-5", coreLine: 1389, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Required when `processing_permissions` includes `https://pdpp.dev/processing/ai_training`.",
    trigger: { kind: "core-condition", coreLine: 1389, condition: "`processing_permissions` includes the AI training permission." },
  },
  {
    id: "7-1390-4", coreLine: 1390, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Present only when representatives approved on the subject's behalf.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1390-5", coreLine: 1390, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "When present, this is a non-empty list of distinct approving representatives.",
    trigger: { kind: "core-condition", coreLine: 1390, condition: "The grant has `grantors`." },
  },
  {
    id: "7-1390-8", coreLine: 1390, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Each entry is exactly `{ id, capacity }`.",
    trigger: { kind: "core-condition", coreLine: 1390, condition: "The grant has `grantors`." },
  },
  {
    id: "7-1390-9", coreLine: 1390, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "`id` is an opaque identifier of the approving person, unique within the issuing AS's namespace.",
    trigger: { kind: "core-condition", coreLine: 1390, condition: "The grant has `grantors`." },
  },
  {
    id: "7-1390-10", coreLine: 1390, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Like `subject.id`, it is pairwise for the grant's client (see [Pairwise identifiers](#pairwise-identifiers)).",
    trigger: { kind: "core-condition", coreLine: 1390, condition: "The grant has `grantors`." },
  },
  {
    id: "7-1390-11", coreLine: 1390, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "`capacity` is an absolute URI that names the basis on which that person approved, such as a parental or legal-representative capacity defined by a profile or deployment.",
    trigger: { kind: "core-condition", coreLine: 1390, condition: "The grant has `grantors`." },
  },
  {
    id: "7-1391-5", coreLine: 1391, leadInLine: 1371, level: "normative-statement", role: "resource-server", evidenceMethod: "exchange",
    text: "Core preserves or ignores an unknown extension value and does not parse it.",
    trigger: { kind: "core-condition", coreLine: 1391, condition: "The grant has an unknown extension value." },
  },
  {
    id: "7-1391-6", coreLine: 1391, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "An extension cannot widen what the grant authorizes or weaken Core semantics.",
    trigger: { kind: "core-condition", coreLine: 1391, condition: "The grant carries extensions." },
  },
  {
    id: "7-1391-7", coreLine: 1391, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "A processing permission is carried only in `processing_permissions`, never in `extensions`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.2-18", coreLine: 1397, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Unique stream name within the grant.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1397-5", coreLine: 1397, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Always concrete; no wildcards in issued grants.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1398-4", coreLine: 1398, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Unique non-empty opaque instance handles.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1398-5", coreLine: 1398, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "A handle is scoped to issuer, subject, and client, is unique across sources, names the same instance in every stream of its source, and is pairwise (see [Pairwise identifiers](#pairwise-identifiers)).",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1398-6", coreLine: 1398, leadInLine: 1371, level: "normative-statement", role: "resource-server", evidenceMethod: "exchange",
    text: "Authorization stays per stream: the handles this row lists authorize this stream only.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1398-7", coreLine: 1398, leadInLine: 1371, level: "normative-statement", role: "resource-server", evidenceMethod: "exchange",
    text: "Multiple handles authorize fan-in only when explicitly listed.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1399-4", coreLine: 1399, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Unique non-empty resolved field allowlist, authoritative for RS enforcement.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1399-5", coreLine: 1399, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Includes every `required_fields` entry.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1399-6", coreLine: 1399, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Top-level field names only.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1400-4", coreLine: 1400, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Unique top-level field names forming the schema-required consent floor frozen from the retained declaration.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1400-5", coreLine: 1400, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Every entry is also in `fields`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1400-6", coreLine: 1400, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "An empty array represents an empty floor.",
    trigger: { kind: "core-condition", coreLine: 1400, condition: "The stream's schema-required floor is empty." },
  },
  {
    id: "7-1401-4", coreLine: 1401, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "The declared `cursor_field` when its schema format is `date` or `date-time` and `fields` includes it; otherwise absent.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1401-5", coreLine: 1401, leadInLine: 1371, level: "normative-statement", role: "resource-server", evidenceMethod: "exchange",
    text: "If absent, client list reads sort by `instance_id` and canonical key string.",
    trigger: { kind: "core-condition", coreLine: 1401, condition: "The stream grant has no `sort_field`." },
  },
  {
    id: "7-1402-4", coreLine: 1402, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Frozen `{ field, type, since?, until? }` resolved from the retained declaration.",
    trigger: { kind: "core-condition", coreLine: 1402, condition: "The stream grant has a `time_constraint`." },
  },
  {
    id: "7-1402-5", coreLine: 1402, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "`field` and `type` are required and at least one bound is present.",
    trigger: { kind: "core-condition", coreLine: 1402, condition: "The stream grant has a `time_constraint`." },
  },
  {
    id: "7-1402-6", coreLine: 1402, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "`type` is `date` or `date-time`; the AS sets it at issuance from the field's format in the retained declaration.",
    trigger: { kind: "core-condition", coreLine: 1402, condition: "The stream grant has a `time_constraint`." },
  },
  {
    id: "7-1402-7", coreLine: 1402, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Each bound has that type.",
    trigger: { kind: "core-condition", coreLine: 1402, condition: "The stream grant has a `time_constraint`." },
  },
  {
    id: "7-1402-8", coreLine: 1402, leadInLine: 1371, level: "normative-statement", role: "resource-server", evidenceMethod: "exchange",
    text: "`since` is inclusive; `until` is exclusive.",
    trigger: { kind: "core-condition", coreLine: 1402, condition: "The stream grant has a `time_constraint`." },
  },
  {
    id: "7-1403-4", coreLine: 1403, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Authorized record IDs in canonical key string encoding.",
    trigger: { kind: "core-condition", coreLine: 1403, condition: "The stream grant has `resources`." },
  },
  {
    id: "7-1403-5", coreLine: 1403, leadInLine: 1371, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Present only when `instance_ids` has exactly one handle.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1403-6", coreLine: 1403, leadInLine: 1371, level: "normative-statement", role: "resource-server", evidenceMethod: "exchange",
    text: "Absent means all records.",
    trigger: { kind: "core-condition", coreLine: 1403, condition: "The stream grant has no `resources`." },
  },
  {
    id: "7-1431-2", coreLine: 1431, leadInLine: 1429, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "When a representative listed in `grantors` authenticates, `sub` is that representative's pairwise identifier, the same value as their `grantors[].id`, and not the subject's.",
    trigger: { kind: "core-condition", coreLine: 1431, condition: "A representative listed in `grantors` authenticates." },
  },
  {
    id: "7-1435-3", coreLine: 1435, leadInLine: 1429, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "An introspection result or grant that the AS returns to a client carries only that client's pairwise identifiers.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1451-1", coreLine: 1451, leadInLine: 1443, level: "normative-statement", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS establishes a person's current authority when such an operation is requested.",
    trigger: { kind: "core-condition", coreLine: 1451, condition: "A later read, owner operation or management of the grant is requested." },
  },
  {
    id: "7-1453-0", coreLine: 1453, leadInLine: 1443, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "An AS that does not support representative approval never issues a grant with `grantors`.",
    trigger: { kind: "core-condition", coreLine: 1453, condition: "The AS does not support representative approval." },
  },
  {
    id: "7-1453-1", coreLine: 1453, leadInLine: 1443, level: "normative-statement", role: "resource-server", evidenceMethod: "exchange",
    text: "A resource server enforces a grant with `grantors` exactly as any other grant; `grantors` records who approved and does not change what the grant authorizes.",
    trigger: { kind: "core-condition", coreLine: 1453, condition: "The grant has `grantors`." },
  },
  {
    id: "7.13-1", coreLine: 1540, level: "may", role: "client", evidenceMethod: "signed-statement",
    text: "Unless an erasure instruction applies, the client MAY keep the grant's held data and MAY use it only within the grant's surviving-use terms:",
    trigger: { kind: "core-condition", coreLine: 1540, condition: "No erasure instruction applies to the grant." },
  },
  {
    id: "7-1542-0", coreLine: 1542, leadInLine: 1540, level: "may", role: "client", evidenceMethod: "signed-statement",
    text: "For a grant without a processing permission, the surviving use is use for the grant's approved purpose, within its `retention`, excluding independent-recipient disclosure ([Independent-recipient disclosure](#independent-recipient-disclosure)).",
    trigger: { kind: "core-condition", coreLine: 1542, condition: "The grant carries no processing permission." },
  },
  {
    id: "7-1543-1", coreLine: 1543, level: "may", role: "client", evidenceMethod: "signed-statement",
    text: "The client MAY keep data held under that grant alone.",
    trigger: { kind: "core-condition", coreLine: 1543, condition: "The grant carries a processing permission." },
  },
  {
    id: "7.13-2", coreLine: 1543, level: "must-not", role: "client", evidenceMethod: "signed-statement",
    text: "Already-issued processing authority remains usable only to the extent, and until the cessation deadline, permitted by its defining profile; the client MUST NOT otherwise use the data.",
    trigger: { kind: "core-condition", coreLine: 1543, condition: "The grant carries a processing permission." },
  },
  {
    id: "7.14-1", coreLine: 1558, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "ASs and clients MUST enforce these limits using conservative time bounds that include clock uncertainty.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.14-1b", coreLine: 1558, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "ASs and clients MUST enforce these limits using conservative time bounds that include clock uncertainty.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.14-2", coreLine: 1558, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "A client MUST count time spent suspended or powered off.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.14-3", coreLine: 1558, level: "must-not", role: "client", evidenceMethod: "signed-statement",
    text: "Clock rollback, restart, restored state, or an uncertain mapping between an AS timestamp and the client's clock MUST NOT extend a deadline.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.14-4", coreLine: 1558, level: "must-not", role: "client", evidenceMethod: "signed-statement",
    text: "If the client cannot establish that a use deadline has not passed, it MUST NOT use the data until it establishes that.",
    trigger: { kind: "core-condition", coreLine: 1558, condition: "The client cannot establish that a use deadline has not passed." },
  },
  {
    id: "7.14-5", coreLine: 1558, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "Before further use after an interruption, it MUST establish whether disposal is overdue and complete any overdue disposal.",
    trigger: { kind: "core-condition", coreLine: 1558, condition: "The client uses held data after an interruption." },
  },
  {
    id: "7.14-6", coreLine: 1558, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "If it cannot establish that a disposal deadline remains in the future, it MUST treat disposal as due.",
    trigger: { kind: "core-condition", coreLine: 1558, condition: "The client cannot establish that a disposal deadline remains in the future." },
  },
  {
    id: "7.15-1", coreLine: 1566, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST obtain an explicit disposition for each grant in the action's scope.",
    trigger: { kind: "core-condition", coreLine: 1566, condition: "The owner withdraws a grant at the AS." },
  },
  {
    id: "7-1566-3", coreLine: 1566, level: "may", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "One choice MAY apply to all.",
    trigger: { kind: "core-condition", coreLine: 1566, condition: "The owner withdraws a grant at the AS." },
  },
  {
    id: "7.15-2", coreLine: 1566, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Before the final step, the AS MUST list the complete affected set and distinguish grants it will end from ended grants whose held-data disposition it will record.",
    trigger: { kind: "core-condition", coreLine: 1566, condition: "The owner withdraws a grant at the AS." },
  },
  {
    id: "7-1569-2", coreLine: 1569, level: "should", role: "client", evidenceMethod: "exchange",
    text: "The client SHOULD convey the choice as `pdpp_disposition` on the revocation request (Section 10).",
    trigger: { kind: "core-condition", coreLine: 1569, condition: "The owner directs the client to revoke the grant." },
  },
  {
    id: "7.15-4", coreLine: 1572, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST show the owner that the grant ended and why, and MUST offer the disposition until the owner chooses.",
    trigger: { kind: "core-condition", coreLine: 1572, condition: "The AS ends a grant that the owner did not ask to end." },
  },
  {
    id: "7.15-4b", coreLine: 1572, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST show the owner that the grant ended and why, and MUST offer the disposition until the owner chooses.",
    trigger: { kind: "core-condition", coreLine: 1572, condition: "The AS ends a grant that the owner did not ask to end." },
  },
  {
    id: "7.15-5", coreLine: 1574, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Before an AS stops answering lifecycle queries for good, it MUST offer the owner a disposition for every grant whose held data may remain.",
    trigger: { kind: "core-condition", coreLine: 1574, condition: "The AS is about to stop answering lifecycle queries for good." },
  },
  {
    id: "7.15-6", coreLine: 1574, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST show each disposition as offered, recorded, sent, or receipt reported.",
    trigger: { kind: "core-condition", coreLine: 1574, condition: "The AS is about to stop answering lifecycle queries for good." },
  },
  {
    id: "7.15-7", coreLine: 1574, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST warn the owner about each `delete` that no client has received yet: once the AS stops answering, the client cannot learn of it.",
    trigger: { kind: "core-condition", coreLine: 1574, condition: "The AS is about to stop answering lifecycle queries for good." },
  },
  {
    id: "7.15-8", coreLine: 1576, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Any interface through which the owner ends a grant, including a programmatic or MCP interface, MUST require an explicit disposition for every grant in the action's scope.",
    trigger: { kind: "core-condition", coreLine: 1576, condition: "The owner ends a grant through any interface." },
  },
  {
    id: "7.15-9", coreLine: 1576, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST reject a request that lacks one and MUST NOT apply a default.",
    trigger: { kind: "core-condition", coreLine: 1576, condition: "The owner ends a grant without a disposition." },
  },
  {
    id: "7.15-9b", coreLine: 1576, level: "must-not", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST reject a request that lacks one and MUST NOT apply a default.",
    trigger: { kind: "core-condition", coreLine: 1576, condition: "The owner ends a grant without a disposition." },
  },
  {
    id: "7.15-10", coreLine: 1576, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "On an interactive surface, the AS MUST present `keep` and `delete` before the final step, with neither preselected.",
    trigger: { kind: "core-condition", coreLine: 1576, condition: "The owner ends a grant on an interactive surface." },
  },
  {
    id: "7.15-11", coreLine: 1576, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "For `keep`, the AS MUST show the surviving-use terms and the retention limit.",
    trigger: { kind: "core-condition", coreLine: 1576, condition: "The owner is offered the `keep` disposition." },
  },
  {
    id: "7.15-12", coreLine: 1576, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "For `delete`, it MUST show the statements that [Erasure](#erasure) requires.",
    trigger: { kind: "core-condition", coreLine: 1576, condition: "The owner is offered the `delete` disposition." },
  },
  {
    id: "7-1578-0", coreLine: 1578, level: "may", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MAY let the owner elect deletion before a grant ends.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.15-13", coreLine: 1578, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST durably record the election as an erasure instruction whose effective time is the end of the grant.",
    trigger: { kind: "core-condition", coreLine: 1578, condition: "The owner elects deletion before a grant ends." },
  },
  {
    id: "7.15-14", coreLine: 1578, level: "must-not", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Before that time, the election alone MUST NOT revoke the grant, prohibit use, or prohibit issuance of processing authority.",
    trigger: { kind: "core-condition", coreLine: 1578, condition: "The owner elects deletion before a grant ends." },
  },
  {
    id: "7.15-15", coreLine: 1578, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "An immediate erasure request for the same grant MUST end the grant and make that instruction effective at that ending.",
    trigger: { kind: "core-condition", coreLine: 1578, condition: "An immediate erasure request arrives for a grant with an advance election." },
  },
  {
    id: "7.15-16", coreLine: 1578, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST retain the instruction identifier and original acceptance record.",
    trigger: { kind: "core-condition", coreLine: 1578, condition: "An immediate erasure request arrives for a grant with an advance election." },
  },
  {
    id: "7.15-17", coreLine: 1578, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "While held data of an ended grant may remain ([Lifecycle durability](#lifecycle-durability)), the AS MUST let the owner request its erasure.",
    trigger: { kind: "core-condition", coreLine: 1578, condition: "Held data of an ended grant may remain." },
  },
  {
    id: "7.15-18", coreLine: 1578, level: "must-not", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "An effective instruction MUST NOT be cancelled or postponed.",
    trigger: { kind: "core-condition", coreLine: 1578, condition: "An erasure instruction is effective." },
  },
  {
    id: "7.16-1", coreLine: 1582, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "A client that offers the owner a way to disconnect it, or to end its access, MUST state in that flow what happens to held data.",
    trigger: { kind: "core-condition", coreLine: 1582, condition: "The client offers the owner a way to disconnect or end access." },
  },
  {
    id: "7.16-2", coreLine: 1582, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "It MUST let the owner choose `keep` or `delete`, with neither preselected.",
    trigger: { kind: "core-condition", coreLine: 1582, condition: "The client offers the owner a way to disconnect or end access." },
  },
  {
    id: "7.L1582-1", coreLine: 1582, level: "should", role: "client", evidenceMethod: "exchange",
    text: "The client SHOULD convey it to the AS, with the time of the choice as `reported_at`: as `pdpp_disposition` on the revocation request (Section 10), or through the [grant lifecycle operation](#grant-lifecycle) when no revocation is involved.",
    trigger: { kind: "core-condition", coreLine: 1582, condition: "The owner chooses `delete` in the client." },
  },
  {
    id: "7.17-1", coreLine: 1593, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST NOT return a positive assessment for a grant to which an erasure instruction applies.",
    trigger: { kind: "core-condition", coreLine: 1593, condition: "An erasure instruction applies to the grant." },
  },
  {
    id: "7.17-2", coreLine: 1593, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST compute every positive assessment from state ordered after every terminal event it has acknowledged ([Lifecycle durability](#lifecycle-durability)).",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.17-3", coreLine: 1595, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "The client MUST associate each assessment with its original request.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1597-0", coreLine: 1597, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "First use. Before first use of a grant's held data, the client MUST hold a positive assessment for that grant.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1597-2", coreLine: 1597, level: "may", role: "client", evidenceMethod: "isolated-control",
    text: "A client that cannot reach the AS keeps its held data and MAY continue to use it as the grant permits.",
    trigger: { kind: "core-condition", coreLine: 1597, condition: "The client cannot reach the AS." },
  },
  {
    id: "7-1599-0", coreLine: 1599, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "Reconciliation. While the client runs and it, or a party acting for it, holds any held data of a grant, the client MUST attempt a lifecycle query for that grant at least once per reconciliation interval.",
    trigger: { kind: "core-condition", coreLine: 1599, condition: "The client runs and it, or a party acting for it, holds held data of a grant." },
  },
  {
    id: "7.17-6", coreLine: 1599, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "If it later holds such data again, the duty resumes, and once a reconciliation interval has passed it MUST start a lifecycle query before further use.",
    trigger: { kind: "core-condition", coreLine: 1599, condition: "The client holds held data of a grant again after a gap." },
  },
  {
    id: "7.17-8", coreLine: 1608, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "While the client runs, unless an attempt succeeds, it MUST start its next attempt within the retry interval of the preceding attempt's start, even if that attempt remains unanswered.",
    trigger: { kind: "core-condition", coreLine: 1608, condition: "An attempt has not succeeded and the client runs and holds held data." },
  },
  {
    id: "7-1608-5", coreLine: 1608, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "On resume after an attempt fell due, it MUST start a lifecycle query before further use.",
    trigger: { kind: "core-condition", coreLine: 1608, condition: "The client resumes after an attempt fell due." },
  },
  {
    id: "7.L1608-1", coreLine: 1608, level: "should", role: "client", evidenceMethod: "isolated-control",
    text: "The client SHOULD space retries by exponential backoff with jitter, capped at the retry interval.",
    trigger: { kind: "core-condition", coreLine: 1608, condition: "The client retries a lifecycle query." },
  },
  {
    id: "7-1608-8", coreLine: 1608, level: "may", role: "client", evidenceMethod: "isolated-control",
    text: "After every attempt for at least one reconciliation interval has failed at the transport level, the client MAY widen the interval between attempt starts up to the reconciliation interval until an attempt gets an HTTP response.",
    trigger: { kind: "core-condition", coreLine: 1608, condition: "Every attempt for a reconciliation interval has failed at the transport level." },
  },
  {
    id: "7-1608-9", coreLine: 1608, level: "may", role: "client", evidenceMethod: "isolated-control",
    text: "When the AS sends `Retry-After`, the client MAY wait that long instead of the retry interval.",
    trigger: { kind: "core-condition", coreLine: 1608, condition: "The AS sends `Retry-After`." },
  },
  {
    id: "7.17-9", coreLine: 1608, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "The reconciliation interval takes precedence over `Retry-After`: the client MUST still attempt a query once per reconciliation interval.",
    trigger: { kind: "core-condition", coreLine: 1608, condition: "The AS sends `Retry-After`." },
  },
  {
    id: "7.18-1", coreLine: 1612, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST record each instruction durably before acknowledging it, with an identifier, the grant, and its acceptance time ([Lifecycle durability](#lifecycle-durability)).",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.18-2", coreLine: 1614, level: "must-not", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "A later `keep` disposition, a retry, expiry, a new grant, or reapproval MUST NOT cancel it.",
    trigger: { kind: "core-condition", coreLine: 1614, condition: "An erasure instruction has been accepted." },
  },
  {
    id: "7.18-3", coreLine: 1623, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "A derivative that mixes covered data with other data MUST be deleted, or regenerated without the covered data.",
    trigger: { kind: "core-condition", coreLine: 1623, condition: "A derivative mixes covered data with other data." },
  },
  {
    id: "7.18-4", coreLine: 1623, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "Regeneration MUST remove the old derivative.",
    trigger: { kind: "core-condition", coreLine: 1623, condition: "A derivative is regenerated without the covered data." },
  },
  {
    id: "7-1633-0", coreLine: 1633, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "Stop use. On learning of an erasure instruction, the client MUST stop use of the covered data as soon as practicable, including queued and in-flight work.",
    trigger: { kind: "core-condition", coreLine: 1633, condition: "The client learns of an erasure instruction." },
  },
  {
    id: "7.18-6", coreLine: 1633, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "It MUST stop no later than the stop-use bound after the effective time.",
    trigger: { kind: "core-condition", coreLine: 1633, condition: "The client learns of an erasure instruction." },
  },
  {
    id: "7.18-7", coreLine: 1633, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "If it learns of the instruction after that deadline, it MUST stop at once.",
    trigger: { kind: "core-condition", coreLine: 1633, condition: "The client learns of the instruction after the stop-use deadline." },
  },
  {
    id: "7.18-9", coreLine: 1640, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "The client MUST record when it occurred.",
    trigger: { kind: "core-condition", coreLine: 1640, condition: "The client has a first authenticated receipt of an erasure instruction." },
  },
  {
    id: "7.18-10", coreLine: 1640, level: "must-not", role: "client", evidenceMethod: "signed-statement",
    text: "A later delivery, acknowledgement, forwarding, or AS record MUST NOT restart the deadline.",
    trigger: { kind: "core-condition", coreLine: 1640, condition: "The client has a first authenticated receipt of an erasure instruction." },
  },
  {
    id: "7.18-11", coreLine: 1642, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "A restore MUST replay deletion state before any restored data becomes usable.",
    trigger: { kind: "core-condition", coreLine: 1642, condition: "A backup is restored." },
  },
  {
    id: "7-1644-0", coreLine: 1644, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "Overdue disposal. A client that misses a deletion deadline, for example while powered off, MUST complete the deletion before any further use of data of that grant.",
    trigger: { kind: "core-condition", coreLine: 1644, condition: "The client misses a deletion deadline." },
  },
  {
    id: "7.18-13", coreLine: 1644, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "It MUST record the missed deadline and MUST NOT report the deletion as completed on time.",
    trigger: { kind: "core-condition", coreLine: 1644, condition: "The client misses a deletion deadline." },
  },
  {
    id: "7.18-13b", coreLine: 1644, level: "must-not", role: "client", evidenceMethod: "signed-statement",
    text: "It MUST record the missed deadline and MUST NOT report the deletion as completed on time.",
    trigger: { kind: "core-condition", coreLine: 1644, condition: "The client misses a deletion deadline." },
  },
  {
    id: "7-1646-0", coreLine: 1646, level: "may", role: "client", evidenceMethod: "signed-statement",
    text: "Legal retention. Where law requires the client to keep some covered data, the client MAY keep that data for that obligation only.",
    trigger: { kind: "core-condition", coreLine: 1646, condition: "Law requires the client to keep some covered data." },
  },
  {
    id: "7.18-14", coreLine: 1646, level: "must-not", role: "client", evidenceMethod: "signed-statement",
    text: "It MUST NOT process that data except as the obligation requires.",
    trigger: { kind: "core-condition", coreLine: 1646, condition: "Law requires the client to keep some covered data." },
  },
  {
    id: "7.18-15", coreLine: 1646, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "The client MUST record the scope of the retained data, the legal basis, and the end of the obligation.",
    trigger: { kind: "core-condition", coreLine: 1646, condition: "Law requires the client to keep some covered data." },
  },
  {
    id: "7.18-16", coreLine: 1646, level: "must-not", role: "client", evidenceMethod: "signed-statement",
    text: "It records the end as a date, as an event or condition, or as unknown, and MUST NOT record an invented date.",
    trigger: { kind: "core-condition", coreLine: 1646, condition: "Law requires the client to keep some covered data." },
  },
  {
    id: "7.18-17", coreLine: 1646, level: "must", role: "client", evidenceMethod: "exchange",
    text: "It MUST report the exception, with its scope and basis, through the [grant lifecycle operation](#grant-lifecycle), unless law prohibits the report or the client has no current client authentication for the grant.",
    trigger: { kind: "core-condition", coreLine: 1646, condition: "Law requires the client to keep some covered data." },
  },
  {
    id: "7-1648-0", coreLine: 1648, level: "should", role: "client", evidenceMethod: "exchange",
    text: "Reports and records. The client SHOULD report its receipt of each instruction and the completion of deletion through the [grant lifecycle operation](#grant-lifecycle).",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.L1648-2", coreLine: 1648, level: "should", role: "client", evidenceMethod: "isolated-control",
    text: "Such a client SHOULD then ask the owner to approve [lifecycle recovery](#lifecycle-recovery) at the owner's next interaction with it, and report the times it recorded.",
    trigger: { kind: "core-condition", coreLine: 1648, condition: "A public client lacks current client authentication after its grant ends." },
  },
  {
    id: "7.18-18", coreLine: 1648, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "It MUST keep a record of each instruction: receipt time, stop-use time, completion time, any exception, and the parties it informed.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1650-0", coreLine: 1650, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "Processing authority. From an instruction's effective time, when it covers data that a grant of the same client carrying a processing permission also covers, the AS MUST issue no further processing authority for that data ([Read access and processing authority](#processing-authority)).",
    trigger: { kind: "core-condition", coreLine: 1650, condition: "An erasure instruction covers data that a processing-permission grant of the same client also covers." },
  },
  {
    id: "7.18-20", coreLine: 1650, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST show the owner the time by which that processing stops under the defining profile, for example \"training on this data stops by 21:40\".",
    trigger: { kind: "core-condition", coreLine: 1650, condition: "An erasure instruction covers data that a processing-permission grant of the same client also covers." },
  },
  {
    id: "7-1650-2", coreLine: 1650, level: "may", role: "client", evidenceMethod: "signed-statement",
    text: "A client that has not learned of an effective erasure instruction MAY exercise processing authority issued before its effective time only within the defining profile's delivery-independent cessation bound.",
    trigger: { kind: "core-condition", coreLine: 1650, condition: "The client has not learned of an effective erasure instruction." },
  },
  {
    id: "7.18-21", coreLine: 1650, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "On learning of the instruction, it MUST apply the defining profile's immediate stop requirements.",
    trigger: { kind: "core-condition", coreLine: 1650, condition: "The client learns of an effective erasure instruction." },
  },
  {
    id: "7-1652-0", coreLine: 1652, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "AS records and owner statements. For each instruction, the AS MUST record separately its acceptance time and the time it first returned the instruction in a lifecycle answer.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.18-23", coreLine: 1652, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST also record, separately, the receipt time and any completion or exception that a client reports.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.18-24", coreLine: 1652, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "When the owner chooses `delete`, the AS MUST state the applicable scope and exceptions.",
    trigger: { kind: "core-condition", coreLine: 1652, condition: "The owner chooses `delete`." },
  },
  {
    id: "7.18-25", coreLine: 1652, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST state that the client learns of the instruction only when it obtains an answer from the AS, which it attempts daily while it runs.",
    trigger: { kind: "core-condition", coreLine: 1652, condition: "The owner chooses `delete`." },
  },
  {
    id: "7.18-26", coreLine: 1652, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST state that an attempt is not an answer, and that there is no maximum delivery delay.",
    trigger: { kind: "core-condition", coreLine: 1652, condition: "The owner chooses `delete`." },
  },
  {
    id: "7.18-27", coreLine: 1652, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST state what happens if the AS stops answering for good before the client receives the instruction.",
    trigger: { kind: "core-condition", coreLine: 1652, condition: "The owner chooses `delete`." },
  },
  {
    id: "7.18-28", coreLine: 1652, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "For a grant that carries a processing permission, it MUST state that the client may keep the data but gains no use or processing authority.",
    trigger: { kind: "core-condition", coreLine: 1652, condition: "The owner chooses `delete` for a grant that carries a processing permission." },
  },
  {
    id: "7.18-29", coreLine: 1652, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST describe these as duties of conforming clients, not proof of remote deletion.",
    trigger: { kind: "core-condition", coreLine: 1652, condition: "The owner chooses `delete`." },
  },
  {
    id: "7.18-30", coreLine: 1654, level: "must-not", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST NOT show a receipt-based deletion deadline calculated from its acceptance time or from its first return of the instruction.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1654-1", coreLine: 1654, level: "may", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MAY show a date measured from a reported receipt time.",
    trigger: { kind: "core-condition", coreLine: 1654, condition: "A receipt time has been reported." },
  },
  {
    id: "7.18-31", coreLine: 1654, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST show which stages it has recorded: requested, sent, receipt reported, and completion or exception reported.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.18-32", coreLine: 1654, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Until a receipt is reported, it MUST show the latest recorded stage and no deletion date, for example \"sent on 2 November; no receipt reported\".",
    trigger: { kind: "core-condition", coreLine: 1654, condition: "No receipt has been reported." },
  },
  {
    id: "7-1658-0", coreLine: 1658, level: "may", role: "client", evidenceMethod: "signed-statement",
    text: "A client MAY let another party hold or process PDPP data for it only within the authority that the client holds.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.19-1", coreLine: 1658, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "The client MUST impose the grant's purpose and retention on that party.",
    trigger: { kind: "core-condition", coreLine: 1658, condition: "The client lets another party hold or process PDPP data." },
  },
  {
    id: "7.19-2", coreLine: 1658, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "The client MUST impose these held-data duties on that party.",
    trigger: { kind: "core-condition", coreLine: 1658, condition: "The client lets another party hold or process PDPP data." },
  },
  {
    id: "7.19-3", coreLine: 1658, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "The client MUST impose the [AI training](#ai-training) restriction on that party.",
    trigger: { kind: "core-condition", coreLine: 1658, condition: "The client lets another party hold or process PDPP data." },
  },
  {
    id: "7.19-4", coreLine: 1660, level: "must-not", role: "client", evidenceMethod: "signed-statement",
    text: "The client MUST NOT treat a party's independent use of the data as processing for the client.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.19-5", coreLine: 1662, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "The client MUST relay every erasure instruction to each party acting for it.",
    trigger: { kind: "core-condition", coreLine: 1662, condition: "The client has a party acting for it and an erasure instruction applies." },
  },
  {
    id: "7.19-6", coreLine: 1662, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "The client MUST relay the deadlines as absolute times.",
    trigger: { kind: "core-condition", coreLine: 1662, condition: "The client has a party acting for it and an erasure instruction applies." },
  },
  {
    id: "7.19-7", coreLine: 1662, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "The client MUST keep a record of the parties it informed and their confirmations.",
    trigger: { kind: "core-condition", coreLine: 1662, condition: "The client has a party acting for it." },
  },
  {
    id: "7.20-1", coreLine: 1668, level: "must-not", role: "client", evidenceMethod: "signed-statement",
    text: "A client MUST NOT disclose PDPP data to an independent recipient unless a registered processing permission expressly covers that disclosure.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.20-2", coreLine: 1668, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "The client MUST hold valid processing authority under the permission's defining profile when it discloses the data.",
    trigger: { kind: "core-condition", coreLine: 1668, condition: "The client discloses data under a registered processing permission." },
  },
  {
    id: "7.20-3", coreLine: 1672, level: "must-not", role: "client", evidenceMethod: "signed-statement",
    text: "A client MUST NOT infer disclosure authority from the grant's purpose, retention, an owner's action instruction, client claims, a positive assessment, or read-token activity.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.20-4", coreLine: 1672, level: "must-not", role: "client", evidenceMethod: "signed-statement",
    text: "A client MUST NOT infer that authority from an exception to erasure or retention.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.20-5", coreLine: 1674, level: "may", role: "client", evidenceMethod: "signed-statement",
    text: "A client MAY disclose data to the owner within the grant's applicable use terms.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.20-6", coreLine: 1674, level: "may", role: "client", evidenceMethod: "signed-statement",
    text: "A client MAY use parties acting for it as [Downstream holders](#downstream-holders) permits.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.20-7", coreLine: 1674, level: "may", role: "resource-server", evidenceMethod: "isolated-control",
    text: "An RS MAY disclose owner-held data under a fresh grant to the receiving client, as Section 3 describes.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.20-8", coreLine: 1676, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "A client relying on that exception MUST limit the disclosure to what the obligation requires.",
    trigger: { kind: "core-condition", coreLine: 1676, condition: "A client discloses PDPP data under the legal-requirement exception." },
  },
  {
    id: "7.20-9", coreLine: 1676, level: "must", role: "client", evidenceMethod: "signed-statement",
    text: "The client MUST record the data disclosed, recipient, time, and legal obligation, unless law prohibits that record.",
    trigger: { kind: "core-condition", coreLine: 1676, condition: "A client discloses PDPP data under the legal-requirement exception." },
  },
  {
    id: "7.21-1", coreLine: 1688, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "Every AS MUST provide it.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1692-0", coreLine: 1692, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "Discovery. In the OAuth binding, the AS MUST advertise the operation as `pdpp_grant_lifecycle_endpoint` in its RFC 8414 metadata.",
    trigger: { kind: "core-condition", coreLine: 1692, condition: "The AS offers the OAuth binding." },
  },
  {
    id: "7-1698-3", coreLine: 1698, level: "may", role: "client", evidenceMethod: "exchange",
    text: "A confidential client MAY repeat the parameter to ask about several grants in one query.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.21-3", coreLine: 1698, level: "must", role: "client", evidenceMethod: "exchange",
    text: "A public client MUST send it once.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.21-4", coreLine: 1709, level: "must", role: "client", evidenceMethod: "exchange",
    text: "A write MUST name exactly one grant.",
    trigger: { kind: "core-condition", coreLine: 1709, condition: "The client sends a lifecycle write." },
  },
  {
    id: "7.21-5", coreLine: 1709, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST reject, with HTTP 400 `invalid_request`, a malformed request, a missing required parameter, an unknown parameter value, and a request that carries both `report` and `pdpp_disposition`.",
    trigger: { kind: "core-condition", coreLine: 1709, condition: "A request is malformed, lacks a required parameter, has an unknown parameter value, or carries both `report` and `pdpp_disposition`." },
  },
  {
    id: "7.21-6", coreLine: 1713, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST accept any access token or refresh token that it issued to that client and that covers the grant, whether active, expired, superseded, or revoked.",
    trigger: { kind: "core-condition", coreLine: 1713, condition: "A public client queries with a token the AS issued to it that covers the grant." },
  },
  {
    id: "7.21-7", coreLine: 1713, level: "must", role: "client", evidenceMethod: "exchange",
    text: "A confidential client MUST authenticate as at the token endpoint.",
    trigger: { kind: "core-condition", coreLine: 1713, condition: "A confidential client sends a lifecycle query." },
  },
  {
    id: "7-1713-4", coreLine: 1713, level: "may", role: "client", evidenceMethod: "exchange",
    text: "It MAY omit `token`; the AS then authorizes each `grant_id` by checking that it issued that grant to the client.",
    trigger: { kind: "core-condition", coreLine: 1713, condition: "A confidential client sends a lifecycle query." },
  },
  {
    id: "7.21-8", coreLine: 1713, level: "must", role: "client", evidenceMethod: "exchange",
    text: "A token bound to a key under [RFC 9449](https://www.rfc-editor.org/rfc/rfc9449) (DPoP) MUST come with a valid DPoP proof for that key.",
    trigger: { kind: "core-condition", coreLine: 1713, condition: "A lifecycle request presents a DPoP-bound token." },
  },
  {
    id: "7-1715-0", coreLine: 1715, level: "must", role: "client", evidenceMethod: "exchange",
    text: "Assertions and proofs. A client that authenticates with a JWT assertion ([RFC 7523](https://www.rfc-editor.org/rfc/rfc7523)) MUST set its `aud` to the AS issuer identifier and MUST include a non-empty `jti` string that uniquely identifies the assertion for that client.",
    trigger: { kind: "core-condition", coreLine: 1715, condition: "A client authenticates with a JWT assertion." },
  },
  {
    id: "7-1715-0b", coreLine: 1715, level: "must", role: "client", evidenceMethod: "exchange",
    text: "Assertions and proofs. A client that authenticates with a JWT assertion ([RFC 7523](https://www.rfc-editor.org/rfc/rfc7523)) MUST set its `aud` to the AS issuer identifier and MUST include a non-empty `jti` string that uniquely identifies the assertion for that client.",
    trigger: { kind: "core-condition", coreLine: 1715, condition: "A client authenticates with a JWT assertion." },
  },
  {
    id: "7.21-10", coreLine: 1715, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST reject an assertion with any other audience or with a missing or empty `jti`.",
    trigger: { kind: "core-condition", coreLine: 1715, condition: "An assertion carries another audience or a missing or empty `jti`." },
  },
  {
    id: "7.21-11", coreLine: 1715, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "It MUST reject reuse of a `jti` already accepted for that client while the previously accepted assertion remains valid.",
    trigger: { kind: "core-condition", coreLine: 1715, condition: "A `jti` already accepted for the client is reused while its assertion remains valid." },
  },
  {
    id: "7.21-12", coreLine: 1715, level: "must", role: "client", evidenceMethod: "exchange",
    text: "A DPoP proof MUST carry `htm` `POST` and an `htu` equal to the lifecycle endpoint URL.",
    trigger: { kind: "core-condition", coreLine: 1715, condition: "A lifecycle request carries a DPoP proof." },
  },
  {
    id: "7.21-13", coreLine: 1715, level: "must", role: "client", evidenceMethod: "exchange",
    text: "When `token` is an access token, the proof MUST carry `ath` for that token.",
    trigger: { kind: "core-condition", coreLine: 1715, condition: "A lifecycle request carries a DPoP proof and `token` is an access token." },
  },
  {
    id: "7.21-14", coreLine: 1715, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST check the proof as RFC 9449 Section 4.3 defines, including `jti` replay detection.",
    trigger: { kind: "core-condition", coreLine: 1715, condition: "A lifecycle request carries a DPoP proof." },
  },
  {
    id: "7-1716-0", coreLine: 1716, level: "may", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Compromise. The AS MAY disable a token for lifecycle use when it learns that the token is compromised.",
    trigger: { kind: "core-condition", coreLine: 1716, condition: "The AS learns that a token is compromised." },
  },
  {
    id: "7.21-15", coreLine: 1716, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST be able to disable any token it issued, including one never presented to this operation.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.21-16", coreLine: 1716, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "It MUST then refuse that token for this operation.",
    trigger: { kind: "core-condition", coreLine: 1716, condition: "The AS has disabled a token for lifecycle use." },
  },
  {
    id: "7-1717-0", coreLine: 1717, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Recovery. A client whose tokens are disabled for lifecycle use MUST be able to recover lifecycle access without a new data grant and without read access.",
    trigger: { kind: "core-condition", coreLine: 1717, condition: "A client's tokens are disabled for lifecycle use." },
  },
  {
    id: "7.21-18", coreLine: 1717, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "For a public client, the AS MUST support [lifecycle recovery](#lifecycle-recovery).",
    trigger: { kind: "core-condition", coreLine: 1717, condition: "The client is public." },
  },
  {
    id: "7-1718-0", coreLine: 1718, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Storage. For this operation the AS MUST keep digests of tokens, not the tokens themselves.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.21-20", coreLine: 1735, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST use the same entry schema and error in each of these cases, echoing only the requested `grant_id`, so that a caller cannot tell them apart.",
    trigger: { kind: "core-condition", coreLine: 1735, condition: "The grant is unknown, was not issued to the client, or is not covered by the presented token." },
  },
  {
    id: "7.21-21", coreLine: 1739, level: "may", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MAY rate-limit the operation with HTTP 429, but MUST admit at least one query per grant per retry interval from each client.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.21-21b", coreLine: 1739, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MAY rate-limit the operation with HTTP 429, but MUST admit at least one query per grant per retry interval from each client.",
    trigger: { kind: "core-condition", coreLine: 1739, condition: "The AS rate-limits the operation." },
  },
  {
    id: "7.21-22", coreLine: 1746, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST end the grant if it has not ended.",
    trigger: { kind: "core-condition", coreLine: 1746, condition: "A request carries `pdpp_disposition=delete`." },
  },
  {
    id: "7.21-23", coreLine: 1746, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "When `reported_at` is present, the request also reports that receipt, and the AS MUST record that event time under the rules for `report=received`.",
    trigger: { kind: "core-condition", coreLine: 1746, condition: "A `pdpp_disposition=delete` request carries `reported_at`." },
  },
  {
    id: "7.21-24", coreLine: 1746, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "When it is absent, the AS records the erasure request but MUST NOT infer a receipt time or a receipt-based deadline from the request's arrival.",
    trigger: { kind: "core-condition", coreLine: 1746, condition: "A `pdpp_disposition=delete` request carries no `reported_at`." },
  },
  {
    id: "7.21-25", coreLine: 1748, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST reject, with `invalid_request`, a `reported_at` later than the request, a `retained_until` in none of its three forms, and a date-time `retained_until` earlier than `reported_at`.",
    trigger: { kind: "core-condition", coreLine: 1748, condition: "A write carries a `reported_at` or `retained_until` that Core refuses." },
  },
  {
    id: "7.21-26", coreLine: 1748, level: "must-not", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST NOT show a `retained` report, or the absence of a report, as completed deletion.",
    trigger: { kind: "core-condition", coreLine: 1748, condition: "The AS holds a `retained` report or no report." },
  },
  {
    id: "7.21-27", coreLine: 1748, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST show the end of a `retained` report in the form the client gave: a date, the event or condition, or that the end is unknown.",
    trigger: { kind: "core-condition", coreLine: 1748, condition: "The AS shows a `retained` report." },
  },
  {
    id: "7-1804-0", coreLine: 1804, level: "may", role: "client", evidenceMethod: "exchange",
    text: "An authorization request MAY carry one `authorization_details` element of type `https://pdpp.dev/grant-lifecycle`, with `grant_ids` containing a non-empty array of distinct, non-empty grant identifier strings.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.22-1", coreLine: 1804, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "Every AS MUST support this type and advertise it in `authorization_details_types_supported`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.22-2", coreLine: 1804, level: "must", role: "client", evidenceMethod: "exchange",
    text: "A recovery request MUST contain no other authorization detail and MUST NOT request read or processing authority.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.22-2b", coreLine: 1804, level: "must-not", role: "client", evidenceMethod: "exchange",
    text: "A recovery request MUST contain no other authorization detail and MUST NOT request read or processing authority.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7.22-3", coreLine: 1804, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MUST reject a malformed or mixed request with `invalid_authorization_details`.",
    trigger: { kind: "core-condition", coreLine: 1804, condition: "A recovery request is malformed or mixed." },
  },
  {
    id: "7.22-4", coreLine: 1806, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST authenticate the owner and verify that it issued each named grant to the requesting client for that owner, including when the grant has ended.",
    trigger: { kind: "core-condition", coreLine: 1806, condition: "A recovery request names grants." },
  },
  {
    id: "7.22-5", coreLine: 1806, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "It MUST reject the element with `invalid_authorization_details` when any grant fails that check, without revealing which grant failed.",
    trigger: { kind: "core-condition", coreLine: 1806, condition: "A named grant fails the issuance check." },
  },
  {
    id: "7.22-6", coreLine: 1806, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Before approval it MUST show the client, source, purpose, and issue date of each grant.",
    trigger: { kind: "core-condition", coreLine: 1806, condition: "A recovery request names grants." },
  },
  {
    id: "7.22-7", coreLine: 1806, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "It MUST state that recovery permits lifecycle queries, erasure reports, and client-conveyed erasure requests for those grants, but gives no read or processing authority.",
    trigger: { kind: "core-condition", coreLine: 1806, condition: "A recovery request names grants." },
  },
  {
    id: "7.22-8", coreLine: 1806, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The approved grant identifier set and client binding MUST be fixed in the approval artifact and retained consent evidence.",
    trigger: { kind: "core-condition", coreLine: 1806, condition: "The owner approves a recovery request." },
  },
  {
    id: "7-1808-3", coreLine: 1808, level: "may", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS MAY give it an expiry; absence of an expiry does not make it expired.",
    trigger: { kind: "core-condition", coreLine: 1808, condition: "The owner approves a recovery request." },
  },
  {
    id: "7.L1808-1", coreLine: 1808, level: "should", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS SHOULD keep a recovery token valid for lifecycle writes until at least the deletion bound after the client's first authenticated receipt of each covered instruction.",
    trigger: { kind: "core-condition", coreLine: 1808, condition: "The owner approves a recovery request." },
  },
  {
    id: "7.22-9", coreLine: 1808, level: "must", role: "authorization-server", evidenceMethod: "exchange",
    text: "Its lifecycle validity is separate from introspection `active`: introspection MUST report `active: false`, and the RS MUST reject it.",
    trigger: { kind: "core-condition", coreLine: 1808, condition: "The AS issues a recovery token." },
  },
  {
    id: "7.22-9b", coreLine: 1808, level: "must", role: "resource-server", evidenceMethod: "exchange",
    text: "Its lifecycle validity is separate from introspection `active`: introspection MUST report `active: false`, and the RS MUST reject it.",
    trigger: { kind: "core-condition", coreLine: 1808, condition: "The AS issues a recovery token." },
  },
  {
    id: "7.22-10", coreLine: 1808, level: "must-not", role: "authorization-server", evidenceMethod: "exchange",
    text: "Issuance MUST NOT create or reopen any data grant, read window, or processing authority.",
    trigger: { kind: "core-condition", coreLine: 1808, condition: "The AS issues a recovery token." },
  },
  {
    id: "7.L1808-2", coreLine: 1808, level: "should", role: "client", evidenceMethod: "exchange",
    text: "A client SHOULD resend a report that the AS refused because its credential had expired, once it holds a credential that authenticates the write.",
    trigger: { kind: "core-condition", coreLine: 1808, condition: "The AS refused a report because the client's credential had expired." },
  },
  {
    id: "7-1714-0", coreLine: 1714, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Writes. A write needs current client authentication.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1714-3", coreLine: 1714, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "An expired, superseded, or revoked token never authenticates a write.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1720-0", coreLine: 1720, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Response. On success the AS returns HTTP 200 with `Content-Type: application/json`, `Cache-Control: no-store`, and `Pragma: no-cache`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1720-1", coreLine: 1720, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "The body is an object with one member, `grants`: an array with one entry per requested `grant_id`, in request order.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1731-0", coreLine: 1731, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "A grant keeps its first ending.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1731-3", coreLine: 1731, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "A later revocation attempt, disposition, or erasure request for an ended grant does not change its `read_state` or `ended_at`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1739-0", coreLine: 1739, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Request-level failures use the error response of RFC 6749 Section 5.2.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1739-1", coreLine: 1739, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "A malformed request gets HTTP 400 `invalid_request`, and failed client authentication gets HTTP 401 `invalid_client`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1739-2", coreLine: 1739, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "A `token` that is unknown, malformed, issued to another client, or disabled for lifecycle use gets HTTP 401 `invalid_token`.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1739-3", coreLine: 1739, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "When the AS cannot compute an answer from ordered state ([Lifecycle durability](#lifecycle-durability)), it returns HTTP 503 `temporarily_unavailable` with `Retry-After`.",
    trigger: { kind: "core-condition", coreLine: 1739, condition: "The AS cannot compute an answer from ordered state." },
  },
  {
    id: "7-1746-2", coreLine: 1746, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "If an advance instruction exists, it becomes effective at that ending.",
    trigger: { kind: "core-condition", coreLine: 1746, condition: "A `pdpp_disposition=delete` request arrives." },
  },
  {
    id: "7-1746-3", coreLine: 1746, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "If an effective instruction exists, the AS returns it without changing its clocks.",
    trigger: { kind: "core-condition", coreLine: 1746, condition: "A `pdpp_disposition=delete` request arrives." },
  },
  {
    id: "7-1746-4", coreLine: 1746, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Otherwise the AS records a new instruction whose acceptance and effective times are the time it durably records the request.",
    trigger: { kind: "core-condition", coreLine: 1746, condition: "A `pdpp_disposition=delete` request arrives." },
  },
  {
    id: "7-1748-1", coreLine: 1748, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "The AS records the first `received` report and the first `completed` report for an instruction.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1748-2", coreLine: 1748, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "A repeated report of that kind succeeds and changes nothing.",
    trigger: { kind: "core-condition", coreLine: 1748, condition: "A repeated `received` or `completed` report arrives." },
  },
  {
    id: "7-1748-3", coreLine: 1748, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "Each `retained` report is kept with the time the AS received it; a later one with a different `retained_until`, `retention_basis`, or `retention_scope` corrects the earlier one and does not overwrite it.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1748-6", coreLine: 1748, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "The entry returned for a write is the lifecycle answer after the write.",
    trigger: { kind: "unconditional" },
  },
  {
    id: "7-1808-0", coreLine: 1808, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "On approval, the token response issues a lifecycle-only access token for exactly the approved grants, returns the approved recovery element in `authorization_details`, and returns no refresh token.",
    trigger: { kind: "core-condition", coreLine: 1808, condition: "The owner approves a recovery request." },
  },
  {
    id: "7-1808-11", coreLine: 1808, leadInLine: 1688, level: "normative-statement", role: "authorization-server", evidenceMethod: "exchange",
    text: "An expired, superseded, or revoked data-access token never authenticates a report.",
    trigger: { kind: "unconditional" },
  },
];
