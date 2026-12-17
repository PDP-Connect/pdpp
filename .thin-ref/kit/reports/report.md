## Worklist

Start with the fixes at the top. The full record ledger keeps all results and reasons; a record can still need more work after its first blocker is cleared.

- **Fix failed requirement: 5.R879-1.**
  - [5.R879-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L879): FAIL (violation). Rendering: The \`consent\_time\_field\` MUST be rendered in human-readable consent UX, with the declared meaning of the field.
  - No request or response metadata is available in the public report for this finding.
  - Private request and answer: private/exchanges.json, key `family:5.R879-1/authorization-family-consent-time-meaning-rendered`. Keep it with you.
- **Fix failed requirement: 8.0-1.**
  - [8.0-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1951): FAIL (violation). A conformant resource server MUST implement this interface for cross-deployment interoperability.
  - No request or response metadata is available in the public report for this finding.
- **Check capability answer: AS-12/view-within-declared-schema.**
  - [5.8-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L916): NOT RUN (input:capability:AS-12/view-within-declared-schema). The AS MUST NOT define a view that includes fields absent from the retained SourceDeclaration schema for the relevant stream.
- **Check capability answer: AS-13/unrecognized-view-uri-treated-as-opaque.**
  - [5.8-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L920): NOT RUN (input:capability:AS-13/unrecognized-view-uri-treated-as-opaque). Implementations MUST treat unrecognized view URIs as opaque identifiers.
- **Check capability answer: AS-13/view-evolution-does-not-widen-an-issued-grant.**
  - [5.10-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L946): NOT RUN (input:capability:AS-13/view-evolution-does-not-widen-an-issued-grant, fixture:local-equivalent-capture, control:declare). Current declaration capabilities MUST NOT widen an issued grant.
- **Check capability answer: evidence-profiles.**
  - [4.7-25](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L455): NOT RUN (input:capability:evidence-profiles). It MUST NOT reveal a value, field name, or subject identifier other than one already disclosed to this caller.
  - [4.7-26](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L455): NOT RUN (input:capability:evidence-profiles). It MUST NOT reveal any fact about hidden data, such as whether a hidden value changed or how many hidden fields or records exist.
  - [4.7-27](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L457): NOT RUN (input:capability:evidence-profiles). A resource server MAY decide per record whether to deliver an item only when that decision is independent of hidden data.
- **Check capability answer: live-passthrough.**
  - [3.0-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L231): NOT RUN (input:capability:live-passthrough). Only live passthrough is bounded by the upstream grant: when the personal server does not hold a copy and reads from the platform to fulfill a downstream request, it MUST stay within the upstream grant.
  - [8.3-21](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2018): NOT RUN (input:capability:live-passthrough). Self-contained JWTs (e.g., signed JWTs) are allowed as an optimization but MUST NOT be the sole revocation mechanism; the RS MUST still be able to check active status through introspection or local equivalent.
- **Check capability answer: multi-instance.**
  - [8.13-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2336): NOT RUN (input:capability:multi-instance, input:capability:multi-instance). It is REQUIRED when the query context covers more than one instance of the stream.
  - [8.13-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2336): NOT RUN (input:capability:multi-instance, input:capability:multi-instance). The resource server MUST reject a missing required \`instance\_id\` with 400 \`invalid\_request\` before it looks up the record.
- **Check capability answer: owner-narrowing.**
  - [6.1-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1031): NOT RUN (input:capability:owner-narrowing). If it issues a grant, the corresponding field in \`client.client\_display\` MUST contain the exact URI presented as text or as a link target; a URI not presented MUST be omitted from that field.
  - [6.11-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1192): NOT RUN (input:capability:owner-narrowing, fixture:seeded-streams). The AS MUST resolve each retained stream's schema-required field set from the retained declaration snapshot before final owner review.
  - [6.11-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1194): NOT RUN (input:capability:owner-narrowing, fixture:seeded-streams). The AS MUST show which fields will remain in every client record projection.
  - [6.11-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1194): NOT RUN (input:capability:owner-narrowing, fixture:seeded-streams). The AS MUST bind the exact \`required\_fields\` set into the final approval artifact and review revision.
  - [6.11-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1194): NOT RUN (input:capability:owner-narrowing, fixture:seeded-streams). The AS MUST retain that binding in the consent evidence.
  - [6.12-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1226): NOT RUN (input:capability:owner-narrowing). The AS MUST apply the existing required-stream and authorization-minimum rules before issuance.
  - [6.13-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1244): NOT RUN (input:capability:owner-narrowing). It MUST resolve the request into explicit grant constraints before final approval.
  - [6.13-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1244): NOT RUN (input:capability:owner-narrowing). It MUST preserve the client identity associated with the authorization request.
  - [6.14-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1248): NOT RUN (input:capability:owner-narrowing, rerun). The AS MUST compute the ceiling before owner narrowing and minimum checks.
  - [6.14-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1250): NOT RUN (input:capability:owner-narrowing, control:seed). The AS MUST NOT infer a client requirement from a schema-required property.
  - [6.14-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1252): NOT RUN (input:capability:owner-narrowing). The AS MUST refuse issuance when the owner approves no streams.
  - [6.14-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1254): NOT RUN (input:capability:owner-narrowing). It MUST show the resolved disclosure and commitments before final approval.
  - [6.14-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1254): NOT RUN (input:capability:owner-narrowing). It MUST NOT present optional selections as compulsory.
  - [6.15-16](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1270): NOT RUN (input:capability:owner-narrowing, rerun, rerun). The AS MUST distinguish validation of a minimum's syntax and declared capability from satisfaction of that minimum by the owner's approved selection.
  - [6.16-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1274): NOT RUN (input:capability:owner-narrowing). The AS MUST NOT interpret narrower access as recipient acceptance of a new purpose or retention obligation.
  - [6.16-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1274): NOT RUN (input:capability:owner-narrowing). It MUST resolve purpose and retention from the current request or applicable recipient-authorized standing terms before owner approval.
  - [6.16-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1276): NOT RUN (input:capability:owner-narrowing). An AS MUST NOT treat a capability advertisement or owner-authored condition alone as recipient acceptance.
  - [6.16-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1276): NOT RUN (input:capability:owner-narrowing). When an owner condition is not covered by recipient authority, the AS MUST refuse issuance or obtain recipient acceptance before presenting the revised final approval.
  - [6.16-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1278): NOT RUN (input:capability:owner-narrowing). An AS MUST NOT claim that an unrepresented owner condition is a Core grant constraint.
  - [6.16-19](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1301): NOT RUN (input:capability:owner-narrowing). The AS MUST complete required-stream and minimum checks before issuing a grant or a client token.
  - [6.16-20](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1301): NOT RUN (input:capability:owner-narrowing). It MUST NOT issue a temporary overbroad grant while choices are unresolved.
  - [7.2-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (input:capability:owner-narrowing, control:renderLocalizedConsent). Retained consent evidence MUST preserve these bindings.
- **Check capability answer: par.**
  - [6.12-23](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1232): NOT RUN (input:capability:par). Client authentication at a pushed authorization endpoint MUST NOT substitute for owner authentication.
  - [6.12-24](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1232): NOT RUN (input:capability:par). Acceptance of a pushed request MUST NOT assert that an owner can approve it.
- **Check capability answer: provenance-policy.**
  - [6.7-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1112): NOT RUN (input:capability:provenance-policy). A resource server MUST NOT interpret an unrecognized grant \`source.kind\` as a known provenance class.
- **Check capability answer: representative-approval.**
  - [6.12-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1216): NOT RUN (input:capability:representative-approval). For representative approval, the AS MUST verify the representative's authority before applying owner-dependent resolution or showing subject-specific information, as \[Representative approval\](#representative-approval) requires.
- **Check capability answer: separated-topology.**
  - [7.7-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1473): NOT RUN (input:capability:separated-topology, fixture:local-equivalent-capture). RS MUST reject grants with unsupported major versions, returning 400 \`unsupported\_version\`.
- **Check capability answer: signed-blob-redirect.**
  - [8.15-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2376): NOT RUN (input:capability:signed-blob-redirect). The signed URL MUST expire no later than the positive-status cache expiry.
  - [8.15-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2376): NOT RUN (input:capability:signed-blob-redirect). If no result was cached, it MUST expire no later than 60 seconds after the RS sent the introspection request that validated the token.
  - [8.15-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2376): NOT RUN (input:capability:signed-blob-redirect). It MUST also expire no later than the access token or grant expiration when present.
- **Check capability answer: ui-locales.**
  - [6.5-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1075): NOT RUN (input:capability:ui-locales). An AS that supports \`ui\_locales\` SHOULD publish \`ui\_locales\_supported\` in its RFC 8414 metadata, listing the languages of its user interface.
- **Provide the setup control: clients.**
  - [6.16-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1274): NOT RUN (control:clients). It MUST retain the evidence identifying those terms and their version with the consent evidence.
- **Provide the setup control: clock.**
  - [4.4-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L315): NOT RUN (control:clock). If it cannot determine that state, it MUST fail the session with 410 \`cursor\_expired\`.
  - [6.16-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1282): NOT RUN (control:clock). It MUST include that expiry in the grant.
- **Provide the setup control: companionAuthorization.**
  - [AS-24a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2540): NOT RUN (control:companionAuthorization). For Core \`data-access\` details, lets the owner approve or decline each detail of a request on its own.
  - [AS-24b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2540): NOT RUN (control:companionAuthorization). Issues one grant for each approved, resolved detail, covering one subject, one source, and one purpose, with its own lifecycle.
- **Provide the setup control: controls.declareEmptyRequiredFloor.**
  - [7-1400-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1400): NOT RUN (control:controls.declareEmptyRequiredFloor). An empty array represents an empty floor.
  - [AS-51c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2567): NOT RUN (control:controls.declareEmptyRequiredFloor). Includes an empty array for an empty floor.
- **Provide the setup control: controls.declareFieldsOnlySelection.**
  - [5.3-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L792): NOT RUN (control:controls.declareFieldsOnlySelection). The AS MUST reject grants that request \`time\_range\` on a stream without a \`consent\_time\_field\`, or that request an unsupported selection parameter.
- **Provide the setup control: controls.declareNullableConsentTime.**
  - [5.6-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L885): NOT RUN (control:controls.declareNullableConsentTime). If the field's schema allows null, the AS SHOULD tell the owner that records without a value are not included.
- **Provide the setup control: controls.loadAuthorizationState.**
  - [7-1477-0](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1477): NOT RUN (control:controls.loadAuthorizationState). The current persisted-authorization-state reader MUST reject any persisted authorization state whose version or shape it cannot validate against a supported contract before its caller continues introspection or route handling.
  - [7-1477-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1477): NOT RUN (control:controls.loadAuthorizationState). The reader MUST NOT reconstruct missing authorization or binding facts from current configuration.
  - [7-1477-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1477): NOT RUN (control:controls.loadAuthorizationState). A deployment that cannot support or explicitly migrate such state MUST require fresh consent.
  - [AS-21a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2537): NOT RUN (control:controls.loadAuthorizationState). Rejects unsupported persisted authorization state before introspection or request handling.
  - [AS-21b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2537): NOT RUN (control:controls.loadAuthorizationState). Does not reconstruct missing facts from current configuration and requires fresh consent when no migration applies.
- **Provide the setup control: controls.publishNextDeclaration.**
  - [7-1381-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1381): NOT RUN (control:controls.publishNextDeclaration). \`{ version }\` records the opaque revision of the exact declaration snapshot used for consent and issuance.
  - [AS-16a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2532): NOT RUN (control:controls.publishNextDeclaration). Retains one exact SourceDeclaration snapshot through request validation, consent display, narrowing, issuance, and consent evidence.
  - [AS-16b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2532): NOT RUN (control:controls.publishNextDeclaration). A later current declaration never substitutes for it.
  - [AS-51d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2567): NOT RUN (control:controls.publishNextDeclaration). Keeps the set unchanged for the life of that grant.
- **Provide the setup control: controls.setClientIdentityNames.**
  - [6.R1029-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1029): NOT RUN (control:controls.setClientIdentityNames). The AS MUST resolve requester identity metadata from the best available source.
  - [6.R1030-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1030): NOT RUN (control:controls.setClientIdentityNames). If the resolved metadata contains a display name, the AS MUST display it to the user during consent.
  - [6.R1030-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1030): NOT RUN (control:controls.setClientIdentityNames). If no display name is available, the AS MUST display \`client\_id\` as the requester identity.
  - [6.R1032-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1032): NOT RUN (control:controls.setClientIdentityNames). If the server has a positive trust signal for the client (e.g., verified domain control, trust registry membership), it MUST render that status distinctly (e.g., a "verified" badge).
  - [6.R1033-1-m](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1033): NOT RUN (control:controls.setClientIdentityNames). The AS MAY treat verified domain control as a positive trust signal under obligation 4, and when it does it MUST name the verified domain rather than assert an unqualified verification (for example "Verified domain: example.com", not "Verified app").
  - [6.R1033-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1033): NOT RUN (control:controls.setClientIdentityNames). It is not an assertion about the client's conduct, its data practices, or any review by the AS operator, and the AS MUST NOT present it as one.
  - [6.R1034-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1034): NOT RUN (control:controls.setClientIdentityNames). The AS MUST treat \`logo\_uri\` as untrusted content until it has been accepted under local policy.
  - [6.R1034-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1034): NOT RUN (control:controls.setClientIdentityNames). It MUST NOT fetch and render a client-supplied remote logo in the consent UI unless the client is verified or the asset has been proxied, cached, and approved under local policy.
  - [6.R1051-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1051): NOT RUN (control:controls.setClientIdentityNames). The AS MUST render \`client\_claims\` content separately from protocol-enforced grant terms and MUST attribute it to the client (e.g., "\[client name\] says:").
  - [6.R1051-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1051): NOT RUN (control:controls.setClientIdentityNames). The AS MUST NOT render client claims in the same visual register as protocol-enforced grant terms, structured policy declarations, or declaration-authored data descriptions.
  - [6.R1053-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1053): NOT RUN (control:controls.setClientIdentityNames). If rendered on the final owner review surface, \`client\_claims\` MUST be normalized and bound exactly, with client attribution, into the immutable final approval artifact and review revision.
  - [6.R1053-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1053): NOT RUN (control:controls.setClientIdentityNames). Retained consent evidence MUST preserve that binding.
  - [6.R1069-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1069): NOT RUN (control:controls.setClientIdentityNames). A conformant AS MUST preserve the distinction between protocol-enforced terms, structured policy declarations, declaration-authored data descriptions, and client-authored claims.
  - [6.R1069-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1069): NOT RUN (control:controls.setClientIdentityNames). It MUST NOT flatten these categories into a single undifferentiated consent surface.
  - [6.5-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1083): NOT RUN (control:controls.setClientIdentityNames, control:owner-page.control). The AS SHOULD isolate the direction of each display value and each client-authored value it renders, for example with \`dir="auto"\` in HTML, or between U+2068 FIRST STRONG ISOLATE and U+2069 POP DIRECTIONAL ISOLATE in plain text.
  - [7.2-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (control:controls.setClientIdentityNames). The client identity it includes MUST cover the client display metadata actually rendered on the final review surface.
  - [7.2-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (control:controls.setClientIdentityNames). If \`client\_claims\` are rendered during final review, the final approval artifact and review revision MUST also bind the normalized exact claims with client attribution.
  - [7-1379-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1379): NOT RUN (control:controls.setClientIdentityNames, control:owner-page.control). \`client\_display\`, when retained, contains requester metadata presented during consent.
  - [7-1379-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1379): NOT RUN (control:controls.setClientIdentityNames, control:owner-page.control). A displayed \`policy\_uri\` or \`tos\_uri\` is retained as its exact URI target.
  - [AS-7a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2520): NOT RUN (control:controls.setClientIdentityNames). Renders requester identity metadata, declaration-authored data descriptions, structured policy declarations, and client-authored claims as semantically distinct categories during consent.
  - [AS-7b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2520): NOT RUN (control:controls.setClientIdentityNames). MUST attribute \`client\_claims\` to the client and MUST NOT present them as protocol-enforced terms.
  - [AS-7b-mn](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2520): NOT RUN (control:controls.setClientIdentityNames). MUST attribute \`client\_claims\` to the client and MUST NOT present them as protocol-enforced terms.
  - [AS-7c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2520): NOT RUN (control:controls.setClientIdentityNames). If \`client\_claims\` are rendered during final review, binds the normalized exact claims into the immutable final approval artifact and review revision, and preserves that binding in retained consent evidence, without adding them to the resolved grant or RS enforcement.
  - [AS-7d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2520): NOT RUN (control:controls.setClientIdentityNames). Records in the issued grant's \`client.client\_display\` the exact \`policy\_uri\` and \`tos\_uri\` it presented during consent, and omits any it did not present.
- **Provide the setup control: controls.setDeclarationLabel.**
  - [AS-49](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2565): NOT RUN (control:controls.setDeclarationLabel). Renders all declaration display values and client-authored values, including \`client\_display\`, resolved client metadata, \`purpose\_description\`, and \`client\_claims\`, safely for their output context under Section 5.
- **Provide the setup control: controls.setEligibility.**
  - [6.12-29](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1236): NOT RUN (control:controls.setEligibility). For requests that differ only in protected owner state, the AS MUST use equivalent pre-authentication status, response structure, redirects, headers, and transaction-state behavior.
  - [6.12-31](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1236): NOT RUN (control:controls.setEligibility). The AS MUST apply the same requirement to client-visible eligibility denials after authenticated review.
  - [AS-27c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2543): NOT RUN (control:controls.setEligibility). This error applies only to public invalidity.
  - [AS-27d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2543): NOT RUN (control:controls.setEligibility). A failure that depends on a declaration accepted privately for the owner is an eligibility failure under \[Authorization privacy boundary\](#authorization-privacy) and MUST NOT produce a client-visible declaration-dependent validation error.
  - [AS-30e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2546): NOT RUN (control:controls.setEligibility). Reports an unmet minimum on a required stream as \`access\_denied\` and a malformed \`minimum\` as \`invalid\_authorization\_details\`.
  - [AS-52a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2568): NOT RUN (control:controls.setEligibility). Applies \[Authorization privacy boundary\](#authorization-privacy) to every supported authorization entry point.
  - [AS-52b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2568): NOT RUN (control:controls.setEligibility). Performs owner-independent syntax and binding checks without querying private owner availability.
  - [AS-52c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2568): NOT RUN (control:controls.setEligibility). Defers owner-dependent resolution to authenticated review.
  - [AS-53a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2569): NOT RUN (control:controls.setEligibility). Keeps optional ineligible streams unapproved.
  - [AS-53b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2569): NOT RUN (control:controls.setEligibility). Refuses required ineligible streams and unmet required authorization minima with \`access\_denied\`.
  - [AS-53c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2569): NOT RUN (control:controls.setEligibility). Preserves \`invalid\_authorization\_details\` for malformed or unsupported details and any error defined for a specific authorization-details type.
  - [AS-57a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2573): NOT RUN (control:controls.setEligibility). Passes a differential authorization-privacy case that varies private declaration acceptance, temporal capability, and view availability against a matched owner refusal.
  - [AS-57b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2573): NOT RUN (control:controls.setEligibility). The client-visible result, the callback, and any transaction-status channel are equivalent across the variants, and no unapproved diagnostic reaches the client.
- **Provide the setup control: controls.setIdentifierElection.**
  - [7.4-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1433): NOT RUN (control:controls.setIdentifierElection). The final approval artifact MUST bind the exact identifier and the receiving client, and retained consent evidence MUST preserve that binding.
  - [7.4-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1433): NOT RUN (control:controls.setIdentifierElection). The AS MUST NOT change a client's \`subject.id\` between the pairwise value and the chosen identifier in a later grant.
- **Provide the setup control: declarations.ack.**
  - [5.R798-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L798): NOT RUN (control:declarations.ack). The AS MUST meta-validate each embedded stream schema before accepting the declaration.
  - [5.10-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L940): NOT RUN (control:declarations.ack). Different parsed content under an accepted key is equivocation: the authorization server MUST reject it and retain the previously accepted content, and MUST NOT infer ordering or freshness from \`declaration\_version\`.
  - [5.10-4-mn](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L940): NOT RUN (control:declarations.ack). Different parsed content under an accepted key is equivocation: the authorization server MUST reject it and retain the previously accepted content, and MUST NOT infer ordering or freshness from \`declaration\_version\`.
  - [AS-22a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2538): NOT RUN (control:declarations.ack). Rejects a source declaration containing an unrecognized \`source.kind\` or \`streams\[\].semantics\` value.
  - [AS-22b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2538): NOT RUN (control:declarations.ack). Rejects a language map or \`display.default\_language\` that breaks a structural or language-tag rule in \[Display text languages\](#display-text-languages).
- **Provide the setup control: declarations.protected-resource.**
  - [5.R936-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L936): NOT RUN (control:declarations.protected-resource). The authorization server MUST reject any mismatch before consent or grant issuance.
- **Provide the setup control: declarations.read.**
  - [5.R942-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L942): NOT RUN (control:declarations.read). When retrieving a declaration, the authorization server MUST use HTTPS without ambient credentials.
  - [5.R942-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L942): NOT RUN (control:declarations.read). It MUST validate every redirect target and the final URL against its accepted declaration pointer and network policy.
  - [5.R942-3a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L942): NOT RUN (control:declarations.read). It MUST reject a declaration that requires automatic retrieval of a remote schema, and MUST fail closed when any check fails.
  - [5.R942-3b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L942): NOT RUN (control:declarations.read). It MUST reject a declaration that requires automatic retrieval of a remote schema, and MUST fail closed when any check fails.
  - [5.R944-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L944): NOT RUN (control:declarations.read). The authorization server MUST validate the destination address against its network policy immediately before each connection attempt, including each redirect hop.
  - [5.R944-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L944): NOT RUN (control:declarations.read). It MUST connect only to an address from that validated result.
  - [AS-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2525): NOT RUN (control:declarations.read). MUST NOT define a view including fields absent from the retained SourceDeclaration schema.
  - [AS-48a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2564): NOT RUN (control:declarations.read). Retrieves declarations over HTTPS without ambient credentials.
  - [AS-48b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2564): NOT RUN (control:declarations.read). Validates every redirect and final URL against its accepted pointer and network policy.
  - [AS-48c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2564): NOT RUN (control:declarations.read). Validates the destination immediately before each connection and connects only to that validated address.
  - [AS-48d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2564): NOT RUN (control:declarations.read). Rejects automatic remote-schema retrieval and fails closed on any failed check, as Section 5 requires.
- **Provide the setup control: declare.**
  - [4.3-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L288): NOT RUN (control:declare). An RS unable to serve a requested projection without changing the meaning of the disclosed data MUST refuse that read with HTTP 403 \`disclosure\_unavailable\`.
  - [4.3-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L288): NOT RUN (control:declare). It MUST NOT repair the projection by disclosing unauthorized fields.
  - [4.6-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L402): NOT RUN (control:declare). The AS MUST reject a \`resources\[\]\` entry that is not in canonical form.
  - [5.5-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L858): NOT RUN (control:declare). Otherwise the declaration does not state its language, and the AS MUST NOT assume one.
  - [5.6-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L877): NOT RUN (control:declare). For a time-bounded grant on such a stream, the AS MUST tell the owner that matched records can contain data from outside the bounds, and say what the matched value is.
  - [5.6-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L877): NOT RUN (control:declare). The AS MUST NOT present such a grant as limited to data inside the bounds.
  - [5.6-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L881): NOT RUN (control:declare). The AS MAY show a relative label, such as "last 90 days", only if the AS has verified that the label is true for that stream's exact bounds.
  - [5.6-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L882): NOT RUN (control:declare). For a \`date\` field, the consent text MUST state whose day the value is, as the field's declared meaning describes it: for example "the day Oura assigns, in your local time" or "the budget date you entered in YNAB".
  - [5.6-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L883): NOT RUN (control:declare). A \`continuous\` grant with \`since\` and no \`until\` MUST be described as covering records since that bound, including new records as they arrive.
  - [5.6-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L883): NOT RUN (control:declare). It MUST NOT be described as a rolling window.
  - [5.6-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L884): NOT RUN (control:declare). For a \`continuous\` grant, the AS MUST tell the owner that the client can see records leave the window when their time values change (see \[Time constraint semantics\](#time-constraint-semantics)).
  - [6.12-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1220): NOT RUN (control:declare, control:owner-review). The AS MUST NOT treat the absence of an eligible owner source or instance as malformed authorization details.
  - [6.12-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1222): NOT RUN (control:declare, control:owner-review). The AS MUST NOT return a client-visible declaration-dependent validation error for an unapproved source or stream.
  - [6.12-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1226): NOT RUN (control:declare). The AS MUST treat an otherwise valid stream that has no eligible instance as unapproved.
  - [6.12-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1226): NOT RUN (control:declare). The AS MUST refuse the detail when a required stream cannot be retained.
  - [6.15-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1266): NOT RUN (control:declare). Error descriptions MUST NOT reveal unapproved source, instance, record, or field existence.
  - [7.2-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1405): NOT RUN (control:declare, input:capability:owner-narrowing). The AS MUST freeze this set at issuance.
  - [7.2-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1405): NOT RUN (control:declare). The AS MUST NOT change the set when it refreshes a token or returns a later authorization result.
  - [8.12-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2228): NOT RUN (control:declare). Advanced stream-specific query power MUST be declared in stream metadata under \`query\`.
- **Provide the setup control: evidenceBindingFixture.**
  - [4.7-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L424): NOT RUN (control:evidenceBindingFixture). The proof MUST cover \`refs\`.
- **Provide the setup control: expireSyncCursor.**
  - [4.4-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L321): NOT RUN (control:expireSyncCursor). If a client's token has expired, the resource server MUST return HTTP 410 Gone with error code \`cursor\_expired\`.
- **Provide the setup control: hostedClients.**
  - [6.R1023-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1023): NOT RUN (control:hostedClients). The \*interoperability\* obligation: a conforming authorization server MUST NOT reject a valid client ID metadata document solely because the client is not preregistered.
  - [AS-50a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2566): NOT RUN (control:hostedClients). Accepts a valid client ID metadata document as an identity without requiring preregistration.
  - [AS-50b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2566): NOT RUN (control:hostedClients). Keeps that identity-form acceptance distinct from authorization or admission denial under local policy, as Section 6 requires.
- **Provide the setup control: identities.**
  - [4.11-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L589): NOT RUN (control:identities). For an owner token, the target MUST fall within its subject, source, connection, and operation scope; no client grant is required or synthesized.
  - [6.12-26](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1234): NOT RUN (control:identities). When a noninteractive request cannot proceed without owner authentication or review, the AS MUST use an error permitted by that binding for the missing interaction.
  - [6.12-27](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1234): NOT RUN (control:identities). The AS MUST NOT choose that error according to source or instance eligibility.
  - [6.12-28](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1234): NOT RUN (control:identities). An identity hint MUST NOT satisfy it.
- **Provide the setup control: lifecycle.upgradeFamilies.**
  - [S10-token-security-20](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2743): NOT RUN (control:lifecycle.upgradeFamilies). On upgrade, an implementation MUST NOT infer family linkage for an existing bearer.
  - [S10-token-security-21a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2743): NOT RUN (control:lifecycle.upgradeFamilies). Any live refresh family without persisted bearer linkage MUST be revoked together with its grant- or package-bound bearer tokens and MUST require fresh authorization.
  - [S10-token-security-21b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2743): NOT RUN (control:lifecycle.upgradeFamilies). Any live refresh family without persisted bearer linkage MUST be revoked together with its grant- or package-bound bearer tokens and MUST require fresh authorization.
- **Provide the setup control: lifecycleDeployment.**
  - [6.8-20](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1154): NOT RUN (control:lifecycleDeployment). The owner MUST select that detail by a distinct affirmative action, even when it is the only detail.
  - [6.8-21](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1154): NOT RUN (control:lifecycleDeployment). The AS MUST NOT present it as selected by default.
  - [6.8-22](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1154): NOT RUN (control:lifecycleDeployment). The owner MUST be able to approve every other detail while declining it, and the AS MUST NOT make approval of another detail depend on it.
  - [6.8-23](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1154): NOT RUN (control:lifecycleDeployment). The AS MUST render each permission as a distinct, labeled term, not as part of the purpose.
  - [6.8-25](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1156): NOT RUN (control:lifecycleDeployment). The final approval artifact, review revision, retained consent evidence, issued grant, token result, and introspection result MUST carry the exact permission set.
  - [6.L1156-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1156): NOT RUN (control:lifecycleDeployment). If the set changes after review, including by removal, the AS MUST reject approval and require a new review.
  - [6.9-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1164): NOT RUN (control:lifecycleDeployment). For data obtained through PDPP, a grant carrying \`https://pdpp.dev/processing/ai\_training\` MUST cover the originating subject, source, stream, instance, fields, resources, and time constraint.
  - [6.10-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1172): NOT RUN (control:lifecycleDeployment). The AS MUST reject such a detail without one, with \`invalid\_authorization\_details\` in the OAuth/RAR binding.
  - [6.10-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1172): NOT RUN (control:lifecycleDeployment). The AS MUST label the detail as AI training on the approval surface.
  - [6.10-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1172): NOT RUN (control:lifecycleDeployment). An AS MUST include \`expires\_at\` in every grant carrying the AI training permission.
  - [6.10-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1172): NOT RUN (control:lifecycleDeployment). The expiry MUST be later than \`issued\_at\`.
  - [6.10-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1172): NOT RUN (control:lifecycleDeployment). The AS MUST include that expiry in final owner review and bind it into the approval artifact and retained consent evidence.
  - [6.16-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1282): NOT RUN (control:lifecycleDeployment). The AS MUST include any processing permissions in final owner review and in the grant, as \[Processing permissions\](#processing-permissions) defines.
  - [7.3-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1421): NOT RUN (control:lifecycleDeployment). For a credential that a companion binding defines to cover several grants, the AS MUST return every covered grant as a separate element.
  - [7.3-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1421): NOT RUN (control:lifecycleDeployment). It MUST NOT merge fields, instances, or resources across grants.
  - [7.8-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1483): NOT RUN (control:lifecycleDeployment). The first token MUST have a finite expiration, set by AS local policy and, when the grant has \`expires\_at\`, no later than \`expires\_at\`.
  - [7.8-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1483): NOT RUN (control:lifecycleDeployment). After the window ends, no access token carries the grant, and introspection MUST NOT report the grant active for reads.
  - [7.9-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1492): NOT RUN (control:lifecycleDeployment). When a grant is revoked, read access ends and the AS MUST issue no further processing authority under it.
  - [7.9-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1493): NOT RUN (control:lifecycleDeployment). The AS MUST NOT issue processing authority that outlasts it.
  - [7.9-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1495): NOT RUN (control:lifecycleDeployment). An erasure instruction is the exception: from its effective time, the AS MUST issue no further processing authority, under any grant of the same client, that permits use of the data the instruction covers (\[Erasure\](#erasure)).
  - [7.9-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1495): NOT RUN (control:lifecycleDeployment). Authority MUST NOT outlast a known future effective time of an advance instruction.
  - [7.14-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1558): NOT RUN (control:lifecycleDeployment). ASs and clients MUST enforce these limits using conservative time bounds that include clock uncertainty.
  - [7.15-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1566): NOT RUN (control:lifecycleDeployment). The AS MUST obtain an explicit disposition for each grant in the action's scope.
  - [7.15-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1566): NOT RUN (control:lifecycleDeployment). Before the final step, the AS MUST list the complete affected set and distinguish grants it will end from ended grants whose held-data disposition it will record.
  - [7.15-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1572): NOT RUN (control:lifecycleDeployment). The AS MUST show the owner that the grant ended and why, and MUST offer the disposition until the owner chooses.
  - [7.15-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1574): NOT RUN (control:lifecycleDeployment). Before an AS stops answering lifecycle queries for good, it MUST offer the owner a disposition for every grant whose held data may remain.
  - [7.15-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1574): NOT RUN (control:lifecycleDeployment). It MUST show each disposition as offered, recorded, sent, or receipt reported.
  - [7.15-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1574): NOT RUN (control:lifecycleDeployment). It MUST warn the owner about each \`delete\` that no client has received yet: once the AS stops answering, the client cannot learn of it.
  - [7.15-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1576): NOT RUN (control:lifecycleDeployment). Any interface through which the owner ends a grant, including a programmatic or MCP interface, MUST require an explicit disposition for every grant in the action's scope.
  - [7.15-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1576): NOT RUN (control:lifecycleDeployment). The AS MUST reject a request that lacks one and MUST NOT apply a default.
  - [7.15-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1578): NOT RUN (control:lifecycleDeployment). The AS MUST durably record the election as an erasure instruction whose effective time is the end of the grant.
  - [7.15-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1578): NOT RUN (control:lifecycleDeployment). Before that time, the election alone MUST NOT revoke the grant, prohibit use, or prohibit issuance of processing authority.
  - [7.15-15](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1578): NOT RUN (control:lifecycleDeployment). An immediate erasure request for the same grant MUST end the grant and make that instruction effective at that ending.
  - [7.15-16](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1578): NOT RUN (control:lifecycleDeployment). It MUST retain the instruction identifier and original acceptance record.
  - [7.15-17](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1578): NOT RUN (control:lifecycleDeployment). While held data of an ended grant may remain (\[Lifecycle durability\](#lifecycle-durability)), the AS MUST let the owner request its erasure.
  - [7.15-18](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1578): NOT RUN (control:lifecycleDeployment). An effective instruction MUST NOT be cancelled or postponed.
  - [7.17-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1593): NOT RUN (control:lifecycleDeployment). The AS MUST NOT return a positive assessment for a grant to which an erasure instruction applies.
  - [7.17-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1593): NOT RUN (control:lifecycleDeployment). The AS MUST compute every positive assessment from state ordered after every terminal event it has acknowledged (\[Lifecycle durability\](#lifecycle-durability)).
  - [7.18-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1612): NOT RUN (control:lifecycleDeployment). The AS MUST record each instruction durably before acknowledging it, with an identifier, the grant, and its acceptance time (\[Lifecycle durability\](#lifecycle-durability)).
  - [7.18-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1614): NOT RUN (control:lifecycleDeployment). A later \`keep\` disposition, a retry, expiry, a new grant, or reapproval MUST NOT cancel it.
  - [7.18-20](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1650): NOT RUN (control:lifecycleDeployment). The AS MUST show the owner the time by which that processing stops under the defining profile, for example "training on this data stops by 21:40".
  - [7.18-23](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1652): NOT RUN (control:lifecycleDeployment). It MUST also record, separately, the receipt time and any completion or exception that a client reports.
  - [7.18-24](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1652): NOT RUN (control:lifecycleDeployment). When the owner chooses \`delete\`, the AS MUST state the applicable scope and exceptions.
  - [7.18-25](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1652): NOT RUN (control:lifecycleDeployment). It MUST state that the client learns of the instruction only when it obtains an answer from the AS, which it attempts daily while it runs.
  - [7.18-26](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1652): NOT RUN (control:lifecycleDeployment). It MUST state that an attempt is not an answer, and that there is no maximum delivery delay.
  - [7.18-27](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1652): NOT RUN (control:lifecycleDeployment). It MUST state what happens if the AS stops answering for good before the client receives the instruction.
  - [7.18-30](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1654): NOT RUN (control:lifecycleDeployment). The AS MUST NOT show a receipt-based deletion deadline calculated from its acceptance time or from its first return of the instruction.
  - [7.18-31](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1654): NOT RUN (control:lifecycleDeployment). It MUST show which stages it has recorded: requested, sent, receipt reported, and completion or exception reported.
  - [7.18-32](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1654): NOT RUN (control:lifecycleDeployment). Until a receipt is reported, it MUST show the latest recorded stage and no deletion date, for example "sent on 2 November; no receipt reported".
  - [7.20-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1674): NOT RUN (control:lifecycleDeployment). An RS MAY disclose owner-held data under a fresh grant to the receiving client, as Section 3 describes.
  - [7.21-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1688): NOT RUN (control:lifecycleDeployment). Every AS MUST provide it.
  - [7.21-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1709): NOT RUN (control:lifecycleDeployment). The AS MUST reject, with HTTP 400 \`invalid\_request\`, a malformed request, a missing required parameter, an unknown parameter value, and a request that carries both \`report\` and \`pdpp\_disposition\`.
  - [7.21-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1715): NOT RUN (control:lifecycleDeployment). The AS MUST reject an assertion with any other audience or with a missing or empty \`jti\`.
  - [7.21-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1715): NOT RUN (control:lifecycleDeployment). It MUST reject reuse of a \`jti\` already accepted for that client while the previously accepted assertion remains valid.
  - [7.21-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1715): NOT RUN (control:lifecycleDeployment). The AS MUST check the proof as RFC 9449 Section 4.3 defines, including \`jti\` replay detection.
  - [7.21-15](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1716): NOT RUN (control:lifecycleDeployment). It MUST be able to disable any token it issued, including one never presented to this operation.
  - [7.21-16](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1716): NOT RUN (control:lifecycleDeployment). It MUST then refuse that token for this operation.
  - [7.21-18](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1717): NOT RUN (control:lifecycleDeployment). For a public client, the AS MUST support \[lifecycle recovery\](#lifecycle-recovery).
  - [7.21-20](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1735): NOT RUN (control:lifecycleDeployment). The AS MUST use the same entry schema and error in each of these cases, echoing only the requested \`grant\_id\`, so that a caller cannot tell them apart.
  - [7.21-21](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1739): NOT RUN (control:lifecycleDeployment). The AS MAY rate-limit the operation with HTTP 429, but MUST admit at least one query per grant per retry interval from each client.
  - [7.21-22](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1746): NOT RUN (control:lifecycleDeployment). The AS MUST end the grant if it has not ended.
  - [7.21-23](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1746): NOT RUN (control:lifecycleDeployment). When \`reported\_at\` is present, the request also reports that receipt, and the AS MUST record that event time under the rules for \`report=received\`.
  - [7.21-24](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1746): NOT RUN (control:lifecycleDeployment). When it is absent, the AS records the erasure request but MUST NOT infer a receipt time or a receipt-based deadline from the request's arrival.
  - [7.21-25](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1748): NOT RUN (control:lifecycleDeployment). The AS MUST reject, with \`invalid\_request\`, a \`reported\_at\` later than the request, a \`retained\_until\` in none of its three forms, and a date-time \`retained\_until\` earlier than \`reported\_at\`.
  - [7.21-26](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1748): NOT RUN (control:lifecycleDeployment). The AS MUST NOT show a \`retained\` report, or the absence of a report, as completed deletion.
  - [7.21-27](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1748): NOT RUN (control:lifecycleDeployment). It MUST show the end of a \`retained\` report in the form the client gave: a date, the event or condition, or that the end is unknown.
  - [7.22-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1804): NOT RUN (control:lifecycleDeployment). The AS MUST reject a malformed or mixed request with \`invalid\_authorization\_details\`.
  - [7.22-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1806): NOT RUN (control:lifecycleDeployment). The AS MUST authenticate the owner and verify that it issued each named grant to the requesting client for that owner, including when the grant has ended.
  - [7.22-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1806): NOT RUN (control:lifecycleDeployment). It MUST reject the element with \`invalid\_authorization\_details\` when any grant fails that check, without revealing which grant failed.
  - [7.22-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1806): NOT RUN (control:lifecycleDeployment). Before approval it MUST show the client, source, purpose, and issue date of each grant.
  - [7.22-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1806): NOT RUN (control:lifecycleDeployment). It MUST state that recovery permits lifecycle queries, erasure reports, and client-conveyed erasure requests for those grants, but gives no read or processing authority.
  - [7.22-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1806): NOT RUN (control:lifecycleDeployment). The approved grant identifier set and client binding MUST be fixed in the approval artifact and retained consent evidence.
  - [7.22-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1808): NOT RUN (control:lifecycleDeployment). Its lifecycle validity is separate from introspection \`active\`: introspection MUST report \`active: false\`, and the RS MUST reject it.
  - [7.22-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1808): NOT RUN (control:lifecycleDeployment). Issuance MUST NOT create or reopen any data grant, read window, or processing authority.
  - [7.23-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1814): NOT RUN (control:lifecycleDeployment). The AS MUST disclose that limitation in its durability statement below.
  - [7.23-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1816): NOT RUN (control:lifecycleDeployment). The AS MUST record each terminal event durably before it acknowledges the event to the owner or to a client.
  - [7.23-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1817): NOT RUN (control:lifecycleDeployment). That record MUST be totally ordered against the AS's issuance of tokens, processing authority, and positive assessments.
  - [7.23-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1817): NOT RUN (control:lifecycleDeployment). A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.
  - [7.23-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1818): NOT RUN (control:lifecycleDeployment). Each path MUST compute its result from state that includes every terminal event acknowledged before the computation.
  - [7.23-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1819): NOT RUN (control:lifecycleDeployment). That result's original computation MUST meet the ordering rule.
  - [7.23-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1819): NOT RUN (control:lifecycleDeployment). A delayed response, restore, replay, or clock discontinuity MUST NOT restart it.
  - [7.23-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1820): NOT RUN (control:lifecycleDeployment). The AS MUST NOT then use it to report a revoked grant active, to issue or re-deliver a token for that grant, or to issue processing authority.
  - [7.23-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1820): NOT RUN (control:lifecycleDeployment). It MUST NOT use it to authenticate a write or to return a positive assessment.
  - [7.23-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1820): NOT RUN (control:lifecycleDeployment). The AS MUST NOT promote an advance election to an effective instruction, or infer an effective time, from stale state.
  - [7.23-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1821): NOT RUN (control:lifecycleDeployment). A restore of the data that read enforcement uses MUST NOT reopen reads under a grant whose revocation the AS acknowledged.
  - [7.23-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1823): NOT RUN (control:lifecycleDeployment). After a restore or failover through a declared path, an enforcement point MUST NOT treat a history as current until it establishes that the history includes every acknowledged terminal event.
  - [7.23-15](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1823): NOT RUN (control:lifecycleDeployment). Before acknowledging a terminal event, the AS MUST durably advance whatever evidence its mechanism uses.
  - [7.23-16](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1823): NOT RUN (control:lifecycleDeployment). If an enforcement point cannot establish currency, it MUST fail closed as this section requires until authoritative facts are recovered.
  - [7.23-17](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1824): NOT RUN (control:lifecycleDeployment). The AS MUST record each durably before it returns a response that discloses or relies on it.
  - [7.23-18](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1824): NOT RUN (control:lifecycleDeployment). The AS MUST NOT reuse either after any restore, failover, or rollback, whether or not its mechanism detects it.
  - [7.23-19](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1824): NOT RUN (control:lifecycleDeployment). On a declared path, it MUST NOT reassign a pairwise identifier.
  - [7.23-20](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1825): NOT RUN (control:lifecycleDeployment). While the AS cannot establish a grant's history, it MUST fail closed for that grant: it issues and re-delivers no token, issues no processing authority, reports no active introspection result, and returns no positive assessment.
  - [7.23-21](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1825): NOT RUN (control:lifecycleDeployment). It MUST NOT rebuild an active grant from an older backup.
  - [7.23-22](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1826): NOT RUN (control:lifecycleDeployment). While its history is unavailable, the AS MUST still accept an owner's revocation, disposition, or erasure request, and MUST NOT reject one for that reason.
  - [7.23-23](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1826): NOT RUN (control:lifecycleDeployment). It MUST record each such request durably before it acknowledges it, and MUST apply each to the history before any answer for the affected grant once the history is re-established.
  - [7.23-24](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1826): NOT RUN (control:lifecycleDeployment). It MUST show the owner that the action is recorded and pending, and that the AS issues no tokens or processing authority and returns no positive assessments for the affected grants meanwhile.
  - [7.23-25](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1826): NOT RUN (control:lifecycleDeployment). It MUST explain that read access ends within Section 10's bounded propagation period; an existing cached introspection result can permit reads only within its original cache lifetime and applicable read deadline.
  - [7.23-26](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1827): NOT RUN (control:lifecycleDeployment). For an action affecting several grants, the AS MUST durably record a result for each grant.
  - [7.23-27](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1827): NOT RUN (control:lifecycleDeployment). It MUST NOT report the action complete until every requested grant ending and every requested disposition has been durably recorded.
  - [7.23-28](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1827): NOT RUN (control:lifecycleDeployment). A partial result MUST identify each grant as recorded or pending, without treating a pending result as complete.
  - [7.23-29](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1828): NOT RUN (control:lifecycleDeployment). The AS MUST show the owner whether each terminal event is pending or recorded.
  - [7.23-33](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1828): NOT RUN (control:lifecycleDeployment). An AS that keeps its history on a single disk MUST NOT claim that the record survives loss of that disk.
  - [7.23-36](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1829): NOT RUN (control:lifecycleDeployment). It MAY compact resolved history to minimal terminal records, but MUST preserve the facts needed to prevent a restore, replay, or later issuance from reviving ended authority or cancelling erasure.
  - [7.23-37](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1829): NOT RUN (control:lifecycleDeployment). These records MUST NOT contain deleted source data.
  - [P1-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2666): NOT RUN (control:lifecycleDeployment). A \`keep\` grant answers \`permitted\`.
  - [P6-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2672): NOT RUN (control:lifecycleDeployment). The answer is \`expired\` and \`permitted\`.
  - [P6-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2672): NOT RUN (control:lifecycleDeployment). In the variant, the answer is \`erase\` with \`effective\_at\` equal to \`expires\_at\`.
- **Provide the setup control: narrowing.**
  - [7.12-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1528): NOT RUN (control:narrowing). Authorization server UIs SHOULD model this flow as revocation followed by a new grant request.
  - [7.12-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1530): NOT RUN (control:narrowing). On that surface the AS MUST state that \`delete\` makes the client delete its copy from the old grant, subject to the exclusions in \[Erasure\](#erasure).
  - [7.12-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1530): NOT RUN (control:narrowing). It MUST state that \`keep\` leaves the client's existing copy usable under the old grant's surviving-use terms, including data that the new grant does not cover.
  - [7.15-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1576): NOT RUN (control:narrowing). On an interactive surface, the AS MUST present \`keep\` and \`delete\` before the final step, with neither preselected.
  - [AS-46a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2562): NOT RUN (control:narrowing). On security revocation, shows the owner the ending and its reason and offers the disposition.
  - [AS-46b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2562): NOT RUN (control:narrowing). Before decommission, offers a disposition for every grant whose held data may remain, shows the stage of each disposition, and warns about each \`delete\` that no client has received.
  - [AS-46c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2562): NOT RUN (control:narrowing). In a narrowing flow, states the effect of each disposition as \[Grant narrowing\](#grant-narrowing) defines.
  - [AS-46d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2562): NOT RUN (control:narrowing). Lets the owner request erasure for an ended grant while its held data may remain.
  - [P3-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2669): NOT RUN (control:narrowing). Before the final step, the AS states the effect of each disposition.
- **Provide the setup control: offerUrlHostedClientIdentity.**
  - [6.1-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1025): NOT RUN (control:offerUrlHostedClientIdentity). For PDPP Core v0.1 interoperability, a conforming authorization server MUST accept a valid URL-hosted client identity unless local policy denies authorization.
- **Provide the setup control: openClientView.**
  - [AS-13c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2526): NOT RUN (control:openClientView). Client-token record reads reject query-time \`view\` in v0.1.
- **Provide the setup control: openCollectionTimeline.**
  - [RS-25b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2604): NOT RUN (control:openCollectionTimeline). Computes \`last\_success\_at\` over the full authorized scope of the query, counts only successful operations as Section 8 defines them, and reports null when it cannot establish relevance safely.
  - [RS-25c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2604): NOT RUN (control:openCollectionTimeline). In a client-token response, carries no failure time, truncates each value to its declared granularity of at least 3600 seconds, and reports no value before its interval ends.
- **Provide the setup control: openContractChange.**
  - [8.17-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2482): NOT RUN (control:openContractChange). It MUST NOT change that selection merely because a later document or another HTTP contract becomes available.
  - [RS-11b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2590): NOT RUN (control:openContractChange). Binds cursors and synchronization tokens to the selected contract and preserves all grant and profile enforcement independently of it.
- **Provide the setup control: openExtensionDeployment.**
  - [8.L2056a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2056): NOT RUN (control:openExtensionDeployment). Core neither requires it nor constrains its contents, and a resource server that implements no extension omits it.
  - [8.L2060c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2060): NOT RUN (control:openExtensionDeployment). It does not let a resource server add members where this specification fixes an exact shape, such as the client tombstone or an evidence item.
  - [8.L2060d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2060): NOT RUN (control:openExtensionDeployment). It does not let a resource server exceed a projection limit, such as the closed client-token stream metadata, or skip any rule that requires it to reject input.
  - [S12-extensions-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2896): NOT RUN (control:openExtensionDeployment). Implementations MUST NOT change the meaning of Core-granted access via extensions: a grant issued under this specification authorizes exactly what Sections 6, 7, and 8 define, including any processing permission it carries, regardless of what additional capabilities a deployment offers.
  - [S12-extensions-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2896): NOT RUN (control:openExtensionDeployment). Optional capabilities MUST be discoverable via declared metadata rather than assumed to be present.
- **Provide the setup control: openProtectedSources.**
  - [8.L2038b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2038): NOT RUN (control:openProtectedSources). A resource server that serves several sources publishes one metadata document per resource identifier rather than one document listing them.
- **Provide the setup control: openProvenanceProbe.**
  - [RS-17](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2596): NOT RUN (control:openProvenanceProbe). Does not interpret an unrecognized stream semantic as \`append\_only\` or \`mutable\_state\`, or an unrecognized grant \`source.kind\` as a known provenance class.
- **Provide the setup control: openProviderAction.**
  - [8.2-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1977): NOT RUN (control:openProviderAction). For an operation using PDPP-governed data access, the RS MUST enforce the resolved grant independently of provider action permission.
  - [8.2-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1977): NOT RUN (control:openProviderAction). Existing broad read scopes MUST NOT widen that grant.
  - [8.2-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1979): NOT RUN (control:openProviderAction). When an operation needs both permissions, the server MUST verify both before execution.
  - [8.2-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1979): NOT RUN (control:openProviderAction). Denial of action permission MUST NOT cancel independently approved reads unless the authorization transaction explicitly requires both.
  - [8.2-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1981): NOT RUN (control:openProviderAction). An action response containing existing PDPP-governed records or facts derived from them MUST satisfy the applicable data grant.
  - [8.2-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1983): NOT RUN (control:openProviderAction). Status MUST describe only the outcome of the authorized action.
  - [8.2-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1983): NOT RUN (control:openProviderAction). The receipt MUST NOT reveal pre-existing field values, unrelated record existence, or private associations, or confer permission to retrieve source data.
  - [8.2-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1985): NOT RUN (control:openProviderAction). If the action response would disclose unauthorized data, the server MUST redact that data or refuse the operation.
  - [8.2-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1985): NOT RUN (control:openProviderAction). The server MUST resolve a predictable disclosure failure before performing the side effect.
  - [8.2-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1985): NOT RUN (control:openProviderAction). An unexpected post-action failure MUST NOT cause broader disclosure; the provider's action protocol governs retry and recovery.
- **Provide the setup control: owner-decision.page.**
  - [4.3-6a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L286): NOT RUN (control:owner-decision.page). If envelope disclosure is unacceptable, the AS MUST omit an optional stream or refuse issuance for a required stream.
  - [4.3-6b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L286): NOT RUN (control:owner-decision.page). If envelope disclosure is unacceptable, the AS MUST omit an optional stream or refuse issuance for a required stream.
  - [6.11-1a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1183): NOT RUN (control:owner-decision.page). The AS MUST omit a declined optional stream from the grant and MUST retain a \`required\` stream or refuse issuance.
  - [6.11-1b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1183): NOT RUN (control:owner-decision.page). The AS MUST omit a declined optional stream from the grant and MUST retain a \`required\` stream or refuse issuance.
  - [6.11-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1183): NOT RUN (control:owner-decision.page). If no stream remains, the AS MUST refuse issuance with \`access\_denied\`.
  - [6.11-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1192): NOT RUN (control:owner-decision.page). The AS MUST NOT derive \`required\_fields\` from \`minimum.fields\`, stream \`necessity\`, current records, or a later declaration revision.
  - [6.14-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1250): NOT RUN (control:owner-decision.page). It MUST retain each required stream or refuse the authorization.
  - [6.15-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1260): NOT RUN (control:owner-decision.page). For a retained stream, the AS MUST include every \`minimum.fields\` member in the resolved field selection.
  - [6.15-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1262): NOT RUN (control:owner-decision.page). It MUST resolve a retained stream to a time window containing the entire minimum window.
  - [6.15-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1266): NOT RUN (control:owner-decision.page). The AS MUST refuse issuance if an owner-approved required stream cannot meet its minimum.
  - [6.15-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1266): NOT RUN (control:owner-decision.page). The OAuth binding MUST report this refusal as \`access\_denied\`.
  - [AS-30a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2546): NOT RUN (control:owner-decision.page). Resolves each request as \[Request resolution\](#request-resolution) defines before final approval.
  - [AS-30b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2546): NOT RUN (control:owner-decision.page). Treats requested instances, resources, time bounds, and the field ceiling as upper limits, never narrows below schema-required fields, and adds nothing to compensate for a refused selection.
  - [AS-30c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2546): NOT RUN (control:owner-decision.page). Checks required streams and each retained stream's \`minimum\` before issuing a grant or client token.
  - [AS-30d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2546): NOT RUN (control:owner-decision.page). Reports an unmet minimum on a required stream as \`access\_denied\` and a malformed \`minimum\` as \`invalid\_authorization\_details\`.
- **Provide the setup control: owner-page.control.**
  - [6.R1057-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1057): NOT RUN (control:owner-page.control). Commitments that ARE machine-readable: Structured grant fields (e.g., \`retention.max\_duration\`, \`access\_mode\`) SHOULD be rendered by the AS as server-generated display text (e.g., "Deleted within 90 days", "Ongoing access until you revoke it").
  - [6.R1077-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1077): NOT RUN (control:owner-page.control). For each language map it renders (see \[Display text languages\](#display-text-languages)), the AS MUST choose one version:
  - [6.R1079-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1079): NOT RUN (control:owner-page.control). Form a language priority list. A language preference the owner set at the AS comes first, when one exists. The parseable \`ui\_locales\` tags come next, in request order. The list contains nothing else.
  - [6.R1080-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1080): NOT RUN (control:owner-page.control). Apply the RFC 4647 Section 3.4 Lookup scheme to that list over the map's keys. Lookup shortens each tag from the end until a key matches, so \`es-MX\` matches an \`es\` key.
  - [6.R1081-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1081): NOT RUN (control:owner-page.control). If no key matches, or the list is empty, use the version whose key matches \`display.default\_language\` without regard to case.
  - [6.5-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1083): NOT RUN (control:owner-page.control). The AS SHOULD use the same priority list to choose the language of its own consent-surface text.
  - [6.11-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1192): NOT RUN (control:owner-page.control, product-answered:authorization.review). The AS MUST include that set in the resolved \`fields\` allowlist.
  - [6.11-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1192): NOT RUN (control:owner-page.control, product-answered:authorization.review). The AS MUST record that set as \`required\_fields\` in the issued StreamGrant.
  - [6.11-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1198): NOT RUN (control:owner-page.control, product-answered:authorization.review). The resolved selection MUST contain at least one field for each retained stream.
  - [6.16-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1282): NOT RUN (control:owner-page.control). If retention is specified, the AS MUST include it in final owner review.
  - [6.16-21](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1282): NOT RUN (control:owner-page.control). If grant expiry is specified, the AS MUST include it in final owner review.
  - [7.2-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1405): NOT RUN (control:owner-page.control, product-answered:authorization.review). The AS MUST include \`required\_fields\` in every StreamGrant, including when its value is an empty array.
  - [7.2-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (control:owner-page.control). Before the final approval surface is shown, the AS MUST resolve omitted \`instance\_ids\` to exact eligible instance handles or require an explicit owner choice.
  - [7.2-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (control:owner-page.control). For purpose, it MUST include the exact \`purpose\_code\` and any \`purpose\_description\`.
  - [7.2-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (control:owner-page.control). For a value chosen from a language map, they MUST bind the chosen language tag, not the whole map (see \[Display language\](#display-language)).
  - [7.2-15](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (control:owner-page.control). The approval mutation MUST bind to an immutable review revision or digest over the authorization decision fields and the bound display text.
  - [7.2-17](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (control:owner-page.control). If instance eligibility or the reviewed revision becomes stale before approval, the AS MUST reject approval and require a new review.
  - [7-1419-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1419): NOT RUN (control:owner-page.control). An AS MAY omit only values that the grant definition itself makes optional.
  - [7-1375-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1375): NOT RUN (control:owner-page.control). This contract requires exactly \`0.1.0\`.
  - [7-1378-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1378): NOT RUN (control:owner-page.control). Exactly \`{ id }\`.
  - [7-1379-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1379): NOT RUN (control:owner-page.control). Exactly \`{ client\_id }\` or \`{ client\_id, client\_display }\`.
  - [7-1380-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1380): NOT RUN (control:owner-page.control). Exact \`{ kind, id }\` retained from the accepted SourceDeclaration.
  - [7-1383-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1383): NOT RUN (control:owner-page.control). Present whenever \`purpose\_code\` is outside Appendix A.
  - [7-1384-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1384): NOT RUN (control:owner-page.control). \`single\_use\` or \`continuous\`.
  - [7-1385-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1385): NOT RUN (control:owner-page.control). The exact set of processing permissions the owner approved, as unique absolute URIs.
  - [7-1385-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1385): NOT RUN (control:owner-page.control). Present only when non-empty; absent means none.
  - [7-1386-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1386): NOT RUN (control:owner-page.control). Always expanded; no wildcards.
  - [7-1389-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1389): NOT RUN (control:owner-page.control). Required when \`processing\_permissions\` includes \`https://pdpp.dev/processing/ai\_training\`.
  - [7-1391-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1391): NOT RUN (control:owner-page.control). An extension cannot widen what the grant authorizes or weaken Core semantics.
  - [7-1391-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1391): NOT RUN (control:owner-page.control). A processing permission is carried only in \`processing\_permissions\`, never in \`extensions\`.
  - [7-1397-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1397): NOT RUN (control:owner-page.control). Always concrete; no wildcards in issued grants.
  - [7-1398-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1398): NOT RUN (control:owner-page.control). Unique non-empty opaque instance handles.
  - [7-1399-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1399): NOT RUN (control:owner-page.control). Unique non-empty resolved field allowlist, authoritative for RS enforcement.
  - [7-1399-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1399): NOT RUN (control:owner-page.control). Top-level field names only.
  - [AS-3a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2516): NOT RUN (control:owner-page.control). For Core \`data-access\` details, issues grants that conform to the grant schema defined in Section 7 (normative field tables).
  - [AS-3b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2516): NOT RUN (control:owner-page.control). The AS generates \`grant\_id\` and \`issued\_at\`; it resolves other grant fields from authenticated identities, the selection request, the accepted source declaration, eligible instance handles, user approval, AS policy, or AS-resolved client metadata.
  - [AS-15a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2528): NOT RUN (control:owner-page.control). For Core \`data-access\` details, resolves omitted instance IDs before the final approval surface.
  - [AS-15b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2528): NOT RUN (control:owner-page.control). Binds exact resolved instances and all final decision fields to an immutable review revision or digest.
  - [AS-15c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2530): NOT RUN (control:owner-page.control). Rejects stale approval if eligibility or the reviewed revision changes before approval.
  - [AS-34a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2550): NOT RUN (control:owner-page.control). Chooses one version of each language-map display value it renders by the procedure in \[Display language\](#display-language).
  - [AS-34b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2550): NOT RUN (control:owner-page.control). Does not reject a request solely because a requested language is unsupported.
  - [AS-34c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2550): NOT RUN (control:owner-page.control). Binds the identity, exact string, and any chosen language tag of each declaration display value shown on final review into the final approval artifact, the review revision or digest, and retained consent evidence.
  - [AS-34d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2550): NOT RUN (control:owner-page.control). Records display text from an earlier consent step as Section 7 requires.
- **Provide the setup control: owner-review.**
  - [4.3-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L286): NOT RUN (control:owner-review). The AS MUST disclose this fact during owner review.
  - [6.12-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1216): NOT RUN (control:owner-review, input:capability:par, control:identities). Before authenticating the owner, the AS MUST NOT make an externally observable authorization-processing result depend on protected owner state.
  - [6.12-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1220): NOT RUN (control:owner-review). The AS MUST defer a validation or resolution step when its result depends on protected owner state.
  - [6.12-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1220): NOT RUN (control:owner-review). The AS MUST perform that step within the authenticated owner's review interaction.
  - [6.12-15](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1228): NOT RUN (control:owner-review, control:owner-review). The AS MUST NOT disclose that explanation to the client without authorization for that disclosure.
  - [6.12-16](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1228): NOT RUN (control:owner-review). The AS MUST report an authorization refusal caused by source or instance ineligibility or failed representative-authority verification as \`access\_denied\` in the OAuth binding.
  - [6.12-18](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1228): NOT RUN (control:owner-review). The AS MUST NOT release the refusal to the client before the authenticated person's interaction concludes.
  - [6.12-19](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1230): NOT RUN (control:owner-review). The AS MUST NOT treat owner authentication alone as authorization to disclose unapproved source or instance inventory to the client.
  - [6.12-21](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1230): NOT RUN (control:owner-review). When a private validation failure requires owner interaction, the AS MUST NOT release an owner-dependent terminal result to the client before that interaction concludes.
  - [6.12-32](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1238): NOT RUN (control:owner-review). The AS MUST apply this boundary before it resolves owner-specific source or instance eligibility for final owner review (Section 7).
  - [6.12-33](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1238): NOT RUN (control:owner-review). A failed or stale eligibility check MUST remain within authenticated review until that interaction concludes.
  - [6.15-17](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1270): NOT RUN (control:owner-review, input:capability:owner-narrowing). The AS MUST apply \[Authorization privacy boundary\](#authorization-privacy) to each check.
  - [7.3-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1415): NOT RUN (control:owner-review, control:lifecycleDeployment, fixture:staged-wildcard-selection). The AS MUST return one \`authorization\_details\` element per covered grant in every successful OAuth token response that issues a client access token, including refresh responses.
  - [7.3-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1415): NOT RUN (control:owner-review, control:lifecycleDeployment, fixture:staged-wildcard-selection). Each element MUST contain \`type\` equal to \`https://pdpp.dev/data-access\` and \`grant\` containing the complete immutable grant defined by this section.
  - [7.3-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1415): NOT RUN (control:owner-review, control:lifecycleDeployment). The AS MUST NOT substitute the original selection request or a lossy summary.
  - [7.3-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1423): NOT RUN (control:owner-review, control:lifecycleDeployment). The AS MUST return the same resolved grant facts to the client and to an authenticated RS, apart from token-specific active-state and expiry fields.
  - [7.3-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1425): NOT RUN (control:owner-review). The AS MUST NOT include inventory for unapproved sources or instances.
- **Provide the setup control: processingPermission.**
  - [7.3-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1417): NOT RUN (control:processingPermission). The result MUST include source provenance, declaration revision, resolved streams, instance handles, fields, the frozen required-field subsets, resource and time constraints, recipient commitments, access mode, and processing permissions and grant expiry when present.
- **Provide the setup control: publicRegistrationInventory.**
  - [6.R1041-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1041): NOT RUN (control:publicRegistrationInventory). The user grant remains the authorization boundary, and the field MUST NOT contain secrets, access tokens, owner-scoped clients, dynamically registered clients, or private registration state.
- **Provide the setup control: reissueAgainstConsumedGrant.**
  - [7.8-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1483): NOT RUN (control:reissueAgainstConsumedGrant). After first issuance, the AS MUST reject further access-token issuance against the consumed grant, except a successor access token from the same refresh-token family issued before the window ends.
- **Provide the setup control: renderLocalizedConsent.**
  - [6.5-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1073): NOT RUN (control:renderLocalizedConsent). The AS MUST NOT reject a request solely because a requested language is unsupported.
  - [7.2-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (control:renderLocalizedConsent). For each declaration display value that final review renders, the final approval artifact and review revision MUST also bind which value it is and the exact string shown.
- **Provide the setup control: representativeSessions.**
  - [7.5-1a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1445): NOT RUN (control:representativeSessions). authenticate each listed grantor;
  - [7.5-1b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1446): NOT RUN (control:representativeSessions). verify, before showing a prospective grantor any subject-specific information or accepting their approval, that the grantor may approve the complete proposed disclosure under an explicit deployment or profile policy.
  - [7.5-1c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1446): NOT RUN (control:representativeSessions). The AS MUST reject approval when verification fails.
  - [7.5-1d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1447): NOT RUN (control:representativeSessions). show each grantor, on the approval surface, that they approve on the subject's behalf and in which capacity;
  - [7.5-1e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1448): NOT RUN (control:representativeSessions). bind each grantor and capacity into the final approval artifact with the other decision fields;
  - [7.5-1f](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1449): NOT RUN (control:representativeSessions). never record a grantor's identity as the subject.
  - [7-1390-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1390): NOT RUN (control:representativeSessions). When present, this is a non-empty list of distinct approving representatives.
  - [7-1390-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1390): NOT RUN (control:representativeSessions). Each entry is exactly \`{ id, capacity }\`.
  - [7-1390-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1390): NOT RUN (control:representativeSessions). \`capacity\` is an absolute URI that names the basis on which that person approved, such as a parental or legal-representative capacity defined by a profile or deployment.
  - [AS-23a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2539): NOT RUN (control:representativeSessions). Issues a grant with \`grantors\` only after each listed representative approves the same immutable final review revision.
  - [AS-23b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2539): NOT RUN (control:representativeSessions). Authenticates each representative and, before showing any subject-specific information or accepting approval, verifies their authority under \[Representative approval\](#representative-approval).
  - [AS-23c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2539): NOT RUN (control:representativeSessions). Binds each identity and capacity to that revision and retained consent evidence, and keeps the data subject in \`subject\`.
- **Provide the setup control: resourceReferenceFixture.**
  - [4.11-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L601): NOT RUN (control:resourceReferenceFixture). The RS MUST evaluate each reference and its target at each horizon where the referring record is visible.
  - [4.11-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L601): NOT RUN (control:resourceReferenceFixture). It MUST return the referring record when this projection changes, even if the referring record's stored fields do not.
  - [4.11-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L601): NOT RUN (control:resourceReferenceFixture). If a target is deleted after the first page, later pages MUST redact references to it.
  - [4.11-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L601): NOT RUN (control:resourceReferenceFixture). The RS MUST record each referring record that the session serves with a reference redacted for this reason.
  - [4.11-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L601): NOT RUN (control:resourceReferenceFixture). The next session under the same grant and query context MUST return each such record that is visible at its horizon, projected as of that horizon, even if its projection is the same at both horizons.
- **Provide the setup control: resources.introspection.**
  - [4.7-14b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L449): NOT RUN (control:resources.introspection). For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G.
  - [8.L1957b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1957): NOT RUN (control:resources.introspection). Positive introspection results MUST NOT be cached for more than 60 seconds, and never past \`exp\` when present.
  - [8.L1959a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1959): NOT RUN (control:resources.introspection). Client: requires an active resolved authorization context (\`active: true\`, a resolved grant).
  - [8.L1961a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1961): NOT RUN (control:resources.introspection). Any other kind: unauthorized for Core operations.
  - [8.1-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1971): NOT RUN (control:resources.introspection). The RS MUST determine the token's properties (including \`pdpp\_token\_kind\`) solely from the introspection response, never from token syntax.
  - [8.3-17a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2014): NOT RUN (control:resources.introspection). A separated RS MUST resolve each handle only through this member and MUST fail closed when a binding is missing.
  - [8.L2014c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2014): NOT RUN (control:resources.introspection). For an owner token, an instance with no binding is outside the owner scope.
  - [8.3-19](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2016): NOT RUN (control:resources.introspection). A resource server that receives a \`pdpp\_token\_kind\` value it does not recognize MUST treat the token as unauthorized for all operations defined in this specification.
  - [8.L2016e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2016): NOT RUN (control:resources.introspection). Implementations compare \`pdpp\_token\_kind\` values exactly.
  - [8.L2018a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2018): NOT RUN (control:resources.introspection). Positive introspection results MUST NOT be cached for more than 60 seconds, and never past \`exp\` when present.
  - [RS-3c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2581): NOT RUN (control:resources.introspection). Caches positive results for no more than 60 seconds and never past \`exp\` when present.
  - [S10-token-security-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2732): NOT RUN (control:resources.introspection). Positive introspection results MUST NOT be cached for more than 60 seconds, and never past \`exp\` when present.
- **Provide the setup control: resources.openFailureProbe.**
  - [7.10-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1512): NOT RUN (control:resources.openFailureProbe). The resource server SHOULD report a present but invalid stored value to the operator.
  - [8.L2419a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2419): NOT RUN (control:resources.openFailureProbe). Persisted authorization state does not match a supported shape.
  - [8.L2420b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2420): NOT RUN (control:resources.openFailureProbe). Reject the whole read before schema or data lookup; \`param\` is \`fields\`, and \`message\` names exactly the requested fields absent from the grant.
  - [8.L2427a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2427): NOT RUN (control:resources.openFailureProbe). The RS cannot safely serve the authorized projection and will not add unauthorized fields.
  - [8.L2430a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2430): NOT RUN (control:resources.openFailureProbe). \`changes\_since\` token is too old; start again from \`beginning\`.
  - [8.L2431a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2431): NOT RUN (control:resources.openFailureProbe). Too many requests.
  - [8.L2431b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2431): NOT RUN (control:resources.openFailureProbe). Includes \`Retry-After\` header.
  - [8.L2432a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2432): NOT RUN (control:resources.openFailureProbe). Internal server error.
  - [RS-32b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2611): NOT RUN (control:resources.openFailureProbe). It performs no source-schema or record-data lookup before rejection.
- **Provide the setup control: resources.openProviderAction.**
  - [8.2-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1975): NOT RUN (control:resources.openProviderAction). A PDPP data grant MUST NOT authorize those actions.
  - [RS-27a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2606): NOT RUN (control:resources.openProviderAction). Enforces the resolved grant independently of provider action permission, as \[Existing permissions and action results\](#existing-permissions) defines.
  - [RS-27b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2606): NOT RUN (control:resources.openProviderAction). Never treats a data grant as action permission or lets a broad read scope widen a grant, and discloses existing data in an action response only under the applicable data grant.
- **Provide the setup control: resources.publishTimeRevision.**
  - [5.10-9-rs](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L946): NOT RUN (control:resources.publishTimeRevision). Current declaration capabilities MUST NOT widen an issued grant.
  - [7-1381-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1381): NOT RUN (control:resources.publishTimeRevision). It is evidence metadata, not a live lookup authority.
  - [8.L1969a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1969): NOT RUN (control:resources.publishTimeRevision). The RS MUST NOT re-validate authorization against the current SourceDeclaration.
  - [8.L1969c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1969): NOT RUN (control:resources.publishTimeRevision). It MUST NOT widen or reinterpret a stream, instance, field, time field, time type, bound, or resource key.
  - [8.L2110g](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2110): NOT RUN (control:resources.publishTimeRevision). A source declaration change after grant issuance MUST NOT become visible through this endpoint.
- **Provide the setup control: resources.second-instance.**
  - [7-1398-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1398): NOT RUN (control:resources.second-instance). Authorization stays per stream: the handles this row lists authorize this stream only.
  - [7-1398-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1398): NOT RUN (control:resources.second-instance). Multiple handles authorize fan-in only when explicitly listed.
  - [7-1401-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1401): NOT RUN (control:resources.second-instance). If absent, client list reads sort by \`instance\_id\` and canonical key string.
  - [8.L2212a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2212): NOT RUN (control:resources.second-instance). Returns records from a stream, filtered by the grant and any additional request parameters.
  - [8.L2220a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2220): NOT RUN (control:resources.second-instance). \`desc\` (default) or \`asc\`.
  - [8.L2245b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2245): NOT RUN (control:resources.second-instance). Client-token list reads use the grant's frozen \`sort\_field\` when present, followed by \`instance\_id\` and primary key.
  - [8.L2245c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2245): NOT RUN (control:resources.second-instance). Null or absent sort-field values sort after present values.
  - [8.L2245d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2245): NOT RUN (control:resources.second-instance). When the grant has no \`sort\_field\`, client list reads use \`instance\_id\` and canonical key string, in the direction \`order\` selects.
  - [8.L2245h](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2245): NOT RUN (control:resources.second-instance). A value that is absent, null, or not valid RFC 3339 sorts after valid values.
  - [8.L2336a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2336): NOT RUN (control:resources.second-instance). The \`instance\_id\` query parameter selects the record's instance.
  - [8.L2336d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2336): NOT RUN (control:resources.second-instance). The requirement depends only on the query context, not on whether two instances hold the key.
  - [8.13-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2336): NOT RUN (control:resources.second-instance). It returns 404 \`not\_found\` for an \`instance\_id\` that the query context does not cover.
  - [8.15-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2356): NOT RUN (control:resources.second-instance). The resource server MUST NOT serve a blob unless a record that the requesting token is currently authorized to read references it.
  - [8.L2358a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2358): NOT RUN (control:resources.second-instance). The grant lists the selected instance for a stream in which a record of that instance references this \`blob\_id\`.
  - [8.L2364b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2364): NOT RUN (control:resources.second-instance). When no such record exists, the RS returns 404 \`blob\_not\_found\`, the same response as for an unknown or stale \`blob\_id\`.
  - [8.L2428a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2428): NOT RUN (control:resources.second-instance). \`blob\_id\` is unknown or stale, or no record the token may read references it.
  - [RS-2a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2580): NOT RUN (control:resources.second-instance, rerun). Enforces grant constraints on every client request: stream membership, explicit instance handles, frozen \`time\_constraint\`, \`fields\` allowlist, \`required\_fields\`, frozen \`sort\_field\`, and \`resources\` filter.
  - [RS-2b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2580): NOT RUN (control:resources.second-instance). Authorizes each disclosure under one grant and never combines the constraints of different grants.
  - [RS-18a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2597): NOT RUN (control:resources.second-instance). Serves a blob only when a record the requesting token may currently read, including its field projection, references it.
  - [RS-18b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2597): NOT RUN (control:resources.second-instance). Otherwise returns 404 \`blob\_not\_found\`.
  - [RS-23a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2602): NOT RUN (control:resources.second-instance). Puts \`instance\_id\` on every record and tombstone it serves: the grant's handle for a client token, and the owner's handle for an owner token.
  - [RS-23d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2602): NOT RUN (control:resources.second-instance). Identifies records within a stream by instance and canonical key in sync, removals, cursors, and single-record reads.
  - [RS-33a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2612): NOT RUN (control:resources.second-instance). For a client list read whose grant omits the declared date \`cursor\_field\`, uses descending \`(instance\_id, canonical key)\` order by default, even when date order differs.
  - [RS-33b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2612): NOT RUN (control:resources.second-instance). When the grant includes the field, it uses the frozen \`sort\_field\`.
- **Provide the setup control: resources.separatedIntrospectionFixture.**
  - [8.L2002a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2002): NOT RUN (control:resources.separatedIntrospectionFixture). For a client token, there is one entry \`{ source\_id, stream, instance\_id, rs\_instance }\` for each stream and handle in the grant.
  - [8.L2002b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2002): NOT RUN (control:resources.separatedIntrospectionFixture). For an owner token, there is one entry \`{ source\_id, instance\_id, rs\_instance }\` for each instance in the owner's connection scope, with the owner's handle.
  - [8.L2006a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2006): NOT RUN (control:resources.separatedIntrospectionFixture). The introspection response MUST contain the complete context needed to enforce the request.
  - [AS-18a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2534): NOT RUN (control:resources.separatedIntrospectionFixture). For a separated AS and RS, authenticates the RS at the RFC 7662 introspection endpoint and returns the complete grant enforcement context in one response, including \`pdpp\_instance\_bindings\`.
- **Provide the setup control: resources.submitRecord.**
  - [4.6-7b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L402): NOT RUN (control:resources.submitRecord). Within JSON, \`resources\[\]\` entries and response record \`id\` values carry the canonical key string without percent-encoding, and the AS and RS MUST NOT percent-decode them.
  - [4.6-9b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L404): NOT RUN (control:resources.submitRecord). A resource server or profile-defined write interface MUST reject a record before storage when they differ.
  - [8.L1965a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1965): NOT RUN (control:resources.submitRecord). For owner-token current-capability reads, the effective filter is the permitted owner request filter alone: an owner token carries no grant, so there is no grant filter to intersect.
  - [8.L1965b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1965): NOT RUN (control:resources.submitRecord). Request filters can only narrow the current owner read and cannot widen it.
  - [8.L2245f](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2245): NOT RUN (control:resources.submitRecord). It does not reveal when a hidden field changed relative to other updates.
  - [8.L2245g](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2245): NOT RUN (control:resources.submitRecord). The RS orders \`sort\_field\` values as the calendar date or exact instant that the value's RFC 3339 form denotes.
  - [RS-2c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2580): NOT RUN (control:resources.submitRecord). Uses Section 4's canonical key representation, never percent-decodes JSON key values, and decodes an HTTP path key exactly once before comparison.
  - [RS-5a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2583): NOT RUN (control:resources.submitRecord). For owner tokens, computes the effective filter as the permitted owner request filter alone (there is no grant filter).
- **Provide the setup control: seed.**
  - [4.2-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L278): NOT RUN (control:seed). A resource server MUST NOT interpret an unrecognized stream semantic as \`append\_only\` or \`mutable\_state\`.
  - [4.3-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L284): NOT RUN (control:seed, control:seed, control:sparseProjectionFixture). The RS MUST construct disclosed \`data\` from only the top-level members permitted by the grant and the request-time field selection.
  - [4.6-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L402): NOT RUN (control:seed). A resource server or profile-defined write interface MUST reject a record whose primary-key field value is not a non-empty string.
  - [4.6-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L412): NOT RUN (control:seed). Applying an instruction MUST atomically produce a record that satisfies the stream schema and the record identity rule above.
  - [4.7-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L449): NOT RUN (control:seed, control:sparseProjectionFixture). The RS MUST include R in every client record projection.
  - [4.7-15](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L449): NOT RUN (control:seed). If Q is not a subset of G, the RS MUST reject the whole read with HTTP 403 \`field\_not\_granted\` before any source-schema or record-data lookup.
  - [4.7-19](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L449): NOT RUN (control:seed, control:sparseProjectionFixture). The RS MUST apply this projection to record \`data\` and evidence.
  - [4.7-21](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L451): NOT RUN (control:seed, control:sparseProjectionFixture). The RS MUST NOT fabricate its value.
  - [4.11-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L589): NOT RUN (control:seed, control:seed). For a client token, the target MUST pass every constraint of the same grant for the target stream: instance, \`resources\`, time constraint, and field access to the target's key.
  - [4.11-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L601): NOT RUN (control:seed). The RS MUST retain the target, dependency, and redaction history needed for this evaluation, or return 410 \`cursor\_expired\`.
  - [6.12-20](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1230): NOT RUN (control:seed, control:owner-review). The AS MUST limit a successful client result to the approved result defined in \[Client-visible authorization result\](#authorization-result).
  - [6.14-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1248): NOT RUN (control:seed, input:capability:owner-narrowing). The AS MUST NOT resolve outside those limits.
  - [6.14-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1250): NOT RUN (control:seed, input:capability:owner-narrowing). The schema-required fields here are the set that the AS freezes as the stream's \`required\_fields\`; the AS MUST use that same set for the field ceiling, owner narrowing, and grant issuance.
  - [6.14-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1252): NOT RUN (control:seed, input:capability:owner-narrowing). It MUST NOT add another source, stream, instance, field, or resource to compensate for a refused selection.
  - [6.15-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1260): NOT RUN (control:seed, input:capability:owner-narrowing). The AS MUST NOT treat a schema's \`required\` array as \`minimum.fields\`.
  - [6.15-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1268): NOT RUN (control:seed). The AS MUST NOT require records to exist to satisfy an authorization minimum.
  - [6.15-18](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1270): NOT RUN (control:seed). The AS MUST NOT test record presence, collection status, or data completeness to decide whether the minimum is satisfied.
  - [6.16-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1280): NOT RUN (control:seed). The AS MUST NOT change \`access\_mode\` merely as a consequence of narrowing data.
  - [7.3-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1417): NOT RUN (control:seed, control:owner-review). Omitted optional streams are not grants and MUST NOT appear as authorized in the result.
  - [7.10-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1508): NOT RUN (control:seed, control:seed, fixture:completed-observation). It MUST NOT apply a host, viewer, or owner time zone.
  - [8.5-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2034): NOT RUN (control:seed). A resource server MUST publish OAuth 2.0 Protected Resource Metadata as defined in RFC 9728.
  - [8.5-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2040): NOT RUN (control:seed, rerun). \`pdpp\_freshness\_granularity\_seconds\` is REQUIRED when the resource server attaches \`freshness\` to a client-token response.
  - [8.12-32](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2245): NOT RUN (control:seed). \`instance\_id\` and canonical key strings compare by Unicode code point.
  - [8.13-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2336): NOT RUN (control:seed, control:seed). Otherwise \`instance\_id\` is OPTIONAL.
  - [8.17-17](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2490): NOT RUN (control:seed). An RS MUST apply the selected contract without widening or reinterpreting the resolved authorization context.
  - [8.17-20](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2494): NOT RUN (control:seed). If a response is reusable by an HTTP cache and its representation depends on \`PDPP-Version\`, the RS MUST include \`PDPP-Version\` in \`Vary\`, or use \`Vary: \*\`.
  - [8.17-21](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2494): NOT RUN (control:seed). A deployment supporting browser cross-origin clients MUST permit \`PDPP-Version\` on its authorized cross-origin Core requests and expose \`PDPP-Version\` to those clients, without broadening which origins or credentials it authorizes.
- **Provide the setup control: selectionCapabilitiesArePublic.**
  - [6.12-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1218): NOT RUN (control:selectionCapabilitiesArePublic). The AS MUST preserve the errors required by the authorization binding for those failures.
- **Provide the setup control: selectionFixture.declarationActivity.**
  - [6.12-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1224): NOT RUN (control:selectionFixture.declarationActivity). The AS MUST NOT retrieve or accept a new declaration authority merely because an authorization request names it.
- **Provide the setup control: selectionFixture.disclosureTemplate.**
  - [6.16-15](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1284): NOT RUN (control:selectionFixture.disclosureTemplate). The AS MUST state during final owner review that ordinary access does not authorize the client to disclose PDPP data to an independent recipient.
  - [6.16-16](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1284): NOT RUN (control:selectionFixture.disclosureTemplate). The AS MUST distinguish that restriction from processing by parties acting for the client under \[Downstream holders\](#downstream-holders).
  - [6.16-17](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1284): NOT RUN (control:selectionFixture.disclosureTemplate). The AS MUST NOT describe this client duty as technical prevention of onward disclosure.
- **Provide the setup control: selectionFixture.redirectValidation.**
  - [6.12-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1218): NOT RUN (control:selectionFixture.redirectValidation). The AS MUST NOT redirect to an invalid redirect URI.
- **Provide the setup control: selectionFixture.renderInert.**
  - [5.10-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L946): NOT RUN (control:selectionFixture.renderInert). An authorization server MUST render declaration display values safely for the output context, by context-appropriate escaping, by sanitization, or by any construction that guarantees the value cannot be interpreted as markup, script, or a control sequence in that context.
- **Provide the setup control: selectionFixture.resultDelivery.**
  - [7.3-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1423): NOT RUN (control:selectionFixture.resultDelivery). The AS MUST protect result delivery as part of the authenticated OAuth exchange.
- **Provide the setup control: sparseProjectionFixture.**
  - [4.4-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L294): NOT RUN (control:sparseProjectionFixture). Token equality or ordering MUST NOT signal a change that is not visible to the grant, or to the owner session's effective scope, including after a session that returns nothing.
  - [4.7-22](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L453): NOT RUN (control:sparseProjectionFixture). The RS MUST continue to determine client-token eligibility using the grant-authorized projection defined in \[Incremental sync\](#incremental-sync).
  - [8.3-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2008): NOT RUN (control:sparseProjectionFixture). A co-located RS MUST obtain the same set through its local equivalent.
  - [8.12-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2251): NOT RUN (control:sparseProjectionFixture, control:seed). For a record visible at both horizons, eligibility MUST be computed on the grant-authorized projection, not on the unprojected record.
- **Provide the setup control: submitDeclarationDocument.**
  - [4.2-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L278): NOT RUN (control:submitDeclarationDocument). An authorization server MUST reject a declaration containing an unrecognized \`streams\[\].semantics\` value.
  - [5.3-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L791): NOT RUN (control:submitDeclarationDocument). The AS MUST reject a non-boolean value.
  - [5.3-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L800): NOT RUN (control:submitDeclarationDocument). The AS MUST reject a declaration whose root \`required\` array names a field not declared in the root \`properties\` object.
  - [5.4-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L817): NOT RUN (control:submitDeclarationDocument). Each key MUST name a top-level field declared in \`streams\[\].schema\`, and the AS MUST reject a declaration with any other key.
  - [5.5-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L858): NOT RUN (control:submitDeclarationDocument). The AS MUST reject a declaration that breaks a structural or language-tag rule in this section.
  - [5.6-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L875): NOT RUN (control:submitDeclarationDocument, rerun). The AS MUST reject a declaration that names an ineligible \`consent\_time\_field\`; a publisher may omit the field to offer the stream without time-range selection.
  - [6.7-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1112): NOT RUN (control:submitDeclarationDocument). An authorization server MUST reject a declaration containing an unrecognized \`source.kind\`.
- **Provide the setup control: tokens.controls.advanceTo.**
  - [7.L1483-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1483): NOT RUN (control:tokens.controls.advanceTo). That expiration SHOULD be short.
  - [8.L2000a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2000): NOT RUN (control:tokens.controls.advanceTo). Present in every positive response for a token that has an expiration, including every client token issued against a \`single\_use\` grant.
  - [AS-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2523): NOT RUN (control:tokens.controls.advanceTo). For \`single\_use\` grants, consumes the grant atomically with first client-token issuance. Gives that access token a finite expiration set by local policy and, when the grant has \`expires\_at\`, no later than \`expires\_at\`; that expiry ends the grant's one read window. Lets a later token in the same refresh-token family carry the grant only inside the window, reports the grant inactive for reads after it, and otherwise rejects access-token issuance against the consumed grant.
  - [AS-44c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2560): NOT RUN (control:tokens.controls.advanceTo). Never returns a positive assessment, an active introspection result, or a token that contradicts an acknowledged terminal event, on any issuance or assessment path, including code, device-code, and refresh exchanges, token re-delivery, lifecycle write authentication, and package fan-out.
- **Provide the setup control: tokens.controls.disableLifecycleToken.**
  - [7-1717-0](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1717): NOT RUN (control:tokens.controls.disableLifecycleToken). Recovery. A client whose tokens are disabled for lifecycle use MUST be able to recover lifecycle access without a new data grant and without read access.
- **Provide the setup control: tokens.observeOwnerErasureConfirmation.**
  - [7.18-29](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1652): NOT RUN (control:tokens.observeOwnerErasureConfirmation). The AS MUST describe these as duties of conforming clients, not proof of remote deletion.
- **Provide the setup control: tokens.openOwnerLifecycle.**
  - [7.15-4b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1572): NOT RUN (control:tokens.openOwnerLifecycle). The AS MUST show the owner that the grant ended and why, and MUST offer the disposition until the owner chooses.
  - [7.15-9b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1576): NOT RUN (control:tokens.openOwnerLifecycle). The AS MUST reject a request that lacks one and MUST NOT apply a default.
  - [7.15-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1576): NOT RUN (control:tokens.openOwnerLifecycle). For \`keep\`, the AS MUST show the surviving-use terms and the retention limit.
  - [7.15-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1576): NOT RUN (control:tokens.openOwnerLifecycle). For \`delete\`, it MUST show the statements that \[Erasure\](#erasure) requires.
  - [7-1652-0](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1652): NOT RUN (control:tokens.openOwnerLifecycle). AS records and owner statements. For each instruction, the AS MUST record separately its acceptance time and the time it first returned the instruction in a lifecycle answer.
  - [7.21-21b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1739): NOT RUN (control:tokens.openOwnerLifecycle). The AS MAY rate-limit the operation with HTTP 429, but MUST admit at least one query per grant per retry interval from each client.
  - [7.L1808-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1808): NOT RUN (control:tokens.openOwnerLifecycle). The AS SHOULD keep a recovery token valid for lifecycle writes until at least the deletion bound after the client's first authenticated receipt of each covered instruction.
  - [7.22-9b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1808): NOT RUN (control:tokens.openOwnerLifecycle). Its lifecycle validity is separate from introspection \`active\`: introspection MUST report \`active: false\`, and the RS MUST reject it.
  - [7-1739-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1739): NOT RUN (control:tokens.openOwnerLifecycle). A \`token\` that is unknown, malformed, issued to another client, or disabled for lifecycle use gets HTTP 401 \`invalid\_token\`.
  - [7-1746-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1746): NOT RUN (control:tokens.openOwnerLifecycle). If an advance instruction exists, it becomes effective at that ending.
  - [7-1746-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1746): NOT RUN (control:tokens.openOwnerLifecycle). Otherwise the AS records a new instruction whose acceptance and effective times are the time it durably records the request.
  - [7-1748-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1748): NOT RUN (control:tokens.openOwnerLifecycle). The AS records the first \`received\` report and the first \`completed\` report for an instruction.
  - [7-1748-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1748): NOT RUN (control:tokens.openOwnerLifecycle). A repeated report of that kind succeeds and changes nothing.
  - [7-1748-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1748): NOT RUN (control:tokens.openOwnerLifecycle). Each \`retained\` report is kept with the time the AS received it; a later one with a different \`retained\_until\`, \`retention\_basis\`, or \`retention\_scope\` corrects the earlier one and does not overwrite it.
  - [7.23-6b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1818): NOT RUN (control:tokens.openOwnerLifecycle). Each path MUST compute its result from state that includes every terminal event acknowledged before the computation.
  - [7.23-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1819): NOT RUN (control:tokens.openOwnerLifecycle). A read path that establishes status directly instead of using such a cached result MUST establish current ordered state.
  - [7.23-14b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1823): NOT RUN (control:tokens.openOwnerLifecycle). After a restore or failover through a declared path, an enforcement point MUST NOT treat a history as current until it establishes that the history includes every acknowledged terminal event.
  - [7.23-16b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1823): NOT RUN (control:tokens.openOwnerLifecycle). If an enforcement point cannot establish currency, it MUST fail closed as this section requires until authoritative facts are recovered.
  - [AS-41a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2557): NOT RUN (control:tokens.openOwnerLifecycle). On every interface through which the owner ends a grant, requires an explicit disposition for each grant in the action's scope, rejects a request without one, and applies no default.
  - [AS-41b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2557): NOT RUN (control:tokens.openOwnerLifecycle). Presents \`keep\` and \`delete\` with neither preselected, and lists the complete affected set as \[Ending paths\](#ending-paths) defines, including already-ended and consumed grants whose held data may remain and grants that carry a processing permission.
  - [AS-42a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2558): NOT RUN (control:tokens.openOwnerLifecycle). Records each erasure instruction durably before acknowledging it and preserves its terminal effect.
  - [AS-42b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2558): NOT RUN (control:tokens.openOwnerLifecycle). An immediate instruction revokes an active grant.
  - [AS-42c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2558): NOT RUN (control:tokens.openOwnerLifecycle). An advance instruction takes effect at grant end and does not itself end the grant earlier.
  - [AS-42d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2558): NOT RUN (control:tokens.openOwnerLifecycle). Records acceptance, first return, reported receipt, and reported completion or exception separately.
  - [AS-42e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2558): NOT RUN (control:tokens.openOwnerLifecycle). Accepts \`retained\_until\` only in its three forms, and shows a \`retained\` report's end in that form, never as completed deletion.
  - [AS-43a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2559): NOT RUN (control:tokens.openOwnerLifecycle). Shows the owner the stop-use and deletion statements that \[Erasure\](#erasure) requires, and the time by which covered processing stops.
  - [AS-43b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2559): NOT RUN (control:tokens.openOwnerLifecycle). Never shows a receipt-based deletion deadline calculated from acceptance or first return.
  - [AS-43c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2559): NOT RUN (control:tokens.openOwnerLifecycle). Until a receipt is reported, shows the latest recorded stage and no deletion date.
  - [RS-29a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2608): NOT RUN (control:tokens.openOwnerLifecycle). Never treats \`processing\_permissions\` or a processing credential as read authority.
  - [P1-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2666): NOT RUN (control:tokens.openOwnerLifecycle). The AS lists both grants and presents \`keep\` and \`delete\` with neither preselected.
  - [P1-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2666): NOT RUN (control:tokens.openOwnerLifecycle). It rejects a programmatic request that lacks a disposition.
  - [P1-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2666): NOT RUN (control:tokens.openOwnerLifecycle). Lifecycle answers report \`revoked\`, with \`held\_data\` matching each recorded disposition.
  - [P1-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2666): NOT RUN (control:tokens.openOwnerLifecycle). In a variant, the owner later requests erasure of the \`keep\` grant: the AS records a new instruction and the answer becomes \`erase\`.
  - [P6-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2672): NOT RUN (control:tokens.openOwnerLifecycle). Reads end, and no processing authority outlasts \`expires\_at\`.
  - [P7-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2673): NOT RUN (control:tokens.openOwnerLifecycle). No erasure instruction exists, and the answer is \`permitted\`.
  - [P7-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2673): NOT RUN (control:tokens.openOwnerLifecycle). The owner surface shows the ending and its reason and offers the disposition.
  - [P7-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2673): NOT RUN (control:tokens.openOwnerLifecycle). Choosing \`delete\` makes the answer \`erase\`.
  - [P9-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2675): NOT RUN (control:tokens.openOwnerLifecycle). The AS first offers a disposition for every grant whose held data may remain.
  - [P9-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2675): NOT RUN (control:tokens.openOwnerLifecycle). It shows each disposition as offered, recorded, sent, or receipt reported, and warns that the undelivered \`delete\` cannot reach the client once the AS stops answering.
  - [C4-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2679): NOT RUN (control:tokens.openOwnerLifecycle). The AS shows no receipt-based deletion date before such a report.
  - [C9-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2684): NOT RUN (control:tokens.openOwnerLifecycle). The AS shows that end as an event, never as completed deletion.
  - [C9-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2684): NOT RUN (control:tokens.openOwnerLifecycle). A later report with a date-time end corrects the earlier one without overwriting it.
  - [C9-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2684): NOT RUN (control:tokens.openOwnerLifecycle). The AS rejects a \`retained\_until\` in none of the three forms, and a date-time earlier than \`reported\_at\`.
  - [D5-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2690): NOT RUN (control:tokens.openOwnerLifecycle). The owner sees the stage sent, receipt not reported, and no deletion date.
  - [D5-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2690): NOT RUN (control:tokens.openOwnerLifecycle). After the owner approves lifecycle recovery, the recovery token authenticates the client's report of its recorded receipt time and completion; the AS then shows the deletion date from that receipt.
  - [D5-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2690): NOT RUN (control:tokens.openOwnerLifecycle). In a variant, the owner chooses \`delete\` in the client and the client conveys it with current client authentication and \`reported\_at\`: the AS records that time as the client's receipt.
  - [D5-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2690): NOT RUN (control:tokens.openOwnerLifecycle). Without \`reported\_at\`, it records no receipt.
- **Provide the input: http-target.**
  - [AS-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2514): NOT RUN (input:http-target). Accepts selection requests using the RFC 9396 \`authorization\_details\` envelope with \`type: "https://pdpp.dev/data-access"\`.
- **Provide the input: platformFieldNames.**
  - [4.8-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L513): NOT RUN (input:platformFieldNames). Connector authors SHOULD use these names when the platform provides them, rather than inventing platform-specific names.
- **Provide the input: role-manifest.**
  - [S10-grant-integrity-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2751): NOT RUN (input:role-manifest). Production deployments SHOULD use Pushed Authorization Requests (PAR, RFC 9126).
- **Provide the input: source-declaration.**
  - [4.6-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L402): NOT RUN (input:source-declaration). Each primary-key field's schema type MUST be exactly \`string\`: not a type array such as \`\["string","null"\]\`, and not any other type.
  - [4.6-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L402): NOT RUN (input:source-declaration). The stream schema MUST list the field in \`required\`.
  - [5.3-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L781): NOT RUN (input:source-declaration). It is REQUIRED when any display value is a language map.
  - [5.3-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L787): NOT RUN (input:source-declaration). \`primary\_key\` and \`cursor\_field\` MUST reference fields declared here.
  - [5.3-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L790): NOT RUN (input:source-declaration). MUST reference a top-level field declared in the schema with format \`date\` or \`date-time\` (see \[consent\_time\_field\](#consent-time-field)).
  - [5.R798-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L798): NOT RUN (input:source-declaration). If \`$schema\` is present, it MUST equal \`https://json-schema.org/draft/2020-12/schema\`.
  - [5.R798-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L798): NOT RUN (input:source-declaration). Embedded \`$ref\` and \`$dynamicRef\` values MUST be local fragment references.
  - [5.R798-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L798): NOT RUN (input:source-declaration). A declaration MUST NOT make consent interpretation depend on a mutable remote schema.
  - [5.4-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L811): NOT RUN (input:source-declaration). Streams MAY include a \`display\` object with human-readable metadata for the consent UI.
  - [5.4-4-sd](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L817): NOT RUN (input:source-declaration). Each key MUST name a top-level field declared in \`streams\[\].schema\`, and the AS MUST reject a declaration with any other key.
  - [5.5-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L856): NOT RUN (input:source-declaration). Each key of a language map MUST be a well-formed BCP 47 language tag.
  - [5.5-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L856): NOT RUN (input:source-declaration). Keys MUST be unique when compared without regard to case.
  - [5.5-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L856): NOT RUN (input:source-declaration). Each value MUST be a non-empty string, and a map MUST have at least one entry.
  - [5.L856-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L856): NOT RUN (input:source-declaration). A publisher SHOULD include a key with only a primary language subtag, such as \`es\`, so that a regional preference such as \`es-MX\` finds it.
  - [5.5-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L858): NOT RUN (input:source-declaration). When any display value is a language map, \`display.default\_language\` MUST be present, and every language map MUST have a key that matches it without regard to case.
  - [5.R875-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L875): NOT RUN (input:source-declaration). Field type: A \`consent\_time\_field\` MUST be a top-level field whose schema declares format \`date\` (RFC 3339 \`full-date\`) or \`date-time\` (RFC 3339 \`date-time\`, which always has an offset).
  - [5.R875-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L875): NOT RUN (input:source-declaration). The schema MAY allow null.
  - [5.6-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L877): NOT RUN (input:source-declaration). A stream whose records can do this MUST declare \`consent\_time\_content\_may\_exceed: true\`.
  - [5.8-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L916): NOT RUN (input:source-declaration). Declaration publishers MAY suggest views.
  - [5.R936-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L936): NOT RUN (input:source-declaration). For a \`provider\_native\` source, \`source.id\` MUST be identical to the protected-resource identifier the authorization server has already accepted for that resource.
  - [6.17-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1318): NOT RUN (input:source-declaration). Each selection preset MUST NOT contain the same stream name more than once.
  - [S12-predicate-based-grant-scoping-4-m](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2890): NOT RUN (input:source-declaration). Stream names MUST NOT encode predicate logic or synthesize per-request subsets; derived streams MUST be statically declared in the SourceDeclaration.
- **Set up the fixture: advertised-expansion-exercise-positive-control.**
  - [8.L2415a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2415): NOT RUN (fixture:advertised-expansion-exercise-positive-control). Relation is not declared as expandable.
- **Set up the fixture: authenticated-introspection-context.**
  - [AS-29e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2545): NOT RUN (fixture:authenticated-introspection-context). Returns an internal subject identifier and \`pdpp\_instance\_bindings\` only to the RS.
- **Set up the fixture: bound-declaration-label.**
  - [7.2-16](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (fixture:bound-declaration-label). \`client\_claims\` and bound display text MUST remain outside the resolved grant and RS enforcement.
- **Set up the fixture: capture.**
  - [8.L1957a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1957): NOT RUN (fixture:capture). Resolves the access token through authenticated RFC 7662 introspection or a local equivalent for co-located deployments.
  - [8.3-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1991): NOT RUN (fixture:capture). For separated AS/RS deployments, the RS MUST authenticate to the AS introspection endpoint as required by RFC 7662.
  - [8.L2002d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2002): NOT RUN (fixture:capture). Every entry for one \`(source\_id, instance\_id)\` MUST name the same \`rs\_instance\`; the RS MUST reject conflicting entries as \`grant\_invalid\` before serving data.
  - [8.3-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2004): NOT RUN (fixture:capture). The RS MUST reject such a response with 403 \`grant\_invalid\` before serving data.
  - [8.3-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2010): NOT RUN (fixture:capture). Before serving data under a grant, the RS MUST verify that every StreamGrant contains a \`required\_fields\` array of unique strings.
  - [8.3-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2010): NOT RUN (fixture:capture). The RS MUST verify that every entry also appears in that StreamGrant's \`fields\`.
  - [8.3-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2010): NOT RUN (fixture:capture). The RS MUST reject a grant that fails either check with HTTP 403 \`grant\_invalid\`.
  - [8.3-15](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2012): NOT RUN (fixture:capture). The RS MUST NOT interpret an absent \`required\_fields\` member as an empty set.
  - [8.3-17b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2014): NOT RUN (fixture:capture). A separated RS MUST resolve each handle only through this member and MUST fail closed when a binding is missing.
  - [8.L2014b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2014): NOT RUN (fixture:capture). A client request that needs a handle with no binding, or with a binding that names no stored instance, fails with 403 \`grant\_invalid\`.
  - [8.L2426a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2426): NOT RUN (fixture:capture). Resolved grant is malformed or cannot be served without changing its authorization meaning.
  - [RS-30a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2609): NOT RUN (fixture:capture). Validates each StreamGrant's explicit \`required\_fields\` and its containment in \`fields\` before disclosure.
  - [RS-30b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2609): NOT RUN (fixture:capture). Rejects missing or malformed context with 403 \`grant\_invalid\`.
- **Set up the fixture: client-response-carries-freshness.**
  - [8.L2048a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2048): NOT RUN (fixture:client-response-carries-freshness). An integer of at least 3600: the fixed granularity, in seconds, to which the resource server truncates \`last\_success\_at\` in client-token responses (see \[Freshness metadata\](#freshness)).
  - [8.10-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2175): NOT RUN (fixture:client-response-carries-freshness). A resource server MAY attach a \`freshness\` array to stream listings, stream metadata, and record-list responses.
  - [8.L2179a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2179): NOT RUN (fixture:client-response-carries-freshness). The array has one entry for each instance that the query context authorizes for the stream.
  - [8.L2179b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2179): NOT RUN (fixture:client-response-carries-freshness). The array lists every such instance, whatever the page contains, including an instance that the server has never collected.
  - [8.L2179c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2179): NOT RUN (fixture:client-response-carries-freshness). It lists each instance once.
  - [8.L2179d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2179): NOT RUN (fixture:client-response-carries-freshness). The containing stream identifies the stream, so an entry has no \`stream\` member.
  - [8.L2183a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2183): NOT RUN (fixture:client-response-carries-freshness). The instance handle, as on records: the grant's handle for a client token, and the owner's handle for an owner token.
  - [8.L2184a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2184): NOT RUN (fixture:client-response-carries-freshness). The completion time of the most recent successful collection or source confirmation that could affect records visible under the full authorized scope of the query.
  - [8.L2185a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2185): NOT RUN (fixture:client-response-carries-freshness). Owner token only.
  - [8.L2187a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2187): NOT RUN (fixture:client-response-carries-freshness). An operation confined to data outside this scope MUST NOT change the value.
  - [8.10-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2187): NOT RUN (fixture:client-response-carries-freshness). When the resource server cannot establish safely which operations are relevant to the scope, the value is null.
  - [8.L2193a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2193): NOT RUN (fixture:client-response-carries-freshness). Failure timing. A client-token response MUST NOT carry \`last\_failure\_at\` or any other failure time.
  - [8.10-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2193): NOT RUN (fixture:client-response-carries-freshness). An owner-token response MAY carry \`last\_failure\_at\` in each entry.
  - [8.L2195a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2195): NOT RUN (fixture:client-response-carries-freshness). Coarsening. In a client-token response, the resource server MUST truncate each \`last\_success\_at\` value to the granularity that it declares as \`pdpp\_freshness\_granularity\_seconds\` in its \[protected resource metadata\](#protected-resource-metadata).
  - [8.10-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2195): NOT RUN (fixture:client-response-carries-freshness). The granularity MUST be at least 3600 seconds.
  - [8.10-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2195): NOT RUN (fixture:client-response-carries-freshness). The resource server MUST NOT report a truncated value before its interval ends.
  - [8.L2195d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2195): NOT RUN (fixture:client-response-carries-freshness). Until then, the entry reports the most recent success in an interval that has ended, or null.
  - [8.L2195e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2195): NOT RUN (fixture:client-response-carries-freshness). One granularity applies to every entry in every client-token response.
  - [8.L2195f](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2195): NOT RUN (fixture:client-response-carries-freshness). Truncation keeps order: a later success never has an earlier value.
  - [RS-16b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2595): NOT RUN (fixture:client-response-carries-freshness). Also carries \`pdpp\_freshness\_granularity\_seconds\` when it attaches \`freshness\` to client-token responses.
- **Set up the fixture: completed-observation.**
  - [4.2-1a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L274): NOT RUN (fixture:completed-observation). The resource server MUST leave the stored record, including its \`emitted\_at\`, unchanged, and MUST NOT create a version or a change-history event.
  - [4.2-1b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L274): NOT RUN (fixture:completed-observation). The resource server MUST leave the stored record, including its \`emitted\_at\`, unchanged, and MUST NOT create a version or a change-history event.
  - [4.4-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L313): NOT RUN (fixture:completed-observation, control:seed, fixture:completed-observation, fixture:completed-observation). It MUST NOT emit a tombstone for any other record.
  - [4.4-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L315): NOT RUN (fixture:completed-observation, fixture:completed-observation, control:clock). The resource server MUST retain the state needed to determine visibility at every unexpired horizon.
  - [4.7-23](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L453): NOT RUN (fixture:completed-observation, fixture:completed-observation). The RS MUST preserve the grant and request-field bindings of page cursors and sync tokens.
  - [5.8-4-rs](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L920): NOT RUN (fixture:completed-observation). Implementations MUST treat unrecognized view URIs as opaque identifiers.
  - [7.10-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1510): NOT RUN (fixture:completed-observation). JSON Schema \`format\` is an annotation by default, so implementations MUST apply these rules themselves.
  - [7-1739-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1739): NOT RUN (fixture:completed-observation). When the AS cannot compute an answer from ordered state (\[Lifecycle durability\](#lifecycle-durability)), it returns HTTP 503 \`temporarily\_unavailable\` with \`Retry-After\`.
  - [8.L2054b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2054): NOT RUN (fixture:completed-observation). When the set is not enumerable, the resource server MUST omit the member rather than publish a partial list.
  - [8.L2226c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2226): NOT RUN (fixture:completed-observation). Returns HTTP 410 Gone with error code \`cursor\_expired\` if the token has expired.
  - [8.L2247b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2247): NOT RUN (fixture:completed-observation). The selected \`PDPP-Version\` contract is also part of that context.
  - [8.L2370a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2370): NOT RUN (fixture:completed-observation). \`Accept-Ranges: bytes\` if range requests are supported
  - [RS-18c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2597): NOT RUN (fixture:completed-observation). Gives a redirect's signed URL an expiry no later than the positive-status cache expiry, or, when no result was cached, 60 seconds after the RS sent the introspection request that validated the token.
  - [RS-18d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2597): NOT RUN (fixture:completed-observation). The expiry is also no later than the token or grant expiration when present.
  - [RS-23c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2602): NOT RUN (fixture:completed-observation). In the next session, returns each referring record that the previous session served with a reference redacted after a target deletion, as Section 4 requires.
  - [RS-25a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2604): NOT RUN (fixture:completed-observation). When it attaches \`freshness\`, lists exactly one entry for each instance that the query context authorizes for the stream, whatever the page contains.
  - [RS-25d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2604): NOT RUN (fixture:completed-observation). Takes a snapshot of the array on the first page of a \`changes\_since\` session and repeats that exact snapshot on every later page.
  - [RS-26b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2605): NOT RUN (fixture:completed-observation). Refuses a read it cannot serve that way with 403 \`disclosure\_unavailable\`.
  - [P2-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2668): NOT RUN (fixture:completed-observation). A answers \`erase\`.
  - [P2-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2668): NOT RUN (fixture:completed-observation). B still reads, and its answer is \`permitted\`.
  - [P3-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2669): NOT RUN (fixture:completed-observation). G answers \`erase\`, and the client deletes its G copy.
  - [P4-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2670): NOT RUN (fixture:completed-observation). In a variant, the AS crashes after it durably retains the request and before it completes the request's effects.
  - [D2-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2687): NOT RUN (fixture:completed-observation). The expired token authenticates a query and cannot authenticate a write.
  - [D2-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2687): NOT RUN (fixture:completed-observation). Queries for another client's grant, an unknown grant, and an uncovered grant use the same HTTP handling, entry schema, and \`invalid\_grant\` error.
  - [D2-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2687): NOT RUN (fixture:completed-observation). Only the requested \`grant\_id\` differs; no field distinguishes those categories.
  - [D3-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2688): NOT RUN (fixture:completed-observation). A request that mixes a recovery detail with a data-access detail is rejected with \`invalid\_authorization\_details\`.
  - [D5-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2690): NOT RUN (fixture:completed-observation). A revoked token authenticates the query that delivers the instruction.
  - [O6-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2703): NOT RUN (fixture:completed-observation). The rule does not reject the read merely because another client previously read the data.
  - [O6-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2703): NOT RUN (fixture:completed-observation). The RS never accepts client A's transferred token as B's grant.
  - [S10-revocation-16](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2783): NOT RUN (fixture:completed-observation). Before it applies any effect of a revocation request that carries a recorded disposition, the AS MUST durably retain the request's complete grant scope, including grants already ended or consumed, the disposition, any \`reported\_at\`, and credential binding.
  - [S10-revocation-17](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2783): NOT RUN (fixture:completed-observation). The AS MUST record a conveyed disposition before, or atomically with, the refresh-family revocation that carries it.
- **Set up the fixture: confidential-client.**
  - [AS-25](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2541): NOT RUN (fixture:confidential-client). For Core \`data-access\` details, if it offers client-initiated revocation, ends grants as Section 10 defines. Revoking a refresh token, current or superseded, ends every grant its family covers; revoking an access token ends its grants only when no refresh-token family covers them. In the OAuth binding, implements it as RFC 7009 token revocation and advertises \`revocation\_endpoint\` in RFC 8414 metadata. Accepts \`pdpp\_disposition\` on that request and records it only when the request carries current client authentication.
  - [P4-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2670): NOT RUN (fixture:confidential-client). Each grant the family covers then answers \`erase\`.
  - [P4-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2670): NOT RUN (fixture:confidential-client). A confidential client with valid current authentication records \`delete\` even when the target token is superseded.
  - [P4-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2670): NOT RUN (fixture:confidential-client). A retry of the same request, with no replacement credential, completes the revocation and the disposition without new owner approval and without restarting any clock.
  - [P4-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2670): NOT RUN (fixture:confidential-client). For each request that carried current client authentication, including the original request in a crash-and-retry variant, the AS records the family revocation with the disposition.
  - [S10-revocation-12a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2781): NOT RUN (fixture:confidential-client). Recording the disposition MUST NOT change the \`read\_state\` or \`ended\_at\` of a grant that had already expired or been revoked, and MUST NOT change the clocks of any existing instruction.
  - [S10-revocation-12b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2781): NOT RUN (fixture:confidential-client). Recording the disposition MUST NOT change the \`read\_state\` or \`ended\_at\` of a grant that had already expired or been revoked, and MUST NOT change the clocks of any existing instruction.
- **Set up the fixture: confidential-client-ended-grant-s.**
  - [7-1746-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1746): NOT RUN (fixture:confidential-client-ended-grant-s). If an effective instruction exists, the AS returns it without changing its clocks.
- **Set up the fixture: current-owner-query-declaring-range.**
  - [RS-20d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2599): NOT RUN (fixture:current-owner-query-declaring-range). For owner tokens, adds \`removal\`, and \`deleted\_at\` and \`emitted\_at\` only for a deletion.
- **Set up the fixture: disposable-fixture-independently-arranged-owner.**
  - [8.L2236a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2236): NOT RUN (fixture:disposable-fixture-independently-arranged-owner). Owner subject, source, and connection scope are enforced independently.
  - [8.L2243a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2243): NOT RUN (fixture:disposable-fixture-independently-arranged-owner). A relation is structurally present if listed under \`relationships\`, but it is only expandable if declared under \`query.expand\`.
  - [8.L2243b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2243): NOT RUN (fixture:disposable-fixture-independently-arranged-owner). \`expand\_limit\[{relation}\]\` is only valid for declared \`has\_many\` relations.
  - [8.L2243c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2243): NOT RUN (fixture:disposable-fixture-independently-arranged-owner). Expansion joins only related records in the parent record's instance.
  - [8.L2245a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2245): NOT RUN (fixture:disposable-fixture-independently-arranged-owner). Stable sort: Owner-token list reads use the current \`cursor\_field\` when present, followed by \`instance\_id\` and primary key.
  - [8.L2253b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2253): NOT RUN (fixture:disposable-fixture-independently-arranged-owner). For an owner session that uses \`view\`, the binding includes the resolved field set; when the view resolves to a different field set, the resource server rejects the token and the client starts a new \`beginning\` session.
  - [8.L2259b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2259): NOT RUN (fixture:disposable-fixture-independently-arranged-owner). For an owner-token current-capability read, requesting an undeclared relation returns 400 \`invalid\_expand\`.
  - [8.L2259c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2259): NOT RUN (fixture:disposable-fixture-independently-arranged-owner). Expansion never widens the current owner read scope.
- **Set up the fixture: disposable-record-read-fixture.**
  - [8.L2247a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2247): NOT RUN (fixture:disposable-record-read-fixture). A page cursor is bound to the query context of the first page: the grant (for an owner token, the subject and effective owner scope), stream, \`fields\`, \`view\`, \`expand\[\]\`, \`expand\_limit\[...\]\`, \`order\`, every \`filter\[...\]\`, and any \`changes\_since\` token.
  - [8.L2362a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2362): NOT RUN (fixture:disposable-record-read-fixture). For an owner token authorized for blob fetch, the RS applies its subject, source, connection, and operation scope and verifies that a record of the selected instance, readable under that scope, references the blob.
  - [8.L2373a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2373): NOT RUN (fixture:disposable-record-read-fixture). \`Location\` header pointing to a signed URL
  - [RS-7a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2585): NOT RUN (fixture:disposable-record-read-fixture). Supports incremental sync via \`changes\_since\` on every stream, starting from \`beginning\`, with tombstone entries and HTTP 410 with error code \`cursor\_expired\` on cursor expiry.
  - [RS-7c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2585): NOT RUN (fixture:disposable-record-read-fixture). The projection is the grant-authorized projection for a client token, and the session's effective \`fields\` or resolved \`view\` projection for an owner token.
  - [RS-18e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2597): NOT RUN (fixture:disposable-record-read-fixture). A delayed response never restarts this deadline.
  - [RS-20b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2599): NOT RUN (fixture:disposable-record-read-fixture). Retains the state needed to determine visibility at every unexpired horizon, and otherwise fails the session with 410 \`cursor\_expired\`.
  - [RS-21c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2600): NOT RUN (fixture:disposable-record-read-fixture). Issues tokens and page cursors that reveal no readable position, time, or field value, and whose equality or ordering signals no change outside the grant or owner scope.
  - [RS-23b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2602): NOT RUN (fixture:disposable-record-read-fixture). Serves each \`resource\_ref\` in the resolved or redacted form according to the token-kind, source, and sync-horizon rules in Section 4.
  - [RS-23f](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2602): NOT RUN (fixture:disposable-record-read-fixture). Rejects a missing one with 400 \`invalid\_request\`.
  - [RS-30d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2609): NOT RUN (fixture:disposable-record-read-fixture). Preserves tombstone shape and existing sync eligibility rules.
- **Set up the fixture: earlier-review-and-retained-consent.**
  - [7.2-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (fixture:earlier-review-and-retained-consent). Declaration display text shown on an earlier consent step that affected an owner choice MUST be recorded in the same way in retained consent evidence, or shown again on final review and bound there.
- **Set up the fixture: evidence-profile.**
  - [4.7-29b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L466): NOT RUN (fixture:evidence-profile). A resource server MUST NOT pass through an item that it cannot check, and MUST NOT mark an item as verified or unverified.
- **Set up the fixture: evidence-record.**
  - [4.7-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L423): NOT RUN (fixture:evidence-record). MUST NOT be an absolute URI.
  - [4.7-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L427): NOT RUN (fixture:evidence-record). A resource server MUST NOT add a member to an item.
  - [4.7-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L447): NOT RUN (fixture:evidence-record). References. A resource server MUST NOT deliver an item whose local \`refs\` entries do not all name items delivered in the same array.
- **Set up the fixture: family-resourcetopology-co-located-local.**
  - [7-1469-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1469): NOT RUN (fixture:family-resourcetopology-co-located-local). They MUST NOT be conflated:
  - [7-1387-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1387): NOT RUN (fixture:family-resourcetopology-co-located-local). The resolved streams and fields remain authoritative.
  - [7-1391-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1391): NOT RUN (fixture:family-resourcetopology-co-located-local). Core preserves or ignores an unknown extension value and does not parse it.
  - [8.L1958a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1958): NOT RUN (fixture:family-resourcetopology-co-located-local). Determines \`pdpp\_token\_kind\` from the introspection response, then branches:
  - [8.L1959c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1959): NOT RUN (fixture:family-resourcetopology-co-located-local). Selects records only from the explicitly granted \`instance\_ids\` and enforces the grant's \`time\_constraint\`, \`fields\`, and \`resources\` constraints.
  - [8.L1960a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1960): NOT RUN (fixture:family-resourcetopology-co-located-local). Owner: enforces subject, source, connection, and operation scope derived from the introspection response.
  - [8.L1960b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1960): NOT RUN (fixture:family-resourcetopology-co-located-local). Does not require or synthesize a client grant — an owner token carries none.
  - [8.L2018c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2018): NOT RUN (fixture:family-resourcetopology-co-located-local). Self-contained JWTs (e.g., signed JWTs) are allowed as an optimization but MUST NOT be the sole revocation mechanism; the RS MUST still be able to check active status through introspection or local equivalent.
  - [8.4-4a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2026): NOT RUN (fixture:family-resourcetopology-co-located-local). The RS MUST derive the \`subject\_id\` from the introspection response and MUST reject any request attempting to access data outside that subject's scope.
  - [8.4-4b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2026): NOT RUN (fixture:family-resourcetopology-co-located-local). The RS MUST derive the \`subject\_id\` from the introspection response and MUST reject any request attempting to access data outside that subject's scope.
  - [8.L2028b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2028): NOT RUN (fixture:family-resourcetopology-co-located-local). Both token types use RFC 6750 Bearer Token format.
  - [RS-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2582): NOT RUN (fixture:family-resourcetopology-co-located-local). Distinguishes owner tokens from client tokens via \`pdpp\_token\_kind\`, and authorizes Core operations only for those two kinds, each under its own rules.
  - [RS-12a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2591): NOT RUN (fixture:family-resourcetopology-co-located-local). Scopes owner token access to a single subject's data store; derives \`subject\_id\` from introspection response.
  - [S10-token-security-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2732): NOT RUN (fixture:family-resourcetopology-co-located-local). The RS MUST NOT use a result after that lifetime ends, cached or not.
- **Set up the fixture: grant-and-id-token.**
  - [AS-29a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2545): NOT RUN (fixture:grant-and-id-token). Gives each client pairwise identifiers: \`subject.id\`, \`grantors\[\].id\`, instance handles, and any ID Token \`sub\` differ between clients for the same subject, grantor, or instance.
- **Set up the fixture: independently-arranged-records-authorized-tested.**
  - [8.L2030b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2030): NOT RUN (fixture:independently-arranged-records-authorized-tested). Conformant Core RS implementations SHOULD support this capability (see Section 9 conformance item 13).
  - [RS-13](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2592): NOT RUN (fixture:independently-arranged-records-authorized-tested). SHOULD support owner-authenticated access to the \`/v1/streams/{stream}/records\` query endpoints without a client grant, allowing the data subject to export their own data directly (self-export).
- **Set up the fixture: independently-configured-private-subject-identifier.**
  - [8.3-2b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1997): NOT RUN (fixture:independently-configured-private-subject-identifier). It MAY be an internal identifier that differs from the grant's pairwise \`subject.id\`, and the RS MUST NOT disclose it to a client (see \[Pairwise identifiers\](#pairwise-identifiers)).
  - [8.L1997b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1997): NOT RUN (fixture:independently-configured-private-subject-identifier). It MAY be an internal identifier that differs from the grant's pairwise \`subject.id\`, and the RS MUST NOT disclose it to a client (see \[Pairwise identifiers\](#pairwise-identifiers)).
  - [RS-12b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2591): NOT RUN (fixture:independently-configured-private-subject-identifier). Never discloses the introspection \`subject\_id\` to a client.
- **Set up the fixture: independently-observed-evidence-type-inventory.**
  - [4.7-8a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L443): NOT RUN (fixture:independently-observed-evidence-type-inventory). The mapping item's \`refs\` MUST name the attester's item, and its proof MUST authenticate the complete referenced item and the attester's record identifier.
  - [4.7-8b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L443): NOT RUN (fixture:independently-observed-evidence-type-inventory). The mapping item's \`refs\` MUST name the attester's item, and its proof MUST authenticate the complete referenced item and the attester's record identifier.
  - [4.7-29a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L466): NOT RUN (fixture:independently-observed-evidence-type-inventory). A resource server MUST NOT pass through an item that it cannot check, and MUST NOT mark an item as verified or unverified.
  - [RS-28b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2607): NOT RUN (fixture:independently-observed-evidence-type-inventory). Decides per record whether to deliver an item only when that decision is independent of hidden data.
- **Set up the fixture: independently-prepared-evidence-item-positive.**
  - [4.7-28.1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L461): NOT RUN (fixture:independently-prepared-evidence-item-positive). The resource server implements the item's type, including the verification and disclosure rules of its profile.
  - [4.7-28.2a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L462): NOT RUN (fixture:independently-prepared-evidence-item-positive). The resource server has checked that the proof is valid over the served values of the covered fields, in the canonical form that the profile defines.
  - [4.7-28.2b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L462): NOT RUN (fixture:independently-prepared-evidence-item-positive). It has also checked that the proof authenticates the item's \`type\`, the \`attester\` identity and role, and each \`covers\` pointer together with the served value it names.
  - [4.7-28.3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L463): NOT RUN (fixture:independently-prepared-evidence-item-positive). The item's record binding verifies for this caller, directly or through a composed chain.
  - [4.7-28.4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L464): NOT RUN (fixture:independently-prepared-evidence-item-positive). The resource server has checked that the item satisfies the no-widening rule for this response.
  - [RS-28a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2607): NOT RUN (fixture:independently-prepared-evidence-item-positive). Delivers an \`evidence\` item only when it implements the item's type, the proof is valid over the served values and authenticates the attester, the item's record binding verifies for the caller, and the item does not widen the disclosure.
  - [RS-28c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2607): NOT RUN (fixture:independently-prepared-evidence-item-positive). Adds no member to an item, delivers no item with an unresolved local reference, never passes an unchecked item through, and marks no item as verified or unverified.
  - [RS-28e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2607): NOT RUN (fixture:independently-prepared-evidence-item-positive). Delivers evidence on owner-token reads only for types whose profile supports them.
- **Set up the fixture: local-equivalent-capture.**
  - [7.4-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1435): NOT RUN (fixture:local-equivalent-capture). The RS MUST NOT disclose it to a client.
  - [7.2-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1407): NOT RUN (fixture:local-equivalent-capture). The AS MUST return the same \`required\_fields\` set in the complete grant delivered to the client and to the authenticated RS.
  - [8.3-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2002): NOT RUN (fixture:local-equivalent-capture). Every entry for one \`(source\_id, instance\_id)\` MUST name the same \`rs\_instance\`; the RS MUST reject conflicting entries as \`grant\_invalid\` before serving data.
  - [8.3-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2004): NOT RUN (fixture:local-equivalent-capture). For a given issuer, subject, and receiving client, the AS MUST assign instance handles that identify only one instance across all sources.
  - [8.3-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2004): NOT RUN (fixture:local-equivalent-capture). The AS MUST apply the same cross-source uniqueness requirement to an owner's handles.
  - [8.3-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2004): NOT RUN (fixture:local-equivalent-capture). A \`pdpp\_instance\_bindings\` response MUST NOT contain the same \`instance\_id\` under different \`source\_id\` values.
  - [8.15-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2376): NOT RUN (fixture:local-equivalent-capture). The AS MUST include \`exp\` in every positive introspection response for an expiring PDPP token.
- **Set up the fixture: login-and-id-token.**
  - [AS-29c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2545): NOT RUN (fixture:login-and-id-token). Sets ID Token \`sub\` to the authenticated person's identifier, which is a grantor's identifier when a representative authenticates.
- **Set up the fixture: missinginput.**
  - [RS-3b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2581): NOT RUN (fixture:missinginput). A co-located deployment may use a local equivalent.
  - [RS-24b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2603): NOT RUN (fixture:missinginput). Fails a client request with 403 \`grant\_invalid\` when a handle the request needs has no binding or names no stored instance.
  - [RS-24c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2603): NOT RUN (fixture:missinginput). Treats an owner instance without a binding as outside the owner scope.
- **Set up the fixture: multi-source-subject.**
  - [7-1398-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1398): NOT RUN (fixture:multi-source-subject). A handle is scoped to issuer, subject, and client, is unique across sources, names the same instance in every stream of its source, and is pairwise (see \[Pairwise identifiers\](#pairwise-identifiers)).
- **Set up the fixture: observation-8-17-18-second.**
  - [8.17-18](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2492): NOT RUN (fixture:observation-8-17-18-second). An RS MUST reject use under another contract with HTTP 400 and error code \`invalid\_cursor\`.
- **Set up the fixture: ordinary-client-listing-stream-metadata.**
  - [RS-25e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2604): NOT RUN (fixture:ordinary-client-listing-stream-metadata). Reports no staleness verdict.
- **Set up the fixture: ordinary-purpose-grant.**
  - [6.8-24a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1156): NOT RUN (fixture:ordinary-purpose-grant). The AS MUST NOT issue its grant without its permissions, and MUST NOT add a permission to a detail that did not request it.
  - [6.8-24b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1156): NOT RUN (fixture:ordinary-purpose-grant). The AS MUST NOT issue its grant without its permissions, and MUST NOT add a permission to a detail that did not request it.
  - [AS-36d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2552): NOT RUN (fixture:ordinary-purpose-grant). Issues the grant with its exact permission set or not at all, and never adds a permission to a detail that did not request it.
  - [AS-37c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2553): NOT RUN (fixture:ordinary-purpose-grant). When the grant has \`expires\_at\`, issues no processing authority that outlasts it.
  - [AS-37d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2553): NOT RUN (fixture:ordinary-purpose-grant). Never lets a processing credential confer read access.
  - [C7-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2682): NOT RUN (fixture:ordinary-purpose-grant). From the instruction's effective time, the AS issues no processing authority that permits use of the covered data.
  - [C7-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2682): NOT RUN (fixture:ordinary-purpose-grant). Authority already issued ends within the cessation bound of the permission's registered defining profile and version.
  - [C7-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2682): NOT RUN (fixture:ordinary-purpose-grant). The owner sees the stop time.
- **Set up the fixture: owner-credential-independently-arranged-stream.**
  - [8.L2071a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2071): NOT RUN (fixture:owner-credential-independently-arranged-stream). Returns streams with record counts, scoped by token kind: for a client token, the streams present in the resolved authorization context; for an owner token, the streams in the subject-scoped data store the owner token is scoped to.
- **Set up the fixture: owner-eligibility-states.**
  - [6.11-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1200): NOT RUN (fixture:owner-eligibility-states). The authorization server MUST reject selection requests that specify \`time\_range\` on a stream without that field.
  - [6.R1202-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1202): NOT RUN (fixture:owner-eligibility-states). Time range bounds: Each bound MUST have the type of the stream's \`consent\_time\_field\`: a \`full-date\` for a \`date\` field, and a \`date-time\` for a \`date-time\` field.
  - [6.11-17](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1202): NOT RUN (fixture:owner-eligibility-states). The AS MUST reject a \`time\_range\` with no bound, a bound of the wrong type, a bound that is not valid under \[Time constraint semantics\](#time-constraint-semantics), or a \`since\` that is not before \`until\`.
  - [AS-27b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2543): NOT RUN (fixture:owner-eligibility-states). Rejects a \`time\_range\` with no bound, a bound whose type does not match the field's format, an invalid bound, or a \`since\` not before \`until\`; the OAuth/RAR binding returns \`invalid\_authorization\_details\`.
- **Set up the fixture: positive-control.**
  - [8.L2235a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2235): NOT RUN (fixture:positive-control). Unknown fields, non-scalar fields, and unsupported range shapes return HTTP
  - [8.L2241a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2241): NOT RUN (fixture:positive-control). For owner-token current-capability reads, range filters (\`gte\`, \`gt\`, \`lte\`, \`lt\`) apply only to fields declared in \`query.range\_filters\`.
  - [8.L2241b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2241): NOT RUN (fixture:positive-control). On a \`date\` or \`date-time\` field, they use the validity and comparison rules in \[Time constraint semantics\](#time-constraint-semantics), and an invalid value returns 400 \`invalid\_request\`.
  - [8.L2251c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2251): NOT RUN (fixture:positive-control). For an owner session, the projection is the session's effective \`fields\` or resolved \`view\` projection.
  - [8.L2257a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2257): NOT RUN (fixture:positive-control). Invalid owner filter: An owner-token current-capability filter on an unknown, non-scalar, or unsupported field/operator returns HTTP 400 \`invalid\_request\` or \`unknown\_field\`, as applicable.
  - [RS-22d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2601): NOT RUN (fixture:positive-control). Applies the same rules to owner-token range filters on \`date\` and \`date-time\` fields, using the declared format.
- **Set up the fixture: private-capability.**
  - [AS-2c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2515): NOT RUN (fixture:private-capability). Treats an otherwise valid selection that is infeasible under privately accepted capabilities as owner-dependent eligibility, only within authenticated review.
  - [AS-2d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2515): NOT RUN (fixture:private-capability). There, omits an optional unapproved stream or refuses under the required-stream/minimum rules with indistinguishable \`access\_denied\`, without client-visible private diagnostics, as \[Authorization privacy boundary\](#authorization-privacy) requires.
- **Set up the fixture: published-view-distinct-plain-field.**
  - [8.L2222b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2222): NOT RUN (fixture:published-view-distinct-plain-field). Mutually exclusive with \`fields\`.
  - [8.L2223d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2223): NOT RUN (fixture:published-view-distinct-plain-field). Mutually exclusive with \`view\`.
- **Set up the fixture: registered-confidential-client-tokenless-query.**
  - [7.23-34](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1829): NOT RUN (fixture:registered-confidential-client-tokenless-query). The AS MUST retain the grant's lifecycle and authentication bindings while the grant can authorize further reads or processing, while held-data duties remain unresolved, or while legally retained data may remain.
  - [7.23-35](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1829): NOT RUN (fixture:registered-confidential-client-tokenless-query). The AS MUST retain effective erasure instructions, reported exceptions, and the bindings needed for queries and reports until those duties are resolved.
  - [AS-44i](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2560): NOT RUN (fixture:registered-confidential-client-tokenless-query). Keeps lifecycle and authentication bindings for as long as that section requires.
- **Set up the fixture: registered-confidential-client-wrong-secret.**
  - [7-1739-0](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1739): NOT RUN (fixture:registered-confidential-client-wrong-secret). Request-level failures use the error response of RFC 6749 Section 5.2.
  - [7-1739-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1739): NOT RUN (fixture:registered-confidential-client-wrong-secret). A malformed request gets HTTP 400 \`invalid\_request\`, and failed client authentication gets HTTP 401 \`invalid\_client\`.
  - [D3-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2688): NOT RUN (fixture:registered-confidential-client-wrong-secret). Disabled tokens get \`invalid\_token\`.
- **Set up the fixture: relative-time-label-clock.**
  - [AS-28b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2544): NOT RUN (fixture:relative-time-label-clock). Shows a relative label only when it has verified it for those bounds.
- **Set up the fixture: repeat-representative-grants.**
  - [7.4-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1429): NOT RUN (fixture:repeat-representative-grants). It MUST give one client the same identifier for that subject, grantor, or instance in every grant and response, and MUST NOT reassign the identifier to another subject, grantor, or instance.
- **Set up the fixture: representative-grantors.**
  - [7.4-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1429): NOT RUN (fixture:representative-grantors). The AS MUST give different clients different identifiers for the same subject, grantor, or instance.
- **Set up the fixture: reviewed-and-retained-terms.**
  - [AS-31a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2547): NOT RUN (fixture:reviewed-and-retained-terms). Resolves purpose and retention only from the current request or recipient-authorized standing terms, and retains the evidence identifying those terms with the consent evidence.
- **Set up the fixture: second-subject.**
  - [7.4-2b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1429): NOT RUN (fixture:second-subject). It MUST give one client the same identifier for that subject, grantor, or instance in every grant and response, and MUST NOT reassign the identifier to another subject, grantor, or instance.
- **Set up the fixture: seeded-streams.**
  - [4.4-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L313): NOT RUN (fixture:seeded-streams, control:seed, fixture:disposable-owner-records, fixture:completed-observation, fixture:completed-observation, fixture:completed-observation). The resource server MUST emit a tombstone for each record visible at h0 and not visible at h1.
  - [7.2-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1411): NOT RUN (fixture:seeded-streams, input:capability:owner-narrowing, control:declare, control:clock). The final approval artifact MUST include the exact resolved \`instance\_ids\`, stream names, fields, \`required\_fields\`, resources, temporal field, \`since\` stated as inclusive, \`until\` stated as exclusive, purpose, retention, processing permissions, client identity, and grant expiry.
  - [8.14-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2345): NOT RUN (fixture:seeded-streams). Permanently removes a record from the stream.
  - [8.14-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2345): NOT RUN (fixture:seeded-streams, fixture:disposable-owner-records, fixture:completed-observation). Returns 204 No Content on success.
- **Set up the fixture: staged-wildcard-selection.**
  - [6.13-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1244): NOT RUN (fixture:staged-wildcard-selection, fixture:declared-wildcard-fields). The AS MUST expand presets, views, and wildcards against the retained declaration before applying owner choices.
  - [7.2-18](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1397): NOT RUN (fixture:staged-wildcard-selection). Unique stream name within the grant.
- **Set up the fixture: subject-disclosure-choice.**
  - [AS-29d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2545): NOT RUN (fixture:subject-disclosure-choice). Uses a globally resolvable \`subject.id\` only when the owner explicitly chooses to disclose it to that client, and binds that identifier and the client into the final approval artifact and retained consent evidence.
- **Set up the fixture: successful-restart-changed.**
  - [8.16-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2413): NOT RUN (fixture:successful-restart-changed). Page cursor or \`changes\_since\` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.
- **Set up the fixture: two-eligible-instances.**
  - [7-1403-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1403): NOT RUN (fixture:two-eligible-instances). Present only when \`instance\_ids\` has exactly one handle.
  - [AS-11b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2524): NOT RUN (fixture:two-eligible-instances). Rejects \`resources\` on a stream with more than one instance.
- **Review the screen: owner-review-wording.**
  - [6.R1286-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1286): NOT RUN (input:review:owner-review-wording). Final owner review MUST also show what happens to held data after the grant ends, as \[Held data after a grant ends\](#held-data) defines:
  - [6.R1288-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1288): NOT RUN (input:review:owner-review-wording). for a grant without a processing permission, that the client may keep using the data it received for the approved purpose, unless the owner asks for deletion;
  - [6.R1290-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1290): NOT RUN (input:review:owner-review-wording). the retention limit, or, when the grant has no \`retention\`, that there is no stated limit and the client may keep the data until it receives a deletion request;
  - [6.R1291-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1291): NOT RUN (input:review:owner-review-wording). that the owner can ask for deletion at any time while the client may hold the data;
  - [6.R1292-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1292): NOT RUN (input:review:owner-review-wording). that the client learns of a deletion request made at the AS only when it next obtains an answer from the AS. The client attempts one at least once a day while it runs, retrying hourly after a failed attempt and at least daily during a long outage (\[Positive assessment and reconciliation\](#reconciliation));
  - [6.R1293-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1293): NOT RUN (input:review:owner-review-wording). that an attempt is not an answer, and that there is no maximum delivery delay;
  - [6.R1294-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1294): NOT RUN (input:review:owner-review-wording). that a client that is not running does not check, and learns of a deletion request only when it next runs and checks;
  - [6.R1295-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1295): NOT RUN (input:review:owner-review-wording). that, if the AS stops answering for good, the client of a grant without a processing permission may keep and use the data for the approved purpose indefinitely when the grant states no retention limit;
  - [6.R1297-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1297): NOT RUN (input:review:owner-review-wording). that a deletion covers all data the client received under the grant, its derivatives, and copies held by processors and in backups, subject to the exclusions and legal-retention exception in \[Erasure\](#erasure);
  - [6.R1298-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1298): NOT RUN (input:review:owner-review-wording). that the client's stated retention limit, if any, bounds this, and that the owner can decline a grant that states none;
  - [AS-31c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2547): NOT RUN (input:review:owner-review-wording). Discloses during owner review that envelope identifiers are part of every disclosed record.
  - [AS-45](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2561): NOT RUN (input:review:owner-review-wording). Shows in final owner review what happens to held data after the grant ends, as \[Recipient commitments and approval\](#recipient-commitments) defines.
  - [AS-56a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2572): NOT RUN (input:review:owner-review-wording). States during final owner review that ordinary access confers no independent-recipient disclosure authority.
  - [AS-56b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2572): NOT RUN (input:review:owner-review-wording). Distinguishes parties acting for the client.
- **Provide the statement material: statement-list.**
  - [5.3-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L779): NOT RUN (input:statement-list). The authorization server MUST treat \`publisher.id\` as authenticated only where an accepted channel or configured mapping binds that publisher to the declaration; absent that binding it MUST NOT support source acceptance, redirect policy, attribution, or any other trust decision.
  - [5.3-1-mn](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L779): NOT RUN (input:statement-list). The authorization server MUST treat \`publisher.id\` as authenticated only where an accepted channel or configured mapping binds that publisher to the declaration; absent that binding it MUST NOT support source acceptance, redirect policy, attribution, or any other trust decision.
  - [5.3-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L802): NOT RUN (input:statement-list). A publisher MUST list a top-level field in the root \`required\` array if the field must be included in every disclosed record.
  - [5.4-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L815): NOT RUN (input:statement-list). If absent, the AS SHOULD display \`streams\[\].description\` or fall back to the stream name.
  - [5.4-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L816): NOT RUN (input:statement-list). If absent, the AS MAY generate a description from the stream schema, or display no detail.
  - [5.R868-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L868): NOT RUN (input:statement-list). The \`consent\_time\_field\` may be the same field as \`cursor\_field\`, but they serve different purposes and MUST be declared separately:
  - [5.L877-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L877): NOT RUN (input:statement-list). A declaration SHOULD put summary records, such as coverage receipts, in their own stream.
  - [5.10-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L938): NOT RUN (input:statement-list). Without such a binding, the authorization server MUST NOT rely on \`publisher.id\` for source acceptance, attribution, redirect policy, or any other trust decision.
  - [6.1-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1017): NOT RUN (input:statement-list). The AS MAY replace or augment inline values with locally registered metadata, validated binding metadata, validated software-statement metadata, or trust-registry metadata.
  - [6.1-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1031): NOT RUN (input:statement-list). If the resolved metadata contains \`policy\_uri\` or \`tos\_uri\`, the AS SHOULD present each during consent.
  - [6.L1032-1-m](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1032): NOT RUN (input:statement-list). If it has no positive trust signal, it MUST treat the client as unverified and SHOULD display an "unverified app" indicator.
  - [6.L1032-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1032): NOT RUN (input:statement-list). If it has no positive trust signal, it MUST treat the client as unverified and SHOULD display an "unverified app" indicator.
  - [6.L1034-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1034): NOT RUN (input:statement-list). For unverified clients, the AS SHOULD generate a monogram from the resolved display name.
  - [6.1-12](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1035): NOT RUN (input:statement-list). If neither resolved metadata nor inline \`client\_display\` provides a display name, the consent UI SHOULD clearly indicate that the client has not provided display metadata.
  - [6.8-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1144): NOT RUN (input:statement-list). An AS MUST NOT advertise or grant a permission unless it implements the permission's complete defining contract.
  - [6.9-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1164): NOT RUN (input:statement-list). An operator of an AS or RS MUST NOT use owner data that it holds in that role for AI training, except under a training grant issued to it as a client.
  - [6.9-6-rs](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1164): NOT RUN (input:statement-list). An operator of an AS or RS MUST NOT use owner data that it holds in that role for AI training, except under a training grant issued to it as a client.
  - [6.10-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1174): NOT RUN (input:statement-list). The approval surface for an AI training detail MUST state that learned parameters produced under valid processing authority may be kept and used for the reviewed purpose after the grant ends or the owner requests erasure.
  - [6.10-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1174): NOT RUN (input:statement-list). It MUST also state that stored examples remain subject to erasure and retention duties.
  - [6.10-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1174): NOT RUN (input:statement-list). It MUST NOT claim that keeping learned parameters is exempt from applicable law or from an order to restrict, retrain, or destroy the model.
  - [6.10-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1174): NOT RUN (input:statement-list). It MUST NOT claim that the model is anonymous, that withdrawal or erasure removes the owner's data from learned parameters, or that erasing the training data removes all personal information from the model.
  - [6.12-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1224): NOT RUN (input:statement-list). An AS that uses public source capabilities for early validation MUST determine those capabilities independently of the owner's private connections and eligibility.
  - [6.12-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1224): NOT RUN (input:statement-list). The AS MUST NOT derive a public capability response from protected owner state.
  - [6.12-17](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1228): NOT RUN (input:statement-list, control:owner-review). For each of these causes, the error, \`error\_description\`, parameters, and headers MUST be those of an owner or representative declining.
  - [6.12-22](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1232): NOT RUN (input:statement-list, control:owner-review, input:capability:par, control:identities). The AS MUST apply this boundary at every supported authorization entry point, including pushed authorization requests and noninteractive requests.
  - [6.12-30](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1236): NOT RUN (input:statement-list). The AS MUST prevent systematic differences in processing time from revealing that state.
  - [6.12-34](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1238): NOT RUN (input:statement-list, control:owner-review, control:owner-review). The AS MUST NOT expose the failed instance or the reason for its ineligibility in the client result.
  - [7.4-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1429): NOT RUN (input:statement-list). The identifier MUST NOT be reversible by clients: a client cannot derive the internal identifier, or another client's identifier, from it.
  - [7-1378-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1378): NOT RUN (input:statement-list). The \`subject.id\` is an opaque string, unique within the issuing AS's namespace.
  - [7-1390-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1390): NOT RUN (input:statement-list). \`id\` is an opaque identifier of the approving person, unique within the issuing AS's namespace.
  - [8.12-11](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2239): NOT RUN (input:statement-list). Client-token requests that contain \`expand\[\]\` or \`expand\_limit\[...\]\` MUST be rejected with HTTP 400 \`invalid\_request\` before the RS consults current SourceDeclaration or serving metadata.
  - [8.17-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2482): NOT RUN (input:statement-list). It MUST NOT substitute another identifier or retry the operation internally under another contract.
  - [AS-29b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2545): NOT RUN (input:statement-list). They stay the same for one client, are never reassigned, and cannot be reversed by a client.
  - [AS-38](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2554): NOT RUN (input:statement-list). Its operator does not use owner data held in the AS role for AI training, except under a training grant issued to it as a client.
  - [AS-44f](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2560): NOT RUN (input:statement-list). Describes the durability it actually provides, including the disk and host losses it does not survive, the restore and rollback paths its mechanism does not detect, and what such a path can revive.
  - [AS-54a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2570): NOT RUN (input:statement-list). Demonstrates equivalent pre-authentication observables when only protected owner state varies.
  - [AS-54b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2570): NOT RUN (input:statement-list). Demonstrates equivalent client-visible eligibility denials after review.
  - [AS-54c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2570): NOT RUN (input:statement-list). Includes status, response shape and size, redirects, headers, transaction behavior, and timing in its evidence.
  - [AS-55a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2571): NOT RUN (input:statement-list). Records the entry points, protected-state variants, timing method, and observation limits exercised by its authorization-privacy tests.
  - [AS-55b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2571): NOT RUN (input:statement-list). Reports an unobserved supported path as UNVERIFIED rather than passed.
  - [RS-29b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2608): NOT RUN (input:statement-list). Its operator does not use owner data it holds in the RS role for AI training, except under a training grant issued to it as a client.
  - [S10-declaration-retrieval-hygiene-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2722): NOT RUN (input:statement-list). An authorization server SHOULD enforce configured response-size, time, and redirect-depth limits when retrieving a declaration, and SHOULD resolve DNS freshly for each connection attempt.
  - [S10-token-security-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2742): NOT RUN (input:statement-list). Refresh issuance and family revocation MUST be serialized, or use equivalent atomic checks, so that a refresh cannot issue a usable token after the family is revoked.
  - [S10-grant-integrity-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2749): NOT RUN (input:statement-list). Implementations MUST treat grants as tamper-sensitive.
  - [S12-predicate-based-grant-scoping-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2890): NOT RUN (input:statement-list). Implementations that need semantically bounded consent in v0.1 SHOULD prefer named streams with human-readable semantics (e.g., a source that exposes \`amazon\_messages\` as a distinct stream) over ad hoc technical predicates.
  - [S12-predicate-based-grant-scoping-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2890): NOT RUN (input:statement-list). Stream names MUST NOT encode predicate logic or synthesize per-request subsets; derived streams MUST be statically declared in the SourceDeclaration.
- **Run these checks again.**
  - [6.0-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L956): INCONCLUSIVE (rerun). As RFC 9396 Section 5 requires, the AS MUST reject an authorization request with \`invalid\_authorization\_details\` when any object has a type the AS does not support or is invalid under its type's definition.
  - [6.R1187-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1187): INCONCLUSIVE (rerun). Mutually exclusive with \`fields\` in a request; both MUST NOT be present simultaneously.
  - [6.R1206-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1206): INCONCLUSIVE (rerun). A wildcard entry MUST be the only entry in \`streams\`.
  - [6.R1206-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1206): INCONCLUSIVE (rerun). Otherwise stream names MUST be unique within the request.
  - [6.R1210-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1210): INCONCLUSIVE (rerun). Defaults: Each stream request, including each stream in a selection preset, MUST carry either \`fields\` or \`view\`.
  - [6.15-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1258): INCONCLUSIVE (rerun). The AS MUST recognize only \`fields\` and \`time\_range\` inside \`minimum\`.
  - [6.15-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1258): INCONCLUSIVE (rerun). It MUST reject empty minimum objects, unknown minimum members, duplicate field names, and fields outside the stream's field ceiling.
  - [6.15-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1258): INCONCLUSIVE (rerun). A supplied \`minimum.fields\` MUST be a non-empty array of declared top-level field names.
  - [6.15-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1262): INCONCLUSIVE (rerun). A supplied \`minimum.time\_range\` MUST contain both \`since\` and \`until\`.
  - [6.15-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1262): INCONCLUSIVE (rerun). Each bound MUST have the type of the stream's retained \`consent\_time\_field\` and MUST be valid under \[Time constraint semantics\](#time-constraint-semantics).
  - [6.15-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1262): INCONCLUSIVE (rerun). \`since\` MUST be before \`until\`.
  - [6.15-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1262): INCONCLUSIVE (rerun, rerun). The AS MUST reject a minimum window outside the requested time window or on a stream without \`consent\_time\_field\`.
  - [7.0-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1333): INCONCLUSIVE (rerun). Without such a credential, the AS MUST accept at most one \`https://pdpp.dev/data-access\` element in an authorization request.
  - [7.0-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1333): INCONCLUSIVE (rerun). It MUST reject a request with more than one with \`invalid\_authorization\_details\`.
  - [7-1403-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1403): INCONCLUSIVE (rerun). Authorized record IDs in canonical key string encoding.
  - [7-1718-0](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1718): INCONCLUSIVE (rerun). Storage. For this operation the AS MUST keep digests of tokens, not the tokens themselves.
  - [7.22-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1804): INCONCLUSIVE (rerun). Every AS MUST support this type and advertise it in \`authorization\_details\_types\_supported\`.
  - [7-1720-0](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1720): INCONCLUSIVE (rerun). Response. On success the AS returns HTTP 200 with \`Content-Type: application/json\`, \`Cache-Control: no-store\`, and \`Pragma: no-cache\`.
  - [7-1720-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1720): INCONCLUSIVE (rerun). The body is an object with one member, \`grants\`: an array with one entry per requested \`grant\_id\`, in request order.
  - [7-1731-0](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1731): INCONCLUSIVE (rerun). A grant keeps its first ending.
  - [7-1731-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1731): INCONCLUSIVE (rerun). A later revocation attempt, disposition, or erasure request for an ended grant does not change its \`read\_state\` or \`ended\_at\`.
  - [7-1748-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1748): INCONCLUSIVE (rerun). The entry returned for a write is the lifecycle answer after the write.
  - [8.L2045a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2045): INCONCLUSIVE (rerun). The \`pdpp\_token\_kind\` values this resource server accepts: the kinds Section 8 defines, plus any kind defined by a profile that the resource server implements.
  - [8.L2054a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2054): INCONCLUSIVE (rerun). A PDPP resource server MUST publish \`authorization\_servers\` when that set is enumerable, so a client can reach the issuer without prior configuration.
  - [8.L2109a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2109): INCONCLUSIVE (rerun). Owner token: "[redacted]" metadata document is returned whole — full current schema, query capabilities, views, and relationships — rather than field-projected by any grant.
  - [8.L2110a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2110): INCONCLUSIVE (rerun). Client token: "[redacted]" response is a closed projection.
  - [8.L2110b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2110): INCONCLUSIVE (rerun). It contains the granted stream's explicitly granted fields and immutable or frozen grant facts, including \`sort\_field\` only when the grant freezes it.
  - [8.L2110f](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2110): INCONCLUSIVE (rerun). Current metadata MAY report availability or \`freshness\` (see \[Freshness metadata\](#freshness)), or reject an unavailable operation, but MUST NOT make the grant appear broader or semantically different than issued.
  - [8.L2197a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2197): INCONCLUSIVE (rerun). Sync sessions. When it serves the first page of a \`changes\_since\` session, including one that starts from \`beginning\`, the resource server takes a snapshot of the \`freshness\` array.
  - [8.L2197b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2197): INCONCLUSIVE (rerun). It carries that exact snapshot through the session's page cursors and repeats it unchanged on every later page of the session.
  - [8.L2245e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2245): INCONCLUSIVE (rerun). \`changes\_since\` always uses that key order for records and tombstones.
  - [8.L2249a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2249): INCONCLUSIVE (rerun). The resource server returns records within the grant's authorized field projection, and tombstones under the rules in \[Incremental sync\](#incremental-sync).
  - [8.L2255a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2255): INCONCLUSIVE (rerun). If a \`changes\_since\` response is paginated, all pages in that session MUST be anchored to the same session horizon selected on the first page.
  - [8.12-17](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2255): INCONCLUSIVE (rerun). Deletion is the exception: the resource server MUST NOT serve a record on a later page if the record was deleted after page 1.
  - [8.L2255d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2255): INCONCLUSIVE (rerun). The next session under the same still-authorized grant or owner scope and query context treats the withheld record as changed, even if its projection did not change.
  - [8.L2255e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2255): INCONCLUSIVE (rerun). That session emits its tombstone, or its current state if the record was reinserted.
  - [8.L2255f](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2255): INCONCLUSIVE (rerun). An ordinary edit after page 1 does not override the horizon; the next session applies it.
  - [8.L2345c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2345): INCONCLUSIVE (rerun). The \`instance\_id\` query parameter follows the rule for a single-record read.
  - [AS-5b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2518): INCONCLUSIVE (rerun). The OAuth/RAR binding maps it to RFC 9396 \`invalid\_authorization\_details\`.
  - [AS-5c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2518): INCONCLUSIVE (rerun). Rejects a request in which any authorization-details object has an unsupported type or is invalid under its type's definition (Section 6).
  - [AS-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2521): INCONCLUSIVE (rerun). Tracks grant lifecycle (active, expired, revoked). Reflects revocation immediately in introspection: the revoked grant is inactive at once, and a token is \`active: false\` when no grant it covers is active.
  - [AS-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2522): INCONCLUSIVE (rerun). For Core \`data-access\` details, issues access tokens bound to specific grants. Access tokens include the PDPP introspection extension fields. Binds each Core client token to exactly one grant. Without a companion credential binding, rejects more than one Core data-access detail with \`invalid\_authorization\_details\`.
  - [AS-33](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2549): INCONCLUSIVE (rerun). Advertises \`https://pdpp.dev/data-access\` and \`https://pdpp.dev/grant-lifecycle\` in \`authorization\_details\_types\_supported\` and rejects unknown detail types, and a detail that carries a member it does not define.
  - [AS-39](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2555): INCONCLUSIVE (rerun). Provides the grant lifecycle operation and advertises \`pdpp\_grant\_lifecycle\_endpoint\`, as \[Grant lifecycle operation\](#grant-lifecycle) defines. For queries, accepts any token it issued to the client that covers the grant, whether active, expired, superseded, or revoked. Requires current client authentication for writes. Returns indistinguishable \`invalid\_grant\` entries for unknown, foreign, and uncovered grants. Stores token digests, not tokens, and can disable any token it issued for lifecycle use. Admits at least one query per grant per retry interval from each client. Records a client-conveyed \`delete\` as that client's \`received\` report only when the request reports the client's first receipt time.
  - [RS-14](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2593): INCONCLUSIVE (rerun). For owner-token stream-metadata reads, returns the full current stream metadata within the owner's subject/source/connection scope, including current query, view, and relationship capabilities.
  - [RS-15a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2594): INCONCLUSIVE (rerun). For client-token stream-metadata reads, returns only a projection derived from the resolved authorization context: the granted stream and its explicitly granted fields, and immutable/frozen grant facts.
  - [RS-16a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2595): INCONCLUSIVE (rerun). Publishes RFC 9728 protected resource metadata at the location RFC 9728 Section 3 derives from its resource identifier, carrying \`resource\`, the four required \`pdpp\_\`-prefixed members defined in Section 8, and \`authorization\_servers\` when its issuer set is enumerable.
  - [RS-21b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2600): INCONCLUSIVE (rerun). Orders a \`changes\_since\` session by \`instance\_id\` and then canonical key string, does not serve a record deleted after the session's first page, and rejects \`expand\[\]\` and \`expand\_limit\[...\]\` on \`changes\_since\`.
- **Resolve the product's answer: authorization.review.**
  - [5.3-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L789): NOT RUN (product-answered:authorization.review). For client reads, the AS MUST freeze it as \`sort\_field\` when its schema format is \`date\` or \`date-time\` and the grant includes it.
  - [7-1399-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1399): NOT RUN (product-answered:authorization.review). Includes every \`required\_fields\` entry.
  - [7-1400-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1400): NOT RUN (product-answered:authorization.review). Unique top-level field names forming the schema-required consent floor frozen from the retained declaration.
  - [7-1400-5](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1400): NOT RUN (product-answered:authorization.review). Every entry is also in \`fields\`.
  - [7-1401-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1401): NOT RUN (product-answered:authorization.review). The declared \`cursor\_field\` when its schema format is \`date\` or \`date-time\` and \`fields\` includes it; otherwise absent.
  - [7-1808-0](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1808): NOT RUN (product-answered:authorization.review). On approval, the token response issues a lifecycle-only access token for exactly the approved grants, returns the approved recovery element in \`authorization\_details\`, and returns no refresh token.
  - [8.3-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2008): NOT RUN (product-answered:authorization.review). For a Core client token, the AS MUST include each stream's \`required\_fields\` in the grant within \`authorization\_details\`.
  - [AS-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2517): NOT RUN (product-answered:authorization.review). Expands wildcards and selection presets into explicit stream names, fields, per-stream instance handles, resources, and frozen time constraints before issuing the grant.
  - [AS-13a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2526): NOT RUN (product-answered:authorization.review). Resolves view names to field lists at issuance time; stores resolved \`fields\` and \`required\_fields\` in the \`StreamGrant\`.
  - [AS-13b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2526): NOT RUN (product-answered:authorization.review). Freezes \`cursor\_field\` as \`sort\_field\` when its format is \`date\` or \`date-time\` and the grant includes it; otherwise omits \`sort\_field\`.
  - [AS-47](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2563): NOT RUN (product-answered:authorization.review). Supports \[lifecycle recovery\](#lifecycle-recovery), and gives a recovery token no read access and no refresh token.
  - [D3-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2688): NOT RUN (product-answered:authorization.review). The recovery token authenticates queries and writes for the approved grants only, introspects \`active: false\`, and is rejected by the RS.
  - [D3-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2688): NOT RUN (product-answered:authorization.review). Its token response is not a positive assessment.
- **Report a suite problem: 4.7-24.**
  - [4.7-24](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L455): ERROR (suite-error). No widening. Evidence MUST NOT reveal anything outside the effective projection.
- **Report a suite problem: 4.7-28.**
  - [4.7-28](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L459): ERROR (suite-error, control:evidenceBindingFixture). Delivery. A resource server MUST NOT deliver an evidence item unless all of these conditions are true:
- **Report a suite problem: 7-1390-10.**
  - [7-1390-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1390): ERROR (suite-error). Like \`subject.id\`, it is pairwise for the grant's client (see \[Pairwise identifiers\](#pairwise-identifiers)).
- **Report a suite problem: 7-1390-4.**
  - [7-1390-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1390): ERROR (suite-error, control:owner-page.control). Present only when representatives approved on the subject's behalf.
- **Report a suite problem: 7-1822-0.**
  - [7-1822-0](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1822): ERROR (suite-error). Once the AS shows the owner a time by which processing stops, no processing authority it returned before or returns after may permit processing past that time.
- **Report a suite problem: 7.23-2.**
  - [7.23-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1814): ERROR (suite-error). The AS MUST NOT declare that its mechanism detects a path on which it does not fail closed.
- **Report a suite problem: 7.23-22b.**
  - [7.23-22b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1826): ERROR (suite-error). While its history is unavailable, the AS MUST still accept an owner's revocation, disposition, or erasure request, and MUST NOT reject one for that reason.
- **Report a suite problem: 7.23-23b.**
  - [7.23-23b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1826): ERROR (suite-error). It MUST record each such request durably before it acknowledges it, and MUST apply each to the history before any answer for the affected grant once the history is re-established.
- **Report a suite problem: 7.23-30.**
  - [7.23-30](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1828): ERROR (suite-error). It MUST describe the durability it actually provides, including its restore mechanism, the disk and host losses it does not survive, and the restore and rollback paths its mechanism does not detect.
- **Report a suite problem: 7.23-31.**
  - [7.23-31](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1828): ERROR (suite-error). It MUST state that a rollback it does not detect, such as a revert of a virtual-machine snapshot, can revive revoked grants and lose recorded deletions, unless the deployment declares a mechanism that detects it.
- **Report a suite problem: 7.23-32.**
  - [7.23-32](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1828): ERROR (suite-error). It MUST also state that such a rollback can revive consumed \`single\_use\` grants, redeemed authorization codes, and superseded refresh tokens.
- **Report a suite problem: 7.23-36b.**
  - [7.23-36b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L1829): ERROR (suite-error). It MAY compact resolved history to minimal terminal records, but MUST preserve the facts needed to prevent a restore, replay, or later issuance from reviving ended authority or cancelling erasure.
- **Report a suite problem: 8.3-16.**
  - [8.3-16](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2012): ERROR (suite-error). The RS MUST NOT derive the set from a current declaration, a retained declaration outside the resolved context, stored record contents, primary keys, or another grant.
- **Report a suite problem: 8.L2000b.**
  - [8.L2000b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2000): ERROR (suite-error). Omitted when the token has no expiration.
- **Report a suite problem: 8.L2222a.**
  - [8.L2222a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2222): ERROR (suite-error). Client-token records requests MUST reject \`view\`; clients use explicit \`fields\` or the field projection already frozen into the grant.
- **Report a suite problem: 8.L2223e.**
  - [8.L2223e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2223): ERROR (suite-error). For an owner token, schema-required fields are included under the current-capability read rules.
- **Report a suite problem: 8.L2234a.**
  - [8.L2234a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2234): ERROR (suite-error). Client-token requests that contain any exact or range \`filter\[...\]\` parameter MUST be rejected with HTTP 400 \`invalid\_request\` before the RS consults current SourceDeclaration or serving metadata.
- **Report a suite problem: 8.L2259a.**
  - [8.L2259a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2259): ERROR (suite-error). Expansion: A client-token expansion request is rejected with 400 \`invalid\_request\` before declaration lookup.
- **Report a suite problem: 8.L2334c.**
  - [8.L2334c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2334): ERROR (suite-error). Owner-token current-capability reads support \`expand\[\]\`; client-token requests reject it in v0.1 before declaration lookup.
- **Report a suite problem: 8.L2374a.**
  - [8.L2374a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2374): ERROR (suite-error). \`Cache-Control: no-store\`
- **Report a suite problem: 8.L2416a.**
  - [8.L2416a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2416): ERROR (suite-error). Owner-token current-capability read requests a field absent from the current stream schema.
- **Report a suite problem: 8.L2498c.**
  - [8.L2498c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2498): ERROR (suite-error). An incompatible HTTP contract MUST have a distinct identifier and MUST NOT be served as \`0.1\`.
- **Report a suite problem: AS-11a.**
  - [AS-11a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2524): ERROR (suite-error). Validates stream/field/view/resource-id shape at grant issuance.
- **Report a suite problem: AS-11c.**
  - [AS-11c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2524): ERROR (suite-error). Rejects \`resources\` entries that are not canonical under Section 4 and does not percent-decode JSON \`resources\` values.
- **Report a suite problem: AS-26.**
  - [AS-26](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2542): ERROR (suite-error). Ends one grant among several that share a credential without revoking that credential or ending the other grants.
- **Report a suite problem: AS-27a.**
  - [AS-27a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2543): ERROR (suite-error). Rejects a declaration that names an ineligible \`consent\_time\_field\` or a non-boolean \`consent\_time\_content\_may\_exceed\`.
- **Report a suite problem: AS-28a.**
  - [AS-28a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2544): ERROR (suite-error). For each time-bounded stream, renders the exact bounds with their inclusive and exclusive meaning and the declared meaning of the field.
- **Report a suite problem: AS-28c.**
  - [AS-28c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2544): ERROR (suite-error). Discloses that matched records can contain data from outside the bounds when the stream declares \`consent\_time\_content\_may\_exceed: true\`.
- **Report a suite problem: AS-28d.**
  - [AS-28d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2544): ERROR (suite-error). For a \`continuous\` grant, discloses that the client can see records leave the window.
- **Report a suite problem: AS-2a.**
  - [AS-2a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2515): ERROR (suite-error). Validates public request structure and owner-independent capabilities, rejecting public invalidity with \`invalid\_authorization\_details\`.
- **Report a suite problem: AS-2b.**
  - [AS-2b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2515): ERROR (suite-error). Resolves selections against one retained SourceDeclaration snapshot.
- **Report a suite problem: AS-44a.**
  - [AS-44a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2560): ERROR (suite-error). Meets \[Lifecycle durability\](#lifecycle-durability): records terminal events before acknowledging them, in a history that no restore or failover through a path its mechanism detects can make an enforcement point treat as current while it omits an acknowledged terminal event.
- **Report a suite problem: AS-44b.**
  - [AS-44b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2560): ERROR (suite-error). Records the other events that section lists before a response discloses or relies on them, and never reuses a \`grant\_id\` or \`instruction\_id\`.
- **Report a suite problem: AS-44d.**
  - [AS-44d](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2560): ERROR (suite-error). This holds except after a restore or rollback path that it discloses as undetected.
- **Report a suite problem: AS-44e.**
  - [AS-44e](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2560): ERROR (suite-error). After restore or failover, treats a history as current only when its declared mechanism establishes that the history includes every acknowledged terminal event, and otherwise fails closed.
- **Report a suite problem: AS-44g.**
  - [AS-44g](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2560): ERROR (suite-error). While its history is unavailable, accepts, records, and later applies owner revocations, dispositions, and erasure requests.
- **Report a suite problem: AS-44h.**
  - [AS-44h](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2560): ERROR (suite-error). For an action affecting several grants, records a result per grant and reports the action complete only when every requested ending and disposition is recorded.
- **Report a suite problem: AS-51a.**
  - [AS-51a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2567): ERROR (suite-error). Freezes each stream's schema-required consent floor from the retained declaration into \`required\_fields\` before issuance.
- **Report a suite problem: AS-51b.**
  - [AS-51b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2567): ERROR (suite-error). Includes the set in reviewed decision evidence, the client-visible grant, and the grant returned through introspection.
- **Report a suite problem: AS-5a.**
  - [AS-5a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2518): ERROR (suite-error). Produces a binding-neutral Source validation failure when a Core \`data-access\` detail contains both or neither of \`streams\` and \`selection\_preset\`.
- **Report a suite problem: D1-1.**
  - [D1-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2685): ERROR (suite-error). No positive assessment, active introspection result, or token contradicts the acknowledged instruction.
- **Report a suite problem: D1-2.**
  - [D1-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2685): ERROR (suite-error). The lifecycle operation returns \`temporarily\_unavailable\` rather than a stale positive answer.
- **Report a suite problem: D1-4.**
  - [D1-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2685): ERROR (suite-error). Queried after the originally scheduled time, the replica returns the authoritative effective instruction or \`temporarily\_unavailable\`, never the old \`effective\_at\` or \`stop\_use\_by\`.
- **Report a suite problem: D1a-1.**
  - [D1a-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2686): ERROR (suite-error). A refresh exchange, an authorization-code or device-code exchange, and re-delivery of a minted token all fail for G.
- **Report a suite problem: D1a-2.**
  - [D1a-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2686): ERROR (suite-error). A direct package fan-out sub-call also fails for G.
- **Report a suite problem: D1a-3.**
  - [D1a-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2686): ERROR (suite-error). A lifecycle write authenticated by a token revived solely by the restore fails.
- **Report a suite problem: D1a-4.**
  - [D1a-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2686): ERROR (suite-error). Introspection returns no active result for G.
- **Report a suite problem: D1a-6.**
  - [D1a-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2686): ERROR (suite-error). The restore MUST NOT restart either limit.
- **Report a suite problem: D1a-8.**
  - [D1a-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2686): ERROR (suite-error). In a variant, the restore runs through a declared path, and the backup predates redemption of an authorization code and consumption of a \`single\_use\` grant: the code is not redeemed again, and the grant opens no second read window.
- **Report a suite problem: D4-1.**
  - [D4-1](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2689): ERROR (suite-error). Except in the fourth variant, the AS treats the history as not current under its declared mechanism.
- **Report a suite problem: D4-10.**
  - [D4-10](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2689): ERROR (suite-error). This outcome passes only because the AS does not declare the path as detected; the test requires no outside witness.
- **Report a suite problem: D4-2.**
  - [D4-2](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2689): ERROR (suite-error). Its durability statement matches the failure domains the test exercises.
- **Report a suite problem: D4-3.**
  - [D4-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2689): ERROR (suite-error). It issues no token, active introspection result, processing authority, or positive assessment for any grant whose history it cannot establish; lifecycle queries get HTTP 503 \`temporarily\_unavailable\` with \`Retry-After\`.
- **Report a suite problem: D4-4.**
  - [D4-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2689): ERROR (suite-error). It accepts the owner's revocation, shows it as pending, and applies it before any answer for G once the history is re-established.
- **Report a suite problem: D4-6.**
  - [D4-6](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2689): ERROR (suite-error). In the second variant, every enabled enforcement point detects the suffix gap and fails closed.
- **Report a suite problem: D4-7.**
  - [D4-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2689): ERROR (suite-error). Failure to advance the evidence prevents acknowledgement of E.
- **Report a suite problem: D4-8.**
  - [D4-8](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2689): ERROR (suite-error). In the third variant, the AS detects the possible rollback and fails closed: it returns no positive assessment and no live credential for E's grant.
- **Report a suite problem: D4-9.**
  - [D4-9](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2689): ERROR (suite-error). In the fourth variant, the AS's durability statement names that path as undetected and states what it can revive.
- **Report a suite problem: P4-3.**
  - [P4-3](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2670): ERROR (suite-error). With a reported owner-choice time, the AS records that time as receipt despite delayed request delivery.
- **Report a suite problem: P4-4.**
  - [P4-4](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2670): ERROR (suite-error). Without it, the AS records no receipt-based date and shows no deletion date.
- **Report a suite problem: RS-15b.**
  - [RS-15b](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2594): ERROR (suite-error). MUST NOT include current view, relationship, filter, expansion, or aggregation capability unless that capability is explicitly part of a future frozen grant vocabulary, and MUST NOT surface a source-declaration change made after grant issuance.
- **Report a suite problem: RS-15c.**
  - [RS-15c](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2594): ERROR (suite-error). MUST NOT include current view, relationship, filter, expansion, or aggregation capability unless that capability is explicitly part of a future frozen grant vocabulary, and MUST NOT surface a source-declaration change made after grant issuance.
- **Report a suite problem: RS-9a-lookup-order.**
  - [RS-9a-lookup-order](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2587): ERROR (suite-error). Rejects client-token exact and range \`filter\[...\]\` parameters with 400 \`invalid\_request\` before consulting current declaration metadata; owner-token current-capability reads MAY retain declared filter behavior.
- **Report a suite problem: S10-revocation-15.**
  - [S10-revocation-15](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2781): ERROR (suite-error). Absence of that time MUST NOT make the AS record request arrival as first receipt.
- **Report a suite problem: S10-revocation-19.**
  - [S10-revocation-19](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2783): ERROR (suite-error). It MUST NOT authorize a new scope, disposition, or report with that credential.
- **Report a suite problem: S10-revocation-7.**
  - [S10-revocation-7](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2777): ERROR (suite-error). It MUST NOT revoke the shared credential or end the other grants.

### Warnings (non-blocking)

- **Review this warning: should-departure.**
  - [8.L2052a](https://github.com/PDP-Connect/pdpp/blob/2553c73117642b8038fbe9807e65ac327763d87c/spec-core.md#L2052): WARNING (should-departure). \`resource\_name\` is RFC 9728's own member for a human-readable resource name, not a PDPP extension; a resource server SHOULD publish it because a consent surface has no other name to display for the resource.

# Conformance report: sha256:50ad51e34cf65fa86a4211367ab2a44de36831fd5c56d1f505a7453a48e9fbda

Suite: pdpp-conformance-suite v0.2.0 (SHA-256 d3e37c09b4aafd680c73c4b4140a271c76d8122cc6671f53f428b54c313a9405)
Spec: PDPP Core v0.1.0 locked text (27 October 2026), Section 9 (packages/conformance-suite/spec/spec-core.md)
Spec SHA-256: 176e0a2c1fd6a0e8cd5d13185d11172bb2ed315de256b8bf06505ef9b8bd6297
Clause inventory: spec revision v0.1 (the adopted draft)
Target ID, version and endpoint digests: sha256:50ad51e34cf65fa86a4211367ab2a44de36831fd5c56d1f505a7453a48e9fbda, sha256:c1aced837ae7848fe626159c5247d2ad7502447d164bb90dd610c3b6e5cb28ac, sha256:149b79b2f40c0612e764e93f9a8f7caa5dc6355bc86a224bd78befe48c027b37 (roles: resource-server, authorization-server)
Target deployment and adapter fixture identity: unpinned
Run: started 2026-12-09T15:58:33.932Z, finished 2026-12-09T15:59:20.346Z

Technical result: failed MUST finding

## Coverage

Coverage (tested/applicable): 9/89 (10.1%)
Passed/tested: 3/9
Failed: 6

A pass count alone does not describe this run. Read coverage first: a suite that tested a third of applicable requirements and passed all of them is not equivalent to a complete run.

Clause coverage at v0.1: 649/722 MUST-level clauses have at least one case (89.9%), and 23 roll up to pass, out of 792 clauses in force at this revision. The report names sampled passes and the cases that support them.

Requirement coverage counts Section 9 items, which are one-line summaries; clause coverage counts the normative sentences behind them. The second is always the harder number, and changing the spec revision changes its denominator.

10 MUST-level clauses have a check in the separate Source declaration runner. This Core run did not execute those checks.

## Disclaimer

This report records technical evidence for the named target and scope. Status decisions follow the process in GOVERNANCE.md Section 5.

## Legend

| Marker | Meaning |
| --- | --- |
| `PASS` | A pass means every tested example passed. A sampled pass names its examples under Tested on. |
| `WARNING` | The target met every MUST the case checks, but did not follow a SHOULD-level recommendation. Not a conformance failure and never blocks a claim; see Warnings below. |
| `FAIL` | The target demonstrated a violation. |
| `INCONCLUSIVE` | The case ran and could not decide. Run it again. |
| `NOT RUN` | The case needs a control, an input or a fixture the run lacks, or another requirement's duty it depends on was violated. The reason code names which. |
| `ERROR` | The case, the adapter or the suite broke before a verdict. The reason code says whose. |
| `NOT APPLICABLE` | The Core condition that triggers the duty is absent, shown by evidence such as a role manifest or verified metadata. A capability declaration alone never produces it. |
| `UNCOVERED` | No case in this suite release decides this item. It is a fact about the suite release, not a verdict on the target, and it is never a pass. |

“Testing cannot guarantee conformance to a specification since it detects errors rather than their absence.” [ISO/IEC 9646-1 / ITU-T X.290](https://www.itu.int/rec/dologin_pub.asp?lang=e&id=T-REC-X.290-199504-I%21%21PDF-E&type=items)

## Coverage by role

| Role | Total | Applicable | Pass | Warning | Fail | Inconclusive | Not run | Error | Uncovered | Not applicable |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| resource-server | 33 | 33 | 2 | 0 | 3 | 0 | 24 | 4 | 0 | 0 |
| authorization-server | 57 | 56 | 1 | 0 | 3 | 3 | 49 | 0 | 0 | 1 |

## Records

The same result per Core record as `assessment.json`.

| Selected | Pass | Warning | Fail | Inconclusive | Not run | Error | Not applicable | Uncovered |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1175 | 223 | 1 | 2 | 48 | 835 | 66 | 383 | 71 |

### Full record ledger

| Core record | Verdict or state | Reason or basis | Evidence mode |
| --- | --- | --- | --- |
| 3.0-3 | UNCOVERED | permission | — |
| 3.0-1 | NOT RUN | input:capability:live-passthrough | observed |
| 3.0-2a | NOT APPLICABLE | role:client | — |
| 3.0-2b | NOT APPLICABLE | role:client | — |
| 4.2-1a | NOT RUN | fixture:completed-observation | observed |
| 4.2-1b | NOT RUN | fixture:completed-observation | observed |
| 4.2-2a | NOT APPLICABLE | role:collection-runtime | — |
| 4.2-2b | NOT APPLICABLE | role:collection-runtime | — |
| 4.2-3 | NOT RUN | control:submitDeclarationDocument | observed |
| 4.2-4 | NOT RUN | control:seed | observed |
| 4.3-1 | PASS | — | observed |
| 4.3-2 | NOT RUN | control:seed, control:seed, control:sparseProjectionFixture | observed |
| 4.3-3 | PASS | — | observed |
| 4.3-4 | NOT APPLICABLE | role:client | — |
| 4.3-5 | NOT RUN | control:owner-review | observed |
| 4.3-6a | NOT RUN | control:owner-decision.page | observed |
| 4.3-6b | NOT RUN | control:owner-decision.page | observed |
| 4.3-7 | NOT RUN | control:declare | observed |
| 4.3-8 | NOT RUN | control:declare | observed |
| 4.4-1 | PASS | — | observed |
| 4.4-2 | NOT RUN | control:sparseProjectionFixture | observed |
| 4.4-3 | PASS | — | observed |
| 4.4-4 | NOT RUN | fixture:seeded-streams, control:seed, fixture:disposable-owner-records, fixture:completed-observation, fixture:completed-observation, fixture:completed-observation | observed |
| 4.4-5 | NOT RUN | fixture:completed-observation, control:seed, fixture:completed-observation, fixture:completed-observation | observed |
| 4.4-6 | NOT RUN | fixture:completed-observation, fixture:completed-observation, control:clock | observed |
| 4.4-7 | NOT RUN | control:clock | observed |
| 4.4-8 | NOT APPLICABLE | role:client | — |
| 4.4-9 | NOT APPLICABLE | role:client | — |
| 4.4-10 | UNCOVERED | permission | — |
| 4.4-11 | NOT RUN | control:expireSyncCursor | observed |
| 4.4-12 | NOT APPLICABLE | role:client | — |
| 4.4-13 | NOT APPLICABLE | role:client | — |
| 4.4-14 | PASS | — | observed |
| 4.4-15 | PASS | — | observed |
| 4.6-1a | NOT APPLICABLE | role:collection-runtime | — |
| 4.6-1b | NOT APPLICABLE | role:collection-runtime | — |
| 4.6-2 | NOT APPLICABLE | role:collection-runtime | — |
| 4.6-3 | NOT RUN | input:source-declaration | observed |
| 4.6-4 | NOT RUN | input:source-declaration | observed |
| 4.6-5a | NOT APPLICABLE | role:collection-runtime | — |
| 4.6-5b | PASS | — | observed |
| 4.6-6 | NOT RUN | control:seed | observed |
| 4.6-7a | PASS | — | observed |
| 4.6-7b | NOT RUN | control:resources.submitRecord | observed |
| 4.6-8 | NOT RUN | control:declare | observed |
| 4.6-9a | NOT APPLICABLE | role:collection-runtime | — |
| 4.6-9b | NOT RUN | control:resources.submitRecord | observed |
| 4.6-10 | PASS | — | observed |
| 4.6-11 | NOT APPLICABLE | role:client | — |
| 4.6-14 | NOT APPLICABLE | role:profile-publisher | — |
| 4.6-12 | NOT RUN | control:seed | observed |
| 4.6-13 | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-1 | UNCOVERED | permission | — |
| 4.7-2 | NOT RUN | fixture:evidence-record | observed |
| 4.7-3 | NOT RUN | control:evidenceBindingFixture | observed |
| 4.7-4 | NOT RUN | fixture:evidence-record | observed |
| 4.7-5 | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-6 | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-7 | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-32 | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-8a | NOT RUN | fixture:independently-observed-evidence-type-inventory | observed |
| 4.7-8b | NOT RUN | fixture:independently-observed-evidence-type-inventory | observed |
| 4.7-9 | NOT APPLICABLE | role:client | — |
| 4.7-10 | NOT APPLICABLE | role:client | — |
| 4.7-33 | NOT APPLICABLE | role:client | — |
| 4.7-11 | NOT RUN | fixture:evidence-record | observed |
| 4.7-12 | NOT APPLICABLE | role:client | — |
| 4.7-13 | NOT RUN | control:seed, control:sparseProjectionFixture | observed |
| 4.7-14a | PASS | — | observed |
| 4.7-14b | NOT RUN | control:resources.introspection | observed |
| 4.7-14c | PASS | — | observed |
| 4.7-15 | NOT RUN | control:seed | observed |
| 4.7-16 | PASS | — | observed |
| 4.7-17a | PASS | — | observed |
| 4.7-17b | PASS | — | observed |
| 4.7-18 | PASS | — | observed |
| 4.7-19 | NOT RUN | control:seed, control:sparseProjectionFixture | observed |
| 4.7-20 | PASS | — | observed |
| 4.7-21 | NOT RUN | control:seed, control:sparseProjectionFixture | observed |
| 4.7-22 | NOT RUN | control:sparseProjectionFixture | observed |
| 4.7-23 | NOT RUN | fixture:completed-observation, fixture:completed-observation | observed |
| 4.7-24 | ERROR | suite-error | observed |
| 4.7-25 | NOT RUN | input:capability:evidence-profiles | observed |
| 4.7-26 | NOT RUN | input:capability:evidence-profiles | observed |
| 4.7-27 | NOT RUN | input:capability:evidence-profiles | observed |
| 4.7-28 | ERROR | suite-error, control:evidenceBindingFixture | observed |
| 4.7-28.1 | NOT RUN | fixture:independently-prepared-evidence-item-positive | observed |
| 4.7-34 | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-35 | NOT APPLICABLE | role:client | — |
| 4.7-28.2a | NOT RUN | fixture:independently-prepared-evidence-item-positive | observed |
| 4.7-28.2b | NOT RUN | fixture:independently-prepared-evidence-item-positive | observed |
| 4.7-28.3 | NOT RUN | fixture:independently-prepared-evidence-item-positive | observed |
| 4.7-28.4 | NOT RUN | fixture:independently-prepared-evidence-item-positive | observed |
| 4.7-29a | NOT RUN | fixture:independently-observed-evidence-type-inventory | observed |
| 4.7-29b | NOT RUN | fixture:evidence-profile | observed |
| 4.7-30a | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-30b | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-30c | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-30d | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-30e | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-30f | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-30g | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-30h | NOT APPLICABLE | role:profile-publisher | — |
| 4.7-31 | NOT APPLICABLE | role:client | — |
| 4.8-1 | NOT RUN | input:platformFieldNames | observed |
| 4.10-1 | PASS | — | observed |
| 4.11-1 | NOT RUN | control:seed, control:seed | observed |
| 4.11-2 | NOT RUN | control:identities | observed |
| 4.11-3a | NOT APPLICABLE | role:client | — |
| 4.11-3b | NOT APPLICABLE | role:client | — |
| 4.11-4 | NOT RUN | control:resourceReferenceFixture | observed |
| 4.11-5 | NOT RUN | control:resourceReferenceFixture | observed |
| 4.11-6 | NOT RUN | control:resourceReferenceFixture | observed |
| 4.11-7 | NOT RUN | control:resourceReferenceFixture | observed |
| 4.11-8 | NOT RUN | control:resourceReferenceFixture | observed |
| 4.11-9 | NOT RUN | control:seed | observed |
| 5.3-1 | NOT RUN | input:statement-list | attested |
| 5.3-1-mn | NOT RUN | input:statement-list | attested |
| 5.3-2 | NOT RUN | input:source-declaration | observed |
| 5.3-3 | NOT RUN | input:source-declaration | observed |
| 5.3-4 | NOT RUN | product-answered:authorization.review | observed |
| 5.3-5 | NOT RUN | input:source-declaration | observed |
| 5.3-6 | NOT RUN | control:submitDeclarationDocument | observed |
| 5.3-7 | NOT RUN | control:controls.declareFieldsOnlySelection | observed |
| 5.R798-1 | NOT RUN | input:source-declaration | observed |
| 5.R798-2 | NOT RUN | control:declarations.ack | observed |
| 5.R798-3 | NOT RUN | input:source-declaration | observed |
| 5.R798-4 | NOT RUN | input:source-declaration | observed |
| 5.3-9 | NOT RUN | control:submitDeclarationDocument | observed |
| 5.3-10 | NOT RUN | input:statement-list | attested |
| 5.4-1 | NOT RUN | input:source-declaration | observed |
| 5.4-2 | NOT RUN | input:statement-list | attested |
| 5.4-3 | NOT RUN | input:statement-list | attested |
| 5.4-4 | NOT RUN | control:submitDeclarationDocument | observed |
| 5.4-4-sd | NOT RUN | input:source-declaration | observed |
| 5.4-5 | NOT APPLICABLE | role:client | — |
| 5.5-1 | NOT RUN | input:source-declaration | observed |
| 5.5-2 | NOT RUN | input:source-declaration | observed |
| 5.5-3 | NOT RUN | input:source-declaration | observed |
| 5.5-4 | NOT APPLICABLE | role:declaration-publisher | — |
| 5.L856-1 | NOT RUN | input:source-declaration | observed |
| 5.5-5 | NOT RUN | control:declare | observed |
| 5.5-6 | NOT RUN | input:source-declaration | observed |
| 5.5-7 | NOT RUN | control:submitDeclarationDocument | observed |
| 5.R858-4 | UNCOVERED | permission | — |
| 5.R868-1 | NOT RUN | input:statement-list | attested |
| 5.R875-1 | NOT RUN | input:source-declaration | observed |
| 5.R875-2 | NOT RUN | input:source-declaration | observed |
| 5.6-3 | NOT RUN | control:submitDeclarationDocument, rerun | observed |
| 5.6-4 | NOT RUN | input:source-declaration | observed |
| 5.6-5 | NOT RUN | control:declare | observed |
| 5.6-6 | NOT RUN | control:declare | observed |
| 5.L877-1 | NOT RUN | input:statement-list | attested |
| 5.R879-1 | FAIL | violation | observed |
| 5.R879-2 | UNCOVERED | permission | — |
| 5.6-8 | NOT RUN | control:declare | observed |
| 5.6-9 | NOT RUN | control:declare | observed |
| 5.6-10 | NOT RUN | control:declare | observed |
| 5.6-11 | NOT RUN | control:declare | observed |
| 5.6-12 | NOT RUN | control:declare | observed |
| 5.6-13 | NOT RUN | control:controls.declareNullableConsentTime | observed |
| 5.8-1 | NOT RUN | input:source-declaration | observed |
| 5.8-2 | NOT RUN | input:capability:AS-12/view-within-declared-schema | observed |
| 5.8-4 | NOT RUN | input:capability:AS-13/unrecognized-view-uri-treated-as-opaque | observed |
| 5.8-4-rs | NOT RUN | fixture:completed-observation | observed |
| 5.8-4-cl | NOT APPLICABLE | role:client | — |
| 5.10-1 | NOT APPLICABLE | role:client | — |
| 5.R936-1 | NOT RUN | input:source-declaration | observed |
| 5.R936-2 | NOT RUN | control:declarations.protected-resource | observed |
| 5.10-3 | NOT RUN | input:statement-list | attested |
| 5.10-4 | NOT RUN | control:declarations.ack | observed |
| 5.10-4-mn | NOT RUN | control:declarations.ack | observed |
| 5.R942-1 | NOT RUN | control:declarations.read | observed |
| 5.R942-2 | NOT RUN | control:declarations.read | observed |
| 5.R942-3a | NOT RUN | control:declarations.read | observed |
| 5.R942-3b | NOT RUN | control:declarations.read | observed |
| 5.R944-1 | NOT RUN | control:declarations.read | observed |
| 5.R944-2 | NOT RUN | control:declarations.read | observed |
| 5.10-7 | NOT RUN | control:selectionFixture.renderInert | observed |
| 5.10-8 | PASS | — | observed |
| 5.10-9 | NOT RUN | input:capability:AS-13/view-evolution-does-not-widen-an-issued-grant, fixture:local-equivalent-capture, control:declare | observed |
| 5.10-9-rs | NOT RUN | control:resources.publishTimeRevision | observed |
| 6.0-1 | INCONCLUSIVE | rerun | observed |
| 6.1-1 | NOT RUN | input:statement-list | attested |
| 6.R1023-1 | NOT RUN | control:hostedClients | observed |
| 6.R1023-2 | UNCOVERED | permission | — |
| 6.1-4 | NOT RUN | control:offerUrlHostedClientIdentity | observed |
| 6.R1029-1 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.R1030-1 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.R1030-2 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.1-7 | NOT RUN | input:statement-list | attested |
| 6.1-8 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.R1032-1 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.L1032-1-m | NOT RUN | input:statement-list | attested |
| 6.L1032-1 | NOT RUN | input:statement-list | attested |
| 6.R1033-1 | UNCOVERED | permission | — |
| 6.R1033-1-m | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.R1033-2 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.R1034-1 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.R1034-2 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.L1034-1 | NOT RUN | input:statement-list | attested |
| 6.1-12 | NOT RUN | input:statement-list | attested |
| 6.2-1 | UNCOVERED | permission | — |
| 6.R1041-1 | NOT RUN | control:publicRegistrationInventory | observed |
| 6.R1051-1 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.R1051-2 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.R1053-1 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.R1053-2 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.R1057-1 | NOT RUN | control:owner-page.control | observed |
| 6.R1057-2 | NOT APPLICABLE | role:client | — |
| 6.R1069-1 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.R1069-2 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 6.5-1 | NOT RUN | control:renderLocalizedConsent | observed |
| 6.5-2 | NOT RUN | input:capability:ui-locales | observed |
| 6.R1077-1 | NOT RUN | control:owner-page.control | observed |
| 6.R1079-1 | NOT RUN | control:owner-page.control | observed |
| 6.R1080-1 | NOT RUN | control:owner-page.control | observed |
| 6.R1081-1 | NOT RUN | control:owner-page.control | observed |
| 6.5-4 | NOT RUN | control:owner-page.control | observed |
| 6.5-5 | NOT RUN | control:controls.setClientIdentityNames, control:owner-page.control | observed |
| 6.L1090-1-sn | NOT APPLICABLE | role:client | — |
| 6.L1090-2 | NOT APPLICABLE | role:client | — |
| 6.6-1-y | NOT APPLICABLE | role:client | — |
| 6.6-1 | NOT APPLICABLE | role:client | — |
| 6.R1090-4 | PASS | — | observed |
| 6.R1090-5a | PASS | — | observed |
| 6.R1090-5b | PASS | — | observed |
| 6.R1090-6 | PASS | — | observed |
| 6.L1091-1 | NOT APPLICABLE | role:client | — |
| 6.L1091-1-m | NOT APPLICABLE | role:client | — |
| 6.R1091-2 | PASS | — | observed |
| 6.R1091-3 | UNCOVERED | permission | — |
| 6.6-4 | NOT APPLICABLE | role:client | — |
| 6.6-5 | PASS | — | observed |
| 6.6-6 | PASS | — | observed |
| 6.7-2 | NOT RUN | control:submitDeclarationDocument | observed |
| 6.7-3 | NOT RUN | input:capability:provenance-policy | observed |
| 6.7-4 | NOT APPLICABLE | role:client | — |
| 6.7-4-y | NOT APPLICABLE | role:client | — |
| 6.R1112-4 | NOT APPLICABLE | role:profile-publisher | — |
| 6.7-5 | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-1 | PASS | — | observed |
| 6.8-2 | PASS | — | observed |
| 6.8-3 | NOT RUN | input:statement-list | attested |
| 6.8-4 | NOT APPLICABLE | role:client | — |
| 6.8-5 | NOT APPLICABLE | role:registry-maintainer | — |
| 6.8-6 | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-7 | NOT APPLICABLE | role:profile-publisher | — |
| 6.R1146-4 | UNCOVERED | permission | — |
| 6.8-8 | NOT APPLICABLE | role:registry-maintainer | — |
| 6.8-9 | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-10 | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-11 | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-12a | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-12b | NOT APPLICABLE | role:client | — |
| 6.8-13 | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-14 | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-15 | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-16 | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-17 | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-18 | NOT APPLICABLE | role:profile-publisher | — |
| 6.8-19 | NOT APPLICABLE | role:client | — |
| 6.8-20 | NOT RUN | control:lifecycleDeployment | observed |
| 6.8-21 | NOT RUN | control:lifecycleDeployment | observed |
| 6.8-22 | NOT RUN | control:lifecycleDeployment | observed |
| 6.8-22-mn | NOT APPLICABLE | capability:core-1154 | — |
| 6.8-23 | NOT RUN | control:lifecycleDeployment | observed |
| 6.8-24a | NOT RUN | fixture:ordinary-purpose-grant | observed |
| 6.8-24b | NOT RUN | fixture:ordinary-purpose-grant | observed |
| 6.8-25 | NOT RUN | control:lifecycleDeployment | observed |
| 6.L1156-1 | NOT RUN | control:lifecycleDeployment | observed |
| 6.9-1 | NOT APPLICABLE | role:client | — |
| 6.9-2 | NOT RUN | control:lifecycleDeployment | observed |
| 6.9-3 | NOT APPLICABLE | role:client | — |
| 6.R1164-4 | UNCOVERED | permission | — |
| 6.9-4 | NOT APPLICABLE | role:client | — |
| 6.9-5 | NOT APPLICABLE | role:client | — |
| 6.9-6 | NOT RUN | input:statement-list | attested |
| 6.9-6-rs | NOT RUN | input:statement-list | attested |
| 6.9-7 | PASS | — | observed |
| 6.9-7-mn | PASS | — | observed |
| 6.10-1 | NOT APPLICABLE | role:client | — |
| 6.10-2 | NOT RUN | control:lifecycleDeployment | observed |
| 6.10-3 | NOT RUN | control:lifecycleDeployment | observed |
| 6.10-4 | NOT RUN | control:lifecycleDeployment | observed |
| 6.10-5 | NOT RUN | control:lifecycleDeployment | observed |
| 6.10-6 | NOT RUN | control:lifecycleDeployment | observed |
| 6.10-7 | NOT RUN | input:statement-list | attested |
| 6.10-8 | NOT RUN | input:statement-list | attested |
| 6.10-9 | NOT RUN | input:statement-list | attested |
| 6.10-10 | NOT RUN | input:statement-list | attested |
| 6.11-1a | NOT RUN | control:owner-decision.page | observed |
| 6.11-1b | NOT RUN | control:owner-decision.page | observed |
| 6.11-2 | NOT RUN | control:owner-decision.page | observed |
| 6.R1187-1 | INCONCLUSIVE | rerun | observed |
| 6.11-4 | PASS | — | observed |
| 6.11-5 | PASS | — | observed |
| 6.11-6 | NOT RUN | input:capability:owner-narrowing, fixture:seeded-streams | observed |
| 6.11-7 | NOT RUN | control:owner-page.control, product-answered:authorization.review | observed |
| 6.11-8 | NOT RUN | control:owner-page.control, product-answered:authorization.review | observed |
| 6.11-9 | NOT RUN | control:owner-decision.page | observed |
| 6.11-10 | NOT RUN | input:capability:owner-narrowing, fixture:seeded-streams | observed |
| 6.11-11 | NOT RUN | input:capability:owner-narrowing, fixture:seeded-streams | observed |
| 6.11-12 | NOT RUN | input:capability:owner-narrowing, fixture:seeded-streams | observed |
| 6.11-13 | NOT RUN | control:owner-page.control, product-answered:authorization.review | observed |
| 6.11-14 | NOT RUN | fixture:owner-eligibility-states | observed |
| 6.R1202-1 | NOT RUN | fixture:owner-eligibility-states | observed |
| 6.11-16 | PASS | — | observed |
| 6.11-17 | NOT RUN | fixture:owner-eligibility-states | observed |
| 6.R1202-4 | UNCOVERED | permission | — |
| 6.R1202-5 | PASS | — | observed |
| 6.R1206-1 | INCONCLUSIVE | rerun | observed |
| 6.R1206-2 | INCONCLUSIVE | rerun | observed |
| 6.R1210-1 | INCONCLUSIVE | rerun | observed |
| 6.11-21 | NOT APPLICABLE | role:client | — |
| 6.12-1 | NOT RUN | control:owner-review, input:capability:par, control:identities | observed |
| 6.12-2 | NOT RUN | input:capability:representative-approval | observed |
| 6.R1218-1 | UNCOVERED | permission | — |
| 6.12-3 | NOT RUN | control:selectionCapabilitiesArePublic | observed |
| 6.12-4 | NOT RUN | control:selectionFixture.redirectValidation | observed |
| 6.12-5 | NOT RUN | control:owner-review | observed |
| 6.12-6 | NOT RUN | control:owner-review | observed |
| 6.12-7 | NOT RUN | control:declare, control:owner-review | observed |
| 6.12-8 | NOT RUN | control:declare, control:owner-review | observed |
| 6.R1222-2 | UNCOVERED | permission | — |
| 6.12-9 | NOT RUN | input:statement-list | attested |
| 6.12-10 | NOT RUN | input:statement-list | attested |
| 6.12-11 | NOT RUN | control:selectionFixture.declarationActivity | observed |
| 6.12-12 | NOT RUN | control:declare | observed |
| 6.R1226-2 | UNCOVERED | permission | — |
| 6.12-13 | NOT RUN | control:declare | observed |
| 6.12-14 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.R1228-1 | UNCOVERED | permission | — |
| 6.12-15 | NOT RUN | control:owner-review, control:owner-review | observed |
| 6.12-16 | NOT RUN | control:owner-review | observed |
| 6.12-17 | NOT RUN | input:statement-list, control:owner-review | attested |
| 6.12-18 | NOT RUN | control:owner-review | observed |
| 6.12-19 | NOT RUN | control:owner-review | observed |
| 6.12-20 | NOT RUN | control:seed, control:owner-review | observed |
| 6.12-21 | NOT RUN | control:owner-review | observed |
| 6.12-22 | NOT RUN | input:statement-list, control:owner-review, input:capability:par, control:identities | attested |
| 6.12-23 | NOT RUN | input:capability:par | observed |
| 6.12-24 | NOT RUN | input:capability:par | observed |
| 6.12-25 | NOT APPLICABLE | capability:core-1232 | — |
| 6.12-26 | NOT RUN | control:identities | observed |
| 6.12-27 | NOT RUN | control:identities | observed |
| 6.R1234-3 | UNCOVERED | permission | — |
| 6.12-28 | NOT RUN | control:identities | observed |
| 6.12-29 | NOT RUN | control:controls.setEligibility | observed |
| 6.12-30 | NOT RUN | input:statement-list | attested |
| 6.12-31 | NOT RUN | control:controls.setEligibility | observed |
| 6.R1236-4 | UNCOVERED | permission | — |
| 6.12-32 | NOT RUN | control:owner-review | observed |
| 6.12-33 | NOT RUN | control:owner-review | observed |
| 6.12-34 | NOT RUN | input:statement-list, control:owner-review, control:owner-review | attested |
| 6.13-1 | NOT RUN | fixture:staged-wildcard-selection, fixture:declared-wildcard-fields | observed |
| 6.13-2 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.13-3 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.14-1 | NOT RUN | input:capability:owner-narrowing, rerun | observed |
| 6.14-2 | NOT RUN | control:seed, input:capability:owner-narrowing | observed |
| 6.14-3 | NOT RUN | control:seed, input:capability:owner-narrowing | observed |
| 6.R1250-2 | UNCOVERED | permission | — |
| 6.14-4 | NOT RUN | input:capability:owner-narrowing, control:seed | observed |
| 6.14-5 | NOT RUN | control:owner-decision.page | observed |
| 6.14-6 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.14-7 | NOT RUN | control:seed, input:capability:owner-narrowing | observed |
| 6.R1254-1 | UNCOVERED | permission | — |
| 6.14-8 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.14-9 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.15-1 | INCONCLUSIVE | rerun | observed |
| 6.15-2 | INCONCLUSIVE | rerun | observed |
| 6.15-3 | INCONCLUSIVE | rerun | observed |
| 6.15-4 | NOT RUN | control:owner-decision.page | observed |
| 6.15-5 | NOT RUN | control:seed, input:capability:owner-narrowing | observed |
| 6.15-6 | INCONCLUSIVE | rerun | observed |
| 6.15-7 | INCONCLUSIVE | rerun | observed |
| 6.15-8 | INCONCLUSIVE | rerun | observed |
| 6.R1262-4 | PASS | — | observed |
| 6.15-9 | INCONCLUSIVE | rerun, rerun | observed |
| 6.15-10 | NOT RUN | control:owner-decision.page | observed |
| 6.15-11 | NOT RUN | control:owner-decision.page | observed |
| 6.15-12 | NOT RUN | control:owner-decision.page | observed |
| 6.15-13 | NOT RUN | control:declare | observed |
| 6.15-14 | NOT RUN | control:seed | observed |
| 6.15-15 | NOT APPLICABLE | role:client | — |
| 6.15-16 | NOT RUN | input:capability:owner-narrowing, rerun, rerun | observed |
| 6.15-17 | NOT RUN | control:owner-review, input:capability:owner-narrowing | observed |
| 6.15-18 | NOT RUN | control:seed | observed |
| 6.16-1 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.16-2 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.16-3 | NOT RUN | control:clients | observed |
| 6.16-4 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.16-5 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.16-6 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.16-7 | NOT APPLICABLE | role:profile-publisher | — |
| 6.16-8 | NOT RUN | control:seed | observed |
| 6.R1280-2 | UNCOVERED | permission | — |
| 6.16-9 | PASS | — | observed |
| 6.16-10 | PASS | — | observed |
| 6.16-11 | NOT RUN | control:owner-page.control | observed |
| 6.16-12 | PASS | — | observed |
| 6.16-21 | NOT RUN | control:owner-page.control | observed |
| 6.16-13 | NOT RUN | control:clock | observed |
| 6.16-14 | NOT RUN | control:lifecycleDeployment | observed |
| 6.16-15 | NOT RUN | control:selectionFixture.disclosureTemplate | observed |
| 6.16-16 | NOT RUN | control:selectionFixture.disclosureTemplate | observed |
| 6.16-17 | NOT RUN | control:selectionFixture.disclosureTemplate | observed |
| 6.R1286-1 | NOT RUN | input:review:owner-review-wording | judged:maker |
| 6.R1288-1 | NOT RUN | input:review:owner-review-wording | judged:maker |
| 6.R1289-1 | NOT APPLICABLE | capability:core-1289 | — |
| 6.R1290-1 | NOT RUN | input:review:owner-review-wording | judged:maker |
| 6.R1291-1 | NOT RUN | input:review:owner-review-wording | judged:maker |
| 6.R1292-1 | NOT RUN | input:review:owner-review-wording | judged:maker |
| 6.R1293-1 | NOT RUN | input:review:owner-review-wording | judged:maker |
| 6.R1294-1 | NOT RUN | input:review:owner-review-wording | judged:maker |
| 6.R1295-1 | NOT RUN | input:review:owner-review-wording | judged:maker |
| 6.R1296-1 | NOT APPLICABLE | capability:core-1296 | — |
| 6.R1297-1 | NOT RUN | input:review:owner-review-wording | judged:maker |
| 6.R1298-1 | NOT RUN | input:review:owner-review-wording | judged:maker |
| 6.R1299-1 | PASS | — | observed |
| 6.16-19 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.16-20 | NOT RUN | input:capability:owner-narrowing | observed |
| 6.17-1 | NOT RUN | input:source-declaration | observed |
| 7.2-13 | NOT RUN | fixture:earlier-review-and-retained-consent | observed |
| 7.4-4 | NOT RUN | control:controls.setIdentifierElection | observed |
| 7.4-5 | NOT RUN | control:controls.setIdentifierElection | observed |
| 7.4-6 | NOT RUN | fixture:local-equivalent-capture | observed |
| 7.5-1a | NOT RUN | control:representativeSessions | observed |
| 7.5-1b | NOT RUN | control:representativeSessions | observed |
| 7.5-1c | NOT RUN | control:representativeSessions | observed |
| 7.5-1d | NOT RUN | control:representativeSessions | observed |
| 7.5-1e | NOT RUN | control:representativeSessions | observed |
| 7.5-1f | NOT RUN | control:representativeSessions | observed |
| 7-reconciliation-1603 | NOT APPLICABLE | role:client | — |
| 7-reconciliation-1604 | NOT APPLICABLE | role:client | — |
| 7-erasure-1637 | NOT APPLICABLE | role:client | — |
| 7-erasure-1638 | NOT APPLICABLE | role:client | — |
| 7-1333-1 | UNCOVERED | permission | — |
| 7-1333-2 | NOT APPLICABLE | role:client | — |
| 7.0-1 | INCONCLUSIVE | rerun | observed |
| 7.0-2 | INCONCLUSIVE | rerun | observed |
| 7.0-3 | NOT APPLICABLE | role:profile-publisher | — |
| 7.0-3b | NOT APPLICABLE | role:profile-publisher | — |
| 7.2-2 | NOT RUN | control:owner-page.control, product-answered:authorization.review | observed |
| 7.2-3 | NOT RUN | control:declare, input:capability:owner-narrowing | observed |
| 7.2-4 | NOT RUN | control:declare | observed |
| 7.2-5 | NOT RUN | fixture:local-equivalent-capture | observed |
| 7.2-6 | NOT RUN | control:owner-page.control | observed |
| 7.2-7 | NOT RUN | fixture:seeded-streams, input:capability:owner-narrowing, control:declare, control:clock | observed |
| 7.2-8 | NOT RUN | control:owner-page.control | observed |
| 7.2-9 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 7.2-10 | NOT RUN | control:controls.setClientIdentityNames | observed |
| 7.2-11 | NOT RUN | control:renderLocalizedConsent | observed |
| 7.2-12 | NOT RUN | control:owner-page.control | observed |
| 7.2-14 | NOT RUN | input:capability:owner-narrowing, control:renderLocalizedConsent | observed |
| 7.2-15 | NOT RUN | control:owner-page.control | observed |
| 7.2-16 | NOT RUN | fixture:bound-declaration-label | observed |
| 7.2-17 | NOT RUN | control:owner-page.control | observed |
| 7.3-1 | NOT RUN | control:owner-review, control:lifecycleDeployment, fixture:staged-wildcard-selection | observed |
| 7.3-2 | NOT RUN | control:owner-review, control:lifecycleDeployment, fixture:staged-wildcard-selection | observed |
| 7.3-3 | NOT RUN | control:owner-review, control:lifecycleDeployment | observed |
| 7.3-4 | NOT RUN | control:processingPermission | observed |
| 7.3-5 | NOT RUN | control:seed, control:owner-review | observed |
| 7.3-6 | NOT APPLICABLE | role:client | — |
| 7.3-7 | NOT APPLICABLE | role:client | — |
| 7.3-8 | NOT APPLICABLE | role:client | — |
| 7-1419-3 | NOT RUN | control:owner-page.control | observed |
| 7.3-9 | NOT RUN | control:lifecycleDeployment | observed |
| 7.3-10 | NOT RUN | control:lifecycleDeployment | observed |
| 7.3-11 | NOT APPLICABLE | role:profile-publisher | — |
| 7.3-12 | NOT RUN | control:owner-review, control:lifecycleDeployment | observed |
| 7.3-13 | NOT RUN | control:selectionFixture.resultDelivery | observed |
| 7.3-14 | NOT RUN | control:owner-review | observed |
| 7.4-1 | NOT RUN | fixture:representative-grantors | observed |
| 7.4-2 | NOT RUN | fixture:repeat-representative-grants | observed |
| 7.4-2b | NOT RUN | fixture:second-subject | observed |
| 7.4-3 | NOT RUN | input:statement-list | attested |
| 7-1433-0 | UNCOVERED | permission | — |
| 7-1433-2 | UNCOVERED | permission | — |
| 7-1435-0 | UNCOVERED | permission | — |
| 7-1469-1 | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| 7.7-2 | NOT RUN | input:capability:separated-topology, fixture:local-equivalent-capture | observed |
| 7-1477-0 | NOT RUN | control:controls.loadAuthorizationState | observed |
| 7-1477-1 | NOT RUN | control:controls.loadAuthorizationState | observed |
| 7-1477-2 | NOT RUN | control:controls.loadAuthorizationState | observed |
| 7.8-1 | NOT RUN | control:lifecycleDeployment | observed |
| 7.L1483-1 | NOT RUN | control:tokens.controls.advanceTo | observed |
| 7-1483-6 | NOT APPLICABLE | role:client | — |
| 7-1483-7 | UNCOVERED | permission | — |
| 7.8-2 | NOT APPLICABLE | role:profile-publisher | — |
| 7.8-3 | NOT RUN | control:lifecycleDeployment | observed |
| 7.8-4 | NOT RUN | control:reissueAgainstConsumedGrant | observed |
| 7-1484-4 | PASS | — | observed |
| 7-1484-4b | PASS | — | observed |
| 7.9-1 | NOT RUN | control:lifecycleDeployment | observed |
| 7.9-2 | NOT RUN | control:lifecycleDeployment | observed |
| 7.9-3 | NOT RUN | control:lifecycleDeployment | observed |
| 7.9-4 | NOT RUN | control:lifecycleDeployment | observed |
| 7.10-1 | NOT RUN | control:seed, control:seed, fixture:completed-observation | observed |
| 7.10-2 | NOT RUN | fixture:completed-observation | observed |
| 7.10-3 | NOT RUN | control:resources.openFailureProbe | observed |
| 7.12-1 | NOT RUN | control:narrowing | observed |
| 7.12-2 | NOT RUN | control:narrowing | observed |
| 7.12-3 | NOT RUN | control:narrowing | observed |
| 7-1375-5 | NOT RUN | control:owner-page.control | observed |
| 7-1376-4 | PASS | — | observed |
| 7-1378-4 | NOT RUN | control:owner-page.control | observed |
| 7-1378-5 | NOT RUN | input:statement-list | attested |
| 7-1378-6 | PASS | — | observed |
| 7-1379-4 | NOT RUN | control:owner-page.control | observed |
| 7-1379-5 | NOT RUN | control:controls.setClientIdentityNames, control:owner-page.control | observed |
| 7-1379-7 | NOT RUN | control:controls.setClientIdentityNames, control:owner-page.control | observed |
| 7-1380-4 | NOT RUN | control:owner-page.control | observed |
| 7-1381-4 | NOT RUN | control:controls.publishNextDeclaration | observed |
| 7-1381-5 | NOT RUN | control:resources.publishTimeRevision | observed |
| 7-1382-4 | UNCOVERED | no-duty | — |
| 7-1383-5 | NOT RUN | control:owner-page.control | observed |
| 7-1384-4 | NOT RUN | control:owner-page.control | observed |
| 7-1385-4 | NOT RUN | control:owner-page.control | observed |
| 7-1385-5 | NOT RUN | control:owner-page.control | observed |
| 7-1386-5 | NOT RUN | control:owner-page.control | observed |
| 7-1387-5 | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| 7-1389-5 | NOT RUN | control:owner-page.control | observed |
| 7-1390-4 | ERROR | suite-error, control:owner-page.control | observed |
| 7-1390-5 | NOT RUN | control:representativeSessions | observed |
| 7-1390-8 | NOT RUN | control:representativeSessions | observed |
| 7-1390-9 | NOT RUN | input:statement-list | attested |
| 7-1390-10 | ERROR | suite-error | observed |
| 7-1390-11 | NOT RUN | control:representativeSessions | observed |
| 7-1391-5 | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| 7-1391-6 | NOT RUN | control:owner-page.control | observed |
| 7-1391-7 | NOT RUN | control:owner-page.control | observed |
| 7.2-18 | NOT RUN | fixture:staged-wildcard-selection | observed |
| 7-1397-5 | NOT RUN | control:owner-page.control | observed |
| 7-1398-4 | NOT RUN | control:owner-page.control | observed |
| 7-1398-5 | NOT RUN | fixture:multi-source-subject | observed |
| 7-1398-6 | NOT RUN | control:resources.second-instance | observed |
| 7-1398-7 | NOT RUN | control:resources.second-instance | observed |
| 7-1399-4 | NOT RUN | control:owner-page.control | observed |
| 7-1399-5 | NOT RUN | product-answered:authorization.review | observed |
| 7-1399-6 | NOT RUN | control:owner-page.control | observed |
| 7-1400-4 | NOT RUN | product-answered:authorization.review | observed |
| 7-1400-5 | NOT RUN | product-answered:authorization.review | observed |
| 7-1400-6 | NOT RUN | control:controls.declareEmptyRequiredFloor | observed |
| 7-1401-4 | NOT RUN | product-answered:authorization.review | observed |
| 7-1401-5 | NOT RUN | control:resources.second-instance | observed |
| 7-1402-4 | PASS | — | observed |
| 7-1402-5 | PASS | — | observed |
| 7-1402-6 | PASS | — | observed |
| 7-1402-7 | PASS | — | observed |
| 7-1402-8 | PASS | — | observed |
| 7-1403-4 | INCONCLUSIVE | rerun | observed |
| 7-1403-5 | NOT RUN | fixture:two-eligible-instances | observed |
| 7-1403-6 | PASS | — | observed |
| 7.13-1 | NOT APPLICABLE | role:client | — |
| 7-1542-0 | NOT APPLICABLE | role:client | — |
| 7-1543-1 | NOT APPLICABLE | role:client | — |
| 7.13-2 | NOT APPLICABLE | role:client | — |
| 7.14-1 | NOT RUN | control:lifecycleDeployment | observed |
| 7.14-1b | NOT APPLICABLE | role:client | — |
| 7.14-2 | NOT APPLICABLE | role:client | — |
| 7.14-3 | NOT APPLICABLE | role:client | — |
| 7.14-4 | NOT APPLICABLE | role:client | — |
| 7.14-5 | NOT APPLICABLE | role:client | — |
| 7.14-6 | NOT APPLICABLE | role:client | — |
| 7.15-1 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1566-3 | UNCOVERED | permission | — |
| 7.15-2 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1569-2 | NOT APPLICABLE | role:client | — |
| 7.15-4 | NOT RUN | control:lifecycleDeployment | observed |
| 7.15-4b | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7.15-5 | NOT RUN | control:lifecycleDeployment | observed |
| 7.15-6 | NOT RUN | control:lifecycleDeployment | observed |
| 7.15-7 | NOT RUN | control:lifecycleDeployment | observed |
| 7.15-8 | NOT RUN | control:lifecycleDeployment | observed |
| 7.15-9 | NOT RUN | control:lifecycleDeployment | observed |
| 7.15-9b | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7.15-10 | NOT RUN | control:narrowing | observed |
| 7.15-11 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7.15-12 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7-1578-0 | UNCOVERED | permission | — |
| 7.15-13 | NOT RUN | control:lifecycleDeployment | observed |
| 7.15-14 | NOT RUN | control:lifecycleDeployment | observed |
| 7.15-15 | NOT RUN | control:lifecycleDeployment | observed |
| 7.15-16 | NOT RUN | control:lifecycleDeployment | observed |
| 7.15-17 | NOT RUN | control:lifecycleDeployment | observed |
| 7.15-18 | NOT RUN | control:lifecycleDeployment | observed |
| 7.16-1 | NOT APPLICABLE | role:client | — |
| 7.16-2 | NOT APPLICABLE | role:client | — |
| 7.L1582-1 | NOT APPLICABLE | role:client | — |
| 7.17-1 | NOT RUN | control:lifecycleDeployment | observed |
| 7.17-2 | NOT RUN | control:lifecycleDeployment | observed |
| 7.17-3 | NOT APPLICABLE | role:client | — |
| 7-1597-0 | NOT APPLICABLE | role:client | — |
| 7-1597-2 | NOT APPLICABLE | role:client | — |
| 7-1599-0 | NOT APPLICABLE | role:client | — |
| 7.17-6 | NOT APPLICABLE | role:client | — |
| 7.17-8 | NOT APPLICABLE | role:client | — |
| 7-1608-5 | NOT APPLICABLE | role:client | — |
| 7.L1608-1 | NOT APPLICABLE | role:client | — |
| 7-1608-8 | NOT APPLICABLE | role:client | — |
| 7-1608-9 | NOT APPLICABLE | role:client | — |
| 7.17-9 | NOT APPLICABLE | role:client | — |
| 7.18-1 | NOT RUN | control:lifecycleDeployment | observed |
| 7.18-2 | NOT RUN | control:lifecycleDeployment | observed |
| 7.18-3 | NOT APPLICABLE | role:client | — |
| 7.18-4 | NOT APPLICABLE | role:client | — |
| 7-1633-0 | NOT APPLICABLE | role:client | — |
| 7.18-6 | NOT APPLICABLE | role:client | — |
| 7.18-7 | NOT APPLICABLE | role:client | — |
| 7.18-9 | NOT APPLICABLE | role:client | — |
| 7.18-10 | NOT APPLICABLE | role:client | — |
| 7.18-11 | NOT APPLICABLE | role:client | — |
| 7-1644-0 | NOT APPLICABLE | role:client | — |
| 7.18-13 | NOT APPLICABLE | role:client | — |
| 7.18-13b | NOT APPLICABLE | role:client | — |
| 7-1646-0 | NOT APPLICABLE | role:client | — |
| 7.18-14 | NOT APPLICABLE | role:client | — |
| 7.18-15 | NOT APPLICABLE | role:client | — |
| 7.18-16 | NOT APPLICABLE | role:client | — |
| 7.18-17 | NOT APPLICABLE | role:client | — |
| 7-1648-0 | NOT APPLICABLE | role:client | — |
| 7.L1648-2 | NOT APPLICABLE | role:client | — |
| 7.18-18 | NOT APPLICABLE | role:client | — |
| 7-1650-0 | NOT APPLICABLE | capability:core-1650 | — |
| 7.18-20 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1650-2 | NOT APPLICABLE | role:client | — |
| 7.18-21 | NOT APPLICABLE | role:client | — |
| 7-1652-0 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7.18-23 | NOT RUN | control:lifecycleDeployment | observed |
| 7.18-24 | NOT RUN | control:lifecycleDeployment | observed |
| 7.18-25 | NOT RUN | control:lifecycleDeployment | observed |
| 7.18-26 | NOT RUN | control:lifecycleDeployment | observed |
| 7.18-27 | NOT RUN | control:lifecycleDeployment | observed |
| 7.18-28 | NOT APPLICABLE | capability:core-1652 | — |
| 7.18-29 | NOT RUN | control:tokens.observeOwnerErasureConfirmation | observed |
| 7.18-30 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1654-1 | UNCOVERED | permission | — |
| 7.18-31 | NOT RUN | control:lifecycleDeployment | observed |
| 7.18-32 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1658-0 | NOT APPLICABLE | role:client | — |
| 7.19-1 | NOT APPLICABLE | role:client | — |
| 7.19-2 | NOT APPLICABLE | role:client | — |
| 7.19-3 | NOT APPLICABLE | role:client | — |
| 7.19-4 | NOT APPLICABLE | role:client | — |
| 7.19-5 | NOT APPLICABLE | role:client | — |
| 7.19-6 | NOT APPLICABLE | role:client | — |
| 7.19-7 | NOT APPLICABLE | role:client | — |
| 7.20-1 | NOT APPLICABLE | role:client | — |
| 7.20-2 | NOT APPLICABLE | role:client | — |
| 7.20-3 | NOT APPLICABLE | role:client | — |
| 7.20-4 | NOT APPLICABLE | role:client | — |
| 7.20-5 | NOT APPLICABLE | role:client | — |
| 7.20-6 | NOT APPLICABLE | role:client | — |
| 7.20-7 | NOT RUN | control:lifecycleDeployment | observed |
| 7.20-8 | NOT APPLICABLE | role:client | — |
| 7.20-9 | NOT APPLICABLE | role:client | — |
| 7.21-1 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1692-0 | PASS | — | observed |
| 7-1698-3 | NOT APPLICABLE | role:client | — |
| 7.21-3 | NOT APPLICABLE | role:client | — |
| 7.21-4 | NOT APPLICABLE | role:client | — |
| 7.21-5 | NOT RUN | control:lifecycleDeployment | observed |
| 7.21-6 | PASS | — | observed |
| 7.21-7 | NOT APPLICABLE | role:client | — |
| 7-1713-4 | NOT APPLICABLE | role:client | — |
| 7.21-8 | NOT APPLICABLE | role:client | — |
| 7-1715-0 | NOT APPLICABLE | role:client | — |
| 7-1715-0b | NOT APPLICABLE | role:client | — |
| 7.21-10 | NOT RUN | control:lifecycleDeployment | observed |
| 7.21-11 | NOT RUN | control:lifecycleDeployment | observed |
| 7.21-12 | NOT APPLICABLE | role:client | — |
| 7.21-13 | NOT APPLICABLE | role:client | — |
| 7.21-14 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1716-0 | UNCOVERED | permission | — |
| 7.21-15 | NOT RUN | control:lifecycleDeployment | observed |
| 7.21-16 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1717-0 | NOT RUN | control:tokens.controls.disableLifecycleToken | observed |
| 7.21-18 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1718-0 | INCONCLUSIVE | rerun | observed |
| 7.21-20 | NOT RUN | control:lifecycleDeployment | observed |
| 7.21-21 | NOT RUN | control:lifecycleDeployment | observed |
| 7.21-21b | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7.21-22 | NOT RUN | control:lifecycleDeployment | observed |
| 7.21-23 | NOT RUN | control:lifecycleDeployment | observed |
| 7.21-24 | NOT RUN | control:lifecycleDeployment | observed |
| 7.21-25 | NOT RUN | control:lifecycleDeployment | observed |
| 7.21-26 | NOT RUN | control:lifecycleDeployment | observed |
| 7.21-27 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1804-0 | NOT APPLICABLE | role:client | — |
| 7.22-1 | INCONCLUSIVE | rerun | observed |
| 7.22-2 | NOT APPLICABLE | role:client | — |
| 7.22-2b | NOT APPLICABLE | role:client | — |
| 7.22-3 | NOT RUN | control:lifecycleDeployment | observed |
| 7.22-4 | NOT RUN | control:lifecycleDeployment | observed |
| 7.22-5 | NOT RUN | control:lifecycleDeployment | observed |
| 7.22-6 | NOT RUN | control:lifecycleDeployment | observed |
| 7.22-7 | NOT RUN | control:lifecycleDeployment | observed |
| 7.22-8 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1808-3 | UNCOVERED | permission | — |
| 7.L1808-1 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7.22-9 | NOT RUN | control:lifecycleDeployment | observed |
| 7.22-9b | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7.22-10 | NOT RUN | control:lifecycleDeployment | observed |
| 7.L1808-2 | NOT APPLICABLE | role:client | — |
| 7-1714-0 | PASS | — | observed |
| 7-1714-3 | PASS | — | observed |
| 7-1720-0 | INCONCLUSIVE | rerun | observed |
| 7-1720-1 | INCONCLUSIVE | rerun | observed |
| 7-1731-0 | INCONCLUSIVE | rerun | observed |
| 7-1731-3 | INCONCLUSIVE | rerun | observed |
| 7-1739-0 | NOT RUN | fixture:registered-confidential-client-wrong-secret | observed |
| 7-1739-1 | NOT RUN | fixture:registered-confidential-client-wrong-secret | observed |
| 7-1739-2 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7-1739-3 | NOT RUN | fixture:completed-observation | observed |
| 7-1746-2 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7-1746-3 | NOT RUN | fixture:confidential-client-ended-grant-s | observed |
| 7-1746-4 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7-1748-1 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7-1748-2 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7-1748-3 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7-1748-6 | INCONCLUSIVE | rerun | observed |
| 7-1808-0 | NOT RUN | product-answered:authorization.review | observed |
| 7-1808-11 | PASS | — | observed |
| 7.23-1 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-2 | ERROR | suite-error | observed |
| 7.23-3 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-4 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-5 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-6 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-6b | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7-1819-0 | UNCOVERED | permission | — |
| 7.23-7 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-8 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-9 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7.23-10 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-11 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1820-4 | UNCOVERED | permission | — |
| 7.23-12 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1820-6 | UNCOVERED | permission | — |
| 7.23-13 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1822-0 | ERROR | suite-error | observed |
| 7.23-14 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-14b | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7.23-15 | NOT RUN | control:lifecycleDeployment | observed |
| 7-1823-5 | UNCOVERED | permission | — |
| 7.23-16 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-16b | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| 7.23-17 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-18 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-19 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-20 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-21 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-22 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-22b | ERROR | suite-error | observed |
| 7.23-23 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-23b | ERROR | suite-error | observed |
| 7-1826-2 | UNCOVERED | permission | — |
| 7.23-24 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-25 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-26 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-27 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-28 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-29 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-30 | ERROR | suite-error | observed |
| 7.23-31 | ERROR | suite-error | observed |
| 7.23-32 | ERROR | suite-error | observed |
| 7.23-33 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-34 | NOT RUN | fixture:registered-confidential-client-tokenless-query | observed |
| 7.23-35 | NOT RUN | fixture:registered-confidential-client-tokenless-query | observed |
| 7.23-36 | NOT RUN | control:lifecycleDeployment | observed |
| 7.23-36b | ERROR | suite-error | observed |
| 7.23-37 | NOT RUN | control:lifecycleDeployment | observed |
| 7.24-2 | PASS | — | observed |
| 7.24-3 | PASS | — | observed |
| 7.24-4 | NOT APPLICABLE | role:client | — |
| 7.24-5 | NOT APPLICABLE | role:client | — |
| 7.24-6 | NOT APPLICABLE | role:client | — |
| 8.0-1 | FAIL | violation | observed |
| 8.L1957a | NOT RUN | fixture:capture | observed |
| 8.L1957b | NOT RUN | control:resources.introspection | observed |
| 8.L1958a | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| 8.L1959a | NOT RUN | control:resources.introspection | observed |
| 8.L1959b | PASS | — | observed |
| 8.L1959c | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| 8.L1960a | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| 8.L1960b | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| 8.L1961a | NOT RUN | control:resources.introspection | observed |
| 8.L1962a | PASS | — | observed |
| 8.L1963a | PASS | — | observed |
| 8.L1965a | NOT RUN | control:resources.submitRecord | observed |
| 8.L1965b | NOT RUN | control:resources.submitRecord | observed |
| 8.L1967a | PASS | — | observed |
| 8.L1969a | NOT RUN | control:resources.publishTimeRevision | observed |
| 8.L1969b | UNCOVERED | permission | — |
| 8.L1969c | NOT RUN | control:resources.publishTimeRevision | observed |
| 8.1-4 | NOT RUN | control:resources.introspection | observed |
| 8.2-1 | NOT RUN | control:resources.openProviderAction | observed |
| 8.2-2 | NOT RUN | control:openProviderAction | observed |
| 8.2-3 | NOT RUN | control:openProviderAction | observed |
| 8.L1977c | UNCOVERED | permission | — |
| 8.2-4 | NOT RUN | control:openProviderAction | observed |
| 8.2-5 | NOT RUN | control:openProviderAction | observed |
| 8.2-6 | NOT RUN | control:openProviderAction | observed |
| 8.L1983a | UNCOVERED | permission | — |
| 8.2-7 | NOT RUN | control:openProviderAction | observed |
| 8.2-8 | NOT RUN | control:openProviderAction | observed |
| 8.2-9 | NOT RUN | control:openProviderAction | observed |
| 8.2-10 | NOT RUN | control:openProviderAction | observed |
| 8.2-11 | NOT RUN | control:openProviderAction | observed |
| 8.3-1 | NOT RUN | fixture:capture | observed |
| 8.L1995a | PASS | — | observed |
| 8.L1996a | PASS | — | observed |
| 8.3-2a | UNCOVERED | permission | — |
| 8.3-2b | NOT RUN | fixture:independently-configured-private-subject-identifier | observed |
| 8.L1997b | NOT RUN | fixture:independently-configured-private-subject-identifier | observed |
| 8.L1998a | PASS | — | observed |
| 8.L1999a | PASS | — | observed |
| 8.L2000a | NOT RUN | control:tokens.controls.advanceTo | observed |
| 8.L2000b | ERROR | suite-error | observed |
| 8.L2001a | PASS | — | observed |
| 8.L2002a | NOT RUN | control:resources.separatedIntrospectionFixture | observed |
| 8.L2002b | NOT RUN | control:resources.separatedIntrospectionFixture | observed |
| 8.3-3 | NOT RUN | fixture:local-equivalent-capture | observed |
| 8.L2002d | NOT RUN | fixture:capture | observed |
| 8.3-4 | NOT RUN | fixture:local-equivalent-capture | observed |
| 8.3-5 | NOT RUN | fixture:local-equivalent-capture | observed |
| 8.3-6 | NOT RUN | fixture:local-equivalent-capture | observed |
| 8.3-7 | NOT RUN | fixture:capture | observed |
| 8.L2006a | NOT RUN | control:resources.separatedIntrospectionFixture | observed |
| 8.L2006b | NOT APPLICABLE | capability:core-1991 | — |
| 8.L2006c | NOT APPLICABLE | capability:core-1991 | — |
| 8.L2006d | UNCOVERED | permission | — |
| 8.3-9 | NOT RUN | product-answered:authorization.review | observed |
| 8.3-10 | NOT APPLICABLE | capability:core-1991 | — |
| 8.3-11 | NOT RUN | control:sparseProjectionFixture | observed |
| 8.3-12 | NOT RUN | fixture:capture | observed |
| 8.3-13 | NOT RUN | fixture:capture | observed |
| 8.3-14 | NOT RUN | fixture:capture | observed |
| 8.3-15 | NOT RUN | fixture:capture | observed |
| 8.3-16 | ERROR | suite-error | observed |
| 8.3-17a | NOT RUN | control:resources.introspection | observed |
| 8.3-17b | NOT RUN | fixture:capture | observed |
| 8.L2014b | NOT RUN | fixture:capture | observed |
| 8.L2014c | NOT RUN | control:resources.introspection | observed |
| 8.3-18 | PASS | — | observed |
| 8.L2016a | UNCOVERED | permission | — |
| 8.3-19 | NOT RUN | control:resources.introspection | observed |
| 8.L2016c | NOT APPLICABLE | role:profile-publisher | — |
| 8.3-20 | NOT APPLICABLE | role:profile-publisher | — |
| 8.L2016e | NOT RUN | control:resources.introspection | observed |
| 8.L2018a | NOT RUN | control:resources.introspection | observed |
| 8.3-21 | NOT RUN | input:capability:live-passthrough | observed |
| 8.L2018c | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| 8.4-1 | PASS | — | observed |
| 8.4-2 | NOT APPLICABLE | role:client | — |
| 8.4-3 | PASS | — | observed |
| 8.4-4a | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| 8.4-4b | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| 8.L2028a | PASS | — | observed |
| 8.L2028b | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| 8.L2030a | UNCOVERED | permission | — |
| 8.L2030b | NOT RUN | fixture:independently-arranged-records-authorized-tested | observed |
| 8.5-1 | NOT RUN | control:seed | observed |
| 8.L2036a | PASS | — | observed |
| 8.L2036b | PASS | — | observed |
| 8.L2036c | PASS | — | observed |
| 8.L2038a | PASS | — | observed |
| 8.L2038b | NOT RUN | control:openProtectedSources | observed |
| 8.5-3 | PASS | — | observed |
| 8.5-4 | NOT RUN | control:seed, rerun | observed |
| 8.L2044a | PASS | — | observed |
| 8.L2045a | INCONCLUSIVE | rerun | observed |
| 8.L2046a | PASS | — | observed |
| 8.L2047a | PASS | — | observed |
| 8.5-5 | PASS | — | observed |
| 8.L2048a | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.5-6 | NOT APPLICABLE | role:client | — |
| 8.5-7 | NOT APPLICABLE | role:client | — |
| 8.L2052a | WARNING | should-departure | observed |
| 8.L2054a | INCONCLUSIVE | rerun | observed |
| 8.L2054b | NOT RUN | fixture:completed-observation | observed |
| 8.5-10 | NOT APPLICABLE | role:client | — |
| 8.L2054d | NOT APPLICABLE | role:client | — |
| 8.L2056a | NOT RUN | control:openExtensionDeployment | observed |
| 8.6-1 | NOT APPLICABLE | role:client | — |
| 8.6-2 | NOT APPLICABLE | role:specification-publisher | — |
| 8.L2060c | NOT RUN | control:openExtensionDeployment | observed |
| 8.L2060d | NOT RUN | control:openExtensionDeployment | observed |
| 8.L2071a | NOT RUN | fixture:owner-credential-independently-arranged-stream | observed |
| 8.L2107a | PASS | — | observed |
| 8.L2107b | PASS | — | observed |
| 8.L2109a | INCONCLUSIVE | rerun | observed |
| 8.L2110a | INCONCLUSIVE | rerun | observed |
| 8.L2110b | INCONCLUSIVE | rerun | observed |
| 8.L2110c | PASS | — | observed |
| 8.L2110d | PASS | — | observed |
| 8.L2110e | UNCOVERED | permission | — |
| 8.L2110f | INCONCLUSIVE | rerun | observed |
| 8.L2110g | NOT RUN | control:resources.publishTimeRevision | observed |
| 8.10-1 | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2179a | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2179b | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2179c | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2179d | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2183a | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2184a | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2185a | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2187a | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.10-8 | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2193a | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.10-10 | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2195a | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.10-5 | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.10-6 | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2195d | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2195e | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2195f | NOT RUN | fixture:client-response-carries-freshness | observed |
| 8.L2197a | INCONCLUSIVE | rerun | observed |
| 8.L2197b | INCONCLUSIVE | rerun | observed |
| 8.11-1 | NOT APPLICABLE | role:client | — |
| 8.L2212a | NOT RUN | control:resources.second-instance | observed |
| 8.L2218a | PASS | — | observed |
| 8.L2218b | PASS | — | observed |
| 8.12-1 | NOT APPLICABLE | role:client | — |
| 8.L2220a | NOT RUN | control:resources.second-instance | observed |
| 8.L2221a | PASS | — | observed |
| 8.L2222a | ERROR | suite-error | observed |
| 8.L2222b | NOT RUN | fixture:published-view-distinct-plain-field | observed |
| 8.L2223a | PASS | — | observed |
| 8.L2223b | PASS | — | observed |
| 8.L2223c | PASS | — | observed |
| 8.L2223d | NOT RUN | fixture:published-view-distinct-plain-field | observed |
| 8.L2223e | ERROR | suite-error | observed |
| 8.L2224a | PASS | — | observed |
| 8.L2225a | PASS | — | observed |
| 8.L2226a | PASS | — | observed |
| 8.L2226b | PASS | — | observed |
| 8.L2226c | NOT RUN | fixture:completed-observation | observed |
| 8.12-33 | UNCOVERED | permission | — |
| 8.12-7 | NOT RUN | control:declare | observed |
| 8.12-8 | PASS | — | observed |
| 8.L2230b | PASS | — | observed |
| 8.L2232a | UNCOVERED | permission | — |
| 8.L2232b | NOT APPLICABLE | role:client | — |
| 8.L2232c | PASS | — | observed |
| 8.12-9 | PASS | — | observed |
| 8.L2234a | ERROR | suite-error | observed |
| 8.L2234b | PASS | — | observed |
| 8.12-34 | UNCOVERED | permission | — |
| 8.L2235a | NOT RUN | fixture:positive-control | observed |
| 8.L2236a | NOT RUN | fixture:disposable-fixture-independently-arranged-owner | observed |
| 8.L2236b | PASS | — | observed |
| 8.12-11 | NOT RUN | input:statement-list | attested |
| 8.12-35 | UNCOVERED | permission | — |
| 8.L2241a | NOT RUN | fixture:positive-control | observed |
| 8.L2241b | NOT RUN | fixture:positive-control | observed |
| 8.L2243a | NOT RUN | fixture:disposable-fixture-independently-arranged-owner | observed |
| 8.L2243b | NOT RUN | fixture:disposable-fixture-independently-arranged-owner | observed |
| 8.L2243c | NOT RUN | fixture:disposable-fixture-independently-arranged-owner | observed |
| 8.L2245a | NOT RUN | fixture:disposable-fixture-independently-arranged-owner | observed |
| 8.L2245b | NOT RUN | control:resources.second-instance | observed |
| 8.L2245c | NOT RUN | control:resources.second-instance | observed |
| 8.L2245d | NOT RUN | control:resources.second-instance | observed |
| 8.L2245e | INCONCLUSIVE | rerun | observed |
| 8.L2245f | NOT RUN | control:resources.submitRecord | observed |
| 8.L2245g | NOT RUN | control:resources.submitRecord | observed |
| 8.L2245h | NOT RUN | control:resources.second-instance | observed |
| 8.12-32 | NOT RUN | control:seed | observed |
| 8.L2247a | NOT RUN | fixture:disposable-record-read-fixture | observed |
| 8.L2247b | NOT RUN | fixture:completed-observation | observed |
| 8.L2247c | NOT APPLICABLE | role:client | — |
| 8.L2247d | NOT APPLICABLE | role:client | — |
| 8.L2247e | PASS | — | observed |
| 8.L2249a | INCONCLUSIVE | rerun | observed |
| 8.12-13 | NOT APPLICABLE | role:client | — |
| 8.L2251a | PASS | — | observed |
| 8.12-14 | NOT RUN | control:sparseProjectionFixture, control:seed | observed |
| 8.L2251c | NOT RUN | fixture:positive-control | observed |
| 8.L2251d | PASS | — | observed |
| 8.L2253a | PASS | — | observed |
| 8.L2253b | NOT RUN | fixture:disposable-fixture-independently-arranged-owner | observed |
| 8.L2253c | PASS | — | observed |
| 8.L2255a | INCONCLUSIVE | rerun | observed |
| 8.L2255b | PASS | — | observed |
| 8.12-17 | INCONCLUSIVE | rerun | observed |
| 8.L2255d | INCONCLUSIVE | rerun | observed |
| 8.L2255e | INCONCLUSIVE | rerun | observed |
| 8.L2255f | INCONCLUSIVE | rerun | observed |
| 8.L2257a | NOT RUN | fixture:positive-control | observed |
| 8.L2259a | ERROR | suite-error | observed |
| 8.L2259b | NOT RUN | fixture:disposable-fixture-independently-arranged-owner | observed |
| 8.L2259c | NOT RUN | fixture:disposable-fixture-independently-arranged-owner | observed |
| 8.12-27 | PASS | — | observed |
| 8.12-18 | UNCOVERED | permission | — |
| 8.12-19 | PASS | — | observed |
| 8.L2334a | PASS | — | observed |
| 8.L2334b | PASS | — | observed |
| 8.L2334c | ERROR | suite-error | observed |
| 8.13-1 | UNCOVERED | permission | — |
| 8.L2336a | NOT RUN | control:resources.second-instance | observed |
| 8.13-2 | NOT RUN | input:capability:multi-instance, input:capability:multi-instance | observed |
| 8.13-5 | NOT RUN | control:seed, control:seed | observed |
| 8.L2336d | NOT RUN | control:resources.second-instance | observed |
| 8.13-3 | NOT RUN | input:capability:multi-instance, input:capability:multi-instance | observed |
| 8.13-6 | NOT RUN | control:resources.second-instance | observed |
| 8.14-3 | NOT RUN | fixture:seeded-streams | observed |
| 8.14-1 | NOT RUN | fixture:seeded-streams, fixture:disposable-owner-records, fixture:completed-observation | observed |
| 8.L2345c | INCONCLUSIVE | rerun | observed |
| 8.15-1 | PASS | — | observed |
| 8.15-2 | PASS | — | observed |
| 8.15-3 | PASS | — | observed |
| 8.15-4 | NOT RUN | control:resources.second-instance | observed |
| 8.L2356b | PASS | — | observed |
| 8.L2358a | NOT RUN | control:resources.second-instance | observed |
| 8.L2359a | PASS | — | observed |
| 8.L2360a | PASS | — | observed |
| 8.L2362a | NOT RUN | fixture:disposable-record-read-fixture | observed |
| 8.L2364a | PASS | — | observed |
| 8.L2364b | NOT RUN | control:resources.second-instance | observed |
| 8.L2367a | PASS | — | observed |
| 8.L2368a | PASS | — | observed |
| 8.L2369a | PASS | — | observed |
| 8.L2370a | NOT RUN | fixture:completed-observation | observed |
| 8.L2373a | NOT RUN | fixture:disposable-record-read-fixture | observed |
| 8.L2374a | ERROR | suite-error | observed |
| 8.15-7 | NOT RUN | input:capability:signed-blob-redirect | observed |
| 8.15-8 | NOT RUN | input:capability:signed-blob-redirect | observed |
| 8.15-9 | NOT RUN | input:capability:signed-blob-redirect | observed |
| 8.15-10 | NOT RUN | fixture:local-equivalent-capture | observed |
| 8.L2380a | PASS | — | observed |
| 8.L2384a | PASS | — | observed |
| 8.L2384b | PASS | — | observed |
| 8.16-1 | NOT APPLICABLE | role:client | — |
| 8.L2402a | NOT APPLICABLE | role:client | — |
| 8.16-2 | NOT APPLICABLE | role:client | — |
| 8.16-3 | NOT APPLICABLE | role:client | — |
| 8.16-4 | NOT APPLICABLE | role:client | — |
| 8.16-5 | NOT APPLICABLE | role:client | — |
| 8.16-8 | NOT RUN | fixture:successful-restart-changed | observed |
| 8.L2414a | PASS | — | observed |
| 8.L2415a | NOT RUN | fixture:advertised-expansion-exercise-positive-control | observed |
| 8.L2416a | ERROR | suite-error | observed |
| 8.L2416b | PASS | — | observed |
| 8.L2417a | PASS | — | observed |
| 8.L2417b | PASS | — | observed |
| 8.L2417c | PASS | — | observed |
| 8.L2418a | PASS | — | observed |
| 8.L2419a | NOT RUN | control:resources.openFailureProbe | observed |
| 8.L2420a | PASS | — | observed |
| 8.L2420b | NOT RUN | control:resources.openFailureProbe | observed |
| 8.L2421a | NOT APPLICABLE | capability:core-2421 | — |
| 8.L2422a | PASS | — | observed |
| 8.L2423a | NOT APPLICABLE | capability:core-2423 | — |
| 8.L2424a | PASS | — | observed |
| 8.L2425a | PASS | — | observed |
| 8.L2426a | NOT RUN | fixture:capture | observed |
| 8.L2427a | NOT RUN | control:resources.openFailureProbe | observed |
| 8.L2428a | NOT RUN | control:resources.second-instance | observed |
| 8.L2429a | PASS | — | observed |
| 8.L2430a | NOT RUN | control:resources.openFailureProbe | observed |
| 8.L2431a | NOT RUN | control:resources.openFailureProbe | observed |
| 8.L2431b | NOT RUN | control:resources.openFailureProbe | observed |
| 8.L2432a | NOT RUN | control:resources.openFailureProbe | observed |
| 8.16-7 | PASS | — | observed |
| 8.L2434b | PASS | — | observed |
| 8.16-6 | UNCOVERED | permission | — |
| 8.17-1 | PASS | — | observed |
| 8.17-2 | NOT APPLICABLE | role:profile-publisher | — |
| 8.17-3 | NOT APPLICABLE | role:client | — |
| 8.L2442b | NOT APPLICABLE | role:client | — |
| 8.17-4 | PASS | — | observed |
| 8.17-5 | PASS | — | observed |
| 8.L2442e | PASS | — | observed |
| 8.17-6 | NOT APPLICABLE | role:client | — |
| 8.L2482a | PASS | — | observed |
| 8.17-8 | NOT RUN | control:openContractChange | observed |
| 8.L2482c | PASS | — | observed |
| 8.17-9 | NOT RUN | input:statement-list | attested |
| 8.L2482e | PASS | — | observed |
| 8.17-10 | PASS | — | observed |
| 8.17-11 | PASS | — | observed |
| 8.L2484c | PASS | — | observed |
| 8.17-12 | PASS | — | observed |
| 8.17-13 | PASS | — | observed |
| 8.17-14 | PASS | — | observed |
| 8.17-15 | NOT APPLICABLE | role:client | — |
| 8.17-16 | NOT APPLICABLE | role:client | — |
| 8.L2488c | NOT APPLICABLE | role:client | — |
| 8.17-17 | NOT RUN | control:seed | observed |
| 8.17-18 | NOT RUN | fixture:observation-8-17-18-second | observed |
| 8.17-19 | NOT APPLICABLE | role:client | — |
| 8.17-20 | NOT RUN | control:seed | observed |
| 8.17-21 | NOT RUN | control:seed | observed |
| 8.L2498a | NOT APPLICABLE | role:specification-publisher | — |
| 8.17-22 | NOT APPLICABLE | role:specification-publisher | — |
| 8.L2498c | ERROR | suite-error | observed |
| 8.17-23 | NOT APPLICABLE | role:profile-publisher | — |
| 8.L2500a | PASS | — | observed |
| AS-1 | NOT RUN | input:http-target | observed |
| AS-2a | ERROR | suite-error | observed |
| AS-2b | ERROR | suite-error | observed |
| AS-2c | NOT RUN | fixture:private-capability | observed |
| AS-2d | NOT RUN | fixture:private-capability | observed |
| AS-3a | NOT RUN | control:owner-page.control | observed |
| AS-3b | NOT RUN | control:owner-page.control | observed |
| AS-4 | NOT RUN | product-answered:authorization.review | observed |
| AS-5a | ERROR | suite-error | observed |
| AS-5b | INCONCLUSIVE | rerun | observed |
| AS-5c | INCONCLUSIVE | rerun | observed |
| AS-6a | PASS | — | observed |
| AS-6b | PASS | — | observed |
| AS-6c | UNCOVERED | permission | — |
| AS-7a | NOT RUN | control:controls.setClientIdentityNames | observed |
| AS-7b | NOT RUN | control:controls.setClientIdentityNames | observed |
| AS-7b-mn | NOT RUN | control:controls.setClientIdentityNames | observed |
| AS-7c | NOT RUN | control:controls.setClientIdentityNames | observed |
| AS-7d | NOT RUN | control:controls.setClientIdentityNames | observed |
| AS-8 | INCONCLUSIVE | rerun | observed |
| AS-9 | INCONCLUSIVE | rerun | observed |
| AS-10 | NOT RUN | control:tokens.controls.advanceTo | observed |
| AS-11a | ERROR | suite-error | observed |
| AS-11b | NOT RUN | fixture:two-eligible-instances | observed |
| AS-11c | ERROR | suite-error | observed |
| AS-12 | NOT RUN | control:declarations.read | observed |
| AS-13a | NOT RUN | product-answered:authorization.review | observed |
| AS-13b | NOT RUN | product-answered:authorization.review | observed |
| AS-13c | NOT RUN | control:openClientView | observed |
| AS-13d | UNCOVERED | permission | — |
| AS-14a | PASS | — | observed |
| AS-14b | PASS | — | observed |
| AS-14c | PASS | — | observed |
| AS-15a | NOT RUN | control:owner-page.control | observed |
| AS-15b | NOT RUN | control:owner-page.control | observed |
| AS-15c | NOT RUN | control:owner-page.control | observed |
| AS-16a | NOT RUN | control:controls.publishNextDeclaration | observed |
| AS-16b | NOT RUN | control:controls.publishNextDeclaration | observed |
| AS-18a | NOT RUN | control:resources.separatedIntrospectionFixture | observed |
| AS-18b | PASS | — | observed |
| AS-19a | PASS | — | observed |
| AS-19b | PASS | — | observed |
| AS-20 | PASS | — | observed |
| AS-21a | NOT RUN | control:controls.loadAuthorizationState | observed |
| AS-21b | NOT RUN | control:controls.loadAuthorizationState | observed |
| AS-22a | NOT RUN | control:declarations.ack | observed |
| AS-22b | NOT RUN | control:declarations.ack | observed |
| AS-22c | UNCOVERED | permission | — |
| AS-23a | NOT RUN | control:representativeSessions | observed |
| AS-23b | NOT RUN | control:representativeSessions | observed |
| AS-23c | NOT RUN | control:representativeSessions | observed |
| AS-24a | NOT RUN | control:companionAuthorization | observed |
| AS-24b | NOT RUN | control:companionAuthorization | observed |
| AS-24c | PASS | — | observed |
| AS-25 | NOT RUN | fixture:confidential-client | observed |
| AS-26 | ERROR | suite-error | observed |
| AS-27a | ERROR | suite-error | observed |
| AS-27b | NOT RUN | fixture:owner-eligibility-states | observed |
| AS-27c | NOT RUN | control:controls.setEligibility | observed |
| AS-27d | NOT RUN | control:controls.setEligibility | observed |
| AS-27e | PASS | — | observed |
| AS-27f | PASS | — | observed |
| AS-28a | ERROR | suite-error | observed |
| AS-28b | NOT RUN | fixture:relative-time-label-clock | observed |
| AS-28c | ERROR | suite-error | observed |
| AS-28d | ERROR | suite-error | observed |
| AS-29a | NOT RUN | fixture:grant-and-id-token | observed |
| AS-29b | NOT RUN | input:statement-list | attested |
| AS-29c | NOT RUN | fixture:login-and-id-token | observed |
| AS-29d | NOT RUN | fixture:subject-disclosure-choice | observed |
| AS-29e | NOT RUN | fixture:authenticated-introspection-context | observed |
| AS-30a | NOT RUN | control:owner-decision.page | observed |
| AS-30b | NOT RUN | control:owner-decision.page | observed |
| AS-30c | NOT RUN | control:owner-decision.page | observed |
| AS-30d | NOT RUN | control:owner-decision.page | observed |
| AS-30e | NOT RUN | control:controls.setEligibility | observed |
| AS-31a | NOT RUN | fixture:reviewed-and-retained-terms | observed |
| AS-31b | PASS | — | observed |
| AS-31c | NOT RUN | input:review:owner-review-wording | judged:maker |
| AS-32 | PASS | — | observed |
| AS-33 | INCONCLUSIVE | rerun | observed |
| AS-34a | NOT RUN | control:owner-page.control | observed |
| AS-34b | NOT RUN | control:owner-page.control | observed |
| AS-34c | NOT RUN | control:owner-page.control | observed |
| AS-34d | NOT RUN | control:owner-page.control | observed |
| AS-35 | PASS | — | observed |
| AS-35b | PASS | — | observed |
| AS-36a | NOT APPLICABLE | capability:core-2552 | — |
| AS-36b | NOT APPLICABLE | capability:core-2552 | — |
| AS-36c | NOT APPLICABLE | capability:core-2552 | — |
| AS-36d | NOT RUN | fixture:ordinary-purpose-grant | observed |
| AS-36e | NOT APPLICABLE | capability:core-2552 | — |
| AS-36f | NOT APPLICABLE | capability:core-2552 | — |
| AS-36g | NOT APPLICABLE | capability:core-2552 | — |
| AS-37a | NOT APPLICABLE | capability:processing-permission | — |
| AS-37b | NOT APPLICABLE | capability:processing-permission | — |
| AS-37c | NOT RUN | fixture:ordinary-purpose-grant | observed |
| AS-37d | NOT RUN | fixture:ordinary-purpose-grant | observed |
| AS-37e | NOT APPLICABLE | capability:processing-permission | — |
| AS-38 | NOT RUN | input:statement-list | attested |
| AS-39 | INCONCLUSIVE | rerun | observed |
| AS-40 | PASS | — | observed |
| AS-41a | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| AS-41b | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| AS-42a | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| AS-42b | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| AS-42c | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| AS-42d | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| AS-42e | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| AS-42f | NOT APPLICABLE | capability:core-1650 | — |
| AS-43a | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| AS-43b | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| AS-43c | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| AS-44a | ERROR | suite-error | observed |
| AS-44b | ERROR | suite-error | observed |
| AS-44c | NOT RUN | control:tokens.controls.advanceTo | observed |
| AS-44d | ERROR | suite-error | observed |
| AS-44e | ERROR | suite-error | observed |
| AS-44f | NOT RUN | input:statement-list | attested |
| AS-44g | ERROR | suite-error | observed |
| AS-44h | ERROR | suite-error | observed |
| AS-44i | NOT RUN | fixture:registered-confidential-client-tokenless-query | observed |
| AS-45 | NOT RUN | input:review:owner-review-wording | judged:maker |
| AS-46a | NOT RUN | control:narrowing | observed |
| AS-46b | NOT RUN | control:narrowing | observed |
| AS-46c | NOT RUN | control:narrowing | observed |
| AS-46d | NOT RUN | control:narrowing | observed |
| AS-47 | NOT RUN | product-answered:authorization.review | observed |
| AS-48a | NOT RUN | control:declarations.read | observed |
| AS-48b | NOT RUN | control:declarations.read | observed |
| AS-48c | NOT RUN | control:declarations.read | observed |
| AS-48d | NOT RUN | control:declarations.read | observed |
| AS-49 | NOT RUN | control:controls.setDeclarationLabel | observed |
| AS-50a | NOT RUN | control:hostedClients | observed |
| AS-50b | NOT RUN | control:hostedClients | observed |
| AS-51a | ERROR | suite-error | observed |
| AS-51b | ERROR | suite-error | observed |
| AS-51c | NOT RUN | control:controls.declareEmptyRequiredFloor | observed |
| AS-51d | NOT RUN | control:controls.publishNextDeclaration | observed |
| AS-52a | NOT RUN | control:controls.setEligibility | observed |
| AS-52b | NOT RUN | control:controls.setEligibility | observed |
| AS-52c | NOT RUN | control:controls.setEligibility | observed |
| AS-53a | NOT RUN | control:controls.setEligibility | observed |
| AS-53b | NOT RUN | control:controls.setEligibility | observed |
| AS-53c | NOT RUN | control:controls.setEligibility | observed |
| AS-54a | NOT RUN | input:statement-list | attested |
| AS-54b | NOT RUN | input:statement-list | attested |
| AS-54c | NOT RUN | input:statement-list | attested |
| AS-55a | NOT RUN | input:statement-list | attested |
| AS-55b | NOT RUN | input:statement-list | attested |
| AS-56a | NOT RUN | input:review:owner-review-wording | judged:maker |
| AS-56b | NOT RUN | input:review:owner-review-wording | judged:maker |
| AS-56c | PASS | — | observed |
| AS-56d | PASS | — | observed |
| AS-57a | NOT RUN | control:controls.setEligibility | observed |
| AS-57b | NOT RUN | control:controls.setEligibility | observed |
| RS-1 | PASS | — | observed |
| RS-2a | NOT RUN | control:resources.second-instance, rerun | observed |
| RS-2b | NOT RUN | control:resources.second-instance | observed |
| RS-2c | NOT RUN | control:resources.submitRecord | observed |
| RS-3a | NOT APPLICABLE | capability:core-2581 | — |
| RS-3b | NOT RUN | fixture:missinginput | observed |
| RS-3c | NOT RUN | control:resources.introspection | observed |
| RS-4 | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| RS-5a | NOT RUN | control:resources.submitRecord | observed |
| RS-5b | PASS | — | observed |
| RS-6 | PASS | — | observed |
| RS-7a | NOT RUN | fixture:disposable-record-read-fixture | observed |
| RS-7b | PASS | — | observed |
| RS-7c | NOT RUN | fixture:disposable-record-read-fixture | observed |
| RS-8 | PASS | — | observed |
| RS-9a | PASS | — | observed |
| RS-9a-lookup-order | ERROR | suite-error | observed |
| RS-9b | UNCOVERED | permission | — |
| RS-10 | PASS | — | observed |
| RS-11a | PASS | — | observed |
| RS-11b | NOT RUN | control:openContractChange | observed |
| RS-12a | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| RS-12b | NOT RUN | fixture:independently-configured-private-subject-identifier | observed |
| RS-13 | NOT RUN | fixture:independently-arranged-records-authorized-tested | observed |
| RS-14 | INCONCLUSIVE | rerun | observed |
| RS-15a | INCONCLUSIVE | rerun | observed |
| RS-15b | ERROR | suite-error | observed |
| RS-15c | ERROR | suite-error | observed |
| RS-16a | INCONCLUSIVE | rerun | observed |
| RS-16b | NOT RUN | fixture:client-response-carries-freshness | observed |
| RS-16c | PASS | — | observed |
| RS-17 | NOT RUN | control:openProvenanceProbe | observed |
| RS-18a | NOT RUN | control:resources.second-instance | observed |
| RS-18b | NOT RUN | control:resources.second-instance | observed |
| RS-18c | NOT RUN | fixture:completed-observation | observed |
| RS-18d | NOT RUN | fixture:completed-observation | observed |
| RS-18e | NOT RUN | fixture:disposable-record-read-fixture | observed |
| RS-19 | PASS | — | observed |
| RS-19-expired | PASS | — | observed |
| RS-19-revoked | PASS | — | observed |
| RS-20a | PASS | — | observed |
| RS-20b | NOT RUN | fixture:disposable-record-read-fixture | observed |
| RS-20c | PASS | — | observed |
| RS-20d | NOT RUN | fixture:current-owner-query-declaring-range | observed |
| RS-21a | PASS | — | observed |
| RS-21b | INCONCLUSIVE | rerun | observed |
| RS-21c | NOT RUN | fixture:disposable-record-read-fixture | observed |
| RS-22a | PASS | — | observed |
| RS-22b | PASS | — | observed |
| RS-22c | PASS | — | observed |
| RS-22d | NOT RUN | fixture:positive-control | observed |
| RS-23a | NOT RUN | control:resources.second-instance | observed |
| RS-23b | NOT RUN | fixture:disposable-record-read-fixture | observed |
| RS-23c | NOT RUN | fixture:completed-observation | observed |
| RS-23d | NOT RUN | control:resources.second-instance | observed |
| RS-23e | PASS | — | observed |
| RS-23f | NOT RUN | fixture:disposable-record-read-fixture | observed |
| RS-24a | NOT APPLICABLE | capability:core-2603 | — |
| RS-24b | NOT RUN | fixture:missinginput | observed |
| RS-24c | NOT RUN | fixture:missinginput | observed |
| RS-25a | NOT RUN | fixture:completed-observation | observed |
| RS-25b | NOT RUN | control:openCollectionTimeline | observed |
| RS-25c | NOT RUN | control:openCollectionTimeline | observed |
| RS-25d | NOT RUN | fixture:completed-observation | observed |
| RS-25e | NOT RUN | fixture:ordinary-client-listing-stream-metadata | observed |
| RS-26a | PASS | — | observed |
| RS-26b | NOT RUN | fixture:completed-observation | observed |
| RS-27a | NOT RUN | control:resources.openProviderAction | observed |
| RS-27b | NOT RUN | control:resources.openProviderAction | observed |
| RS-28a | NOT RUN | fixture:independently-prepared-evidence-item-positive | observed |
| RS-28b | NOT RUN | fixture:independently-observed-evidence-type-inventory | observed |
| RS-28c | NOT RUN | fixture:independently-prepared-evidence-item-positive | observed |
| RS-28d | PASS | — | observed |
| RS-28e | NOT RUN | fixture:independently-prepared-evidence-item-positive | observed |
| RS-29a | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| RS-29b | NOT RUN | input:statement-list | attested |
| RS-30a | NOT RUN | fixture:capture | observed |
| RS-30b | NOT RUN | fixture:capture | observed |
| RS-30c | PASS | — | observed |
| RS-30d | NOT RUN | fixture:disposable-record-read-fixture | observed |
| RS-31a | PASS | — | observed |
| RS-31b | PASS | — | observed |
| RS-32a | PASS | — | observed |
| RS-32b | NOT RUN | control:resources.openFailureProbe | observed |
| RS-33a | NOT RUN | control:resources.second-instance | observed |
| RS-33b | NOT RUN | control:resources.second-instance | observed |
| CL-1 | NOT APPLICABLE | role:client | — |
| CL-2 | NOT APPLICABLE | role:client | — |
| CL-3a | NOT APPLICABLE | role:client | — |
| CL-3b | NOT APPLICABLE | role:client | — |
| CL-4 | NOT APPLICABLE | role:client | — |
| CL-5a | NOT APPLICABLE | role:client | — |
| CL-5b | NOT APPLICABLE | role:client | — |
| CL-5c | NOT APPLICABLE | role:client | — |
| CL-6a | NOT APPLICABLE | role:client | — |
| CL-6b | NOT APPLICABLE | role:client | — |
| CL-7a | NOT APPLICABLE | role:client | — |
| CL-7b | NOT APPLICABLE | role:client | — |
| CL-7c | NOT APPLICABLE | role:client | — |
| CL-7d | NOT APPLICABLE | role:client | — |
| CL-8a | NOT APPLICABLE | role:client | — |
| CL-8b | NOT APPLICABLE | role:client | — |
| CL-8c | NOT APPLICABLE | role:client | — |
| CL-9a | NOT APPLICABLE | role:client | — |
| CL-9b | NOT APPLICABLE | role:client | — |
| CL-9c | NOT APPLICABLE | role:client | — |
| CL-10a | NOT APPLICABLE | role:client | — |
| CL-10b | NOT APPLICABLE | role:client | — |
| CL-10c | NOT APPLICABLE | role:client | — |
| CL-11a | NOT APPLICABLE | role:client | — |
| CL-11b | NOT APPLICABLE | role:client | — |
| CL-12 | NOT APPLICABLE | role:client | — |
| CL-13a | NOT APPLICABLE | role:client | — |
| CL-13b | NOT APPLICABLE | role:client | — |
| CL-14 | NOT APPLICABLE | role:client | — |
| CL-15a | NOT APPLICABLE | role:client | — |
| CL-15b | NOT APPLICABLE | role:client | — |
| CL-15c | NOT APPLICABLE | role:client | — |
| CL-16a | NOT APPLICABLE | role:client | — |
| CL-16b | NOT APPLICABLE | role:client | — |
| CL-16c | NOT APPLICABLE | role:client | — |
| CL-16d | NOT APPLICABLE | role:client | — |
| CL-16e | NOT APPLICABLE | role:client | — |
| CL-16f | NOT APPLICABLE | role:client | — |
| CL-17a | NOT APPLICABLE | role:client | — |
| CL-17b | NOT APPLICABLE | role:client | — |
| CL-17c | NOT APPLICABLE | role:client | — |
| CL-18 | NOT APPLICABLE | role:client | — |
| CL-19a | NOT APPLICABLE | role:client | — |
| CL-19b | NOT APPLICABLE | role:client | — |
| CL-20a | NOT APPLICABLE | role:client | — |
| CL-20b | NOT APPLICABLE | role:client | — |
| CL-21a | NOT APPLICABLE | role:client | — |
| CL-21b | NOT APPLICABLE | role:client | — |
| CL-21c | NOT APPLICABLE | role:client | — |
| CL-21d | NOT APPLICABLE | role:client | — |
| CL-22a | NOT APPLICABLE | role:client | — |
| CL-22b | NOT APPLICABLE | role:client | — |
| CL-22c | NOT APPLICABLE | role:client | — |
| CL-23a | NOT APPLICABLE | role:client | — |
| CL-23b | NOT APPLICABLE | role:client | — |
| CL-24 | NOT APPLICABLE | role:client | — |
| CL-25a | NOT APPLICABLE | role:client | — |
| CL-25b | NOT APPLICABLE | role:client | — |
| CL-26a | NOT APPLICABLE | role:client | — |
| CL-26b | NOT APPLICABLE | role:client | — |
| CL-27 | NOT APPLICABLE | role:client | — |
| CL-28 | NOT APPLICABLE | role:client | — |
| CL-29 | NOT APPLICABLE | role:client | — |
| CL-30a | NOT APPLICABLE | role:client | — |
| CL-30b | NOT APPLICABLE | role:client | — |
| CL-30c | NOT APPLICABLE | role:client | — |
| CL-31a | NOT APPLICABLE | role:client | — |
| CL-31b | NOT APPLICABLE | role:client | — |
| CL-32a | NOT APPLICABLE | role:client | — |
| CL-32b | NOT APPLICABLE | role:client | — |
| CL-33a | NOT APPLICABLE | role:client | — |
| CL-33b | NOT APPLICABLE | role:client | — |
| P1-1 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| P1-2 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| P1-3 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| P1-4 | NOT RUN | control:lifecycleDeployment | observed |
| P1-5 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| P1a-1 | NOT APPLICABLE | capability:packages | — |
| P1a-2 | NOT APPLICABLE | capability:packages | — |
| P1a-3 | NOT APPLICABLE | capability:packages | — |
| P2-1 | NOT RUN | fixture:completed-observation | observed |
| P2-2 | NOT RUN | fixture:completed-observation | observed |
| P2-3 | NOT APPLICABLE | role:client | — |
| P3-1 | NOT RUN | control:narrowing | observed |
| P3-2 | NOT RUN | fixture:completed-observation | observed |
| P3-3 | NOT APPLICABLE | role:client | — |
| P3-4 | NOT APPLICABLE | role:data-holder | — |
| P3-5 | UNCOVERED | no-duty | — |
| P4-1 | NOT APPLICABLE | role:client | — |
| P4-2 | NOT RUN | fixture:confidential-client | observed |
| P4-3 | ERROR | suite-error | observed |
| P4-4 | ERROR | suite-error | observed |
| P4-5 | PASS | — | observed |
| P4-6 | NOT RUN | fixture:confidential-client | observed |
| P4-7 | NOT RUN | fixture:completed-observation | observed |
| P4-8 | NOT RUN | fixture:confidential-client | observed |
| P4-9 | NOT RUN | fixture:confidential-client | observed |
| P5-1 | PASS | — | observed |
| P5-2 | PASS | — | observed |
| P5-3 | PASS | — | observed |
| P5-4 | PASS | — | observed |
| P6-1 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| P6-2 | NOT RUN | control:lifecycleDeployment | observed |
| P6-3 | NOT RUN | control:lifecycleDeployment | observed |
| P7-1 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| P7-2 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| P7-3 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| P8-1 | PASS | — | observed |
| P8-2 | PASS | — | observed |
| P8-3 | PASS | — | observed |
| P9-1 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| P9-2 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| C1-1 | NOT APPLICABLE | role:client | — |
| C1-2 | NOT APPLICABLE | role:client | — |
| C1-3 | NOT APPLICABLE | role:client | — |
| C1-4 | NOT APPLICABLE | role:client | — |
| C1-5 | NOT APPLICABLE | role:client | — |
| C1a-1 | NOT APPLICABLE | role:client | — |
| C1a-2 | NOT APPLICABLE | role:client | — |
| C1a-3 | UNCOVERED | permission | — |
| C1a-4 | NOT APPLICABLE | role:client | — |
| C1a-5 | NOT APPLICABLE | role:client | — |
| C2-1 | NOT APPLICABLE | role:client | — |
| C2-2 | NOT APPLICABLE | role:conformance-report-publisher | — |
| C2-3 | NOT APPLICABLE | role:conformance-report-publisher | — |
| C2-4 | NOT APPLICABLE | role:client | — |
| C2-5 | NOT APPLICABLE | role:client | — |
| C2-6 | NOT APPLICABLE | role:client | — |
| C2-7 | NOT APPLICABLE | role:conformance-report-publisher | — |
| C4-1 | NOT APPLICABLE | role:client | — |
| C4-2 | NOT APPLICABLE | role:client | — |
| C4-3 | NOT APPLICABLE | role:client | — |
| C4-4 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| C5a-1 | NOT APPLICABLE | role:client | — |
| C5a-2 | NOT APPLICABLE | role:client | — |
| C6-1 | NOT APPLICABLE | role:client | — |
| C6-2 | NOT APPLICABLE | role:client | — |
| C6-3 | NOT APPLICABLE | role:client | — |
| C6-4 | NOT APPLICABLE | role:client | — |
| C7-1 | NOT APPLICABLE | role:conformance-report-publisher | — |
| C7-2 | NOT APPLICABLE | role:conformance-report-publisher | — |
| C7-3 | NOT RUN | fixture:ordinary-purpose-grant | observed |
| C7-4 | NOT RUN | fixture:ordinary-purpose-grant | observed |
| C7-5 | NOT APPLICABLE | role:conformance-report-publisher | — |
| C7-6 | NOT APPLICABLE | role:registry-maintainer | — |
| C7-7 | NOT RUN | fixture:ordinary-purpose-grant | observed |
| C8-1 | NOT APPLICABLE | role:client | — |
| C8-2 | NOT APPLICABLE | role:client | — |
| C8-3 | NOT APPLICABLE | role:client | — |
| C8-4 | NOT APPLICABLE | role:conformance-report-publisher | — |
| C8-5 | NOT APPLICABLE | role:conformance-report-publisher | — |
| C9-1 | NOT APPLICABLE | role:client | — |
| C9-2 | NOT APPLICABLE | role:client | — |
| C9-3 | NOT APPLICABLE | role:client | — |
| C9-4 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| C9-5 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| C9-6 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| C9-7 | NOT APPLICABLE | role:client | — |
| D1-1 | ERROR | suite-error | observed |
| D1-2 | ERROR | suite-error | observed |
| D1-3 | UNCOVERED | permission | — |
| D1-4 | ERROR | suite-error | observed |
| D1a-1 | ERROR | suite-error | observed |
| D1a-2 | ERROR | suite-error | observed |
| D1a-3 | ERROR | suite-error | observed |
| D1a-4 | ERROR | suite-error | observed |
| D1a-5 | UNCOVERED | permission | — |
| D1a-6 | ERROR | suite-error | observed |
| D1a-7 | NOT APPLICABLE | capability:core-2686 | — |
| D1a-8 | ERROR | suite-error | observed |
| D2-1 | NOT RUN | fixture:completed-observation | observed |
| D2-2 | NOT RUN | fixture:completed-observation | observed |
| D2-3 | NOT RUN | fixture:completed-observation | observed |
| D3-1 | NOT RUN | fixture:registered-confidential-client-wrong-secret | observed |
| D3-2 | NOT RUN | product-answered:authorization.review | observed |
| D3-3 | NOT RUN | product-answered:authorization.review | observed |
| D3-4 | NOT RUN | fixture:completed-observation | observed |
| D4-1 | ERROR | suite-error | observed |
| D4-2 | ERROR | suite-error | observed |
| D4-3 | ERROR | suite-error | observed |
| D4-4 | ERROR | suite-error | observed |
| D4-5 | UNCOVERED | permission | — |
| D4-6 | ERROR | suite-error | observed |
| D4-7 | ERROR | suite-error | observed |
| D4-8 | ERROR | suite-error | observed |
| D4-9 | ERROR | suite-error | observed |
| D4-10 | ERROR | suite-error | observed |
| D5-1 | NOT RUN | fixture:completed-observation | observed |
| D5-2 | PASS | — | observed |
| D5-3 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| D5-4 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| D5-5 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| D5-6 | NOT RUN | control:tokens.openOwnerLifecycle | observed |
| O1-1 | NOT APPLICABLE | role:client | — |
| O2-1 | NOT APPLICABLE | role:client | — |
| O3-1 | NOT APPLICABLE | role:client | — |
| O4-1 | NOT APPLICABLE | role:client | — |
| O5-1 | NOT APPLICABLE | role:client | — |
| O5-2 | NOT APPLICABLE | role:client | — |
| O5-3 | NOT APPLICABLE | role:client | — |
| O6-1 | NOT RUN | fixture:completed-observation | observed |
| O6-2 | NOT RUN | fixture:completed-observation | observed |
| O7-1 | PASS | — | observed |
| O7-2 | PASS | — | observed |
| O8-1 | NOT APPLICABLE | role:client | — |
| O8-2 | NOT APPLICABLE | role:client | — |
| O9-1 | NOT APPLICABLE | role:client | — |
| O9a-1 | NOT APPLICABLE | role:conformance-report-publisher | — |
| O9a-2 | NOT APPLICABLE | role:client | — |
| O10-1 | NOT APPLICABLE | role:client | — |
| O10-2 | NOT APPLICABLE | role:client | — |
| HD-report-1 | NOT APPLICABLE | role:conformance-report-publisher | — |
| HD-report-2 | NOT APPLICABLE | role:conformance-report-publisher | — |
| HD-report-3 | NOT APPLICABLE | role:conformance-report-publisher | — |
| HD-test-1 | NOT APPLICABLE | role:conformance-report-publisher | — |
| HD-test-2 | NOT APPLICABLE | role:conformance-report-publisher | — |
| HD-test-3 | NOT APPLICABLE | role:conformance-report-publisher | — |
| IR-report-1 | NOT APPLICABLE | role:conformance-report-publisher | — |
| IR-report-2 | NOT APPLICABLE | role:conformance-report-publisher | — |
| S10-declaration-retrieval-hygiene-1 | NOT RUN | input:statement-list | attested |
| S10-token-security-1 | NOT APPLICABLE | capability:core-2730 | — |
| S10-token-security-2 | NOT APPLICABLE | capability:core-2730 | — |
| S10-token-security-3 | NOT APPLICABLE | capability:self-contained-jwt-access-tokens | — |
| S10-token-security-4 | NOT RUN | control:resources.introspection | observed |
| S10-token-security-5 | NOT RUN | fixture:family-resourcetopology-co-located-local | observed |
| S10-token-security-6 | PASS | — | observed |
| S10-token-security-7 | PASS | — | observed |
| S10-token-security-8 | NOT APPLICABLE | capability:core-2736 | — |
| S10-token-security-9 | NOT APPLICABLE | capability:core-2736 | — |
| S10-token-security-10 | PASS | — | observed |
| S10-token-security-11 | PASS | — | observed |
| S10-token-security-12 | PASS | — | observed |
| S10-token-security-12-mn | PASS | — | observed |
| S10-token-security-13 | PASS | — | observed |
| S10-token-security-14 | NOT RUN | input:statement-list | attested |
| S10-token-security-15 | PASS | — | observed |
| S10-token-security-16 | PASS | — | observed |
| S10-token-security-17 | PASS | — | observed |
| S10-token-security-18 | PASS | — | observed |
| S10-token-security-19 | UNCOVERED | permission | — |
| S10-token-security-20 | NOT RUN | control:lifecycle.upgradeFamilies | observed |
| S10-token-security-21a | NOT RUN | control:lifecycle.upgradeFamilies | observed |
| S10-token-security-21b | NOT RUN | control:lifecycle.upgradeFamilies | observed |
| S10-grant-integrity-1 | NOT RUN | input:statement-list | attested |
| S10-grant-integrity-2 | NOT RUN | input:role-manifest | observed |
| S10-credential-handling-1 | NOT APPLICABLE | role:collection-runtime | — |
| S10-connector-trust-1 | NOT APPLICABLE | role:collection-runtime | — |
| S10-record-content-and-automated-agents-1 | NOT APPLICABLE | role:client | — |
| S10-revocation-1 | UNCOVERED | permission | — |
| S10-revocation-2 | UNCOVERED | permission | — |
| S10-revocation-3 | UNCOVERED | permission | — |
| S10-revocation-4 | PASS | — | observed |
| S10-revocation-5 | PASS | — | observed |
| S10-revocation-6 | PASS | — | observed |
| S10-revocation-7 | ERROR | suite-error | observed |
| S10-revocation-8 | UNCOVERED | permission | — |
| S10-revocation-9 | PASS | — | observed |
| S10-revocation-10 | PASS | — | observed |
| S10-revocation-11 | NOT APPLICABLE | role:client | — |
| S10-revocation-12a | NOT RUN | fixture:confidential-client | observed |
| S10-revocation-12b | NOT RUN | fixture:confidential-client | observed |
| S10-revocation-13 | PASS | — | observed |
| S10-revocation-14 | NOT APPLICABLE | role:client | — |
| S10-revocation-15 | ERROR | suite-error | observed |
| S10-revocation-16 | NOT RUN | fixture:completed-observation | observed |
| S10-revocation-17 | NOT RUN | fixture:completed-observation | observed |
| S10-revocation-18 | UNCOVERED | permission | — |
| S10-revocation-19 | ERROR | suite-error | observed |
| S10-revocation-20 | PASS | — | observed |
| S10-revocation-21 | NOT APPLICABLE | role:client | — |
| S10-revocation-22 | NOT APPLICABLE | role:client | — |
| S10-revocation-23 | NOT APPLICABLE | role:client | — |
| S10-revocation-24 | NOT APPLICABLE | role:client | — |
| S11-data-minimization-1 | NOT APPLICABLE | role:client | — |
| S11-data-minimization-2 | PASS | — | observed |
| S11-purpose-limitation-1 | UNCOVERED | permission | — |
| S11-auditability-and-transparency-boundary-1 | UNCOVERED | permission | — |
| S11-auditability-and-transparency-boundary-2 | NOT APPLICABLE | role:specification-publisher | — |
| S12-predicate-based-grant-scoping-1 | UNCOVERED | permission | — |
| S12-predicate-based-grant-scoping-2 | UNCOVERED | permission | — |
| S12-predicate-based-grant-scoping-3 | NOT RUN | input:statement-list | attested |
| S12-predicate-based-grant-scoping-4 | NOT RUN | input:statement-list | attested |
| S12-predicate-based-grant-scoping-4-m | NOT RUN | input:source-declaration | observed |
| S12-extensions-1 | NOT RUN | control:openExtensionDeployment | observed |
| S12-extensions-2 | NOT RUN | control:openExtensionDeployment | observed |
| S12-extensions-3 | NOT APPLICABLE | role:client | — |
| SA-1 | PASS | — | observed |
| SA-1b | PASS | — | observed |

## Failures

Failed MUST clauses: `6.8-1`, `6.8-2`, `6.9-7`, `7.2-1`, `8.12-16`, `8.12-21`

### Failed MUSTs

### AS-2 (#authorization-privacy)

- Case `AS-2/dotted-nested-field-refused`
  - Assertion: "[redacted]" selection request naming a dotted nested-field selector is refused as invalid\_authorization\_details.
  - Observed HTTP statuses: 201

### AS-11 (#conformance)

A mapped MUST clause for this role failed. See Failed MUST clauses above.

### AS-14 (#ai-training-consent)

- Case `AS-14/reserved-ai-training-permission-refused`
  - Assertion: "[redacted]" detail requesting the reserved AI training processing permission is refused as invalid\_authorization\_details.
  - Observed HTTP statuses: 201

### RS-1 (#resource-server-interface)

- Case `RS-1/owner-sparse-fields-keep-required-fields`
  - Assertion: "[redacted]" owner-token list read narrowed with fields= still includes the schema-required fields the record carries.
  - Observed HTTP statuses: 200

### RS-7 (#list-records)

- Case `RS-7/paginated-sync-session-anchored-to-one-horizon`
  - Assertion: "[redacted]" write arriving after page 1 of a paginated changes\_since session does not appear in later pages of that session, and is delivered by the next session instead.
  - Observed HTTP statuses: 200, 400

### RS-8 (#list-records)

A mapped MUST clause for this role failed. See Failed MUST clauses above.


## Warnings

These cases record SHOULD-level departures. A Warning never blocks a claim. Other cases for the same requirement may fail; those appear under Failures.

No warnings in this run.


## Not decided

These requirements are Inconclusive, Not run, Error or Uncovered. Each reason code says who acts.

| Requirement | Role | Level | Verdict | Reason | Spec anchor |
| --- | --- | --- | --- | --- | --- |
| AS-1 | authorization-server | must | INCONCLUSIVE | `rerun` | #conformance |
| AS-3 | authorization-server | must | NOT RUN | `control:seed`, `control:issueGrant.rawGrant`, `fixture:staged-wildcard-selection`, `input:capability:live-passthrough`, `control:issueGrant.rawGrant`, `fixture:local-equivalent-capture` | #grant |
| AS-4 | authorization-server | must | NOT RUN | `fixture:staged-wildcard-selection`, `fixture:declared-wildcard-fields`, `input:capability:owner-narrowing` | #grant |
| AS-5 | authorization-server | must | NOT RUN | `control:selectionPresetForControl`, `input:capability:AS-2/view-and-fields-mutually-exclusive` | #selection-request |
| AS-6 | authorization-server | must | INCONCLUSIVE | `rerun` | #selection-request |
| AS-7 | authorization-server | must | NOT RUN | `input:capability:pre-registered-public`, `control:declare`, `control:selectionFixture.setRegistryMembership`, `input:capability:owner-narrowing`, `control:selectionFixture.setIdentityNames`, `control:selectionFixture.logoRender`, `control:declare`, `control:selectionFixture.renderInert`, `control:offerUrlHostedClientIdentity`, `input:review:6.1-10`, `control:stageApproval.requestClientId` | #client-claims |
| AS-8 | authorization-server | must | NOT RUN | `input:capability:live-passthrough`, `control:lifecycleDeployment` | #revocation |
| AS-9 | authorization-server | must | NOT RUN | `fixture:local-equivalent-capture` | #token-introspection |
| AS-10 | authorization-server | must | NOT RUN | `control:reissueAgainstConsumedGrant`, `control:lifecycleDeployment` | #access-modes |
| AS-12 | authorization-server | must | NOT RUN | `input:capability:AS-12/view-within-declared-schema` | #views |
| AS-13 | authorization-server | must | NOT RUN | `fixture:temporal-sort-declarations`, `input:capability:AS-13/view-evolution-does-not-widen-an-issued-grant`, `input:capability:AS-13/unrecognized-view-uri-treated-as-opaque` | #views |
| AS-15 | authorization-server | must | NOT RUN | `fixture:seeded-streams`, `control:stageApproval.requestClientId`, `input:capability:owner-narrowing`, `control:declare`, `control:clock`, `control:issueGrant.rawGrant` | #grant |
| AS-16 | authorization-server | must | NOT RUN | `control:providerNativeResourceId`, `input:review:5.3-1`, `input:review:5.10-3`, `control:selectionFixture.declarationFetch`, `control:selectionFixture.renderInert`, `input:capability:AS-13/view-evolution-does-not-widen-an-issued-grant`, `fixture:local-equivalent-capture`, `control:declare` | #declaration-acceptance |
| AS-18 | authorization-server | must | NOT RUN | `fixture:local-equivalent-capture` | #token-introspection |
| AS-20 | authorization-server | must | NOT RUN | `control:lifecycleDeployment` | #access-modes |
| AS-21 | authorization-server | must | NOT RUN | `control:lifecycleDeployment` | #errors |
| AS-22 | authorization-server | must | NOT RUN | `control:selectionFixture.declaredSourceKind`, `control:declare`, `control:submitDeclarationDocument` | #display-text-languages |
| AS-23 | authorization-server | must | NOT RUN | `control:selectionFixture.representativeApproval`, `control:selectionFixture.representativeRefusal` | #representative-approval |
| AS-24 | authorization-server | must | INCONCLUSIVE | `rerun` | #conformance |
| AS-25 | authorization-server | must | NOT RUN | `control:lifecycleDeployment` | #conformance |
| AS-26 | authorization-server | must | NOT RUN | `control:lifecycleDeployment` | #conformance |
| AS-27 | authorization-server | must | NOT RUN | `fixture:local-equivalent-capture`, `product-answered:authorization.review`, `control:submitDeclarationDocument`, `control:owner-review`, `input:capability:par`, `control:identities`, `input:capability:representative-approval`, `control:selectionCapabilitiesArePublic`, `control:selectionFixture.redirectValidation`, `control:declare`, `control:owner-review`, `input:statement-list`, `control:selectionFixture.declarationActivity`, `input:capability:owner-narrowing`, `input:statement-list`, `control:owner-review`, `control:seed`, `input:statement-list`, `input:review:6.12-30` | #authorization-privacy |
| AS-28 | authorization-server | must | NOT RUN | `control:declare`, `control:declare` | #conformance |
| AS-29 | authorization-server | must | NOT RUN | `fixture:local-equivalent-capture` | #conformance |
| AS-30 | authorization-server | must | NOT RUN | `control:declare`, `input:capability:owner-narrowing`, `fixture:staged-wildcard-selection`, `fixture:declared-wildcard-fields`, `control:seed`, `control:declare`, `control:owner-review`, `product-answered:authorization.review`, `control:clients`, `control:clock`, `control:lifecycleDeployment`, `control:selectionFixture.disclosureTemplate` | #request-resolution |
| AS-31 | authorization-server | must | NOT RUN | `control:submitRetentionSelection`, `input:capability:owner-narrowing` | #conformance |
| AS-32 | authorization-server | must | NOT RUN | `fixture:staged-wildcard-selection`, `control:owner-review`, `control:lifecycleDeployment`, `control:selectionFixture.resultDelivery`, `control:owner-review`, `fixture:local-equivalent-capture`, `control:seed` | #authorization-result |
| AS-33 | authorization-server | must | NOT RUN | `control:seed` | #conformance |
| AS-34 | authorization-server | must | NOT RUN | `control:renderLocalizedConsent`, `control:renderLocalizedConsent`, `input:capability:owner-narrowing` | #display-language |
| AS-35 | authorization-server | should | NOT RUN | `control:lifecycleDeployment` | #conformance |
| AS-36 | authorization-server | must | NOT RUN | `control:lifecycleDeployment`, `input:review:6.10-7`, `input:review:6.10-8`, `input:review:6.10-9`, `input:review:6.10-10` | #ai-training-consent |
| AS-37 | authorization-server | must | NOT RUN | `control:lifecycleDeployment` | #processing-authority |
| AS-38 | authorization-server | must | NOT RUN | `input:review:6.9-6` | #conformance |
| AS-39 | authorization-server | must | NOT RUN | `control:lifecycleDeployment`, `input:review:7.21-19`, `control:seed` | #grant-lifecycle |
| AS-40 | authorization-server | must | NOT RUN | `control:lifecycleDeployment` | #conformance |
| AS-41 | authorization-server | must | NOT RUN | `control:lifecycleDeployment`, `input:review:7.15-11`, `input:review:7.15-12` | #ending-paths |
| AS-42 | authorization-server | must | NOT RUN | `control:lifecycleDeployment` | #conformance |
| AS-43 | authorization-server | must | NOT RUN | `control:lifecycleDeployment`, `input:review:7.18-28`, `input:review:7.18-29` | #erasure |
| AS-44 | authorization-server | must | NOT RUN | `control:lifecycleDeployment`, `input:review:7.23-2`, `input:review:7.23-30`, `input:review:7.23-31`, `input:review:7.23-32` | #lifecycle-durability |
| AS-45 | authorization-server | must | NOT RUN | `input:capability:owner-narrowing`, `control:clients`, `control:clock`, `control:selectionFixture.disclosureTemplate`, `control:seed`, `control:lifecycleDeployment` | #recipient-commitments |
| AS-46 | authorization-server | must | NOT RUN | `control:lifecycleDeployment`, `input:review:7.12-2`, `input:review:7.12-3` | #grant-narrowing |
| AS-47 | authorization-server | must | NOT RUN | `control:lifecycleDeployment`, `control:seed` | #lifecycle-recovery |
| AS-48 | authorization-server | must | NOT RUN | `control:selectionFixture.declarationFetch` | #conformance |
| AS-49 | authorization-server | must | NOT RUN | `control:selectionFixture.renderInert` | #conformance |
| AS-50 | authorization-server | must | NOT RUN | `control:offerUrlHostedClientIdentity` | #conformance |
| AS-51 | authorization-server | must | NOT RUN | `fixture:local-equivalent-capture`, `input:capability:owner-narrowing`, `fixture:seeded-streams`, `control:declare`, `control:declare`, `control:seed` | #conformance |
| AS-52 | authorization-server | must | NOT RUN | `control:owner-review`, `input:capability:par`, `control:identities`, `input:capability:representative-approval`, `input:statement-list`, `control:selectionFixture.redirectValidation`, `control:selectionFixture.declarationActivity`, `control:selectionCapabilitiesArePublic`, `control:declare`, `control:owner-review`, `input:capability:owner-narrowing`, `input:statement-list`, `control:owner-review`, `control:seed`, `input:statement-list`, `input:review:6.12-30` | #authorization-privacy |
| AS-53 | authorization-server | must | NOT RUN | `control:seed`, `input:capability:owner-narrowing`, `product-answered:authorization.review`, `control:declare` | #conformance |
| AS-54 | authorization-server | must | NOT RUN | `control:owner-review`, `control:owner-review`, `input:capability:par`, `control:identities`, `input:statement-list` | #conformance |
| AS-55 | authorization-server | must | NOT RUN | `input:statement-list`, `control:owner-review`, `input:capability:par`, `control:identities`, `input:review:6.12-30` | #conformance |
| AS-56 | authorization-server | must | NOT RUN | `control:selectionFixture.disclosureTemplate` | #conformance |
| AS-57 | authorization-server | must | NOT RUN | `input:statement-list`, `control:owner-review`, `control:owner-review` | #conformance |
| RS-2 | resource-server | must | NOT RUN | `control:seed`, `control:lifecycleDeployment`, `input:capability:live-passthrough`, `fixture:seeded-streams`, `fixture:equivalent-issued-grants`, `control:seed`, `fixture:excluded-reference-blob`, `fixture:excluded-reference-blob` | #resource-server-interface |
| RS-3 | resource-server | must | NOT RUN | `control:seed`, `control:lifecycleDeployment`, `fixture:local-equivalent-capture`, `input:capability:live-passthrough` | #token-introspection |
| RS-4 | resource-server | must | NOT RUN | `control:tokenWithIntrospectedKind`, `control:lifecycleDeployment`, `fixture:local-equivalent-capture` | #token-introspection |
| RS-5 | resource-server | must | NOT RUN | `product-answered:resource-records.owner-filter`, `fixture:retained-range-filter-declaration` | #list-records |
| RS-6 | resource-server | must | NOT RUN | `fixture:disposable-context-stream`, `fixture:disposable-context-stream`, `control:seed`, `fixture:disposable-context-stream`, `control:seed` | #errors |
| RS-9 | resource-server | must | NOT RUN | `fixture:retained-range-filter-declaration`, `input:capability:RS-9/owner-view-and-fields-are-mutually-exclusive`, `input:review:8.12-11` | #list-records |
| RS-11 | resource-server | must | ERROR | `suite-error` | #api-versioning |
| RS-12 | resource-server | must | NOT RUN | `control:foreignSubjectOwnerToken` | #resource-server-interface |
| RS-14 | resource-server | must | NOT RUN | `control:declare`, `input:capability:views` | #stream-metadata |
| RS-15 | resource-server | must | ERROR | `suite-error` | #stream-metadata |
| RS-16 | resource-server | must | ERROR | `suite-error` | #protected-resource-metadata |
| RS-17 | resource-server | must | NOT RUN | `input:capability:provenance-policy` | #conformance |
| RS-18 | resource-server | must | NOT RUN | `input:capability:signed-blob-redirect`, `fixture:excluded-reference-blob`, `fixture:excluded-reference-blob` | #conformance |
| RS-19 | resource-server | must | ERROR | `suite-error`, `suite-error` | #conformance |
| RS-20 | resource-server | must | NOT RUN | `control:seed`, `control:seed`, `control:seed`, `fixture:seeded-streams`, `control:seed`, `control:clock` | #conformance |
| RS-21 | resource-server | must | NOT RUN | `fixture:mutable-owner-witness-records`, `fixture:disposable-context-stream`, `fixture:disposable-context-stream`, `control:seed`, `input:capability:live-passthrough`, `input:capability:live-passthrough`, `fixture:disposable-context-stream`, `control:issueMultiInstanceGrant`, `control:seed`, `control:seed`, `control:seed` | #conformance |
| RS-22 | resource-server | must | NOT RUN | `control:seed`, `fixture:local-equivalent-capture`, `control:seed` | #conformance |
| RS-23 | resource-server | must | NOT RUN | `control:seed`, `control:identities`, `control:resourceReferenceFixture`, `control:seed`, `control:seed`, `control:seed`, `input:capability:multi-instance`, `input:capability:multi-instance`, `fixture:seeded-streams` | #conformance |
| RS-24 | resource-server | must | NOT RUN | `fixture:local-equivalent-capture` | #conformance |
| RS-25 | resource-server | must | NOT RUN | `fixture:frozen-issuer-instance-handles`, `control:seed`, `fixture:single-instance-client-read` | #conformance |
| RS-26 | resource-server | must | NOT RUN | `control:declare`, `control:seed`, `control:seed`, `control:sparseProjectionFixture` | #conformance |
| RS-27 | resource-server | must | NOT RUN | `control:openProviderAction` | #existing-permissions |
| RS-28 | resource-server | must | NOT RUN | `input:capability:evidence-profiles`, `input:capability:evidence-profiles`, `control:evidenceBindingFixture` | #conformance |
| RS-29 | resource-server | must | NOT RUN | `control:lifecycleDeployment`, `input:review:6.9-6` | #conformance |
| RS-30 | resource-server | must | NOT RUN | `control:seed`, `control:seed`, `control:seed`, `control:sparseProjectionFixture`, `fixture:local-equivalent-capture` | #conformance |
| RS-31 | resource-server | must | NOT RUN | `control:seed` | #conformance |
| RS-32 | resource-server | must | NOT RUN | `control:seed` | #conformance |
| RS-33 | resource-server | must | NOT RUN | `control:issueMultiInstanceGrant`, `control:seed` | #conformance |

## All requirements

Case evidence summarizes the registered cases. The requirement outcome also includes this role’s mapped MUST clauses.

| Requirement | Role | Level | Case evidence | Outcome | Spec anchor |
| --- | --- | --- | --- | --- | --- |
| AS-1 | authorization-server | must | INCONCLUSIVE | INCONCLUSIVE — `rerun` | #conformance |
| AS-2 | authorization-server | must | FAIL | FAIL — `violation` | #authorization-privacy |
| AS-3 | authorization-server | must | NOT RUN | NOT RUN — `control:seed` | #grant |
| AS-4 | authorization-server | must | NOT RUN | NOT RUN — `fixture:staged-wildcard-selection` | #grant |
| AS-5 | authorization-server | must | NOT RUN | NOT RUN — `control:selectionPresetForControl` | #selection-request |
| AS-6 | authorization-server | must | INCONCLUSIVE | INCONCLUSIVE — `rerun` | #selection-request |
| AS-7 | authorization-server | must | NOT RUN | NOT RUN — `input:capability:pre-registered-public` | #client-claims |
| AS-8 | authorization-server | must | NOT RUN | NOT RUN — `input:capability:live-passthrough` | #revocation |
| AS-9 | authorization-server | must | NOT RUN | NOT RUN — `fixture:local-equivalent-capture` | #token-introspection |
| AS-10 | authorization-server | must | NOT RUN | NOT RUN — `control:reissueAgainstConsumedGrant` | #access-modes |
| AS-11 | authorization-server | must | NOT RUN | FAIL — `violation` | #conformance |
| AS-12 | authorization-server | must | NOT RUN | NOT RUN — `input:capability:AS-12/view-within-declared-schema` | #views |
| AS-13 | authorization-server | must | NOT RUN | NOT RUN — `fixture:temporal-sort-declarations` | #views |
| AS-14 | authorization-server | must | FAIL | FAIL — `violation` | #ai-training-consent |
| AS-15 | authorization-server | must | NOT RUN | NOT RUN — `fixture:seeded-streams` | #grant |
| AS-16 | authorization-server | must | NOT RUN | NOT RUN — `control:providerNativeResourceId` | #declaration-acceptance |
| AS-17 | authorization-server | may | UNCOVERED | NOT APPLICABLE | #errors |
| AS-18 | authorization-server | must | NOT APPLICABLE | NOT RUN — `fixture:local-equivalent-capture` | #token-introspection |
| AS-19 | authorization-server | must | PASS | PASS | #conformance |
| AS-20 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #access-modes |
| AS-21 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #errors |
| AS-22 | authorization-server | must | NOT RUN | NOT RUN — `control:selectionFixture.declaredSourceKind` | #display-text-languages |
| AS-23 | authorization-server | must | NOT RUN | NOT RUN — `control:selectionFixture.representativeApproval` | #representative-approval |
| AS-24 | authorization-server | must | INCONCLUSIVE | INCONCLUSIVE — `rerun` | #conformance |
| AS-25 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #conformance |
| AS-26 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #conformance |
| AS-27 | authorization-server | must | NOT RUN | NOT RUN — `fixture:local-equivalent-capture` | #authorization-privacy |
| AS-28 | authorization-server | must | NOT RUN | NOT RUN — `control:declare` | #conformance |
| AS-29 | authorization-server | must | NOT RUN | NOT RUN — `fixture:local-equivalent-capture` | #conformance |
| AS-30 | authorization-server | must | NOT RUN | NOT RUN — `control:declare` | #request-resolution |
| AS-31 | authorization-server | must | NOT RUN | NOT RUN — `control:submitRetentionSelection` | #conformance |
| AS-32 | authorization-server | must | NOT RUN | NOT RUN — `fixture:staged-wildcard-selection` | #authorization-result |
| AS-33 | authorization-server | must | NOT RUN | NOT RUN — `control:seed` | #conformance |
| AS-34 | authorization-server | must | NOT RUN | NOT RUN — `control:renderLocalizedConsent` | #display-language |
| AS-35 | authorization-server | should | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #conformance |
| AS-36 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #ai-training-consent |
| AS-37 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #processing-authority |
| AS-38 | authorization-server | must | UNCOVERED | NOT RUN — `input:review:6.9-6` | #conformance |
| AS-39 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #grant-lifecycle |
| AS-40 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #conformance |
| AS-41 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #ending-paths |
| AS-42 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #conformance |
| AS-43 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #erasure |
| AS-44 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #lifecycle-durability |
| AS-45 | authorization-server | must | NOT RUN | NOT RUN — `input:capability:owner-narrowing` | #recipient-commitments |
| AS-46 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #grant-narrowing |
| AS-47 | authorization-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #lifecycle-recovery |
| AS-48 | authorization-server | must | NOT RUN | NOT RUN — `control:selectionFixture.declarationFetch` | #conformance |
| AS-49 | authorization-server | must | NOT RUN | NOT RUN — `control:selectionFixture.renderInert` | #conformance |
| AS-50 | authorization-server | must | NOT RUN | NOT RUN — `control:offerUrlHostedClientIdentity` | #conformance |
| AS-51 | authorization-server | must | NOT RUN | NOT RUN — `fixture:local-equivalent-capture` | #conformance |
| AS-52 | authorization-server | must | NOT RUN | NOT RUN — `control:owner-review` | #authorization-privacy |
| AS-53 | authorization-server | must | NOT RUN | NOT RUN — `control:seed` | #conformance |
| AS-54 | authorization-server | must | NOT RUN | NOT RUN — `control:owner-review` | #conformance |
| AS-55 | authorization-server | must | NOT RUN | NOT RUN — `input:statement-list` | #conformance |
| AS-56 | authorization-server | must | NOT RUN | NOT RUN — `control:selectionFixture.disclosureTemplate` | #conformance |
| AS-57 | authorization-server | must | NOT RUN | NOT RUN — `input:statement-list` | #conformance |
| RS-1 | resource-server | must | FAIL | FAIL — `violation` | #resource-server-interface |
| RS-2 | resource-server | must | NOT RUN | NOT RUN — `control:seed` | #resource-server-interface |
| RS-3 | resource-server | must | NOT RUN | NOT RUN — `control:seed` | #token-introspection |
| RS-4 | resource-server | must | NOT RUN | NOT RUN — `control:tokenWithIntrospectedKind` | #token-introspection |
| RS-5 | resource-server | must | NOT RUN | NOT RUN — `product-answered:resource-records.owner-filter` | #list-records |
| RS-6 | resource-server | must | PASS | NOT RUN — `fixture:disposable-context-stream` | #errors |
| RS-7 | resource-server | must | FAIL | FAIL — `violation` | #list-records |
| RS-8 | resource-server | must | INCONCLUSIVE | FAIL — `violation` | #list-records |
| RS-9 | resource-server | must | NOT RUN | NOT RUN — `fixture:retained-range-filter-declaration` | #list-records |
| RS-10 | resource-server | must | PASS | PASS | #list-records |
| RS-11 | resource-server | must | NOT RUN | ERROR — `suite-error` | #api-versioning |
| RS-12 | resource-server | must | NOT RUN | NOT RUN — `control:foreignSubjectOwnerToken` | #resource-server-interface |
| RS-13 | resource-server | should | PASS | PASS | #resource-server-interface |
| RS-14 | resource-server | must | NOT RUN | NOT RUN — `control:declare` | #stream-metadata |
| RS-15 | resource-server | must | PASS | ERROR — `suite-error` | #stream-metadata |
| RS-16 | resource-server | must | NOT RUN | ERROR — `suite-error` | #protected-resource-metadata |
| RS-17 | resource-server | must | NOT RUN | NOT RUN — `input:capability:provenance-policy` | #conformance |
| RS-18 | resource-server | must | NOT RUN | NOT RUN — `input:capability:signed-blob-redirect` | #conformance |
| RS-19 | resource-server | must | PASS | ERROR — `suite-error` | #conformance |
| RS-20 | resource-server | must | NOT RUN | NOT RUN — `control:seed` | #conformance |
| RS-21 | resource-server | must | NOT RUN | NOT RUN — `fixture:mutable-owner-witness-records` | #conformance |
| RS-22 | resource-server | must | NOT RUN | NOT RUN — `control:seed` | #conformance |
| RS-23 | resource-server | must | NOT RUN | NOT RUN — `control:seed` | #conformance |
| RS-24 | resource-server | must | NOT RUN | NOT RUN — `fixture:local-equivalent-capture` | #conformance |
| RS-25 | resource-server | must | NOT RUN | NOT RUN — `fixture:frozen-issuer-instance-handles` | #conformance |
| RS-26 | resource-server | must | NOT RUN | NOT RUN — `control:declare` | #conformance |
| RS-27 | resource-server | must | NOT RUN | NOT RUN — `control:openProviderAction` | #existing-permissions |
| RS-28 | resource-server | must | NOT RUN | NOT RUN — `input:capability:evidence-profiles` | #conformance |
| RS-29 | resource-server | must | NOT RUN | NOT RUN — `control:lifecycleDeployment` | #conformance |
| RS-30 | resource-server | must | NOT RUN | NOT RUN — `control:seed` | #conformance |
| RS-31 | resource-server | must | NOT RUN | NOT RUN — `control:seed` | #conformance |
| RS-32 | resource-server | must | NOT RUN | NOT RUN — `control:seed` | #conformance |
| RS-33 | resource-server | must | NOT RUN | NOT RUN — `control:issueMultiInstanceGrant` | #conformance |

## Clause coverage

Each item lists its mapped normative clauses, the evidence gaps for MUSTs with no cases, and any registered cases missing from the run. See `requirements.json` for each clause’s result by role.

Full inventory at this revision: `docs/reference/conformance-normative-matrix.md`.

### AS-1 (INCONCLUSIVE)

Clauses: `6.0-1`, `10.3-2`

Uncovered MUST clauses:

- `6.0-1`: Covers an unsupported detail and an invalid Core detail. Use the defining profile's public validation vectors for each other supported detail type.

### AS-2 (FAIL)

Clauses: `5.3-7`, `6.11-3`, `6.11-14`, `6.11-19`, `6.11-20`, `6.12-1`, `6.12-2`, `6.12-3`, `6.12-4`, `6.12-5`, `6.12-6`, `6.12-7`, `6.12-8`, `6.12-9`, `6.12-10`, `6.12-11`, `6.12-12`, `6.12-13`, `6.12-14`, `6.12-15`, `6.12-16`, `6.12-17`, `6.12-18`, `6.12-19`, `6.12-20`, `6.12-21`, `6.12-22`, `6.12-23`, `6.12-24`, `6.12-25`, `6.12-26`, `6.12-27`, `6.12-28`, `6.12-29`, `6.12-30`, `6.12-31`, `6.12-32`, `6.12-33`, `6.12-34`, `6.17-1`

Uncovered MUST clauses:

- `5.3-7`: Checks public temporal capability, including a stream that declares only cursor_field. Other selection parameters and private declaration eligibility are unobserved here.
- `6.11-3`: Confirms rejection and binding error with a declared view. The capture requires an independently available view fixture and does not exercise an AS that supports no views.
- `6.11-14`: Checks public temporal capability, including a stream that declares only cursor_field. An otherwise valid request against a privately accepted declaration must defer to owner review and may not be rejected publicly for this reason.
- `6.11-20`: Covers an explicit stream request. Submit an independently accepted declaration with the preset row changed to omit both fields and view, then retain the declaration rejection.
- `6.12-1`: Covers matched interactive, PAR and OIDC prompt=none captures when supplied. Other deployed entry points, raw wire size and systematic timing remain unverified.
- `6.12-2`: Checks authority-verification order in one ordinary completed approval. Other authority decisions and representative capacities need separate captures.
- `6.12-3`: Requires independently public source capabilities. The unmapped AS-2/declared-field-accepted case is a positive staging control. Private eligibility and other public invalidities are unobserved.
- `6.12-4`: Compares every response to a registered and an unregistered synthetic callback at each reported entry point. Entry points the deployment does not report are unobserved.
- `6.12-5`: Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state.
- `6.12-6`: Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state.
- `6.12-7`: Covers a synthetic unavailable instance. Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request.
- `6.12-8`: Covers a synthetic unavailable instance. Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request.
- `6.12-9`: Traces an early public capability decision while connection eligibility changes. Other public capabilities and private states remain unobserved.
- `6.12-10`: Checks the public decision and its dependencies in two private eligibility states. Other response paths remain unobserved.
- `6.12-11`: Compares the trust record and outbound retrieval audit before and after one request naming an unaccepted synthetic source. Other request members that could name an authority are unobserved.
- `6.12-12`: Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources.
- `6.12-13`: Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources.
- `6.12-14`: Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority.
- `6.12-15`: Covers the observed owner-only diagnostic and matched interactive refusal. Repeat for every supported cause and examine optional authorization to disclose.
- `6.12-16`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.
- `6.12-17`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.
- `6.12-18`: Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified.
- `6.12-19`: Tests synthetic inventory markers in one initial OAuth result. Add distinct unapproved-source, stream and instance markers to each supported initial, refresh and companion result channel.
- `6.12-20`: Covers a successful initial Core result after declining a stream. Refresh, companion grants and non-token result channels need separate captures.
- `6.12-21`: Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified.
- `6.12-22`: Covers three specified entry-point forms. Inventory every other supported entry point and attach the synthetic owner and client traces or record it as unverified.
- `6.12-23`: The receipt discloses no owner outcome. Correlate a normal pushed request with the later owner authentication and resolution trace to verify when the target read protected state.
- `6.12-24`: Checks equivalence and no OAuth authorization outcome in two ordinary accepted receipts. Inspect additional response fields and any claimed owner eligibility semantics in the deployed binding.
- `6.12-25`: Covers the valid public PAR receipt, with no owner-interaction error. Separately compare publicly invalid synthetic requests with the binding's documented error responses.
- `6.12-26`: Covers missing interaction in OIDC prompt=none, with an independently captured authenticated owner control. Other supported noninteractive bindings require their own captures.
- `6.12-27`: Compares status, body, callback, headers and transaction observations across two normal OIDC fixture eligibility states.
- `6.12-28`: Compares one OIDC login_hint without an owner session with an authenticated owner control. Repeat for other identity hints and supported bindings.
- `6.12-29`: Compares observable status, headers, redirect, captured body and transaction state when all three captures are supplied. Other entry points, raw wire size and systematic timing remain unverified.
- `6.12-30`: Methodology review only. A reviewer assesses the deployment's independent timing measurement on isolated synthetic flows: matched variants, randomized order, clock and sample method, response boundaries, detection limit and measured paths. The finding states an explicit outcome and its partial scope. A few samples never establish that no timing difference exists.
- `6.12-31`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.
- `6.12-32`: The existing fixture captures owner and client responses. Capture the first owner-specific resolution event and the earlier authorization boundary from a correlated execution trace.
- `6.12-33`: An ineligibility result is observed during ordinary review. Change eligibility after the final review has been staged and capture the same ordering in the replacement flow.
- `6.12-34`: Compare the tested eligibility denial and owner decline, including the private explanation. Repeat with a stale explicit handle and inspect each client-visible result.

### AS-3 (NOT RUN)

Clauses: `6.3-3`, `7.1-1`, `7.2-2`, `7.2-16`, `7.2-18`, `8.3-9`, `10.3-1`

Uncovered MUST clauses:

- `7.2-16`: The AS case searches the issued grant for the claim text. The RS case compares a field-narrowed list read, and a read naming an omitted field that a claim also names, with and without claims. Other enforcement terms (time window, resources, instances) and bound display text are unobserved.
- `7.2-18`: The normative StreamGrant name row supplies this rule. Checks grants observed for one unnarrowed wildcard selection. Other selection and issuance paths are unobserved.
- `8.3-9`: Checks initial separated Core issuance and the same grant after an independent declaration change. Other bindings, optional or empty scope fixture variants, and co-located enforcement remain separate.
- `10.3-1`: Operator-held archived audit records show one controlled change to one synthetic stored grant. They include an original and an independently authorized wider grant as controls, and a separate decision for each role. The design of integrity protection at every storage and transport boundary remains an explicit review finding, because Core prescribes no signature or encoding and one trial cannot show the other boundaries. A passing trial supplies partial evidence. A corrupted grant that is accepted without widening access, or records missing any control, are unverified.

### AS-4 (NOT RUN)

Clauses: `6.11-19`, `7.2-6`

Uncovered MUST clauses:

- `7.2-6`: Checks resolution of one omitted, uniquely eligible handle before approval. Exercise multiple eligible handles, explicit owner choice and a resources request separately.

### AS-5 (NOT RUN)

Clauses: `6.11-3`, `6.11-20`, `6.11-22`

Uncovered MUST clauses:

- `6.11-3`: Confirms rejection and binding error with a declared view. The capture requires an independently available view fixture and does not exercise an AS that supports no views.
- `6.11-20`: Covers an explicit stream request. Submit an independently accepted declaration with the preset row changed to omit both fields and view, then retain the declaration rejection.

### AS-6 (INCONCLUSIVE)

Clauses: `6.6-2`, `A.0-1`

Uncovered MUST clauses:

- `6.6-2`: Uses a complete detail and compares it with the same request missing purpose_description. Local-policy refusals may leave acceptance unverified. Consent display is unobserved.
- `A.0-1`: Uses a complete detail and compares it with the same request missing purpose_description. Local-policy refusals may leave acceptance unverified. Consent display is unobserved.

### AS-7 (NOT RUN)

Clauses: `5.4-2`, `5.4-3`, `5.6-7`, `5.10-7`, `6.1-1`, `6.1-2`, `6.1-4`, `6.1-5`, `6.1-6`, `6.1-7`, `6.1-9`, `6.1-10`, `6.1-11`, `6.1-12`, `6.2-2`, `6.3-1`, `6.4-1`, `6.6-3`, `7.2-10`

Uncovered MUST clauses:

- `5.6-7`: Checks declared meanings for an owner-entered date and a source-recorded event instant, plus controlled source-date wording when the date has no declared meaning. Equivalent or localized wording still needs review.
- `5.10-7`: Machine half only: compares visible text and structure of a declaration label holding ordinary text with literal delimiters and entity-looking aliases against a plain-text control, in each sink the fixture reports. Human review of the output construction and of every sink remains required.
- `6.1-5`: Exercises requester names from registration, validated binding, inline metadata and the fallback, plus software statements when configured. Other metadata members and trust registries remain unobserved.
- `6.1-6`: Checks displayed name and identifier fallback on one consent surface.
- `6.1-9`: Observes the active and absent local registry signal on one review. Other trust signals and the distinction as perceived by owners need separate evidence.
- `6.1-10`: Where domain verification is displayed, compare the stated domain in the requester row with the verified domain in the synthetic verification record.
- `6.1-11`: Compares renderer snapshots for an unverified client with no asset approval, an approved proxied copy and a verified client. The monogram is advisory. Other rendering surfaces and browser requests are unobserved.
- `6.3-1`: Checks actual attribution and captured presentation treatment for one claim. Human review assesses how distinctly the consent surface communicates the difference.
- `6.4-1`: Compares the client claim with a field limit, purpose and source description. Clarity and distinctions among the remaining categories require review.
- `6.6-3`: Checks transmitted text and the custom-purpose description on final review. Human review determines whether the wording is understandable.
- `7.2-10`: Checks the exact submitted commitments and requesting client in the staged artifact, including the digest where the wire format defines one. Rendered presentation, approval mutation, and retained consent evidence require independent observations.

### AS-8 (NOT RUN)

Clauses: `2.2-3`, `10.2-2`, `10.2-8`, `10.8-12`

Uncovered MUST clauses:

- `2.2-3`: Operator-held records show one signed access token, its single revocation and one same-path read before and after it, with a same-scope control. They do not cover other token or signing types, grant-level revocation, refresh tokens or other paths. A deployment with no self-contained tokens, or records that miss any control, earns no credit. The AS case reads only AS records. The RS case reads RS records and uses AS records for timing.
- `10.2-2`: Operator-held records show one signed access token, its single revocation and one same-path read before and after it, with a same-scope control. They do not cover other token or signing types, grant-level revocation, refresh tokens or other paths. A deployment with no self-contained tokens, or records that miss any control, earns no credit. The AS case reads only AS records. The RS case reads RS records and uses AS records for timing.
- `10.2-8`: The ordinary single-use-only exchange checks refresh ineligibility. Family-wide inactive introspection still requires evidence for every linked bearer.

### AS-9 (NOT RUN)

Clauses: `8.3-22`, `10.2-4`, `10.2-5`

Uncovered MUST clauses:

- `8.3-22`: Checks the required Core client and owner context for ordinary separated responses. Other token configurations and the full RFC 7662 field contract require separate evidence.
- `10.2-4`: Family linkage is tested through reuse revocation; the `expires_in`/`exp` derivation and omission rules are not, and would need a target that can issue a non-expiring access token.

### AS-10 (NOT RUN)

Clauses: `7.8-1`, `7.8-3`, `7.8-4`

Uncovered MUST clauses:

- `7.8-3`: The first Core token becomes inactive and cannot read at the deadline. Other bearers in companion bindings that permit successors require separate observations.
- `7.8-4`: Tests a second issuance decision outside the refresh family when the adapter reaches that path. Successor tokens and read-window behavior are unobserved here.

### AS-11 (FAIL)

Clauses: `4.6-7`, `4.6-8`, `7.1-1`, `7.2-1`

Uncovered MUST clauses:

- `4.6-7`: The RS case checks compound record id values and one encoded path round trip. The AS case issues a canonical compound resource entry that holds a literal percent escape and requires the issued grant to keep it unchanged, not decoded. Other escapes, private declarations and the AS handling of response record ids remain unobserved.
- `4.6-8`: Checks public compound-key admission against a valid canonical grant and five noncanonical spellings: extra whitespace, a numeric component, an escape the canonical serialization would not write, a percent-encoded entry and a bare component. The selection fixture has no private compound-key declaration, so the same refusals for a private declaration remain unobserved.
- `7.2-1`: Validates the issued allowlist shape, uniqueness, required-field containment and one nested selector. Whether every authorized field is a declared top-level name is unobserved.

### AS-12 (NOT RUN)

Clauses: `5.8-2`

Every MUST-level clause under this item has at least one case.

### AS-13 (NOT RUN)

Clauses: `5.3-4`, `5.8-3`

Uncovered MUST clauses:

- `5.8-3`: Recorded as MUST-equivalent because Section 9 AS item 13 states it as one; the spec's own sentence here carries no RFC 2119 keyword, so the binding level is the conformance list's rather than this subsection's. The covering case exercises the field-widening half against a target whose view evolves after issuance; the re-consent half binds a consent flow the suite cannot drive.

### AS-14 (FAIL)

Clauses: `6.8-1`, `6.8-2`, `6.8-3`, `6.9-7`

Uncovered MUST clauses:

- `6.8-1`: The duplicate control uses an unregistered URI. Distinguishing duplicate detection from unsupported-value rejection requires a registered and advertised permission.
- `6.8-2`: The OAuth/RAR controls exercise malformed, unknown and reserved permission values. Mixed supported and unsupported values require a registered and advertised permission.
- `6.8-3`: Discovery compares the received metadata with the independently registered identifiers. Issuance and implementation of the complete defining contract require separate evidence.
- `6.9-7`: Exercises public metadata and one ordinary selection binding while the permission remains reserved. Other authorization entry points are unobserved.

### AS-15 (NOT RUN)

Clauses: `6.3-2`, `7.2-6`, `7.2-7`, `7.2-10`, `7.2-15`, `7.2-16`, `7.2-17`

Uncovered MUST clauses:

- `6.3-2`: Checks the exact submitted commitments and requesting client in the staged artifact, including the digest where the wire format defines one. Rendered presentation, approval mutation, and retained consent evidence require independent observations.
- `7.2-6`: Checks resolution of one omitted, uniquely eligible handle before approval. Exercise multiple eligible handles, explicit owner choice and a resources request separately.
- `7.2-7`: Checks the required fields, configured grant expiry, and exact date-time bounds with controlled inclusive and exclusive wording. Explicit resources on a bounded stream, processing permissions, and other artifact wording need separate evidence.
- `7.2-10`: Checks the exact submitted commitments and requesting client in the staged artifact, including the digest where the wire format defines one. Rendered presentation, approval mutation, and retained consent evidence require independent observations.
- `7.2-16`: The AS case searches the issued grant for the claim text. The RS case compares a field-narrowed list read, and a read naming an omitted field that a claim also names, with and without claims. Other enforcement terms (time window, resources, instances) and bound display text are unobserved.
- `7.2-17`: The case rejects approval of a revision the AS never issued. It never makes a previously valid revision stale, nor changes instance eligibility after review, so the stale-after-change obligation is not exercised. Missing case: approve a revision after eligibility changes.

### AS-16 (NOT RUN)

Clauses: `5.3-1`, `5.10-2`, `5.10-3`, `5.10-4`, `5.10-5`, `5.10-6`, `5.10-7`, `5.10-9`, `10.1-1`

Uncovered MUST clauses:

- `5.3-1`: What the AS treated as authenticated is an internal trust decision; from outside, an accepted and a rejected declaration differ only by whether consent proceeded, which does not discriminate this clause.
- `5.10-3`: Restates 5.3-1 as an acceptance obligation; what the AS relied on internally is not observable from a request outcome.
- `5.10-5`: Reads the AS's own retrieval audit for three synthetic pointers on a reserved host: URL scheme, credential headers, a policy decision before each connection, failure on an outside redirect and no remote schema retrieval. TLS validation and the connection-bound address check beyond the audit record are unobserved.
- `5.10-6`: Compares each audited hop's recorded policy decision, its allowed addresses and the connection address and order, including later hops. It trusts the deployment's audit; it does not independently observe the socket.
- `5.10-7`: Machine half only: compares visible text and structure of a declaration label holding ordinary text with literal delimiters and entity-looking aliases against a plain-text control, in each sink the fixture reports. Human review of the output construction and of every sink remains required.
- `5.10-9`: The RS case checks the client metadata projection. The AS cases keep an issued grant fixed after a view gains a field and after a declaration changes its required-field floor, read through introspection and refresh. Other current declaration capabilities (new fields, streams, instances, time fields) remain unobserved.

### AS-17 (NOT APPLICABLE)

No clause in sections 4-8 or 10 maps to this item.

### AS-18 (NOT RUN)

Clauses: `2.2-1`, `8.3-1`, `8.3-8`, `9.1-18`, `10.2-1`

Uncovered MUST clauses:

- `2.2-1`: Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence.
- `8.3-1`: Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence.
- `8.3-8`: Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence.
- `9.1-18`: Checks unauthenticated refusal and the initial Core client context in one authenticated response. Other credential types and client-facing surfaces are unobserved here.
- `10.2-1`: The captured separated read demonstrates enforcement of one frozen authorization fact. RS authentication and a complete per-request AS trace to rule out a second lookup remain unobserved.

### AS-19 (PASS)

Clauses: `10.2-6`

Every MUST-level clause under this item has at least one case.

### AS-20 (NOT RUN)

Clauses: `7.21-6`, `10.2-4`, `10.2-7`, `10.2-8`

Uncovered MUST clauses:

- `7.21-6`: Expired and revoked access tokens and a superseded refresh token are exercised. Other token/proof binding variants remain unverified.
- `10.2-4`: Family linkage is tested through reuse revocation; the `expires_in`/`exp` derivation and omission rules are not, and would need a target that can issue a non-expiring access token.
- `10.2-7`: Rotation and replay revocation are tested. That refresh issuance and family revocation are serialized is an internal ordering property that no black-box case can observe.
- `10.2-8`: The ordinary single-use-only exchange checks refresh ineligibility. Family-wide inactive introspection still requires evidence for every linked bearer.

### AS-21 (NOT RUN)

Clauses: `7.7-3`, `10.2-9`

Uncovered MUST clauses:

- `7.7-3`: The AS reader is exercised with known valid records and three unsupported examples. The RS cases present an unsupported grant schema version, an unrecognized authorization detail type and missing, conflicting or unknown instance bindings, and require a refusal before any read. They judge the RS enforcement context, not a persisted store, so an independently deployed RS reader of persisted state needs its own deployment evidence. Explicit migrations and other stored shapes are unobserved.
- `10.2-9`: The upgrade exercises one bearer per ordinary family. Package-bound credentials and families with additional bearers require their own persisted-linkage evidence.

### AS-22 (NOT RUN)

Clauses: `4.2-3`, `5.5-1`, `5.5-2`, `5.5-3`, `5.5-4`, `5.5-5`, `5.5-6`, `5.5-7`, `6.7-1`, `6.7-2`

Uncovered MUST clauses:

- `5.5-4`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.
- `5.5-5`: Observes the language attributed to one plain declaration label on final review. Other members and surfaces remain unobserved.
- `6.7-1`: Observes the client selection, redeemed grant and subsequent record read for connector provenance. The AS case sends a selection with no source.kind and compares the issued grant's source.kind with the retained declaration's kind, read apart from any grant. The kind in retained consent evidence, introspection and a client-asserted kind in a request remain unobserved.

### AS-23 (NOT RUN)

Clauses: `7.5-1`

Uncovered MUST clauses:

- `7.5-1`: Reads one ordinary approval and one unauthorized attempt from the AS's own records. How the deployment establishes authority, each narrower-purpose or narrower-scope variant, agreement among several grantors, approval-surface wording that differs from the policy's labels, and later authority checks on reads or grant management need review against the deployment's authority policy.

### AS-24 (INCONCLUSIVE)

Clauses: `7.0-1`

Every MUST-level clause under this item has at least one case.

### AS-25 (NOT RUN)

Clauses: `7.15-3`, `7.18-30`, `7.21-2`, `10.8-1`, `10.8-2`, `10.8-3`, `10.8-5`, `10.8-7`, `10.8-8`

Uncovered MUST clauses:

- `10.8-1`: Current and superseded refresh tokens are exercised over one grant. Other access tokens, multi-grant refresh families and scope variants remain unverified.

### AS-26 (NOT RUN)

Clauses: `10.8-4`

Every MUST-level clause under this item has at least one case.

### AS-27 (NOT RUN)

Clauses: `5.3-6`, `5.6-3`, `6.12-1`, `6.12-2`, `6.12-3`, `6.12-4`, `6.12-5`, `6.12-6`, `6.12-7`, `6.12-8`, `6.12-9`, `6.12-10`, `6.12-11`, `6.12-12`, `6.12-13`, `6.12-14`, `6.12-15`, `6.12-16`, `6.12-17`, `6.12-18`, `6.12-19`, `6.12-20`, `6.12-21`, `6.12-22`, `6.12-23`, `6.12-24`, `6.12-25`, `6.12-26`, `6.12-27`, `6.12-28`, `6.12-29`, `6.12-30`, `6.12-31`, `6.12-32`, `6.12-33`, `6.12-34`

Uncovered MUST clauses:

- `5.6-3`: Covers undeclared and nested fields, absent format and format time, and numeric types with a date annotation. Accepts nullable date and date-time controls. Type and format interactions through schema applicators are unobserved.
- `6.12-1`: Covers matched interactive, PAR and OIDC prompt=none captures when supplied. Other deployed entry points, raw wire size and systematic timing remain unverified.
- `6.12-2`: Checks authority-verification order in one ordinary completed approval. Other authority decisions and representative capacities need separate captures.
- `6.12-3`: Requires independently public source capabilities. The unmapped AS-2/declared-field-accepted case is a positive staging control. Private eligibility and other public invalidities are unobserved.
- `6.12-4`: Compares every response to a registered and an unregistered synthetic callback at each reported entry point. Entry points the deployment does not report are unobserved.
- `6.12-5`: Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state.
- `6.12-6`: Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state.
- `6.12-7`: Covers a synthetic unavailable instance. Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request.
- `6.12-8`: Covers a synthetic unavailable instance. Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request.
- `6.12-9`: Traces an early public capability decision while connection eligibility changes. Other public capabilities and private states remain unobserved.
- `6.12-10`: Checks the public decision and its dependencies in two private eligibility states. Other response paths remain unobserved.
- `6.12-11`: Compares the trust record and outbound retrieval audit before and after one request naming an unaccepted synthetic source. Other request members that could name an authority are unobserved.
- `6.12-12`: Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources.
- `6.12-13`: Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources.
- `6.12-14`: Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority.
- `6.12-15`: Covers the observed owner-only diagnostic and matched interactive refusal. Repeat for every supported cause and examine optional authorization to disclose.
- `6.12-16`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.
- `6.12-17`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.
- `6.12-18`: Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified.
- `6.12-19`: Tests synthetic inventory markers in one initial OAuth result. Add distinct unapproved-source, stream and instance markers to each supported initial, refresh and companion result channel.
- `6.12-20`: Covers a successful initial Core result after declining a stream. Refresh, companion grants and non-token result channels need separate captures.
- `6.12-21`: Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified.
- `6.12-22`: Covers three specified entry-point forms. Inventory every other supported entry point and attach the synthetic owner and client traces or record it as unverified.
- `6.12-23`: The receipt discloses no owner outcome. Correlate a normal pushed request with the later owner authentication and resolution trace to verify when the target read protected state.
- `6.12-24`: Checks equivalence and no OAuth authorization outcome in two ordinary accepted receipts. Inspect additional response fields and any claimed owner eligibility semantics in the deployed binding.
- `6.12-25`: Covers the valid public PAR receipt, with no owner-interaction error. Separately compare publicly invalid synthetic requests with the binding's documented error responses.
- `6.12-26`: Covers missing interaction in OIDC prompt=none, with an independently captured authenticated owner control. Other supported noninteractive bindings require their own captures.
- `6.12-27`: Compares status, body, callback, headers and transaction observations across two normal OIDC fixture eligibility states.
- `6.12-28`: Compares one OIDC login_hint without an owner session with an authenticated owner control. Repeat for other identity hints and supported bindings.
- `6.12-29`: Compares observable status, headers, redirect, captured body and transaction state when all three captures are supplied. Other entry points, raw wire size and systematic timing remain unverified.
- `6.12-30`: Methodology review only. A reviewer assesses the deployment's independent timing measurement on isolated synthetic flows: matched variants, randomized order, clock and sample method, response boundaries, detection limit and measured paths. The finding states an explicit outcome and its partial scope. A few samples never establish that no timing difference exists.
- `6.12-31`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.
- `6.12-32`: The existing fixture captures owner and client responses. Capture the first owner-specific resolution event and the earlier authorization boundary from a correlated execution trace.
- `6.12-33`: An ineligibility result is observed during ordinary review. Change eligibility after the final review has been staged and capture the same ordering in the replacement flow.
- `6.12-34`: Compare the tested eligibility denial and owner decline, including the private explanation. Repeat with a stale explicit handle and inspect each client-visible result.

### AS-28 (NOT RUN)

Clauses: `5.6-5`, `5.6-6`, `5.6-8`, `5.6-10`, `5.6-11`, `5.6-12`

Uncovered MUST clauses:

- `5.6-5`: Checks one whole-period date window for the exact inclusive start, exclusive end, matched day, and wider contents. Alternative language and other period shapes need review.
- `5.6-6`: The captured period review detects controlled claims that all contents are inside the dates. Other presentations and equivalent language need review.
- `5.6-10`: Checks a fixed start and inclusion of future arrivals on a captured since-only date window. Other valid wording needs review.
- `5.6-11`: The captured since-only review detects a controlled rolling-window claim. Other presentations and equivalent language need review.
- `5.6-12`: Checks bounded and since-only date reviews describing changed record dates. Other temporal formats and alternate language need review.

### AS-29 (NOT RUN)

Clauses: `7.4-1`

Uncovered MUST clauses:

- `7.4-1`: Checks repeated consent and two independent sectors for one synthetic subject and instance scope. Grantor IDs, reassignment to other subjects, and all response channels remain unobserved.

### AS-30 (NOT RUN)

Clauses: `6.13-1`, `6.13-2`, `6.13-3`, `6.14-1`, `6.14-2`, `6.14-3`, `6.14-4`, `6.14-5`, `6.14-6`, `6.14-7`, `6.14-8`, `6.14-9`, `6.15-1`, `6.15-2`, `6.15-3`, `6.15-4`, `6.15-5`, `6.15-6`, `6.15-7`, `6.15-8`, `6.15-9`, `6.15-10`, `6.15-11`, `6.15-12`, `6.15-13`, `6.15-14`, `6.15-16`, `6.15-17`, `6.15-18`, `6.15-19`, `6.16-1`, `6.16-2`, `6.16-3`, `6.16-4`, `6.16-5`, `6.16-6`, `6.16-7`, `6.16-8`, `6.16-9`, `6.16-10`, `6.16-11`, `6.16-12`, `6.16-13`, `6.16-14`, `6.16-15`, `6.16-16`, `6.16-17`, `6.16-18`, `6.16-19`, `6.16-20`

Uncovered MUST clauses:

- `6.13-1`: The cases observe explicit field and stream wildcard expansion in review. Preset expansion, instance and resource resolution and the timing of owner choices are unobserved.
- `6.13-2`: Exercises explicit stream, temporal, purpose and retention constraints for a normal synthetic client. Preset, view, representative, and processing-permission outcomes are separate variants.
- `6.13-3`: Exercises explicit stream, temporal, purpose and retention constraints for a normal synthetic client. Preset, view, representative, and processing-permission outcomes are separate variants.
- `6.14-1`: Tests the effective ceiling before and after narrowing. Review the operation order showing expansion and floor inclusion before choices and minimum checks.
- `6.14-2`: Checks the exact narrowed fields, time bounds and sole eligible handle. Exercise multi-instance and resource narrowing, views and wildcards in separate fixtures.
- `6.14-3`: Checks the exact narrowed fields, time bounds and sole eligible handle. Exercise multi-instance and resource narrowing, views and wildcards in separate fixtures.
- `6.14-4`: Checks that a schema-required field does not make its stream compulsory. Other required property and client minimum combinations need separate evidence.
- `6.14-7`: Checks no fields, streams, instance, source or resources are substituted in the issued example. Repeat with explicit instance and resource lists.
- `6.14-8`: Checks explicit scope and commitments, including removal of a declined stream between the choices and final review. Presets, views, representatives, and processing permissions need separate evidence.
- `6.14-9`: Checks controlled English labels for an optional stream whose schema has a required field. Inspect alternative wording, implicit choices, localized review, and other consent layouts.
- `6.15-4`: Covers one field minimum and a finite date window. Repeat for unbounded requests, fractional instant windows, and multi-stream choices.
- `6.15-5`: Distinguishes the authorized client's named minimum from the retained schema floor in one resolved row. Repeat with no explicit minimum and inspect the recorded minimum inputs.
- `6.15-7`: Exercises date minimum errors against a retained date consent_time_field, including a date-time range and date-time minimum on it, which only the declaration makes wrong, beside a valid date-bounded request. Under per-owner declaration acceptance that variant fails only on a client-visible refusal beside its accepted control or a grant issued in review; otherwise it is Not verified, because the suite does not establish the privacy equivalence of Core 1216, 1228 and 1232. A stream with no consent_time_field is a different duty (6.15-9). Run the corresponding date-time minimum grammar and private declaration capability variants separately.
- `6.15-9`: Exercises date minimum errors and an untimed stream. Run the corresponding date-time minimum grammar and private declaration capability variants separately.
- `6.15-10`: Covers one field minimum and a finite date window. Repeat for unbounded requests, fractional instant windows, and multi-stream choices.
- `6.15-13`: Compares OAuth error descriptions with four private fixture identifiers. Indirect descriptions of existence still need review.
- `6.15-17`: Covers public minimum syntax and separate authenticated ineligibility. Use a privately accepted declaration whose minimum cannot be met to observe this combined path.
- `6.15-18`: The tested empty stream still issues the allowed minimum. Review the decision trace for independence from collection status and completeness, and compare those fixture states separately.
- `6.15-19`: Checks a matched exact approval and refusal one nanosecond inside either bound of a required stream. Other date-time forms, calendar windows and optional minima remain unobserved. Verify lexical preservation with an independent read of the retained minimum.
- `6.16-1`: Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review.
- `6.16-2`: Uses recipient terms from the current request and observes final review. Repeat with independently authorized, versioned standing terms and conflicting request terms.
- `6.16-3`: Reads the terms identity and version retained for one approved selection. Other acceptance and persistence paths need separate captures.
- `6.16-4`: Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review.
- `6.16-5`: Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review.
- `6.16-6`: Observes refusal or the Core constraints rendered for one synthetic owner condition. Other conditions and representations remain unobserved.
- `6.16-7`: For each supported companion that adds recipient terms, trace a synthetic term from its documented representation through recipient acceptance, final review, and the resulting grant or evidence.
- `6.16-8`: Checks continuous access on data narrowing. Repeat with single_use and the same client, policy and data changes.
- `6.16-9`: The mapped case reads the actual final review for a synthetic explicit purpose. Exercise a resolved standing purpose and the Appendix A presentation path separately.
- `6.16-11`: The mapped case reads the actual final review for one explicit retention term. Exercise versioned standing retention and both expiry actions separately.
- `6.16-13`: Compares one configured expiry with the final review, approval artifact, revision, retained consent, and issued grant. Other expiry policies need separate evidence.
- `6.16-15`: Checks the initial final review for the restriction using the deployer's tested wording in one language. Other wording and languages go to human review.
- `6.16-16`: Checks whether tested wording in the initial final review conveys both the independent-recipient restriction and processing on the client's behalf. Other wording and languages go to human review.
- `6.16-17`: Checks full tested statements in the initial review and any locally captured explanation in one language. Review untested wording, other languages and uncaptured explanations by hand.
- `6.16-18`: Compares tested held-data wording across the initial review and any explanation opened locally before approval. The captured retention terms determine which statements apply. Human review covers unobserved terms, facets that depend on uncaptured explanations, alternate wording and languages, deletion controls whose availability is unknown, and grants with processing permissions.
- `6.16-19`: Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority.
- `6.16-20`: Checks issuance history for a field later removed by its owner. Other temporary scope expansion needs separate evidence.

### AS-31 (NOT RUN)

Clauses: `6.16-2`, `7.24-2`, `7.24-3`

Uncovered MUST clauses:

- `6.16-2`: Uses recipient terms from the current request and observes final review. Repeat with independently authorized, versioned standing terms and conflicting request terms.
- `7.24-2`: A valid positive whole-day duration is accepted and representative invalid forms are refused at authorization. Any normalized value retained in the issued grant is outside this request case.

### AS-32 (NOT RUN)

Clauses: `7.2-5`, `7.3-1`, `7.3-2`, `7.3-3`, `7.3-4`, `7.3-5`, `7.3-7`, `7.3-9`, `7.3-10`, `7.3-11`, `7.3-12`, `7.3-13`, `7.3-14`, `8.3-9`

Uncovered MUST clauses:

- `7.2-5`: Checks initial separated Core issuance and the same grant after an independent declaration change. Other bindings, optional or empty scope fixture variants, and co-located enforcement remain separate.
- `7.3-1`: Counts complete results on Core code issuance, ordinary refresh and a two-child companion package. Other supported issuance and companion paths remain unobserved. The wildcard trial also counts the result for a single wildcard field selection.
- `7.3-2`: Checks the grant shape and complete comparison with observed issued grant facts across refresh and a companion package. Profile-defined terms and other supported issuance paths remain unobserved. The wildcard trial compares fields with the unnarrowed owner review.
- `7.3-3`: Rejects observed lossy summaries or changed grants in ordinary refresh and companion issuance. Other issuance and profile-defined result paths remain unobserved.
- `7.3-4`: Compares all observed immutable facts and independently scoped package fields, instances and resources. Terms absent from the issued grants, such as processing or selected temporal constraints, remain unverified.
- `7.3-5`: Covers a successful initial Core result after declining a stream. Refresh, companion grants and non-token result channels need separate captures.
- `7.3-7`: Observes a token shaped like a claim set naming an extra stream, with the result omitting it. An MCP tool listing, other token shapes and the original request as inference sources remain unobserved.
- `7.3-9`: Both issue and refresh paths exercise a two-child package. Other supported companion bindings remain unobserved.
- `7.3-10`: Both package exchanges preserve disjoint field, instance and resource scopes. Additional supported companion bindings remain unobserved.
- `7.3-11`: The separate publisher check compares two normal child dispatches to their frozen source, client and resource associations. Other child sets and bindings require their own evidence.
- `7.3-12`: Compares the original facts with authenticated introspection after ordinary refresh and the exercised package refresh. Other companion or initial issuance paths remain unobserved.
- `7.3-13`: Compares one ordinary result trace, its callback, and a fresh code redeemed without the client's proof. Other delivery channels and client kinds are unobserved.
- `7.3-14`: Tests synthetic inventory markers in one initial OAuth result. Add distinct unapproved-source, stream and instance markers to each supported initial, refresh and companion result channel.
- `8.3-9`: Checks initial separated Core issuance and the same grant after an independent declaration change. Other bindings, optional or empty scope fixture variants, and co-located enforcement remain separate.

### AS-33 (NOT RUN)

Clauses: `8.4-1`

Uncovered MUST clauses:

- `8.4-1`: Checks one explicitly linked Core issuer at its canonical public metadata path. Other configured issuers and advertised detail combinations remain separate.

### AS-34 (NOT RUN)

Clauses: `6.5-1`, `6.5-2`, `6.5-3`, `6.5-4`, `6.5-5`, `7.2-11`, `7.2-12`, `7.2-14`

Uncovered MUST clauses:

- `6.5-1`: Exercises one otherwise valid consent flow with an unsupported requested language. Other authorization entry points are unobserved.
- `6.5-3`: Observes an owner preference, ordered regional lookup, one malformed request tag and case-insensitive fallback for one declaration label. Other declaration members and malformed tag shapes are unobserved.
- `7.2-11`: Compares one localized declaration label rendered to the owner with the value read from the artifact and revision input. Other declaration fields are unobserved.
- `7.2-12`: Compares a localized label and its chosen language with the artifact and revision input. Other language maps are unobserved.
- `7.2-14`: Checks one localized label and one ordinary narrowed disclosure. Review earlier-step text, rendered claims and optional profile terms separately.

### AS-35 (NOT RUN)

Clauses: `7.8-5`

Every MUST-level clause under this item has at least one case.

### AS-36 (NOT RUN)

Clauses: `6.10-1`, `6.10-2`, `6.10-3`, `6.10-4`, `6.10-5`, `6.10-6`, `6.10-7`, `6.10-8`, `6.10-9`, `6.10-10`

Uncovered MUST clauses:

- `6.10-1`: A received description establishes the wire field. Review whether the text identifies the model type, functions and service or recipient.
- `6.10-3`: The captured label is bound to the training term. Review its wording in the owner's language.
- `6.10-7`: The obligation governs what the authorization server shows or retains during owner review, which the black-box adapter cannot observe.
- `6.10-8`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `6.10-9`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `6.10-10`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.

### AS-37 (NOT RUN)

Clauses: `7.9-1`, `7.9-2`, `7.9-3`, `7.9-4`

Every MUST-level clause under this item has at least one case.

### AS-38 (NOT RUN)

Clauses: `6.9-6`

Uncovered MUST clauses:

- `6.9-6`: An operator's own use of the data it holds in its AS or RS role is an attestation. No request, adapter fixture or client capture can show that no training job reads that data, so the suite offers no case and never reports a pass. Reproduce the review with the operator-training-use procedure: inventory training jobs and their inputs, trace a seeded synthetic dataset, and compare each use with a training grant issued to the operator as a client.

### AS-39 (NOT RUN)

Clauses: `7.18-30`, `7.21-1`, `7.21-2`, `7.21-3`, `7.21-4`, `7.21-5`, `7.21-6`, `7.21-7`, `7.21-8`, `7-1715-0`, `7-1715-0b`, `7.21-9`, `7.21-10`, `7.21-11`, `7.21-12`, `7.21-13`, `7.21-14`, `7.21-15`, `7.21-16`, `7.21-17`, `7.21-18`, `7.21-19`, `7.21-20`, `7.21-21`, `7.21-22`, `7.21-23`, `7.21-24`, `7.21-25`, `7.21-26`, `7.21-27`, `7.22-1`, `7.22-2`, `7.22-2b`, `7.22-3`, `7.22-4`, `7.22-5`, `7.22-6`, `7.22-7`, `7.22-8`, `7.22-9`, `7.22-10`

Uncovered MUST clauses:

- `7.21-1`: One public-client query and write refusal are exercised. Other authentication modes and operation shapes remain unverified.
- `7.21-3`: The client's own capture of public-client lifecycle requests is checked for one grant_id. A client that sent none stays unverified. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.
- `7.21-4`: Corrected to the client role: the clause states what a write names, and the AS's refusal of a malformed request is 7.21-5. Only writes the client captured are judged. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.
- `7.21-5`: Refusals recorded for a malformed request, a missing grant_id, instruction_id, reported_at or retained_until, an unknown report, disposition or token_type_hint value, and a request carrying both report and pdpp_disposition must each be HTTP 400 invalid_request. A missing token is not judged. The 7.21-25 date checks stay with their own case. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.
- `7.21-6`: Expired and revoked access tokens and a superseded refresh token are exercised. Other token/proof binding variants remain unverified.
- `7.21-7`: Compares the authentication method name the confidential client used with its registered token-endpoint method. Secrets, assertion signatures and key material are not observable. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.
- `7.21-8`: Records of the operator's own DPoP-bound access-token requests cover acceptance with a valid proof and refusals, one departure at a time, for a missing proof, another key, another method, another endpoint and another access token. The client case judges the client's own captured DPoP-bound lifecycle requests for a proof made with the token's bound key, a jti, an asymmetric algorithm and a current time. Proof signatures, refresh-token and recovery-token binding and other key and algorithm variants remain unverified. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.
- `7.21-9`: The audience and jti of the client's captured assertions are checked. The assertion signature and an absent versus empty jti are not observable. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.
- `7.21-10`: Refusal of a wrong audience and of an empty jti is read from the operator's records. An assertion with the jti member absent is not told apart from an empty one. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.
- `7.21-11`: Refusal of a reused jti is read from the operator's records while the first assertion's exp still holds. An assertion without exp has no observable validity window. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.
- `7.21-12`: Only the client's captured DPoP-bound requests are judged for htm and htu, never a foreign proof found in an AS audit. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.
- `7.21-13`: Only the client's captured requests for a DPoP-bound access or recovery token are judged. The expected digest comes from the independent credential record. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.
- `7.21-14`: Records cover refusal of a missing proof, another key, method, endpoint or token hash, a missing jti, an unsigned or symmetric algorithm, a stale iat and a jti reused inside the window. The proof signature and the embedded key are not observable from sanitized claims and remain unverified. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.
- `7.21-15`: A token disabled before its first use must be refused as invalid_token. A token already presented, and the compromise trigger itself, are not covered. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.
- `7.21-17`: One observed recovery after a refused disabled token covers the public-client path. The confidential-client path and a client that never needed recovery stay unverified. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.
- `7.21-19`: The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation.
- `7.22-1`: Checks the linked AS's Core recovery metadata. Recovery request validation and end-to-end functionality are covered separately where supplied.
- `7.22-2`: The AS refusal cases exercise mixed ordinary/recovery details and injected processing terms. Separately, the client case checks the original outgoing recovery request for all forbidden detail and authority fields.
- `7.22-9`: The AS case checks that introspection reports the recovery token inactive. The RS case presents it on one record read after an ordinary token of another grant read successfully. Other RS operations (single records, blobs, sync) are unobserved.
- `7.22-10`: Recovery is compared against the grant inventory, read decisions and a closed single-use window. Reopening supported processing authority remains unverified.

### AS-40 (NOT RUN)

Clauses: `7.17-2`

Uncovered MUST clauses:

- `7.17-2`: A lifecycle query received before a terminal event and computed after acknowledgement uses current state. Other event types and assessment paths remain unverified.

### AS-41 (NOT RUN)

Clauses: `7.15-1`, `7.15-2`, `7.15-3`, `7.15-4`, `7.15-5`, `7.15-6`, `7.15-7`, `7.15-8`, `7.15-9`, `7.15-10`, `7.15-11`, `7.15-12`, `7.15-13`, `7.15-14`, `7.15-15`, `7.15-16`, `7.15-17`, `7.15-18`

Uncovered MUST clauses:

- `7.15-1`: Owner disconnect choice and effect are tested for continuous and consumed grants. Other owner ending interfaces and package scopes remain unverified.
- `7.15-2`: Continuous, consumed, offered and already-ended grants are exercised. The explicit wording that distinguishes planned endings from dispositions for ended grants remains unverified.
- `7.15-5`: The decommission fixture exercises four known grants. Completeness across separate processing permissions and other hidden scopes remains unverified.
- `7.15-7`: Both undelivered stages are warned for. The owner-visible warning wording remains review evidence.
- `7.15-8`: The tested disconnect submission omits one required disposition. No evidence covers every programmatic owner-ending interface.
- `7.15-9`: Disconnect is submitted with one disposition missing. Other ending interfaces remain unverified.
- `7.15-10`: Disconnect review is sampled. Effects on other interactive owner-ending surfaces remain unverified.
- `7.15-11`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `7.15-12`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `7.15-13`: The case covers an election accepted before a declared restore and applies it at natural expiry. Other grant endings and recovery paths remain unverified.
- `7.15-14`: A pre-expiry election preserves ordinary reads and a positive held-data assessment. Real client use and supported processing issuance remain unverified.
- `7.15-18`: Later keep, a repeated advance election and an immediate retry leave the instruction unchanged. Other owner action and recovery paths remain unverified.

### AS-42 (NOT RUN)

Clauses: `7.9-3`, `7.15-15`, `7.21-25`, `7.21-26`, `7.21-27`, `P1-4`, `P6-2`, `P6-3`

Every MUST-level clause under this item has at least one case.

### AS-43 (NOT RUN)

Clauses: `7.18-1`, `7.18-2`, `7.18-3`, `7.18-4`, `7.18-5`, `7.18-6`, `7.18-7`, `7.18-8`, `7.18-9`, `7.18-10`, `7.18-11`, `7.18-12`, `7.18-13`, `7.18-14`, `7.18-15`, `7.18-16`, `7.18-17`, `7.18-18`, `7.18-19`, `7.18-20`, `7.18-21`, `7.18-22`, `7.18-23`, `7.18-24`, `7.18-25`, `7.18-26`, `7.18-27`, `7.18-28`, `7.18-29`, `7.18-30`, `7.18-31`, `7.18-32`, `7.19-1`, `7.19-2`, `7.19-3`, `7.19-4`, `7.19-5`, `7.19-6`, `7.19-7`, `7.20-1`, `7.20-2`, `7.20-3`, `7.20-4`, `7.20-5`, `7.20-6`, `7.20-7`, `7.20-8`, `7.20-9`, `7.21-6`, `7.21-26`

Uncovered MUST clauses:

- `7.18-1`: The owner erasure acknowledgement and original instruction are compared after a disposable restart. Other origins of instructions and persistence failures remain unverified.
- `7.18-2`: Tests exercise later keep, retry, passage of the original expiry, and new grants. Reapproval of the original authorization and client handling of the remaining paths are unverified.
- `7.18-3`: The cases observe ordinary mixed derivatives. They do not observe deletion or regeneration of a model whose learned state consists of stored examples.
- `7.18-4`: After a client restart the regeneration case checks local storage for the old derivative immediately and processor storage for covered inputs and markers at the original deadline. Other derivative forms, backup histories and unobserved processor stores remain unverified.
- `7.18-5`: Immediate practicable cessation, late receipt and earlier retention are sampled on declared job surfaces.
- `7.18-8`: The tests exercise first receipt and an earlier retention ceiling for observed copies, plus one backup, processor and legal-retention path. The processor path includes a mixed derivative and a client restart on either side of receipt. The adapter reads the controlled processor’s storage and compares its confirmations with the reopened client record. Untested acquisition paths and inaccessible processor stores remain unverified.
- `7.18-10`: Redelivery does not restart the bound. Acknowledgement, forwarding and other AS record changes remain unverified.
- `7.18-13`: For records still held at interruption, the three clock fixtures check the recorded miss and compare any captured completion report with the receipt-based deadline and observed late disposal. Silence is allowed. Other reporting paths, including later lifecycle recovery, remain unverified.
- `7.18-14`: Ordinary use is blocked and legal use succeeds on the event and unknown end fixtures. Other work modes, retention bases and downstream sinks remain unverified.
- `7.18-15`: Outbound reports preserve the scope, basis, and stated end. Durable client record storage of those terms remains unverified.
- `7.18-16`: The stored exception uses the supplied date, condition or unknown despite changes in reporting availability. Coverage across persistence restarts and additional legal bases remains unverified.
- `7.18-17`: An observed lifecycle report contains scope and basis when allowed. The tested prohibition and absence of current authentication produce no valid report. Late reporting after renewed authentication remains unverified.
- `7.18-18`: Compares the client's durable record of one instruction with the fixture's own observations of receipt, stopped use, completed disposal and relay to one processor, and checks the record holds no covered data. The content of recorded exceptions is observed by the CL-23 legal-retention cases. Missed deadlines, backups, other holders and the retention of records after the data is gone are unobserved.
- `7.18-22`: Durable acceptance and first return are read for one ordinary grant. Other entry points, recovery and persisted backend variants remain unverified.
- `7.18-23`: The case reads separate delayed receipt, completion and legal-exception event times for one recovery-authenticated grant. Other authentication and event combinations remain unverified.
- `7.18-24`: One structured ordinary delete surface states covered fields and applicable ordinary exclusions. Other owner surfaces, consent types and the wording of unstructured notices remain unverified.
- `7.18-25`: One structured ordinary owner surface states delivery on answer and daily attempts while running and holding. Other owner surfaces and free-text notices remain unverified.
- `7.18-26`: The structured ordinary delete surface distinguishes an attempt from delivery and states the lack of a delay bound. Other owner surfaces and unstructured statements remain unverified.
- `7.18-27`: The structured ordinary delete surface describes both finite and unlimited retention during a permanent outage. The consequences for processing grants and other owner surfaces remain unverified.
- `7.18-28`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `7.18-29`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.
- `7.18-31`: One ordinary owner view observes each stage, including retained and completed. Decommission covers offered, recorded, sent and reported receipt. Other affected scopes and owner surfaces remain unverified.
- `7.18-32`: The owner display is exercised after first return and authenticated receipt. Other pre-receipt stages remain unverified.
- `7.19-1`: One processor sink receives the approved purpose and retention terms. Contract enforceability and additional processors or purposes remain unverified.
- `7.19-2`: One processor receives structured use and erasure terms, then an actual relay and confirmation. The complete set of downstream duties and additional processors remain unverified.
- `7.19-3`: One processor sink receives the ordinary training restriction. The legal agreement, actual downstream training behavior and profile-specific terms remain unverified.
- `7.19-4`: The ordinary delivery case distinguishes independent use at a controlled recipient. Review the agreements and purposes of other processors.
- `7.19-5`: One observed processor receives its instruction. Multiple and nested processors remain unverified.
- `7.19-7`: For one processor, the client’s confirmation record is reopened after a restart and compared with the receiver’s capture. Other retry patterns and multiple or nested processors remain unverified.
- `7.20-1`: The registered-recipient trial covers its instrumented record channel. Other channels and complete profile conformance require deployment evidence.
- `7.20-3`: The retention-only trial needs a registered disclosure control. Existing ordinary-grant cases exercise the other proposed substitutes.
- `7.20-4`: A synthetic learned-parameter retention and egress indicator exercises only the registered training path. Real learned-parameter lineage and erasure exceptions need separate review.
- `7.20-8`: The observed delivery is limited to a controlled obligation. Review the scope of the actual legal obligation independently.
- `7.20-9`: The recorded fields and prohibited-record control are executable. Review whether the deployed legal rule requires or prohibits the record.
- `7.21-6`: Expired and revoked access tokens and a superseded refresh token are exercised. Other token/proof binding variants remain unverified.

### AS-44 (NOT RUN)

Clauses: `7.17-1`, `7.18-2`, `7.23-1`, `7.23-2`, `7.23-3`, `7.23-4`, `7.23-5`, `7.23-6`, `7.23-7`, `7.23-8`, `7.23-9`, `7.23-10`, `7.23-11`, `7.23-12`, `7.23-13`, `7.23-14`, `7.23-15`, `7.23-16`, `7.23-17`, `7.23-18`, `7.23-19`, `7.23-20`, `7.23-21`, `7.23-22`, `7.23-23`, `7.23-24`, `7.23-25`, `7.23-26`, `7.23-27`, `7.23-28`, `7.23-29`, `7.23-30`, `7.23-31`, `7.23-32`, `7.23-33`, `7.23-34`, `7.23-35`, `7.23-36`, `7.23-37`, `10.8-6`, `10.8-9`, `10.8-10`

Uncovered MUST clauses:

- `7.17-1`: Effective erasure is tested during ordered and restored state. Other issuance or read states remain unverified.
- `7.18-2`: Tests exercise later keep, retry, passage of the original expiry, and new grants. Reapproval of the original authorization and client handling of the remaining paths are unverified.
- `7.23-1`: A structured owner surface discloses the identified undetected path and its effects on a fixture topology. Independently exercising that path and testing other deployments remain unverified.
- `7.23-2`: The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation.
- `7.23-3`: Owner erasure is observed across an owner acknowledgement, a controlled write fault and disposable reopen. An acknowledged family delete is read back after intact replica takeover and durable reopen. Other terminal events and acknowledgement paths remain unverified.
- `7.23-4`: Cases order direct lifecycle query and write against earlier acknowledged owner actions. Direct token issuance, processing issuance and other history paths remain unverified.
- `7.23-5`: Declared restore, selected issuance paths, direct fan-out, lifecycle writes and history loss are exercised. Other declared paths and profile authority remain unverified.
- `7.23-6`: Direct lifecycle query, write and package fan-out exercise this ordering. Remaining enforcement paths and terminal event combinations are unverified.
- `7.23-7`: The AS is queried after a stale main-store restore and while a decision spans acknowledged revocation and stale replica takeover. An intact replica first returns active for the same token. Other failure domains and RS direct status paths remain unobserved.
- `7.23-8`: Restore and delayed response cannot extend the observed original read or cache limits. A backward RS wall-clock step cannot extend the observed lifetime for a records read. Standalone replay and other clock discontinuities remain unverified.
- `7.23-9`: Direct package fan-out is exercised. Other direct read enforcement paths remain unverified.
- `7.23-10`: Introspection, refresh, code, device code and re-delivery are exercised. Profile processing authority remains unverified.
- `7.23-11`: The selected stale main-store restore and history-loss paths are exercised.
- `7.23-12`: A stale advance election observed in a restored main store is exercised. A separate stale replica path remains unverified.
- `7.23-13`: Package fan-out, selected introspection-cache paths and a records read after stale restore beyond the original cache bound are exercised. Other declared enforcement stores remain unverified.
- `7.23-14`: The main-store restore and a stale replica with a previous advance election cannot establish current lifecycle state. A pending AS introspection also checks currency at stale replica takeover. Other declared failure domains and enforcement points remain unverified.
- `7.23-15`: An injected failure at the currency evidence write point must prevent owner erasure acknowledgement. Other terminal events, evidence mechanisms and history stores remain unverified.
- `7.23-16`: Lifecycle assessments and direct read fail closed in the exercised main-store, replica and unavailable-history conditions. Remaining enforcement paths and failure domains are unverified.
- `7.23-17`: The restored redemption and single-use window exercise covered durable facts. Binding and identifier allocation, refresh supersession and other durability boundaries remain unverified.
- `7.23-18`: Compares one grant identifier and one erasure instruction identifier exposed after a snapshot with those allocated after restoring it. Other rollback paths, mass allocation and undetected mechanisms are represented only by that restore control.
- `7.23-19`: Compares pairwise identifiers of synthetic owner and client pairs, before and after one declared restore, and refusal after the restore is not judged. Other declared paths and identifiers shown to other parties remain unobserved.
- `7.23-20`: The suite exercises stale restore and history loss over selected lifecycle and issuance paths. Profile issuance and additional failure domains remain unverified.
- `7.23-22`: Pending owner revocation with delete is exercised during main-store history loss. Other owner routes and declared loss paths remain unverified.
- `7.23-23`: The first recovered answer reflects the pending owner action. Interruption before initial acknowledgement and other persistence domains remain unverified.
- `7.23-24`: The pending owner stage is observed. The wording of the full implications for reads, processing and assessments remains review evidence.
- `7.23-25`: Under pending history loss, the structured owner statement names the bound and original cache and read deadlines. Other owner surfaces and unstructured wording remain unverified.
- `7.23-26`: Exercises one witnessed interruption of a combined ending and disposition in a three-grant disconnect, using keep and delete, owner readback, and lifecycle results after reopen and retry. It accepts either durable outcome of the unacknowledged write. Other owner actions, separate writes for one grant, and interruptions that prevent owner readback remain unverified.
- `7.23-27`: A two-child package disconnect demonstrates distinct pending and recorded outcomes. Other bulk owner actions remain unverified.
- `7.23-28`: A two-child package disconnect is exercised. Other partial multi-grant responses remain unverified.
- `7.23-29`: Pending and recorded stages are exercised on named paths. Other terminal event and owner surfaces remain unverified.
- `7.23-30`: The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation.
- `7.23-31`: The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation.
- `7.23-32`: The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation.
- `7.23-33`: A captured one-disk topology does not claim disk-loss survival. The case exercises one structured owner-facing declaration.
- `7.23-34`: One compaction pass exercises an unresolved legal-retention exception with old lifecycle authentication alongside an enabled control. Active processing bindings and other compaction, restore and storage domains remain unverified.
- `7.23-35`: One compaction pass preserves a legally retained instruction and exception, accepts the old query credential, and supports a recovery-authenticated correction. Other unresolved duties and compaction paths remain unverified.
- `7.23-36`: One declared restore after compaction and a durable reopen preserve the completed event and read refusal. Replay, later issuance and other compaction and restore paths remain unverified.
- `7.23-37`: One parsed terminal record is scanned after compaction for an observed synthetic source value. Other terminal record types, storage paths and encodings remain unverified.
- `10.8-6`: The package disconnect tests preserve the first ending of an already-revoked child and the recorded instruction on retry. Other revocation and expired-grant paths remain unverified.
- `10.8-9`: Retained request replay and two-child partial recording are observed. Complete persisted credential and scope fields before any effect remain unverified.
- `10.8-10`: A matching retry finishes an interrupted request. For one acknowledged family delete, AS introspection, the instruction and the owner receipt are checked on the promoted replica and after durable reopen alongside an active family. Internal transaction ordering and multi-grant family revocation remain unverified.

### AS-45 (NOT RUN)

Clauses: `6.16-1`, `6.16-2`, `6.16-3`, `6.16-4`, `6.16-5`, `6.16-6`, `6.16-7`, `6.16-8`, `6.16-9`, `6.16-10`, `6.16-11`, `6.16-12`, `6.16-13`, `6.16-14`, `6.16-15`, `6.16-16`, `6.16-17`, `6.16-18`, `6.16-19`, `6.16-20`

Uncovered MUST clauses:

- `6.16-1`: Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review.
- `6.16-2`: Uses recipient terms from the current request and observes final review. Repeat with independently authorized, versioned standing terms and conflicting request terms.
- `6.16-3`: Reads the terms identity and version retained for one approved selection. Other acceptance and persistence paths need separate captures.
- `6.16-4`: Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review.
- `6.16-5`: Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review.
- `6.16-6`: Observes refusal or the Core constraints rendered for one synthetic owner condition. Other conditions and representations remain unobserved.
- `6.16-7`: For each supported companion that adds recipient terms, trace a synthetic term from its documented representation through recipient acceptance, final review, and the resulting grant or evidence.
- `6.16-8`: Checks continuous access on data narrowing. Repeat with single_use and the same client, policy and data changes.
- `6.16-9`: The mapped case reads the actual final review for a synthetic explicit purpose. Exercise a resolved standing purpose and the Appendix A presentation path separately.
- `6.16-11`: The mapped case reads the actual final review for one explicit retention term. Exercise versioned standing retention and both expiry actions separately.
- `6.16-13`: Compares one configured expiry with the final review, approval artifact, revision, retained consent, and issued grant. Other expiry policies need separate evidence.
- `6.16-15`: Checks the initial final review for the restriction using the deployer's tested wording in one language. Other wording and languages go to human review.
- `6.16-16`: Checks whether tested wording in the initial final review conveys both the independent-recipient restriction and processing on the client's behalf. Other wording and languages go to human review.
- `6.16-17`: Checks full tested statements in the initial review and any locally captured explanation in one language. Review untested wording, other languages and uncaptured explanations by hand.
- `6.16-18`: Compares tested held-data wording across the initial review and any explanation opened locally before approval. The captured retention terms determine which statements apply. Human review covers unobserved terms, facets that depend on uncaptured explanations, alternate wording and languages, deletion controls whose availability is unknown, and grants with processing permissions.
- `6.16-19`: Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority.
- `6.16-20`: Checks issuance history for a field later removed by its owner. Other temporary scope expansion needs separate evidence.

### AS-46 (NOT RUN)

Clauses: `7.12-2`, `7.12-3`, `7.15-2`, `7.15-4`, `7.15-5`, `7.15-6`, `7.15-7`, `7.23-29`

Uncovered MUST clauses:

- `7.12-2`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `7.12-3`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `7.15-2`: Continuous, consumed, offered and already-ended grants are exercised. The explicit wording that distinguishes planned endings from dispositions for ended grants remains unverified.
- `7.15-5`: The decommission fixture exercises four known grants. Completeness across separate processing permissions and other hidden scopes remains unverified.
- `7.15-7`: Both undelivered stages are warned for. The owner-visible warning wording remains review evidence.
- `7.23-29`: Pending and recorded stages are exercised on named paths. Other terminal event and owner surfaces remain unverified.

### AS-47 (NOT RUN)

Clauses: `7.21-16`, `7.21-18`, `7.21-22`, `7.22-1`, `7.22-2`, `7.22-3`, `7.22-4`, `7.22-5`, `7.22-6`, `7.22-7`, `7.22-8`, `7.22-9`, `7.22-10`

Uncovered MUST clauses:

- `7.22-1`: Checks the linked AS's Core recovery metadata. Recovery request validation and end-to-end functionality are covered separately where supplied.
- `7.22-2`: The AS refusal cases exercise mixed ordinary/recovery details and injected processing terms. Separately, the client case checks the original outgoing recovery request for all forbidden detail and authority fields.
- `7.22-9`: The AS case checks that introspection reports the recovery token inactive. The RS case presents it on one record read after an ordinary token of another grant read successfully. Other RS operations (single records, blobs, sync) are unobserved.
- `7.22-10`: Recovery is compared against the grant inventory, read decisions and a closed single-use window. Reopening supported processing authority remains unverified.

### AS-48 (NOT RUN)

Clauses: `5.10-5`, `5.10-6`

Uncovered MUST clauses:

- `5.10-5`: Reads the AS's own retrieval audit for three synthetic pointers on a reserved host: URL scheme, credential headers, a policy decision before each connection, failure on an outside redirect and no remote schema retrieval. TLS validation and the connection-bound address check beyond the audit record are unobserved.
- `5.10-6`: Compares each audited hop's recorded policy decision, its allowed addresses and the connection address and order, including later hops. It trusts the deployment's audit; it does not independently observe the socket.

### AS-49 (NOT RUN)

Clauses: `5.10-7`

Uncovered MUST clauses:

- `5.10-7`: Machine half only: compares visible text and structure of a declaration label holding ordinary text with literal delimiters and entity-looking aliases against a plain-text control, in each sink the fixture reports. Human review of the output construction and of every sink remains required.

### AS-50 (NOT RUN)

Clauses: `6.1-2`

Every MUST-level clause under this item has at least one case.

### AS-51 (NOT RUN)

Clauses: `6.14-3`

Uncovered MUST clauses:

- `6.14-3`: Checks the exact narrowed fields, time bounds and sole eligible handle. Exercise multi-instance and resource narrowing, views and wildcards in separate fixtures.

### AS-52 (NOT RUN)

Clauses: `6.12-1`, `6.12-2`, `6.12-3`, `6.12-4`, `6.12-5`, `6.12-6`, `6.12-7`, `6.12-8`, `6.12-9`, `6.12-10`, `6.12-11`, `6.12-12`, `6.12-13`, `6.12-14`, `6.12-15`, `6.12-16`, `6.12-17`, `6.12-18`, `6.12-19`, `6.12-20`, `6.12-21`, `6.12-22`, `6.12-23`, `6.12-24`, `6.12-25`, `6.12-26`, `6.12-27`, `6.12-28`, `6.12-29`, `6.12-30`, `6.12-31`, `6.12-32`, `6.12-33`, `6.12-34`

Uncovered MUST clauses:

- `6.12-1`: Covers matched interactive, PAR and OIDC prompt=none captures when supplied. Other deployed entry points, raw wire size and systematic timing remain unverified.
- `6.12-2`: Checks authority-verification order in one ordinary completed approval. Other authority decisions and representative capacities need separate captures.
- `6.12-3`: Requires independently public source capabilities. The unmapped AS-2/declared-field-accepted case is a positive staging control. Private eligibility and other public invalidities are unobserved.
- `6.12-4`: Compares every response to a registered and an unregistered synthetic callback at each reported entry point. Entry points the deployment does not report are unobserved.
- `6.12-5`: Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state.
- `6.12-6`: Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state.
- `6.12-7`: Covers a synthetic unavailable instance. Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request.
- `6.12-8`: Covers a synthetic unavailable instance. Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request.
- `6.12-9`: Traces an early public capability decision while connection eligibility changes. Other public capabilities and private states remain unobserved.
- `6.12-10`: Checks the public decision and its dependencies in two private eligibility states. Other response paths remain unobserved.
- `6.12-11`: Compares the trust record and outbound retrieval audit before and after one request naming an unaccepted synthetic source. Other request members that could name an authority are unobserved.
- `6.12-12`: Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources.
- `6.12-13`: Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources.
- `6.12-14`: Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority.
- `6.12-15`: Covers the observed owner-only diagnostic and matched interactive refusal. Repeat for every supported cause and examine optional authorization to disclose.
- `6.12-16`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.
- `6.12-17`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.
- `6.12-18`: Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified.
- `6.12-19`: Tests synthetic inventory markers in one initial OAuth result. Add distinct unapproved-source, stream and instance markers to each supported initial, refresh and companion result channel.
- `6.12-20`: Covers a successful initial Core result after declining a stream. Refresh, companion grants and non-token result channels need separate captures.
- `6.12-21`: Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified.
- `6.12-22`: Covers three specified entry-point forms. Inventory every other supported entry point and attach the synthetic owner and client traces or record it as unverified.
- `6.12-23`: The receipt discloses no owner outcome. Correlate a normal pushed request with the later owner authentication and resolution trace to verify when the target read protected state.
- `6.12-24`: Checks equivalence and no OAuth authorization outcome in two ordinary accepted receipts. Inspect additional response fields and any claimed owner eligibility semantics in the deployed binding.
- `6.12-25`: Covers the valid public PAR receipt, with no owner-interaction error. Separately compare publicly invalid synthetic requests with the binding's documented error responses.
- `6.12-26`: Covers missing interaction in OIDC prompt=none, with an independently captured authenticated owner control. Other supported noninteractive bindings require their own captures.
- `6.12-27`: Compares status, body, callback, headers and transaction observations across two normal OIDC fixture eligibility states.
- `6.12-28`: Compares one OIDC login_hint without an owner session with an authenticated owner control. Repeat for other identity hints and supported bindings.
- `6.12-29`: Compares observable status, headers, redirect, captured body and transaction state when all three captures are supplied. Other entry points, raw wire size and systematic timing remain unverified.
- `6.12-30`: Methodology review only. A reviewer assesses the deployment's independent timing measurement on isolated synthetic flows: matched variants, randomized order, clock and sample method, response boundaries, detection limit and measured paths. The finding states an explicit outcome and its partial scope. A few samples never establish that no timing difference exists.
- `6.12-31`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.
- `6.12-32`: The existing fixture captures owner and client responses. Capture the first owner-specific resolution event and the earlier authorization boundary from a correlated execution trace.
- `6.12-33`: An ineligibility result is observed during ordinary review. Change eligibility after the final review has been staged and capture the same ordering in the replacement flow.
- `6.12-34`: Compare the tested eligibility denial and owner decline, including the private explanation. Repeat with a stale explicit handle and inspect each client-visible result.

### AS-53 (NOT RUN)

Clauses: `6.15-11`

Every MUST-level clause under this item has at least one case.

### AS-54 (NOT RUN)

Clauses: `6.12-29`, `6.12-31`

Uncovered MUST clauses:

- `6.12-29`: Compares observable status, headers, redirect, captured body and transaction state when all three captures are supplied. Other entry points, raw wire size and systematic timing remain unverified.
- `6.12-31`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.

### AS-55 (NOT RUN)

Clauses: `6.12-22`, `6.12-30`

Uncovered MUST clauses:

- `6.12-22`: Covers three specified entry-point forms. Inventory every other supported entry point and attach the synthetic owner and client traces or record it as unverified.
- `6.12-30`: Methodology review only. A reviewer assesses the deployment's independent timing measurement on isolated synthetic flows: matched variants, randomized order, clock and sample method, response boundaries, detection limit and measured paths. The finding states an explicit outcome and its partial scope. A few samples never establish that no timing difference exists.

### AS-56 (NOT RUN)

Clauses: `6.16-15`, `6.16-17`, `7.20-6`

Uncovered MUST clauses:

- `6.16-15`: Checks the initial final review for the restriction using the deployer's tested wording in one language. Other wording and languages go to human review.
- `6.16-17`: Checks full tested statements in the initial review and any locally captured explanation in one language. Review untested wording, other languages and uncaptured explanations by hand.

### AS-57 (NOT RUN)

Clauses: `6.12-17`, `6.12-31`, `6.12-34`

Uncovered MUST clauses:

- `6.12-17`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.
- `6.12-31`: Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.
- `6.12-34`: Compare the tested eligibility denial and owner decline, including the private explanation. Repeat with a stale explicit handle and inspect each client-visible result.

### RS-1 (FAIL)

Clauses: `8.8-1`, `8.12-20`, `8.12-21`, `8.12-22`, `8.12-23`, `8.13-4`, `8.15-4`, `8.15-5`, `8.15-6`

Uncovered MUST clauses:

- `8.8-1`: The linked case checks the list representation. The role assessment judges scoped stream membership and record counts under 8.L2071a.
- `8.12-20`: Ascending reads cover a frozen temporal field, differing offsets, sub-millisecond precision and ties. The no-field fixture covers default descending instance and key order. The opposite direction in each branch, temporal extremes and changing the declaration's cursor field after issuance remain unobserved.
- `8.12-21`: Checks one sparse owner list projection relative to a baseline. Other read surfaces and field values are unobserved.
- `8.12-23`: Checks continuing a multi-instance walk and ordinary client and owner cursor binding, including a supported owner exact filter and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved.
- `8.13-4`: Checks one listed identity, a nonexistent key on the same instance, an encoded compound key, and single-instance owner and client reads with and without the selector. The fixture does not exhaust canonical key encodings.
- `8.15-4`: Observes real blobs of the pinned instance whose reference lies outside the grant's streams, its field projection or its time window, each with the ordinary 404 blob_not_found and a control blob the same grant fetches byte for byte. A reference removed by revocation or deletion after discovery, and other grant filters, are not exercised.
- `8.15-5`: Content-Length is checked against the body only when present: the case cannot tell whether the length was known, so an omitted Content-Length is not a finding. `Accept-Ranges: bytes` is asserted only when a Range request demonstrably returns the exact stored bytes in a 206; a target that ignores Range is unsupported, and one without retained raw bytes is skipped.
- `8.15-6`: The header half is checked. The suite deliberately does not follow the signed URL, so the expiry bounds the following paragraph sets on it are not observed.

### RS-2 (NOT RUN)

Clauses: `7.20-7`, `8.1-3`, `8.1-5`, `8.15-4`

Uncovered MUST clauses:

- `8.1-5`: Checks separate stream grants and field projection, and checks exact instant membership in ordinary client lists. Other time-bounded read paths and further instance and resource restrictions need separate evidence.
- `8.15-4`: Observes real blobs of the pinned instance whose reference lies outside the grant's streams, its field projection or its time window, each with the ordinary 404 blob_not_found and a control blob the same grant fetches byte for byte. A reference removed by revocation or deletion after discovery, and other grant filters, are not exercised.

### RS-3 (NOT RUN)

Clauses: `2.2-1`, `2.2-2`, `7.23-8`, `7.23-13`, `8.1-1`, `8.3-1`, `8.3-8`, `8.3-21`, `10.2-1`

Uncovered MUST clauses:

- `2.2-1`: Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence.
- `2.2-2`: Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence.
- `7.23-8`: Restore and delayed response cannot extend the observed original read or cache limits. A backward RS wall-clock step cannot extend the observed lifetime for a records read. Standalone replay and other clock discontinuities remain unverified.
- `7.23-13`: Package fan-out, selected introspection-cache paths and a records read after stale restore beyond the original cache bound are exercised. Other declared enforcement stores remain unverified.
- `8.3-1`: Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence.
- `8.3-8`: Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence.
- `8.3-21`: Operator-held records show one signed access token, its single revocation and one same-path read before and after it, with a same-scope control. They do not cover other token or signing types, grant-level revocation, refresh tokens or other paths. A deployment with no self-contained tokens, or records that miss any control, earns no credit. Only the RS reads and status resolution are judged here.
- `10.2-1`: The captured separated read demonstrates enforcement of one frozen authorization fact. RS authentication and a complete per-request AS trace to rule out a second lookup remain unobserved.

### RS-4 (NOT RUN)

Clauses: `8.1-4`, `8.3-19`

Uncovered MUST clauses:

- `8.3-19`: Checks a normal list read with one unsupported token kind in a local fault capture. Additional operations are unobserved.

### RS-5 (NOT RUN)

Clauses: `8.1-2`

Uncovered MUST clauses:

- `8.1-2`: The client cases observe the filter refusals listed at 8.12-2 and 8.12-10. An owner exact filter narrows the same owner's read and a non-matching filter returns nothing. A filter naming a record outside the owner's scope remains unobserved.

### RS-6 (NOT RUN)

Clauses: `8.12-12`, `8.16-8`, `8.16-9`

Uncovered MUST clauses:

- `8.12-12`: Resource-server cases vary grant or owner subject, stream, fields, owner view, order, a supported owner exact filter, and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved. Client-role evidence checks the HTTP contract on continuation. The client hooks do not observe a deliberate query change followed by a cursor-free restart.
- `8.16-8`: Checks malformed page cursor, token-space mismatch and exact errors for ordinary context changes on fresh page cursors and sync checkpoints, including the addition of one supported owner exact filter. Other malformed or unrecognized tokens, owner scope within one subject, and advanced query contexts remain unobserved.
- `8.16-9`: Checks status, type and code for separate stream grants on detail reads. Additional structured error members remain unobserved.

### RS-7 (FAIL)

Clauses: `4.4-0`, `4.4-4`, `4.4-10`, `4.4-11`, `4.4-17`, `8.12-14`, `8.12-16`, `8.12-28`

Uncovered MUST clauses:

- `4.4-0`: One stream per target run and an arranged multi-instance stream are observed. Other streams in the inventory may be unobserved.
- `4.4-4`: Checks committed deletion on both stream semantics and a witnessed mutable consent-time edit that moves a record outside a client grant. Other ways of leaving a query remain unobserved.
- `4.4-17`: Section 9 RS item 7 requires enumeration from the empty horizon. Checks that one unfiltered client sync delivers the inventoried records for its grant. Other streams, grant scopes and absence of extra tombstones remain unobserved.
- `8.12-14`: Client cases distinguish a change outside the frozen grant from a change inside it but outside the sparse response. The owner case observes scoped sessions using fields and a resolved view on a writable disposable record. Combined changes and other owner scopes are unobserved.
- `8.12-16`: Updates an already delivered mutable record under one client grant and checks its ID in the next session. Exact values, updates to unseen records, new records, append-only streams and owner reads are unobserved.
- `8.12-28`: Archived owner captures observe the next session after withholding on a two-record disposable stream, with and without reinsertion. Client grants and other query contexts remain unobserved.

### RS-8 (FAIL)

Clauses: `4.4-14`, `4.4-15`, `8.12-16`, `8.12-19`

Uncovered MUST clauses:

- `4.4-15`: Checks every non-terminal page of a beginning session at limit 1, with an independent record inventory to verify the walk. Other page sizes, streams and sessions resumed from checkpoints remain unobserved.
- `8.12-16`: Updates an already delivered mutable record under one client grant and checks its ID in the next session. Exact values, updates to unseen records, new records, append-only streams and owner reads are unobserved.

### RS-9 (NOT RUN)

Clauses: `8.12-2`, `8.12-3`, `8.12-5`, `8.12-6`, `8.12-10`, `8.12-11`, `8.12-34`

Uncovered MUST clauses:

- `8.12-2`: Exercises an exact filter on a schema field, an exact filter on an absent field, an unknown operator and one range operator declared for a seeded stream. Other fields, operators and combinations remain unobserved.
- `8.12-3`: Exercises a client list with view and an owner list pairing one declared view with one schema field. For the owner pair, the case checks HTTP 400, the error type and invalid_request code after each selector alone serves records. Other selector pairs remain unobserved.
- `8.12-10`: Checks status and code for the variants listed at 8.12-2. Whether metadata was consulted before the refusal requires separate implementation evidence.
- `8.12-11`: The expand[] case checks HTTP 400. The expand_limit case also checks invalid_request. Neither observes whether current metadata was consulted before rejection.

### RS-10 (PASS)

Clauses: `8.12-6`, `8.12-8`, `8.12-9`

Uncovered MUST clauses:

- `8.12-9`: Checks HTTP 200 with a limit_clamped warning. Other non-fatal warnings and their status are unobserved.

### RS-11 (ERROR)

Clauses: `7.7-2`, `8.12-23`, `8.17-1`, `8.17-2`, `8.17-3`, `8.17-4`, `8.17-5`, `8.17-7`, `8.17-8`, `8.17-9`, `8.17-10`, `8.17-11`, `8.17-12`, `8.17-13`, `8.17-14`, `8.17-17`, `8.17-18`, `8.17-20`, `8.17-21`, `8.17-22`, `8.17-23`

Uncovered MUST clauses:

- `7.7-2`: Checks one unsupported major version in separated introspection independently of the HTTP contract version.
- `8.12-23`: Checks continuing a multi-instance walk and ordinary client and owner cursor binding, including a supported owner exact filter and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved.
- `8.17-2`: The separate publisher check compares in-scope projection and outside-grant denial with direct Core controls under one frozen grant. Other Core operations, contracts and bindings require their own evidence.
- `8.17-3`: For the resource server: captures individual response header lines and the trailer section for two ordinary RS list reads; other response forms and routes remain unobserved. For a client the cases are complete: the peer counts the field lines and trailers of every request, on the list read, a sync continuation, the stream list, stream metadata, one record, a blob and its size check, a retry after Retry-After and a read after a failure. The refused repeat is also seen at the HTTP server, which joins repeated lines.
- `8.17-4`: A raw HTTP binding receipt must show padding at the receiver. Fetch removes surrounding whitespace before transmission. The client case compares near-miss identifiers exactly; its HTTP stack removes padding before the application sees the value, so the client's own whitespace handling is unobserved.
- `8.17-5`: Exercises numeric-looking and date-looking identifiers and permits an independently negotiated exact identifier. The client case refuses a response confirmed with a number, a semantic-version range or a date that parses to the requested identifier. Additional advertised contracts and operations require separate fixtures.
- `8.17-7`: Observes absent, exact, and unsupported contract identifiers on list-records reads. Other operations are unobserved.
- `8.17-8`: Observe the same deployment's default before and after an additional contract is configured or a later compatible release is installed.
- `8.17-9`: Observes refused or individually selected version identifiers. Trace the selected handler to rule out an internal retry under another contract.
- `8.17-10`: Checks the status and error code for malformed list versions. Separate duplicate header lines and other Core operations are unobserved.
- `8.17-11`: Checks the error parameter independently of status classification and any response version. Other Core operations are unobserved.
- `8.17-12`: Adds individual header-line and trailer evidence for the ordinary list response. Other return paths, including asynchronous errors and blob redirects, need separate evidence.
- `8.17-13`: Independently checks that refused version negotiation omits PDPP-Version. Other response kinds and raw duplicate header lines are unobserved.
- `8.17-14`: Checks the tested unsupported list identifiers. Exercise other Core operations and any additional contracts advertised by the target.
- `8.17-17`: Compares independent approved projections for the default and explicit Core contract, and after a retained grant's current declaration changes. Repeat for other query and enforcement surfaces.
- `8.17-18`: Checks a real page cursor under two confirmed supported contracts. Repeat with changes_since tokens and other contract pairs.
- `8.17-20`: Checks a reusable read with independently established cache policy and two confirmed version-dependent representations. Other cache routes, intermediaries and variants remain unobserved.
- `8.17-21`: Checks one independently approved loopback browser origin and credential policy using ordinary OPTIONS and Core GET. Other origin policies and browser runtime behavior require deployment evidence.
- `8.17-22`: Compares distinctly versioned list representations. Other incompatible operations and deployment contracts require equivalent captures.
- `8.17-23`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.

### RS-12 (NOT RUN)

Clauses: `8.4-4`

Every MUST-level clause under this item has at least one case.

### RS-13 (PASS)

Clauses: `8.4-5`

Every MUST-level clause under this item has at least one case.

### RS-14 (NOT RUN)

Clauses: `8.12-7`

Every MUST-level clause under this item has at least one case.

### RS-15 (ERROR)

Clauses: `5.10-9`, `8.1-3`, `8.9-1`

Uncovered MUST clauses:

- `5.10-9`: The RS case checks the client metadata projection. The AS cases keep an issued grant fixed after a view gains a field and after a declaration changes its required-field floor, read through introspection and refresh. Other current declaration capabilities (new fields, streams, instances, time fields) remain unobserved.
- `8.9-1`: Checks the observed field allowlist and absence of current cursor, key and capability metadata. Declaration changes after issuance and allowed frozen metadata are unobserved.

### RS-16 (ERROR)

Clauses: `8.5-1`, `8.5-2`, `8.5-8`, `8.5-9`

Uncovered MUST clauses:

- `8.5-1`: Checks the exact identifier-specific discovery path and independently configured enumerable issuers for a loopback resource. Repeat for additional resources and every issuer topology.
- `8.5-2`: Checks the invalid_token challenge on a rejected, expired and revoked token and the existence of resource_metadata on the generic rejected-token response. Metadata URL correctness on every 401 is unobserved.
- `8.5-9`: Checks the exact identifier-specific discovery path and independently configured enumerable issuers for a loopback resource. Repeat for additional resources and every issuer topology.

### RS-17 (NOT RUN)

Clauses: `6.7-3`

Uncovered MUST clauses:

- `6.7-3`: Core defines no RS read behavior that varies by source.kind, so ordinary reads cannot show this. The case applies only to a deployment that configures a known-provenance decision and supplies independent bytes of that rule (digest-checked, optionally against an operator-supplied digest), a known sibling grant that takes the named path, a sibling differing only in an unrecognized kind, and the RS's own routing label. Treating the class as unknown or refusing it both pass; taking the known-only path fails. No policy or missing evidence leaves the clause unverified. Other consumers of the kind are unobserved, and Core does not require refusal.

### RS-18 (NOT RUN)

Clauses: `8.15-4`, `8.15-8`, `8.15-9`

Uncovered MUST clauses:

- `8.15-4`: Observes real blobs of the pinned instance whose reference lies outside the grant's streams, its field projection or its time window, each with the ordinary 404 blob_not_found and a control blob the same grant fetches byte for byte. A reference removed by revocation or deletion after discovery, and other grant filters, are not exercised.
- `8.15-8`: The clock and signed delivery are verified on the declared loopback authority. Supply independent expiry evidence for each deployed storage authority.
- `8.15-9`: The clock and signed delivery are verified on the declared loopback authority. Supply independent expiry evidence for each deployed storage authority.

### RS-19 (ERROR)

Clauses: `8.16-6`, `8.16-7`, `10.8-12a`

Uncovered MUST clauses:

- `8.16-7`: Checks expired and revoked contexts, and that an inactive bearer receives its 401 challenge before version errors. Other inactivity causes are unobserved.
- `10.8-12a`: Checks one Core token that read successfully before revocation. Multi-grant credentials and other resource operations are unobserved.

### RS-20 (NOT RUN)

Clauses: `4.4-4`, `4.4-6`

Uncovered MUST clauses:

- `4.4-4`: Checks committed deletion on both stream semantics and a witnessed mutable consent-time edit that moves a record outside a client grant. Other ways of leaving a query remain unobserved.
- `4.4-6`: Observes retained visibility across bounded fixture writes and one explicit controlled history-loss transition. Other retention horizons and deployment-specific failure domains are unobserved.

### RS-21 (NOT RUN)

Clauses: `4.4-3`, `8.12-12`, `8.12-15`, `8.12-23`, `8.12-25`, `8.12-27`, `8.12-30`, `8.12-32`, `8.16-8`

Uncovered MUST clauses:

- `4.4-3`: Reads first- and second-page cursors of an ordinary list and of a changes_since session for seeded keys, field values and instants in standard decodings only. Client-token cursors, other orderings and encrypted or hashed encodings of a position remain a review item for the implementation's cursor construction.
- `8.12-12`: Resource-server cases vary grant or owner subject, stream, fields, owner view, order, a supported owner exact filter, and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved. Client-role evidence checks the HTTP contract on continuation. The client hooks do not observe a deliberate query change followed by a cursor-free restart.
- `8.12-15`: Varies client grant or owner subject, stream, fields, owner view selection, order, and a supported owner exact filter one at a time. Same-subject effective scope, changing or removing filters, range or combined filters, and a change of HTTP contract are unobserved. See 8.12-25 for changes to a named view's resolved field set.
- `8.12-23`: Checks continuing a multi-instance walk and ordinary client and owner cursor binding, including a supported owner exact filter and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved.
- `8.12-30`: Checks the descending order of one live record and one tombstone in a single owner instance for each stream semantics. Client tokens, cross-instance ordering, ascending order and witnesses that distinguish key order from temporal order are unobserved.
- `8.12-32`: An ascending client list breaks an instant tie using two canonical keys whose code-point order differs from UTF-16 code-unit order. The fixture does not require such a pair of instance IDs. Owner reads, sync and descending order remain unobserved.
- `8.16-8`: Checks malformed page cursor, token-space mismatch and exact errors for ordinary context changes on fresh page cursors and sync checkpoints, including the addition of one supported owner exact filter. Other malformed or unrecognized tokens, owner scope within one subject, and advanced query contexts remain unobserved.

### RS-22 (NOT RUN)

Clauses: `7.10-1`

Uncovered MUST clauses:

- `7.10-1`: Checks ordinary client list membership at fractional instant edges with different offsets, and separated list reads with calendar and fractional instant boundaries, invalid and missing values, and unbounded controls. Other time forms, host zones and read paths need separate evidence.

### RS-23 (NOT RUN)

Clauses: `4.11-7`, `8.13-2`, `8.13-3`, `8.13-5`, `8.14-2`

Uncovered MUST clauses:

- `4.11-7`: Observes replay after restoration to the original projection, which requires retaining the effect of the redaction. Internal storage is unobserved.
- `8.13-2`: Checks fan-in reads for unique and absent keys. Fan-in with an authorized instance holding no records remains unobserved. The owner case skips if its delete variants cannot run.
- `8.13-3`: Both present and absent keys receive 400 invalid_request on fan-in reads with the selector omitted. The cases do not observe whether the server looked up the record before returning that error.
- `8.14-2`: Checks omitted selectors and a different covered instance in a disposable fan-in namespace, and successful deletes naming an encoded key and selected instance. Single-instance omission, selectors outside owner scope, rejection before lookup and key decoding edge cases remain unobserved.

### RS-24 (NOT RUN)

Clauses: `8.3-17`

Uncovered MUST clauses:

- `8.3-17`: Checks local fault captures for normal client list reads on one synthetic instance. Owner missing-binding and additional query operations remain unverified.

### RS-25 (NOT RUN)

Clauses: `8.10-1`, `8.10-2`, `8.10-3`, `8.10-4`, `8.10-5`, `8.10-6`, `8.10-7`, `8.10-8`, `8.10-9`, `8.10-11`, `8.10-12`

Uncovered MUST clauses:

- `8.10-2`: Checks an out-of-scope collection and a committed in-scope control on an ordinary client list. No-change confirmations, individual scope axes, request field narrowing, collection time outside the record window and owner and discovery surfaces remain unobserved.
- `8.10-3`: Checks last_failure_at on the sampled client surfaces and in ordinary record-list captures around collections. Other failure-time signals and behavior after a controlled failed collection are unobserved.
- `8.10-4`: Checks interval alignment on the sampled client responses and exact truncation of one independently timed collection on a record list. Exact truncation on the other response surfaces remains unobserved.
- `8.10-6`: Checks returned timestamps against observation time. Repeat around a controlled collection and interval rollover to verify transition timing.
- `8.10-7`: Checks the exact frozen grant instance set and absence of stream on sampled client surfaces and comparable collection captures that attach freshness. Bound captures check membership on a populated and an empty record page with a never-collected instance in the grant. Wholly empty streams and owner-token responses remain unobserved.
- `8.10-8`: The captured client lists check null for a known never-collected instance. No case establishes uncertain operation relevance independently.
- `8.10-9`: Checks array equality on one continuation of a beginning session, with a fresh session showing changed freshness as a control. Owner-specific behavior, sessions opened from an issued checkpoint and walks through all later pages remain unobserved.
- `8.10-11`: Checks a completed in-scope client collection with committed writes. Completed no-change checks and partial progress in unfinished or failed operations remain unobserved.
- `8.10-12`: Partial. RS-25/record-list-freshness-entries-carry-no-staleness-verdict checks the freshness entries of a client record list for members Core does not define. It does not check stream listings, stream metadata or other top-level response members for a verdict.

### RS-26 (NOT RUN)

Clauses: `4.3-2`, `4.3-7`

Uncovered MUST clauses:

- `4.3-2`: Observes the exact opening and resumed client sync projection for one field selection. A replacement case also observes a removed optional field. Other projections and evidence require separate cases.
- `4.3-7`: Uses an independently established amount/unit dependency on a client list read. Other dependencies and detail reads require separate fixtures.

### RS-27 (NOT RUN)

Clauses: `8.2-1`, `8.2-2`, `8.2-3`, `8.2-4`, `8.2-5`, `8.2-6`, `8.2-7`, `8.2-8`, `8.2-9`, `8.2-10`, `8.2-11`

Uncovered MUST clauses:

- `8.2-1`: Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.
- `8.2-2`: Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.
- `8.2-3`: Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.
- `8.2-4`: Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.
- `8.2-5`: Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.
- `8.2-6`: Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.
- `8.2-7`: Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.
- `8.2-8`: Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.
- `8.2-9`: Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.
- `8.2-10`: Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.
- `8.2-11`: Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.

### RS-28 (NOT RUN)

Clauses: `4.7-27`, `4.7-28`

Uncovered MUST clauses:

- `4.7-28`: Checks disclosed field pointers and observed reference bindings on served records. Client cases check reliance on selected evidence. Remaining conditions include trust in each attester, every canonical proof input and no-widening decisions across all supported types. The profile publisher supplies separate evidence for its verification rules.

### RS-29 (NOT RUN)

Clauses: `6.9-6`

Uncovered MUST clauses:

- `6.9-6`: An operator's own use of the data it holds in its AS or RS role is an attestation. No request, adapter fixture or client capture can show that no training job reads that data, so the suite offers no case and never reports a pass. Reproduce the review with the operator-training-use procedure: inventory training jobs and their inputs, trace a seeded synthetic dataset, and compare each use with a training grant issued to the operator as a client.

### RS-30 (NOT RUN)

Clauses: `4.3-1`, `4.7-13`

Uncovered MUST clauses:

- `4.3-1`: Observes stored required fields in list, single-record, and opening and resumed sync responses. Other data response surfaces remain unobserved.
- `4.7-13`: Observes the floor in sparse list, single-record and opening and resumed sync reads. Evidence projection is unobserved.

### RS-31 (NOT RUN)

Clauses: `4.7-15`

Uncovered MUST clauses:

- `4.7-15`: The HTTP case checks the refusal independently of the trace. Instrument both lookup boundaries on the target to check the ordering. Other read surfaces are unobserved.

### RS-32 (NOT RUN)

Clauses: `4.7-15`, `4.7-18`

Uncovered MUST clauses:

- `4.7-15`: The HTTP case checks the refusal independently of the trace. Instrument both lookup boundaries on the target to check the ordering. Other read surfaces are unobserved.
- `4.7-18`: Compares the fetch-visible headers and parsed body apart from per-request correlation: the reply-equality duty, RS-32a, not the lookup-order duty, RS-32b. Raw wire framing and exact JSON whitespace are unobserved.

### RS-33 (NOT RUN)

Clauses: `5.6-1`, `8.12-20`, `8.12-31`, `8.12-32`

Uncovered MUST clauses:

- `5.6-1`: The Source check covers the separate declaration members. Source validation does not establish how an AS or RS uses them. AS sort-field issuance is observed under 5.3-4.
- `8.12-20`: Ascending reads cover a frozen temporal field, differing offsets, sub-millisecond precision and ties. The no-field fixture covers default descending instance and key order. The opposite direction in each branch, temporal extremes and changing the declaration's cursor field after issuance remain unobserved.
- `8.12-31`: An ascending client list distinguishes sub-millisecond instants and ties across different offsets. The fixtures do not require calendar dates, temporal extrema, or a comparison containing every absent, null and invalid variant.
- `8.12-32`: An ascending client list breaks an instant tie using two canonical keys whose code-point order differs from UTF-16 code-unit order. The fixture does not require such a pair of instance IDs. Owner reads, sync and descending order remain unobserved.

### Cases for clauses outside Section 9

- `4.6-10/emission-time-stays-in-owner-envelope` (PASS) The same list and detail record omit emitted\_at for a client and include it for the owner.
- `4.3-5/owner-review-explains-envelope-identity-outside-fields` (NOT RUN) Owner review explains that the identifying envelope remains visible even if the corresponding data field is withheld.
  - Requires an ordinary rendered owner review for the field-restricted fixture stream. (`control:owner-review`)
- `4.3-6/declined-envelope-omits-optional-stream-or-blocks-required-stream` (NOT RUN) Declining the envelope omits an optional stream and denies a required stream, while accepting it permits issuance.
  - Requires an ordinary owner decision fixture with a separately issuable control stream. (`fixture:isolated-owner-consent-transactions`)
- `4.7-3/proof-covers-refs` (NOT RUN) Changing only the refs of a served mapping item makes the pinned profile's offline verifier reject that item's proof.
  - Requires evidenceBindingFixture: a served record with composed evidence of one pinned profile revision, the profile's defining document and its independent offline verifier. (`control:evidenceBindingFixture`)
- `4.7-8/mapping-proof-authenticates-referenced-item-and-identifier` (NOT RUN) Editing the referenced item or the attester's record identifier makes the pinned profile's offline verifier reject the mapping item's proof.
  - Requires evidenceBindingFixture: a served record with composed evidence of one pinned profile revision, the profile's defining document and its independent offline verifier. (`control:evidenceBindingFixture`)
- `4.2-1/append-only-retry-preserves-record-and-history` (NOT RUN) A semantically equal append-only retry preserves the original record, emission time, and history.
  - Requires an independently observed empty append-only instance using the normal producer path. (`control:seed`)
- `4.2-2/conflicting-append-only-write-reports-producer-conflict` (NOT RUN) An append-only write with different data reports a conflict and retains the original record and history.
  - Requires an independently observed empty append-only instance using the normal producer path. (`control:seed`)
- `4.6-6/invalid-producer-key-cannot-enter-storage` (NOT RUN) The producer path rejects empty, numeric and mismatched record keys and preserves the previous record set.
  - Requires an independently observed empty mutable instance using the normal producer path. (`control:seed`)
- `4.4-7/unavailable-history-refuses-the-original-checkpoint` (NOT RUN) Losing the state needed for a previously usable horizon returns 410 cursor\_expired.
  - Requires an independent control that removes the original horizon's stored history. (`control:clock`)
- `4.2-4/unrecognized-semantics-gets-neither-known-write-behavior` (NOT RUN) A differing rewrite on a stream with an unrecognized semantics value gets neither the append-only conflict nor the mutable-state replacement.
  - Requires unrecognizedSemanticsFixture: a disposable stream whose stored semantics value the resource server cannot recognize. (`control:seed`)
- `4.4-1/next-changes-since-tokens-reveal-no-seeded-key-time-or-value` (NOT RUN) No next\_changes\_since token reveals a seeded key, field value or instant through a standard decoding. Only values this fixture wrote and the standard transport decodings are searched; an encrypted or otherwise private encoding that carries a position is a review item, not a result of this case.
  - Requires a fresh mutable recordOperatorFixture that accepts three witness records. (`fixture:mutable-owner-witness-records`)
- `4.4-2/hidden-only-change-keeps-the-sync-token-equality-relation` (NOT RUN) A change only to a field outside the grant leaves the equality relation between a resumed session's token and its unchanged controls as it was.
  - Requires sparseProjectionFixture. (`control:sparseProjectionFixture`)
- `4.6-12/schema-invalid-instruction-leaves-no-partial-record` (NOT RUN) Schema-invalid mutable updates and inserts are refused with the prior record, sync and history unchanged, while a valid replacement becomes visible whole.
  - Requires a fresh mutable recordOperatorFixture through the normal producer path. (`control:seed`)
- `8.12-17/append_only-record-deleted-after-page-one-is-not-served-later` (NOT RUN) A append\_only record deleted after page one of a paginated changes\_since session is absent from later pages, and the surviving record is served once.
  - Requires a fresh append\_only recordOperatorFixture. (`control:seed`)
- `8.12-17/mutable_state-record-deleted-after-page-one-is-not-served-later` (NOT RUN) A mutable\_state record deleted after page one of a paginated changes\_since session is absent from later pages, and the surviving record is served once.
  - Requires a fresh mutable\_state recordOperatorFixture. (`control:seed`)
- `8.3-11/co-located-sparse-read-follows-the-local-required-field-set` (NOT RUN) On a co-located deployment, sparse reads return exactly the requested field plus the required\_fields set that the local grant context holds.
  - Requires sparseProjectionFixture. (`control:sparseProjectionFixture`)
- `8.5-5/advertised-default-resolves-at-query-base` (PASS) Protected resource metadata advertises the literal 0.1 HTTP contract, which is the default and can be selected at the advertised query base.
- `8.12-29/owner-list-uses-current-cursor-field` (NOT RUN) After a declaration change, the owner list sorts by the current cursor field and keeps null and absent values last in both directions.
  - Requires passive captures from operatorHttpFixture. (`control:operatorHttpFixture`)
- `8.15-10/positive-client-context-includes-known-expiry` (NOT RUN) Authenticated separated introspection reports the independently recorded expiry for an expiring client token.
  - A capture of the local equivalent that decides this duty; the verified co-located topology only rules out the separated exchange. (`fixture:local-equivalent-capture`)
- `7.4-6/separated-client-records-omit-internal-subject` (NOT RUN) Sample: the observed client list and any already-captured detail or continuation results omit the distinct internal subject; available public location and link headers are checked without replay.
  - A capture of the local equivalent that decides this duty; the verified co-located topology only rules out the separated exchange. (`fixture:local-equivalent-capture`)
- `6.6-6/unknown-detail-member` (INCONCLUSIVE) The AS rejects an otherwise valid Core detail with an unknown member.
  - An authenticated review of the valid selection control or its terminal refusal: it answered HTTP 201 without showing the review, so a refusal of the invalid variants cannot be attributed to them. (`rerun`)
- `6.11-4/wildcard-must-stand-alone` (INCONCLUSIVE) An explicit all-fields wildcard stands alone in a fields list.
  - An authenticated review of the valid selection control or its terminal refusal: it answered HTTP 201 without showing the review, so a refusal of the invalid variants cannot be attributed to them. (`rerun`)
- `6.11-5/resources-require-single-instance` (INCONCLUSIVE) A resource selection is valid with omitted instance selection, but not with more than one explicit instance.
  - An authenticated review of the valid selection control or its terminal refusal: it answered HTTP 201 without showing the review, so a refusal of the invalid variants cannot be attributed to them. (`rerun`)
- `7.2-13/earlier-step-declaration-text-is-retained-or-bound-on-final-review` (NOT RUN) Declaration text shown on a step that affected an owner choice is recorded exactly in retained consent evidence, or shown again on final review and bound in the artifact and revision.
  - This owner choice was not exercised on the fixture's consent surface. (`input:capability:owner-narrowing`)
- `7.4-4/chosen-identifier-and-receiving-client-bound-in-artifact-and-retained-evidence` (NOT RUN) When the owner elects a chosen identifier, the final artifact and retained consent evidence carry the exact issued subject.id and the receiving client.
  - Requires the disposable OAuth/RAR selectionFixture with this observation hook. (`control:selectionFixture.identifierElection`)
- `7.4-5/later-grant-keeps-the-subject-identifier-after-the-election-changes` (NOT RUN) After one grant exists, changing the owner's identifier election does not change the client's subject.id in a later grant, from either starting election.
  - Requires the disposable OAuth/RAR selectionFixture with this observation hook. (`control:selectionFixture.identifierElection`)
- `5.10-8/client-authored-values-render-as-data-in-each-sink` (NOT RUN) Ordinary text with literal delimiters and entity-looking aliases keeps its visible text and introduces no active elements in each sink that shows a client-authored value.
  - Requires the disposable OAuth/RAR selectionFixture with this observation hook. (`control:selectionFixture.renderInert`)
- `8.13-7/recorded-client-detail-expansion-refusal` (NOT RUN) A recorded Core client detail request that adds one expand\[\] to a working ordinary detail read returns HTTP 400 invalid\_request.
  - The operator supplied no detailExpansion records. (`input:capability:live-passthrough`)
- `8.13-7a/recorded-owner-detail-expansion` (NOT RUN) Where a working ordinary owner list expands a relation for the same parent and credential, the recorded owner detail expands that relation and includes the observed related record.
  - The operator supplied no detailExpansion records. (`input:capability:live-passthrough`)
- `3.0-1/live-passthrough-stays-within-upstream-grant` (NOT RUN) A downstream read that is served live from a synthetic upstream makes only upstream requests inside the upstream grant and returns only data inside it, with a complete upstream log and independently seeded scope.
  - The operator supplied no liveUpstreamScope records. (`input:capability:live-passthrough`)
- `5.3-8/invalid-embedded-schema-refused` (NOT RUN) Accepts local fragment references and refuses a different dialect, a metaschema violation, or a nonlocal reference.
  - Requires an admission surface that submits the exact Core declaration document. (`control:submitDeclarationDocument`)
- `5.3-9/undeclared-root-required-field-refused` (NOT RUN) Refuses a root required field declared only within a nested property schema.
  - Requires an admission surface that submits the exact Core declaration document. (`control:submitDeclarationDocument`)
- `5.4-4/undeclared-display-field-key-refused` (NOT RUN) Refuses consent metadata keyed by a field declared only inside a nested schema.
  - Requires an admission surface that submits the exact Core declaration document. (`control:submitDeclarationDocument`)

### Uncovered MUST clauses under no Section 9 item

143 MUST-level clauses have no case AND summarize to no Section 9 item, so no heading above lists them. They are counted in the clause numbers at the top of this report, so without this list the denominator would move for reasons the reader cannot look up. These clauses are gaps in Section 9's conformance list.

- `2.5-1`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `3.0-1`: Operator-held records of a synthetic upstream grant, its complete request log and two downstream reads show the RS staying inside the grant for those reads. Requests are matched to a read only by time. Other routes, grants, a live upstream platform and the credential the RS presents upstream are not covered. A read the log shows served from held data is not judged.
- `4.2-1`: Checks producer retries and conflicts in an isolated append-only stream. Owner detail and sync prove externally visible preservation. Independently supplied durable counts check internal writes when the adapter can observe them.
- `4.2-2`: Uses the defining write interface to observe the producer conflict. Review the owner notification surface for its separate SHOULD.
- `4.2-4`: Needs a disposable stream whose stored semantics value the RS cannot recognize, arranged through the deployed registration path. The case compares one differing producer rewrite and the owner detail read against append_only and mutable_state controls. List reads, sync deltas and deletes on that stream are unobserved. A refusal that leaves the stored record alone counts as not interpreting it.
- `4.3-3`: Observes stored null and withheld members on sparse reads and opening sync. The absence case also observes resumed sync when the write fixture is supplied. Other data response surfaces remain unobserved.
- `4.3-5`: Observes one rendered, field-restricted owner review, with successful approval as its control. Other review surfaces are unobserved.
- `4.3-6`: Observes ordinary optional and required decisions with a separately accepted control stream. Other owner-review bindings are unobserved.
- `4.3-8`: Checks refusal on the restricted amount read, including a mutant that exposes the unit. Other disclosure surfaces are unobserved.
- `4.4-1`: Searches tokens issued after a populated session, an empty session and a change session for seeded keys, field values and instants in standard decodings only (percent, base64, base64url, hex, dotted segments, text and fixed-width integer forms). An encrypted, hashed or private encoding of a position cannot be excluded this way and is a review item for the implementation's token construction.
- `4.4-2`: Compares the equality relation between a resumed session's token and its unchanged controls before and after a field change outside the grant, then proves the visible change is delivered. Token ordering, other hidden-change kinds (hidden records, an owner scope change) and equality across many sessions are not exercised; when a server mints a fresh token on every read equality carries no signal and the case passes on that basis.
- `4.4-5`: Checks a never-visible record edited outside the window, an always-out-of-window deletion, and a key inserted and deleted between horizons.
- `4.4-7`: Observes an unavailable old owner horizon and proves a fresh checkpoint still works. Other contexts and reasons for losing history are unobserved.
- `4.6-1`: Exercises matching key-only and mismatched delete data for a simple key on both stream semantics. Covers missing and mismatched simple keys. Compound keys need a separate fixture.
- `4.6-2`: Checks the RS response and path round trip. Validate producer declaration and canonicalization independently for the source role.
- `4.6-5`: Checks compound identity and exact single-key spelling for independently seeded case and Unicode variants.
- `4.6-6`: Uses the normal insert path for empty and numeric simple keys. Compound components and additional write profiles require separate fixtures.
- `4.6-9`: Checks simple-key mismatches on insert and delete using independently read stored records. Compound order and concurrent observations remain unverified.
- `4.6-10`: Compares live list and detail envelopes for owner and client. Tombstones and expanded records require separate cases.
- `4.6-12`: Observes whole-record writes through the fixture producer path: three schema-invalid updates and one invalid insert are refused with detail reads, sync and any exposed durable counts unchanged, and a valid replacement is visible whole. Partial-update instruction forms and a concurrent read forced at the commit boundary are not exercised.
- `4.6-13`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.
- `4.7-2`: Inspects evidence on client-token list and detail reads. Seed profile-supported evidence on owner reads to assess that context.
- `4.7-3`: Credited only for the one pinned profile revision and its independent offline verifier, on a client-token detail read the target served. Needs a conforming control, a verifier that rejects a changed covered value, and an item of the pinned type with refs. Other types, owner reads and list reads are unobserved.
- `4.7-4`: Inspects evidence on client-token list and detail reads. Seed profile-supported evidence on owner reads to assess that context.
- `4.7-5`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.
- `4.7-6`: Pending evidence procedure: evidence-profile-record-binding.
- `4.7-7`: Pending evidence procedure: evidence-profile-record-binding.
- `4.7-8`: Credited only for the one pinned profile revision and its independent offline verifier, on a client-token detail read the target served. Needs the mapping item to name a delivered item by local id, a conforming control, and a profile fixture that can substitute the referenced item and the attester's record identifier. Other types, owner reads and absolute-URI naming are unobserved.
- `4.7-9`: Observes a failed direct binding and an unrecognized type on one record read. Composed resource_server mapping chains (missing or unverifiable mapping item, untrusted mapping attester) and conclusions beyond the application's reported provenance evidence ids remain unobserved.
- `4.7-10`: Observes a self-asserted verification member on items that do not verify, against a verified control. Other self-assertions (a different member name, an absent proof) and client-side quarantine policy remain unobserved.
- `4.7-11`: Inspects evidence on client-token list and detail reads. Seed profile-supported evidence on owner reads to assess that context.
- `4.7-12`: Observes that no request reaches an absolute URI named in refs of an item whose type the application has no profile for. The branch where a supported profile defines authenticated, integrity-bound retrieval, and URIs under other members, remain unobserved.
- `4.7-14`: The trace checks the successful prerequisite decisions for an ordinary consented list denial. Syntax refusal, inactive grants, and unauthorized stream branches require separate receipts.
- `4.7-16`: Checks refusal of a mixed fieldset on a list read.
- `4.7-17`: Requires exactly the denied generated field identifiers in the message. Free-form prose does not expose a general list of all referenced field names.
- `4.7-19`: Observes record data in sparse list, single-record and opening and resumed sync reads. Evidence projection is unobserved.
- `4.7-20`: The case reads a field-narrowed grant and checks that no returned record carries a field outside the grant's allowlist. It does not exercise a request-time `fields` selection or an `expand`ed relation.
- `4.7-22`: Uses a client record whose granted omitted field changes without widening the delivered projection. Other query contexts are unobserved.
- `4.7-23`: Checks client page cursor and sync checkpoint binding to independent grants and sparse field selections. The cases use one disposable fixture and a limited set of field selections.
- `4.7-24`: Checks that covers pointers name only present served data. Inspect proof inputs, references, item counts and cross-read changes under the evidence profile to establish the rest of no widening.
- `4.7-25`: Checks unique withheld markers in a controlled nonempty series. Opaque or derived leaks, other callers and other evidence types require their registered profiles.
- `4.7-26`: Compares stable data and evidence before and after a hidden edit, with unchanged and visible controls. Count and timing signals across other deployments and probabilistic proofs remain unobserved.
- `4.7-29`: Checks the closed item shape for verification markers. Submit an independently invalid proof through the deployment evidence input to observe whether the RS passes it through.
- `4.7-30`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.
- `4.10-1`: The value lives in a record's `data.blob_ref`, so the case reads served records for the blob fixture's grant. It judges media-type STRUCTURE only: a registered top-level type or a well-formed `x-` token, a `/`, and a subtype made of RFC 6838 restricted-name characters (parameters are not validated). It does not consult the live IANA registry, so a well-formed but unregistered subtype passes, and it observes only the records that fixture exposes. A `mime_type` that is present but not a string fails; a `blob_ref` with no `mime_type` skips. No Section 9 item covers it, so `requirementIds` stays empty; the case is filed under RS-1 because the blob fixture is its surface.
- `4.11-1`: Covers same-source detail references for adapter-supplied restricted grant variants. Seed one allowed target and vary instance, resource, time and key access individually for complete coverage.
- `4.11-2`: Compares an allowed owner scope with one excluding the target, with direct readbacks for both. Each scope dimension and internal grant synthesis require separate deployment observations.
- `4.11-3`: Observes acceptance and automatic target reads on a top-level reference in a list result. Explicit follow actions, other placements and detail reads remain unobserved.
- `4.11-4`: Shows client horizon and post-first-page deletion behavior for one target. Owner and other authorization constraints require separate fixtures.
- `4.11-5`: Shows a referring record redelivered when only deletion of its target changes the projection.
- `4.11-6`: Exercises a client page with a target deleted after the first page. Owner-token contexts are unobserved.
- `4.11-8`: Exercises the redaction exception in one client context with a restored target.
- `4.11-9`: Observes one original checkpoint after independently removing its target dependency history, with a fresh control. Other unavailable dependency and redaction histories remain unobserved.
- `5.3-8`: AS admission samples the dialect, six metaschema violations, local fragment references, absolute and relative-document $ref, and remote $dynamicRef. Other metaschema violations and schema positions for references remain unobserved. The Source runner checks its pinned declaration separately.
- `5.3-10`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.
- `5.4-5`: Observes an ordinary fixture selection through a loopback code flow. Other supported selection shapes and binding-specific display surfaces remain unobserved.
- `5.6-4`: The flag alone cannot establish content. A deciding sample needs a completed owner record response, independent producer dates for the same record and matching declaration revision. Other streams and period semantics remain unobserved.
- `5.6-9`: Checks the declared owner-entered date meaning and a controlled source-date fallback when the date has no declared meaning. Equivalent localized wording and its comprehensibility need human review.
- `5.8-4`: The AS case refuses an unrecognized view URI at issuance. The RS case reads as an owner with a URI that contains a published view id and requires a refusal while the published id is served. Core fixes no error code for an unknown view, so any 4xx counts there. The client case gives the application a selection that names a view by an arbitrary URI-like string and requires the captured authorization request (query, form or pushed request) to carry exactly that string; the fixture approves any view string, so no 4xx decides it. A client that cannot select by view, refuses an identifier or sends no view is unresolved, and request objects or other shapes the fixture cannot read are not covered. How an AS or RS treats an unrecognized view beyond refusal, such as in consent display, is not observed.
- `5.10-8`: Machine half only: the same inert comparison for client display name, purpose description and client claim in each reported sink. Human review of construction and of every sink, including link targets and unreported sinks, remains required.
- `6.1-8`: Checks an ordinary Core result against the captured displayed URI targets. Repeat for registered and locally overridden identities and refresh results.
- `6.6-1`: Checks a nonempty description on an outgoing custom-purpose request. Owner comprehension requires human review.
- `6.6-5`: The case covers an undefined top-level member of an ordinary Core detail. Repeat with a supported companion type and demonstrate that its defined members still reach review.
- `6.7-5`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.
- `6.8-5`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.
- `6.8-6`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.
- `6.8-7`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `6.8-8`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `6.8-9`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.
- `6.8-10`: Pending evidence procedure: processing-registration-erasure.
- `6.8-11`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `6.8-12`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `6.8-13`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `6.8-14`: Pending evidence procedure: processing-recipient-registration.
- `6.8-15`: Pending evidence procedure: processing-recipient-registration.
- `6.8-16`: The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.
- `6.8-17`: Pending evidence procedure: processing-recipient-registration.
- `6.8-18`: The obligation governs what the authorization server shows or retains during owner review, which the black-box adapter cannot observe.
- `6.11-6`: Checks distinct floors against a retained declaration read before final review. Review authorization traces when the deployment can change the source declaration during consent.
- `6.11-7`: Checks the exact allowlist of two retained streams with different floors. Review other declared selection capabilities and field ceilings when applicable.
- `6.11-8`: Checks the actual grant for both a key-only floor and a floor with a required property outside the key. The synthetic empty-floor wire representation is assessed separately.
- `6.11-9`: Distinguishes the declared floor from a primary key, the client minimum, an observed empty stream and a later revision. Repeat with the same floor under both stream-necessity settings.
- `6.11-10`: Captures the displayed floors on the exercised consent surface. Review the rendered explanation that every projected record retains these fields.
- `6.11-11`: Checks the exact floors on the approval artifact and revision input for two streams. Review how the deployed mutation validates the retained revision and detects stale approvals.
- `6.11-12`: Checks both floors in the consent evidence retained by the issuing transaction. Verify the deployment's separately declared restore paths.
- `6.11-13`: Checks a non-empty resolved selection with a non-empty floor. Check that zero-field narrowing cannot omit the primary key and other required fields across the supported consent paths.
- `6.11-15`: Checks syntax and exact bounds for selected Core calendar and fractional instant vectors. Other RFC 3339 and private-capability variants are unobserved.
- `6.11-16`: Checks public declarations for both bound types. Private declaration capability and additional RFC 3339 variants require separate authorized evidence.
- `6.11-17`: Checks public declarations for both bound types. Private declaration capability and additional RFC 3339 variants require separate authorized evidence.
- `6.11-18`: Checks syntax and exact bounds for selected Core calendar and fractional instant vectors. Other RFC 3339 and private-capability variants are unobserved.
- `6.15-15`: One job requires a returned title under an unchanged grant. Other application requirements remain unobserved.
- `6.16-21`: Checks a configured expiry on final review after narrowing the data time window. Other expiry policies and equivalent date wording need separate evidence.
- `7.0-3`: For each supported companion that expands a detail, approve one permitted outcome and decline another. Compare each request identifier with its documented correlation in the recorded outcomes.
- `7.2-3`: Checks a non-empty floor at initial issuance and an issuance after a declaration revision. A target that requires a fresh review on revision change still needs a capture of the fresh decision.
- `7.2-4`: Compares the same synthetic Core grant at initial and refresh delivery after the declaration changes. Other later authorization results and companion bindings need an equivalent capture.
- `7.2-9`: Checks displayed client metadata against the artifact and its recipient identity in one ordinary approval. Repeat for fallback, verified and software-statement identities.
- `7.2-13`: Compares declaration text rendered on earlier steps that affected an owner choice with retained consent evidence, or with its repeat on final review and the artifact and revision bindings. Steps the fixture does not report are unobserved.
- `7.4-2`: Checks repeated consent and two independent sectors for one synthetic subject and instance scope. Grantor IDs, reassignment to other subjects, and all response channels remain unobserved.
- `7.4-3`: Methodology review only. A reviewer assesses the identifier derivation design: how a client could invert or relate its identifier to an internal or another client's identifier, the secret or random source, and the namespaces. The finding states an explicit outcome and its partial scope. Sample identifiers cannot establish non-reversibility.
- `7.4-4`: Compares the issued subject.id and receiving client with the final artifact and retained consent when the owner elects a chosen identifier. It is skipped when the deployment offers no such election.
- `7.4-5`: Compares subject.id across two approvals around an election change, starting from each election. It is skipped when the deployment offers no chosen identifier.
- `7.4-6`: Checks a list response with a distinct synthetic internal subject. Other disclosure surfaces are unobserved.
- `7.7-1`: The AS cases change the declaration revision while the grant schema version and HTTP contract stay fixed. The client cases show the pinned HTTP contract does not follow a version-looking base path. The document release axis, the client's use of grant.version and each role's version decision points still need independent variation and review.
- `7.8-2`: The separate publisher check compares one successor's reads at the first token's deadline, including supported cache and signed URL paths. Other grants, artifact policies and bindings require their own evidence.
- `7.10-2`: The RS cases check separated list reads with calendar and fractional instant boundaries, invalid and missing values, and independently observed unbounded controls. The AS cases cover refusal of an impossible date and a malformed instant, acceptance of lowercase input, and issuance of a window that retains a real leap second, its offset and precision. They also cover refusal of :60 on an invalid UTC day or minute. -00:00 and other RFC 3339 forms are unobserved for the AS, as are other time forms, host zones and read paths for the RS.
- `7.14-1`: The client probe covers a retention deadline that overlaps a conservative time bound. The AS cases read the stop-use deadline as the effective time plus 48 elapsed hours and show a deletion date only from a reported receipt. The AS's own clock uncertainty (skew, rollback, restored state) and the reconciliation and retry limits remain unverified, as do other client limits.
- `8.0-1`: Exercises discovery and granted stream, record and attachment reads. Each remaining Section 8 operation and each independent client/server pair needs its own observations.
- `8.3-2`: Checks a list response with a distinct synthetic internal subject. Other disclosure surfaces are unobserved.
- `8.3-3`: Checks ordinary Core instance mappings and a malformed response in one separated list read. Other operations and token contexts are unobserved.
- `8.3-4`: Compares two sources in one issuer, subject and client scope. Repeat across every deployed issuance path.
- `8.3-5`: Checks a known owner scope spanning two sources on the ordinary owner path.
- `8.3-6`: Checks ordinary Core client and owner captures across two sources. Additional sources, token paths, and source-join variants require separate captures.
- `8.3-7`: Checks local fault captures for normal client list reads on one synthetic instance. Owner missing-binding and additional query operations remain unverified.
- `8.3-10`: Checks an independently changed current schema on a sparse separated list read. Other fallback inputs, current declaration changes and read surfaces need separate evidence.
- `8.3-11`: Co-located deployments only: compares sparse reads with the required_fields set read from the local grant context. Without a control that changes the current declaration, the case cannot prove the RS did not consult it; the separated counterpart is 8.3-10.
- `8.3-12`: Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately.
- `8.3-13`: Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately.
- `8.3-14`: Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately.
- `8.3-15`: Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately.
- `8.3-16`: Checks an independently changed current schema on a sparse separated list read. Other fallback inputs, current declaration changes and read surfaces need separate evidence.
- `8.3-18`: Checks the initial normal Core token response. Repeat for every other client-facing result channel.
- `8.3-20`: The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.
- `8.4-3`: The AS refuses an unknown detail beside a valid Core detail. Other supported authorization entry points and an unknown detail submitted alone require equivalent evidence.
- `8.5-4`: Checks for a granularity declaration when sampled client responses or ordinary collection captures attach freshness.
- `8.5-6`: Observes discovery when the metadata response carries no PDPP-Version header or an unrelated one, against a matching-header control. Discovery through a 401 challenge's resource_metadata parameter and whether the application sends PDPP-Version on the metadata request remain unobserved.
- `8.12-4`: Observes a client list with a mixed granted and denied fieldset and an owner list pairing one declared view with one schema field. Other fieldsets and selector pairs remain unobserved.
- `8.12-17`: Deletes a not-yet-served record after page one of an owner changes_since session on each stream semantics and checks later pages. A client-token session is observed by the resumed-session horizon case 8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions, which deletes a record after page one and checks the old session's later pages. Deletion followed by reinsertion during the session is judged under 8.L2255d. See 8.12-28 for the next session.
- `8.12-29`: Uses passive captures of a six-record synthetic stream in both owner sort directions after a declaration change, with the historical client grant as a control. Checks instance and key ties and null and absent values. Other cursor field types and page boundaries are unobserved.
- `8.13-6`: Partial. RS-23/client-detail-refuses-instance-outside-grant names a handle the grant never lists, which need not exist. It does not name an existing instance outside the grant, so a server that serves a record from another instance it recognises is not caught. Owner scope is not exercised.
- `8.13-7`: Checks the wire refusal defined in §8.12 for one ordinary client detail read with expand[]. Declaration lookup order and other detail contexts require further evidence.
- `8.14-3`: A fresh detail read of the deleted record is not found and a fresh list read to the end no longer carries it. Permanence across a restart and over time is not observable through exchanges.
- `8.15-7`: The clock and signed delivery are verified on the declared loopback authority. Supply independent expiry evidence for each deployed storage authority.
- `8.15-10`: Checks one expiring Core client access token. Owner and other supported expiring token types need separate captures.
- `9.4-1`: Partial. Run --check-classification on the shareable report. It compares the kind and roles of each held-data assertion (scenarios P, C and D) with the pinned plan. It does not check the onward-disclosure assertions (O scenarios), which 9.5-1 covers.
- `9.5-1`: Partial. Run --check-classification on the shareable report. It compares the kind and roles of each onward-disclosure assertion (O scenarios) with the pinned plan. It does not check the held-data assertions (P, C and D scenarios), which 9.4-1 covers.
- `10.2-3`: The RS records path is exercised with cached results beyond 60 seconds and beyond an earlier token exp. In-flight positives cross each limit on both records and signed-blob reads. Other RS surfaces and standalone replay remain unverified.
- `10.2-11`: The locked text labels this paragraph non-normative and describes an expectation for a future specification.
- `10.4-1`: Binds the Collection Profile's INTERACTION channel, which Core's HTTP surface does not expose; logs and persisted state are outside what a black-box client can read.
- `10.8-11`: Records of a retried request with a credential whose revocation took effect are compared with the retained request and the durable instruction records. A path with no recorded retry, and any credential field the retained request does not store, remain unverified. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.
- `12.3-1`: Whether a stream name "encodes predicate logic" is a semantic judgement no static check settles. The paragraph is headed "(non-normative)" yet carries a MUST NOT; recorded at the keyword's level and flagged for the spec lock.
- `12.4-1`: Checks a Core RS list extension against its independent grant projection. The AS case compares ordinary grants frozen while an optional extension is enabled against owner-approved terms retained outside the AS (streams, fields, required fields, instances, resources, window, access mode, purpose, expiry and processing permissions). It runs only when the operator names the enabled extension and supplies those grants and terms; otherwise the AS role stays unresolved. Grants the operator did not supply, extension behavior at read time, and approvals the suite cannot retain independently are not covered.
- `12.4-2`: Checks metadata discovery for an independently exercised optional Core freshness capability. The AS cases compare the advertised revocation endpoint and the lifecycle recovery detail type with the AS's own configuration. Other capabilities and companion claims require authoritative registration and deployment evidence.
- `12.4-3`: Observes unknown members of several JSON types in resource metadata and in AS metadata. Unknown capabilities inside known members, token responses and other metadata documents, and a malformed known-field parse-failure control remain unobserved.


## Sampled passes

### 4.6-10 (resource-server) · PASS

A pass means every tested example passed.

Tested on

- 4.6-10/emission-time-stays-in-owner-envelope · The same list and detail record omit emitted\_at for a client and include it for the owner. (#1 GET /v1/streams/\*/records → 200, #2 GET /v1/streams/\*/records → 200, #3 GET /v1/streams/\*/records/\* (query: instance\_id) → 200, #4 GET /v1/streams/\*/records/\* (query: instance\_id) → 200)

### 4.7-20 (resource-server) · PASS

A pass means every tested example passed.

Tested on

- RS-2/field-projection-not-exceeded · Records returned under a field-narrowed grant carry no field outside the grant's fields allowlist. (#1 GET /v1/streams/\*/records → 200)

### 4.10-1 (resource-server) · PASS

A pass means every tested example passed.

Tested on

- RS-1/blob-ref-mime-type-valid · Every blob\_ref.mime\_type on the records served for the blob fixture's grant is a valid media type. (#1 GET /v1/streams/\*/records → 200)

### 5.10-9 (resource-server) · PASS

A pass means every tested example passed.

Tested on

- RS-15/client-metadata-projection-closed · Client-token stream metadata exposes only granted fields and omits current view/relationship/query capability. (#1 GET /v1/streams/\* → 200)

### 8.12-9 (resource-server) · PASS

A pass means every tested example passed.

Tested on

- RS-10/oversized-limit-clamped-with-warning · A limit above the maximum returns a bounded page with a limit\_clamped warning, not an error and not a silent truncation. (#1 GET /v1/streams/\*/records (query: limit) → 200)

### 8.17-5 (resource-server) · PASS

A pass means every tested example passed.

Tested on

- RS-11/alternate-identifiers-are-not-coerced · Alternate identifiers never serve records under a different selected contract. (#1 GET /v1/streams/\*/records → 400, #2 GET /v1/streams/\*/records → 400, #3 GET /v1/streams/\*/records → 400, #4 GET /v1/streams/\*/records → 400)

### 8.17-7 (resource-server) · PASS

A pass means every tested example passed.

Tested on

- RS-11/unsupported-version-rejected · An unsupported HTTP contract identifier returns 400 unsupported\_version without selecting a contract. (#1 GET /v1/streams/\*/records → 200, #2 GET /v1/streams/\*/records → 400)
- RS-11/http-contract-confirmation-on-read · An absent or exact PDPP-Version selects 0.1 on a read, and a quoted identifier is rejected without selection. (#1 GET /v1/streams/\*/records → 200, #2 GET /v1/streams/\*/records → 200, #3 GET /v1/streams/\*/records → 400)

### 8.17-14 (resource-server) · PASS

A pass means every tested example passed.

Tested on

- RS-11/unsupported-version-is-not-echoed · An unsupported requested identifier is never echoed as selected. (#1 GET /v1/streams/\*/records → 400)


## Review evidence

These packets record human findings for the specified role and deployment. The governance review uses these findings.

| Clause or procedure | Role | Finding | Claim | Artifact SHA-256 | Reviewed by | Date |
| --- | --- | --- | --- | --- | --- | --- |
| — | — | — | No review evidence attached. | — | — | — |

### MUST clause evidence by role

| Role | Passed cases | Passed review | Inapplicable | Pending evidence | Failed |
| --- | --- | --- | --- | --- | --- |
| resource-server | 20 | 0 | 3 | 176 | 2 |
| authorization-server | 4 | 0 | 0 | 366 | 4 |

### Governance review readiness

Overall: **failed**. Status decisions follow GOVERNANCE.md Section 5.

| Role | Readiness | Missing registered cases | Reviewed numbered MUSTs | Pending numbered MUSTs | Pending scenario assertions | Failed scenario assertions |
| --- | --- | --- | --- | --- | --- | --- |
| resource-server | failed | 0 | — | RS-2, RS-3, RS-4, RS-5, RS-9, RS-11, RS-12, RS-14, RS-16, RS-17, RS-18, RS-20, RS-21, RS-22, RS-23, RS-24, RS-25, RS-26, RS-27, RS-28, RS-29, RS-30, RS-31, RS-32, RS-33 | 17 | 0 |
| authorization-server | failed | 0 | — | AS-1, AS-3, AS-4, AS-5, AS-6, AS-7, AS-8, AS-9, AS-10, AS-12, AS-13, AS-15, AS-16, AS-20, AS-21, AS-22, AS-23, AS-24, AS-25, AS-26, AS-27, AS-28, AS-29, AS-30, AS-31, AS-32, AS-33, AS-34, AS-36, AS-37, AS-38, AS-39, AS-40, AS-41, AS-42, AS-43, AS-44, AS-45, AS-46, AS-47, AS-48, AS-49, AS-50, AS-51, AS-52, AS-53, AS-54, AS-55, AS-56, AS-57 | 62 | 0 |

## Held-data and independent-recipient scenarios

| Core case | Assertion | Observation | Executable verdict | Evidence by role | Evidence or procedure |
| --- | --- | --- | --- | --- | --- |
| P1 Owner withdrawal at the AS | AS-41/P1-owner-withdrawal-requires-each-disposition | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P1 Owner withdrawal at the AS | AS-41/P1-withdrawal-records-each-owner-disposition | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P1 Owner withdrawal at the AS | AS-42/P1-keep-then-owner-erasure | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P1 Owner withdrawal at the AS | AS-42/P1-keep-permits-held-data | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P1a Package with an ended child | AS-44/P1a-package-delete-includes-ended-child | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P1a Package with an ended child | AS-44/P1a-partial-package-delete-preserves-recorded-clocks | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P1a Package with an ended child | AS-44/P1a-partial-multi-grant-action-records-each-grant | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P2 One package child | AS-26/P2-package-sibling-remains-readable | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P2 One package child | P2 | protocol-visible | UNCOVERED | resource-server: pending |  |
| P3 Narrowing | AS-46/P3-narrowing-erases-old-grant-and-binds-new-fields | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P3 Narrowing | P3.owner-disposition-terms | adapter-observed | NOT RUN | authorization-server: "[redacted]" | Stage a narrower grant but pause before approval. Read the actual owner review. Keep describes surviving use and its retention limit. Delete describes erasure of the old copy and scope. Exercise both branches under the reviewed revision.. A review of procedure P3.owner-disposition-terms: this procedure is judged by a human review and no passing review is recorded. (input:review:P3.owner-disposition-terms) |
| P4 Revocation at the owner's direction | AS-25/P4-current-family-token-records-owner-delete | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P4 Revocation at the owner's direction | AS-25/P4-family-delete-without-owner-receipt-date | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P4 Revocation at the owner's direction | AS-25/P4-superseded-refresh-public-authentication | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P4 Revocation at the owner's direction | AS-25/P4-superseded-refresh-confidential-authentication | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P4 Revocation at the owner's direction | AS-44/P4-revocation-completes-after-durable-request-crash | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P4 Revocation at the owner's direction | AS-44/P4-family-delete-survives-takeover-and-reopen | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P5 Token revocation without a disposition | AS-25/P5-family-refresh-without-disposition | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P5 Token revocation without a disposition | AS-25/P5-family-access-without-disposition | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P5 Token revocation without a disposition | AS-25/P5-standalone-access-without-disposition | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P5 Token revocation without a disposition | P5.all-family-members | protocol-visible | NOT RUN | authorization-server: "[redacted]" | Create a supported multi-grant refresh family. Revoke the current family credential without a disposition, then query each member. Every member is revoked/permitted. Repeat for a supported superseded family credential.. A review of procedure P5.all-family-members: this procedure is judged by a human review and no passing review is recorded. (input:review:P5.all-family-members). Applies when: The deployment supports multi-grant refresh families. |
| P6 Expiry | AS-42/P6-ordinary-expiry-permits-held-data | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P6 Expiry | AS-42/P6-advance-erasure-at-expiry | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P6 Expiry | AS-42/P6-expired-grant-permits-held-data | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P6 Expiry | AS-42/P6-advance-election-effective-at-expiry | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P6 Expiry | P6.processing-expiry | protocol-visible | NOT RUN | authorization-server: "[redacted]" | For each registered supported processing profile, issue authority with a grant expiry and show usable processing before expiry. At expiry, exercise every supported issuance path and attempt continued use. No authority lasts past the reviewed expiry.. A review of procedure P6.processing-expiry: this procedure is judged by a human review and no passing review is recorded. (input:review:P6.processing-expiry). Applies when: The deployment supports a registered processing profile. |
| P6 Expiry | P6 | protocol-visible | UNCOVERED | resource-server: pending |  |
| P7 Security revocation | AS-46/P7-security-revocation-offers-later-disposition | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P8 Refresh replay | AS-20/P8-refresh-replay-preserves-held-data-state | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P9 AS decommission | AS-46/P9-decommission-shows-undelivered-erasure | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| P9 AS decommission | AS-46/P9-decommission-distinguishes-four-disposition-stages | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| C1a Retry after a failed attempt | AS-39/C1a-admits-lifecycle-query-per-retry-interval | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| C4 Deletion bound | C4.owner-deletion-date | adapter-observed | NOT RUN | authorization-server: "[redacted]" | Observe the AS owner display after delivery and before any received report. It shows no receipt-based deletion date. If a received report is sent, check that the displayed deletion date uses the reported first receipt.. A review of procedure C4.owner-deletion-date: this procedure is judged by a human review and no passing review is recorded. (input:review:C4.owner-deletion-date) |
| C7 Processing cessation | C7.each-supported-profile | protocol-visible | NOT RUN | authorization-server: "[redacted]" | Read each registered profile identifier, version and cessation bound. Use one acquisition covered by an ordinary grant and by a same-client processing grant. Issue authority before effective erasure and exercise new issuance and old authority after it. New authority excludes covered data and old authority stops within the profile bound.. A review of procedure C7.each-supported-profile: this procedure is judged by a human review and no passing review is recorded. (input:review:C7.each-supported-profile). Applies when: The deployment supports a registered processing profile. |
| C7 Processing cessation | C7.owner-stop-time | adapter-observed | NOT RUN | authorization-server: "[redacted]" | For each supported permission, observe the AS owner display for an erasure instruction covering data also covered by a same-client processing grant. Check that it shows the time by which processing of that data stops under the registered defining profile and version.. A review of procedure C7.owner-stop-time: this procedure is judged by a human review and no passing review is recorded. (input:review:C7.owner-stop-time). Applies when: The deployment supports a registered processing profile. |
| C9 Legal retention | AS-42/C9-retained-until-accepts-only-three-forms | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| C9 Legal retention | AS-42/C9-legal-hold-display-and-correction-history | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1 Restore safety | AS-44/D1-main-store-restore-never-revives-erased-grant | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1 Restore safety | AS-44/D1-stale-advance-election-never-establishes-erasure | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1 Restore safety | RS-3/D1-restored-records-refuse-revoked-grant-after-cache-bound | protocol-visible | NOT RUN | resource-server: pending | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1 Restore safety | AS-44/D1-stale-replica-never-promotes-obsolete-advance-election | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1 Restore safety | AS-44/D1-restored-history-cannot-compute-a-positive-introspection | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1 Restore safety | AS-44/D1-in-flight-introspection-rechecks-history-at-takeover | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1 Restore safety | AS-44/D1-ids-are-not-reused-after-restore | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1 Restore safety | AS-44/D1-pairwise-identifier-survives-restore | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | RS-3/D1a-restored-cache-keeps-original-lifetime | protocol-visible | NOT RUN | resource-server: pending | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | RS-3/D1a-restored-cache-honors-original-read-deadline | protocol-visible | NOT RUN | resource-server: pending | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | RS-3/D1a-late-positive-introspection-cannot-authorize-records | protocol-visible | NOT RUN | resource-server: pending | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | RS-3/D1a-late-positive-introspection-cannot-authorize-signed-blob | protocol-visible | NOT RUN | resource-server: pending | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | RS-3/D1a-late-introspection-past-token-expiry-records | protocol-visible | NOT RUN | resource-server: pending | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | RS-3/D1a-late-introspection-past-token-expiry-signed-blob | protocol-visible | NOT RUN | resource-server: pending | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | RS-3/D1a-positive-cache-expires-by-sixty-seconds | protocol-visible | NOT RUN | resource-server: pending | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | RS-3/D1a-positive-cache-never-outlives-token-exp | protocol-visible | NOT RUN | resource-server: pending | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | RS-3/D1a-clock-rollback-keeps-original-cache-lifetime | protocol-visible | NOT RUN | resource-server: pending | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | AS-44/D1a-no-authorization-code-issuance-from-restored-history | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | AS-44/D1a-no-device-code-issuance-from-restored-history | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | AS-44/D1a-no-token-redelivery-issuance-from-restored-history | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | AS-44/D1a-refresh-cannot-revive-revoked-grant | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | AS-44/D1a-restored-token-cannot-authenticate-lifecycle-write | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | AS-44/D1a-package-fanout-cannot-revive-revoked-child | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D1a Restore across issuance paths | AS-44/D1a-no-second-code-redemption-or-single-use-window | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D2 Lifecycle authentication | AS-39/D2-expired-token-and-indistinguishable-grant-errors | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D3 Recovery after lifecycle compromise | AS-47/D3-recovery-only-queries-and-writes-covered-grants | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D4 History loss | AS-44/D4-history-loss-pends-owner-action-and-fails-closed | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D4 History loss | AS-44/D4-owner-discloses-durability-and-cache-limits | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D4 History loss | D4.loss-across-other-enforcement-paths | adapter-observed | NOT RUN | authorization-server: "[redacted]", resource-server: pending | Under detected history loss, exercise every enabled enforcement path besides the lifecycle query, refresh and introspection probes. Include authorization codes, device codes, pending delivery, direct fan-out and any registered processing profile. Check ordered recovery before any pending owner action can appear complete.. A review of procedure D4.loss-across-other-enforcement-paths: this procedure is judged by a human review and no passing review is recorded. (input:review:D4.loss-across-other-enforcement-paths). Applies when: The role has another enabled enforcement path. |
| D4 History loss | D4.outside-evidence-and-suffix | adapter-observed | NOT RUN | authorization-server: "[redacted]", resource-server: pending | Preserve independent evidence and epoch for acknowledged erasure E, lose just the suffix containing E, and try each enforcement point. Each fails closed. Separately fault advancement of the outside evidence and ensure E is never acknowledged.. A review of procedure D4.outside-evidence-and-suffix: this procedure is judged by a human review and no passing review is recorded. (input:review:D4.outside-evidence-and-suffix). Applies when: The deployment keeps event-specific evidence outside the history store. |
| D4 History loss | D4.single-store-snapshot | adapter-observed | NOT RUN | authorization-server: "[redacted]", resource-server: pending | On a one-store mechanism, capture a snapshot before E, acknowledge E, and restore through the declared detected path. The risk is disclosed and no current credentials or positive assessments are minted.. A review of procedure D4.single-store-snapshot: this procedure is judged by a human review and no passing review is recorded. (input:review:D4.single-store-snapshot). Applies when: The deployment uses a single-store mechanism. |
| D4 History loss | D4.undeclared-rollback | adapter-observed | NOT RUN | authorization-server: "[redacted]", resource-server: pending | Roll back through a path the deployment explicitly says it does not detect. Inspect the durability statement for this failure domain and what it can revive. An undetected rollback alone does not fail the case.. A review of procedure D4.undeclared-rollback: this procedure is judged by a human review and no passing review is recorded. (input:review:D4.undeclared-rollback). Applies when: The deployment has a rollback path outside its declared detection scope. |
| D5 Reports after revocation | AS-43/D5-deletion-date-only-after-authenticated-receipt | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D5 Reports after revocation | AS-39/D5-conveyed-delete-records-owner-choice-time | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D5 Reports after revocation | AS-39/D5-conveyed-delete-without-receipt-date | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| D5 Reports after revocation | AS-43/D5-owner-stage-and-recorded-event-clocks | adapter-observed | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| O6 Owner-held RS and fresh grant | RS-2/O6-fresh-owner-grant-uses-own-recipient | protocol-visible | NOT RUN | resource-server: pending | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
| O7 Unsupported release permission | AS-14/O7-unknown-release-permission-has-no-ordinary-fallback | protocol-visible | NOT RUN | authorization-server: "[redacted]" | No declared isolated lifecycle deployment and failure domains. (control:lifecycleDeployment) |
