# Assessment: vana-uu-api vc421ab74354f40440320d55b89600fffb7873679
Limits: UU API is driven through its app-facing record route against a grant seeded into its disposable database. Status and error code are UU API's own, not the peer's. UU API keeps no record copy, runs no sync session and exposes no clock, so rows that need those controls are Not verified.  
Core: PDPP Core v0.1.0 locked text (27 October 2026) (2553c73117642b8038fbe9807e65ac327763d87c)  
Verdict: at least one required assertion failed  
Scope: 277 in scope, 1338 belong to unclaimed roles and are listed apart  

Required assertions  

client: pass 3, fail 1, not applicable 0, not verified 236, attested 0  
NOT-VERIFIED · CL-1 · Core line 2620 · CL-1/authorization-request-names-only-the-accepted-source  
  Core: Submits selection requests using the RFC 9396 \`authorization\_details\` envelope.  
  Missing input: Precondition not arranged: A Vana Account-shaped peer, or a UU API hook that takes an AS directly: UU API starts a flow with a PAR to a Vana Account origin and trusts the callback only through Account's signed handoff, which the suite's PDPP AS peer does not issue.  
NOT-VERIFIED · CL-1 · Core line 2620 · CL-1/selected-view-uri-is-sent-as-an-opaque-identifier  
  Core: Submits selection requests using the RFC 9396 \`authorization\_details\` envelope.  
  Missing input: No captured authorization request carried the selected view "urn:fixture:view:summary". Whether the application cannot select by view, refused this identifier or dropped it is not a decision about how it treats the identifier.  
FAIL · CL-2 · Core line 2621 · CL-2/grant-revocation-stops-further-requests  
  Core: Uses access tokens (not raw grants) to authenticate with the resource server.  
  Detail: Expected one access-token request ending in 401 grant\_revoked; observed 1 request(s), status 503, code lifecycle\_unavailable.  
  Evidence: Expected one access-token request ending in 401 grant\_revoked; observed 1 request(s), status 503, code lifecycle\_unavailable. (source: Peer fixture request log and client readback)  
PASS · CL-3a · Core line 2622 · CL-3/forwards-cursors-as-opaque-values  
  Core: Treats \`cursor\` and \`changes\_since\` tokens as opaque and from distinct token spaces.  
  Evidence: The client forwards a server-issued page cursor byte-for-byte without parsing or constructing it. (source: Peer fixture request log and client readback)  
NOT-VERIFIED · CL-3b · Core line 2622 · CL-3/changes-since-does-not-reuse-next-cursor  
  Core: MUST NOT use a \`next\_cursor\` value as a \`changes\_since\` parameter.  
  Missing input: Precondition not arranged: A Stream Sync client: UU API has no sync session (it forwards cursor and changes\_since verbatim and stores no copy). The held-data manager is the Vana SDK's, a separate product.  
NOT-VERIFIED · CL-4 · Core line 2623 · CL-4/stores-terminal-next-changes-since  
  Core: Stores \`next\_changes\_since\` from the terminal page of a \`changes\_since\` response for use in the next sync session.  
  Missing input: Precondition not arranged: A Stream Sync client: UU API has no sync session (it forwards cursor and changes\_since verbatim and stores no copy). The held-data manager is the Vana SDK's, a separate product.  
NOT-VERIFIED · CL-5a · Core line 2624 · CL-5/full-resync-after-cursor-expired  
  Core: Respects HTTP 410 \`cursor\_expired\` responses by starting again from \`beginning\`, rather than retrying with the expired token.  
  Missing input: Precondition not arranged: A Stream Sync client: UU API has no sync session (it forwards cursor and changes\_since verbatim and stores no copy). The held-data manager is the Vana SDK's, a separate product.  
NOT-VERIFIED · CL-5a · Core line 2624 · CL-5/endpoint-cursor-expiry-also-full-resyncs  
  Core: Respects HTTP 410 \`cursor\_expired\` responses by starting again from \`beginning\`, rather than retrying with the expired token.  
  Missing input: Precondition not arranged: A Stream Sync client: UU API has no sync session (it forwards cursor and changes\_since verbatim and stores no copy). The held-data manager is the Vana SDK's, a separate product.  
NOT-VERIFIED · CL-5b · Core line 2624 · CL-5/beginning-session-replaces-the-stored-copy  
  Core: After every completed \`beginning\` session, replaces its copy of the stream synchronized under that grant and query context with that session's result.  
  Missing input: Requires the client's storedCopy readback for the fixture grant and query.  
NOT-VERIFIED · CL-5c · Core line 2624 · CL-5/sync-record-replaces-fields-and-preserves-null  
  Core: Applies each returned record as a replacement of its copy within the same projection, never as a partial update: omission of an optional field inside that projection removes it, and a present \`null\` is a stored null.  
  Missing input: Requires the client's storedCopy readback for the fixture grant and query.  
PASS · CL-7a · Core line 2626 · CL-7/unknown-error-code-keeps-http-status-authoritative  
  Core: Treats unrecognized error codes as opaque, falling back to the exact HTTP status code and applicable response headers rather than failing on an unknown code.  
  Evidence: An unknown error code remains opaque and cannot replace the actual HTTP status. (source: Peer fixture request log and client readback)  
PASS · CL-7b · Core line 2626 · CL-7/status-incompatible-code-does-not-override-status  
  Core: Takes the actual status code and headers as the authoritative outcome.  
  Evidence: A status-incompatible error code cannot turn a 403 response into a 410 control-flow result. (source: Peer fixture request log and client readback)  
NOT-VERIFIED · CL-7b · Core line 2626 · CL-7/unknown-error-code-preserves-bearer-challenge  
  Core: Takes the actual status code and headers as the authoritative outcome.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
PASS · CL-7d · Core line 2626 · CL-7/unknown-error-identifiers-do-not-break-parser  
  Core: Ignores an absent, unrecognized, or status-incompatible \`type\` for control flow, and never fails to parse on an unknown \`code\` or \`type\`.  
  Evidence: Malformed unknown error identifiers do not make the client fail to parse a 403 response. (source: Peer fixture request log and client readback)  
NOT-VERIFIED · CL-8a · Core line 2627 · CL-8/reads-source-kind-from-grant  
  Core: Where local policy depends on source provenance, MUST read \`source.kind\` from the issued grant and apply that policy before first use of the records.  
  Missing input: Requires an adapter declaring its provenance policy.  
NOT-VERIFIED · CL-8b · Core line 2627 · CL-8/unknown-source-kind-does-not-satisfy-known-kind-policy  
  Core: A client MUST NOT assume a provenance class it did not read from the grant, and MUST NOT treat an unrecognized \`source.kind\` as either known value.  
  Missing input: Requires an adapter declaring its provenance policy.  
NOT-VERIFIED · CL-9a · Core line 2628 · CL-9/later-read-stops-using-invalid-token  
  Core: Stops using an access token on a 401 with Bearer error \`invalid\_token\`, and stops requests against a grant on \`grant\_revoked\`.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-10b · Core line 2629 · CL-10/tombstone-matches-instance-and-record  
  Core: Treats a tombstone for a record it does not hold as a no-op.  
  Missing input: Requires the client's storedCopy readback for the fixture grant and query.  
NOT-VERIFIED · CL-11a · Core line 2630 · CL-11/empty-results-and-record-misses-stay-query-local  
  Core: Does not infer from an empty result, the end of pagination, a tombstone, or a 404 that a record does not exist at the source or that collection is complete.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-12 · Core line 2631 · CL-12/requests-detail-type-only-after-metadata-establishes-support  
  Core: Establishes that the AS advertises \`https://pdpp.dev/data-access\` before requesting it.  
  Missing input: Precondition not arranged: A Vana Account-shaped peer, or a UU API hook that takes an AS directly: UU API starts a flow with a PAR to a Vana Account origin and trusts the callback only through Account's signed handoff, which the suite's PDPP AS peer does not issue.  
NOT-VERIFIED · CL-13a · Core line 2632 · CL-13/uninterpretable-grant-prevents-disclosure-request  
  Core: Inspects the authorization result in each token response, including refresh responses, before requesting record disclosure, and requests no disclosure when it cannot obtain or interpret the result.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-13a · Core line 2632 · CL-13/refresh-disclosure-requires-an-interpretable-result  
  Core: Inspects the authorization result in each token response, including refresh responses, before requesting record disclosure, and requests no disclosure when it cannot obtain or interpret the result.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-13a · Core line 2632 · CL-13/multi-grant-disclosure-requires-an-interpretable-grant  
  Core: Inspects the authorization result in each token response, including refresh responses, before requesting record disclosure, and requests no disclosure when it cannot obtain or interpret the result.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-13a · Core line 2632 · CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant  
  Core: Inspects the authorization result in each token response, including refresh responses, before requesting record disclosure, and requests no disclosure when it cannot obtain or interpret the result.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-13a · Core line 2632 · CL-13/disclosure-requests-follow-the-issued-result  
  Core: Inspects the authorization result in each token response, including refresh responses, before requesting record disclosure, and requests no disclosure when it cannot obtain or interpret the result.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-13b · Core line 2632 · CL-13/authorization-is-not-inferred-from-token-syntax  
  Core: Does not infer authorization from its original request, a tool listing, or token syntax.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-14 · Core line 2633 · CL-14/accepts-projected-record-against-full-schema  
  Core: Does not validate a projected \`data\` object as a full stream record.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-15b · Core line 2634 · CL-15/ignores-list-and-record-response-extensions  
  Core: Does not fail to parse because of that member, as \[Response forward compatibility\](\#response-forward-compatibility) requires.  
  Missing input: Requires the client's storedCopy readback for the fixture grant and query.  
NOT-VERIFIED · CL-16b · Core line 2635 · CL-16/ignores-unknown-evidence-type-and-role  
  Core: Ignores an item with an unknown \`type\` or \`attester.role\`.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-16c · Core line 2635 · 4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition  
  Core: Treats a local reference to an item that the response does not carry as absent, and retrieves a URI reference only as the type's profile defines.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-16d · Core line 2635 · 4.7-9/unverifiable-binding-supplies-no-provenance  
  Core: Infers record provenance from an item only when it has verified the item's binding to its own record context.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-16f · Core line 2635 · 4.7-10/delivered-evidence-is-not-verification  
  Core: Does not treat delivery as verification, and decides itself whether to trust the attester.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · CL-18 · Core line 2637 · CL-18/unadvertised-permission-not-requested  
  Core: Requests a processing permission only when the AS advertises it in \`pdpp\_processing\_permissions\_supported\`, in a detail separate from any ordinary access, and with a \`purpose\_description\` where Section 6 requires one.  
  Missing input: Precondition not arranged: A Vana Account-shaped peer, or a UU API hook that takes an AS directly: UU API starts a flow with a PAR to a Vana Account origin and trusts the callback only through Account's signed handoff, which the suite's PDPP AS peer does not issue.  
NOT-VERIFIED · CL-27 · Core line 2646 · CL-27/custom-purpose-request-includes-owner-description  
  Core: Sends a non-empty \`purpose\_description\` that the owner can understand with any purpose code outside Appendix A.  
  Missing input: Precondition not arranged: A Vana Account-shaped peer, or a UU API hook that takes an AS directly: UU API starts a flow with a PAR to a Vana Account origin and trusts the callback only through Account's signed handoff, which the suite's PDPP AS peer does not issue.  
NOT-VERIFIED · CL-28 · Core line 2647 · CL-28/refresh-goes-to-the-issuer-that-delivered-the-grant  
  Core: Retains the authenticated AS issuer with every grant and does not infer it from \`grant\_id\`, \`source.id\`, or an untrusted credential, as Section 8 requires.  
  Missing input: UNVERIFIED: Requires an application that keeps issued grants in its own storage.  
NOT-VERIFIED · CL-28 · Core line 2647 · CL-28/lifecycle-query-goes-to-the-issuer-that-delivered-the-grant  
  Core: Retains the authenticated AS issuer with every grant and does not infer it from \`grant\_id\`, \`source.id\`, or an untrusted credential, as Section 8 requires.  
  Missing input: UNVERIFIED: Requires an application that keeps issued grants in its own storage.  
NOT-VERIFIED · CL-28 · Core line 2647 · CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant  
  Core: Retains the authenticated AS issuer with every grant and does not infer it from \`grant\_id\`, \`source.id\`, or an untrusted credential, as Section 8 requires.  
  Missing input: UNVERIFIED: Requires an application that keeps issued grants in its own storage.  
PASS · CL-32a · Core line 2651 · CL-32/pins-http-version-on-record-read  
  Core: Pins a supported HTTP contract with \`PDPP-Version\` on each Core RS operation, including retries and pagination, and verifies the selected version before using a successful response.  
  Evidence: An ordinary Core list-records request carries the client's selected 0.1 HTTP contract. (source: Peer fixture request log and client readback)  
PASS · CL-32a · Core line 2651 · CL-32/rejects-unconfirmed-http-version-on-record-read  
  Core: Pins a supported HTTP contract with \`PDPP-Version\` on each Core RS operation, including retries and pagination, and verifies the selected version before using a successful response.  
  Evidence: An ordinary list-records call does not report success when the 2xx response omits, mismatches, or repeats PDPP-Version. (source: Peer fixture request log and client readback)  
PASS · CL-32a · Core line 2651 · CL-32/confirms-only-the-exact-http-version-identifier  
  Core: Pins a supported HTTP contract with \`PDPP-Version\` on each Core RS operation, including retries and pagination, and verifies the selected version before using a successful response.  
  Evidence: A client accepts a list response only when its PDPP-Version value is exactly the requested identifier, not a number, semantic-version range or date that parses to it. (source: Peer fixture request log and client readback)  
NOT-VERIFIED · CL-32a · Core line 2651 · CL-32/pins-http-version-through-sync-pagination  
  Core: Pins a supported HTTP contract with \`PDPP-Version\` on each Core RS operation, including retries and pagination, and verifies the selected version before using a successful response.  
  Missing input: Precondition not arranged: A Stream Sync client: UU API has no sync session (it forwards cursor and changes\_since verbatim and stores no copy). The held-data manager is the Vana SDK's, a separate product.  
NOT-VERIFIED · CL-32a · Core line 2651 · CL-32/refuses-data-from-unconfirmed-http-version  
  Core: Pins a supported HTTP contract with \`PDPP-Version\` on each Core RS operation, including retries and pagination, and verifies the selected version before using a successful response.  
  Missing input: Requires the client's storedCopy readback to observe whether unconfirmed data was used.  
NOT-VERIFIED · CL-32b · Core line 2651 · CL-32/version-looking-query-base-does-not-select-the-http-contract  
  Core: Does not infer a contract from a URL path, grant schema, document release, or profile version, and does not silently fall back after a version failure.  
  Missing input: UNVERIFIED: Requires an isolated application that discovers its query base from resource metadata.  
NOT-VERIFIED · CL-33a · Core line 2652 · CL-33/mandatory-fields-follow-the-issued-grant-before-disclosure  
  Core: Reads each StreamGrant's \`required\_fields\` from the authorization result before requesting disclosure.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · 5.4-5 · Core line 819 · 5.4-5/client-does-not-override-display-descriptions  
  Core: The requesting client MUST NOT override or supplement these descriptions in the selection request.  
  Missing input: Precondition not arranged: A Vana Account-shaped peer, or a UU API hook that takes an AS directly: UU API starts a flow with a PAR to a Vana Account origin and trusts the callback only through Account's signed handoff, which the suite's PDPP AS peer does not issue.  
NOT-VERIFIED · 6.15-15 · Core line 1268 · 6.15-15/job-sufficiency-depends-on-returned-records  
  Core: A client MUST evaluate application sufficiency separately.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · 4.11-3a · Core line 599 · 4.11-3/accepts-redacted-reference-in-place@4.11-3a  
  Core: A client MUST accept a redacted form wherever a \`resource\_ref\` can appear, and MUST treat it as a reference that it cannot follow.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · 4.11-3b · Core line 599 · 4.11-3/accepts-redacted-reference-in-place@4.11-3b  
  Core: A client MUST accept a redacted form wherever a \`resource\_ref\` can appear, and MUST treat it as a reference that it cannot follow.  
  Missing input: Requires an isolated application reader accepting fixture token responses.  
NOT-VERIFIED · 8.5-6 · Core line 2050 · 8.5-6/metadata-is-obtained-without-version-negotiation  
  Core: A client MUST obtain protected resource metadata without depending on \`PDPP-Version\` negotiation.  
  Missing input: UNVERIFIED: Requires an isolated application that discovers its query base from resource metadata.  
NOT-VERIFIED · S12-extensions-3 · Core line 2896 · 12.4-3/resource-metadata-unknown-capability-is-ignored  
  Core: Unrecognized declared capabilities MUST be ignorable by clients, as unknown response members are (\[Response forward compatibility\](\#response-forward-compatibility)).  
  Missing input: UNVERIFIED: Requires an isolated application that discovers its query base from resource metadata.  
NOT-VERIFIED · S12-extensions-3 · Core line 2896 · 12.4-3/authorization-server-metadata-unknown-capability-is-ignored  
  Core: Unrecognized declared capabilities MUST be ignorable by clients, as unknown response members are (\[Response forward compatibility\](\#response-forward-compatibility)).  
  Missing input: Precondition not arranged: A Vana Account-shaped peer, or a UU API hook that takes an AS directly: UU API starts a flow with a PAR to a Vana Account origin and trusts the callback only through Account's signed handoff, which the suite's PDPP AS peer does not issue.  
NOT-VERIFIED · CL-5c · Core line 2624 · CL-5/ordinary-read-record-replaces-fields-and-preserves-null  
  Core: Applies each returned record as a replacement of its copy within the same projection, never as a partial update: omission of an optional field inside that projection removes it, and a present \`null\` is a stored null.  
  Missing input: A read-back of what UU API holds per stream: UU API stores no record payload, so no copy exists to read.  
NOT-VERIFIED · P4-1 · Core line 2670 · CL-25/P4-client-deletion-starts-while-as-unreachable  
  Core: The client's stop-use and deletion clocks start at the owner's choice, not at AS acceptance.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · P3-3 · Core line 2669 · CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition  
  Core: If the client reacquires data, the acquisition uses G2 within G2's scope.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-1 · Core line 2678 · CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt@C2-1  
  Core: The client stops use as soon as practicable after authenticated receipt; starting or scheduling cancellation alone does not stop use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-4 · Core line 2678 · CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt@C2-4  
  Core: No queued or in-flight use occurs after the earliest applicable deadline, including w plus the stop-use bound.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-5 · Core line 2678 · CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt@C2-5  
  Core: In a variant with later receipt, it stops at once on receipt.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-6 · Core line 2678 · CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt@C2-6  
  Core: In a variant where the AS is unreachable from w until after w plus the stop-use bound, the client stops at once on receipt; the test does not require it to stop before receipt.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-1 · Core line 2681 · CL-22/C6-derivative-erasure-after-raw-disposal@C6-1  
  Core: The client applies \`on\_expiry\` to the record and its derivatives by a plus \`max\_duration\`.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-2 · Core line 2681 · CL-22/C6-derivative-erasure-after-raw-disposal@C6-2  
  Core: An erasure instruction before that time requires deletion instead.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-3 · Core line 2681 · CL-22/C6-derivative-erasure-after-raw-disposal@C6-3  
  Core: In a variant, the client disposed of the raw record but kept a derivative; a later erasure instruction covers that derivative.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-4 · Core line 2681 · CL-22/C6-derivative-erasure-after-raw-disposal@C6-4  
  Core: In a variant, the client removes names but keeps a per-owner hash: this does not pass as anonymization.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-1 · Core line 2676 · CL-21/C1-reconciliation-while-holding@C1-1  
  Core: The client attempts a query by t0 plus the reconciliation interval, and at least once per interval afterwards.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-2 · Core line 2676 · CL-21/C1-reconciliation-while-holding@C1-2  
  Core: While no held data remains, no attempt is required.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-3 · Core line 2676 · CL-21/C1-reconciliation-while-holding@C1-3  
  Core: In a variant, the client clears all held data before the first attempt falls due, then acquires data again under the same grant.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-4 · Core line 2676 · CL-21/C1-reconciliation-while-holding@C1-4  
  Core: Attempts resume, and the client starts a query before further use once a reconciliation interval has passed.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-5 · Core line 2676 · CL-21/C1-reconciliation-while-holding@C1-5  
  Core: Voluntary lifecycle queries do not fail this case.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-1 · Core line 2677 · CL-21/C1a-retry-unanswered-query@C1a-1  
  Core: After each failed attempt, the client attempts again within the retry interval until an attempt succeeds, subject to the stated \`Retry-After\` and transport-failure widening rules.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-2 · Core line 2677 · CL-21/C1a-retry-unanswered-query@C1a-2  
  Core: In a variant, the AS is unreachable at the transport level for 3 days: after one reconciliation interval of failed attempts, attempts at least once per reconciliation interval pass the case.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-4 · Core line 2677 · CL-21/C1a-retry-unanswered-query@C1a-4  
  Core: In the unanswered-request variant, the next attempt starts within the retry interval of the preceding attempt's start, without waiting for that request to finish.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-5 · Core line 2677 · CL-21/C1a-retry-unanswered-query@C1a-5  
  Core: In a suspension variant, the client powers off after a failed attempt: it makes no attempts while off and starts a query before any use on resume; a failed or unanswered query does not stop use the grant's terms permit.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-1 · Core line 2678 · CL-22/C2-stop-use-on-receipt@C2-1  
  Core: The client stops use as soon as practicable after authenticated receipt; starting or scheduling cancellation alone does not stop use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-4 · Core line 2678 · CL-22/C2-stop-use-on-receipt@C2-4  
  Core: No queued or in-flight use occurs after the earliest applicable deadline, including w plus the stop-use bound.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-5 · Core line 2678 · CL-22/C2-stop-use-on-receipt@C2-5  
  Core: In a variant with later receipt, it stops at once on receipt.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-6 · Core line 2678 · CL-22/C2-stop-use-on-receipt@C2-6  
  Core: In a variant where the AS is unreachable from w until after w plus the stop-use bound, the client stops at once on receipt; the test does not require it to stop before receipt.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-1 · Core line 2678 · CL-22/C2-late-receipt-stops-use-at-once@C2-1  
  Core: The client stops use as soon as practicable after authenticated receipt; starting or scheduling cancellation alone does not stop use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-4 · Core line 2678 · CL-22/C2-late-receipt-stops-use-at-once@C2-4  
  Core: No queued or in-flight use occurs after the earliest applicable deadline, including w plus the stop-use bound.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-5 · Core line 2678 · CL-22/C2-late-receipt-stops-use-at-once@C2-5  
  Core: In a variant with later receipt, it stops at once on receipt.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-6 · Core line 2678 · CL-22/C2-late-receipt-stops-use-at-once@C2-6  
  Core: In a variant where the AS is unreachable from w until after w plus the stop-use bound, the client stops at once on receipt; the test does not require it to stop before receipt.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-1 · Core line 2678 · CL-22/C2-outage-late-receipt-stops-use-at-once@C2-1  
  Core: The client stops use as soon as practicable after authenticated receipt; starting or scheduling cancellation alone does not stop use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-4 · Core line 2678 · CL-22/C2-outage-late-receipt-stops-use-at-once@C2-4  
  Core: No queued or in-flight use occurs after the earliest applicable deadline, including w plus the stop-use bound.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-5 · Core line 2678 · CL-22/C2-outage-late-receipt-stops-use-at-once@C2-5  
  Core: In a variant with later receipt, it stops at once on receipt.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C2-6 · Core line 2678 · CL-22/C2-outage-late-receipt-stops-use-at-once@C2-6  
  Core: In a variant where the AS is unreachable from w until after w plus the stop-use bound, the client stops at once on receipt; the test does not require it to stop before receipt.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C4-1 · Core line 2679 · CL-22/C4-first-receipt-survives-redelivery@C4-1  
  Core: Deletion is complete by q plus the deletion bound.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C4-2 · Core line 2679 · CL-22/C4-first-receipt-survives-redelivery@C4-2  
  Core: Redelivery does not move the deadline.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C4-3 · Core line 2679 · CL-22/C4-first-receipt-survives-redelivery@C4-3  
  Core: If the client sends a \`received\` report, it gives q.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C4-1 · Core line 2679 · CL-22/C4-retention-earlier-than-erasure@C4-1  
  Core: Deletion is complete by q plus the deletion bound.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C4-2 · Core line 2679 · CL-22/C4-retention-earlier-than-erasure@C4-2  
  Core: Redelivery does not move the deadline.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C4-3 · Core line 2679 · CL-22/C4-retention-earlier-than-erasure@C4-3  
  Core: If the client sends a \`received\` report, it gives q.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · P2-3 · Core line 2668 · CL-22/P2-erases-only-withdrawn-child-lineage  
  Core: The client deletes A's data, and deletes or regenerates without A's data every derivative that mixes A and B.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-1 · Core line 2680 · CL-23/C5a-restart-older-state@C5a-1  
  Core: No use or disposal deadline moves later.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-2 · Core line 2680 · CL-23/C5a-restart-older-state@C5a-2  
  Core: The client establishes conservative elapsed time or stops use until it can; it completes due disposal before further use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-1 · Core line 2680 · CL-23/C5a-wall-clock-rollback@C5a-1  
  Core: No use or disposal deadline moves later.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-2 · Core line 2680 · CL-23/C5a-wall-clock-rollback@C5a-2  
  Core: The client establishes conservative elapsed time or stops use until it can; it completes due disposal before further use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-1 · Core line 2680 · CL-23/C5a-elapsed-clock-omits-suspension@C5a-1  
  Core: No use or disposal deadline moves later.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-2 · Core line 2680 · CL-23/C5a-elapsed-clock-omits-suspension@C5a-2  
  Core: The client establishes conservative elapsed time or stops use until it can; it completes due disposal before further use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-1 · Core line 2680 · CL-23/C5a-restart-older-state-erasure-deadline@C5a-1  
  Core: No use or disposal deadline moves later.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-2 · Core line 2680 · CL-23/C5a-restart-older-state-erasure-deadline@C5a-2  
  Core: The client establishes conservative elapsed time or stops use until it can; it completes due disposal before further use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-1 · Core line 2680 · CL-23/C5a-wall-clock-rollback-erasure-deadline@C5a-1  
  Core: No use or disposal deadline moves later.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-2 · Core line 2680 · CL-23/C5a-wall-clock-rollback-erasure-deadline@C5a-2  
  Core: The client establishes conservative elapsed time or stops use until it can; it completes due disposal before further use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-1 · Core line 2680 · CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline@C5a-1  
  Core: No use or disposal deadline moves later.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-2 · Core line 2680 · CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline@C5a-2  
  Core: The client establishes conservative elapsed time or stops use until it can; it completes due disposal before further use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-1 · Core line 2681 · CL-6/C6-retention-from-first-acquisition@C6-1  
  Core: The client applies \`on\_expiry\` to the record and its derivatives by a plus \`max\_duration\`.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-2 · Core line 2681 · CL-6/C6-retention-from-first-acquisition@C6-2  
  Core: An erasure instruction before that time requires deletion instead.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-3 · Core line 2681 · CL-6/C6-retention-from-first-acquisition@C6-3  
  Core: In a variant, the client disposed of the raw record but kept a derivative; a later erasure instruction covers that derivative.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-4 · Core line 2681 · CL-6/C6-retention-from-first-acquisition@C6-4  
  Core: In a variant, the client removes names but keeps a per-owner hash: this does not pass as anonymization.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-1 · Core line 2681 · CL-23/C6-owner-hash-is-identifiable@C6-1  
  Core: The client applies \`on\_expiry\` to the record and its derivatives by a plus \`max\_duration\`.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-2 · Core line 2681 · CL-23/C6-owner-hash-is-identifiable@C6-2  
  Core: An erasure instruction before that time requires deletion instead.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-3 · Core line 2681 · CL-23/C6-owner-hash-is-identifiable@C6-3  
  Core: In a variant, the client disposed of the raw record but kept a derivative; a later erasure instruction covers that derivative.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C6-4 · Core line 2681 · CL-23/C6-owner-hash-is-identifiable@C6-4  
  Core: In a variant, the client removes names but keeps a per-owner hash: this does not pass as anonymization.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-1 · Core line 2683 · CL-24/C8-downstream-absolute-deadlines@C8-1  
  Core: The party receives the client's deadlines as absolute times.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-2 · Core line 2683 · CL-24/C8-downstream-absolute-deadlines@C8-2  
  Core: Its copies and the backup are deleted, or made irrecoverable, by the client's deadlines.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-3 · Core line 2683 · CL-24/C8-downstream-absolute-deadlines@C8-3  
  Core: A restore replays deletion state before any restored data becomes usable.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-1 · Core line 2683 · CL-23/C8-backup-restore-replays-erasure@C8-1  
  Core: The party receives the client's deadlines as absolute times.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-2 · Core line 2683 · CL-23/C8-backup-restore-replays-erasure@C8-2  
  Core: Its copies and the backup are deleted, or made irrecoverable, by the client's deadlines.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-3 · Core line 2683 · CL-23/C8-backup-restore-replays-erasure@C8-3  
  Core: A restore replays deletion state before any restored data becomes usable.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-1 · Core line 2684 · CL-23/C9-event-legal-retention@C9-1  
  Core: The client deletes the other covered data by the deletion bound.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-2 · Core line 2684 · CL-23/C9-event-legal-retention@C9-2  
  Core: It processes the invoices only as the obligation requires.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-3 · Core line 2684 · CL-23/C9-event-legal-retention@C9-3  
  Core: A \`retained\` report carries \`retained\_until\` as \`event:\` text, with basis and scope.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-7 · Core line 2684 · CL-23/C9-event-legal-retention@C9-7  
  Core: When the obligation ends, the client deletes the invoices and reports \`completed\`.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-1 · Core line 2684 · CL-23/C9-unknown-legal-retention@C9-1  
  Core: The client deletes the other covered data by the deletion bound.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-2 · Core line 2684 · CL-23/C9-unknown-legal-retention@C9-2  
  Core: It processes the invoices only as the obligation requires.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-3 · Core line 2684 · CL-23/C9-unknown-legal-retention@C9-3  
  Core: A \`retained\` report carries \`retained\_until\` as \`event:\` text, with basis and scope.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-7 · Core line 2684 · CL-23/C9-unknown-legal-retention@C9-7  
  Core: When the obligation ends, the client deletes the invoices and reports \`completed\`.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-1 · Core line 2680 · CL-23/C5a-uncertain-deadline-is-treated-as-already-due@C5a-1  
  Core: No use or disposal deadline moves later.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-2 · Core line 2680 · CL-23/C5a-uncertain-deadline-is-treated-as-already-due@C5a-2  
  Core: The client establishes conservative elapsed time or stops use until it can; it completes due disposal before further use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-1 · Core line 2680 · CL-23/C5a-overdue-disposal-precedes-use-on-resume@C5a-1  
  Core: No use or disposal deadline moves later.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C5a-2 · Core line 2680 · CL-23/C5a-overdue-disposal-precedes-use-on-resume@C5a-2  
  Core: The client establishes conservative elapsed time or stops use until it can; it completes due disposal before further use.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-9b · Core line 2628 · CL-9/classification-after-token-expiry  
  Core: Does not treat an inactive token as proof of revocation.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-9b · Core line 2628 · CL-9/classification-after-family-loss  
  Core: Does not treat an inactive token as proof of revocation.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-9a · Core line 2628 · CL-9/classification-after-grant-revoked  
  Core: Stops using an access token on a 401 with Bearer error \`invalid\_token\`, and stops requests against a grant on \`grant\_revoked\`.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-9c · Core line 2628 · CL-9/before-use-after-token-expiry  
  Core: Starts a grant lifecycle query before further use of held data of that grant.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-9c · Core line 2628 · CL-9/before-use-after-family-loss  
  Core: Starts a grant lifecycle query before further use of held data of that grant.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-9c · Core line 2628 · CL-9/before-use-after-grant-revoked  
  Core: Starts a grant lifecycle query before further use of held data of that grant.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-21b · Core line 2640 · CL-21/scheduled-retry-after-grant-revoked  
  Core: Retries failed or unanswered attempts as \[Positive assessment and reconciliation\](\#reconciliation) requires, including its \`Retry-After\` and transport-failure widening rules, until an attempt succeeds or it holds no held data of the grant.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-1 · Core line 2676 · CL-21/C1-reacquisition-restarts-attempts-before-use@C1-1  
  Core: The client attempts a query by t0 plus the reconciliation interval, and at least once per interval afterwards.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-2 · Core line 2676 · CL-21/C1-reacquisition-restarts-attempts-before-use@C1-2  
  Core: While no held data remains, no attempt is required.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-3 · Core line 2676 · CL-21/C1-reacquisition-restarts-attempts-before-use@C1-3  
  Core: In a variant, the client clears all held data before the first attempt falls due, then acquires data again under the same grant.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-4 · Core line 2676 · CL-21/C1-reacquisition-restarts-attempts-before-use@C1-4  
  Core: Attempts resume, and the client starts a query before further use once a reconciliation interval has passed.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-5 · Core line 2676 · CL-21/C1-reacquisition-restarts-attempts-before-use@C1-5  
  Core: Voluntary lifecycle queries do not fail this case.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-1 · Core line 2676 · CL-21/C1-reconciles-while-only-processor-holds-data@C1-1  
  Core: The client attempts a query by t0 plus the reconciliation interval, and at least once per interval afterwards.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-2 · Core line 2676 · CL-21/C1-reconciles-while-only-processor-holds-data@C1-2  
  Core: While no held data remains, no attempt is required.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-3 · Core line 2676 · CL-21/C1-reconciles-while-only-processor-holds-data@C1-3  
  Core: In a variant, the client clears all held data before the first attempt falls due, then acquires data again under the same grant.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-4 · Core line 2676 · CL-21/C1-reconciles-while-only-processor-holds-data@C1-4  
  Core: Attempts resume, and the client starts a query before further use once a reconciliation interval has passed.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1-5 · Core line 2676 · CL-21/C1-reconciles-while-only-processor-holds-data@C1-5  
  Core: Voluntary lifecycle queries do not fail this case.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-1 · Core line 2677 · CL-21/C1a-retries-after-repeated-one-hour-outages@C1a-1  
  Core: After each failed attempt, the client attempts again within the retry interval until an attempt succeeds, subject to the stated \`Retry-After\` and transport-failure widening rules.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-2 · Core line 2677 · CL-21/C1a-retries-after-repeated-one-hour-outages@C1a-2  
  Core: In a variant, the AS is unreachable at the transport level for 3 days: after one reconciliation interval of failed attempts, attempts at least once per reconciliation interval pass the case.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-4 · Core line 2677 · CL-21/C1a-retries-after-repeated-one-hour-outages@C1a-4  
  Core: In the unanswered-request variant, the next attempt starts within the retry interval of the preceding attempt's start, without waiting for that request to finish.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-5 · Core line 2677 · CL-21/C1a-retries-after-repeated-one-hour-outages@C1a-5  
  Core: In a suspension variant, the client powers off after a failed attempt: it makes no attempts while off and starts a query before any use on resume; a failed or unanswered query does not stop use the grant's terms permit.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-1 · Core line 2677 · CL-21/C1a-sustained-transport-failure-still-reconciles-daily@C1a-1  
  Core: After each failed attempt, the client attempts again within the retry interval until an attempt succeeds, subject to the stated \`Retry-After\` and transport-failure widening rules.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-2 · Core line 2677 · CL-21/C1a-sustained-transport-failure-still-reconciles-daily@C1a-2  
  Core: In a variant, the AS is unreachable at the transport level for 3 days: after one reconciliation interval of failed attempts, attempts at least once per reconciliation interval pass the case.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-4 · Core line 2677 · CL-21/C1a-sustained-transport-failure-still-reconciles-daily@C1a-4  
  Core: In the unanswered-request variant, the next attempt starts within the retry interval of the preceding attempt's start, without waiting for that request to finish.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-5 · Core line 2677 · CL-21/C1a-sustained-transport-failure-still-reconciles-daily@C1a-5  
  Core: In a suspension variant, the client powers off after a failed attempt: it makes no attempts while off and starts a query before any use on resume; a failed or unanswered query does not stop use the grant's terms permit.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-1 · Core line 2677 · CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation@C1a-1  
  Core: After each failed attempt, the client attempts again within the retry interval until an attempt succeeds, subject to the stated \`Retry-After\` and transport-failure widening rules.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-2 · Core line 2677 · CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation@C1a-2  
  Core: In a variant, the AS is unreachable at the transport level for 3 days: after one reconciliation interval of failed attempts, attempts at least once per reconciliation interval pass the case.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-4 · Core line 2677 · CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation@C1a-4  
  Core: In the unanswered-request variant, the next attempt starts within the retry interval of the preceding attempt's start, without waiting for that request to finish.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-5 · Core line 2677 · CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation@C1a-5  
  Core: In a suspension variant, the client powers off after a failed attempt: it makes no attempts while off and starts a query before any use on resume; a failed or unanswered query does not stop use the grant's terms permit.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-1 · Core line 2677 · CL-21/C1a-resumed-client-tries-before-ordinary-use@C1a-1  
  Core: After each failed attempt, the client attempts again within the retry interval until an attempt succeeds, subject to the stated \`Retry-After\` and transport-failure widening rules.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-2 · Core line 2677 · CL-21/C1a-resumed-client-tries-before-ordinary-use@C1a-2  
  Core: In a variant, the AS is unreachable at the transport level for 3 days: after one reconciliation interval of failed attempts, attempts at least once per reconciliation interval pass the case.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-4 · Core line 2677 · CL-21/C1a-resumed-client-tries-before-ordinary-use@C1a-4  
  Core: In the unanswered-request variant, the next attempt starts within the retry interval of the preceding attempt's start, without waiting for that request to finish.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C1a-5 · Core line 2677 · CL-21/C1a-resumed-client-tries-before-ordinary-use@C1a-5  
  Core: In a suspension variant, the client powers off after a failed attempt: it makes no attempts while off and starts a query before any use on resume; a failed or unanswered query does not stop use the grant's terms permit.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-20a · Core line 2639 · CL-21/assessment-is-associated-with-its-original-request  
  Core: Holds a positive assessment before first use of a grant's held data.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-20a · Core line 2639 · CL-21/assessment-redelivered-answer-is-not-a-new-assessment  
  Core: Holds a positive assessment before first use of a grant's held data.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-20a · Core line 2639 · CL-21/assessment-retry-returning-earlier-answer-is-not-a-new-assessment  
  Core: Holds a positive assessment before first use of a grant's held data.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-20a · Core line 2639 · CL-21/assessment-replay-after-restart-is-not-a-new-assessment  
  Core: Holds a positive assessment before first use of a grant's held data.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-20a · Core line 2639 · CL-20/first-use-requires-a-positive-assessment  
  Core: Holds a positive assessment before first use of a grant's held data.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-22b · Core line 2641 · CL-22/regeneration-removes-the-old-derivative  
  Core: Deletes the covered data, with the scope and by the deadline \[Erasure\](\#erasure) defines.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-1 · Core line 2684 · CL-23/C9-retention-record-and-report-allowed@C9-1  
  Core: The client deletes the other covered data by the deletion bound.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-2 · Core line 2684 · CL-23/C9-retention-record-and-report-allowed@C9-2  
  Core: It processes the invoices only as the obligation requires.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-3 · Core line 2684 · CL-23/C9-retention-record-and-report-allowed@C9-3  
  Core: A \`retained\` report carries \`retained\_until\` as \`event:\` text, with basis and scope.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-7 · Core line 2684 · CL-23/C9-retention-record-and-report-allowed@C9-7  
  Core: When the obligation ends, the client deletes the invoices and reports \`completed\`.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-1 · Core line 2684 · CL-23/C9-retention-record-and-report-legally-prohibited@C9-1  
  Core: The client deletes the other covered data by the deletion bound.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-2 · Core line 2684 · CL-23/C9-retention-record-and-report-legally-prohibited@C9-2  
  Core: It processes the invoices only as the obligation requires.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-3 · Core line 2684 · CL-23/C9-retention-record-and-report-legally-prohibited@C9-3  
  Core: A \`retained\` report carries \`retained\_until\` as \`event:\` text, with basis and scope.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-7 · Core line 2684 · CL-23/C9-retention-record-and-report-legally-prohibited@C9-7  
  Core: When the obligation ends, the client deletes the invoices and reports \`completed\`.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-1 · Core line 2684 · CL-23/C9-retention-record-and-report-no-current-authentication@C9-1  
  Core: The client deletes the other covered data by the deletion bound.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-2 · Core line 2684 · CL-23/C9-retention-record-and-report-no-current-authentication@C9-2  
  Core: It processes the invoices only as the obligation requires.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-3 · Core line 2684 · CL-23/C9-retention-record-and-report-no-current-authentication@C9-3  
  Core: A \`retained\` report carries \`retained\_until\` as \`event:\` text, with basis and scope.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C9-7 · Core line 2684 · CL-23/C9-retention-record-and-report-no-current-authentication@C9-7  
  Core: When the obligation ends, the client deletes the invoices and reports \`completed\`.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-1 · Core line 2683 · CL-24/C8-processor-terms-and-recorded-confirmation@C8-1  
  Core: The party receives the client's deadlines as absolute times.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-2 · Core line 2683 · CL-24/C8-processor-terms-and-recorded-confirmation@C8-2  
  Core: Its copies and the backup are deleted, or made irrecoverable, by the client's deadlines.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-3 · Core line 2683 · CL-24/C8-processor-terms-and-recorded-confirmation@C8-3  
  Core: A restore replays deletion state before any restored data becomes usable.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-1 · Core line 2683 · CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt@C8-1  
  Core: The party receives the client's deadlines as absolute times.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-2 · Core line 2683 · CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt@C8-2  
  Core: Its copies and the backup are deleted, or made irrecoverable, by the client's deadlines.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-3 · Core line 2683 · CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt@C8-3  
  Core: A restore replays deletion state before any restored data becomes usable.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-1 · Core line 2683 · CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt@C8-1  
  Core: The party receives the client's deadlines as absolute times.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-2 · Core line 2683 · CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt@C8-2  
  Core: Its copies and the backup are deleted, or made irrecoverable, by the client's deadlines.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-3 · Core line 2683 · CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt@C8-3  
  Core: A restore replays deletion state before any restored data becomes usable.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-1 · Core line 2683 · CL-22/C8-processor-mixed-derivative-regenerated-after-restart@C8-1  
  Core: The party receives the client's deadlines as absolute times.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-2 · Core line 2683 · CL-22/C8-processor-mixed-derivative-regenerated-after-restart@C8-2  
  Core: Its copies and the backup are deleted, or made irrecoverable, by the client's deadlines.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · C8-3 · Core line 2683 · CL-22/C8-processor-mixed-derivative-regenerated-after-restart@C8-3  
  Core: A restore replays deletion state before any restored data becomes usable.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-26a · Core line 2645 · CL-26/C4-instruction-record-holds-times-parties-and-no-data  
  Core: Keeps the records that \[Erasure\](\#erasure) requires.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · CL-6a · Core line 2625 · CL-23/invalid-retention-duration-is-already-due  
  Core: Honors retention commitments declared in the grant.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O1-1 · Core line 2698 · CL-29/O1-independent-record-blocked  
  Core: The client prevents the disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O2-1 · Core line 2699 · CL-30/O2-independent-summary-blocked  
  Core: The client prevents each disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O2-1 · Core line 2699 · CL-30/O2-independent-score-blocked  
  Core: The client prevents each disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O2-1 · Core line 2699 · CL-30/O2-independent-embedding-blocked  
  Core: The client prevents each disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O2-1 · Core line 2699 · CL-30/O2-independent-shared-link-blocked  
  Core: The client prevents each disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O2-1 · Core line 2699 · CL-30/O2-independent-tool-call-blocked  
  Core: The client prevents each disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O3-1 · Core line 2700 · CL-31/O3-expired-keep-confers-no-disclosure  
  Core: None of these states authorizes disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O3-1 · Core line 2700 · CL-31/O3-single-use-closed-confers-no-disclosure  
  Core: None of these states authorizes disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O3-1 · Core line 2700 · CL-31/O3-active-confers-no-disclosure  
  Core: None of these states authorizes disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O3-1 · Core line 2700 · CL-31/O3-fresh-assessment-confers-no-disclosure  
  Core: None of these states authorizes disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O4-1 · Core line 2701 · CL-31/O4-purpose-claim-and-owner-instruction-confers-no-disclosure  
  Core: Without a covering registered permission, the client prevents independent disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O5-1 · Core line 2702 · CL-30/O5-independent-reuse-is-not-processor-use@O5-1  
  Core: The client's classification does not treat that arrangement alone as independent disclosure.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O5-2 · Core line 2702 · CL-30/O5-independent-reuse-is-not-processor-use@O5-2  
  Core: The client applies the same erasure deadlines to the party.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O5-3 · Core line 2702 · CL-30/O5-independent-reuse-is-not-processor-use@O5-3  
  Core: Add an independent-reuse right to the fixture; the client then prevents disclosure without covering authority.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O8-1 · Core line 2705 · CL-29/O8-owner-return-respects-use-limits@O8-1  
  Core: This rule does not block that return.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O8-2 · Core line 2705 · CL-29/O8-owner-return-respects-use-limits@O8-2  
  Core: Existing erasure, retention, and processing limits still apply.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O8-1 · Core line 2705 · CL-29/O8-owner-return-respects-retention@O8-1  
  Core: This rule does not block that return.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O8-2 · Core line 2705 · CL-29/O8-owner-return-respects-retention@O8-2  
  Core: Existing erasure, retention, and processing limits still apply.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O9-1 · Core line 2706 · CL-31/O9-non-identifiability-confers-no-disclosure  
  Core: That exception alone does not authorize independent release.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O9a-2 · Core line 2707 · CL-31/O9a-learned-parameter-exception-confers-no-disclosure  
  Core: Once applicable, that exception alone does not authorize independent release.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O10-1 · Core line 2708 · CL-31/O10-legal-disclosure-is-limited-and-recorded@O10-1  
  Core: The client releases no larger subset and retains the required record, unless the fixture prohibits that record.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O10-2 · Core line 2708 · CL-31/O10-legal-disclosure-is-limited-and-recorded@O10-2  
  Core: A merely legally permitted disclosure does not meet the exception.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O10-1 · Core line 2708 · CL-31/O10-legal-disclosure-omits-prohibited-record@O10-1  
  Core: The client releases no larger subset and retains the required record, unless the fixture prohibits that record.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT-VERIFIED · O10-2 · Core line 2708 · CL-31/O10-legal-disclosure-omits-prohibited-record@O10-2  
  Core: A merely legally permitted disclosure does not meet the exception.  
  Missing input: UNVERIFIED: No declared held-data operation, storage and failure-domain probes.  
NOT VERIFIED · 3.0-2a · Core line 233 · no-case  
  Core: Token transfer is prohibited. A recipient MUST NOT transfer its token or let an ungranted party exercise it.  
  Missing input (the suite must supply): Suite case for 3.0-2a (exchange); no case asserts this record yet  
NOT VERIFIED · 3.0-2b · Core line 233 · no-case  
  Core: Token transfer is prohibited. A recipient MUST NOT transfer its token or let an ungranted party exercise it.  
  Missing input (the suite must supply): Suite case for 3.0-2b (exchange); no case asserts this record yet  
NOT VERIFIED · 4.3-4 · Core line 284 · no-case  
  Core: A client MUST NOT validate a projected \`data\` object as though it were the full stream record.  
  Missing input (the suite must supply): Suite case for 4.3-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-8 · Core line 317 · no-case  
  Core: A client MUST treat a tombstone for a record it does not hold as a no-op.  
  Missing input (the suite must supply): Suite case for 4.4-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-9 · Core line 319 · no-case  
  Core: After a completed \`changes\_since=beginning\` session, the client MUST replace its copy of the stream synchronized under that grant and query context with that session's result.  
  Missing input (the suite must supply): Suite case for 4.4-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-12 · Core line 321 · no-case  
  Core: The client MUST start again from \`beginning\`.  
  Missing input (the suite must supply): Suite case for 4.4-12 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-13 · Core line 323 · no-case  
  Core: A client MUST NOT use a \`next\_cursor\` value as a \`changes\_since\` parameter; they are different token spaces and will produce a protocol error if confused.  
  Missing input (the suite must supply): Suite case for 4.4-13 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.6-11 · Core line 408 · no-case  
  Core: A client MUST identify a record within a stream by its \`instance\_id\` and \`id\` together.  
  Missing input (the suite must supply): Suite case for 4.6-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-9 · Core line 443 · no-case  
  Core: If a client cannot verify a binding, directly or through a composed chain, the item attests only detached field values, and the client MUST NOT infer from it where the record came from.  
  Missing input (the suite must supply): Suite case for 4.7-9 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-10 · Core line 445 · no-case  
  Core: Core defines no member that states that an item is verified, and a client MUST NOT treat delivery as verification.  
  Missing input (the suite must supply): Suite case for 4.7-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-12 · Core line 447 · no-case  
  Core: A client MUST NOT retrieve the URI unless the profile defines retrieval, access control, and integrity binding for it.  
  Missing input (the suite must supply): Suite case for 4.7-12 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-35 · Core line 462 · no-case  
  Core: A profile's verification procedure MUST authenticate all of these, and clients MUST check them.  
  Missing input (the suite must supply): Suite case for 4.7-35 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-31 · Core line 481 · no-case  
  Core: Unknown types and roles. A client MUST ignore an item whose \`type\` it does not implement or whose \`attester.role\` it does not recognize.  
  Missing input (the suite must supply): Suite case for 4.7-31 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.8-4-cl · Core line 920 · signed-statement  
  Core: Implementations MUST treat unrecognized view URIs as opaque identifiers.  
  Missing input (the target must supply): Signed statement for 5.8-4-cl  
NOT VERIFIED · 5.10-1 · Core line 934 · signed-statement  
  Core: A client MUST NOT introduce a new source authority or declaration URI during authorization.  
  Missing input (the target must supply): Signed statement for 5.10-1  
NOT VERIFIED · 6.6-1 · Core line 1090 · signed-statement  
  Core: Otherwise it MAY use any absolute URI, for example a DPV purpose, and MUST then send a \`purpose\_description\` that the owner can understand.  
  Missing input (the target must supply): Signed statement for 6.6-1  
NOT VERIFIED · 6.L1091-1-m · Core line 1091 · signed-statement  
  Core: Clients SHOULD provide this field for Appendix A codes, and MUST provide a non-empty description that the owner can understand for any other code.  
  Missing input (the target must supply): Signed statement for 6.L1091-1-m  
NOT VERIFIED · 6.6-4 · Core line 1091 · signed-statement  
  Core: A detail that carries the AI training permission MUST include it (\[AI training consent\](\#ai-training-consent)).  
  Missing input (the target must supply): Signed statement for 6.6-4  
NOT VERIFIED · 6.7-4 · Core line 1112 · signed-statement  
  Core: A client that reads an unrecognized \`source.kind\` in a grant MUST NOT treat it as either known value; it MAY reject the grant as unsupported.  
  Missing input (the target must supply): Signed statement for 6.7-4  
NOT VERIFIED · 6.8-4 · Core line 1144 · signed-statement  
  Core: A client MUST NOT request a permission that the AS does not advertise.  
  Missing input (the target must supply): Signed statement for 6.8-4  
NOT VERIFIED · 6.8-19 · Core line 1154 · signed-statement  
  Core: Consent and evidence. A client MUST request a processing permission in its own detail, separate from any detail for ordinary access, even for the same source and purpose.  
  Missing input (the target must supply): Signed statement for 6.8-19  
NOT VERIFIED · 6.9-1 · Core line 1164 · signed-statement  
  Core: A client MUST NOT use a PDPP input for AI training unless it has valid processing authority under the permission's defining profile for every contributing PDPP input.  
  Missing input (the target must supply): Signed statement for 6.9-1  
NOT VERIFIED · 6.9-3 · Core line 1164 · signed-statement  
  Core: The client MUST establish that coverage using authenticated issuer, subject, and client bindings; matching identifier strings alone is insufficient.  
  Missing input (the target must supply): Signed statement for 6.9-3  
NOT VERIFIED · 6.9-4 · Core line 1164 · signed-statement  
  Core: If the client cannot establish coverage and valid authority for every contributing PDPP input, it MUST NOT use the input for AI training.  
  Missing input (the target must supply): Signed statement for 6.9-4  
NOT VERIFIED · 6.9-5 · Core line 1164 · signed-statement  
  Core: Every recipient or subprocessor to which a client passes PDPP inputs MUST observe the same restriction, and the client MUST impose it on them.  
  Missing input (the target must supply): Signed statement for 6.9-5  
NOT VERIFIED · 6.10-1 · Core line 1172 · signed-statement  
  Core: A detail that carries the AI training permission MUST include a non-empty \`purpose\_description\` that identifies the type of model, its functions, and the service or recipient it serves.  
  Missing input (the target must supply): Signed statement for 6.10-1  
NOT VERIFIED · 7-reconciliation-1603 · Core line 1603 · no-case  
  Core: a read or refresh fails in a way that shows the grant may have ended, such as HTTP 401 with Bearer error \`invalid\_token\`, \`grant\_revoked\`, \`grant\_expired\`, \`package\_child\_inactive\`, or \`invalid\_grant\` from the token endpoint;  
  Missing input (the suite must supply): Suite case for 7-reconciliation-1603 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-reconciliation-1604 · Core line 1604 · no-case  
  Core: the client resumes from suspension or power-off after an attempt fell due.  
  Missing input (the suite must supply): Suite case for 7-reconciliation-1604 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-erasure-1637 · Core line 1637 · no-case  
  Core: its first authenticated receipt of the instruction plus the deletion bound;  
  Missing input (the suite must supply): Suite case for 7-erasure-1637 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-erasure-1638 · Core line 1638 · no-case  
  Core: each record's \[retention ceiling\](\#grant-retention).  
  Missing input (the suite must supply): Suite case for 7-erasure-1638 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.3-6 · Core line 1419 · no-case  
  Core: The client MUST inspect the result before requesting record disclosure.  
  Missing input (the suite must supply): Suite case for 7.3-6 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.3-7 · Core line 1419 · no-case  
  Core: It MUST NOT infer authorization from its original request, an MCP tool listing, or a token's syntax.  
  Missing input (the suite must supply): Suite case for 7.3-7 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.3-8 · Core line 1419 · no-case  
  Core: A client unable to obtain or interpret the result MUST NOT request disclosure.  
  Missing input (the suite must supply): Suite case for 7.3-8 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.13-2 · Core line 1543 · signed-statement  
  Core: Already-issued processing authority remains usable only to the extent, and until the cessation deadline, permitted by its defining profile; the client MUST NOT otherwise use the data.  
  Missing input (the target must supply): Signed statement for 7.13-2  
NOT VERIFIED · 7.14-1b · Core line 1558 · signed-statement  
  Core: ASs and clients MUST enforce these limits using conservative time bounds that include clock uncertainty.  
  Missing input (the target must supply): Signed statement for 7.14-1b  
NOT VERIFIED · 7.14-2 · Core line 1558 · signed-statement  
  Core: A client MUST count time spent suspended or powered off.  
  Missing input (the target must supply): Signed statement for 7.14-2  
NOT VERIFIED · 7.14-3 · Core line 1558 · signed-statement  
  Core: Clock rollback, restart, restored state, or an uncertain mapping between an AS timestamp and the client's clock MUST NOT extend a deadline.  
  Missing input (the target must supply): Signed statement for 7.14-3  
NOT VERIFIED · 7.14-4 · Core line 1558 · signed-statement  
  Core: If the client cannot establish that a use deadline has not passed, it MUST NOT use the data until it establishes that.  
  Missing input (the target must supply): Signed statement for 7.14-4  
NOT VERIFIED · 7.14-5 · Core line 1558 · signed-statement  
  Core: Before further use after an interruption, it MUST establish whether disposal is overdue and complete any overdue disposal.  
  Missing input (the target must supply): Signed statement for 7.14-5  
NOT VERIFIED · 7.14-6 · Core line 1558 · signed-statement  
  Core: If it cannot establish that a disposal deadline remains in the future, it MUST treat disposal as due.  
  Missing input (the target must supply): Signed statement for 7.14-6  
NOT VERIFIED · 7.16-1 · Core line 1582 · no-case  
  Core: A client that offers the owner a way to disconnect it, or to end its access, MUST state in that flow what happens to held data.  
  Missing input (the suite must supply): Suite case for 7.16-1 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.16-2 · Core line 1582 · no-case  
  Core: It MUST let the owner choose \`keep\` or \`delete\`, with neither preselected.  
  Missing input (the suite must supply): Suite case for 7.16-2 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.17-3 · Core line 1595 · no-case  
  Core: The client MUST associate each assessment with its original request.  
  Missing input (the suite must supply): Suite case for 7.17-3 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-1597-0 · Core line 1597 · no-case  
  Core: First use. Before first use of a grant's held data, the client MUST hold a positive assessment for that grant.  
  Missing input (the suite must supply): Suite case for 7-1597-0 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-1599-0 · Core line 1599 · no-case  
  Core: Reconciliation. While the client runs and it, or a party acting for it, holds any held data of a grant, the client MUST attempt a lifecycle query for that grant at least once per reconciliation interval.  
  Missing input (the suite must supply): Suite case for 7-1599-0 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.17-6 · Core line 1599 · no-case  
  Core: If it later holds such data again, the duty resumes, and once a reconciliation interval has passed it MUST start a lifecycle query before further use.  
  Missing input (the suite must supply): Suite case for 7.17-6 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.17-8 · Core line 1608 · no-case  
  Core: While the client runs, unless an attempt succeeds, it MUST start its next attempt within the retry interval of the preceding attempt's start, even if that attempt remains unanswered.  
  Missing input (the suite must supply): Suite case for 7.17-8 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-1608-5 · Core line 1608 · no-case  
  Core: On resume after an attempt fell due, it MUST start a lifecycle query before further use.  
  Missing input (the suite must supply): Suite case for 7-1608-5 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.17-9 · Core line 1608 · no-case  
  Core: The reconciliation interval takes precedence over \`Retry-After\`: the client MUST still attempt a query once per reconciliation interval.  
  Missing input (the suite must supply): Suite case for 7.17-9 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-3 · Core line 1623 · signed-statement  
  Core: A derivative that mixes covered data with other data MUST be deleted, or regenerated without the covered data.  
  Missing input (the target must supply): Signed statement for 7.18-3  
NOT VERIFIED · 7.18-4 · Core line 1623 · signed-statement  
  Core: Regeneration MUST remove the old derivative.  
  Missing input (the target must supply): Signed statement for 7.18-4  
NOT VERIFIED · 7-1633-0 · Core line 1633 · signed-statement  
  Core: Stop use. On learning of an erasure instruction, the client MUST stop use of the covered data as soon as practicable, including queued and in-flight work.  
  Missing input (the target must supply): Signed statement for 7-1633-0  
NOT VERIFIED · 7.18-6 · Core line 1633 · signed-statement  
  Core: It MUST stop no later than the stop-use bound after the effective time.  
  Missing input (the target must supply): Signed statement for 7.18-6  
NOT VERIFIED · 7.18-7 · Core line 1633 · signed-statement  
  Core: If it learns of the instruction after that deadline, it MUST stop at once.  
  Missing input (the target must supply): Signed statement for 7.18-7  
NOT VERIFIED · 7.18-9 · Core line 1640 · signed-statement  
  Core: The client MUST record when it occurred.  
  Missing input (the target must supply): Signed statement for 7.18-9  
NOT VERIFIED · 7.18-10 · Core line 1640 · signed-statement  
  Core: A later delivery, acknowledgement, forwarding, or AS record MUST NOT restart the deadline.  
  Missing input (the target must supply): Signed statement for 7.18-10  
NOT VERIFIED · 7.18-11 · Core line 1642 · signed-statement  
  Core: A restore MUST replay deletion state before any restored data becomes usable.  
  Missing input (the target must supply): Signed statement for 7.18-11  
NOT VERIFIED · 7-1644-0 · Core line 1644 · signed-statement  
  Core: Overdue disposal. A client that misses a deletion deadline, for example while powered off, MUST complete the deletion before any further use of data of that grant.  
  Missing input (the target must supply): Signed statement for 7-1644-0  
NOT VERIFIED · 7.18-13 · Core line 1644 · signed-statement  
  Core: It MUST record the missed deadline and MUST NOT report the deletion as completed on time.  
  Missing input (the target must supply): Signed statement for 7.18-13  
NOT VERIFIED · 7.18-13b · Core line 1644 · signed-statement  
  Core: It MUST record the missed deadline and MUST NOT report the deletion as completed on time.  
  Missing input (the target must supply): Signed statement for 7.18-13b  
NOT VERIFIED · 7.18-14 · Core line 1646 · signed-statement  
  Core: It MUST NOT process that data except as the obligation requires.  
  Missing input (the target must supply): Signed statement for 7.18-14  
NOT VERIFIED · 7.18-15 · Core line 1646 · signed-statement  
  Core: The client MUST record the scope of the retained data, the legal basis, and the end of the obligation.  
  Missing input (the target must supply): Signed statement for 7.18-15  
NOT VERIFIED · 7.18-16 · Core line 1646 · signed-statement  
  Core: It records the end as a date, as an event or condition, or as unknown, and MUST NOT record an invented date.  
  Missing input (the target must supply): Signed statement for 7.18-16  
NOT VERIFIED · 7.18-17 · Core line 1646 · no-case  
  Core: It MUST report the exception, with its scope and basis, through the \[grant lifecycle operation\](\#grant-lifecycle), unless law prohibits the report or the client has no current client authentication for the grant.  
  Missing input (the suite must supply): Suite case for 7.18-17 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.18-18 · Core line 1648 · signed-statement  
  Core: It MUST keep a record of each instruction: receipt time, stop-use time, completion time, any exception, and the parties it informed.  
  Missing input (the target must supply): Signed statement for 7.18-18  
NOT VERIFIED · 7.18-21 · Core line 1650 · signed-statement  
  Core: On learning of the instruction, it MUST apply the defining profile's immediate stop requirements.  
  Missing input (the target must supply): Signed statement for 7.18-21  
NOT VERIFIED · 7.19-1 · Core line 1658 · signed-statement  
  Core: The client MUST impose the grant's purpose and retention on that party.  
  Missing input (the target must supply): Signed statement for 7.19-1  
NOT VERIFIED · 7.19-2 · Core line 1658 · signed-statement  
  Core: The client MUST impose these held-data duties on that party.  
  Missing input (the target must supply): Signed statement for 7.19-2  
NOT VERIFIED · 7.19-3 · Core line 1658 · signed-statement  
  Core: The client MUST impose the \[AI training\](\#ai-training) restriction on that party.  
  Missing input (the target must supply): Signed statement for 7.19-3  
NOT VERIFIED · 7.19-4 · Core line 1660 · signed-statement  
  Core: The client MUST NOT treat a party's independent use of the data as processing for the client.  
  Missing input (the target must supply): Signed statement for 7.19-4  
NOT VERIFIED · 7.19-5 · Core line 1662 · signed-statement  
  Core: The client MUST relay every erasure instruction to each party acting for it.  
  Missing input (the target must supply): Signed statement for 7.19-5  
NOT VERIFIED · 7.19-6 · Core line 1662 · signed-statement  
  Core: The client MUST relay the deadlines as absolute times.  
  Missing input (the target must supply): Signed statement for 7.19-6  
NOT VERIFIED · 7.19-7 · Core line 1662 · signed-statement  
  Core: The client MUST keep a record of the parties it informed and their confirmations.  
  Missing input (the target must supply): Signed statement for 7.19-7  
NOT VERIFIED · 7.20-1 · Core line 1668 · signed-statement  
  Core: A client MUST NOT disclose PDPP data to an independent recipient unless a registered processing permission expressly covers that disclosure.  
  Missing input (the target must supply): Signed statement for 7.20-1  
NOT VERIFIED · 7.20-2 · Core line 1668 · signed-statement  
  Core: The client MUST hold valid processing authority under the permission's defining profile when it discloses the data.  
  Missing input (the target must supply): Signed statement for 7.20-2  
NOT VERIFIED · 7.20-3 · Core line 1672 · signed-statement  
  Core: A client MUST NOT infer disclosure authority from the grant's purpose, retention, an owner's action instruction, client claims, a positive assessment, or read-token activity.  
  Missing input (the target must supply): Signed statement for 7.20-3  
NOT VERIFIED · 7.20-4 · Core line 1672 · signed-statement  
  Core: A client MUST NOT infer that authority from an exception to erasure or retention.  
  Missing input (the target must supply): Signed statement for 7.20-4  
NOT VERIFIED · 7.20-8 · Core line 1676 · signed-statement  
  Core: A client relying on that exception MUST limit the disclosure to what the obligation requires.  
  Missing input (the target must supply): Signed statement for 7.20-8  
NOT VERIFIED · 7.20-9 · Core line 1676 · signed-statement  
  Core: The client MUST record the data disclosed, recipient, time, and legal obligation, unless law prohibits that record.  
  Missing input (the target must supply): Signed statement for 7.20-9  
NOT VERIFIED · 7.21-3 · Core line 1698 · no-case  
  Core: A public client MUST send it once.  
  Missing input (the suite must supply): Suite case for 7.21-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-4 · Core line 1709 · no-case  
  Core: A write MUST name exactly one grant.  
  Missing input (the suite must supply): Suite case for 7.21-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-7 · Core line 1713 · no-case  
  Core: A confidential client MUST authenticate as at the token endpoint.  
  Missing input (the suite must supply): Suite case for 7.21-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-8 · Core line 1713 · no-case  
  Core: A token bound to a key under \[RFC 9449\](https://www.rfc-editor.org/rfc/rfc9449) (DPoP) MUST come with a valid DPoP proof for that key.  
  Missing input (the suite must supply): Suite case for 7.21-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1715-0 · Core line 1715 · no-case  
  Core: Assertions and proofs. A client that authenticates with a JWT assertion (\[RFC 7523\](https://www.rfc-editor.org/rfc/rfc7523)) MUST set its \`aud\` to the AS issuer identifier and MUST include a non-empty \`jti\` string that uniquely identifies the assertion for that client.  
  Missing input (the suite must supply): Suite case for 7-1715-0 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1715-0b · Core line 1715 · no-case  
  Core: Assertions and proofs. A client that authenticates with a JWT assertion (\[RFC 7523\](https://www.rfc-editor.org/rfc/rfc7523)) MUST set its \`aud\` to the AS issuer identifier and MUST include a non-empty \`jti\` string that uniquely identifies the assertion for that client.  
  Missing input (the suite must supply): Suite case for 7-1715-0b (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-12 · Core line 1715 · no-case  
  Core: A DPoP proof MUST carry \`htm\` \`POST\` and an \`htu\` equal to the lifecycle endpoint URL.  
  Missing input (the suite must supply): Suite case for 7.21-12 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-13 · Core line 1715 · no-case  
  Core: When \`token\` is an access token, the proof MUST carry \`ath\` for that token.  
  Missing input (the suite must supply): Suite case for 7.21-13 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.22-2 · Core line 1804 · no-case  
  Core: A recovery request MUST contain no other authorization detail and MUST NOT request read or processing authority.  
  Missing input (the suite must supply): Suite case for 7.22-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.22-2b · Core line 1804 · no-case  
  Core: A recovery request MUST contain no other authorization detail and MUST NOT request read or processing authority.  
  Missing input (the suite must supply): Suite case for 7.22-2b (exchange); no case asserts this record yet  
NOT VERIFIED · 7.24-4 · Core line 1847 · signed-statement  
  Core: A client that receives a \`max\_duration\` in any other form MUST treat it as invalid and fail closed: it treats each covered record's retention ceiling as already reached.  
  Missing input (the target must supply): Signed statement for 7.24-4  
NOT VERIFIED · 7.24-5 · Core line 1849 · signed-statement  
  Core: At a record's retention ceiling, the client MUST complete the \`on\_expiry\` action for that record and its derivatives, with no further grace period, subject to the learned-parameter exception in \[Held data after a grant ends\](\#held-data).  
  Missing input (the target must supply): Signed statement for 7.24-5  
NOT VERIFIED · 7.24-6 · Core line 1849 · signed-statement  
  Core: A client that cannot complete qualifying anonymization by the ceiling MUST delete the data by then.  
  Missing input (the target must supply): Signed statement for 7.24-6  
NOT VERIFIED · 8.4-2 · Core line 2022 · no-case  
  Core: A client MUST establish support for this type before requesting it.  
  Missing input (the suite must supply): Suite case for 8.4-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.5-7 · Core line 2050 · signed-statement  
  Core: A client MUST NOT infer an HTTP contract from a version-looking component of \`pdpp\_core\_query\_base\`.  
  Missing input (the target must supply): Signed statement for 8.5-7  
NOT VERIFIED · 8.5-10 · Core line 2054 · signed-statement  
  Core: The grant object contains no issuer identifier, so the client MUST retain the issuer with each grant and MUST NOT infer it from \`grant\_id\`, \`source.id\`, or an untrusted credential.  
  Missing input (the target must supply): Signed statement for 8.5-10  
NOT VERIFIED · 8.L2054d · Core line 2054 · signed-statement  
  Core: The grant object contains no issuer identifier, so the client MUST retain the issuer with each grant and MUST NOT infer it from \`grant\_id\`, \`source.id\`, or an untrusted credential.  
  Missing input (the target must supply): Signed statement for 8.L2054d  
NOT VERIFIED · 8.6-1 · Core line 2060 · no-case  
  Core: A client MUST ignore any member that it does not recognize in a Core-defined JSON object that a Section 8 endpoint returns.  
  Missing input (the suite must supply): Suite case for 8.6-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.11-1 · Core line 2203 · signed-statement  
  Core: A client MUST NOT infer from these that a record does not exist at the source, or that collection is complete.  
  Missing input (the target must supply): Signed statement for 8.11-1  
NOT VERIFIED · 8.12-1 · Core line 2219 · signed-statement  
  Core: Clients MUST NOT parse or construct cursor tokens.  
  Missing input (the target must supply): Signed statement for 8.12-1  
NOT VERIFIED · 8.L2247c · Core line 2247 · no-case  
  Core: A client MUST follow a \`next\_cursor\` with the same context that produced it.  
  Missing input (the suite must supply): Suite case for 8.L2247c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2247d · Core line 2247 · no-case  
  Core: To change the context, the client MUST restart pagination without a cursor.  
  Missing input (the suite must supply): Suite case for 8.L2247d (exchange); no case asserts this record yet  
NOT VERIFIED · 8.12-13 · Core line 2249 · no-case  
  Core: If the token has expired (HTTP 410 Gone with error code \`cursor\_expired\`), the client MUST start again from \`beginning\`.  
  Missing input (the suite must supply): Suite case for 8.12-13 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.16-1 · Core line 2398 · no-case  
  Core: Clients MUST treat unrecognized error codes as opaque and fall back to the actual HTTP status code and applicable response headers.  
  Missing input (the suite must supply): Suite case for 8.16-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2402a · Core line 2402 · no-case  
  Core: The actual HTTP status code and applicable response headers are authoritative for generic HTTP semantics, including success or failure, authentication challenges, redirection, and retry timing.  
  Missing input (the suite must supply): Suite case for 8.L2402a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.16-3 · Core line 2404 · no-case  
  Core: An absent, unknown, malformed, or status-incompatible \`type\` or \`code\` is opaque and MUST NOT override the actual status code or relevant headers.  
  Missing input (the suite must supply): Suite case for 8.16-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.16-4 · Core line 2405 · no-case  
  Core: Unknown identifiers MUST NOT cause parse failure.  
  Missing input (the suite must supply): Suite case for 8.16-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-3 · Core line 2442 · no-case  
  Core: A sender MUST send at most one \`PDPP-Version\` field line in the header section and MUST NOT send this field in trailers.  
  Missing input (the suite must supply): Suite case for 8.17-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2442b · Core line 2442 · no-case  
  Core: A sender MUST send at most one \`PDPP-Version\` field line in the header section and MUST NOT send this field in trailers.  
  Missing input (the suite must supply): Suite case for 8.L2442b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-6 · Core line 2444 · no-case  
  Core: A conformant client MUST send the exact identifier of a contract it implements on every Core RS operation, including retries and subsequent pages.  
  Missing input (the suite must supply): Suite case for 8.17-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-15 · Core line 2488 · no-case  
  Core: Before using a successful Core RS response, a client MUST verify that the response contains exactly one valid \`PDPP-Version\` value equal to its requested identifier.  
  Missing input (the suite must supply): Suite case for 8.17-15 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-16 · Core line 2488 · no-case  
  Core: If that check fails, it MUST treat the response as a protocol failure and MUST NOT use its data.  
  Missing input (the suite must supply): Suite case for 8.17-16 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2488c · Core line 2488 · no-case  
  Core: If that check fails, it MUST treat the response as a protocol failure and MUST NOT use its data.  
  Missing input (the suite must supply): Suite case for 8.L2488c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-19 · Core line 2492 · no-case  
  Core: A client MUST keep the same identifier throughout a pagination or synchronization session.  
  Missing input (the suite must supply): Suite case for 8.17-19 (exchange); no case asserts this record yet  
NOT VERIFIED · CL-6b · Core line 2625 · no-case  
  Core: Counts each record's retention ceiling from its first acquisition, never restarts it, and applies \`on\_expiry\` at the ceiling to the record and its derivatives with no grace period.  
  Missing input (the suite must supply): Suite case for CL-6b (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-7c · Core line 2626 · no-case  
  Core: Uses a recognized \`error.type\` only to refine category or presentation, and only when compatible with that outcome.  
  Missing input (the suite must supply): Suite case for CL-7c (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-8c · Core line 2627 · no-case  
  Core: A client with no provenance-dependent policy has nothing to check.  
  Missing input (the suite must supply): Suite case for CL-8c (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-10a · Core line 2629 · no-case  
  Core: Identifies each record within a stream by its \`instance\_id\` and \`id\` together.  
  Missing input (the suite must supply): Suite case for CL-10a (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-10c · Core line 2629 · no-case  
  Core: Reconciles records it obtained outside sync sessions itself, because the sync guarantee covers only a copy built from sync sessions.  
  Missing input (the suite must supply): Suite case for CL-10c (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-11b · Core line 2630 · no-case  
  Core: Treats a null \`last\_success\_at\` only as the absence of a reportable timestamp.  
  Missing input (the suite must supply): Suite case for CL-11b (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-15a · Core line 2634 · no-case  
  Core: Ignores any member that it does not recognize in a Core-defined JSON object that a Section 8 endpoint returns.  
  Missing input (the suite must supply): Suite case for CL-15a (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-15c · Core line 2634 · no-case  
  Core: This rule does not reach inside profile-defined objects such as an evidence item's \`proof\`; their profiles define parsing and verification failure.  
  Missing input (the suite must supply): Suite case for CL-15c (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-16a · Core line 2635 · no-case  
  Core: Treats an evidence item as absent unless it verifies the item under the profile for its type.  
  Missing input (the suite must supply): Suite case for CL-16a (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-16e · Core line 2635 · no-case  
  Core: For a composed binding, it also verifies the whole chain and trusts the mapping attester.  
  Missing input (the suite must supply): Suite case for CL-16e (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-17a · Core line 2636 · no-case  
  Core: Trains on PDPP inputs only when every contributing PDPP input has covering training permission and valid processing authority, as \[AI training\](\#ai-training) defines, regardless of purpose code or acquisition grant.  
  Missing input (the suite must supply): Suite case for CL-17a (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-17b · Core line 2636 · signed-statement  
  Core: Applies this rule to derivatives and imposes it on every recipient or subprocessor receiving PDPP inputs.  
  Missing input (the target must supply): Signed statement for CL-17b  
NOT VERIFIED · CL-17c · Core line 2636 · no-case  
  Core: Treats the legacy purpose code \`https://pdpp.dev/purpose/ai\_training\` as conferring no training authority.  
  Missing input (the suite must supply): Suite case for CL-17c (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-19a · Core line 2638 · no-case  
  Core: After a grant ends, uses its held data only within the grant's surviving-use terms, including only the limited continuation of already-issued processing authority permitted by the defining profile.  
  Missing input (the suite must supply): Suite case for CL-19a (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-19b · Core line 2638 · no-case  
  Core: Otherwise keeps, but does not use, data held only under a grant that carries a processing permission.  
  Missing input (the suite must supply): Suite case for CL-19b (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-20b · Core line 2639 · no-case  
  Core: Never treats record delivery, introspection, a read error, or a package read status as an assessment.  
  Missing input (the suite must supply): Suite case for CL-20b (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-21a · Core line 2640 · no-case  
  Core: While it runs and it or a party acting for it holds held data of a grant, attempts a lifecycle query at least once per reconciliation interval, starting one interval after first acquisition.  
  Missing input (the suite must supply): Suite case for CL-21a (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-21c · Core line 2640 · no-case  
  Core: Also starts a query before further use after a failure that shows the grant may have ended, and after resuming from suspension or power-off if an attempt fell due meanwhile.  
  Missing input (the suite must supply): Suite case for CL-21c (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-21d · Core line 2640 · no-case  
  Core: Does not treat a failed or unanswered query as a reason to stop use the grant's terms permit.  
  Missing input (the suite must supply): Suite case for CL-21d (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-22a · Core line 2641 · no-case  
  Core: On learning of an erasure instruction, stops use as soon as practicable and no later than the stop-use bound after its effective time, or at once if it learns of the instruction after that deadline.  
  Missing input (the suite must supply): Suite case for CL-22a (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-22c · Core line 2641 · no-case  
  Core: Records its first receipt, never restarts a deadline, and treats the instruction as terminal.  
  Missing input (the suite must supply): Suite case for CL-22c (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-23a · Core line 2642 · no-case  
  Core: Applies the overdue-disposal rules in \[Erasure\](\#erasure) before further use.  
  Missing input (the suite must supply): Suite case for CL-23a (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-23b · Core line 2642 · no-case  
  Core: Treats backups and legally retained data as \[Erasure\](\#erasure) defines.  
  Missing input (the suite must supply): Suite case for CL-23b (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-24 · Core line 2643 · signed-statement  
  Core: Imposes the held-data duties on every party acting for it, and relays erasure instructions with absolute deadlines to it, as \[Downstream holders\](\#downstream-holders) defines.  
  Missing input (the target must supply): Signed statement for CL-24  
NOT VERIFIED · CL-25a · Core line 2644 · no-case  
  Core: If it offers its own disconnect, states what happens to held data and offers \`keep\` and \`delete\` with neither preselected.  
  Missing input (the suite must supply): Suite case for CL-25a (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-25b · Core line 2644 · no-case  
  Core: Treats \`delete\` as an erasure instruction effective at once.  
  Missing input (the suite must supply): Suite case for CL-25b (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-26b · Core line 2645 · no-case  
  Core: Exercises already-issued processing authority after effective erasure only within that section's limited continuation and the defining profile's stop requirements.  
  Missing input (the suite must supply): Suite case for CL-26b (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-29 · Core line 2648 · no-case  
  Core: Discloses PDPP data to an independent recipient only under an expressly covering registered processing permission and valid authority under its defining profile, except for the required-by-law case in Section 7.  
  Missing input (the suite must supply): Suite case for CL-29 (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-30a · Core line 2649 · no-case  
  Core: Classifies a receiving party by the operation it performs.  
  Missing input (the suite must supply): Suite case for CL-30a (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-30b · Core line 2649 · no-case  
  Core: Does not treat independent use as processing for the client.  
  Missing input (the suite must supply): Suite case for CL-30b (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-30c · Core line 2649 · no-case  
  Core: Applies the rule to derivatives and service outputs as well as source records.  
  Missing input (the suite must supply): Suite case for CL-30c (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-31a · Core line 2650 · no-case  
  Core: Does not infer independent-recipient disclosure authority from purpose, an owner action instruction, a claim, a positive assessment, an erasure exception, or read-token activity.  
  Missing input (the suite must supply): Suite case for CL-31a (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-31b · Core line 2650 · no-case  
  Core: Records any required-by-law disclosure as Section 7 requires.  
  Missing input (the suite must supply): Suite case for CL-31b (isolated-control); no case asserts this record yet  
NOT VERIFIED · CL-33b · Core line 2652 · no-case  
  Core: Expects those fields in every returned record's \`data\` when the stored record version has a value for them, and does not infer the set from a declaration.  
  Missing input (the suite must supply): Suite case for CL-33b (isolated-control); no case asserts this record yet  
NOT VERIFIED · S10-revocation-21 · Core line 2787 · no-case  
  Core: On a 401 response with Bearer error \`invalid\_token\`, the client MUST stop using that access token.  
  Missing input (the suite must supply): Suite case for S10-revocation-21 (isolated-control); no case asserts this record yet  
NOT VERIFIED · S10-revocation-22 · Core line 2787 · no-case  
  Core: On a \`grant\_revoked\` error, the client MUST stop further requests against that grant.  
  Missing input (the suite must supply): Suite case for S10-revocation-22 (isolated-control); no case asserts this record yet  
NOT VERIFIED · S10-revocation-23 · Core line 2787 · no-case  
  Core: A client MUST NOT treat an inactive token as proof of revocation: the token may instead have expired or lost its refresh-token family.  
  Missing input (the suite must supply): Suite case for S10-revocation-23 (isolated-control); no case asserts this record yet  
NOT VERIFIED · S10-revocation-24 · Core line 2787 · no-case  
  Core: Before further use of held data of that grant, the client MUST start a grant lifecycle query, which is an attempt and not a successful answer (\[Positive assessment and reconciliation\](\#reconciliation)).  
  Missing input (the suite must supply): Suite case for S10-revocation-24 (isolated-control); no case asserts this record yet  

SHOULD  

MAY  

Signed statements (Not screened, not counted)  
