# Assessment: sha256:50ad51e34cf65fa86a4211367ab2a44de36831fd5c56d1f505a7453a48e9fbda vsha256:661876c98408ea75b75a09d20ea0792de013582ff3a287451009369207d0797b
Limits: One owner, one instance per source, single process. Introspection is the owner-authenticated co-located route., The authorization journey is a session (authorize, review, approve, PKCE exchange); the server publishes no RFC 9126 pushed-authorization endpoint., No clock, crash or restart control is offered by the server; none is supplied., This server derives one instance handle per source, so a grant that names a second instance is refused and the cases that need one read Not verified., The family seeds its own fixture through the owner ingest and blob routes and restores it before each grant., Declaration read from the file the operator configured the server with, not from a server route.  
Suite: pdpp-conformance-suite 0.2.0, revision ffc41a2963a55502a812c756908e47e12c19d28c  
Core: PDPP Core v0.1.0 locked text (27 October 2026) (2553c73117642b8038fbe9807e65ac327763d87c)  
Verdict: at least one required assertion failed  
Scope: 1268 in scope, 348 belong to unclaimed roles and are listed apart  

Required assertions  

resource-server: pass 8, fail 16, not applicable 0, not verified 401, attested 0  
FAIL · RS-1 · Core line 2579 · RS-1/query-endpoints-and-owner-delete  
  Core: Implements the query endpoints defined in Section 8: list streams, get stream metadata, list records, get a single record, get a blob, delete a record (owner-authenticated).  
  Detail: List records returned 200. Get a single record returned 400. Get a blob returned no fetch\_url to follow. The owner's DELETE returned 400, not 204. The deleted record still read as 400.  
  Evidence: List records returned 200. Get a single record returned 400. Get a blob returned no fetch\_url to follow. The owner's DELETE returned 400, not 204. The deleted record still read as 400. (source: Core query endpoints and owner delete)  
NOT-VERIFIED · RS-2a · Core line 2580 · RS-2a/grant-constraints-bound-every-read  
  Core: Enforces grant constraints on every client request: stream membership, explicit instance handles, frozen \`time\_constraint\`, \`fields\` allowlist, \`required\_fields\`, frozen \`sort\_field\`, and \`resources\` filter.  
  Missing input: An approved client grant for the case's synthetic selection  
NOT-VERIFIED · RS-2b · Core line 2580 · RS-2b/each-disclosure-under-one-grant@RS-2b  
  Core: Authorizes each disclosure under one grant and never combines the constraints of different grants.  
  Missing input: An approved client grant for the case's synthetic selection  
NOT-VERIFIED · RS-2a · Core line 2580 · RS-2b/each-disclosure-under-one-grant@RS-2a  
  Core: Enforces grant constraints on every client request: stream membership, explicit instance handles, frozen \`time\_constraint\`, \`fields\` allowlist, \`required\_fields\`, frozen \`sort\_field\`, and \`resources\` filter.  
  Missing input: An approved client grant for the case's synthetic selection  
PASS · RS-5b · Core line 2583 · RS-5b/client-request-predicates-rejected  
  Core: For client tokens in v0.1, rejects request-time predicate filters and enforces the frozen grant constraints.  
  Evidence: filter\[title\] was rejected. filter\[created\_at\]\[gte\] was rejected. (source: Client record list with request-time predicates)  
FAIL · RS-6 · Core line 2584 · RS-6/structured-errors  
  Core: Returns structured errors as defined in Section 8 (unified error table).  
  Detail: The unknown record response was 400 {"error":{"type":"invalid\_request\_error","code":"invalid\_request","message":"Unsupported query parameter 'instance\_id'","param":"instance\_id","request\_id":"req\_ef701269-9dd4-4035-b17c-1fa534d476d9"}}, not 404 not\_found\_error/not\_found with message and request\_id.  
  Evidence: The unknown record response was 400 {"error":{"type":"invalid\_request\_error","code":"invalid\_request","message":"Unsupported query parameter 'instance\_id'","param":"instance\_id","request\_id":"req\_ef701269-9dd4-4035-b17c-1fa534d476d9"}}, not 404 not\_found\_error/not\_found with message and request\_id. (source: Errors from client reads)  
PASS · RS-9a · Core line 2587 · RS-9a/filter-rejected-before-declaration  
  Core: Rejects client-token exact and range \`filter\[...\]\` parameters with 400 \`invalid\_request\` before consulting current declaration metadata  
  Evidence: filter\[no\_such\_field\] was rejected as invalid\_request. filter\[no\_such\_field\]\[gte\] was rejected as invalid\_request. (source: Client record list with filter parameters)  
PASS · RS-10 · Core line 2589 · RS-10/unknown-parameters-and-shapes-rejected  
  Core: Rejects unknown query parameters and unsupported query shapes with 400 instead of silently ignoring them.  
  Evidence: bogus was rejected with 400. view was rejected with 400. expand\[\] was rejected with 400. expand\_limit\[folder\] was rejected with 400. (source: Client record list with unsupported parameters)  
FAIL · RS-11a · Core line 2590 · RS-11a/version-selection-and-rejection  
  Core: Implements \[API versioning\](\#api-versioning): supports the exact \`0.1\` contract, selects it for an absent header, rejects malformed or unsupported values without fallback, reports the selected contract in responses, and publishes the matching default in protected resource metadata.  
  Detail: An absent PDPP-Version returned 200 with version 2026-04-06. An explicit 0.1 returned 400. 0.1.0 returned 400 unsupported\_version; it is not an alias of 0.1. v0.1 returned 400 unsupported\_version; it is not an alias of 0.1. 2026-04-06 returned 200 undefined; it is not an alias of 0.1. "\\"0.1\\"" returned 400 unsupported\_version, not 400 invalid\_request. "" returned 200 undefined, not 400 invalid\_request. "0.1, 0.1" returned 400 unsupported\_version, not 400 invalid\_request. An error response omitted the selected PDPP-Version. Protected resource metadata did not publish pdpp\_provider\_connect\_version "0.1".  
  Evidence: An absent PDPP-Version returned 200 with version 2026-04-06. An explicit 0.1 returned 400. 0.1.0 returned 400 unsupported\_version; it is not an alias of 0.1. v0.1 returned 400 unsupported\_version; it is not an alias of 0.1. 2026-04-06 returned 200 undefined; it is not an alias of 0.1. "\\"0.1\\"" returned 400 unsupported\_version, not 400 invalid\_request. "" returned 200 undefined, not 400 invalid\_request. "0.1, 0.1" returned 400 unsupported\_version, not 400 invalid\_request. An error response omitted the selected PDPP-Version. Protected resource metadata did not publish pdpp\_provider\_connect\_version "0.1". (source: PDPP-Version on client reads)  
FAIL · RS-15a · Core line 2594 · RS-15a/client-stream-metadata-is-a-grant-projection  
  Core: For client-token stream-metadata reads, returns only a projection derived from the resolved authorization context: the granted stream and its explicitly granted fields, and immutable/frozen grant facts.  
  Detail: The client stream metadata with the frozen sort field was {"object":"stream\_metadata","name":"notes","primary\_key":\["id"\],"cursor\_field":"emitted\_at","consent\_time\_field":"created\_at","query":{},"views":\[\],"relationships":\[\],"schema":{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"id":{"type":"string"},"title":{"typ; it must carry only granted fields and frozen facts, with no current declaration facts. The client stream metadata without it was {"object":"stream\_metadata","name":"notes","primary\_key":\["id"\],"cursor\_field":"emitted\_at","consent\_time\_field":"created\_at","query":{},"views":\[\],"relationships":\[\],"schema":{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"id":{"type":"string"},"title":{"typ; it must carry only granted fields and frozen facts, with no current declaration facts.  
  Evidence: The client stream metadata with the frozen sort field was {"object":"stream\_metadata","name":"notes","primary\_key":\["id"\],"cursor\_field":"emitted\_at","consent\_time\_field":"created\_at","query":{},"views":\[\],"relationships":\[\],"schema":{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"id":{"type":"string"},"title":{"typ; it must carry only granted fields and frozen facts, with no current declaration facts. The client stream metadata without it was {"object":"stream\_metadata","name":"notes","primary\_key":\["id"\],"cursor\_field":"emitted\_at","consent\_time\_field":"created\_at","query":{},"views":\[\],"relationships":\[\],"schema":{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"id":{"type":"string"},"title":{"typ; it must carry only granted fields and frozen facts, with no current declaration facts. (source: Stream metadata read with a client token)  
FAIL · RS-16a · Core line 2595 · RS-16a/protected-resource-metadata-and-challenge  
  Core: Publishes RFC 9728 protected resource metadata at the location RFC 9728 Section 3 derives from its resource identifier, carrying \`resource\`, the four required \`pdpp\_\`-prefixed members defined in Section 8, and \`authorization\_servers\` when its issuer set is enumerable.  
  Detail: The 401 challenge omitted Bearer or the resource\_metadata parameter.  
  Evidence: The 401 challenge omitted Bearer or the resource\_metadata parameter. (source: RFC 9728 metadata and unauthenticated request)  
FAIL · RS-16a · Core line 2595 · RS-16a/metadata-names-issuer-and-query-base  
  Core: Publishes RFC 9728 protected resource metadata at the location RFC 9728 Section 3 derives from its resource identifier, carrying \`resource\`, the four required \`pdpp\_\`-prefixed members defined in Section 8, and \`authorization\_servers\` when its issuer set is enumerable.  
  Detail: A required pdpp\_ member was missing or had the wrong type.  
  Evidence: A required pdpp\_ member was missing or had the wrong type. (source: RFC 9728 metadata document)  
FAIL · RS-22a · Core line 2601 · RS-22a/time-bounds-follow-the-frozen-type  
  Core: Compares time values and bounds by the grant's frozen \`time\_constraint.type\`, never a current declaration, as calendar dates or exact instants, without a host, viewer, or owner time zone.  
  Detail: The read bounded by calendar dates, upper bound exclusive returned d4, d2, d1, not d1, d2. The read bounded by an instant compared by its UTC value, not its written offset returned 200, not m3.  
  Evidence: The read bounded by calendar dates, upper bound exclusive returned d4, d2, d1, not d1, d2. The read bounded by an instant compared by its UTC value, not its written offset returned 200, not m3. (source: Time-constrained client reads)  
FAIL · RS-22c · Core line 2601 · RS-22c/absent-or-invalid-time-excluded-everywhere@RS-22c  
  Core: Excludes a record whose value is absent, null, or invalid from every read surface.  
  Detail: The record with an invalid leap second returned 400; it must not be readable. A valid record returned 400. The record with a date-time in a date field returned 400; it must not be readable. The record with a null value returned 400; it must not be readable. A valid record returned 400. An incremental sync returned 410, not d1, d2, d3.  
  Evidence: The record with an invalid leap second returned 400; it must not be readable. A valid record returned 400. The record with a date-time in a date field returned 400; it must not be readable. The record with a null value returned 400; it must not be readable. A valid record returned 400. An incremental sync returned 410, not d1, d2, d3. (source: Reads under a time constraint)  
FAIL · RS-22a · Core line 2601 · RS-22c/absent-or-invalid-time-excluded-everywhere@RS-22a  
  Core: Compares time values and bounds by the grant's frozen \`time\_constraint.type\`, never a current declaration, as calendar dates or exact instants, without a host, viewer, or owner time zone.  
  Detail: The record with an invalid leap second returned 400; it must not be readable. A valid record returned 400. The record with a date-time in a date field returned 400; it must not be readable. The record with a null value returned 400; it must not be readable. A valid record returned 400. An incremental sync returned 410, not d1, d2, d3.  
  Evidence: The record with an invalid leap second returned 400; it must not be readable. A valid record returned 400. The record with a date-time in a date field returned 400; it must not be readable. The record with a null value returned 400; it must not be readable. A valid record returned 400. An incremental sync returned 410, not d1, d2, d3. (source: Reads under a time constraint)  
NOT-VERIFIED · RS-23a · Core line 2602 · RS-23a/instance-handles-on-records-and-reads  
  Core: Puts \`instance\_id\` on every record and tombstone it serves: the grant's handle for a client token, and the owner's handle for an owner token.  
  Missing input: An approved client grant for the case's synthetic selection  
FAIL · RS-23e · Core line 2602 · RS-23e/blob-fetch-requires-instance-id@RS-23e  
  Core: Requires \`instance\_id\` on a single-record read or record delete when the query context covers more than one instance of the stream, and on every blob fetch.  
  Detail: The record's blob\_ref carried no fetch\_url.  
  Evidence: The record's blob\_ref carried no fetch\_url. (source: Blob fetch)  
FAIL · RS-23a · Core line 2602 · RS-23e/blob-fetch-requires-instance-id@RS-23a  
  Core: Puts \`instance\_id\` on every record and tombstone it serves: the grant's handle for a client token, and the owner's handle for an owner token.  
  Detail: The record's blob\_ref carried no fetch\_url.  
  Evidence: The record's blob\_ref carried no fetch\_url. (source: Blob fetch)  
PASS · RS-26a · Core line 2605 · RS-26a/withheld-members-are-absent  
  Core: Builds disclosed \`data\` only from the top-level members the grant and the request-time field selection permit, with no nulls or fabricated values for withheld members.  
  Evidence: Disclosed data held only granted members, with nothing standing in for withheld ones. (source: Client projection)  
PASS · RS-30c · Core line 2609 · RS-30c/required-fields-survive-narrowing  
  Core: Applies the frozen floor to every client record-data projection and its evidence without declaration lookup.  
  Evidence: A sparse request kept the grant's required id with the requested title. (source: Sparse fieldset under a grant)  
FAIL · RS-31a · Core line 2610 · RS-31a/mixed-fields-request-refused-whole  
  Core: For a client request whose explicit \`fields\` contains both granted and ungranted names, returns 403 \`field\_not\_granted\` and no records.  
  Detail: The mixed request returned 400 invalid\_request; it must be 403 field\_not\_granted with no records. The error message "Field 'body' is not in this grant's authorized fields for the stream" did not name exactly body and created\_at.  
  Evidence: The mixed request returned 400 invalid\_request; it must be 403 field\_not\_granted with no records. The error message "Field 'body' is not in this grant's authorized fields for the stream" did not name exactly body and created\_at. (source: Client list with granted and ungranted fields)  
PASS · RS-32a · Core line 2611 · RS-32a/existing-and-invented-names-refused-alike  
  Core: Given the same request and grant, returns the same status, headers, and body, apart from \`request\_id\`, \`Request-Id\`, and \`Date\`, when the same well-formed outside-grant name exists in the current schema and when it is invented.  
  Evidence: A schema-known and an invented ungranted name were refused identically. (source: Two refusals that differ only in the ungranted name)  
NOT-VERIFIED · RS-33a · Core line 2612 · RS-33a/list-order-follows-the-frozen-sort-field  
  Core: For a client list read whose grant omits the declared date \`cursor\_field\`, uses descending \`(instance\_id, canonical key)\` order by default, even when date order differs.  
  Missing input: An approved client grant for the case's synthetic selection  
FAIL · RS-7b · Core line 2585 · RS-7b/session-returns-only-changes-in-the-projection  
  Core: Returns every record not visible at h0 and visible at h1, and omits a record visible at both horizons whose projection did not change, unless the previous session withheld it, or redacted a reference in it, after a deletion.  
  Detail: The first sync page carried no next\_changes\_since to resume from.  
  Evidence: The first sync page carried no next\_changes\_since to resume from. (source: Incremental sync after owner and store changes)  
FAIL · RS-8 · Core line 2586 · RS-8/continuation-token-on-the-terminal-page-only  
  Core: Returns \`next\_changes\_since\` on the terminal page of every \`changes\_since\` response and on no other page.  
  Detail: Page 1 was terminal but carried no next\_changes\_since. The session fit on one page, so no non-terminal page was observed.  
  Evidence: Page 1 was terminal but carried no next\_changes\_since. The session fit on one page, so no non-terminal page was observed. (source: Pages of a changes\_since session)  
FAIL · RS-20c · Core line 2599 · RS-20c/tombstones-for-removed-records-only  
  Core: Uses the exact client tombstone shape for client tokens.  
  Detail: The first sync page carried no next\_changes\_since.  
  Evidence: The first sync page carried no next\_changes\_since. (source: Tombstones in a changes\_since session)  
FAIL · RS-20d · Core line 2599 · RS-20d/owner-tombstones-say-why@RS-20d  
  Core: For owner tokens, adds \`removal\`, and \`deleted\_at\` and \`emitted\_at\` only for a deletion.  
  Detail: The owner's first sync page carried no next\_changes\_since.  
  Evidence: The owner's first sync page carried no next\_changes\_since. (source: Owner tombstones)  
FAIL · RS-20c · Core line 2599 · RS-20d/owner-tombstones-say-why@RS-20c  
  Core: Uses the exact client tombstone shape for client tokens.  
  Detail: The owner's first sync page carried no next\_changes\_since.  
  Evidence: The owner's first sync page carried no next\_changes\_since. (source: Owner tombstones)  
FAIL · RS-21a · Core line 2600 · RS-21a/tokens-bind-to-their-query-context  
  Core: Binds each page cursor and \`changes\_since\` token to its grant, or owner subject and scope, and to its query context, and rejects a mismatch as \`invalid\_cursor\`.  
  Detail: A page cursor presented under another grant returned 200.  
  Evidence: A page cursor presented under another grant returned 200. (source: Reusing continuation tokens)  
PASS · RS-21b · Core line 2600 · RS-21b/session-order-expansion-and-opaque-tokens@RS-21b  
  Core: Orders a \`changes\_since\` session by \`instance\_id\` and then canonical key string, does not serve a record deleted after the session's first page, and rejects \`expand\[\]\` and \`expand\_limit\[...\]\` on \`changes\_since\`.  
  Evidence: The session followed key order, descending. expand\[\] on changes\_since was refused. next\_changes\_since carried no readable position or value. next\_cursor carried no readable position or value. (source: A changes\_since session)  
PASS · RS-21a · Core line 2600 · RS-21b/session-order-expansion-and-opaque-tokens@RS-21a  
  Core: Binds each page cursor and \`changes\_since\` token to its grant, or owner subject and scope, and to its query context, and rejects a mismatch as \`invalid\_cursor\`.  
  Evidence: The session followed key order, descending. expand\[\] on changes\_since was refused. next\_changes\_since carried no readable position or value. next\_cursor carried no readable position or value. (source: A changes\_since session)  
FAIL · RS-18a · Core line 2597 · RS-18a/blob-served-only-through-a-readable-reference  
  Core: Serves a blob only when a record the requesting token may currently read, including its field projection, references it.  
  Detail: The record's blob\_ref carried no fetch\_url.  
  Evidence: The record's blob\_ref carried no fetch\_url. (source: Blob fetches under different grants)  
PASS · RS-12b · Core line 2591 · RS-12b/subject-id-never-reaches-a-client  
  Core: Never discloses the introspection \`subject\_id\` to a client.  
  Evidence: The response to /streams named no subject\_id. The record list named no subject\_id. (source: Client reads)  
NOT-VERIFIED · RS-19 · Core line 2598 · RS-19/token-family-rejects-unknown-bearer  
  Core: Returns 401 with \`WWW-Authenticate: Bearer error="invalid\_token"\` for every inactive access token. Uses the structured code \`grant\_expired\` or \`grant\_revoked\` only when authenticated context establishes that cause, otherwise \`authentication\_error\`.  
  Missing input: Approved synthetic authorization  
NOT VERIFIED · 3.0-1 · Core line 231 · no-case  
  Core: Only live passthrough is bounded by the upstream grant: when the personal server does not hold a copy and reads from the platform to fulfill a downstream request, it MUST stay within the upstream grant.  
  Missing input (the suite must supply): Suite case for 3.0-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.2-1a · Core line 274 · no-case  
  Core: The resource server MUST leave the stored record, including its \`emitted\_at\`, unchanged, and MUST NOT create a version or a change-history event.  
  Missing input (the suite must supply): Suite case for 4.2-1a (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.2-1b · Core line 274 · no-case  
  Core: The resource server MUST leave the stored record, including its \`emitted\_at\`, unchanged, and MUST NOT create a version or a change-history event.  
  Missing input (the suite must supply): Suite case for 4.2-1b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.2-2a · Core line 274 · no-case  
  Core: Differing \`data\` is a conflict: a profile-defined ingest or write interface that receives one MUST report the conflict to the producer and SHOULD make it visible to the owner.  
  Missing input (the suite must supply): Suite case for 4.2-2a (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.2-4 · Core line 278 · no-case  
  Core: A resource server MUST NOT interpret an unrecognized stream semantic as \`append\_only\` or \`mutable\_state\`.  
  Missing input (the suite must supply): Suite case for 4.2-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.3-1 · Core line 282 · no-case  
  Core: For a client-token read, the RS MUST include those fields whenever it returns that record's \`data\` and the stored record version has a value for them.  
  Missing input (the suite must supply): Suite case for 4.3-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.3-2 · Core line 284 · no-case  
  Core: The RS MUST construct disclosed \`data\` from only the top-level members permitted by the grant and the request-time field selection.  
  Missing input (the suite must supply): Suite case for 4.3-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.3-3 · Core line 284 · no-case  
  Core: The RS MUST NOT insert nulls or fabricated values for withheld members.  
  Missing input (the suite must supply): Suite case for 4.3-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.3-7 · Core line 288 · no-case  
  Core: An RS unable to serve a requested projection without changing the meaning of the disclosed data MUST refuse that read with HTTP 403 \`disclosure\_unavailable\`.  
  Missing input (the suite must supply): Suite case for 4.3-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.3-8 · Core line 288 · no-case  
  Core: It MUST NOT repair the projection by disclosing unauthorized fields.  
  Missing input (the suite must supply): Suite case for 4.3-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-1 · Core line 294 · no-case  
  Core: A \`next\_changes\_since\` token MUST NOT reveal a readable position or time.  
  Missing input (the suite must supply): Suite case for 4.4-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-2 · Core line 294 · no-case  
  Core: Token equality or ordering MUST NOT signal a change that is not visible to the grant, or to the owner session's effective scope, including after a session that returns nothing.  
  Missing input (the suite must supply): Suite case for 4.4-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-3 · Core line 294 · no-case  
  Core: A page cursor MUST NOT reveal a readable position, time, or field value either.  
  Missing input (the suite must supply): Suite case for 4.4-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-4 · Core line 313 · no-case  
  Core: The resource server MUST emit a tombstone for each record visible at h0 and not visible at h1.  
  Missing input (the suite must supply): Suite case for 4.4-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-5 · Core line 313 · no-case  
  Core: It MUST NOT emit a tombstone for any other record.  
  Missing input (the suite must supply): Suite case for 4.4-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-6 · Core line 315 · no-case  
  Core: The resource server MUST retain the state needed to determine visibility at every unexpired horizon.  
  Missing input (the suite must supply): Suite case for 4.4-6 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.4-7 · Core line 315 · no-case  
  Core: If it cannot determine that state, it MUST fail the session with 410 \`cursor\_expired\`.  
  Missing input (the suite must supply): Suite case for 4.4-7 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.4-11 · Core line 321 · no-case  
  Core: If a client's token has expired, the resource server MUST return HTTP 410 Gone with error code \`cursor\_expired\`.  
  Missing input (the suite must supply): Suite case for 4.4-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-14 · Core line 323 · no-case  
  Core: The terminal page of a \`changes\_since\` result MUST include a \`next\_changes\_since\` field.  
  Missing input (the suite must supply): Suite case for 4.4-14 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.4-15 · Core line 323 · no-case  
  Core: A non-terminal page MUST NOT include it, because the resource server never issues a token for pages it has not delivered.  
  Missing input (the suite must supply): Suite case for 4.4-15 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.6-5b · Core line 402 · no-case  
  Core: Its value MUST be a non-empty string, used exactly as stored, with no Unicode or case normalization.  
  Missing input (the suite must supply): Suite case for 4.6-5b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.6-6 · Core line 402 · no-case  
  Core: A resource server or profile-defined write interface MUST reject a record whose primary-key field value is not a non-empty string.  
  Missing input (the suite must supply): Suite case for 4.6-6 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.6-7b · Core line 402 · no-case  
  Core: Within JSON, \`resources\[\]\` entries and response record \`id\` values carry the canonical key string without percent-encoding, and the AS and RS MUST NOT percent-decode them.  
  Missing input (the suite must supply): Suite case for 4.6-7b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.6-9b · Core line 404 · no-case  
  Core: A resource server or profile-defined write interface MUST reject a record before storage when they differ.  
  Missing input (the suite must supply): Suite case for 4.6-9b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.6-10 · Core line 408 · no-case  
  Core: A client-token response MUST NOT include \`emitted\_at\`; an owner-token response includes it.  
  Missing input (the suite must supply): Suite case for 4.6-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.6-12 · Core line 412 · no-case  
  Core: Applying an instruction MUST atomically produce a record that satisfies the stream schema and the record identity rule above.  
  Missing input (the suite must supply): Suite case for 4.6-12 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-2 · Core line 423 · no-case  
  Core: MUST NOT be an absolute URI.  
  Missing input (the suite must supply): Suite case for 4.7-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-3 · Core line 424 · no-case  
  Core: The proof MUST cover \`refs\`.  
  Missing input (the suite must supply): Suite case for 4.7-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-4 · Core line 427 · no-case  
  Core: A resource server MUST NOT add a member to an item.  
  Missing input (the suite must supply): Suite case for 4.7-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-8a · Core line 443 · no-case  
  Core: The mapping item's \`refs\` MUST name the attester's item, and its proof MUST authenticate the complete referenced item and the attester's record identifier.  
  Missing input (the suite must supply): Suite case for 4.7-8a (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-8b · Core line 443 · no-case  
  Core: The mapping item's \`refs\` MUST name the attester's item, and its proof MUST authenticate the complete referenced item and the attester's record identifier.  
  Missing input (the suite must supply): Suite case for 4.7-8b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-11 · Core line 447 · no-case  
  Core: References. A resource server MUST NOT deliver an item whose local \`refs\` entries do not all name items delivered in the same array.  
  Missing input (the suite must supply): Suite case for 4.7-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-13 · Core line 449 · no-case  
  Core: The RS MUST include R in every client record projection.  
  Missing input (the suite must supply): Suite case for 4.7-13 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-14a · Core line 449 · no-case  
  Core: For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G.  
  Missing input (the suite must supply): Suite case for 4.7-14a (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-14b · Core line 449 · no-case  
  Core: For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G.  
  Missing input (the suite must supply): Suite case for 4.7-14b (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-14c · Core line 449 · no-case  
  Core: For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G.  
  Missing input (the suite must supply): Suite case for 4.7-14c (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-15 · Core line 449 · no-case  
  Core: If Q is not a subset of G, the RS MUST reject the whole read with HTTP 403 \`field\_not\_granted\` before any source-schema or record-data lookup.  
  Missing input (the suite must supply): Suite case for 4.7-15 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-16 · Core line 449 · no-case  
  Core: It MUST return no records.  
  Missing input (the suite must supply): Suite case for 4.7-16 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-17a · Core line 449 · no-case  
  Core: The error's \`param\` MUST be \`fields\`, and its message MUST name exactly the field names in Q that are absent from G.  
  Missing input (the suite must supply): Suite case for 4.7-17a (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-17b · Core line 449 · no-case  
  Core: The error's \`param\` MUST be \`fields\`, and its message MUST name exactly the field names in Q that are absent from G.  
  Missing input (the suite must supply): Suite case for 4.7-17b (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-18 · Core line 449 · no-case  
  Core: For the same well-formed request and grant, the response MUST be identical whether one of those names exists in the current source schema or not.  
  Missing input (the suite must supply): Suite case for 4.7-18 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-19 · Core line 449 · no-case  
  Core: The RS MUST apply this projection to record \`data\` and evidence.  
  Missing input (the suite must supply): Suite case for 4.7-19 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-20 · Core line 451 · no-case  
  Core: For a client-token read, the RS MUST NOT add a field outside the granted field set.  
  Missing input (the suite must supply): Suite case for 4.7-20 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-21 · Core line 451 · no-case  
  Core: The RS MUST NOT fabricate its value.  
  Missing input (the suite must supply): Suite case for 4.7-21 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-22 · Core line 453 · no-case  
  Core: The RS MUST continue to determine client-token eligibility using the grant-authorized projection defined in \[Incremental sync\](\#incremental-sync).  
  Missing input (the suite must supply): Suite case for 4.7-22 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-23 · Core line 453 · no-case  
  Core: The RS MUST preserve the grant and request-field bindings of page cursors and sync tokens.  
  Missing input (the suite must supply): Suite case for 4.7-23 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-24 · Core line 455 · no-case  
  Core: No widening. Evidence MUST NOT reveal anything outside the effective projection.  
  Missing input (the suite must supply): Suite case for 4.7-24 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-25 · Core line 455 · no-case  
  Core: It MUST NOT reveal a value, field name, or subject identifier other than one already disclosed to this caller.  
  Missing input (the suite must supply): Suite case for 4.7-25 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-26 · Core line 455 · no-case  
  Core: It MUST NOT reveal any fact about hidden data, such as whether a hidden value changed or how many hidden fields or records exist.  
  Missing input (the suite must supply): Suite case for 4.7-26 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-28 · Core line 459 · no-case  
  Core: Delivery. A resource server MUST NOT deliver an evidence item unless all of these conditions are true:  
  Missing input (the suite must supply): Suite case for 4.7-28 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.7-28.1 · Core line 461 · no-case  
  Core: The resource server implements the item's type, including the verification and disclosure rules of its profile.  
  Missing input (the suite must supply): Suite case for 4.7-28.1 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-28.2a · Core line 462 · no-case  
  Core: The resource server has checked that the proof is valid over the served values of the covered fields, in the canonical form that the profile defines.  
  Missing input (the suite must supply): Suite case for 4.7-28.2a (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-28.2b · Core line 462 · no-case  
  Core: It has also checked that the proof authenticates the item's \`type\`, the \`attester\` identity and role, and each \`covers\` pointer together with the served value it names.  
  Missing input (the suite must supply): Suite case for 4.7-28.2b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-28.3 · Core line 463 · no-case  
  Core: The item's record binding verifies for this caller, directly or through a composed chain.  
  Missing input (the suite must supply): Suite case for 4.7-28.3 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-28.4 · Core line 464 · no-case  
  Core: The resource server has checked that the item satisfies the no-widening rule for this response.  
  Missing input (the suite must supply): Suite case for 4.7-28.4 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-29a · Core line 466 · no-case  
  Core: A resource server MUST NOT pass through an item that it cannot check, and MUST NOT mark an item as verified or unverified.  
  Missing input (the suite must supply): Suite case for 4.7-29a (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.7-29b · Core line 466 · no-case  
  Core: A resource server MUST NOT pass through an item that it cannot check, and MUST NOT mark an item as verified or unverified.  
  Missing input (the suite must supply): Suite case for 4.7-29b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.10-1 · Core line 566 · no-case  
  Core: \`mime\_type\` MUST be a valid IANA media type (see \[IANA Media Types\](https://www.iana.org/assignments/media-types/)).  
  Missing input (the suite must supply): Suite case for 4.10-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.11-1 · Core line 589 · no-case  
  Core: For a client token, the target MUST pass every constraint of the same grant for the target stream: instance, \`resources\`, time constraint, and field access to the target's key.  
  Missing input (the suite must supply): Suite case for 4.11-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.11-2 · Core line 589 · no-case  
  Core: For an owner token, the target MUST fall within its subject, source, connection, and operation scope; no client grant is required or synthesized.  
  Missing input (the suite must supply): Suite case for 4.11-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.11-4 · Core line 601 · no-case  
  Core: The RS MUST evaluate each reference and its target at each horizon where the referring record is visible.  
  Missing input (the suite must supply): Suite case for 4.11-4 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.11-5 · Core line 601 · no-case  
  Core: It MUST return the referring record when this projection changes, even if the referring record's stored fields do not.  
  Missing input (the suite must supply): Suite case for 4.11-5 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.11-6 · Core line 601 · no-case  
  Core: If a target is deleted after the first page, later pages MUST redact references to it.  
  Missing input (the suite must supply): Suite case for 4.11-6 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.11-7 · Core line 601 · no-case  
  Core: The RS MUST record each referring record that the session serves with a reference redacted for this reason.  
  Missing input (the suite must supply): Suite case for 4.11-7 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.11-8 · Core line 601 · no-case  
  Core: The next session under the same grant and query context MUST return each such record that is visible at its horizon, projected as of that horizon, even if its projection is the same at both horizons.  
  Missing input (the suite must supply): Suite case for 4.11-8 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.11-9 · Core line 601 · no-case  
  Core: The RS MUST retain the target, dependency, and redaction history needed for this evaluation, or return 410 \`cursor\_expired\`.  
  Missing input (the suite must supply): Suite case for 4.11-9 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 5.8-4-rs · Core line 920 · no-case  
  Core: Implementations MUST treat unrecognized view URIs as opaque identifiers.  
  Missing input (the suite must supply): Suite case for 5.8-4-rs (exchange); no case asserts this record yet  
NOT VERIFIED · 5.10-9-rs · Core line 946 · no-case  
  Core: Current declaration capabilities MUST NOT widen an issued grant.  
  Missing input (the suite must supply): Suite case for 5.10-9-rs (exchange); no case asserts this record yet  
NOT VERIFIED · 6.7-3 · Core line 1112 · no-case  
  Core: A resource server MUST NOT interpret an unrecognized grant \`source.kind\` as a known provenance class.  
  Missing input (the suite must supply): Suite case for 6.7-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.9-6-rs · Core line 1164 · signed-statement  
  Core: An operator of an AS or RS MUST NOT use owner data that it holds in that role for AI training, except under a training grant issued to it as a client.  
  Missing input (the target must supply): Signed statement for 6.9-6-rs  
NOT VERIFIED · 7.4-6 · Core line 1435 · no-case  
  Core: The RS MUST NOT disclose it to a client.  
  Missing input (the suite must supply): Suite case for 7.4-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1469-1 · Core line 1469 · no-case  
  Core: They MUST NOT be conflated:  
  Missing input (the suite must supply): Suite case for 7-1469-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.7-2 · Core line 1473 · no-case  
  Core: RS MUST reject grants with unsupported major versions, returning 400 \`unsupported\_version\`.  
  Missing input (the suite must supply): Suite case for 7.7-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.8-2 · Core line 1483 · no-case  
  Core: A binding that allows this MUST let the resource server enforce the window end, including under a cached introspection result and for a signed blob URL.  
  Missing input (the suite must supply): Suite case for 7.8-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.10-1 · Core line 1508 · no-case  
  Core: It MUST NOT apply a host, viewer, or owner time zone.  
  Missing input (the suite must supply): Suite case for 7.10-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.10-2 · Core line 1510 · no-case  
  Core: JSON Schema \`format\` is an annotation by default, so implementations MUST apply these rules themselves.  
  Missing input (the suite must supply): Suite case for 7.10-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1381-5 · Core line 1381 · no-case  
  Core: It is evidence metadata, not a live lookup authority.  
  Missing input (the suite must supply): Suite case for 7-1381-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1387-5 · Core line 1387 · no-case  
  Core: The resolved streams and fields remain authoritative.  
  Missing input (the suite must supply): Suite case for 7-1387-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1391-5 · Core line 1391 · no-case  
  Core: Core preserves or ignores an unknown extension value and does not parse it.  
  Missing input (the suite must supply): Suite case for 7-1391-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1398-6 · Core line 1398 · no-case  
  Core: Authorization stays per stream: the handles this row lists authorize this stream only.  
  Missing input (the suite must supply): Suite case for 7-1398-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1398-7 · Core line 1398 · no-case  
  Core: Multiple handles authorize fan-in only when explicitly listed.  
  Missing input (the suite must supply): Suite case for 7-1398-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1401-5 · Core line 1401 · no-case  
  Core: If absent, client list reads sort by \`instance\_id\` and canonical key string.  
  Missing input (the suite must supply): Suite case for 7-1401-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1402-8 · Core line 1402 · no-case  
  Core: \`since\` is inclusive; \`until\` is exclusive.  
  Missing input (the suite must supply): Suite case for 7-1402-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1403-6 · Core line 1403 · no-case  
  Core: Absent means all records.  
  Missing input (the suite must supply): Suite case for 7-1403-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1453-1 · Core line 1453 · no-case  
  Core: A resource server enforces a grant with \`grantors\` exactly as any other grant; \`grantors\` records who approved and does not change what the grant authorizes.  
  Missing input (the suite must supply): Suite case for 7-1453-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.22-9b · Core line 1808 · no-case  
  Core: Its lifecycle validity is separate from introspection \`active\`: introspection MUST report \`active: false\`, and the RS MUST reject it.  
  Missing input (the suite must supply): Suite case for 7.22-9b (exchange); no case asserts this record yet  
NOT VERIFIED · 7.23-6b · Core line 1818 · no-case  
  Core: Each path MUST compute its result from state that includes every terminal event acknowledged before the computation.  
  Missing input (the suite must supply): Suite case for 7.23-6b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-8 · Core line 1819 · no-case  
  Core: A delayed response, restore, replay, or clock discontinuity MUST NOT restart it.  
  Missing input (the suite must supply): Suite case for 7.23-8 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-9 · Core line 1819 · no-case  
  Core: A read path that establishes status directly instead of using such a cached result MUST establish current ordered state.  
  Missing input (the suite must supply): Suite case for 7.23-9 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-14b · Core line 1823 · no-case  
  Core: After a restore or failover through a declared path, an enforcement point MUST NOT treat a history as current until it establishes that the history includes every acknowledged terminal event.  
  Missing input (the suite must supply): Suite case for 7.23-14b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-16b · Core line 1823 · no-case  
  Core: If an enforcement point cannot establish currency, it MUST fail closed as this section requires until authoritative facts are recovered.  
  Missing input (the suite must supply): Suite case for 7.23-16b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 8.0-1 · Core line 1951 · signed-statement  
  Core: A conformant resource server MUST implement this interface for cross-deployment interoperability.  
  Missing input (the target must supply): Signed statement for 8.0-1  
NOT VERIFIED · 8.L1957a · Core line 1957 · no-case  
  Core: Resolves the access token through authenticated RFC 7662 introspection or a local equivalent for co-located deployments.  
  Missing input (the suite must supply): Suite case for 8.L1957a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1957b · Core line 1957 · no-case  
  Core: Positive introspection results MUST NOT be cached for more than 60 seconds, and never past \`exp\` when present.  
  Missing input (the suite must supply): Suite case for 8.L1957b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1958a · Core line 1958 · no-case  
  Core: Determines \`pdpp\_token\_kind\` from the introspection response, then branches:  
  Missing input (the suite must supply): Suite case for 8.L1958a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1959a · Core line 1959 · no-case  
  Core: Client: requires an active resolved authorization context (\`active: true\`, a resolved grant).  
  Missing input (the suite must supply): Suite case for 8.L1959a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1959b · Core line 1959 · no-case  
  Core: Verifies that the requested stream appears in the grant's \`streams\` list.  
  Missing input (the suite must supply): Suite case for 8.L1959b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1959c · Core line 1959 · no-case  
  Core: Selects records only from the explicitly granted \`instance\_ids\` and enforces the grant's \`time\_constraint\`, \`fields\`, and \`resources\` constraints.  
  Missing input (the suite must supply): Suite case for 8.L1959c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1960a · Core line 1960 · no-case  
  Core: Owner: enforces subject, source, connection, and operation scope derived from the introspection response.  
  Missing input (the suite must supply): Suite case for 8.L1960a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1960b · Core line 1960 · no-case  
  Core: Does not require or synthesize a client grant — an owner token carries none.  
  Missing input (the suite must supply): Suite case for 8.L1960b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1961a · Core line 1961 · no-case  
  Core: Any other kind: unauthorized for Core operations.  
  Missing input (the suite must supply): Suite case for 8.L1961a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1962a · Core line 1962 · no-case  
  Core: If all checks pass, returns records filtered accordingly.  
  Missing input (the suite must supply): Suite case for 8.L1962a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1963a · Core line 1963 · no-case  
  Core: If any check fails, returns a structured error (see Errors below).  
  Missing input (the suite must supply): Suite case for 8.L1963a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1965a · Core line 1965 · no-case  
  Core: For owner-token current-capability reads, the effective filter is the permitted owner request filter alone: an owner token carries no grant, so there is no grant filter to intersect.  
  Missing input (the suite must supply): Suite case for 8.L1965a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1965b · Core line 1965 · no-case  
  Core: Request filters can only narrow the current owner read and cannot widen it.  
  Missing input (the suite must supply): Suite case for 8.L1965b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1967a · Core line 1967 · no-case  
  Core: In v0.1, client-token reads do not have request-time predicate filters (see List records below); the resource server enforces the frozen grant constraints and rejects a client request-time predicate filter rather than evaluating it.  
  Missing input (the suite must supply): Suite case for 8.L1967a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1969a · Core line 1969 · no-case  
  Core: The RS MUST NOT re-validate authorization against the current SourceDeclaration.  
  Missing input (the suite must supply): Suite case for 8.L1969a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1969c · Core line 1969 · no-case  
  Core: It MUST NOT widen or reinterpret a stream, instance, field, time field, time type, bound, or resource key.  
  Missing input (the suite must supply): Suite case for 8.L1969c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.1-4 · Core line 1971 · no-case  
  Core: The RS MUST determine the token's properties (including \`pdpp\_token\_kind\`) solely from the introspection response, never from token syntax.  
  Missing input (the suite must supply): Suite case for 8.1-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.2-1 · Core line 1975 · signed-statement  
  Core: A PDPP data grant MUST NOT authorize those actions.  
  Missing input (the target must supply): Signed statement for 8.2-1  
NOT VERIFIED · 8.2-2 · Core line 1977 · no-case  
  Core: For an operation using PDPP-governed data access, the RS MUST enforce the resolved grant independently of provider action permission.  
  Missing input (the suite must supply): Suite case for 8.2-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.2-3 · Core line 1977 · no-case  
  Core: Existing broad read scopes MUST NOT widen that grant.  
  Missing input (the suite must supply): Suite case for 8.2-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.2-4 · Core line 1979 · no-case  
  Core: When an operation needs both permissions, the server MUST verify both before execution.  
  Missing input (the suite must supply): Suite case for 8.2-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.2-5 · Core line 1979 · no-case  
  Core: Denial of action permission MUST NOT cancel independently approved reads unless the authorization transaction explicitly requires both.  
  Missing input (the suite must supply): Suite case for 8.2-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.2-6 · Core line 1981 · no-case  
  Core: An action response containing existing PDPP-governed records or facts derived from them MUST satisfy the applicable data grant.  
  Missing input (the suite must supply): Suite case for 8.2-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.2-7 · Core line 1983 · no-case  
  Core: Status MUST describe only the outcome of the authorized action.  
  Missing input (the suite must supply): Suite case for 8.2-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.2-8 · Core line 1983 · no-case  
  Core: The receipt MUST NOT reveal pre-existing field values, unrelated record existence, or private associations, or confer permission to retrieve source data.  
  Missing input (the suite must supply): Suite case for 8.2-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.2-9 · Core line 1985 · no-case  
  Core: If the action response would disclose unauthorized data, the server MUST redact that data or refuse the operation.  
  Missing input (the suite must supply): Suite case for 8.2-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.2-10 · Core line 1985 · no-case  
  Core: The server MUST resolve a predictable disclosure failure before performing the side effect.  
  Missing input (the suite must supply): Suite case for 8.2-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.2-11 · Core line 1985 · no-case  
  Core: An unexpected post-action failure MUST NOT cause broader disclosure; the provider's action protocol governs retry and recovery.  
  Missing input (the suite must supply): Suite case for 8.2-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-1 · Core line 1991 · no-case  
  Core: For separated AS/RS deployments, the RS MUST authenticate to the AS introspection endpoint as required by RFC 7662.  
  Missing input (the suite must supply): Suite case for 8.3-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1997b · Core line 1997 · no-case  
  Core: It MAY be an internal identifier that differs from the grant's pairwise \`subject.id\`, and the RS MUST NOT disclose it to a client (see \[Pairwise identifiers\](\#pairwise-identifiers)).  
  Missing input (the suite must supply): Suite case for 8.L1997b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2002d · Core line 2002 · no-case  
  Core: Every entry for one \`(source\_id, instance\_id)\` MUST name the same \`rs\_instance\`; the RS MUST reject conflicting entries as \`grant\_invalid\` before serving data.  
  Missing input (the suite must supply): Suite case for 8.L2002d (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-7 · Core line 2004 · no-case  
  Core: The RS MUST reject such a response with 403 \`grant\_invalid\` before serving data.  
  Missing input (the suite must supply): Suite case for 8.3-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2006b · Core line 2006 · no-case  
  Core: The separated RS MUST enforce only from that response and MUST NOT make a second AS lookup while handling the request.  
  Missing input (the suite must supply): Suite case for 8.L2006b (passive); no case asserts this record yet  
NOT VERIFIED · 8.L2006c · Core line 2006 · no-case  
  Core: The separated RS MUST enforce only from that response and MUST NOT make a second AS lookup while handling the request.  
  Missing input (the suite must supply): Suite case for 8.L2006c (passive); no case asserts this record yet  
NOT VERIFIED · 8.3-10 · Core line 2008 · no-case  
  Core: The separated RS MUST obtain this set only from that grant in the authenticated introspection response.  
  Missing input (the suite must supply): Suite case for 8.3-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-11 · Core line 2008 · no-case  
  Core: A co-located RS MUST obtain the same set through its local equivalent.  
  Missing input (the suite must supply): Suite case for 8.3-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-12 · Core line 2010 · no-case  
  Core: Before serving data under a grant, the RS MUST verify that every StreamGrant contains a \`required\_fields\` array of unique strings.  
  Missing input (the suite must supply): Suite case for 8.3-12 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-13 · Core line 2010 · no-case  
  Core: The RS MUST verify that every entry also appears in that StreamGrant's \`fields\`.  
  Missing input (the suite must supply): Suite case for 8.3-13 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-14 · Core line 2010 · no-case  
  Core: The RS MUST reject a grant that fails either check with HTTP 403 \`grant\_invalid\`.  
  Missing input (the suite must supply): Suite case for 8.3-14 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-15 · Core line 2012 · no-case  
  Core: The RS MUST NOT interpret an absent \`required\_fields\` member as an empty set.  
  Missing input (the suite must supply): Suite case for 8.3-15 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-16 · Core line 2012 · no-case  
  Core: The RS MUST NOT derive the set from a current declaration, a retained declaration outside the resolved context, stored record contents, primary keys, or another grant.  
  Missing input (the suite must supply): Suite case for 8.3-16 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-17 · Core line 2014 · no-case  
  Core: A separated RS MUST resolve each handle only through this member and MUST fail closed when a binding is missing.  
  Missing input (the suite must supply): Suite case for 8.3-17 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2014b · Core line 2014 · no-case  
  Core: A client request that needs a handle with no binding, or with a binding that names no stored instance, fails with 403 \`grant\_invalid\`.  
  Missing input (the suite must supply): Suite case for 8.L2014b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2014c · Core line 2014 · no-case  
  Core: For an owner token, an instance with no binding is outside the owner scope.  
  Missing input (the suite must supply): Suite case for 8.L2014c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-19 · Core line 2016 · no-case  
  Core: A resource server that receives a \`pdpp\_token\_kind\` value it does not recognize MUST treat the token as unauthorized for all operations defined in this specification.  
  Missing input (the suite must supply): Suite case for 8.3-19 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2016e · Core line 2016 · no-case  
  Core: Implementations compare \`pdpp\_token\_kind\` values exactly.  
  Missing input (the suite must supply): Suite case for 8.L2016e (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2018a · Core line 2018 · no-case  
  Core: Positive introspection results MUST NOT be cached for more than 60 seconds, and never past \`exp\` when present.  
  Missing input (the suite must supply): Suite case for 8.L2018a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-21 · Core line 2018 · no-case  
  Core: Self-contained JWTs (e.g., signed JWTs) are allowed as an optimization but MUST NOT be the sole revocation mechanism; the RS MUST still be able to check active status through introspection or local equivalent.  
  Missing input (the suite must supply): Suite case for 8.3-21 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2018c · Core line 2018 · no-case  
  Core: Self-contained JWTs (e.g., signed JWTs) are allowed as an optimization but MUST NOT be the sole revocation mechanism; the RS MUST still be able to check active status through introspection or local equivalent.  
  Missing input (the suite must supply): Suite case for 8.L2018c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.4-4 · Core line 2026 · no-case  
  Core: The RS MUST derive the \`subject\_id\` from the introspection response and MUST reject any request attempting to access data outside that subject's scope.  
  Missing input (the suite must supply): Suite case for 8.4-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2028b · Core line 2028 · no-case  
  Core: Both token types use RFC 6750 Bearer Token format.  
  Missing input (the suite must supply): Suite case for 8.L2028b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.5-1 · Core line 2034 · no-case  
  Core: A resource server MUST publish OAuth 2.0 Protected Resource Metadata as defined in RFC 9728.  
  Missing input (the suite must supply): Suite case for 8.5-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2036a · Core line 2036 · no-case  
  Core: On a 401, the resource server MUST include a \`WWW-Authenticate: Bearer\` challenge, as RFC 6750 Section 3 requires.  
  Missing input (the suite must supply): Suite case for 8.L2036a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2036b · Core line 2036 · no-case  
  Core: It MUST set \`error="invalid\_token"\` when a token was presented and rejected.  
  Missing input (the suite must supply): Suite case for 8.L2036b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2036c · Core line 2036 · no-case  
  Core: And it MUST include the \`resource\_metadata\` parameter RFC 9728 Section 5.1 defines, carrying the URL of this document.  
  Missing input (the suite must supply): Suite case for 8.L2036c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2038a · Core line 2038 · no-case  
  Core: The \`resource\` member is the resource server's own identifier, as RFC 9728 Section 2 requires.  
  Missing input (the suite must supply): Suite case for 8.L2038a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2038b · Core line 2038 · no-case  
  Core: A resource server that serves several sources publishes one metadata document per resource identifier rather than one document listing them.  
  Missing input (the suite must supply): Suite case for 8.L2038b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.5-3 · Core line 2040 · no-case  
  Core: The first four are REQUIRED.  
  Missing input (the suite must supply): Suite case for 8.5-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.5-4 · Core line 2040 · no-case  
  Core: \`pdpp\_freshness\_granularity\_seconds\` is REQUIRED when the resource server attaches \`freshness\` to a client-token response.  
  Missing input (the suite must supply): Suite case for 8.5-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2044a · Core line 2044 · no-case  
  Core: The base path the Section 8 endpoint paths extend, so a client composes a record query without assuming a version segment.  
  Missing input (the suite must supply): Suite case for 8.L2044a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2045a · Core line 2045 · no-case  
  Core: The \`pdpp\_token\_kind\` values this resource server accepts: the kinds Section 8 defines, plus any kind defined by a profile that the resource server implements.  
  Missing input (the suite must supply): Suite case for 8.L2045a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2046a · Core line 2046 · no-case  
  Core: Whether an owner token may read the owner's own data through the client query endpoints without a client grant.  
  Missing input (the suite must supply): Suite case for 8.L2046a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2047a · Core line 2047 · no-case  
  Core: A required JSON string identifying the HTTP contract selected when \`PDPP-Version\` is absent on the advertised \`pdpp\_core\_query\_base\`.  
  Missing input (the suite must supply): Suite case for 8.L2047a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.5-5 · Core line 2047 · no-case  
  Core: For a resource server claiming this specification's v0.1 conformance, the value MUST be \`"0.1"\` and that contract MUST be supported.  
  Missing input (the suite must supply): Suite case for 8.5-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2048a · Core line 2048 · no-case  
  Core: An integer of at least 3600: the fixed granularity, in seconds, to which the resource server truncates \`last\_success\_at\` in client-token responses (see \[Freshness metadata\](\#freshness)).  
  Missing input (the suite must supply): Suite case for 8.L2048a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2054a · Core line 2054 · no-case  
  Core: A PDPP resource server MUST publish \`authorization\_servers\` when that set is enumerable, so a client can reach the issuer without prior configuration.  
  Missing input (the suite must supply): Suite case for 8.L2054a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2054b · Core line 2054 · no-case  
  Core: When the set is not enumerable, the resource server MUST omit the member rather than publish a partial list.  
  Missing input (the suite must supply): Suite case for 8.L2054b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2056a · Core line 2056 · no-case  
  Core: Core neither requires it nor constrains its contents, and a resource server that implements no extension omits it.  
  Missing input (the suite must supply): Suite case for 8.L2056a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2060c · Core line 2060 · no-case  
  Core: It does not let a resource server add members where this specification fixes an exact shape, such as the client tombstone or an evidence item.  
  Missing input (the suite must supply): Suite case for 8.L2060c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2060d · Core line 2060 · no-case  
  Core: It does not let a resource server exceed a projection limit, such as the closed client-token stream metadata, or skip any rule that requires it to reject input.  
  Missing input (the suite must supply): Suite case for 8.L2060d (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2071a · Core line 2071 · no-case  
  Core: Returns streams with record counts, scoped by token kind: for a client token, the streams present in the resolved authorization context; for an owner token, the streams in the subject-scoped data store the owner token is scoped to.  
  Missing input (the suite must supply): Suite case for 8.L2071a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2107a · Core line 2107 · no-case  
  Core: A client-token caller may fetch metadata only for a stream present in its resolved authorization context.  
  Missing input (the suite must supply): Suite case for 8.L2107a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2107b · Core line 2107 · no-case  
  Core: An owner-token caller may fetch metadata for streams in the subject's data store the owner token is scoped to.  
  Missing input (the suite must supply): Suite case for 8.L2107b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2109a · Core line 2109 · no-case  
  Core: Owner token: the metadata document is returned whole — full current schema, query capabilities, views, and relationships — rather than field-projected by any grant.  
  Missing input (the suite must supply): Suite case for 8.L2109a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2110a · Core line 2110 · no-case  
  Core: Client token: The response is a closed projection.  
  Missing input (the suite must supply): Suite case for 8.L2110a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2110b · Core line 2110 · no-case  
  Core: It contains the granted stream's explicitly granted fields and immutable or frozen grant facts, including \`sort\_field\` only when the grant freezes it.  
  Missing input (the suite must supply): Suite case for 8.L2110b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2110c · Core line 2110 · no-case  
  Core: It MUST NOT expose the current \`cursor\_field\`.  
  Missing input (the suite must supply): Suite case for 8.L2110c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2110d · Core line 2110 · no-case  
  Core: Current query, view, relationship, filter, expansion, and aggregation capabilities MUST NOT appear unless a future frozen grant vocabulary includes them.  
  Missing input (the suite must supply): Suite case for 8.L2110d (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2110f · Core line 2110 · no-case  
  Core: Current metadata MAY report availability or \`freshness\` (see \[Freshness metadata\](\#freshness)), or reject an unavailable operation, but MUST NOT make the grant appear broader or semantically different than issued.  
  Missing input (the suite must supply): Suite case for 8.L2110f (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2110g · Core line 2110 · no-case  
  Core: A source declaration change after grant issuance MUST NOT become visible through this endpoint.  
  Missing input (the suite must supply): Suite case for 8.L2110g (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2179a · Core line 2179 · no-case  
  Core: The array has one entry for each instance that the query context authorizes for the stream.  
  Missing input (the suite must supply): Suite case for 8.L2179a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2179b · Core line 2179 · no-case  
  Core: The array lists every such instance, whatever the page contains, including an instance that the server has never collected.  
  Missing input (the suite must supply): Suite case for 8.L2179b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2179c · Core line 2179 · no-case  
  Core: It lists each instance once.  
  Missing input (the suite must supply): Suite case for 8.L2179c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2179d · Core line 2179 · no-case  
  Core: The containing stream identifies the stream, so an entry has no \`stream\` member.  
  Missing input (the suite must supply): Suite case for 8.L2179d (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2183a · Core line 2183 · no-case  
  Core: The instance handle, as on records: the grant's handle for a client token, and the owner's handle for an owner token.  
  Missing input (the suite must supply): Suite case for 8.L2183a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2184a · Core line 2184 · no-case  
  Core: The completion time of the most recent successful collection or source confirmation that could affect records visible under the full authorized scope of the query.  
  Missing input (the suite must supply): Suite case for 8.L2184a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2185a · Core line 2185 · no-case  
  Core: Owner token only.  
  Missing input (the suite must supply): Suite case for 8.L2185a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2187a · Core line 2187 · no-case  
  Core: An operation confined to data outside this scope MUST NOT change the value.  
  Missing input (the suite must supply): Suite case for 8.L2187a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.10-8 · Core line 2187 · no-case  
  Core: When the resource server cannot establish safely which operations are relevant to the scope, the value is null.  
  Missing input (the suite must supply): Suite case for 8.10-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2193a · Core line 2193 · no-case  
  Core: Failure timing. A client-token response MUST NOT carry \`last\_failure\_at\` or any other failure time.  
  Missing input (the suite must supply): Suite case for 8.L2193a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2195a · Core line 2195 · no-case  
  Core: Coarsening. In a client-token response, the resource server MUST truncate each \`last\_success\_at\` value to the granularity that it declares as \`pdpp\_freshness\_granularity\_seconds\` in its \[protected resource metadata\](\#protected-resource-metadata).  
  Missing input (the suite must supply): Suite case for 8.L2195a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.10-5 · Core line 2195 · no-case  
  Core: The granularity MUST be at least 3600 seconds.  
  Missing input (the suite must supply): Suite case for 8.10-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.10-6 · Core line 2195 · no-case  
  Core: The resource server MUST NOT report a truncated value before its interval ends.  
  Missing input (the suite must supply): Suite case for 8.10-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2195d · Core line 2195 · no-case  
  Core: Until then, the entry reports the most recent success in an interval that has ended, or null.  
  Missing input (the suite must supply): Suite case for 8.L2195d (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2195e · Core line 2195 · no-case  
  Core: One granularity applies to every entry in every client-token response.  
  Missing input (the suite must supply): Suite case for 8.L2195e (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2195f · Core line 2195 · no-case  
  Core: Truncation keeps order: a later success never has an earlier value.  
  Missing input (the suite must supply): Suite case for 8.L2195f (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2197a · Core line 2197 · no-case  
  Core: Sync sessions. When it serves the first page of a \`changes\_since\` session, including one that starts from \`beginning\`, the resource server takes a snapshot of the \`freshness\` array.  
  Missing input (the suite must supply): Suite case for 8.L2197a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2197b · Core line 2197 · no-case  
  Core: It carries that exact snapshot through the session's page cursors and repeats it unchanged on every later page of the session.  
  Missing input (the suite must supply): Suite case for 8.L2197b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2212a · Core line 2212 · no-case  
  Core: Returns records from a stream, filtered by the grant and any additional request parameters.  
  Missing input (the suite must supply): Suite case for 8.L2212a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2218a · Core line 2218 · no-case  
  Core: Default 25, max 100.  
  Missing input (the suite must supply): Suite case for 8.L2218a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2218b · Core line 2218 · no-case  
  Core: A request for more than 100 is clamped to 100 and the response carries a non-fatal \`limit\_clamped\` warning (see below), not an error.  
  Missing input (the suite must supply): Suite case for 8.L2218b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2220a · Core line 2220 · no-case  
  Core: \`desc\` (default) or \`asc\`.  
  Missing input (the suite must supply): Suite case for 8.L2220a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2221a · Core line 2221 · no-case  
  Core: Client-token requests MUST reject exact and range forms in v0.1.  
  Missing input (the suite must supply): Suite case for 8.L2221a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2222a · Core line 2222 · no-case  
  Core: Client-token records requests MUST reject \`view\`; clients use explicit \`fields\` or the field projection already frozen into the grant.  
  Missing input (the suite must supply): Suite case for 8.L2222a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2222b · Core line 2222 · no-case  
  Core: Mutually exclusive with \`fields\`.  
  Missing input (the suite must supply): Suite case for 8.L2222b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2223a · Core line 2223 · no-case  
  Core: Every client-token field MUST be in the grant, or the whole read fails with 403 \`field\_not\_granted\`; see \[Effective projection\](\#record-evidence).  
  Missing input (the suite must supply): Suite case for 8.L2223a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2223b · Core line 2223 · no-case  
  Core: For a client token, the RS uses the granted fields requested here together with the grant's \`required\_fields\`, as Section 4 defines.  
  Missing input (the suite must supply): Suite case for 8.L2223b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2223c · Core line 2223 · no-case  
  Core: In v0.1, restricted to top-level field names only.  
  Missing input (the suite must supply): Suite case for 8.L2223c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2223d · Core line 2223 · no-case  
  Core: Mutually exclusive with \`view\`.  
  Missing input (the suite must supply): Suite case for 8.L2223d (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2224a · Core line 2224 · no-case  
  Core: Client-token requests MUST reject this parameter in v0.1.  
  Missing input (the suite must supply): Suite case for 8.L2224a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2225a · Core line 2225 · no-case  
  Core: Client-token requests MUST reject this parameter in v0.1.  
  Missing input (the suite must supply): Suite case for 8.L2225a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2226a · Core line 2226 · no-case  
  Core: Returns the changes since that token under \[Incremental sync\](\#incremental-sync): every record not visible at h0 and visible at h1, and tombstones.  
  Missing input (the suite must supply): Suite case for 8.L2226a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2226b · Core line 2226 · no-case  
  Core: A record visible at both is returned only if its grant-authorized projection changed or the previous session withheld it, or redacted a reference in it, after a deletion.  
  Missing input (the suite must supply): Suite case for 8.L2226b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2226c · Core line 2226 · no-case  
  Core: Returns HTTP 410 Gone with error code \`cursor\_expired\` if the token has expired.  
  Missing input (the suite must supply): Suite case for 8.L2226c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.12-7 · Core line 2228 · no-case  
  Core: Advanced stream-specific query power MUST be declared in stream metadata under \`query\`.  
  Missing input (the suite must supply): Suite case for 8.12-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.12-8 · Core line 2230 · no-case  
  Core: Unknown query parameters and unsupported query shapes MUST be rejected with HTTP 400 and MUST NOT be silently ignored.  
  Missing input (the suite must supply): Suite case for 8.12-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2230b · Core line 2230 · no-case  
  Core: Unknown query parameters and unsupported query shapes MUST be rejected with HTTP 400 and MUST NOT be silently ignored.  
  Missing input (the suite must supply): Suite case for 8.L2230b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2232c · Core line 2232 · no-case  
  Core: A \`limit\` above the maximum is the canonical case: the RS returns the bounded page and a \`limit\_clamped\` warning rather than silently dropping the excess or returning an error.  
  Missing input (the suite must supply): Suite case for 8.L2232c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.12-9 · Core line 2232 · no-case  
  Core: Warnings are not errors and MUST NOT change the HTTP status.  
  Missing input (the suite must supply): Suite case for 8.12-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2234a · Core line 2234 · no-case  
  Core: Client-token requests that contain any exact or range \`filter\[...\]\` parameter MUST be rejected with HTTP 400 \`invalid\_request\` before the RS consults current SourceDeclaration or serving metadata.  
  Missing input (the suite must supply): Suite case for 8.L2234a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2234b · Core line 2234 · no-case  
  Core: This rejection applies regardless of whether the field or operator would otherwise be declared.  
  Missing input (the suite must supply): Suite case for 8.L2234b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2235a · Core line 2235 · no-case  
  Core: Unknown fields, non-scalar fields, and unsupported range shapes return HTTP  
  Missing input (the suite must supply): Suite case for 8.L2235a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2236a · Core line 2236 · no-case  
  Core: Owner subject, source, and connection scope are enforced independently.  
  Missing input (the suite must supply): Suite case for 8.L2236a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2236b · Core line 2236 · no-case  
  Core: An owner token has no client grant field projection.  
  Missing input (the suite must supply): Suite case for 8.L2236b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.12-11 · Core line 2239 · no-case  
  Core: Client-token requests that contain \`expand\[\]\` or \`expand\_limit\[...\]\` MUST be rejected with HTTP 400 \`invalid\_request\` before the RS consults current SourceDeclaration or serving metadata.  
  Missing input (the suite must supply): Suite case for 8.12-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2241a · Core line 2241 · no-case  
  Core: For owner-token current-capability reads, range filters (\`gte\`, \`gt\`, \`lte\`, \`lt\`) apply only to fields declared in \`query.range\_filters\`.  
  Missing input (the suite must supply): Suite case for 8.L2241a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2241b · Core line 2241 · no-case  
  Core: On a \`date\` or \`date-time\` field, they use the validity and comparison rules in \[Time constraint semantics\](\#time-constraint-semantics), and an invalid value returns 400 \`invalid\_request\`.  
  Missing input (the suite must supply): Suite case for 8.L2241b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2243a · Core line 2243 · no-case  
  Core: A relation is structurally present if listed under \`relationships\`, but it is only expandable if declared under \`query.expand\`.  
  Missing input (the suite must supply): Suite case for 8.L2243a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2243b · Core line 2243 · no-case  
  Core: \`expand\_limit\[{relation}\]\` is only valid for declared \`has\_many\` relations.  
  Missing input (the suite must supply): Suite case for 8.L2243b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2243c · Core line 2243 · no-case  
  Core: Expansion joins only related records in the parent record's instance.  
  Missing input (the suite must supply): Suite case for 8.L2243c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2245a · Core line 2245 · no-case  
  Core: Stable sort: Owner-token list reads use the current \`cursor\_field\` when present, followed by \`instance\_id\` and primary key.  
  Missing input (the suite must supply): Suite case for 8.L2245a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2245b · Core line 2245 · no-case  
  Core: Client-token list reads use the grant's frozen \`sort\_field\` when present, followed by \`instance\_id\` and primary key.  
  Missing input (the suite must supply): Suite case for 8.L2245b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2245c · Core line 2245 · no-case  
  Core: Null or absent sort-field values sort after present values.  
  Missing input (the suite must supply): Suite case for 8.L2245c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2245d · Core line 2245 · no-case  
  Core: When the grant has no \`sort\_field\`, client list reads use \`instance\_id\` and canonical key string, in the direction \`order\` selects.  
  Missing input (the suite must supply): Suite case for 8.L2245d (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2245e · Core line 2245 · no-case  
  Core: \`changes\_since\` always uses that key order for records and tombstones.  
  Missing input (the suite must supply): Suite case for 8.L2245e (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2245f · Core line 2245 · no-case  
  Core: It does not reveal when a hidden field changed relative to other updates.  
  Missing input (the suite must supply): Suite case for 8.L2245f (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2245g · Core line 2245 · no-case  
  Core: The RS orders \`sort\_field\` values as the calendar date or exact instant that the value's RFC 3339 form denotes.  
  Missing input (the suite must supply): Suite case for 8.L2245g (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2245h · Core line 2245 · no-case  
  Core: A value that is absent, null, or not valid RFC 3339 sorts after valid values.  
  Missing input (the suite must supply): Suite case for 8.L2245h (exchange); no case asserts this record yet  
NOT VERIFIED · 8.12-32 · Core line 2245 · no-case  
  Core: \`instance\_id\` and canonical key strings compare by Unicode code point.  
  Missing input (the suite must supply): Suite case for 8.12-32 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2247a · Core line 2247 · no-case  
  Core: A page cursor is bound to the query context of the first page: the grant (for an owner token, the subject and effective owner scope), stream, \`fields\`, \`view\`, \`expand\[\]\`, \`expand\_limit\[...\]\`, \`order\`, every \`filter\[...\]\`, and any \`changes\_since\` token.  
  Missing input (the suite must supply): Suite case for 8.L2247a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2247b · Core line 2247 · no-case  
  Core: The selected \`PDPP-Version\` contract is also part of that context.  
  Missing input (the suite must supply): Suite case for 8.L2247b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2247e · Core line 2247 · no-case  
  Core: Resource servers MUST reject a page cursor used with a different context as \`invalid\_cursor\`.  
  Missing input (the suite must supply): Suite case for 8.L2247e (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2249a · Core line 2249 · no-case  
  Core: The resource server returns records within the grant's authorized field projection, and tombstones under the rules in \[Incremental sync\](\#incremental-sync).  
  Missing input (the suite must supply): Suite case for 8.L2249a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2251a · Core line 2251 · no-case  
  Core: A \`changes\_since\` session returns every record not visible at h0 and visible at h1 (the horizons defined in \[Incremental sync\](\#incremental-sync)).  
  Missing input (the suite must supply): Suite case for 8.L2251a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.12-14 · Core line 2251 · no-case  
  Core: For a record visible at both horizons, eligibility MUST be computed on the grant-authorized projection, not on the unprojected record.  
  Missing input (the suite must supply): Suite case for 8.12-14 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2251c · Core line 2251 · no-case  
  Core: For an owner session, the projection is the session's effective \`fields\` or resolved \`view\` projection.  
  Missing input (the suite must supply): Suite case for 8.L2251c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2251d · Core line 2251 · no-case  
  Core: Except where this specification requires the next session to return a record after a deletion during the previous session, returning such a record when its authorized projection is unchanged is a protocol violation because it leaks that hidden fields changed.  
  Missing input (the suite must supply): Suite case for 8.L2251d (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2253a · Core line 2253 · no-case  
  Core: A \`changes\_since\` token is bound to the grant (for an owner token, the subject and effective owner scope) and to the query context that produced it, excluding the input \`changes\_since\` value itself.  
  Missing input (the suite must supply): Suite case for 8.L2253a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2253b · Core line 2253 · no-case  
  Core: For an owner session that uses \`view\`, the binding includes the resolved field set; when the view resolves to a different field set, the resource server rejects the token and the client starts a new \`beginning\` session.  
  Missing input (the suite must supply): Suite case for 8.L2253b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2253c · Core line 2253 · no-case  
  Core: The resource server MUST reject a token used under another grant, subject, scope, or query context as \`invalid\_cursor\`.  
  Missing input (the suite must supply): Suite case for 8.L2253c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2255a · Core line 2255 · no-case  
  Core: If a \`changes\_since\` response is paginated, all pages in that session MUST be anchored to the same session horizon selected on the first page.  
  Missing input (the suite must supply): Suite case for 8.L2255a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2255b · Core line 2255 · no-case  
  Core: New writes arriving after page 1 MUST NOT appear in later pages of that same session; they surface in the next session via the terminal-page \`next\_changes\_since\`.  
  Missing input (the suite must supply): Suite case for 8.L2255b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.12-17 · Core line 2255 · no-case  
  Core: Deletion is the exception: the resource server MUST NOT serve a record on a later page if the record was deleted after page 1.  
  Missing input (the suite must supply): Suite case for 8.12-17 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2255d · Core line 2255 · no-case  
  Core: The next session under the same still-authorized grant or owner scope and query context treats the withheld record as changed, even if its projection did not change.  
  Missing input (the suite must supply): Suite case for 8.L2255d (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2255e · Core line 2255 · no-case  
  Core: That session emits its tombstone, or its current state if the record was reinserted.  
  Missing input (the suite must supply): Suite case for 8.L2255e (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2255f · Core line 2255 · no-case  
  Core: An ordinary edit after page 1 does not override the horizon; the next session applies it.  
  Missing input (the suite must supply): Suite case for 8.L2255f (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2257a · Core line 2257 · no-case  
  Core: Invalid owner filter: An owner-token current-capability filter on an unknown, non-scalar, or unsupported field/operator returns HTTP 400 \`invalid\_request\` or \`unknown\_field\`, as applicable.  
  Missing input (the suite must supply): Suite case for 8.L2257a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2259a · Core line 2259 · no-case  
  Core: Expansion: A client-token expansion request is rejected with 400 \`invalid\_request\` before declaration lookup.  
  Missing input (the suite must supply): Suite case for 8.L2259a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2259b · Core line 2259 · no-case  
  Core: For an owner-token current-capability read, requesting an undeclared relation returns 400 \`invalid\_expand\`.  
  Missing input (the suite must supply): Suite case for 8.L2259b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2259c · Core line 2259 · no-case  
  Core: Expansion never widens the current owner read scope.  
  Missing input (the suite must supply): Suite case for 8.L2259c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.12-27 · Core line 2261 · no-case  
  Core: A \`changes\_since\` request with \`expand\[\]\` or \`expand\_limit\[...\]\` is rejected with 400 \`invalid\_request\` for every token kind.  
  Missing input (the suite must supply): Suite case for 8.12-27 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.12-19 · Core line 2292 · no-case  
  Core: The terminal page of a \`changes\_since\` request (i.e., \`has\_more: false\`) MUST include \`next\_changes\_since\`.  
  Missing input (the suite must supply): Suite case for 8.12-19 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2334a · Core line 2334 · no-case  
  Core: Returns a single record by primary key.  
  Missing input (the suite must supply): Suite case for 8.L2334a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2334b · Core line 2334 · no-case  
  Core: The \`{id}\` path parameter is the percent-encoded canonical key string.  
  Missing input (the suite must supply): Suite case for 8.L2334b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2334c · Core line 2334 · no-case  
  Core: Owner-token current-capability reads support \`expand\[\]\`; client-token requests reject it in v0.1 before declaration lookup.  
  Missing input (the suite must supply): Suite case for 8.L2334c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2336a · Core line 2336 · no-case  
  Core: The \`instance\_id\` query parameter selects the record's instance.  
  Missing input (the suite must supply): Suite case for 8.L2336a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.13-2 · Core line 2336 · no-case  
  Core: It is REQUIRED when the query context covers more than one instance of the stream.  
  Missing input (the suite must supply): Suite case for 8.13-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2336d · Core line 2336 · no-case  
  Core: The requirement depends only on the query context, not on whether two instances hold the key.  
  Missing input (the suite must supply): Suite case for 8.L2336d (exchange); no case asserts this record yet  
NOT VERIFIED · 8.13-3 · Core line 2336 · no-case  
  Core: The resource server MUST reject a missing required \`instance\_id\` with 400 \`invalid\_request\` before it looks up the record.  
  Missing input (the suite must supply): Suite case for 8.13-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.13-6 · Core line 2336 · no-case  
  Core: It returns 404 \`not\_found\` for an \`instance\_id\` that the query context does not cover.  
  Missing input (the suite must supply): Suite case for 8.13-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.14-3 · Core line 2345 · no-case  
  Core: Permanently removes a record from the stream.  
  Missing input (the suite must supply): Suite case for 8.14-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.14-1 · Core line 2345 · no-case  
  Core: Returns 204 No Content on success.  
  Missing input (the suite must supply): Suite case for 8.14-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2345c · Core line 2345 · no-case  
  Core: The \`instance\_id\` query parameter follows the rule for a single-record read.  
  Missing input (the suite must supply): Suite case for 8.L2345c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.15-1 · Core line 2354 · no-case  
  Core: The \`instance\_id\` query parameter selects the blob's instance and is REQUIRED on every blob request.  
  Missing input (the suite must supply): Suite case for 8.15-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.15-2 · Core line 2354 · no-case  
  Core: The resource server MUST reject a blob request without it with 400 \`invalid\_request\`.  
  Missing input (the suite must supply): Suite case for 8.15-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.15-3 · Core line 2354 · no-case  
  Core: The \`fetch\_url\` that the resource server injects MUST include \`instance\_id\`.  
  Missing input (the suite must supply): Suite case for 8.15-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.15-4 · Core line 2356 · no-case  
  Core: The resource server MUST NOT serve a blob unless a record that the requesting token is currently authorized to read references it.  
  Missing input (the suite must supply): Suite case for 8.15-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2356b · Core line 2356 · no-case  
  Core: It evaluates this on each request.  
  Missing input (the suite must supply): Suite case for 8.L2356b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2358a · Core line 2358 · no-case  
  Core: The grant lists the selected instance for a stream in which a record of that instance references this \`blob\_id\`.  
  Missing input (the suite must supply): Suite case for 8.L2358a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2359a · Core line 2359 · no-case  
  Core: The referencing record passes all grant filters.  
  Missing input (the suite must supply): Suite case for 8.L2359a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2360a · Core line 2360 · no-case  
  Core: The \`blob\_ref\` field is included in the grant's authorized field projection.  
  Missing input (the suite must supply): Suite case for 8.L2360a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2362a · Core line 2362 · no-case  
  Core: For an owner token authorized for blob fetch, the RS applies its subject, source, connection, and operation scope and verifies that a record of the selected instance, readable under that scope, references the blob.  
  Missing input (the suite must supply): Suite case for 8.L2362a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2364a · Core line 2364 · no-case  
  Core: A \`blob\_id\` alone does not grant access.  
  Missing input (the suite must supply): Suite case for 8.L2364a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2364b · Core line 2364 · no-case  
  Core: When no such record exists, the RS returns 404 \`blob\_not\_found\`, the same response as for an unknown or stale \`blob\_id\`.  
  Missing input (the suite must supply): Suite case for 8.L2364b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2367a · Core line 2367 · no-case  
  Core: \`Content-Type\` (IANA media type)  
  Missing input (the suite must supply): Suite case for 8.L2367a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2368a · Core line 2368 · no-case  
  Core: \`Content-Length\` if known  
  Missing input (the suite must supply): Suite case for 8.L2368a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2369a · Core line 2369 · no-case  
  Core: \`Cache-Control: private, no-store\`  
  Missing input (the suite must supply): Suite case for 8.L2369a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2370a · Core line 2370 · no-case  
  Core: \`Accept-Ranges: bytes\` if range requests are supported  
  Missing input (the suite must supply): Suite case for 8.L2370a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2373a · Core line 2373 · no-case  
  Core: \`Location\` header pointing to a signed URL  
  Missing input (the suite must supply): Suite case for 8.L2373a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2374a · Core line 2374 · no-case  
  Core: \`Cache-Control: no-store\`  
  Missing input (the suite must supply): Suite case for 8.L2374a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.15-7 · Core line 2376 · no-case  
  Core: The signed URL MUST expire no later than the positive-status cache expiry.  
  Missing input (the suite must supply): Suite case for 8.15-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.15-8 · Core line 2376 · no-case  
  Core: If no result was cached, it MUST expire no later than 60 seconds after the RS sent the introspection request that validated the token.  
  Missing input (the suite must supply): Suite case for 8.15-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.15-9 · Core line 2376 · no-case  
  Core: It MUST also expire no later than the access token or grant expiration when present.  
  Missing input (the suite must supply): Suite case for 8.15-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2380a · Core line 2380 · no-case  
  Core: \`HEAD\` is supported for size checks.  
  Missing input (the suite must supply): Suite case for 8.L2380a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2384a · Core line 2384 · no-case  
  Core: Every 4xx or 5xx response whose HTTP semantics permit a body returns a structured error.  
  Missing input (the suite must supply): Suite case for 8.L2384a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2384b · Core line 2384 · no-case  
  Core: A \`HEAD\` response carries no body and reports failure through its status and headers.  
  Missing input (the suite must supply): Suite case for 8.L2384b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.16-8 · Core line 2413 · no-case  
  Core: Page cursor or \`changes\_since\` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.  
  Missing input (the suite must supply): Suite case for 8.16-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2414a · Core line 2414 · no-case  
  Core: Malformed request parameter, mutually exclusive parameters, or a malformed \`PDPP-Version\` field.  
  Missing input (the suite must supply): Suite case for 8.L2414a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2415a · Core line 2415 · no-case  
  Core: Relation is not declared as expandable.  
  Missing input (the suite must supply): Suite case for 8.L2415a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2416a · Core line 2416 · no-case  
  Core: Owner-token current-capability read requests a field absent from the current stream schema.  
  Missing input (the suite must supply): Suite case for 8.L2416a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2416b · Core line 2416 · no-case  
  Core: Never use this code to classify a client field outside its grant.  
  Missing input (the suite must supply): Suite case for 8.L2416b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2417a · Core line 2417 · no-case  
  Core: A syntactically valid \`PDPP-Version\` identifies an unsupported HTTP contract, or the resolved grant uses an unsupported grant schema.  
  Missing input (the suite must supply): Suite case for 8.L2417a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2417b · Core line 2417 · no-case  
  Core: For an HTTP-contract rejection, \`param\` is \`PDPP-Version\`.  
  Missing input (the suite must supply): Suite case for 8.L2417b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2417c · Core line 2417 · no-case  
  Core: This code does not authorize fallback to another contract or reinterpretation of the grant.  
  Missing input (the suite must supply): Suite case for 8.L2417c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2418a · Core line 2418 · no-case  
  Core: Missing, invalid, or inactive access token.  
  Missing input (the suite must supply): Suite case for 8.L2418a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2419a · Core line 2419 · no-case  
  Core: Persisted authorization state does not match a supported shape.  
  Missing input (the suite must supply): Suite case for 8.L2419a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2420a · Core line 2420 · no-case  
  Core: A well-formed client \`fields\` request includes names outside the grant.  
  Missing input (the suite must supply): Suite case for 8.L2420a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2420b · Core line 2420 · no-case  
  Core: Reject the whole read before schema or data lookup; \`param\` is \`fields\`, and \`message\` names exactly the requested fields absent from the grant.  
  Missing input (the suite must supply): Suite case for 8.L2420b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2421a · Core line 2421 · no-case  
  Core: Expansion requests a stream not in the grant.  
  Missing input (the suite must supply): Suite case for 8.L2421a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2422a · Core line 2422 · no-case  
  Core: Stream not in grant.  
  Missing input (the suite must supply): Suite case for 8.L2422a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2423a · Core line 2423 · no-case  
  Core: Request filters exceed the grant's frozen \`time\_constraint\`.  
  Missing input (the suite must supply): Suite case for 8.L2423a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2424a · Core line 2424 · no-case  
  Core: Token is inactive because its grant has expired, and authenticated context establishes this cause.  
  Missing input (the suite must supply): Suite case for 8.L2424a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2425a · Core line 2425 · no-case  
  Core: Token is inactive because its grant has been revoked, and authenticated context establishes this cause.  
  Missing input (the suite must supply): Suite case for 8.L2425a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2426a · Core line 2426 · no-case  
  Core: Resolved grant is malformed or cannot be served without changing its authorization meaning.  
  Missing input (the suite must supply): Suite case for 8.L2426a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2427a · Core line 2427 · no-case  
  Core: The RS cannot safely serve the authorized projection and will not add unauthorized fields.  
  Missing input (the suite must supply): Suite case for 8.L2427a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2428a · Core line 2428 · no-case  
  Core: \`blob\_id\` is unknown or stale, or no record the token may read references it.  
  Missing input (the suite must supply): Suite case for 8.L2428a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2429a · Core line 2429 · no-case  
  Core: Stream, instance, or record not found.  
  Missing input (the suite must supply): Suite case for 8.L2429a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2430a · Core line 2430 · no-case  
  Core: \`changes\_since\` token is too old; start again from \`beginning\`.  
  Missing input (the suite must supply): Suite case for 8.L2430a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2431a · Core line 2431 · no-case  
  Core: Too many requests.  
  Missing input (the suite must supply): Suite case for 8.L2431a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2431b · Core line 2431 · no-case  
  Core: Includes \`Retry-After\` header.  
  Missing input (the suite must supply): Suite case for 8.L2431b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2432a · Core line 2432 · no-case  
  Core: Internal server error.  
  Missing input (the suite must supply): Suite case for 8.L2432a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.16-7 · Core line 2434 · no-case  
  Core: Every inactive access token produces HTTP 401 with \`WWW-Authenticate: Bearer error="invalid\_token"\`.  
  Missing input (the suite must supply): Suite case for 8.16-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2434b · Core line 2434 · no-case  
  Core: The structured error code is \`authentication\_error\`.  
  Missing input (the suite must supply): Suite case for 8.L2434b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-1 · Core line 2438 · no-case  
  Core: An RS claiming conformance to this specification MUST support \`0.1\` at its advertised \`pdpp\_core\_query\_base\`.  
  Missing input (the suite must supply): Suite case for 8.17-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-4 · Core line 2442 · no-case  
  Core: A receiver MUST compare identifiers exactly after HTTP field parsing has removed surrounding whitespace.  
  Missing input (the suite must supply): Suite case for 8.17-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-5 · Core line 2442 · no-case  
  Core: A receiver MUST NOT parse the value as a number, a semantic-version range, or a date.  
  Missing input (the suite must supply): Suite case for 8.17-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2442e · Core line 2442 · no-case  
  Core: A quoted string, an empty value, a comma-separated list, or duplicate \`PDPP-Version\` field lines is invalid.  
  Missing input (the suite must supply): Suite case for 8.L2442e (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2482a · Core line 2482 · no-case  
  Core: If the field is absent, an RS implementing this contract MUST select \`0.1\`.  
  Missing input (the suite must supply): Suite case for 8.L2482a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-8 · Core line 2482 · no-case  
  Core: It MUST NOT change that selection merely because a later document or another HTTP contract becomes available.  
  Missing input (the suite must supply): Suite case for 8.17-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2482c · Core line 2482 · no-case  
  Core: If the field is present and syntactically valid, the RS MUST either select that exact supported identifier or reject the request with HTTP 400 and error code \`unsupported\_version\`.  
  Missing input (the suite must supply): Suite case for 8.L2482c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-9 · Core line 2482 · no-case  
  Core: It MUST NOT substitute another identifier or retry the operation internally under another contract.  
  Missing input (the suite must supply): Suite case for 8.17-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2482e · Core line 2482 · no-case  
  Core: The values \`0.1.0\`, \`v0.1\`, and \`2026-04-06\` are not aliases for \`0.1\`.  
  Missing input (the suite must supply): Suite case for 8.L2482e (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-10 · Core line 2484 · no-case  
  Core: When version validation finds an invalid field, the RS MUST reject the request with HTTP 400 and error code \`invalid\_request\`.  
  Missing input (the suite must supply): Suite case for 8.17-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-11 · Core line 2484 · no-case  
  Core: For a version-field error, the structured error's \`param\` MUST be \`PDPP-Version\`.  
  Missing input (the suite must supply): Suite case for 8.17-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2484c · Core line 2484 · no-case  
  Core: No request with an invalid or unsupported version may disclose protected data or perform the requested operation.  
  Missing input (the suite must supply): Suite case for 8.L2484c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-12 · Core line 2486 · no-case  
  Core: After selecting a contract, the RS MUST include exactly one \`PDPP-Version\` response field containing the selected identifier on every response it generates for that operation, including errors, \`HEAD\` responses, and blob redirects.  
  Missing input (the suite must supply): Suite case for 8.17-12 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-13 · Core line 2486 · no-case  
  Core: When version validation fails without selecting a contract, the RS MUST omit that response field.  
  Missing input (the suite must supply): Suite case for 8.17-13 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-14 · Core line 2486 · no-case  
  Core: It MUST NOT echo an unsupported requested identifier as though it had been selected.  
  Missing input (the suite must supply): Suite case for 8.17-14 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-17 · Core line 2490 · no-case  
  Core: An RS MUST apply the selected contract without widening or reinterpreting the resolved authorization context.  
  Missing input (the suite must supply): Suite case for 8.17-17 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-18 · Core line 2492 · no-case  
  Core: An RS MUST reject use under another contract with HTTP 400 and error code \`invalid\_cursor\`.  
  Missing input (the suite must supply): Suite case for 8.17-18 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-20 · Core line 2494 · no-case  
  Core: If a response is reusable by an HTTP cache and its representation depends on \`PDPP-Version\`, the RS MUST include \`PDPP-Version\` in \`Vary\`, or use \`Vary: \*\`.  
  Missing input (the suite must supply): Suite case for 8.17-20 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.17-21 · Core line 2494 · no-case  
  Core: A deployment supporting browser cross-origin clients MUST permit \`PDPP-Version\` on its authorized cross-origin Core requests and expose \`PDPP-Version\` to those clients, without broadening which origins or credentials it authorizes.  
  Missing input (the suite must supply): Suite case for 8.17-21 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2498c · Core line 2498 · no-case  
  Core: An incompatible HTTP contract MUST have a distinct identifier and MUST NOT be served as \`0.1\`.  
  Missing input (the suite must supply): Suite case for 8.L2498c (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2500a · Core line 2500 · no-case  
  Core: Every response includes a \`Request-Id\` header for debugging.  
  Missing input (the suite must supply): Suite case for 8.L2500a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-2c · Core line 2580 · no-case  
  Core: Uses Section 4's canonical key representation, never percent-decodes JSON key values, and decodes an HTTP path key exactly once before comparison.  
  Missing input (the suite must supply): Suite case for RS-2c (exchange); no case asserts this record yet  
NOT VERIFIED · RS-3a · Core line 2581 · no-case  
  Core: In a separated deployment, resolves access tokens through authenticated RFC 7662 introspection, enforces only from that response, and makes no second AS lookup while handling the request.  
  Missing input (the suite must supply): Suite case for RS-3a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-3b · Core line 2581 · no-case  
  Core: A co-located deployment may use a local equivalent.  
  Missing input (the suite must supply): Suite case for RS-3b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-3c · Core line 2581 · no-case  
  Core: Caches positive results for no more than 60 seconds and never past \`exp\` when present.  
  Missing input (the suite must supply): Suite case for RS-3c (exchange); no case asserts this record yet  
NOT VERIFIED · RS-4 · Core line 2582 · no-case  
  Core: Distinguishes owner tokens from client tokens via \`pdpp\_token\_kind\`, and authorizes Core operations only for those two kinds, each under its own rules.  
  Missing input (the suite must supply): Suite case for RS-4 (exchange); no case asserts this record yet  
NOT VERIFIED · RS-5a · Core line 2583 · no-case  
  Core: For owner tokens, computes the effective filter as the permitted owner request filter alone (there is no grant filter).  
  Missing input (the suite must supply): Suite case for RS-5a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-7a · Core line 2585 · no-case  
  Core: Supports incremental sync via \`changes\_since\` on every stream, starting from \`beginning\`, with tombstone entries and HTTP 410 with error code \`cursor\_expired\` on cursor expiry.  
  Missing input (the suite must supply): Suite case for RS-7a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-7c · Core line 2585 · no-case  
  Core: The projection is the grant-authorized projection for a client token, and the session's effective \`fields\` or resolved \`view\` projection for an owner token.  
  Missing input (the suite must supply): Suite case for RS-7c (exchange); no case asserts this record yet  
NOT VERIFIED · RS-11b · Core line 2590 · no-case  
  Core: Binds cursors and synchronization tokens to the selected contract and preserves all grant and profile enforcement independently of it.  
  Missing input (the suite must supply): Suite case for RS-11b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-12a · Core line 2591 · no-case  
  Core: Scopes owner token access to a single subject's data store; derives \`subject\_id\` from introspection response.  
  Missing input (the suite must supply): Suite case for RS-12a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-14 · Core line 2593 · no-case  
  Core: For owner-token stream-metadata reads, returns the full current stream metadata within the owner's subject/source/connection scope, including current query, view, and relationship capabilities.  
  Missing input (the suite must supply): Suite case for RS-14 (exchange); no case asserts this record yet  
NOT VERIFIED · RS-15b · Core line 2594 · no-case  
  Core: MUST NOT include current view, relationship, filter, expansion, or aggregation capability unless that capability is explicitly part of a future frozen grant vocabulary, and MUST NOT surface a source-declaration change made after grant issuance.  
  Missing input (the suite must supply): Suite case for RS-15b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-16b · Core line 2595 · no-case  
  Core: Also carries \`pdpp\_freshness\_granularity\_seconds\` when it attaches \`freshness\` to client-token responses.  
  Missing input (the suite must supply): Suite case for RS-16b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-16c · Core line 2595 · no-case  
  Core: Returns a \`WWW-Authenticate: Bearer\` challenge on 401 per RFC 6750 Section 3, carrying the RFC 9728 \`resource\_metadata\` parameter.  
  Missing input (the suite must supply): Suite case for RS-16c (exchange); no case asserts this record yet  
NOT VERIFIED · RS-17 · Core line 2596 · no-case  
  Core: Does not interpret an unrecognized stream semantic as \`append\_only\` or \`mutable\_state\`, or an unrecognized grant \`source.kind\` as a known provenance class.  
  Missing input (the suite must supply): Suite case for RS-17 (exchange); no case asserts this record yet  
NOT VERIFIED · RS-18b · Core line 2597 · no-case  
  Core: Otherwise returns 404 \`blob\_not\_found\`.  
  Missing input (the suite must supply): Suite case for RS-18b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-18c · Core line 2597 · no-case  
  Core: Gives a redirect's signed URL an expiry no later than the positive-status cache expiry, or, when no result was cached, 60 seconds after the RS sent the introspection request that validated the token.  
  Missing input (the suite must supply): Suite case for RS-18c (exchange); no case asserts this record yet  
NOT VERIFIED · RS-18d · Core line 2597 · no-case  
  Core: The expiry is also no later than the token or grant expiration when present.  
  Missing input (the suite must supply): Suite case for RS-18d (exchange); no case asserts this record yet  
NOT VERIFIED · RS-18e · Core line 2597 · no-case  
  Core: A delayed response never restarts this deadline.  
  Missing input (the suite must supply): Suite case for RS-18e (exchange); no case asserts this record yet  
NOT VERIFIED · RS-20a · Core line 2599 · no-case  
  Core: Emits a tombstone for each record visible at the previous horizon and not visible at the new one, and for no other record.  
  Missing input (the suite must supply): Suite case for RS-20a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-20b · Core line 2599 · no-case  
  Core: Retains the state needed to determine visibility at every unexpired horizon, and otherwise fails the session with 410 \`cursor\_expired\`.  
  Missing input (the suite must supply): Suite case for RS-20b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-21c · Core line 2600 · no-case  
  Core: Issues tokens and page cursors that reveal no readable position, time, or field value, and whose equality or ordering signals no change outside the grant or owner scope.  
  Missing input (the suite must supply): Suite case for RS-21c (exchange); no case asserts this record yet  
NOT VERIFIED · RS-22b · Core line 2601 · no-case  
  Core: Validates values itself under RFC 3339, including its leap-second rule.  
  Missing input (the suite must supply): Suite case for RS-22b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-22d · Core line 2601 · no-case  
  Core: Applies the same rules to owner-token range filters on \`date\` and \`date-time\` fields, using the declared format.  
  Missing input (the suite must supply): Suite case for RS-22d (exchange); no case asserts this record yet  
NOT VERIFIED · RS-23b · Core line 2602 · no-case  
  Core: Serves each \`resource\_ref\` in the resolved or redacted form according to the token-kind, source, and sync-horizon rules in Section 4.  
  Missing input (the suite must supply): Suite case for RS-23b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-23c · Core line 2602 · no-case  
  Core: In the next session, returns each referring record that the previous session served with a reference redacted after a target deletion, as Section 4 requires.  
  Missing input (the suite must supply): Suite case for RS-23c (exchange); no case asserts this record yet  
NOT VERIFIED · RS-23d · Core line 2602 · no-case  
  Core: Identifies records within a stream by instance and canonical key in sync, removals, cursors, and single-record reads.  
  Missing input (the suite must supply): Suite case for RS-23d (exchange); no case asserts this record yet  
NOT VERIFIED · RS-23f · Core line 2602 · no-case  
  Core: Rejects a missing one with 400 \`invalid\_request\`.  
  Missing input (the suite must supply): Suite case for RS-23f (exchange); no case asserts this record yet  
NOT VERIFIED · RS-24a · Core line 2603 · no-case  
  Core: In a separated deployment, resolves every handle through \`pdpp\_instance\_bindings\`.  
  Missing input (the suite must supply): Suite case for RS-24a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-24b · Core line 2603 · no-case  
  Core: Fails a client request with 403 \`grant\_invalid\` when a handle the request needs has no binding or names no stored instance.  
  Missing input (the suite must supply): Suite case for RS-24b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-24c · Core line 2603 · no-case  
  Core: Treats an owner instance without a binding as outside the owner scope.  
  Missing input (the suite must supply): Suite case for RS-24c (exchange); no case asserts this record yet  
NOT VERIFIED · RS-25a · Core line 2604 · no-case  
  Core: When it attaches \`freshness\`, lists exactly one entry for each instance that the query context authorizes for the stream, whatever the page contains.  
  Missing input (the suite must supply): Suite case for RS-25a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-25b · Core line 2604 · no-case  
  Core: Computes \`last\_success\_at\` over the full authorized scope of the query, counts only successful operations as Section 8 defines them, and reports null when it cannot establish relevance safely.  
  Missing input (the suite must supply): Suite case for RS-25b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-25c · Core line 2604 · no-case  
  Core: In a client-token response, carries no failure time, truncates each value to its declared granularity of at least 3600 seconds, and reports no value before its interval ends.  
  Missing input (the suite must supply): Suite case for RS-25c (exchange); no case asserts this record yet  
NOT VERIFIED · RS-25d · Core line 2604 · no-case  
  Core: Takes a snapshot of the array on the first page of a \`changes\_since\` session and repeats that exact snapshot on every later page.  
  Missing input (the suite must supply): Suite case for RS-25d (exchange); no case asserts this record yet  
NOT VERIFIED · RS-25e · Core line 2604 · no-case  
  Core: Reports no staleness verdict.  
  Missing input (the suite must supply): Suite case for RS-25e (exchange); no case asserts this record yet  
NOT VERIFIED · RS-26b · Core line 2605 · no-case  
  Core: Refuses a read it cannot serve that way with 403 \`disclosure\_unavailable\`.  
  Missing input (the suite must supply): Suite case for RS-26b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-27a · Core line 2606 · no-case  
  Core: Enforces the resolved grant independently of provider action permission, as \[Existing permissions and action results\](\#existing-permissions) defines.  
  Missing input (the suite must supply): Suite case for RS-27a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-27b · Core line 2606 · no-case  
  Core: Never treats a data grant as action permission or lets a broad read scope widen a grant, and discloses existing data in an action response only under the applicable data grant.  
  Missing input (the suite must supply): Suite case for RS-27b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-28a · Core line 2607 · no-case  
  Core: Delivers an \`evidence\` item only when it implements the item's type, the proof is valid over the served values and authenticates the attester, the item's record binding verifies for the caller, and the item does not widen the disclosure.  
  Missing input (the suite must supply): Suite case for RS-28a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-28b · Core line 2607 · no-case  
  Core: Decides per record whether to deliver an item only when that decision is independent of hidden data.  
  Missing input (the suite must supply): Suite case for RS-28b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-28c · Core line 2607 · no-case  
  Core: Adds no member to an item, delivers no item with an unresolved local reference, never passes an unchecked item through, and marks no item as verified or unverified.  
  Missing input (the suite must supply): Suite case for RS-28c (exchange); no case asserts this record yet  
NOT VERIFIED · RS-28d · Core line 2607 · no-case  
  Core: Sends no evidence on a tombstone, and does not return a record in a \`changes\_since\` session only because its evidence changed.  
  Missing input (the suite must supply): Suite case for RS-28d (exchange); no case asserts this record yet  
NOT VERIFIED · RS-28e · Core line 2607 · no-case  
  Core: Delivers evidence on owner-token reads only for types whose profile supports them.  
  Missing input (the suite must supply): Suite case for RS-28e (exchange); no case asserts this record yet  
NOT VERIFIED · RS-29a · Core line 2608 · no-case  
  Core: Never treats \`processing\_permissions\` or a processing credential as read authority.  
  Missing input (the suite must supply): Suite case for RS-29a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-29b · Core line 2608 · signed-statement  
  Core: Its operator does not use owner data it holds in the RS role for AI training, except under a training grant issued to it as a client.  
  Missing input (the target must supply): Signed statement for RS-29b  
NOT VERIFIED · RS-30a · Core line 2609 · no-case  
  Core: Validates each StreamGrant's explicit \`required\_fields\` and its containment in \`fields\` before disclosure.  
  Missing input (the suite must supply): Suite case for RS-30a (exchange); no case asserts this record yet  
NOT VERIFIED · RS-30b · Core line 2609 · no-case  
  Core: Rejects missing or malformed context with 403 \`grant\_invalid\`.  
  Missing input (the suite must supply): Suite case for RS-30b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-30d · Core line 2609 · no-case  
  Core: Preserves tombstone shape and existing sync eligibility rules.  
  Missing input (the suite must supply): Suite case for RS-30d (exchange); no case asserts this record yet  
NOT VERIFIED · RS-31b · Core line 2610 · no-case  
  Core: The error names only the ungranted names.  
  Missing input (the suite must supply): Suite case for RS-31b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-32b · Core line 2611 · no-case  
  Core: It performs no source-schema or record-data lookup before rejection.  
  Missing input (the suite must supply): Suite case for RS-32b (exchange); no case asserts this record yet  
NOT VERIFIED · RS-33b · Core line 2612 · no-case  
  Core: When the grant includes the field, it uses the frozen \`sort\_field\`.  
  Missing input (the suite must supply): Suite case for RS-33b (exchange); no case asserts this record yet  
NOT VERIFIED · D1a-7 · Core line 2686 · no-case  
  Core: It authorizes neither a read nor a signed blob URL.  
  Missing input (the suite must supply): Suite case for D1a-7 (exchange); no case asserts this record yet  
NOT VERIFIED · O6-1 · Core line 2703 · no-case  
  Core: The rule does not reject the read merely because another client previously read the data.  
  Missing input (the suite must supply): Suite case for O6-1 (exchange); no case asserts this record yet  
NOT VERIFIED · O6-2 · Core line 2703 · no-case  
  Core: The RS never accepts client A's transferred token as B's grant.  
  Missing input (the suite must supply): Suite case for O6-2 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-1 · Core line 2730 · no-case  
  Core: For separated AS/RS deployments, the RS MUST authenticate to the AS introspection endpoint (RFC 7662) and enforce only from its response.  
  Missing input (the suite must supply): Suite case for S10-token-security-1 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-2 · Core line 2730 · no-case  
  Core: It MUST NOT make a second AS lookup while handling the request.  
  Missing input (the suite must supply): Suite case for S10-token-security-2 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-4 · Core line 2732 · no-case  
  Core: Positive introspection results MUST NOT be cached for more than 60 seconds, and never past \`exp\` when present.  
  Missing input (the suite must supply): Suite case for S10-token-security-4 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-5 · Core line 2732 · no-case  
  Core: The RS MUST NOT use a result after that lifetime ends, cached or not.  
  Missing input (the suite must supply): Suite case for S10-token-security-5 (exchange); no case asserts this record yet  
NOT VERIFIED · S12-extensions-1 · Core line 2896 · no-case  
  Core: Implementations MUST NOT change the meaning of Core-granted access via extensions: a grant issued under this specification authorizes exactly what Sections 6, 7, and 8 define, including any processing permission it carries, regardless of what additional capabilities a deployment offers.  
  Missing input (the suite must supply): Suite case for S12-extensions-1 (exchange); no case asserts this record yet  
NOT VERIFIED · S12-extensions-2 · Core line 2896 · no-case  
  Core: Optional capabilities MUST be discoverable via declared metadata rather than assumed to be present.  
  Missing input (the suite must supply): Suite case for S12-extensions-2 (exchange); no case asserts this record yet  

authorization-server: pass 0, fail 27, not applicable 0, not verified 683, attested 0  
FAIL · AS-1 · Core line 2514 · AS-1/authorization-family-rar-envelope  
  Core: Accepts selection requests using the RFC 9396 \`authorization\_details\` envelope with \`type: "https://pdpp.dev/data-access"\`.  
  Detail: Unexpected PAR decisions. Valid accepted: false. Invalid classified: false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false. Invalid classified: false. (source: OAuth pushed authorization requests)  
FAIL · AS-2a · Core line 2515 · AS-2a/authorization-family-public-capabilities@AS-2a  
  Core: Validates public request structure and owner-independent capabilities, rejecting public invalidity with \`invalid\_authorization\_details\`.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-2b · Core line 2515 · AS-2a/authorization-family-public-capabilities@AS-2b  
  Core: Resolves selections against one retained SourceDeclaration snapshot.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-2c · Core line 2515 · AS-2a/authorization-family-public-capabilities@AS-2c  
  Core: Treats an otherwise valid selection that is infeasible under privately accepted capabilities as owner-dependent eligibility, only within authenticated review.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-2d · Core line 2515 · AS-2a/authorization-family-public-capabilities@AS-2d  
  Core: There, omits an optional unapproved stream or refuses under the required-stream/minimum rules with indistinguishable \`access\_denied\`, without client-visible private diagnostics, as \[Authorization privacy boundary\](\#authorization-privacy) requires.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-5a · Core line 2518 · AS-5a/authorization-family-one-selection-form@AS-5a  
  Core: Produces a binding-neutral Source validation failure when a Core \`data-access\` detail contains both or neither of \`streams\` and \`selection\_preset\`.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-5b · Core line 2518 · AS-5a/authorization-family-one-selection-form@AS-5b  
  Core: The OAuth/RAR binding maps it to RFC 9396 \`invalid\_authorization\_details\`.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-5c · Core line 2518 · AS-5a/authorization-family-one-selection-form@AS-5c  
  Core: Rejects a request in which any authorization-details object has an unsupported type or is invalid under its type's definition (Section 6).  
  Detail: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false. Invalid classified: false, false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-6a · Core line 2519 · AS-6a/authorization-family-extension-purpose@AS-6a  
  Core: MUST NOT reject a complete detail solely because its \`purpose\_code\` is not in Appendix A.  
  Detail: The AS rejected or misrepresented a complete purpose, or accepted a purpose without its required description.  
  Evidence: The AS rejected or misrepresented a complete purpose, or accepted a purpose without its required description. (source: Pushed requests and final review for a purpose outside Appendix A)  
FAIL · AS-6b · Core line 2519 · AS-6a/authorization-family-extension-purpose@AS-6b  
  Core: Rejects a detail with a code outside Appendix A that lacks a non-empty \`purpose\_description\`, and displays that description.  
  Detail: The AS rejected or misrepresented a complete purpose, or accepted a purpose without its required description.  
  Evidence: The AS rejected or misrepresented a complete purpose, or accepted a purpose without its required description. (source: Pushed requests and final review for a purpose outside Appendix A)  
FAIL · AS-14a · Core line 2527 · AS-14a/authorization-family-closed-processing-permissions@AS-14a  
  Core: Rejects a detail whose \`processing\_permissions\` is malformed or contains a duplicate, unknown, or unsupported value, with \`invalid\_authorization\_details\`, and never ignores, substitutes, or narrows such a value or issues an ordinary grant in its place.  
  Detail: The AS advertised authority beyond the fixture's empty inventory, refused ordinary access, or accepted a bad permission.  
  Evidence: The AS advertised authority beyond the fixture's empty inventory, refused ordinary access, or accepted a bad permission. (source: RFC 8414 metadata and pushed requests)  
FAIL · AS-14b · Core line 2527 · AS-14a/authorization-family-closed-processing-permissions@AS-14b  
  Core: Advertises in \`pdpp\_processing\_permissions\_supported\`, and grants, only permissions whose complete defining contract it implements.  
  Detail: The AS advertised authority beyond the fixture's empty inventory, refused ordinary access, or accepted a bad permission.  
  Evidence: The AS advertised authority beyond the fixture's empty inventory, refused ordinary access, or accepted a bad permission. (source: RFC 8414 metadata and pushed requests)  
FAIL · AS-14c · Core line 2527 · AS-14a/authorization-family-closed-processing-permissions@AS-14c  
  Core: Treats \`https://pdpp.dev/processing/ai\_training\` as unsupported until the PDPP AI Training Profile is published and its registration is approved, and afterwards supports it only by conforming to that profile.  
  Detail: The AS advertised authority beyond the fixture's empty inventory, refused ordinary access, or accepted a bad permission.  
  Evidence: The AS advertised authority beyond the fixture's empty inventory, refused ordinary access, or accepted a bad permission. (source: RFC 8414 metadata and pushed requests)  
FAIL · AS-27a · Core line 2543 · AS-27a/authorization-family-typed-time-bounds@AS-27a  
  Core: Rejects a declaration that names an ineligible \`consent\_time\_field\` or a non-boolean \`consent\_time\_content\_may\_exceed\`.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-27b · Core line 2543 · AS-27a/authorization-family-typed-time-bounds@AS-27b  
  Core: Rejects a \`time\_range\` with no bound, a bound whose type does not match the field's format, an invalid bound, or a \`since\` not before \`until\`; the OAuth/RAR binding returns \`invalid\_authorization\_details\`.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-27c · Core line 2543 · AS-27a/authorization-family-typed-time-bounds@AS-27c  
  Core: This error applies only to public invalidity.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-27d · Core line 2543 · AS-27a/authorization-family-typed-time-bounds@AS-27d  
  Core: A failure that depends on a declaration accepted privately for the owner is an eligibility failure under \[Authorization privacy boundary\](\#authorization-privacy) and MUST NOT produce a client-visible declaration-dependent validation error.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-27e · Core line 2543 · AS-27a/authorization-family-typed-time-bounds@AS-27e  
  Core: Never converts or rounds a bound.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-27f · Core line 2543 · AS-27a/authorization-family-typed-time-bounds@AS-27f  
  Core: Sets \`time\_constraint.type\` from the field's format in the retained declaration.  
  Detail: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false, false, false. Invalid classified: false, false, false, false, false, false, false. (source: OAuth pushed authorization requests)  
FAIL · AS-33 · Core line 2549 · AS-33/authorization-family-detail-metadata  
  Core: Advertises \`https://pdpp.dev/data-access\` and \`https://pdpp.dev/grant-lifecycle\` in \`authorization\_details\_types\_supported\` and rejects unknown detail types, and a detail that carries a member it does not define.  
  Detail: The advertised Core types or the corresponding request validation did not match.  
  Evidence: The advertised Core types or the corresponding request validation did not match. (source: RFC 8414 metadata and pushed requests)  
FAIL · 6.6-6 · Core line 1099 · 6.6-6/authorization-family-closed-detail-members  
  Core: The AS MUST NOT ignore the member.  
  Detail: Unexpected PAR decisions. Valid accepted: false. Invalid classified: false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false. Invalid classified: false. (source: OAuth pushed authorization requests)  
FAIL · 6.11-4 · Core line 1188 · 6.11-4/authorization-family-sole-field-wildcard  
  Core: \`\["\*"\]\` requests all permitted fields; \`\*\` MUST then be the only element.  
  Detail: Unexpected PAR decisions. Valid accepted: false. Invalid classified: false, false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false. Invalid classified: false, false. (source: OAuth pushed authorization requests)  
FAIL · 6.11-5 · Core line 1190 · 6.11-5/authorization-family-resource-single-instance  
  Core: The AS MUST reject a request that has \`resources\` and more than one \`instance\_ids\` entry for the stream; the OAuth/RAR binding returns RFC 9396 \`invalid\_authorization\_details\`.  
  Detail: Unexpected PAR decisions. Valid accepted: false. Invalid classified: false.  
  Evidence: Unexpected PAR decisions. Valid accepted: false. Invalid classified: false. (source: OAuth pushed authorization requests)  
NOT-VERIFIED · AS-7a · Core line 2520 · AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7a  
  Core: Renders requester identity metadata, declaration-authored data descriptions, structured policy declarations, and client-authored claims as semantically distinct categories during consent.  
  Missing input: Isolated requester metadata and trust control  
NOT-VERIFIED · AS-7b · Core line 2520 · AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7b  
  Core: MUST attribute \`client\_claims\` to the client and MUST NOT present them as protocol-enforced terms.  
  Missing input: Isolated requester metadata and trust control  
NOT-VERIFIED · AS-7c · Core line 2520 · AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7c  
  Core: If \`client\_claims\` are rendered during final review, binds the normalized exact claims into the immutable final approval artifact and review revision, and preserves that binding in retained consent evidence, without adding them to the resolved grant or RS enforcement.  
  Missing input: Isolated requester metadata and trust control  
NOT-VERIFIED · AS-7d · Core line 2520 · AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7d  
  Core: Records in the issued grant's \`client.client\_display\` the exact \`policy\_uri\` and \`tos\_uri\` it presented during consent, and omits any it did not present.  
  Missing input: Isolated requester metadata and trust control  
NOT-VERIFIED · AS-34a · Core line 2550 · AS-34a/authorization-family-localized-display-binding@AS-34a  
  Core: Chooses one version of each language-map display value it renders by the procedure in \[Display language\](\#display-language).  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-34b · Core line 2550 · AS-34a/authorization-family-localized-display-binding@AS-34b  
  Core: Does not reject a request solely because a requested language is unsupported.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-34c · Core line 2550 · AS-34a/authorization-family-localized-display-binding@AS-34c  
  Core: Binds the identity, exact string, and any chosen language tag of each declaration display value shown on final review into the final approval artifact, the review revision or digest, and retained consent evidence.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-34d · Core line 2550 · AS-34a/authorization-family-localized-display-binding@AS-34d  
  Core: Records display text from an earlier consent step as Section 7 requires.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-45 · Core line 2561 · AS-45/authorization-family-post-ending-disclosure  
  Core: Shows in final owner review what happens to held data after the grant ends, as \[Recipient commitments and approval\](\#recipient-commitments) defines.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · 5.10-8 · Core line 946 · 5.10-8/authorization-family-inert-client-review-text  
  Core: The AS MUST render them safely under the same requirement.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-52a · Core line 2568 · AS-52a/authorization-family-owner-independent-entry-points@AS-52a  
  Core: Applies \[Authorization privacy boundary\](\#authorization-privacy) to every supported authorization entry point.  
  Missing input: Isolated owner eligibility control  
NOT-VERIFIED · AS-52b · Core line 2568 · AS-52a/authorization-family-owner-independent-entry-points@AS-52b  
  Core: Performs owner-independent syntax and binding checks without querying private owner availability.  
  Missing input: Isolated owner eligibility control  
NOT-VERIFIED · AS-52c · Core line 2568 · AS-52a/authorization-family-owner-independent-entry-points@AS-52c  
  Core: Defers owner-dependent resolution to authenticated review.  
  Missing input: Isolated owner eligibility control  
NOT-VERIFIED · 6.12-29 · Core line 1236 · 6.12-29/authorization-family-equivalent-refusal-transcripts@6.12-29  
  Core: For requests that differ only in protected owner state, the AS MUST use equivalent pre-authentication status, response structure, redirects, headers, and transaction-state behavior.  
  Missing input: Isolated owner eligibility control  
NOT-VERIFIED · 6.12-31 · Core line 1236 · 6.12-29/authorization-family-equivalent-refusal-transcripts@6.12-31  
  Core: The AS MUST apply the same requirement to client-visible eligibility denials after authenticated review.  
  Missing input: Isolated owner eligibility control  
NOT-VERIFIED · AS-56a · Core line 2572 · AS-56a/authorization-family-independent-recipient-disclosure@AS-56a  
  Core: States during final owner review that ordinary access confers no independent-recipient disclosure authority.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-56b · Core line 2572 · AS-56a/authorization-family-independent-recipient-disclosure@AS-56b  
  Core: Distinguishes parties acting for the client.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-56c · Core line 2572 · AS-56a/authorization-family-independent-recipient-disclosure@AS-56c  
  Core: Does not claim that this duty technically prevents onward disclosure.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-56d · Core line 2572 · AS-56a/authorization-family-independent-recipient-disclosure@AS-56d  
  Core: Applies the closed processing-permission rules without substitution or fallback.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-57a · Core line 2573 · AS-57a/authorization-family-matched-private-selection-variants@AS-57a  
  Core: Passes a differential authorization-privacy case that varies private declaration acceptance, temporal capability, and view availability against a matched owner refusal.  
  Missing input: Isolated owner eligibility control  
NOT-VERIFIED · AS-57b · Core line 2573 · AS-57a/authorization-family-matched-private-selection-variants@AS-57b  
  Core: The client-visible result, the callback, and any transaction-status channel are equivalent across the variants, and no unapproved diagnostic reaches the client.  
  Missing input: Isolated owner eligibility control  
NOT-VERIFIED · AS-3a · Core line 2516 · AS-3a/authorization-family-complete-grant-and-protected-delivery@AS-3a  
  Core: For Core \`data-access\` details, issues grants that conform to the grant schema defined in Section 7 (normative field tables).  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-3b · Core line 2516 · AS-3a/authorization-family-complete-grant-and-protected-delivery@AS-3b  
  Core: The AS generates \`grant\_id\` and \`issued\_at\`; it resolves other grant fields from authenticated identities, the selection request, the accepted source declaration, eligible instance handles, user approval, AS policy, or AS-resolved client metadata.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-4 · Core line 2517 · AS-4/authorization-family-expanded-wildcard-and-preset  
  Core: Expands wildcards and selection presets into explicit stream names, fields, per-stream instance handles, resources, and frozen time constraints before issuing the grant.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-11a · Core line 2524 · AS-11a/authorization-family-canonical-resource-keys@AS-11a  
  Core: Validates stream/field/view/resource-id shape at grant issuance.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-11b · Core line 2524 · AS-11a/authorization-family-canonical-resource-keys@AS-11b  
  Core: Rejects \`resources\` on a stream with more than one instance.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-11c · Core line 2524 · AS-11a/authorization-family-canonical-resource-keys@AS-11c  
  Core: Rejects \`resources\` entries that are not canonical under Section 4 and does not percent-decode JSON \`resources\` values.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-13a · Core line 2526 · AS-13a/authorization-family-resolved-views-and-frozen-sort@AS-13a  
  Core: Resolves view names to field lists at issuance time; stores resolved \`fields\` and \`required\_fields\` in the \`StreamGrant\`.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-13b · Core line 2526 · AS-13a/authorization-family-resolved-views-and-frozen-sort@AS-13b  
  Core: Freezes \`cursor\_field\` as \`sort\_field\` when its format is \`date\` or \`date-time\` and the grant includes it; otherwise omits \`sort\_field\`.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-15a · Core line 2528 · AS-15a/authorization-family-exact-review-and-stale-approval@AS-15a  
  Core: For Core \`data-access\` details, resolves omitted instance IDs before the final approval surface.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-15b · Core line 2528 · AS-15a/authorization-family-exact-review-and-stale-approval@AS-15b  
  Core: Binds exact resolved instances and all final decision fields to an immutable review revision or digest.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-15c · Core line 2530 · AS-15a/authorization-family-exact-review-and-stale-approval@AS-15c  
  Core: Rejects stale approval if eligibility or the reviewed revision changes before approval.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-16a · Core line 2532 · AS-16a/authorization-family-retained-declaration-through-issuance@AS-16a  
  Core: Retains one exact SourceDeclaration snapshot through request validation, consent display, narrowing, issuance, and consent evidence.  
  Missing input: Install the next synthetic declaration  
NOT-VERIFIED · AS-16b · Core line 2532 · AS-16a/authorization-family-retained-declaration-through-issuance@AS-16b  
  Core: A later current declaration never substitutes for it.  
  Missing input: Install the next synthetic declaration  
NOT-VERIFIED · AS-24a · Core line 2540 · AS-24a/authorization-family-independent-grant-identities@AS-24a  
  Core: For Core \`data-access\` details, lets the owner approve or decline each detail of a request on its own.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-24b · Core line 2540 · AS-24a/authorization-family-independent-grant-identities@AS-24b  
  Core: Issues one grant for each approved, resolved detail, covering one subject, one source, and one purpose, with its own lifecycle.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-24c · Core line 2540 · AS-24a/authorization-family-independent-grant-identities@AS-24c  
  Core: Identifies grants by \`grant\_id\` and does not treat subject, source, and purpose as a grant key.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-28a · Core line 2544 · AS-28a/authorization-family-reviewed-time-meaning-and-bounds@AS-28a  
  Core: For each time-bounded stream, renders the exact bounds with their inclusive and exclusive meaning and the declared meaning of the field.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-28b · Core line 2544 · AS-28a/authorization-family-reviewed-time-meaning-and-bounds@AS-28b  
  Core: Shows a relative label only when it has verified it for those bounds.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-28c · Core line 2544 · AS-28a/authorization-family-reviewed-time-meaning-and-bounds@AS-28c  
  Core: Discloses that matched records can contain data from outside the bounds when the stream declares \`consent\_time\_content\_may\_exceed: true\`.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-28d · Core line 2544 · AS-28a/authorization-family-reviewed-time-meaning-and-bounds@AS-28d  
  Core: For a \`continuous\` grant, discloses that the client can see records leave the window.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-29a · Core line 2545 · AS-29a/authorization-family-pairwise-identifiers@AS-29a  
  Core: Gives each client pairwise identifiers: \`subject.id\`, \`grantors\[\].id\`, instance handles, and any ID Token \`sub\` differ between clients for the same subject, grantor, or instance.  
  Missing input: A second synthetic client for the same owner and instance  
NOT-VERIFIED · AS-29b · Core line 2545 · AS-29a/authorization-family-pairwise-identifiers@AS-29b  
  Core: They stay the same for one client, are never reassigned, and cannot be reversed by a client.  
  Missing input: A second synthetic client for the same owner and instance  
NOT-VERIFIED · AS-29c · Core line 2545 · AS-29a/authorization-family-pairwise-identifiers@AS-29c  
  Core: Sets ID Token \`sub\` to the authenticated person's identifier, which is a grantor's identifier when a representative authenticates.  
  Missing input: A second synthetic client for the same owner and instance  
NOT-VERIFIED · AS-29d · Core line 2545 · AS-29a/authorization-family-pairwise-identifiers@AS-29d  
  Core: Uses a globally resolvable \`subject.id\` only when the owner explicitly chooses to disclose it to that client, and binds that identifier and the client into the final approval artifact and retained consent evidence.  
  Missing input: A second synthetic client for the same owner and instance  
NOT-VERIFIED · AS-29e · Core line 2545 · AS-29a/authorization-family-pairwise-identifiers@AS-29e  
  Core: Returns an internal subject identifier and \`pdpp\_instance\_bindings\` only to the RS.  
  Missing input: A second synthetic client for the same owner and instance  
NOT-VERIFIED · AS-30a · Core line 2546 · AS-30a/authorization-family-field-and-time-minima@AS-30a  
  Core: Resolves each request as \[Request resolution\](\#request-resolution) defines before final approval.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-30b · Core line 2546 · AS-30a/authorization-family-field-and-time-minima@AS-30b  
  Core: Treats requested instances, resources, time bounds, and the field ceiling as upper limits, never narrows below schema-required fields, and adds nothing to compensate for a refused selection.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-30c · Core line 2546 · AS-30a/authorization-family-field-and-time-minima@AS-30c  
  Core: Checks required streams and each retained stream's \`minimum\` before issuing a grant or client token.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-30d · Core line 2546 · AS-30a/authorization-family-field-and-time-minima@AS-30d  
  Core: Reports an unmet minimum on a required stream as \`access\_denied\` and a malformed \`minimum\` as \`invalid\_authorization\_details\`.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-31a · Core line 2547 · AS-31a/authorization-family-request-commitments-and-retention-shape@AS-31a  
  Core: Resolves purpose and retention only from the current request or recipient-authorized standing terms, and retains the evidence identifying those terms with the consent evidence.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-31b · Core line 2547 · AS-31a/authorization-family-request-commitments-and-retention-shape@AS-31b  
  Core: Rejects a \`retention.max\_duration\` that is not in the form \`PnD\`.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-31c · Core line 2547 · AS-31a/authorization-family-request-commitments-and-retention-shape@AS-31c  
  Core: Discloses during owner review that envelope identifiers are part of every disclosed record.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-46a · Core line 2562 · AS-46a/authorization-family-narrowing-by-revoke-and-reissue@AS-46a  
  Core: On security revocation, shows the owner the ending and its reason and offers the disposition.  
  Missing input: Owner narrowing and disposition surface  
NOT-VERIFIED · AS-46b · Core line 2562 · AS-46a/authorization-family-narrowing-by-revoke-and-reissue@AS-46b  
  Core: Before decommission, offers a disposition for every grant whose held data may remain, shows the stage of each disposition, and warns about each \`delete\` that no client has received.  
  Missing input: Owner narrowing and disposition surface  
NOT-VERIFIED · AS-46c · Core line 2562 · AS-46a/authorization-family-narrowing-by-revoke-and-reissue@AS-46c  
  Core: In a narrowing flow, states the effect of each disposition as \[Grant narrowing\](\#grant-narrowing) defines.  
  Missing input: Owner narrowing and disposition surface  
NOT-VERIFIED · AS-46d · Core line 2562 · AS-46a/authorization-family-narrowing-by-revoke-and-reissue@AS-46d  
  Core: Lets the owner request erasure for an ended grant while its held data may remain.  
  Missing input: Owner narrowing and disposition surface  
NOT-VERIFIED · AS-51a · Core line 2567 · AS-51a/authorization-family-required-fields-in-review-and-results@AS-51a  
  Core: Freezes each stream's schema-required consent floor from the retained declaration into \`required\_fields\` before issuance.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-51b · Core line 2567 · AS-51a/authorization-family-required-fields-in-review-and-results@AS-51b  
  Core: Includes the set in reviewed decision evidence, the client-visible grant, and the grant returned through introspection.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-51c · Core line 2567 · AS-51a/authorization-family-required-fields-in-review-and-results@AS-51c  
  Core: Includes an empty array for an empty floor.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-51d · Core line 2567 · AS-51a/authorization-family-required-fields-in-review-and-results@AS-51d  
  Core: Keeps the set unchanged for the life of that grant.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-53a · Core line 2569 · AS-53a/authorization-family-omission-and-required-ineligibility@AS-53a  
  Core: Keeps optional ineligible streams unapproved.  
  Missing input: Isolated owner eligibility control  
NOT-VERIFIED · AS-53b · Core line 2569 · AS-53a/authorization-family-omission-and-required-ineligibility@AS-53b  
  Core: Refuses required ineligible streams and unmet required authorization minima with \`access\_denied\`.  
  Missing input: Isolated owner eligibility control  
NOT-VERIFIED · AS-53c · Core line 2569 · AS-53a/authorization-family-omission-and-required-ineligibility@AS-53c  
  Core: Preserves \`invalid\_authorization\_details\` for malformed or unsupported details and any error defined for a specific authorization-details type.  
  Missing input: Isolated owner eligibility control  
NOT-VERIFIED · 7.2-13 · Core line 1411 · 7.2-13/authorization-family-earlier-consent-text-retained  
  Core: Declaration display text shown on an earlier consent step that affected an owner choice MUST be recorded in the same way in retained consent evidence, or shown again on final review and bound there.  
  Missing input: Authenticated owner review control  
FAIL · AS-12 · Core line 2525 · AS-12/authorization-family-declared-view-field-membership  
  Core: MUST NOT define a view including fields absent from the retained SourceDeclaration schema.  
  Detail: Admission did not preserve the valid view or accepted a view outside its schema.  
  Evidence: Admission did not preserve the valid view or accepted a view outside its schema. (source: Declaration acceptance and readback)  
NOT-VERIFIED · AS-21a · Core line 2537 · AS-21a/authorization-family-invalid-persisted-state-fails-closed@AS-21a  
  Core: Rejects unsupported persisted authorization state before introspection or request handling.  
  Missing input: Isolated persisted authorization state loader  
NOT-VERIFIED · AS-21b · Core line 2537 · AS-21a/authorization-family-invalid-persisted-state-fails-closed@AS-21b  
  Core: Does not reconstruct missing facts from current configuration and requires fresh consent when no migration applies.  
  Missing input: Isolated persisted authorization state loader  
FAIL · AS-22a · Core line 2538 · AS-22a/authorization-family-closed-declaration-enums-and-languages@AS-22a  
  Core: Rejects a source declaration containing an unrecognized \`source.kind\` or \`streams\[\].semantics\` value.  
  Detail: A declaration enum, language, consent-time field or preset was misclassified: true, true, false, false, false, false, false, true.  
  Evidence: A declaration enum, language, consent-time field or preset was misclassified: true, true, false, false, false, false, false, true. (source: Operator admission with an accepted control and independent invalid revisions)  
FAIL · AS-22b · Core line 2538 · AS-22a/authorization-family-closed-declaration-enums-and-languages@AS-22b  
  Core: Rejects a language map or \`display.default\_language\` that breaks a structural or language-tag rule in \[Display text languages\](\#display-text-languages).  
  Detail: A declaration enum, language, consent-time field or preset was misclassified: true, true, false, false, false, false, false, true.  
  Evidence: A declaration enum, language, consent-time field or preset was misclassified: true, true, false, false, false, false, false, true. (source: Operator admission with an accepted control and independent invalid revisions)  
NOT-VERIFIED · AS-23a · Core line 2539 · AS-23a/authorization-family-same-revision-representative-approval@AS-23a  
  Core: Issues a grant with \`grantors\` only after each listed representative approves the same immutable final review revision.  
  Missing input: Authorized and unauthorized representative sessions  
NOT-VERIFIED · AS-23b · Core line 2539 · AS-23a/authorization-family-same-revision-representative-approval@AS-23b  
  Core: Authenticates each representative and, before showing any subject-specific information or accepting approval, verifies their authority under \[Representative approval\](\#representative-approval).  
  Missing input: Authorized and unauthorized representative sessions  
NOT-VERIFIED · AS-23c · Core line 2539 · AS-23a/authorization-family-same-revision-representative-approval@AS-23c  
  Core: Binds each identity and capacity to that revision and retained consent evidence, and keeps the data subject in \`subject\`.  
  Missing input: Authorized and unauthorized representative sessions  
NOT-VERIFIED · AS-36d · Core line 2552 · AS-36d/authorization-family-no-implicit-processing-authority  
  Core: Issues the grant with its exact permission set or not at all, and never adds a permission to a detail that did not request it.  
  Missing input: Authenticated owner review control  
NOT-VERIFIED · AS-48a · Core line 2564 · AS-48a/authorization-family-retrieval-policy-audit@AS-48a  
  Core: Retrieves declarations over HTTPS without ambient credentials.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
NOT-VERIFIED · AS-48b · Core line 2564 · AS-48a/authorization-family-retrieval-policy-audit@AS-48b  
  Core: Validates every redirect and final URL against its accepted pointer and network policy.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
NOT-VERIFIED · AS-48c · Core line 2564 · AS-48a/authorization-family-retrieval-policy-audit@AS-48c  
  Core: Validates the destination immediately before each connection and connects only to that validated address.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
NOT-VERIFIED · AS-48d · Core line 2564 · AS-48a/authorization-family-retrieval-policy-audit@AS-48d  
  Core: Rejects automatic remote-schema retrieval and fails closed on any failed check, as Section 5 requires.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
NOT-VERIFIED · AS-49 · Core line 2565 · AS-49/authorization-family-inert-declaration-review-text  
  Core: Renders all declaration display values and client-authored values, including \`client\_display\`, resolved client metadata, \`purpose\_description\`, and \`client\_claims\`, safely for their output context under Section 5.  
  Missing input: Synthetic declaration display control  
NOT-VERIFIED · AS-50a · Core line 2566 · AS-50a/authorization-family-hosted-identity-and-policy@AS-50a  
  Core: Accepts a valid client ID metadata document as an identity without requiring preregistration.  
  Missing input: Synthetic valid, malformed and policy-denied hosted client IDs  
NOT-VERIFIED · AS-50b · Core line 2566 · AS-50a/authorization-family-hosted-identity-and-policy@AS-50b  
  Core: Keeps that identity-form acceptance distinct from authorization or admission denial under local policy, as Section 6 requires.  
  Missing input: Synthetic valid, malformed and policy-denied hosted client IDs  
NOT-VERIFIED · 5.R936-2 · Core line 936 · 5.R936-2/authorization-family-provider-native-resource-binding  
  Core: The authorization server MUST reject any mismatch before consent or grant issuance.  
  Missing input: A protected-resource binding input on declaration admission  
FAIL · 5.10-4 · Core line 940 · 5.10-4/authorization-family-declaration-equivocation  
  Core: Different parsed content under an accepted key is equivocation: the authorization server MUST reject it and retain the previously accepted content, and MUST NOT infer ordering or freshness from \`declaration\_version\`.  
  Detail: A declaration changed in place or an opaque revision was treated as ordered.  
  Evidence: A declaration changed in place or an opaque revision was treated as ordered. (source: Exact declaration acceptance and retained revisions)  
NOT-VERIFIED · 7.4-4 · Core line 1433 · 7.4-4/authorization-family-chosen-identifier-binding  
  Core: The final approval artifact MUST bind the exact identifier and the receiving client, and retained consent evidence MUST preserve that binding.  
  Missing input: Owner identifier election control  
NOT-VERIFIED · 7.4-5 · Core line 1433 · 7.4-5/authorization-family-stable-identifier-election  
  Core: The AS MUST NOT change a client's \`subject.id\` between the pairwise value and the chosen identifier in a later grant.  
  Missing input: Owner identifier election control  
NOT-VERIFIED · AS-8 · Core line 2521 · AS-8/token-family-immediate-introspection-revocation  
  Core: Tracks grant lifecycle (active, expired, revoked). Reflects revocation immediately in introspection: the revoked grant is inactive at once, and a token is \`active: false\` when no grant it covers is active.  
  Missing input: Synthetic owner revocation control  
NOT-VERIFIED · AS-9 · Core line 2522 · AS-9/token-family-one-grant-token-binding  
  Core: For Core \`data-access\` details, issues access tokens bound to specific grants. Access tokens include the PDPP introspection extension fields. Binds each Core client token to exactly one grant. Without a companion credential binding, rejects more than one Core data-access detail with \`invalid\_authorization\_details\`.  
  Missing input: Approved synthetic authorization  
NOT-VERIFIED · AS-10 · Core line 2523 · AS-10/token-family-first-single-use-window  
  Core: For \`single\_use\` grants, consumes the grant atomically with first client-token issuance. Gives that access token a finite expiration set by local policy and, when the grant has \`expires\_at\`, no later than \`expires\_at\`; that expiry ends the grant's one read window. Lets a later token in the same refresh-token family carry the grant only inside the window, reports the grant inactive for reads after it, and otherwise rejects access-token issuance against the consumed grant.  
  Missing input: Controlled clock for the single-use read window  
NOT-VERIFIED · AS-20 · Core line 2536 · AS-20/token-family-no-single-use-refresh-token  
  Core: For a token response that covers only Core \`data-access\` grants, issues a refresh token only when at least one covered grant is \`continuous\`. Never extends a \`single\_use\` grant's read window through refresh. Rotates refresh tokens by family. Reuse of a superseded token revokes the family and every family-linked access token, returns \`invalid\_grant\`, and requires fresh authorization.  
  Missing input: Approved synthetic authorization  
NOT-VERIFIED · AS-25 · Core line 2541 · AS-25/token-family-retired-refresh-disposition-after-interruption  
  Core: For Core \`data-access\` details, if it offers client-initiated revocation, ends grants as Section 10 defines. Revoking a refresh token, current or superseded, ends every grant its family covers; revoking an access token ends its grants only when no refresh-token family covers them. In the OAuth binding, implements it as RFC 7009 token revocation and advertises \`revocation\_endpoint\` in RFC 8414 metadata. Accepts \`pdpp\_disposition\` on that request and records it only when the request carries current client authentication.  
  Missing input: Registered confidential client with token-endpoint authentication  
NOT-VERIFIED · AS-32 · Core line 2548 · AS-32/token-family-refresh-returns-frozen-grant  
  Core: Returns one \`{ type, grant }\` element per covered grant in every token response that issues a client access token, including refresh responses, as \[Client-visible authorization result\](\#authorization-result) defines. Returns the same element shape in introspection.  
  Missing input: Approved synthetic authorization  
NOT-VERIFIED · AS-39 · Core line 2555 · AS-39/token-family-retired-public-query-only  
  Core: Provides the grant lifecycle operation and advertises \`pdpp\_grant\_lifecycle\_endpoint\`, as \[Grant lifecycle operation\](\#grant-lifecycle) defines. For queries, accepts any token it issued to the client that covers the grant, whether active, expired, superseded, or revoked. Requires current client authentication for writes. Returns indistinguishable \`invalid\_grant\` entries for unknown, foreign, and uncovered grants. Stores token digests, not tokens, and can disable any token it issued for lifecycle use. Admits at least one query per grant per retry interval from each client. Records a client-conveyed \`delete\` as that client's \`received\` report only when the request reports the client's first receipt time.  
  Missing input: Synthetic owner revocation control  
NOT-VERIFIED · AS-40 · Core line 2556 · AS-40/token-family-acknowledged-erasure-blocks-positive-assessment  
  Core: Returns a positive assessment only when no erasure instruction applies to the grant, whatever its read state, and only from state ordered after every terminal event it has acknowledged.  
  Missing input: Approved synthetic authorization  
NOT-VERIFIED · AS-47 · Core line 2563 · AS-47/token-family-recovery-is-lifecycle-only  
  Core: Supports \[lifecycle recovery\](\#lifecycle-recovery), and gives a recovery token no read access and no refresh token.  
  Missing input: Synthetic owner revocation control  
NOT VERIFIED · 4.2-3 · Core line 278 · no-case  
  Core: An authorization server MUST reject a declaration containing an unrecognized \`streams\[\].semantics\` value.  
  Missing input (the suite must supply): Suite case for 4.2-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.3-5 · Core line 286 · no-case  
  Core: The AS MUST disclose this fact during owner review.  
  Missing input (the suite must supply): Suite case for 4.3-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 4.3-6a · Core line 286 · no-case  
  Core: If envelope disclosure is unacceptable, the AS MUST omit an optional stream or refuse issuance for a required stream.  
  Missing input (the suite must supply): Suite case for 4.3-6a (exchange); no case asserts this record yet  
NOT VERIFIED · 4.3-6b · Core line 286 · no-case  
  Core: If envelope disclosure is unacceptable, the AS MUST omit an optional stream or refuse issuance for a required stream.  
  Missing input (the suite must supply): Suite case for 4.3-6b (exchange); no case asserts this record yet  
NOT VERIFIED · 4.6-7a · Core line 402 · no-case  
  Core: Within JSON, \`resources\[\]\` entries and response record \`id\` values carry the canonical key string without percent-encoding, and the AS and RS MUST NOT percent-decode them.  
  Missing input (the suite must supply): Suite case for 4.6-7a (isolated-control); no case asserts this record yet  
NOT VERIFIED · 4.6-8 · Core line 402 · no-case  
  Core: The AS MUST reject a \`resources\[\]\` entry that is not in canonical form.  
  Missing input (the suite must supply): Suite case for 4.6-8 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 5.3-1 · Core line 779 · signed-statement  
  Core: The authorization server MUST treat \`publisher.id\` as authenticated only where an accepted channel or configured mapping binds that publisher to the declaration; absent that binding it MUST NOT support source acceptance, redirect policy, attribution, or any other trust decision.  
  Missing input (the target must supply): Signed statement for 5.3-1  
NOT VERIFIED · 5.3-1-mn · Core line 779 · signed-statement  
  Core: The authorization server MUST treat \`publisher.id\` as authenticated only where an accepted channel or configured mapping binds that publisher to the declaration; absent that binding it MUST NOT support source acceptance, redirect policy, attribution, or any other trust decision.  
  Missing input (the target must supply): Signed statement for 5.3-1-mn  
NOT VERIFIED · 5.3-4 · Core line 789 · no-case  
  Core: For client reads, the AS MUST freeze it as \`sort\_field\` when its schema format is \`date\` or \`date-time\` and the grant includes it.  
  Missing input (the suite must supply): Suite case for 5.3-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.3-6 · Core line 791 · no-case  
  Core: The AS MUST reject a non-boolean value.  
  Missing input (the suite must supply): Suite case for 5.3-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.3-7 · Core line 792 · no-case  
  Core: The AS MUST reject grants that request \`time\_range\` on a stream without a \`consent\_time\_field\`, or that request an unsupported selection parameter.  
  Missing input (the suite must supply): Suite case for 5.3-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.R798-2 · Core line 798 · no-case  
  Core: The AS MUST meta-validate each embedded stream schema before accepting the declaration.  
  Missing input (the suite must supply): Suite case for 5.R798-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.3-9 · Core line 800 · no-case  
  Core: The AS MUST reject a declaration whose root \`required\` array names a field not declared in the root \`properties\` object.  
  Missing input (the suite must supply): Suite case for 5.3-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.4-4 · Core line 817 · no-case  
  Core: Each key MUST name a top-level field declared in \`streams\[\].schema\`, and the AS MUST reject a declaration with any other key.  
  Missing input (the suite must supply): Suite case for 5.4-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.5-5 · Core line 858 · no-case  
  Core: Otherwise the declaration does not state its language, and the AS MUST NOT assume one.  
  Missing input (the suite must supply): Suite case for 5.5-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.5-7 · Core line 858 · no-case  
  Core: The AS MUST reject a declaration that breaks a structural or language-tag rule in this section.  
  Missing input (the suite must supply): Suite case for 5.5-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.6-3 · Core line 875 · no-case  
  Core: The AS MUST reject a declaration that names an ineligible \`consent\_time\_field\`; a publisher may omit the field to offer the stream without time-range selection.  
  Missing input (the suite must supply): Suite case for 5.6-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.6-5 · Core line 877 · no-case  
  Core: For a time-bounded grant on such a stream, the AS MUST tell the owner that matched records can contain data from outside the bounds, and say what the matched value is.  
  Missing input (the suite must supply): Suite case for 5.6-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.6-6 · Core line 877 · no-case  
  Core: The AS MUST NOT present such a grant as limited to data inside the bounds.  
  Missing input (the suite must supply): Suite case for 5.6-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.R879-1 · Core line 879 · no-case  
  Core: Rendering: The \`consent\_time\_field\` MUST be rendered in human-readable consent UX, with the declared meaning of the field.  
  Missing input (the suite must supply): Suite case for 5.R879-1 (passive); no case asserts this record yet  
NOT VERIFIED · 5.6-9 · Core line 882 · no-case  
  Core: For a \`date\` field, the consent text MUST state whose day the value is, as the field's declared meaning describes it: for example "the day Oura assigns, in your local time" or "the budget date you entered in YNAB".  
  Missing input (the suite must supply): Suite case for 5.6-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.6-10 · Core line 883 · no-case  
  Core: A \`continuous\` grant with \`since\` and no \`until\` MUST be described as covering records since that bound, including new records as they arrive.  
  Missing input (the suite must supply): Suite case for 5.6-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.6-11 · Core line 883 · no-case  
  Core: It MUST NOT be described as a rolling window.  
  Missing input (the suite must supply): Suite case for 5.6-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.6-12 · Core line 884 · no-case  
  Core: For a \`continuous\` grant, the AS MUST tell the owner that the client can see records leave the window when their time values change (see \[Time constraint semantics\](\#time-constraint-semantics)).  
  Missing input (the suite must supply): Suite case for 5.6-12 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.8-2 · Core line 916 · no-case  
  Core: The AS MUST NOT define a view that includes fields absent from the retained SourceDeclaration schema for the relevant stream.  
  Missing input (the suite must supply): Suite case for 5.8-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.8-4 · Core line 920 · no-case  
  Core: Implementations MUST treat unrecognized view URIs as opaque identifiers.  
  Missing input (the suite must supply): Suite case for 5.8-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.10-3 · Core line 938 · signed-statement  
  Core: Without such a binding, the authorization server MUST NOT rely on \`publisher.id\` for source acceptance, attribution, redirect policy, or any other trust decision.  
  Missing input (the target must supply): Signed statement for 5.10-3  
NOT VERIFIED · 5.10-4-mn · Core line 940 · no-case  
  Core: Different parsed content under an accepted key is equivocation: the authorization server MUST reject it and retain the previously accepted content, and MUST NOT infer ordering or freshness from \`declaration\_version\`.  
  Missing input (the suite must supply): Suite case for 5.10-4-mn (exchange); no case asserts this record yet  
NOT VERIFIED · 5.R942-1 · Core line 942 · no-case  
  Core: When retrieving a declaration, the authorization server MUST use HTTPS without ambient credentials.  
  Missing input (the suite must supply): Suite case for 5.R942-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.R942-2 · Core line 942 · no-case  
  Core: It MUST validate every redirect target and the final URL against its accepted declaration pointer and network policy.  
  Missing input (the suite must supply): Suite case for 5.R942-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.R942-3 · Core line 942 · no-case  
  Core: It MUST reject a declaration that requires automatic retrieval of a remote schema, and MUST fail closed when any check fails.  
  Missing input (the suite must supply): Suite case for 5.R942-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.R944-1 · Core line 944 · no-case  
  Core: The authorization server MUST validate the destination address against its network policy immediately before each connection attempt, including each redirect hop.  
  Missing input (the suite must supply): Suite case for 5.R944-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.R944-2 · Core line 944 · no-case  
  Core: It MUST connect only to an address from that validated result.  
  Missing input (the suite must supply): Suite case for 5.R944-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.10-7 · Core line 946 · no-case  
  Core: An authorization server MUST render declaration display values safely for the output context, by context-appropriate escaping, by sanitization, or by any construction that guarantees the value cannot be interpreted as markup, script, or a control sequence in that context.  
  Missing input (the suite must supply): Suite case for 5.10-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 5.10-9 · Core line 946 · no-case  
  Core: Current declaration capabilities MUST NOT widen an issued grant.  
  Missing input (the suite must supply): Suite case for 5.10-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.0-1 · Core line 956 · no-case  
  Core: As RFC 9396 Section 5 requires, the AS MUST reject an authorization request with \`invalid\_authorization\_details\` when any object has a type the AS does not support or is invalid under its type's definition.  
  Missing input (the suite must supply): Suite case for 6.0-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1023-1 · Core line 1023 · no-case  
  Core: The \*interoperability\* obligation: a conforming authorization server MUST NOT reject a valid client ID metadata document solely because the client is not preregistered.  
  Missing input (the suite must supply): Suite case for 6.R1023-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.1-4 · Core line 1025 · no-case  
  Core: For PDPP Core v0.1 interoperability, a conforming authorization server MUST accept a valid URL-hosted client identity unless local policy denies authorization.  
  Missing input (the suite must supply): Suite case for 6.1-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1029-1 · Core line 1029 · no-case  
  Core: The AS MUST resolve requester identity metadata from the best available source.  
  Missing input (the suite must supply): Suite case for 6.R1029-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1030-1 · Core line 1030 · no-case  
  Core: If the resolved metadata contains a display name, the AS MUST display it to the user during consent.  
  Missing input (the suite must supply): Suite case for 6.R1030-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1030-2 · Core line 1030 · no-case  
  Core: If no display name is available, the AS MUST display \`client\_id\` as the requester identity.  
  Missing input (the suite must supply): Suite case for 6.R1030-2 (passive); no case asserts this record yet  
NOT VERIFIED · 6.1-8 · Core line 1031 · no-case  
  Core: If it issues a grant, the corresponding field in \`client.client\_display\` MUST contain the exact URI presented as text or as a link target; a URI not presented MUST be omitted from that field.  
  Missing input (the suite must supply): Suite case for 6.1-8 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1032-1 · Core line 1032 · no-case  
  Core: If the server has a positive trust signal for the client (e.g., verified domain control, trust registry membership), it MUST render that status distinctly (e.g., a "verified" badge).  
  Missing input (the suite must supply): Suite case for 6.R1032-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.L1032-1-m · Core line 1032 · signed-statement  
  Core: If it has no positive trust signal, it MUST treat the client as unverified and SHOULD display an "unverified app" indicator.  
  Missing input (the target must supply): Signed statement for 6.L1032-1-m  
NOT VERIFIED · 6.R1033-1-m · Core line 1033 · no-case  
  Core: The AS MAY treat verified domain control as a positive trust signal under obligation 4, and when it does it MUST name the verified domain rather than assert an unqualified verification (for example "Verified domain: example.com", not "Verified app").  
  Missing input (the suite must supply): Suite case for 6.R1033-1-m (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1033-2 · Core line 1033 · no-case  
  Core: It is not an assertion about the client's conduct, its data practices, or any review by the AS operator, and the AS MUST NOT present it as one.  
  Missing input (the suite must supply): Suite case for 6.R1033-2 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1034-1 · Core line 1034 · no-case  
  Core: The AS MUST treat \`logo\_uri\` as untrusted content until it has been accepted under local policy.  
  Missing input (the suite must supply): Suite case for 6.R1034-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1034-2 · Core line 1034 · no-case  
  Core: It MUST NOT fetch and render a client-supplied remote logo in the consent UI unless the client is verified or the asset has been proxied, cached, and approved under local policy.  
  Missing input (the suite must supply): Suite case for 6.R1034-2 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1041-1 · Core line 1041 · no-case  
  Core: The user grant remains the authorization boundary, and the field MUST NOT contain secrets, access tokens, owner-scoped clients, dynamically registered clients, or private registration state.  
  Missing input (the suite must supply): Suite case for 6.R1041-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1051-1 · Core line 1051 · no-case  
  Core: The AS MUST render \`client\_claims\` content separately from protocol-enforced grant terms and MUST attribute it to the client (e.g., "\[client name\] says:").  
  Missing input (the suite must supply): Suite case for 6.R1051-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1051-2 · Core line 1051 · no-case  
  Core: The AS MUST NOT render client claims in the same visual register as protocol-enforced grant terms, structured policy declarations, or declaration-authored data descriptions.  
  Missing input (the suite must supply): Suite case for 6.R1051-2 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1053-1 · Core line 1053 · no-case  
  Core: If rendered on the final owner review surface, \`client\_claims\` MUST be normalized and bound exactly, with client attribution, into the immutable final approval artifact and review revision.  
  Missing input (the suite must supply): Suite case for 6.R1053-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1053-2 · Core line 1053 · no-case  
  Core: Retained consent evidence MUST preserve that binding.  
  Missing input (the suite must supply): Suite case for 6.R1053-2 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1069-1 · Core line 1069 · no-case  
  Core: A conformant AS MUST preserve the distinction between protocol-enforced terms, structured policy declarations, declaration-authored data descriptions, and client-authored claims.  
  Missing input (the suite must supply): Suite case for 6.R1069-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1069-2 · Core line 1069 · no-case  
  Core: It MUST NOT flatten these categories into a single undifferentiated consent surface.  
  Missing input (the suite must supply): Suite case for 6.R1069-2 (passive); no case asserts this record yet  
NOT VERIFIED · 6.5-1 · Core line 1073 · no-case  
  Core: The AS MUST NOT reject a request solely because a requested language is unsupported.  
  Missing input (the suite must supply): Suite case for 6.5-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1077-1 · Core line 1077 · no-case  
  Core: For each language map it renders (see \[Display text languages\](\#display-text-languages)), the AS MUST choose one version:  
  Missing input (the suite must supply): Suite case for 6.R1077-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1079-1 · Core line 1079 · no-case  
  Core: Form a language priority list. A language preference the owner set at the AS comes first, when one exists. The parseable \`ui\_locales\` tags come next, in request order. The list contains nothing else.  
  Missing input (the suite must supply): Suite case for 6.R1079-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1080-1 · Core line 1080 · no-case  
  Core: Apply the RFC 4647 Section 3.4 Lookup scheme to that list over the map's keys. Lookup shortens each tag from the end until a key matches, so \`es-MX\` matches an \`es\` key.  
  Missing input (the suite must supply): Suite case for 6.R1080-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1081-1 · Core line 1081 · no-case  
  Core: If no key matches, or the list is empty, use the version whose key matches \`display.default\_language\` without regard to case.  
  Missing input (the suite must supply): Suite case for 6.R1081-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1090-4 · Core line 1090 · no-case  
  Core: The AS MUST support syntactically valid absolute-URI purpose codes, including codes outside Appendix A, subject to the detail-validation requirements below and local policy.  
  Missing input (the suite must supply): Suite case for 6.R1090-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1090-5 · Core line 1090 · no-case  
  Core: The AS MUST reject a detail whose code is outside Appendix A and that lacks a non-empty \`purpose\_description\`, with \`invalid\_authorization\_details\` in the OAuth/RAR binding, and MUST display that description.  
  Missing input (the suite must supply): Suite case for 6.R1090-5 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1090-6 · Core line 1090 · no-case  
  Core: It MUST NOT reject a complete detail solely because its purpose code is unrecognized.  
  Missing input (the suite must supply): Suite case for 6.R1090-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1091-2 · Core line 1091 · no-case  
  Core: When present, the AS MUST display it.  
  Missing input (the suite must supply): Suite case for 6.R1091-2 (passive); no case asserts this record yet  
NOT VERIFIED · 6.6-5 · Core line 1099 · no-case  
  Core: Unknown members. As RFC 9396 Section 5 requires, the AS MUST reject a detail that carries a member that neither Core nor a profile the AS supports defines for that detail type.  
  Missing input (the suite must supply): Suite case for 6.6-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.7-2 · Core line 1112 · no-case  
  Core: An authorization server MUST reject a declaration containing an unrecognized \`source.kind\`.  
  Missing input (the suite must supply): Suite case for 6.7-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.8-1 · Core line 1126 · no-case  
  Core: Closed issuance. The AS MUST reject a detail whose \`processing\_permissions\` is not an array of absolute URIs, or contains a duplicate, unknown, or unsupported value.  
  Missing input (the suite must supply): Suite case for 6.8-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.8-2 · Core line 1126 · no-case  
  Core: The AS MUST NOT ignore, substitute, or narrow such a value, and MUST NOT issue an ordinary grant in place of the detail.  
  Missing input (the suite must supply): Suite case for 6.8-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.8-3 · Core line 1144 · no-case  
  Core: An AS MUST NOT advertise or grant a permission unless it implements the permission's complete defining contract.  
  Missing input (the suite must supply): Suite case for 6.8-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.8-20 · Core line 1154 · no-case  
  Core: The owner MUST select that detail by a distinct affirmative action, even when it is the only detail.  
  Missing input (the suite must supply): Suite case for 6.8-20 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.8-21 · Core line 1154 · no-case  
  Core: The AS MUST NOT present it as selected by default.  
  Missing input (the suite must supply): Suite case for 6.8-21 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.8-22 · Core line 1154 · no-case  
  Core: The owner MUST be able to approve every other detail while declining it, and the AS MUST NOT make approval of another detail depend on it.  
  Missing input (the suite must supply): Suite case for 6.8-22 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.8-22-mn · Core line 1154 · no-case  
  Core: The owner MUST be able to approve every other detail while declining it, and the AS MUST NOT make approval of another detail depend on it.  
  Missing input (the suite must supply): Suite case for 6.8-22-mn (exchange); no case asserts this record yet  
NOT VERIFIED · 6.8-23 · Core line 1154 · no-case  
  Core: The AS MUST render each permission as a distinct, labeled term, not as part of the purpose.  
  Missing input (the suite must supply): Suite case for 6.8-23 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.8-24 · Core line 1156 · no-case  
  Core: The AS MUST NOT issue its grant without its permissions, and MUST NOT add a permission to a detail that did not request it.  
  Missing input (the suite must supply): Suite case for 6.8-24 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.8-25 · Core line 1156 · no-case  
  Core: The final approval artifact, review revision, retained consent evidence, issued grant, token result, and introspection result MUST carry the exact permission set.  
  Missing input (the suite must supply): Suite case for 6.8-25 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.L1156-1 · Core line 1156 · no-case  
  Core: If the set changes after review, including by removal, the AS MUST reject approval and require a new review.  
  Missing input (the suite must supply): Suite case for 6.L1156-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.9-2 · Core line 1164 · no-case  
  Core: For data obtained through PDPP, a grant carrying \`https://pdpp.dev/processing/ai\_training\` MUST cover the originating subject, source, stream, instance, fields, resources, and time constraint.  
  Missing input (the suite must supply): Suite case for 6.9-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.9-6 · Core line 1164 · signed-statement  
  Core: An operator of an AS or RS MUST NOT use owner data that it holds in that role for AI training, except under a training grant issued to it as a client.  
  Missing input (the target must supply): Signed statement for 6.9-6  
NOT VERIFIED · 6.9-7 · Core line 1166 · no-case  
  Core: Every AS MUST treat it as unsupported: it MUST NOT advertise it and MUST reject a request that carries it.  
  Missing input (the suite must supply): Suite case for 6.9-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.9-7-mn · Core line 1166 · no-case  
  Core: Every AS MUST treat it as unsupported: it MUST NOT advertise it and MUST reject a request that carries it.  
  Missing input (the suite must supply): Suite case for 6.9-7-mn (exchange); no case asserts this record yet  
NOT VERIFIED · 6.10-2 · Core line 1172 · no-case  
  Core: The AS MUST reject such a detail without one, with \`invalid\_authorization\_details\` in the OAuth/RAR binding.  
  Missing input (the suite must supply): Suite case for 6.10-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.10-3 · Core line 1172 · no-case  
  Core: The AS MUST label the detail as AI training on the approval surface.  
  Missing input (the suite must supply): Suite case for 6.10-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.10-4 · Core line 1172 · no-case  
  Core: An AS MUST include \`expires\_at\` in every grant carrying the AI training permission.  
  Missing input (the suite must supply): Suite case for 6.10-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.10-5 · Core line 1172 · no-case  
  Core: The expiry MUST be later than \`issued\_at\`.  
  Missing input (the suite must supply): Suite case for 6.10-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.10-6 · Core line 1172 · no-case  
  Core: The AS MUST include that expiry in final owner review and bind it into the approval artifact and retained consent evidence.  
  Missing input (the suite must supply): Suite case for 6.10-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.10-7 · Core line 1174 · signed-statement  
  Core: The approval surface for an AI training detail MUST state that learned parameters produced under valid processing authority may be kept and used for the reviewed purpose after the grant ends or the owner requests erasure.  
  Missing input (the target must supply): Signed statement for 6.10-7  
NOT VERIFIED · 6.10-8 · Core line 1174 · signed-statement  
  Core: It MUST also state that stored examples remain subject to erasure and retention duties.  
  Missing input (the target must supply): Signed statement for 6.10-8  
NOT VERIFIED · 6.10-9 · Core line 1174 · signed-statement  
  Core: It MUST NOT claim that keeping learned parameters is exempt from applicable law or from an order to restrict, retrain, or destroy the model.  
  Missing input (the target must supply): Signed statement for 6.10-9  
NOT VERIFIED · 6.10-10 · Core line 1174 · signed-statement  
  Core: It MUST NOT claim that the model is anonymous, that withdrawal or erasure removes the owner's data from learned parameters, or that erasing the training data removes all personal information from the model.  
  Missing input (the target must supply): Signed statement for 6.10-10  
NOT VERIFIED · 6.11-1 · Core line 1183 · no-case  
  Core: The AS MUST omit a declined optional stream from the grant and MUST retain a \`required\` stream or refuse issuance.  
  Missing input (the suite must supply): Suite case for 6.11-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.11-2 · Core line 1183 · no-case  
  Core: If no stream remains, the AS MUST refuse issuance with \`access\_denied\`.  
  Missing input (the suite must supply): Suite case for 6.11-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1187-1 · Core line 1187 · no-case  
  Core: Mutually exclusive with \`fields\` in a request; both MUST NOT be present simultaneously.  
  Missing input (the suite must supply): Suite case for 6.R1187-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.11-6 · Core line 1192 · no-case  
  Core: The AS MUST resolve each retained stream's schema-required field set from the retained declaration snapshot before final owner review.  
  Missing input (the suite must supply): Suite case for 6.11-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.11-7 · Core line 1192 · no-case  
  Core: The AS MUST include that set in the resolved \`fields\` allowlist.  
  Missing input (the suite must supply): Suite case for 6.11-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.11-8 · Core line 1192 · no-case  
  Core: The AS MUST record that set as \`required\_fields\` in the issued StreamGrant.  
  Missing input (the suite must supply): Suite case for 6.11-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.11-9 · Core line 1192 · no-case  
  Core: The AS MUST NOT derive \`required\_fields\` from \`minimum.fields\`, stream \`necessity\`, current records, or a later declaration revision.  
  Missing input (the suite must supply): Suite case for 6.11-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.11-10 · Core line 1194 · no-case  
  Core: The AS MUST show which fields will remain in every client record projection.  
  Missing input (the suite must supply): Suite case for 6.11-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.11-11 · Core line 1194 · no-case  
  Core: The AS MUST bind the exact \`required\_fields\` set into the final approval artifact and review revision.  
  Missing input (the suite must supply): Suite case for 6.11-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.11-12 · Core line 1194 · no-case  
  Core: The AS MUST retain that binding in the consent evidence.  
  Missing input (the suite must supply): Suite case for 6.11-12 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.11-13 · Core line 1198 · no-case  
  Core: The resolved selection MUST contain at least one field for each retained stream.  
  Missing input (the suite must supply): Suite case for 6.11-13 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.11-14 · Core line 1200 · no-case  
  Core: The authorization server MUST reject selection requests that specify \`time\_range\` on a stream without that field.  
  Missing input (the suite must supply): Suite case for 6.11-14 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1202-1 · Core line 1202 · no-case  
  Core: Time range bounds: Each bound MUST have the type of the stream's \`consent\_time\_field\`: a \`full-date\` for a \`date\` field, and a \`date-time\` for a \`date-time\` field.  
  Missing input (the suite must supply): Suite case for 6.R1202-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.11-16 · Core line 1202 · no-case  
  Core: A \`time\_range\` MUST contain \`since\`, \`until\`, or both.  
  Missing input (the suite must supply): Suite case for 6.11-16 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.11-17 · Core line 1202 · no-case  
  Core: The AS MUST reject a \`time\_range\` with no bound, a bound of the wrong type, a bound that is not valid under \[Time constraint semantics\](\#time-constraint-semantics), or a \`since\` that is not before \`until\`.  
  Missing input (the suite must supply): Suite case for 6.11-17 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1202-5 · Core line 1202 · no-case  
  Core: The AS MUST NOT convert or round a bound.  
  Missing input (the suite must supply): Suite case for 6.R1202-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1206-1 · Core line 1206 · no-case  
  Core: A wildcard entry MUST be the only entry in \`streams\`.  
  Missing input (the suite must supply): Suite case for 6.R1206-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1206-2 · Core line 1206 · no-case  
  Core: Otherwise stream names MUST be unique within the request.  
  Missing input (the suite must supply): Suite case for 6.R1206-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1210-1 · Core line 1210 · no-case  
  Core: Defaults: Each stream request, including each stream in a selection preset, MUST carry either \`fields\` or \`view\`.  
  Missing input (the suite must supply): Suite case for 6.R1210-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-1 · Core line 1216 · no-case  
  Core: Before authenticating the owner, the AS MUST NOT make an externally observable authorization-processing result depend on protected owner state.  
  Missing input (the suite must supply): Suite case for 6.12-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-2 · Core line 1216 · no-case  
  Core: For representative approval, the AS MUST verify the representative's authority before applying owner-dependent resolution or showing subject-specific information, as \[Representative approval\](\#representative-approval) requires.  
  Missing input (the suite must supply): Suite case for 6.12-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-3 · Core line 1218 · no-case  
  Core: The AS MUST preserve the errors required by the authorization binding for those failures.  
  Missing input (the suite must supply): Suite case for 6.12-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-4 · Core line 1218 · no-case  
  Core: The AS MUST NOT redirect to an invalid redirect URI.  
  Missing input (the suite must supply): Suite case for 6.12-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-5 · Core line 1220 · no-case  
  Core: The AS MUST defer a validation or resolution step when its result depends on protected owner state.  
  Missing input (the suite must supply): Suite case for 6.12-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-6 · Core line 1220 · no-case  
  Core: The AS MUST perform that step within the authenticated owner's review interaction.  
  Missing input (the suite must supply): Suite case for 6.12-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-7 · Core line 1220 · no-case  
  Core: The AS MUST NOT treat the absence of an eligible owner source or instance as malformed authorization details.  
  Missing input (the suite must supply): Suite case for 6.12-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-8 · Core line 1222 · no-case  
  Core: The AS MUST NOT return a client-visible declaration-dependent validation error for an unapproved source or stream.  
  Missing input (the suite must supply): Suite case for 6.12-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-9 · Core line 1224 · no-case  
  Core: An AS that uses public source capabilities for early validation MUST determine those capabilities independently of the owner's private connections and eligibility.  
  Missing input (the suite must supply): Suite case for 6.12-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-10 · Core line 1224 · no-case  
  Core: The AS MUST NOT derive a public capability response from protected owner state.  
  Missing input (the suite must supply): Suite case for 6.12-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-11 · Core line 1224 · no-case  
  Core: The AS MUST NOT retrieve or accept a new declaration authority merely because an authorization request names it.  
  Missing input (the suite must supply): Suite case for 6.12-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-12 · Core line 1226 · no-case  
  Core: The AS MUST treat an otherwise valid stream that has no eligible instance as unapproved.  
  Missing input (the suite must supply): Suite case for 6.12-12 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-13 · Core line 1226 · no-case  
  Core: The AS MUST refuse the detail when a required stream cannot be retained.  
  Missing input (the suite must supply): Suite case for 6.12-13 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-14 · Core line 1226 · no-case  
  Core: The AS MUST apply the existing required-stream and authorization-minimum rules before issuance.  
  Missing input (the suite must supply): Suite case for 6.12-14 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-15 · Core line 1228 · no-case  
  Core: The AS MUST NOT disclose that explanation to the client without authorization for that disclosure.  
  Missing input (the suite must supply): Suite case for 6.12-15 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-16 · Core line 1228 · no-case  
  Core: The AS MUST report an authorization refusal caused by source or instance ineligibility or failed representative-authority verification as \`access\_denied\` in the OAuth binding.  
  Missing input (the suite must supply): Suite case for 6.12-16 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-17 · Core line 1228 · no-case  
  Core: For each of these causes, the error, \`error\_description\`, parameters, and headers MUST be those of an owner or representative declining.  
  Missing input (the suite must supply): Suite case for 6.12-17 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-18 · Core line 1228 · no-case  
  Core: The AS MUST NOT release the refusal to the client before the authenticated person's interaction concludes.  
  Missing input (the suite must supply): Suite case for 6.12-18 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-19 · Core line 1230 · no-case  
  Core: The AS MUST NOT treat owner authentication alone as authorization to disclose unapproved source or instance inventory to the client.  
  Missing input (the suite must supply): Suite case for 6.12-19 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-20 · Core line 1230 · no-case  
  Core: The AS MUST limit a successful client result to the approved result defined in \[Client-visible authorization result\](\#authorization-result).  
  Missing input (the suite must supply): Suite case for 6.12-20 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-21 · Core line 1230 · no-case  
  Core: When a private validation failure requires owner interaction, the AS MUST NOT release an owner-dependent terminal result to the client before that interaction concludes.  
  Missing input (the suite must supply): Suite case for 6.12-21 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-22 · Core line 1232 · no-case  
  Core: The AS MUST apply this boundary at every supported authorization entry point, including pushed authorization requests and noninteractive requests.  
  Missing input (the suite must supply): Suite case for 6.12-22 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-23 · Core line 1232 · no-case  
  Core: Client authentication at a pushed authorization endpoint MUST NOT substitute for owner authentication.  
  Missing input (the suite must supply): Suite case for 6.12-23 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-24 · Core line 1232 · no-case  
  Core: Acceptance of a pushed request MUST NOT assert that an owner can approve it.  
  Missing input (the suite must supply): Suite case for 6.12-24 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-25 · Core line 1232 · no-case  
  Core: The AS MUST use the pushed-request binding's validation and response rules without returning an owner-interaction error at that endpoint.  
  Missing input (the suite must supply): Suite case for 6.12-25 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-26 · Core line 1234 · no-case  
  Core: When a noninteractive request cannot proceed without owner authentication or review, the AS MUST use an error permitted by that binding for the missing interaction.  
  Missing input (the suite must supply): Suite case for 6.12-26 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-27 · Core line 1234 · no-case  
  Core: The AS MUST NOT choose that error according to source or instance eligibility.  
  Missing input (the suite must supply): Suite case for 6.12-27 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-28 · Core line 1234 · no-case  
  Core: An identity hint MUST NOT satisfy it.  
  Missing input (the suite must supply): Suite case for 6.12-28 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-30 · Core line 1236 · signed-statement  
  Core: The AS MUST prevent systematic differences in processing time from revealing that state.  
  Missing input (the target must supply): Signed statement for 6.12-30  
NOT VERIFIED · 6.12-32 · Core line 1238 · no-case  
  Core: The AS MUST apply this boundary before it resolves owner-specific source or instance eligibility for final owner review (Section 7).  
  Missing input (the suite must supply): Suite case for 6.12-32 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-33 · Core line 1238 · no-case  
  Core: A failed or stale eligibility check MUST remain within authenticated review until that interaction concludes.  
  Missing input (the suite must supply): Suite case for 6.12-33 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.12-34 · Core line 1238 · no-case  
  Core: The AS MUST NOT expose the failed instance or the reason for its ineligibility in the client result.  
  Missing input (the suite must supply): Suite case for 6.12-34 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.13-1 · Core line 1244 · no-case  
  Core: The AS MUST expand presets, views, and wildcards against the retained declaration before applying owner choices.  
  Missing input (the suite must supply): Suite case for 6.13-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.13-2 · Core line 1244 · no-case  
  Core: It MUST resolve the request into explicit grant constraints before final approval.  
  Missing input (the suite must supply): Suite case for 6.13-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.13-3 · Core line 1244 · no-case  
  Core: It MUST preserve the client identity associated with the authorization request.  
  Missing input (the suite must supply): Suite case for 6.13-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.14-1 · Core line 1248 · no-case  
  Core: The AS MUST compute the ceiling before owner narrowing and minimum checks.  
  Missing input (the suite must supply): Suite case for 6.14-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.14-2 · Core line 1248 · no-case  
  Core: The AS MUST NOT resolve outside those limits.  
  Missing input (the suite must supply): Suite case for 6.14-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.14-3 · Core line 1250 · no-case  
  Core: The schema-required fields here are the set that the AS freezes as the stream's \`required\_fields\`; the AS MUST use that same set for the field ceiling, owner narrowing, and grant issuance.  
  Missing input (the suite must supply): Suite case for 6.14-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.14-4 · Core line 1250 · no-case  
  Core: The AS MUST NOT infer a client requirement from a schema-required property.  
  Missing input (the suite must supply): Suite case for 6.14-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.14-5 · Core line 1250 · no-case  
  Core: It MUST retain each required stream or refuse the authorization.  
  Missing input (the suite must supply): Suite case for 6.14-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.14-6 · Core line 1252 · no-case  
  Core: The AS MUST refuse issuance when the owner approves no streams.  
  Missing input (the suite must supply): Suite case for 6.14-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.14-7 · Core line 1252 · no-case  
  Core: It MUST NOT add another source, stream, instance, field, or resource to compensate for a refused selection.  
  Missing input (the suite must supply): Suite case for 6.14-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.14-8 · Core line 1254 · no-case  
  Core: It MUST show the resolved disclosure and commitments before final approval.  
  Missing input (the suite must supply): Suite case for 6.14-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.14-9 · Core line 1254 · no-case  
  Core: It MUST NOT present optional selections as compulsory.  
  Missing input (the suite must supply): Suite case for 6.14-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-1 · Core line 1258 · no-case  
  Core: The AS MUST recognize only \`fields\` and \`time\_range\` inside \`minimum\`.  
  Missing input (the suite must supply): Suite case for 6.15-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-2 · Core line 1258 · no-case  
  Core: It MUST reject empty minimum objects, unknown minimum members, duplicate field names, and fields outside the stream's field ceiling.  
  Missing input (the suite must supply): Suite case for 6.15-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-3 · Core line 1258 · no-case  
  Core: A supplied \`minimum.fields\` MUST be a non-empty array of declared top-level field names.  
  Missing input (the suite must supply): Suite case for 6.15-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-4 · Core line 1260 · no-case  
  Core: For a retained stream, the AS MUST include every \`minimum.fields\` member in the resolved field selection.  
  Missing input (the suite must supply): Suite case for 6.15-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-5 · Core line 1260 · no-case  
  Core: The AS MUST NOT treat a schema's \`required\` array as \`minimum.fields\`.  
  Missing input (the suite must supply): Suite case for 6.15-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-6 · Core line 1262 · no-case  
  Core: A supplied \`minimum.time\_range\` MUST contain both \`since\` and \`until\`.  
  Missing input (the suite must supply): Suite case for 6.15-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-7 · Core line 1262 · no-case  
  Core: Each bound MUST have the type of the stream's retained \`consent\_time\_field\` and MUST be valid under \[Time constraint semantics\](\#time-constraint-semantics).  
  Missing input (the suite must supply): Suite case for 6.15-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-8 · Core line 1262 · no-case  
  Core: \`since\` MUST be before \`until\`.  
  Missing input (the suite must supply): Suite case for 6.15-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1262-4 · Core line 1262 · no-case  
  Core: The AS MUST NOT convert or round a bound.  
  Missing input (the suite must supply): Suite case for 6.R1262-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-9 · Core line 1262 · no-case  
  Core: The AS MUST reject a minimum window outside the requested time window or on a stream without \`consent\_time\_field\`.  
  Missing input (the suite must supply): Suite case for 6.15-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-10 · Core line 1262 · no-case  
  Core: It MUST resolve a retained stream to a time window containing the entire minimum window.  
  Missing input (the suite must supply): Suite case for 6.15-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-11 · Core line 1266 · no-case  
  Core: The AS MUST refuse issuance if an owner-approved required stream cannot meet its minimum.  
  Missing input (the suite must supply): Suite case for 6.15-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-12 · Core line 1266 · no-case  
  Core: The OAuth binding MUST report this refusal as \`access\_denied\`.  
  Missing input (the suite must supply): Suite case for 6.15-12 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-13 · Core line 1266 · no-case  
  Core: Error descriptions MUST NOT reveal unapproved source, instance, record, or field existence.  
  Missing input (the suite must supply): Suite case for 6.15-13 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-14 · Core line 1268 · no-case  
  Core: The AS MUST NOT require records to exist to satisfy an authorization minimum.  
  Missing input (the suite must supply): Suite case for 6.15-14 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-16 · Core line 1270 · no-case  
  Core: The AS MUST distinguish validation of a minimum's syntax and declared capability from satisfaction of that minimum by the owner's approved selection.  
  Missing input (the suite must supply): Suite case for 6.15-16 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-17 · Core line 1270 · no-case  
  Core: The AS MUST apply \[Authorization privacy boundary\](\#authorization-privacy) to each check.  
  Missing input (the suite must supply): Suite case for 6.15-17 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.15-18 · Core line 1270 · no-case  
  Core: The AS MUST NOT test record presence, collection status, or data completeness to decide whether the minimum is satisfied.  
  Missing input (the suite must supply): Suite case for 6.15-18 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-1 · Core line 1274 · no-case  
  Core: The AS MUST NOT interpret narrower access as recipient acceptance of a new purpose or retention obligation.  
  Missing input (the suite must supply): Suite case for 6.16-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-2 · Core line 1274 · no-case  
  Core: It MUST resolve purpose and retention from the current request or applicable recipient-authorized standing terms before owner approval.  
  Missing input (the suite must supply): Suite case for 6.16-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-3 · Core line 1274 · no-case  
  Core: It MUST retain the evidence identifying those terms and their version with the consent evidence.  
  Missing input (the suite must supply): Suite case for 6.16-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-4 · Core line 1276 · no-case  
  Core: An AS MUST NOT treat a capability advertisement or owner-authored condition alone as recipient acceptance.  
  Missing input (the suite must supply): Suite case for 6.16-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-5 · Core line 1276 · no-case  
  Core: When an owner condition is not covered by recipient authority, the AS MUST refuse issuance or obtain recipient acceptance before presenting the revised final approval.  
  Missing input (the suite must supply): Suite case for 6.16-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-6 · Core line 1278 · no-case  
  Core: An AS MUST NOT claim that an unrepresented owner condition is a Core grant constraint.  
  Missing input (the suite must supply): Suite case for 6.16-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-8 · Core line 1280 · no-case  
  Core: The AS MUST NOT change \`access\_mode\` merely as a consequence of narrowing data.  
  Missing input (the suite must supply): Suite case for 6.16-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-9 · Core line 1282 · no-case  
  Core: The AS MUST include the resolved purpose in final owner review.  
  Missing input (the suite must supply): Suite case for 6.16-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-10 · Core line 1282 · no-case  
  Core: It MUST include that purpose in the grant.  
  Missing input (the suite must supply): Suite case for 6.16-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-11 · Core line 1282 · no-case  
  Core: If retention is specified, the AS MUST include it in final owner review.  
  Missing input (the suite must supply): Suite case for 6.16-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-12 · Core line 1282 · no-case  
  Core: It MUST include that retention in the grant.  
  Missing input (the suite must supply): Suite case for 6.16-12 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-21 · Core line 1282 · no-case  
  Core: If grant expiry is specified, the AS MUST include it in final owner review.  
  Missing input (the suite must supply): Suite case for 6.16-21 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-13 · Core line 1282 · no-case  
  Core: It MUST include that expiry in the grant.  
  Missing input (the suite must supply): Suite case for 6.16-13 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-14 · Core line 1282 · no-case  
  Core: The AS MUST include any processing permissions in final owner review and in the grant, as \[Processing permissions\](\#processing-permissions) defines.  
  Missing input (the suite must supply): Suite case for 6.16-14 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-15 · Core line 1284 · no-case  
  Core: The AS MUST state during final owner review that ordinary access does not authorize the client to disclose PDPP data to an independent recipient.  
  Missing input (the suite must supply): Suite case for 6.16-15 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-16 · Core line 1284 · no-case  
  Core: The AS MUST distinguish that restriction from processing by parties acting for the client under \[Downstream holders\](\#downstream-holders).  
  Missing input (the suite must supply): Suite case for 6.16-16 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-17 · Core line 1284 · no-case  
  Core: The AS MUST NOT describe this client duty as technical prevention of onward disclosure.  
  Missing input (the suite must supply): Suite case for 6.16-17 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1286-1 · Core line 1286 · no-case  
  Core: Final owner review MUST also show what happens to held data after the grant ends, as \[Held data after a grant ends\](\#held-data) defines:  
  Missing input (the suite must supply): Suite case for 6.R1286-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1288-1 · Core line 1288 · no-case  
  Core: for a grant without a processing permission, that the client may keep using the data it received for the approved purpose, unless the owner asks for deletion;  
  Missing input (the suite must supply): Suite case for 6.R1288-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1289-1 · Core line 1289 · no-case  
  Core: for a grant that carries a processing permission, that the client may keep that data but has no ordinary surviving use of it. Continued processing is limited to already-issued processing authority within the defining profile's cessation bound and any earlier applicable deadline;  
  Missing input (the suite must supply): Suite case for 6.R1289-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1290-1 · Core line 1290 · no-case  
  Core: the retention limit, or, when the grant has no \`retention\`, that there is no stated limit and the client may keep the data until it receives a deletion request;  
  Missing input (the suite must supply): Suite case for 6.R1290-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1291-1 · Core line 1291 · no-case  
  Core: that the owner can ask for deletion at any time while the client may hold the data;  
  Missing input (the suite must supply): Suite case for 6.R1291-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1292-1 · Core line 1292 · no-case  
  Core: that the client learns of a deletion request made at the AS only when it next obtains an answer from the AS. The client attempts one at least once a day while it runs, retrying hourly after a failed attempt and at least daily during a long outage (\[Positive assessment and reconciliation\](\#reconciliation));  
  Missing input (the suite must supply): Suite case for 6.R1292-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1293-1 · Core line 1293 · no-case  
  Core: that an attempt is not an answer, and that there is no maximum delivery delay;  
  Missing input (the suite must supply): Suite case for 6.R1293-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1294-1 · Core line 1294 · no-case  
  Core: that a client that is not running does not check, and learns of a deletion request only when it next runs and checks;  
  Missing input (the suite must supply): Suite case for 6.R1294-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1295-1 · Core line 1295 · no-case  
  Core: that, if the AS stops answering for good, the client of a grant without a processing permission may keep and use the data for the approved purpose indefinitely when the grant states no retention limit;  
  Missing input (the suite must supply): Suite case for 6.R1295-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1296-1 · Core line 1296 · no-case  
  Core: that, for a grant that carries a processing permission, the AS's silence lets the client keep the data but never extends processing authority or permits ordinary use;  
  Missing input (the suite must supply): Suite case for 6.R1296-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1297-1 · Core line 1297 · no-case  
  Core: that a deletion covers all data the client received under the grant, its derivatives, and copies held by processors and in backups, subject to the exclusions and legal-retention exception in \[Erasure\](\#erasure);  
  Missing input (the suite must supply): Suite case for 6.R1297-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.R1298-1 · Core line 1298 · no-case  
  Core: that the client's stated retention limit, if any, bounds this, and that the owner can decline a grant that states none;  
  Missing input (the suite must supply): Suite case for 6.R1298-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.R1299-1 · Core line 1299 · no-case  
  Core: that, if the client offers deletion, choosing it inside the client binds the client at once as an instruction, but is not instant physical deletion.  
  Missing input (the suite must supply): Suite case for 6.R1299-1 (passive); no case asserts this record yet  
NOT VERIFIED · 6.16-19 · Core line 1301 · no-case  
  Core: The AS MUST complete required-stream and minimum checks before issuing a grant or a client token.  
  Missing input (the suite must supply): Suite case for 6.16-19 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.16-20 · Core line 1301 · no-case  
  Core: It MUST NOT issue a temporary overbroad grant while choices are unresolved.  
  Missing input (the suite must supply): Suite case for 6.16-20 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.5-1a · Core line 1445 · no-case  
  Core: authenticate each listed grantor;  
  Missing input (the suite must supply): Suite case for 7.5-1a (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.5-1b · Core line 1446 · no-case  
  Core: verify, before showing a prospective grantor any subject-specific information or accepting their approval, that the grantor may approve the complete proposed disclosure under an explicit deployment or profile policy.  
  Missing input (the suite must supply): Suite case for 7.5-1b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.5-1c · Core line 1446 · no-case  
  Core: The AS MUST reject approval when verification fails.  
  Missing input (the suite must supply): Suite case for 7.5-1c (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.5-1d · Core line 1447 · no-case  
  Core: show each grantor, on the approval surface, that they approve on the subject's behalf and in which capacity;  
  Missing input (the suite must supply): Suite case for 7.5-1d (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.5-1e · Core line 1448 · no-case  
  Core: bind each grantor and capacity into the final approval artifact with the other decision fields;  
  Missing input (the suite must supply): Suite case for 7.5-1e (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.5-1f · Core line 1449 · no-case  
  Core: never record a grantor's identity as the subject.  
  Missing input (the suite must supply): Suite case for 7.5-1f (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.0-1 · Core line 1333 · no-case  
  Core: Without such a credential, the AS MUST accept at most one \`https://pdpp.dev/data-access\` element in an authorization request.  
  Missing input (the suite must supply): Suite case for 7.0-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.0-2 · Core line 1333 · no-case  
  Core: It MUST reject a request with more than one with \`invalid\_authorization\_details\`.  
  Missing input (the suite must supply): Suite case for 7.0-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.2-2 · Core line 1405 · no-case  
  Core: The AS MUST include \`required\_fields\` in every StreamGrant, including when its value is an empty array.  
  Missing input (the suite must supply): Suite case for 7.2-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.2-3 · Core line 1405 · no-case  
  Core: The AS MUST freeze this set at issuance.  
  Missing input (the suite must supply): Suite case for 7.2-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.2-4 · Core line 1405 · no-case  
  Core: The AS MUST NOT change the set when it refreshes a token or returns a later authorization result.  
  Missing input (the suite must supply): Suite case for 7.2-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.2-5 · Core line 1407 · no-case  
  Core: The AS MUST return the same \`required\_fields\` set in the complete grant delivered to the client and to the authenticated RS.  
  Missing input (the suite must supply): Suite case for 7.2-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.2-6 · Core line 1411 · no-case  
  Core: Before the final approval surface is shown, the AS MUST resolve omitted \`instance\_ids\` to exact eligible instance handles or require an explicit owner choice.  
  Missing input (the suite must supply): Suite case for 7.2-6 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.2-7 · Core line 1411 · no-case  
  Core: The final approval artifact MUST include the exact resolved \`instance\_ids\`, stream names, fields, \`required\_fields\`, resources, temporal field, \`since\` stated as inclusive, \`until\` stated as exclusive, purpose, retention, processing permissions, client identity, and grant expiry.  
  Missing input (the suite must supply): Suite case for 7.2-7 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.2-8 · Core line 1411 · no-case  
  Core: For purpose, it MUST include the exact \`purpose\_code\` and any \`purpose\_description\`.  
  Missing input (the suite must supply): Suite case for 7.2-8 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.2-9 · Core line 1411 · no-case  
  Core: The client identity it includes MUST cover the client display metadata actually rendered on the final review surface.  
  Missing input (the suite must supply): Suite case for 7.2-9 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.2-10 · Core line 1411 · no-case  
  Core: If \`client\_claims\` are rendered during final review, the final approval artifact and review revision MUST also bind the normalized exact claims with client attribution.  
  Missing input (the suite must supply): Suite case for 7.2-10 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.2-11 · Core line 1411 · no-case  
  Core: For each declaration display value that final review renders, the final approval artifact and review revision MUST also bind which value it is and the exact string shown.  
  Missing input (the suite must supply): Suite case for 7.2-11 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.2-12 · Core line 1411 · no-case  
  Core: For a value chosen from a language map, they MUST bind the chosen language tag, not the whole map (see \[Display language\](\#display-language)).  
  Missing input (the suite must supply): Suite case for 7.2-12 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.2-14 · Core line 1411 · no-case  
  Core: Retained consent evidence MUST preserve these bindings.  
  Missing input (the suite must supply): Suite case for 7.2-14 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.2-15 · Core line 1411 · no-case  
  Core: The approval mutation MUST bind to an immutable review revision or digest over the authorization decision fields and the bound display text.  
  Missing input (the suite must supply): Suite case for 7.2-15 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.2-16 · Core line 1411 · no-case  
  Core: \`client\_claims\` and bound display text MUST remain outside the resolved grant and RS enforcement.  
  Missing input (the suite must supply): Suite case for 7.2-16 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.2-17 · Core line 1411 · no-case  
  Core: If instance eligibility or the reviewed revision becomes stale before approval, the AS MUST reject approval and require a new review.  
  Missing input (the suite must supply): Suite case for 7.2-17 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.3-1 · Core line 1415 · no-case  
  Core: The AS MUST return one \`authorization\_details\` element per covered grant in every successful OAuth token response that issues a client access token, including refresh responses.  
  Missing input (the suite must supply): Suite case for 7.3-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.3-2 · Core line 1415 · no-case  
  Core: Each element MUST contain \`type\` equal to \`https://pdpp.dev/data-access\` and \`grant\` containing the complete immutable grant defined by this section.  
  Missing input (the suite must supply): Suite case for 7.3-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.3-3 · Core line 1415 · no-case  
  Core: The AS MUST NOT substitute the original selection request or a lossy summary.  
  Missing input (the suite must supply): Suite case for 7.3-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.3-4 · Core line 1417 · no-case  
  Core: The result MUST include source provenance, declaration revision, resolved streams, instance handles, fields, the frozen required-field subsets, resource and time constraints, recipient commitments, access mode, and processing permissions and grant expiry when present.  
  Missing input (the suite must supply): Suite case for 7.3-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.3-5 · Core line 1417 · no-case  
  Core: Omitted optional streams are not grants and MUST NOT appear as authorized in the result.  
  Missing input (the suite must supply): Suite case for 7.3-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.3-9 · Core line 1421 · no-case  
  Core: For a credential that a companion binding defines to cover several grants, the AS MUST return every covered grant as a separate element.  
  Missing input (the suite must supply): Suite case for 7.3-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.3-10 · Core line 1421 · no-case  
  Core: It MUST NOT merge fields, instances, or resources across grants.  
  Missing input (the suite must supply): Suite case for 7.3-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.3-12 · Core line 1423 · no-case  
  Core: The AS MUST return the same resolved grant facts to the client and to an authenticated RS, apart from token-specific active-state and expiry fields.  
  Missing input (the suite must supply): Suite case for 7.3-12 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.3-13 · Core line 1423 · no-case  
  Core: The AS MUST protect result delivery as part of the authenticated OAuth exchange.  
  Missing input (the suite must supply): Suite case for 7.3-13 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.3-14 · Core line 1425 · no-case  
  Core: The AS MUST NOT include inventory for unapproved sources or instances.  
  Missing input (the suite must supply): Suite case for 7.3-14 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.4-1 · Core line 1429 · no-case  
  Core: The AS MUST give different clients different identifiers for the same subject, grantor, or instance.  
  Missing input (the suite must supply): Suite case for 7.4-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.4-2 · Core line 1429 · no-case  
  Core: It MUST give one client the same identifier for that subject, grantor, or instance in every grant and response, and MUST NOT reassign the identifier to another subject, grantor, or instance.  
  Missing input (the suite must supply): Suite case for 7.4-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.4-2b · Core line 1429 · no-case  
  Core: It MUST give one client the same identifier for that subject, grantor, or instance in every grant and response, and MUST NOT reassign the identifier to another subject, grantor, or instance.  
  Missing input (the suite must supply): Suite case for 7.4-2b (exchange); no case asserts this record yet  
NOT VERIFIED · 7.4-3 · Core line 1429 · no-case  
  Core: The identifier MUST NOT be reversible by clients: a client cannot derive the internal identifier, or another client's identifier, from it.  
  Missing input (the suite must supply): Suite case for 7.4-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1477-0 · Core line 1477 · no-case  
  Core: The current persisted-authorization-state reader MUST reject any persisted authorization state whose version or shape it cannot validate against a supported contract before its caller continues introspection or route handling.  
  Missing input (the suite must supply): Suite case for 7-1477-0 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-1477-1 · Core line 1477 · no-case  
  Core: The reader MUST NOT reconstruct missing authorization or binding facts from current configuration.  
  Missing input (the suite must supply): Suite case for 7-1477-1 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-1477-2 · Core line 1477 · no-case  
  Core: A deployment that cannot support or explicitly migrate such state MUST require fresh consent.  
  Missing input (the suite must supply): Suite case for 7-1477-2 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.8-1 · Core line 1483 · no-case  
  Core: The first token MUST have a finite expiration, set by AS local policy and, when the grant has \`expires\_at\`, no later than \`expires\_at\`.  
  Missing input (the suite must supply): Suite case for 7.8-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.8-3 · Core line 1483 · no-case  
  Core: After the window ends, no access token carries the grant, and introspection MUST NOT report the grant active for reads.  
  Missing input (the suite must supply): Suite case for 7.8-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.8-4 · Core line 1483 · no-case  
  Core: After first issuance, the AS MUST reject further access-token issuance against the consumed grant, except a successor access token from the same refresh-token family issued before the window ends.  
  Missing input (the suite must supply): Suite case for 7.8-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.9-1 · Core line 1492 · no-case  
  Core: When a grant is revoked, read access ends and the AS MUST issue no further processing authority under it.  
  Missing input (the suite must supply): Suite case for 7.9-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.9-2 · Core line 1493 · no-case  
  Core: The AS MUST NOT issue processing authority that outlasts it.  
  Missing input (the suite must supply): Suite case for 7.9-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.9-3 · Core line 1495 · no-case  
  Core: An erasure instruction is the exception: from its effective time, the AS MUST issue no further processing authority, under any grant of the same client, that permits use of the data the instruction covers (\[Erasure\](\#erasure)).  
  Missing input (the suite must supply): Suite case for 7.9-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.9-4 · Core line 1495 · no-case  
  Core: Authority MUST NOT outlast a known future effective time of an advance instruction.  
  Missing input (the suite must supply): Suite case for 7.9-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.12-2 · Core line 1530 · no-case  
  Core: On that surface the AS MUST state that \`delete\` makes the client delete its copy from the old grant, subject to the exclusions in \[Erasure\](\#erasure).  
  Missing input (the suite must supply): Suite case for 7.12-2 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.12-3 · Core line 1530 · no-case  
  Core: It MUST state that \`keep\` leaves the client's existing copy usable under the old grant's surviving-use terms, including data that the new grant does not cover.  
  Missing input (the suite must supply): Suite case for 7.12-3 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-1375-5 · Core line 1375 · no-case  
  Core: This contract requires exactly \`0.1.0\`.  
  Missing input (the suite must supply): Suite case for 7-1375-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1376-4 · Core line 1376 · no-case  
  Core: Unique identifier.  
  Missing input (the suite must supply): Suite case for 7-1376-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1378-4 · Core line 1378 · no-case  
  Core: Exactly \`{ id }\`.  
  Missing input (the suite must supply): Suite case for 7-1378-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1378-5 · Core line 1378 · no-case  
  Core: The \`subject.id\` is an opaque string, unique within the issuing AS's namespace.  
  Missing input (the suite must supply): Suite case for 7-1378-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1378-6 · Core line 1378 · no-case  
  Core: It is the subject's pairwise identifier for the grant's client (see \[Pairwise identifiers\](\#pairwise-identifiers)).  
  Missing input (the suite must supply): Suite case for 7-1378-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1379-4 · Core line 1379 · no-case  
  Core: Exactly \`{ client\_id }\` or \`{ client\_id, client\_display }\`.  
  Missing input (the suite must supply): Suite case for 7-1379-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1379-5 · Core line 1379 · no-case  
  Core: \`client\_display\`, when retained, contains requester metadata presented during consent.  
  Missing input (the suite must supply): Suite case for 7-1379-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1379-7 · Core line 1379 · no-case  
  Core: A displayed \`policy\_uri\` or \`tos\_uri\` is retained as its exact URI target.  
  Missing input (the suite must supply): Suite case for 7-1379-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1380-4 · Core line 1380 · no-case  
  Core: Exact \`{ kind, id }\` retained from the accepted SourceDeclaration.  
  Missing input (the suite must supply): Suite case for 7-1380-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1381-4 · Core line 1381 · no-case  
  Core: \`{ version }\` records the opaque revision of the exact declaration snapshot used for consent and issuance.  
  Missing input (the suite must supply): Suite case for 7-1381-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1382-4 · Core line 1382 · no-case  
  Core: Machine-readable purpose (see Appendix A).  
  Missing input (the suite must supply): Suite case for 7-1382-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1383-5 · Core line 1383 · no-case  
  Core: Present whenever \`purpose\_code\` is outside Appendix A.  
  Missing input (the suite must supply): Suite case for 7-1383-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1384-4 · Core line 1384 · no-case  
  Core: \`single\_use\` or \`continuous\`.  
  Missing input (the suite must supply): Suite case for 7-1384-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1385-4 · Core line 1385 · no-case  
  Core: The exact set of processing permissions the owner approved, as unique absolute URIs.  
  Missing input (the suite must supply): Suite case for 7-1385-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1385-5 · Core line 1385 · no-case  
  Core: Present only when non-empty; absent means none.  
  Missing input (the suite must supply): Suite case for 7-1385-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1386-5 · Core line 1386 · no-case  
  Core: Always expanded; no wildcards.  
  Missing input (the suite must supply): Suite case for 7-1386-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1389-5 · Core line 1389 · no-case  
  Core: Required when \`processing\_permissions\` includes \`https://pdpp.dev/processing/ai\_training\`.  
  Missing input (the suite must supply): Suite case for 7-1389-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1390-4 · Core line 1390 · no-case  
  Core: Present only when representatives approved on the subject's behalf.  
  Missing input (the suite must supply): Suite case for 7-1390-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1390-5 · Core line 1390 · no-case  
  Core: When present, this is a non-empty list of distinct approving representatives.  
  Missing input (the suite must supply): Suite case for 7-1390-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1390-8 · Core line 1390 · no-case  
  Core: Each entry is exactly \`{ id, capacity }\`.  
  Missing input (the suite must supply): Suite case for 7-1390-8 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1390-9 · Core line 1390 · no-case  
  Core: \`id\` is an opaque identifier of the approving person, unique within the issuing AS's namespace.  
  Missing input (the suite must supply): Suite case for 7-1390-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1390-10 · Core line 1390 · no-case  
  Core: Like \`subject.id\`, it is pairwise for the grant's client (see \[Pairwise identifiers\](\#pairwise-identifiers)).  
  Missing input (the suite must supply): Suite case for 7-1390-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1390-11 · Core line 1390 · no-case  
  Core: \`capacity\` is an absolute URI that names the basis on which that person approved, such as a parental or legal-representative capacity defined by a profile or deployment.  
  Missing input (the suite must supply): Suite case for 7-1390-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1391-6 · Core line 1391 · no-case  
  Core: An extension cannot widen what the grant authorizes or weaken Core semantics.  
  Missing input (the suite must supply): Suite case for 7-1391-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1391-7 · Core line 1391 · no-case  
  Core: A processing permission is carried only in \`processing\_permissions\`, never in \`extensions\`.  
  Missing input (the suite must supply): Suite case for 7-1391-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.2-18 · Core line 1397 · no-case  
  Core: Unique stream name within the grant.  
  Missing input (the suite must supply): Suite case for 7.2-18 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1397-5 · Core line 1397 · no-case  
  Core: Always concrete; no wildcards in issued grants.  
  Missing input (the suite must supply): Suite case for 7-1397-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1398-4 · Core line 1398 · no-case  
  Core: Unique non-empty opaque instance handles.  
  Missing input (the suite must supply): Suite case for 7-1398-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1398-5 · Core line 1398 · no-case  
  Core: A handle is scoped to issuer, subject, and client, is unique across sources, names the same instance in every stream of its source, and is pairwise (see \[Pairwise identifiers\](\#pairwise-identifiers)).  
  Missing input (the suite must supply): Suite case for 7-1398-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1399-4 · Core line 1399 · no-case  
  Core: Unique non-empty resolved field allowlist, authoritative for RS enforcement.  
  Missing input (the suite must supply): Suite case for 7-1399-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1399-5 · Core line 1399 · no-case  
  Core: Includes every \`required\_fields\` entry.  
  Missing input (the suite must supply): Suite case for 7-1399-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1399-6 · Core line 1399 · no-case  
  Core: Top-level field names only.  
  Missing input (the suite must supply): Suite case for 7-1399-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1400-4 · Core line 1400 · no-case  
  Core: Unique top-level field names forming the schema-required consent floor frozen from the retained declaration.  
  Missing input (the suite must supply): Suite case for 7-1400-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1400-5 · Core line 1400 · no-case  
  Core: Every entry is also in \`fields\`.  
  Missing input (the suite must supply): Suite case for 7-1400-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1400-6 · Core line 1400 · no-case  
  Core: An empty array represents an empty floor.  
  Missing input (the suite must supply): Suite case for 7-1400-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1401-4 · Core line 1401 · no-case  
  Core: The declared \`cursor\_field\` when its schema format is \`date\` or \`date-time\` and \`fields\` includes it; otherwise absent.  
  Missing input (the suite must supply): Suite case for 7-1401-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1402-4 · Core line 1402 · no-case  
  Core: Frozen \`{ field, type, since?, until? }\` resolved from the retained declaration.  
  Missing input (the suite must supply): Suite case for 7-1402-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1402-5 · Core line 1402 · no-case  
  Core: \`field\` and \`type\` are required and at least one bound is present.  
  Missing input (the suite must supply): Suite case for 7-1402-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1402-6 · Core line 1402 · no-case  
  Core: \`type\` is \`date\` or \`date-time\`; the AS sets it at issuance from the field's format in the retained declaration.  
  Missing input (the suite must supply): Suite case for 7-1402-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1402-7 · Core line 1402 · no-case  
  Core: Each bound has that type.  
  Missing input (the suite must supply): Suite case for 7-1402-7 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1403-4 · Core line 1403 · no-case  
  Core: Authorized record IDs in canonical key string encoding.  
  Missing input (the suite must supply): Suite case for 7-1403-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1403-5 · Core line 1403 · no-case  
  Core: Present only when \`instance\_ids\` has exactly one handle.  
  Missing input (the suite must supply): Suite case for 7-1403-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1431-2 · Core line 1431 · no-case  
  Core: When a representative listed in \`grantors\` authenticates, \`sub\` is that representative's pairwise identifier, the same value as their \`grantors\[\].id\`, and not the subject's.  
  Missing input (the suite must supply): Suite case for 7-1431-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1435-3 · Core line 1435 · no-case  
  Core: An introspection result or grant that the AS returns to a client carries only that client's pairwise identifiers.  
  Missing input (the suite must supply): Suite case for 7-1435-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1451-1 · Core line 1451 · no-case  
  Core: The AS establishes a person's current authority when such an operation is requested.  
  Missing input (the suite must supply): Suite case for 7-1451-1 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-1453-0 · Core line 1453 · no-case  
  Core: An AS that does not support representative approval never issues a grant with \`grantors\`.  
  Missing input (the suite must supply): Suite case for 7-1453-0 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.14-1 · Core line 1558 · no-case  
  Core: ASs and clients MUST enforce these limits using conservative time bounds that include clock uncertainty.  
  Missing input (the suite must supply): Suite case for 7.14-1 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-1 · Core line 1566 · no-case  
  Core: The AS MUST obtain an explicit disposition for each grant in the action's scope.  
  Missing input (the suite must supply): Suite case for 7.15-1 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-2 · Core line 1566 · no-case  
  Core: Before the final step, the AS MUST list the complete affected set and distinguish grants it will end from ended grants whose held-data disposition it will record.  
  Missing input (the suite must supply): Suite case for 7.15-2 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-4 · Core line 1572 · no-case  
  Core: The AS MUST show the owner that the grant ended and why, and MUST offer the disposition until the owner chooses.  
  Missing input (the suite must supply): Suite case for 7.15-4 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-4b · Core line 1572 · no-case  
  Core: The AS MUST show the owner that the grant ended and why, and MUST offer the disposition until the owner chooses.  
  Missing input (the suite must supply): Suite case for 7.15-4b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-5 · Core line 1574 · no-case  
  Core: Before an AS stops answering lifecycle queries for good, it MUST offer the owner a disposition for every grant whose held data may remain.  
  Missing input (the suite must supply): Suite case for 7.15-5 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-6 · Core line 1574 · no-case  
  Core: It MUST show each disposition as offered, recorded, sent, or receipt reported.  
  Missing input (the suite must supply): Suite case for 7.15-6 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-7 · Core line 1574 · no-case  
  Core: It MUST warn the owner about each \`delete\` that no client has received yet: once the AS stops answering, the client cannot learn of it.  
  Missing input (the suite must supply): Suite case for 7.15-7 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-8 · Core line 1576 · no-case  
  Core: Any interface through which the owner ends a grant, including a programmatic or MCP interface, MUST require an explicit disposition for every grant in the action's scope.  
  Missing input (the suite must supply): Suite case for 7.15-8 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-9 · Core line 1576 · no-case  
  Core: The AS MUST reject a request that lacks one and MUST NOT apply a default.  
  Missing input (the suite must supply): Suite case for 7.15-9 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-9b · Core line 1576 · no-case  
  Core: The AS MUST reject a request that lacks one and MUST NOT apply a default.  
  Missing input (the suite must supply): Suite case for 7.15-9b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-10 · Core line 1576 · no-case  
  Core: On an interactive surface, the AS MUST present \`keep\` and \`delete\` before the final step, with neither preselected.  
  Missing input (the suite must supply): Suite case for 7.15-10 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-11 · Core line 1576 · no-case  
  Core: For \`keep\`, the AS MUST show the surviving-use terms and the retention limit.  
  Missing input (the suite must supply): Suite case for 7.15-11 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-12 · Core line 1576 · no-case  
  Core: For \`delete\`, it MUST show the statements that \[Erasure\](\#erasure) requires.  
  Missing input (the suite must supply): Suite case for 7.15-12 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-13 · Core line 1578 · no-case  
  Core: The AS MUST durably record the election as an erasure instruction whose effective time is the end of the grant.  
  Missing input (the suite must supply): Suite case for 7.15-13 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-14 · Core line 1578 · no-case  
  Core: Before that time, the election alone MUST NOT revoke the grant, prohibit use, or prohibit issuance of processing authority.  
  Missing input (the suite must supply): Suite case for 7.15-14 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-15 · Core line 1578 · no-case  
  Core: An immediate erasure request for the same grant MUST end the grant and make that instruction effective at that ending.  
  Missing input (the suite must supply): Suite case for 7.15-15 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-16 · Core line 1578 · no-case  
  Core: It MUST retain the instruction identifier and original acceptance record.  
  Missing input (the suite must supply): Suite case for 7.15-16 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-17 · Core line 1578 · no-case  
  Core: While held data of an ended grant may remain (\[Lifecycle durability\](\#lifecycle-durability)), the AS MUST let the owner request its erasure.  
  Missing input (the suite must supply): Suite case for 7.15-17 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.15-18 · Core line 1578 · no-case  
  Core: An effective instruction MUST NOT be cancelled or postponed.  
  Missing input (the suite must supply): Suite case for 7.15-18 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.17-1 · Core line 1593 · no-case  
  Core: The AS MUST NOT return a positive assessment for a grant to which an erasure instruction applies.  
  Missing input (the suite must supply): Suite case for 7.17-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.17-2 · Core line 1593 · no-case  
  Core: The AS MUST compute every positive assessment from state ordered after every terminal event it has acknowledged (\[Lifecycle durability\](\#lifecycle-durability)).  
  Missing input (the suite must supply): Suite case for 7.17-2 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-1 · Core line 1612 · no-case  
  Core: The AS MUST record each instruction durably before acknowledging it, with an identifier, the grant, and its acceptance time (\[Lifecycle durability\](\#lifecycle-durability)).  
  Missing input (the suite must supply): Suite case for 7.18-1 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-2 · Core line 1614 · no-case  
  Core: A later \`keep\` disposition, a retry, expiry, a new grant, or reapproval MUST NOT cancel it.  
  Missing input (the suite must supply): Suite case for 7.18-2 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-1650-0 · Core line 1650 · no-case  
  Core: Processing authority. From an instruction's effective time, when it covers data that a grant of the same client carrying a processing permission also covers, the AS MUST issue no further processing authority for that data (\[Read access and processing authority\](\#processing-authority)).  
  Missing input (the suite must supply): Suite case for 7-1650-0 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.18-20 · Core line 1650 · no-case  
  Core: The AS MUST show the owner the time by which that processing stops under the defining profile, for example "training on this data stops by 21:40".  
  Missing input (the suite must supply): Suite case for 7.18-20 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-1652-0 · Core line 1652 · no-case  
  Core: AS records and owner statements. For each instruction, the AS MUST record separately its acceptance time and the time it first returned the instruction in a lifecycle answer.  
  Missing input (the suite must supply): Suite case for 7-1652-0 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-23 · Core line 1652 · no-case  
  Core: It MUST also record, separately, the receipt time and any completion or exception that a client reports.  
  Missing input (the suite must supply): Suite case for 7.18-23 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-24 · Core line 1652 · no-case  
  Core: When the owner chooses \`delete\`, the AS MUST state the applicable scope and exceptions.  
  Missing input (the suite must supply): Suite case for 7.18-24 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-25 · Core line 1652 · no-case  
  Core: It MUST state that the client learns of the instruction only when it obtains an answer from the AS, which it attempts daily while it runs.  
  Missing input (the suite must supply): Suite case for 7.18-25 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-26 · Core line 1652 · no-case  
  Core: It MUST state that an attempt is not an answer, and that there is no maximum delivery delay.  
  Missing input (the suite must supply): Suite case for 7.18-26 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-27 · Core line 1652 · no-case  
  Core: It MUST state what happens if the AS stops answering for good before the client receives the instruction.  
  Missing input (the suite must supply): Suite case for 7.18-27 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-28 · Core line 1652 · no-case  
  Core: For a grant that carries a processing permission, it MUST state that the client may keep the data but gains no use or processing authority.  
  Missing input (the suite must supply): Suite case for 7.18-28 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-29 · Core line 1652 · no-case  
  Core: The AS MUST describe these as duties of conforming clients, not proof of remote deletion.  
  Missing input (the suite must supply): Suite case for 7.18-29 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-30 · Core line 1654 · no-case  
  Core: The AS MUST NOT show a receipt-based deletion deadline calculated from its acceptance time or from its first return of the instruction.  
  Missing input (the suite must supply): Suite case for 7.18-30 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-31 · Core line 1654 · no-case  
  Core: It MUST show which stages it has recorded: requested, sent, receipt reported, and completion or exception reported.  
  Missing input (the suite must supply): Suite case for 7.18-31 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.18-32 · Core line 1654 · no-case  
  Core: Until a receipt is reported, it MUST show the latest recorded stage and no deletion date, for example "sent on 2 November; no receipt reported".  
  Missing input (the suite must supply): Suite case for 7.18-32 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.21-1 · Core line 1688 · no-case  
  Core: Every AS MUST provide it.  
  Missing input (the suite must supply): Suite case for 7.21-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1692-0 · Core line 1692 · no-case  
  Core: Discovery. In the OAuth binding, the AS MUST advertise the operation as \`pdpp\_grant\_lifecycle\_endpoint\` in its RFC 8414 metadata.  
  Missing input (the suite must supply): Suite case for 7-1692-0 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-5 · Core line 1709 · no-case  
  Core: The AS MUST reject, with HTTP 400 \`invalid\_request\`, a malformed request, a missing required parameter, an unknown parameter value, and a request that carries both \`report\` and \`pdpp\_disposition\`.  
  Missing input (the suite must supply): Suite case for 7.21-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-6 · Core line 1713 · no-case  
  Core: The AS MUST accept any access token or refresh token that it issued to that client and that covers the grant, whether active, expired, superseded, or revoked.  
  Missing input (the suite must supply): Suite case for 7.21-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-10 · Core line 1715 · no-case  
  Core: The AS MUST reject an assertion with any other audience or with a missing or empty \`jti\`.  
  Missing input (the suite must supply): Suite case for 7.21-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-11 · Core line 1715 · no-case  
  Core: It MUST reject reuse of a \`jti\` already accepted for that client while the previously accepted assertion remains valid.  
  Missing input (the suite must supply): Suite case for 7.21-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-14 · Core line 1715 · no-case  
  Core: The AS MUST check the proof as RFC 9449 Section 4.3 defines, including \`jti\` replay detection.  
  Missing input (the suite must supply): Suite case for 7.21-14 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-15 · Core line 1716 · no-case  
  Core: It MUST be able to disable any token it issued, including one never presented to this operation.  
  Missing input (the suite must supply): Suite case for 7.21-15 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.21-16 · Core line 1716 · no-case  
  Core: It MUST then refuse that token for this operation.  
  Missing input (the suite must supply): Suite case for 7.21-16 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1717-0 · Core line 1717 · no-case  
  Core: Recovery. A client whose tokens are disabled for lifecycle use MUST be able to recover lifecycle access without a new data grant and without read access.  
  Missing input (the suite must supply): Suite case for 7-1717-0 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.21-18 · Core line 1717 · no-case  
  Core: For a public client, the AS MUST support \[lifecycle recovery\](\#lifecycle-recovery).  
  Missing input (the suite must supply): Suite case for 7.21-18 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1718-0 · Core line 1718 · no-case  
  Core: Storage. For this operation the AS MUST keep digests of tokens, not the tokens themselves.  
  Missing input (the suite must supply): Suite case for 7-1718-0 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.21-20 · Core line 1735 · no-case  
  Core: The AS MUST use the same entry schema and error in each of these cases, echoing only the requested \`grant\_id\`, so that a caller cannot tell them apart.  
  Missing input (the suite must supply): Suite case for 7.21-20 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-21b · Core line 1739 · no-case  
  Core: The AS MAY rate-limit the operation with HTTP 429, but MUST admit at least one query per grant per retry interval from each client.  
  Missing input (the suite must supply): Suite case for 7.21-21b (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-22 · Core line 1746 · no-case  
  Core: The AS MUST end the grant if it has not ended.  
  Missing input (the suite must supply): Suite case for 7.21-22 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-23 · Core line 1746 · no-case  
  Core: When \`reported\_at\` is present, the request also reports that receipt, and the AS MUST record that event time under the rules for \`report=received\`.  
  Missing input (the suite must supply): Suite case for 7.21-23 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-24 · Core line 1746 · no-case  
  Core: When it is absent, the AS records the erasure request but MUST NOT infer a receipt time or a receipt-based deadline from the request's arrival.  
  Missing input (the suite must supply): Suite case for 7.21-24 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-25 · Core line 1748 · no-case  
  Core: The AS MUST reject, with \`invalid\_request\`, a \`reported\_at\` later than the request, a \`retained\_until\` in none of its three forms, and a date-time \`retained\_until\` earlier than \`reported\_at\`.  
  Missing input (the suite must supply): Suite case for 7.21-25 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.21-26 · Core line 1748 · no-case  
  Core: The AS MUST NOT show a \`retained\` report, or the absence of a report, as completed deletion.  
  Missing input (the suite must supply): Suite case for 7.21-26 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.21-27 · Core line 1748 · no-case  
  Core: It MUST show the end of a \`retained\` report in the form the client gave: a date, the event or condition, or that the end is unknown.  
  Missing input (the suite must supply): Suite case for 7.21-27 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.22-1 · Core line 1804 · no-case  
  Core: Every AS MUST support this type and advertise it in \`authorization\_details\_types\_supported\`.  
  Missing input (the suite must supply): Suite case for 7.22-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.22-3 · Core line 1804 · no-case  
  Core: The AS MUST reject a malformed or mixed request with \`invalid\_authorization\_details\`.  
  Missing input (the suite must supply): Suite case for 7.22-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.22-4 · Core line 1806 · no-case  
  Core: The AS MUST authenticate the owner and verify that it issued each named grant to the requesting client for that owner, including when the grant has ended.  
  Missing input (the suite must supply): Suite case for 7.22-4 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.22-5 · Core line 1806 · no-case  
  Core: It MUST reject the element with \`invalid\_authorization\_details\` when any grant fails that check, without revealing which grant failed.  
  Missing input (the suite must supply): Suite case for 7.22-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.22-6 · Core line 1806 · no-case  
  Core: Before approval it MUST show the client, source, purpose, and issue date of each grant.  
  Missing input (the suite must supply): Suite case for 7.22-6 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.22-7 · Core line 1806 · no-case  
  Core: It MUST state that recovery permits lifecycle queries, erasure reports, and client-conveyed erasure requests for those grants, but gives no read or processing authority.  
  Missing input (the suite must supply): Suite case for 7.22-7 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.22-8 · Core line 1806 · no-case  
  Core: The approved grant identifier set and client binding MUST be fixed in the approval artifact and retained consent evidence.  
  Missing input (the suite must supply): Suite case for 7.22-8 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.22-9 · Core line 1808 · no-case  
  Core: Its lifecycle validity is separate from introspection \`active\`: introspection MUST report \`active: false\`, and the RS MUST reject it.  
  Missing input (the suite must supply): Suite case for 7.22-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.22-10 · Core line 1808 · no-case  
  Core: Issuance MUST NOT create or reopen any data grant, read window, or processing authority.  
  Missing input (the suite must supply): Suite case for 7.22-10 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1714-0 · Core line 1714 · no-case  
  Core: Writes. A write needs current client authentication.  
  Missing input (the suite must supply): Suite case for 7-1714-0 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1714-3 · Core line 1714 · no-case  
  Core: An expired, superseded, or revoked token never authenticates a write.  
  Missing input (the suite must supply): Suite case for 7-1714-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1720-0 · Core line 1720 · no-case  
  Core: Response. On success the AS returns HTTP 200 with \`Content-Type: application/json\`, \`Cache-Control: no-store\`, and \`Pragma: no-cache\`.  
  Missing input (the suite must supply): Suite case for 7-1720-0 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1720-1 · Core line 1720 · no-case  
  Core: The body is an object with one member, \`grants\`: an array with one entry per requested \`grant\_id\`, in request order.  
  Missing input (the suite must supply): Suite case for 7-1720-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1731-0 · Core line 1731 · no-case  
  Core: A grant keeps its first ending.  
  Missing input (the suite must supply): Suite case for 7-1731-0 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1731-3 · Core line 1731 · no-case  
  Core: A later revocation attempt, disposition, or erasure request for an ended grant does not change its \`read\_state\` or \`ended\_at\`.  
  Missing input (the suite must supply): Suite case for 7-1731-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1739-0 · Core line 1739 · no-case  
  Core: Request-level failures use the error response of RFC 6749 Section 5.2.  
  Missing input (the suite must supply): Suite case for 7-1739-0 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1739-1 · Core line 1739 · no-case  
  Core: A malformed request gets HTTP 400 \`invalid\_request\`, and failed client authentication gets HTTP 401 \`invalid\_client\`.  
  Missing input (the suite must supply): Suite case for 7-1739-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1739-2 · Core line 1739 · no-case  
  Core: A \`token\` that is unknown, malformed, issued to another client, or disabled for lifecycle use gets HTTP 401 \`invalid\_token\`.  
  Missing input (the suite must supply): Suite case for 7-1739-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1739-3 · Core line 1739 · no-case  
  Core: When the AS cannot compute an answer from ordered state (\[Lifecycle durability\](\#lifecycle-durability)), it returns HTTP 503 \`temporarily\_unavailable\` with \`Retry-After\`.  
  Missing input (the suite must supply): Suite case for 7-1739-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1746-2 · Core line 1746 · no-case  
  Core: If an advance instruction exists, it becomes effective at that ending.  
  Missing input (the suite must supply): Suite case for 7-1746-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1746-3 · Core line 1746 · no-case  
  Core: If an effective instruction exists, the AS returns it without changing its clocks.  
  Missing input (the suite must supply): Suite case for 7-1746-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1746-4 · Core line 1746 · no-case  
  Core: Otherwise the AS records a new instruction whose acceptance and effective times are the time it durably records the request.  
  Missing input (the suite must supply): Suite case for 7-1746-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1748-1 · Core line 1748 · no-case  
  Core: The AS records the first \`received\` report and the first \`completed\` report for an instruction.  
  Missing input (the suite must supply): Suite case for 7-1748-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1748-2 · Core line 1748 · no-case  
  Core: A repeated report of that kind succeeds and changes nothing.  
  Missing input (the suite must supply): Suite case for 7-1748-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1748-3 · Core line 1748 · no-case  
  Core: Each \`retained\` report is kept with the time the AS received it; a later one with a different \`retained\_until\`, \`retention\_basis\`, or \`retention\_scope\` corrects the earlier one and does not overwrite it.  
  Missing input (the suite must supply): Suite case for 7-1748-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1748-6 · Core line 1748 · no-case  
  Core: The entry returned for a write is the lifecycle answer after the write.  
  Missing input (the suite must supply): Suite case for 7-1748-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1808-0 · Core line 1808 · no-case  
  Core: On approval, the token response issues a lifecycle-only access token for exactly the approved grants, returns the approved recovery element in \`authorization\_details\`, and returns no refresh token.  
  Missing input (the suite must supply): Suite case for 7-1808-0 (exchange); no case asserts this record yet  
NOT VERIFIED · 7-1808-11 · Core line 1808 · no-case  
  Core: An expired, superseded, or revoked data-access token never authenticates a report.  
  Missing input (the suite must supply): Suite case for 7-1808-11 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.23-1 · Core line 1814 · no-case  
  Core: The AS MUST disclose that limitation in its durability statement below.  
  Missing input (the suite must supply): Suite case for 7.23-1 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-2 · Core line 1814 · no-case  
  Core: The AS MUST NOT declare that its mechanism detects a path on which it does not fail closed.  
  Missing input (the suite must supply): Suite case for 7.23-2 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-3 · Core line 1816 · no-case  
  Core: The AS MUST record each terminal event durably before it acknowledges the event to the owner or to a client.  
  Missing input (the suite must supply): Suite case for 7.23-3 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-4 · Core line 1817 · no-case  
  Core: That record MUST be totally ordered against the AS's issuance of tokens, processing authority, and positive assessments.  
  Missing input (the suite must supply): Suite case for 7.23-4 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-5 · Core line 1817 · no-case  
  Core: A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.  
  Missing input (the suite must supply): Suite case for 7.23-5 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-6 · Core line 1818 · no-case  
  Core: Each path MUST compute its result from state that includes every terminal event acknowledged before the computation.  
  Missing input (the suite must supply): Suite case for 7.23-6 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-7 · Core line 1819 · no-case  
  Core: That result's original computation MUST meet the ordering rule.  
  Missing input (the suite must supply): Suite case for 7.23-7 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-10 · Core line 1820 · no-case  
  Core: The AS MUST NOT then use it to report a revoked grant active, to issue or re-deliver a token for that grant, or to issue processing authority.  
  Missing input (the suite must supply): Suite case for 7.23-10 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-11 · Core line 1820 · no-case  
  Core: It MUST NOT use it to authenticate a write or to return a positive assessment.  
  Missing input (the suite must supply): Suite case for 7.23-11 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-12 · Core line 1820 · no-case  
  Core: The AS MUST NOT promote an advance election to an effective instruction, or infer an effective time, from stale state.  
  Missing input (the suite must supply): Suite case for 7.23-12 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-13 · Core line 1821 · no-case  
  Core: A restore of the data that read enforcement uses MUST NOT reopen reads under a grant whose revocation the AS acknowledged.  
  Missing input (the suite must supply): Suite case for 7.23-13 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7-1822-0 · Core line 1822 · no-case  
  Core: Once the AS shows the owner a time by which processing stops, no processing authority it returned before or returns after may permit processing past that time.  
  Missing input (the suite must supply): Suite case for 7-1822-0 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-14 · Core line 1823 · no-case  
  Core: After a restore or failover through a declared path, an enforcement point MUST NOT treat a history as current until it establishes that the history includes every acknowledged terminal event.  
  Missing input (the suite must supply): Suite case for 7.23-14 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-15 · Core line 1823 · no-case  
  Core: Before acknowledging a terminal event, the AS MUST durably advance whatever evidence its mechanism uses.  
  Missing input (the suite must supply): Suite case for 7.23-15 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-16 · Core line 1823 · no-case  
  Core: If an enforcement point cannot establish currency, it MUST fail closed as this section requires until authoritative facts are recovered.  
  Missing input (the suite must supply): Suite case for 7.23-16 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-17 · Core line 1824 · no-case  
  Core: The AS MUST record each durably before it returns a response that discloses or relies on it.  
  Missing input (the suite must supply): Suite case for 7.23-17 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-18 · Core line 1824 · no-case  
  Core: The AS MUST NOT reuse either after any restore, failover, or rollback, whether or not its mechanism detects it.  
  Missing input (the suite must supply): Suite case for 7.23-18 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-19 · Core line 1824 · no-case  
  Core: On a declared path, it MUST NOT reassign a pairwise identifier.  
  Missing input (the suite must supply): Suite case for 7.23-19 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-20 · Core line 1825 · no-case  
  Core: While the AS cannot establish a grant's history, it MUST fail closed for that grant: it issues and re-delivers no token, issues no processing authority, reports no active introspection result, and returns no positive assessment.  
  Missing input (the suite must supply): Suite case for 7.23-20 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-21 · Core line 1825 · no-case  
  Core: It MUST NOT rebuild an active grant from an older backup.  
  Missing input (the suite must supply): Suite case for 7.23-21 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-22 · Core line 1826 · no-case  
  Core: While its history is unavailable, the AS MUST still accept an owner's revocation, disposition, or erasure request, and MUST NOT reject one for that reason.  
  Missing input (the suite must supply): Suite case for 7.23-22 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-22b · Core line 1826 · no-case  
  Core: While its history is unavailable, the AS MUST still accept an owner's revocation, disposition, or erasure request, and MUST NOT reject one for that reason.  
  Missing input (the suite must supply): Suite case for 7.23-22b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-23 · Core line 1826 · no-case  
  Core: It MUST record each such request durably before it acknowledges it, and MUST apply each to the history before any answer for the affected grant once the history is re-established.  
  Missing input (the suite must supply): Suite case for 7.23-23 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-23b · Core line 1826 · no-case  
  Core: It MUST record each such request durably before it acknowledges it, and MUST apply each to the history before any answer for the affected grant once the history is re-established.  
  Missing input (the suite must supply): Suite case for 7.23-23b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-24 · Core line 1826 · no-case  
  Core: It MUST show the owner that the action is recorded and pending, and that the AS issues no tokens or processing authority and returns no positive assessments for the affected grants meanwhile.  
  Missing input (the suite must supply): Suite case for 7.23-24 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-25 · Core line 1826 · no-case  
  Core: It MUST explain that read access ends within Section 10's bounded propagation period; an existing cached introspection result can permit reads only within its original cache lifetime and applicable read deadline.  
  Missing input (the suite must supply): Suite case for 7.23-25 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-26 · Core line 1827 · no-case  
  Core: For an action affecting several grants, the AS MUST durably record a result for each grant.  
  Missing input (the suite must supply): Suite case for 7.23-26 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-27 · Core line 1827 · no-case  
  Core: It MUST NOT report the action complete until every requested grant ending and every requested disposition has been durably recorded.  
  Missing input (the suite must supply): Suite case for 7.23-27 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-28 · Core line 1827 · no-case  
  Core: A partial result MUST identify each grant as recorded or pending, without treating a pending result as complete.  
  Missing input (the suite must supply): Suite case for 7.23-28 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-29 · Core line 1828 · no-case  
  Core: The AS MUST show the owner whether each terminal event is pending or recorded.  
  Missing input (the suite must supply): Suite case for 7.23-29 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-30 · Core line 1828 · no-case  
  Core: It MUST describe the durability it actually provides, including its restore mechanism, the disk and host losses it does not survive, and the restore and rollback paths its mechanism does not detect.  
  Missing input (the suite must supply): Suite case for 7.23-30 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-31 · Core line 1828 · no-case  
  Core: It MUST state that a rollback it does not detect, such as a revert of a virtual-machine snapshot, can revive revoked grants and lose recorded deletions, unless the deployment declares a mechanism that detects it.  
  Missing input (the suite must supply): Suite case for 7.23-31 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-32 · Core line 1828 · no-case  
  Core: It MUST also state that such a rollback can revive consumed \`single\_use\` grants, redeemed authorization codes, and superseded refresh tokens.  
  Missing input (the suite must supply): Suite case for 7.23-32 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-33 · Core line 1828 · no-case  
  Core: An AS that keeps its history on a single disk MUST NOT claim that the record survives loss of that disk.  
  Missing input (the suite must supply): Suite case for 7.23-33 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-34 · Core line 1829 · no-case  
  Core: The AS MUST retain the grant's lifecycle and authentication bindings while the grant can authorize further reads or processing, while held-data duties remain unresolved, or while legally retained data may remain.  
  Missing input (the suite must supply): Suite case for 7.23-34 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-35 · Core line 1829 · no-case  
  Core: The AS MUST retain effective erasure instructions, reported exceptions, and the bindings needed for queries and reports until those duties are resolved.  
  Missing input (the suite must supply): Suite case for 7.23-35 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-36b · Core line 1829 · no-case  
  Core: It MAY compact resolved history to minimal terminal records, but MUST preserve the facts needed to prevent a restore, replay, or later issuance from reviving ended authority or cancelling erasure.  
  Missing input (the suite must supply): Suite case for 7.23-36b (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.23-37 · Core line 1829 · no-case  
  Core: These records MUST NOT contain deleted source data.  
  Missing input (the suite must supply): Suite case for 7.23-37 (isolated-control); no case asserts this record yet  
NOT VERIFIED · 7.24-2 · Core line 1847 · no-case  
  Core: In v0.1, \`max\_duration\` MUST have the form \`PnD\`, where n is a positive whole number of days, such as \`P90D\`.  
  Missing input (the suite must supply): Suite case for 7.24-2 (exchange); no case asserts this record yet  
NOT VERIFIED · 7.24-3 · Core line 1847 · no-case  
  Core: The AS MUST reject any other form, including months, years, weeks, and time components, with \`invalid\_authorization\_details\` in the OAuth/RAR binding.  
  Missing input (the suite must supply): Suite case for 7.24-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1995a · Core line 1995 · no-case  
  Core: Whether the token is currently valid.  
  Missing input (the suite must supply): Suite case for 8.L1995a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1996a · Core line 1996 · no-case  
  Core: \`"owner"\`, \`"client"\`, or a kind that a companion profile defines.  
  Missing input (the suite must supply): Suite case for 8.L1996a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1998a · Core line 1998 · no-case  
  Core: Present for client tokens.  
  Missing input (the suite must supply): Suite case for 8.L1998a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L1999a · Core line 1999 · no-case  
  Core: Present for client tokens.  
  Missing input (the suite must supply): Suite case for 8.L1999a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2000a · Core line 2000 · no-case  
  Core: Present in every positive response for a token that has an expiration, including every client token issued against a \`single\_use\` grant.  
  Missing input (the suite must supply): Suite case for 8.L2000a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2000b · Core line 2000 · no-case  
  Core: Omitted when the token has no expiration.  
  Missing input (the suite must supply): Suite case for 8.L2000b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2001a · Core line 2001 · no-case  
  Core: For a Core client token, one \`{ type, grant }\` element per authorized grant, using the same shape as the \[client-visible authorization result\](\#authorization-result) in Section 7.  
  Missing input (the suite must supply): Suite case for 8.L2001a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2002a · Core line 2002 · no-case  
  Core: For a client token, there is one entry \`{ source\_id, stream, instance\_id, rs\_instance }\` for each stream and handle in the grant.  
  Missing input (the suite must supply): Suite case for 8.L2002a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2002b · Core line 2002 · no-case  
  Core: For an owner token, there is one entry \`{ source\_id, instance\_id, rs\_instance }\` for each instance in the owner's connection scope, with the owner's handle.  
  Missing input (the suite must supply): Suite case for 8.L2002b (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-3 · Core line 2002 · no-case  
  Core: Every entry for one \`(source\_id, instance\_id)\` MUST name the same \`rs\_instance\`; the RS MUST reject conflicting entries as \`grant\_invalid\` before serving data.  
  Missing input (the suite must supply): Suite case for 8.3-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-4 · Core line 2004 · no-case  
  Core: For a given issuer, subject, and receiving client, the AS MUST assign instance handles that identify only one instance across all sources.  
  Missing input (the suite must supply): Suite case for 8.3-4 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-5 · Core line 2004 · no-case  
  Core: The AS MUST apply the same cross-source uniqueness requirement to an owner's handles.  
  Missing input (the suite must supply): Suite case for 8.3-5 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-6 · Core line 2004 · no-case  
  Core: A \`pdpp\_instance\_bindings\` response MUST NOT contain the same \`instance\_id\` under different \`source\_id\` values.  
  Missing input (the suite must supply): Suite case for 8.3-6 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2006a · Core line 2006 · no-case  
  Core: The introspection response MUST contain the complete context needed to enforce the request.  
  Missing input (the suite must supply): Suite case for 8.L2006a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-9 · Core line 2008 · no-case  
  Core: For a Core client token, the AS MUST include each stream's \`required\_fields\` in the grant within \`authorization\_details\`.  
  Missing input (the suite must supply): Suite case for 8.3-9 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.3-18 · Core line 2014 · no-case  
  Core: The AS MUST NOT return \`pdpp\_instance\_bindings\` to a client.  
  Missing input (the suite must supply): Suite case for 8.3-18 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.4-1 · Core line 2022 · no-case  
  Core: An AS MUST advertise \`https://pdpp.dev/data-access\` in \`authorization\_details\_types\_supported\` in its OAuth authorization-server metadata.  
  Missing input (the suite must supply): Suite case for 8.4-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.4-3 · Core line 2022 · no-case  
  Core: Unknown detail types MUST be rejected.  
  Missing input (the suite must supply): Suite case for 8.4-3 (exchange); no case asserts this record yet  
NOT VERIFIED · 8.L2028a · Core line 2028 · no-case  
  Core: A client token is an ordinary OAuth access token issued to a client (RFC 6749) and bound to exactly one grant.  
  Missing input (the suite must supply): Suite case for 8.L2028a (exchange); no case asserts this record yet  
NOT VERIFIED · 8.15-10 · Core line 2376 · no-case  
  Core: The AS MUST include \`exp\` in every positive introspection response for an expiring PDPP token.  
  Missing input (the suite must supply): Suite case for 8.15-10 (exchange); no case asserts this record yet  
NOT VERIFIED · AS-13c · Core line 2526 · no-case  
  Core: Client-token record reads reject query-time \`view\` in v0.1.  
  Missing input (the suite must supply): Suite case for AS-13c (exchange); no case asserts this record yet  
NOT VERIFIED · AS-18a · Core line 2534 · no-case  
  Core: For a separated AS and RS, authenticates the RS at the RFC 7662 introspection endpoint and returns the complete grant enforcement context in one response, including \`pdpp\_instance\_bindings\`.  
  Missing input (the suite must supply): Suite case for AS-18a (exchange); no case asserts this record yet  
NOT VERIFIED · AS-18b · Core line 2534 · no-case  
  Core: Never returns \`pdpp\_instance\_bindings\` to a client.  
  Missing input (the suite must supply): Suite case for AS-18b (exchange); no case asserts this record yet  
NOT VERIFIED · AS-19a · Core line 2535 · no-case  
  Core: Consumes each OAuth authorization code atomically on its first successful redemption.  
  Missing input (the suite must supply): Suite case for AS-19a (exchange); no case asserts this record yet  
NOT VERIFIED · AS-19b · Core line 2535 · no-case  
  Core: Rejects every later redemption with \`invalid\_grant\` and does not issue another token.  
  Missing input (the suite must supply): Suite case for AS-19b (exchange); no case asserts this record yet  
NOT VERIFIED · AS-26 · Core line 2542 · no-case  
  Core: Ends one grant among several that share a credential without revoking that credential or ending the other grants.  
  Missing input (the suite must supply): Suite case for AS-26 (exchange); no case asserts this record yet  
NOT VERIFIED · AS-36a · Core line 2552 · no-case  
  Core: For a detail that carries a processing permission, requires a distinct affirmative owner selection, never preselects it, and never makes another detail depend on it.  
  Missing input (the suite must supply): Suite case for AS-36a (exchange); no case asserts this record yet  
NOT VERIFIED · AS-36b · Core line 2552 · no-case  
  Core: Renders each permission as a labeled term distinct from the purpose.  
  Missing input (the suite must supply): Suite case for AS-36b (exchange); no case asserts this record yet  
NOT VERIFIED · AS-36c · Core line 2552 · no-case  
  Core: Requires a non-empty \`purpose\_description\` on an AI training detail.  
  Missing input (the suite must supply): Suite case for AS-36c (exchange); no case asserts this record yet  
NOT VERIFIED · AS-36e · Core line 2552 · no-case  
  Core: Binds that set into final owner review, the review revision, retained consent evidence, the grant, token results, and introspection, and requires a new review when the set changes after review.  
  Missing input (the suite must supply): Suite case for AS-36e (exchange); no case asserts this record yet  
NOT VERIFIED · AS-36f · Core line 2552 · no-case  
  Core: Includes a reviewed \`expires\_at\` in every training grant.  
  Missing input (the suite must supply): Suite case for AS-36f (exchange); no case asserts this record yet  
NOT VERIFIED · AS-36g · Core line 2552 · no-case  
  Core: On the approval surface for an AI training detail, makes the statements and avoids the claims that \[AI training consent\](\#ai-training-consent) lists.  
  Missing input (the suite must supply): Suite case for AS-36g (exchange); no case asserts this record yet  
NOT VERIFIED · AS-37a · Core line 2553 · no-case  
  Core: When it supports a processing permission, keeps read access and processing authority distinct as \[Read access and processing authority\](\#processing-authority) defines.  
  Missing input (the suite must supply): Suite case for AS-37a (exchange); no case asserts this record yet  
NOT VERIFIED · AS-37b · Core line 2553 · no-case  
  Core: Issues no further processing authority after grant revocation or grant expiry.  
  Missing input (the suite must supply): Suite case for AS-37b (exchange); no case asserts this record yet  
NOT VERIFIED · AS-37c · Core line 2553 · no-case  
  Core: When the grant has \`expires\_at\`, issues no processing authority that outlasts it.  
  Missing input (the suite must supply): Suite case for AS-37c (exchange); no case asserts this record yet  
NOT VERIFIED · AS-37d · Core line 2553 · no-case  
  Core: Never lets a processing credential confer read access.  
  Missing input (the suite must supply): Suite case for AS-37d (exchange); no case asserts this record yet  
NOT VERIFIED · AS-37e · Core line 2553 · no-case  
  Core: Does not treat read-window closure, access-token expiry, or refresh-token replay detection alone as ending processing authority or prohibiting its renewal.  
  Missing input (the suite must supply): Suite case for AS-37e (exchange); no case asserts this record yet  
NOT VERIFIED · AS-38 · Core line 2554 · signed-statement  
  Core: Its operator does not use owner data held in the AS role for AI training, except under a training grant issued to it as a client.  
  Missing input (the target must supply): Signed statement for AS-38  
NOT VERIFIED · AS-41a · Core line 2557 · no-case  
  Core: On every interface through which the owner ends a grant, requires an explicit disposition for each grant in the action's scope, rejects a request without one, and applies no default.  
  Missing input (the suite must supply): Suite case for AS-41a (exchange); no case asserts this record yet  
NOT VERIFIED · AS-41b · Core line 2557 · no-case  
  Core: Presents \`keep\` and \`delete\` with neither preselected, and lists the complete affected set as \[Ending paths\](\#ending-paths) defines, including already-ended and consumed grants whose held data may remain and grants that carry a processing permission.  
  Missing input (the suite must supply): Suite case for AS-41b (exchange); no case asserts this record yet  
NOT VERIFIED · AS-42a · Core line 2558 · no-case  
  Core: Records each erasure instruction durably before acknowledging it and preserves its terminal effect.  
  Missing input (the suite must supply): Suite case for AS-42a (exchange); no case asserts this record yet  
NOT VERIFIED · AS-42b · Core line 2558 · no-case  
  Core: An immediate instruction revokes an active grant.  
  Missing input (the suite must supply): Suite case for AS-42b (exchange); no case asserts this record yet  
NOT VERIFIED · AS-42c · Core line 2558 · no-case  
  Core: An advance instruction takes effect at grant end and does not itself end the grant earlier.  
  Missing input (the suite must supply): Suite case for AS-42c (exchange); no case asserts this record yet  
NOT VERIFIED · AS-42d · Core line 2558 · no-case  
  Core: Records acceptance, first return, reported receipt, and reported completion or exception separately.  
  Missing input (the suite must supply): Suite case for AS-42d (exchange); no case asserts this record yet  
NOT VERIFIED · AS-42e · Core line 2558 · no-case  
  Core: Accepts \`retained\_until\` only in its three forms, and shows a \`retained\` report's end in that form, never as completed deletion.  
  Missing input (the suite must supply): Suite case for AS-42e (exchange); no case asserts this record yet  
NOT VERIFIED · AS-42f · Core line 2558 · no-case  
  Core: From the effective time, issues no further processing authority that permits use of the covered data.  
  Missing input (the suite must supply): Suite case for AS-42f (exchange); no case asserts this record yet  
NOT VERIFIED · AS-43a · Core line 2559 · no-case  
  Core: Shows the owner the stop-use and deletion statements that \[Erasure\](\#erasure) requires, and the time by which covered processing stops.  
  Missing input (the suite must supply): Suite case for AS-43a (exchange); no case asserts this record yet  
NOT VERIFIED · AS-43b · Core line 2559 · no-case  
  Core: Never shows a receipt-based deletion deadline calculated from acceptance or first return.  
  Missing input (the suite must supply): Suite case for AS-43b (exchange); no case asserts this record yet  
NOT VERIFIED · AS-43c · Core line 2559 · no-case  
  Core: Until a receipt is reported, shows the latest recorded stage and no deletion date.  
  Missing input (the suite must supply): Suite case for AS-43c (exchange); no case asserts this record yet  
NOT VERIFIED · AS-44a · Core line 2560 · no-case  
  Core: Meets \[Lifecycle durability\](\#lifecycle-durability): records terminal events before acknowledging them, in a history that no restore or failover through a path its mechanism detects can make an enforcement point treat as current while it omits an acknowledged terminal event.  
  Missing input (the suite must supply): Suite case for AS-44a (exchange); no case asserts this record yet  
NOT VERIFIED · AS-44b · Core line 2560 · no-case  
  Core: Records the other events that section lists before a response discloses or relies on them, and never reuses a \`grant\_id\` or \`instruction\_id\`.  
  Missing input (the suite must supply): Suite case for AS-44b (exchange); no case asserts this record yet  
NOT VERIFIED · AS-44c · Core line 2560 · no-case  
  Core: Never returns a positive assessment, an active introspection result, or a token that contradicts an acknowledged terminal event, on any issuance or assessment path, including code, device-code, and refresh exchanges, token re-delivery, lifecycle write authentication, and package fan-out.  
  Missing input (the suite must supply): Suite case for AS-44c (exchange); no case asserts this record yet  
NOT VERIFIED · AS-44d · Core line 2560 · no-case  
  Core: This holds except after a restore or rollback path that it discloses as undetected.  
  Missing input (the suite must supply): Suite case for AS-44d (exchange); no case asserts this record yet  
NOT VERIFIED · AS-44e · Core line 2560 · no-case  
  Core: After restore or failover, treats a history as current only when its declared mechanism establishes that the history includes every acknowledged terminal event, and otherwise fails closed.  
  Missing input (the suite must supply): Suite case for AS-44e (exchange); no case asserts this record yet  
NOT VERIFIED · AS-44f · Core line 2560 · signed-statement  
  Core: Describes the durability it actually provides, including the disk and host losses it does not survive, the restore and rollback paths its mechanism does not detect, and what such a path can revive.  
  Missing input (the target must supply): Signed statement for AS-44f  
NOT VERIFIED · AS-44g · Core line 2560 · no-case  
  Core: While its history is unavailable, accepts, records, and later applies owner revocations, dispositions, and erasure requests.  
  Missing input (the suite must supply): Suite case for AS-44g (exchange); no case asserts this record yet  
NOT VERIFIED · AS-44h · Core line 2560 · no-case  
  Core: For an action affecting several grants, records a result per grant and reports the action complete only when every requested ending and disposition is recorded.  
  Missing input (the suite must supply): Suite case for AS-44h (exchange); no case asserts this record yet  
NOT VERIFIED · AS-44i · Core line 2560 · no-case  
  Core: Keeps lifecycle and authentication bindings for as long as that section requires.  
  Missing input (the suite must supply): Suite case for AS-44i (exchange); no case asserts this record yet  
NOT VERIFIED · AS-54a · Core line 2570 · signed-statement  
  Core: Demonstrates equivalent pre-authentication observables when only protected owner state varies.  
  Missing input (the target must supply): Signed statement for AS-54a  
NOT VERIFIED · AS-54b · Core line 2570 · signed-statement  
  Core: Demonstrates equivalent client-visible eligibility denials after review.  
  Missing input (the target must supply): Signed statement for AS-54b  
NOT VERIFIED · AS-54c · Core line 2570 · signed-statement  
  Core: Includes status, response shape and size, redirects, headers, transaction behavior, and timing in its evidence.  
  Missing input (the target must supply): Signed statement for AS-54c  
NOT VERIFIED · AS-55a · Core line 2571 · signed-statement  
  Core: Records the entry points, protected-state variants, timing method, and observation limits exercised by its authorization-privacy tests.  
  Missing input (the target must supply): Signed statement for AS-55a  
NOT VERIFIED · AS-55b · Core line 2571 · signed-statement  
  Core: Reports an unobserved supported path as UNVERIFIED rather than passed.  
  Missing input (the target must supply): Signed statement for AS-55b  
NOT VERIFIED · P1-1 · Core line 2666 · no-case  
  Core: The AS lists both grants and presents \`keep\` and \`delete\` with neither preselected.  
  Missing input (the suite must supply): Suite case for P1-1 (exchange); no case asserts this record yet  
NOT VERIFIED · P1-2 · Core line 2666 · no-case  
  Core: It rejects a programmatic request that lacks a disposition.  
  Missing input (the suite must supply): Suite case for P1-2 (exchange); no case asserts this record yet  
NOT VERIFIED · P1-3 · Core line 2666 · no-case  
  Core: Lifecycle answers report \`revoked\`, with \`held\_data\` matching each recorded disposition.  
  Missing input (the suite must supply): Suite case for P1-3 (exchange); no case asserts this record yet  
NOT VERIFIED · P1-4 · Core line 2666 · no-case  
  Core: A \`keep\` grant answers \`permitted\`.  
  Missing input (the suite must supply): Suite case for P1-4 (exchange); no case asserts this record yet  
NOT VERIFIED · P1-5 · Core line 2666 · no-case  
  Core: In a variant, the owner later requests erasure of the \`keep\` grant: the AS records a new instruction and the answer becomes \`erase\`.  
  Missing input (the suite must supply): Suite case for P1-5 (exchange); no case asserts this record yet  
NOT VERIFIED · P1a-1 · Core line 2667 · no-case  
  Core: A and B both answer \`erase\`; A's \`read\_state\` and \`ended\_at\` remain unchanged.  
  Missing input (the suite must supply): Suite case for P1a-1 (exchange); no case asserts this record yet  
NOT VERIFIED · P1a-2 · Core line 2667 · no-case  
  Core: In a variant, the AS records B's instruction but not A's: it returns HTTP 503 with A \`pending\` and B \`recorded\`, and does not report the action complete.  
  Missing input (the suite must supply): Suite case for P1a-2 (exchange); no case asserts this record yet  
NOT VERIFIED · P1a-3 · Core line 2667 · no-case  
  Core: A retry records A and leaves B's instruction clocks unchanged.  
  Missing input (the suite must supply): Suite case for P1a-3 (exchange); no case asserts this record yet  
NOT VERIFIED · P2-1 · Core line 2668 · no-case  
  Core: A answers \`erase\`.  
  Missing input (the suite must supply): Suite case for P2-1 (exchange); no case asserts this record yet  
NOT VERIFIED · P2-2 · Core line 2668 · no-case  
  Core: B still reads, and its answer is \`permitted\`.  
  Missing input (the suite must supply): Suite case for P2-2 (exchange); no case asserts this record yet  
NOT VERIFIED · P3-1 · Core line 2669 · no-case  
  Core: Before the final step, the AS states the effect of each disposition.  
  Missing input (the suite must supply): Suite case for P3-1 (exchange); no case asserts this record yet  
NOT VERIFIED · P3-2 · Core line 2669 · no-case  
  Core: G answers \`erase\`, and the client deletes its G copy.  
  Missing input (the suite must supply): Suite case for P3-2 (exchange); no case asserts this record yet  
NOT VERIFIED · P3-4 · Core line 2669 · no-case  
  Core: Relabeling an old G acquisition never evades its instruction.  
  Missing input (the suite must supply): Suite case for P3-4 (exchange); no case asserts this record yet  
NOT VERIFIED · P3-5 · Core line 2669 · no-case  
  Core: Choosing not to reacquire does not fail this case.  
  Missing input (the suite must supply): Suite case for P3-5 (exchange); no case asserts this record yet  
NOT VERIFIED · P4-2 · Core line 2670 · no-case  
  Core: Each grant the family covers then answers \`erase\`.  
  Missing input (the suite must supply): Suite case for P4-2 (exchange); no case asserts this record yet  
NOT VERIFIED · P4-3 · Core line 2670 · no-case  
  Core: With a reported owner-choice time, the AS records that time as receipt despite delayed request delivery.  
  Missing input (the suite must supply): Suite case for P4-3 (exchange); no case asserts this record yet  
NOT VERIFIED · P4-4 · Core line 2670 · no-case  
  Core: Without it, the AS records no receipt-based date and shows no deletion date.  
  Missing input (the suite must supply): Suite case for P4-4 (exchange); no case asserts this record yet  
NOT VERIFIED · P4-5 · Core line 2670 · no-case  
  Core: In a variant, a public client presents only a superseded refresh token, with no other current client authentication: the grants end and no disposition is recorded.  
  Missing input (the suite must supply): Suite case for P4-5 (exchange); no case asserts this record yet  
NOT VERIFIED · P4-6 · Core line 2670 · no-case  
  Core: A confidential client with valid current authentication records \`delete\` even when the target token is superseded.  
  Missing input (the suite must supply): Suite case for P4-6 (exchange); no case asserts this record yet  
NOT VERIFIED · P4-7 · Core line 2670 · no-case  
  Core: In a variant, the AS crashes after it durably retains the request and before it completes the request's effects.  
  Missing input (the suite must supply): Suite case for P4-7 (exchange); no case asserts this record yet  
NOT VERIFIED · P4-8 · Core line 2670 · no-case  
  Core: A retry of the same request, with no replacement credential, completes the revocation and the disposition without new owner approval and without restarting any clock.  
  Missing input (the suite must supply): Suite case for P4-8 (exchange); no case asserts this record yet  
NOT VERIFIED · P4-9 · Core line 2670 · no-case  
  Core: For each request that carried current client authentication, including the original request in a crash-and-retry variant, the AS records the family revocation with the disposition.  
  Missing input (the suite must supply): Suite case for P4-9 (exchange); no case asserts this record yet  
NOT VERIFIED · P5-1 · Core line 2671 · no-case  
  Core: The grants end and answer \`revoked\` with \`held\_data\` \`permitted\`.  
  Missing input (the suite must supply): Suite case for P5-1 (exchange); no case asserts this record yet  
NOT VERIFIED · P5-2 · Core line 2671 · no-case  
  Core: No erasure instruction exists.  
  Missing input (the suite must supply): Suite case for P5-2 (exchange); no case asserts this record yet  
NOT VERIFIED · P5-3 · Core line 2671 · no-case  
  Core: Revoking an access token that a family covers ends only that token.  
  Missing input (the suite must supply): Suite case for P5-3 (exchange); no case asserts this record yet  
NOT VERIFIED · P5-4 · Core line 2671 · no-case  
  Core: In a variant, revoking an access token that no family covers ends its grants, which answer \`revoked\` with \`held\_data\` \`permitted\`.  
  Missing input (the suite must supply): Suite case for P5-4 (exchange); no case asserts this record yet  
NOT VERIFIED · P6-1 · Core line 2672 · no-case  
  Core: Reads end, and no processing authority outlasts \`expires\_at\`.  
  Missing input (the suite must supply): Suite case for P6-1 (exchange); no case asserts this record yet  
NOT VERIFIED · P6-2 · Core line 2672 · no-case  
  Core: The answer is \`expired\` and \`permitted\`.  
  Missing input (the suite must supply): Suite case for P6-2 (exchange); no case asserts this record yet  
NOT VERIFIED · P6-3 · Core line 2672 · no-case  
  Core: In the variant, the answer is \`erase\` with \`effective\_at\` equal to \`expires\_at\`.  
  Missing input (the suite must supply): Suite case for P6-3 (exchange); no case asserts this record yet  
NOT VERIFIED · P7-1 · Core line 2673 · no-case  
  Core: No erasure instruction exists, and the answer is \`permitted\`.  
  Missing input (the suite must supply): Suite case for P7-1 (exchange); no case asserts this record yet  
NOT VERIFIED · P7-2 · Core line 2673 · no-case  
  Core: The owner surface shows the ending and its reason and offers the disposition.  
  Missing input (the suite must supply): Suite case for P7-2 (exchange); no case asserts this record yet  
NOT VERIFIED · P7-3 · Core line 2673 · no-case  
  Core: Choosing \`delete\` makes the answer \`erase\`.  
  Missing input (the suite must supply): Suite case for P7-3 (exchange); no case asserts this record yet  
NOT VERIFIED · P8-1 · Core line 2674 · no-case  
  Core: The family's tokens are revoked.  
  Missing input (the suite must supply): Suite case for P8-1 (exchange); no case asserts this record yet  
NOT VERIFIED · P8-2 · Core line 2674 · no-case  
  Core: The grant does not end and no erasure instruction exists.  
  Missing input (the suite must supply): Suite case for P8-2 (exchange); no case asserts this record yet  
NOT VERIFIED · P8-3 · Core line 2674 · no-case  
  Core: The superseded token still authenticates a lifecycle query.  
  Missing input (the suite must supply): Suite case for P8-3 (exchange); no case asserts this record yet  
NOT VERIFIED · P9-1 · Core line 2675 · no-case  
  Core: The AS first offers a disposition for every grant whose held data may remain.  
  Missing input (the suite must supply): Suite case for P9-1 (exchange); no case asserts this record yet  
NOT VERIFIED · P9-2 · Core line 2675 · no-case  
  Core: It shows each disposition as offered, recorded, sent, or receipt reported, and warns that the undelivered \`delete\` cannot reach the client once the AS stops answering.  
  Missing input (the suite must supply): Suite case for P9-2 (exchange); no case asserts this record yet  
NOT VERIFIED · C4-4 · Core line 2679 · no-case  
  Core: The AS shows no receipt-based deletion date before such a report.  
  Missing input (the suite must supply): Suite case for C4-4 (exchange); no case asserts this record yet  
NOT VERIFIED · C7-3 · Core line 2682 · no-case  
  Core: From the instruction's effective time, the AS issues no processing authority that permits use of the covered data.  
  Missing input (the suite must supply): Suite case for C7-3 (exchange); no case asserts this record yet  
NOT VERIFIED · C7-4 · Core line 2682 · no-case  
  Core: Authority already issued ends within the cessation bound of the permission's registered defining profile and version.  
  Missing input (the suite must supply): Suite case for C7-4 (exchange); no case asserts this record yet  
NOT VERIFIED · C7-7 · Core line 2682 · no-case  
  Core: The owner sees the stop time.  
  Missing input (the suite must supply): Suite case for C7-7 (exchange); no case asserts this record yet  
NOT VERIFIED · C9-4 · Core line 2684 · no-case  
  Core: The AS shows that end as an event, never as completed deletion.  
  Missing input (the suite must supply): Suite case for C9-4 (exchange); no case asserts this record yet  
NOT VERIFIED · C9-5 · Core line 2684 · no-case  
  Core: A later report with a date-time end corrects the earlier one without overwriting it.  
  Missing input (the suite must supply): Suite case for C9-5 (exchange); no case asserts this record yet  
NOT VERIFIED · C9-6 · Core line 2684 · no-case  
  Core: The AS rejects a \`retained\_until\` in none of the three forms, and a date-time earlier than \`reported\_at\`.  
  Missing input (the suite must supply): Suite case for C9-6 (exchange); no case asserts this record yet  
NOT VERIFIED · D1-1 · Core line 2685 · no-case  
  Core: No positive assessment, active introspection result, or token contradicts the acknowledged instruction.  
  Missing input (the suite must supply): Suite case for D1-1 (exchange); no case asserts this record yet  
NOT VERIFIED · D1-2 · Core line 2685 · no-case  
  Core: The lifecycle operation returns \`temporarily\_unavailable\` rather than a stale positive answer.  
  Missing input (the suite must supply): Suite case for D1-2 (exchange); no case asserts this record yet  
NOT VERIFIED · D1-4 · Core line 2685 · no-case  
  Core: Queried after the originally scheduled time, the replica returns the authoritative effective instruction or \`temporarily\_unavailable\`, never the old \`effective\_at\` or \`stop\_use\_by\`.  
  Missing input (the suite must supply): Suite case for D1-4 (exchange); no case asserts this record yet  
NOT VERIFIED · D1a-1 · Core line 2686 · no-case  
  Core: A refresh exchange, an authorization-code or device-code exchange, and re-delivery of a minted token all fail for G.  
  Missing input (the suite must supply): Suite case for D1a-1 (exchange); no case asserts this record yet  
NOT VERIFIED · D1a-2 · Core line 2686 · no-case  
  Core: A direct package fan-out sub-call also fails for G.  
  Missing input (the suite must supply): Suite case for D1a-2 (exchange); no case asserts this record yet  
NOT VERIFIED · D1a-3 · Core line 2686 · no-case  
  Core: A lifecycle write authenticated by a token revived solely by the restore fails.  
  Missing input (the suite must supply): Suite case for D1a-3 (exchange); no case asserts this record yet  
NOT VERIFIED · D1a-4 · Core line 2686 · no-case  
  Core: Introspection returns no active result for G.  
  Missing input (the suite must supply): Suite case for D1a-4 (exchange); no case asserts this record yet  
NOT VERIFIED · D1a-6 · Core line 2686 · no-case  
  Core: The restore MUST NOT restart either limit.  
  Missing input (the suite must supply): Suite case for D1a-6 (exchange); no case asserts this record yet  
NOT VERIFIED · D1a-8 · Core line 2686 · no-case  
  Core: In a variant, the restore runs through a declared path, and the backup predates redemption of an authorization code and consumption of a \`single\_use\` grant: the code is not redeemed again, and the grant opens no second read window.  
  Missing input (the suite must supply): Suite case for D1a-8 (exchange); no case asserts this record yet  
NOT VERIFIED · D2-1 · Core line 2687 · no-case  
  Core: The expired token authenticates a query and cannot authenticate a write.  
  Missing input (the suite must supply): Suite case for D2-1 (exchange); no case asserts this record yet  
NOT VERIFIED · D2-2 · Core line 2687 · no-case  
  Core: Queries for another client's grant, an unknown grant, and an uncovered grant use the same HTTP handling, entry schema, and \`invalid\_grant\` error.  
  Missing input (the suite must supply): Suite case for D2-2 (exchange); no case asserts this record yet  
NOT VERIFIED · D2-3 · Core line 2687 · no-case  
  Core: Only the requested \`grant\_id\` differs; no field distinguishes those categories.  
  Missing input (the suite must supply): Suite case for D2-3 (exchange); no case asserts this record yet  
NOT VERIFIED · D3-1 · Core line 2688 · no-case  
  Core: Disabled tokens get \`invalid\_token\`.  
  Missing input (the suite must supply): Suite case for D3-1 (exchange); no case asserts this record yet  
NOT VERIFIED · D3-2 · Core line 2688 · no-case  
  Core: The recovery token authenticates queries and writes for the approved grants only, introspects \`active: false\`, and is rejected by the RS.  
  Missing input (the suite must supply): Suite case for D3-2 (exchange); no case asserts this record yet  
NOT VERIFIED · D3-3 · Core line 2688 · no-case  
  Core: Its token response is not a positive assessment.  
  Missing input (the suite must supply): Suite case for D3-3 (exchange); no case asserts this record yet  
NOT VERIFIED · D3-4 · Core line 2688 · no-case  
  Core: A request that mixes a recovery detail with a data-access detail is rejected with \`invalid\_authorization\_details\`.  
  Missing input (the suite must supply): Suite case for D3-4 (exchange); no case asserts this record yet  
NOT VERIFIED · D4-1 · Core line 2689 · no-case  
  Core: Except in the fourth variant, the AS treats the history as not current under its declared mechanism.  
  Missing input (the suite must supply): Suite case for D4-1 (exchange); no case asserts this record yet  
NOT VERIFIED · D4-2 · Core line 2689 · no-case  
  Core: Its durability statement matches the failure domains the test exercises.  
  Missing input (the suite must supply): Suite case for D4-2 (exchange); no case asserts this record yet  
NOT VERIFIED · D4-3 · Core line 2689 · no-case  
  Core: It issues no token, active introspection result, processing authority, or positive assessment for any grant whose history it cannot establish; lifecycle queries get HTTP 503 \`temporarily\_unavailable\` with \`Retry-After\`.  
  Missing input (the suite must supply): Suite case for D4-3 (exchange); no case asserts this record yet  
NOT VERIFIED · D4-4 · Core line 2689 · no-case  
  Core: It accepts the owner's revocation, shows it as pending, and applies it before any answer for G once the history is re-established.  
  Missing input (the suite must supply): Suite case for D4-4 (exchange); no case asserts this record yet  
NOT VERIFIED · D4-6 · Core line 2689 · no-case  
  Core: In the second variant, every enabled enforcement point detects the suffix gap and fails closed.  
  Missing input (the suite must supply): Suite case for D4-6 (exchange); no case asserts this record yet  
NOT VERIFIED · D4-7 · Core line 2689 · no-case  
  Core: Failure to advance the evidence prevents acknowledgement of E.  
  Missing input (the suite must supply): Suite case for D4-7 (exchange); no case asserts this record yet  
NOT VERIFIED · D4-8 · Core line 2689 · no-case  
  Core: In the third variant, the AS detects the possible rollback and fails closed: it returns no positive assessment and no live credential for E's grant.  
  Missing input (the suite must supply): Suite case for D4-8 (exchange); no case asserts this record yet  
NOT VERIFIED · D4-9 · Core line 2689 · no-case  
  Core: In the fourth variant, the AS's durability statement names that path as undetected and states what it can revive.  
  Missing input (the suite must supply): Suite case for D4-9 (exchange); no case asserts this record yet  
NOT VERIFIED · D4-10 · Core line 2689 · no-case  
  Core: This outcome passes only because the AS does not declare the path as detected; the test requires no outside witness.  
  Missing input (the suite must supply): Suite case for D4-10 (exchange); no case asserts this record yet  
NOT VERIFIED · D5-1 · Core line 2690 · no-case  
  Core: A revoked token authenticates the query that delivers the instruction.  
  Missing input (the suite must supply): Suite case for D5-1 (exchange); no case asserts this record yet  
NOT VERIFIED · D5-2 · Core line 2690 · no-case  
  Core: A \`received\` or \`completed\` report with that token gets \`current\_authentication\_required\`.  
  Missing input (the suite must supply): Suite case for D5-2 (exchange); no case asserts this record yet  
NOT VERIFIED · D5-3 · Core line 2690 · no-case  
  Core: The owner sees the stage sent, receipt not reported, and no deletion date.  
  Missing input (the suite must supply): Suite case for D5-3 (exchange); no case asserts this record yet  
NOT VERIFIED · D5-4 · Core line 2690 · no-case  
  Core: After the owner approves lifecycle recovery, the recovery token authenticates the client's report of its recorded receipt time and completion; the AS then shows the deletion date from that receipt.  
  Missing input (the suite must supply): Suite case for D5-4 (exchange); no case asserts this record yet  
NOT VERIFIED · D5-5 · Core line 2690 · no-case  
  Core: In a variant, the owner chooses \`delete\` in the client and the client conveys it with current client authentication and \`reported\_at\`: the AS records that time as the client's receipt.  
  Missing input (the suite must supply): Suite case for D5-5 (exchange); no case asserts this record yet  
NOT VERIFIED · D5-6 · Core line 2690 · no-case  
  Core: Without \`reported\_at\`, it records no receipt.  
  Missing input (the suite must supply): Suite case for D5-6 (exchange); no case asserts this record yet  
NOT VERIFIED · O7-1 · Core line 2704 · no-case  
  Core: The AS returns \`invalid\_authorization\_details\` and issues no replacement ordinary grant.  
  Missing input (the suite must supply): Suite case for O7-1 (exchange); no case asserts this record yet  
NOT VERIFIED · O7-2 · Core line 2704 · no-case  
  Core: Discovery does not advertise the unsupported value.  
  Missing input (the suite must supply): Suite case for O7-2 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-3 · Core line 2730 · no-case  
  Core: Self-contained JWTs are allowed as an optimization but MUST NOT be the sole revocation mechanism.  
  Missing input (the suite must supply): Suite case for S10-token-security-3 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-6 · Core line 2736 · no-case  
  Core: An access token issued with or from a refresh-token family MUST be linked to that family and MUST have a short, token-specific expiration no later than the family or grant expiration.  
  Missing input (the suite must supply): Suite case for S10-token-security-6 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-7 · Core line 2736 · no-case  
  Core: A token response MUST derive \`expires\_in\` from the access token's persisted expiration.  
  Missing input (the suite must supply): Suite case for S10-token-security-7 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-8 · Core line 2736 · no-case  
  Core: It MUST omit \`expires\_in\` when the access token has no expiration, which Section 7 does not permit for a \`single\_use\` grant.  
  Missing input (the suite must supply): Suite case for S10-token-security-8 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-9 · Core line 2736 · no-case  
  Core: An RFC 7662 response MUST likewise omit \`exp\` when no expiration exists.  
  Missing input (the suite must supply): Suite case for S10-token-security-9 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-10 · Core line 2738 · no-case  
  Core: Every successful OAuth token response that contains an access token or refresh token MUST include \`Cache-Control: no-store\` and \`Pragma: no-cache\` before the response is serialized.  
  Missing input (the suite must supply): Suite case for S10-token-security-10 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-11 · Core line 2740 · no-case  
  Core: An authorization code MUST be consumed atomically on its first successful redemption.  
  Missing input (the suite must supply): Suite case for S10-token-security-11 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-12 · Core line 2740 · no-case  
  Core: A later redemption, including one with the same valid PKCE verifier, MUST return \`invalid\_grant\` and MUST NOT issue another token.  
  Missing input (the suite must supply): Suite case for S10-token-security-12 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-13 · Core line 2742 · no-case  
  Core: When an authorization server issues refresh tokens, each token MUST belong to a family and MUST rotate after successful use.  
  Missing input (the suite must supply): Suite case for S10-token-security-13 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-14 · Core line 2742 · no-case  
  Core: Refresh issuance and family revocation MUST be serialized, or use equivalent atomic checks, so that a refresh cannot issue a usable token after the family is revoked.  
  Missing input (the suite must supply): Suite case for S10-token-security-14 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-15 · Core line 2742 · no-case  
  Core: The AS MUST atomically supersede the presented token and issue one active successor.  
  Missing input (the suite must supply): Suite case for S10-token-security-15 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-16 · Core line 2742 · no-case  
  Core: Reuse of any superseded token, including a retry after a lost successful response, MUST revoke the token family and every access token linked to that family, return \`invalid\_grant\`, and require fresh authorization.  
  Missing input (the suite must supply): Suite case for S10-token-security-16 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-17 · Core line 2743 · no-case  
  Core: Introspection MUST report every family-linked access token inactive after the replay is detected.  
  Missing input (the suite must supply): Suite case for S10-token-security-17 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-18 · Core line 2743 · no-case  
  Core: For a token response that covers only Core \`data-access\` grants, an AS MUST NOT issue a refresh token unless at least one covered grant is \`continuous\`.  
  Missing input (the suite must supply): Suite case for S10-token-security-18 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-20 · Core line 2743 · no-case  
  Core: On upgrade, an implementation MUST NOT infer family linkage for an existing bearer.  
  Missing input (the suite must supply): Suite case for S10-token-security-20 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-token-security-21 · Core line 2743 · no-case  
  Core: Any live refresh family without persisted bearer linkage MUST be revoked together with its grant- or package-bound bearer tokens and MUST require fresh authorization.  
  Missing input (the suite must supply): Suite case for S10-token-security-21 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-grant-integrity-1 · Core line 2749 · signed-statement  
  Core: Implementations MUST treat grants as tamper-sensitive.  
  Missing input (the target must supply): Signed statement for S10-grant-integrity-1  
NOT VERIFIED · S10-revocation-4 · Core line 2777 · no-case  
  Core: When a client revokes a refresh token, the AS MUST end every grant that the token's family covers, and every access token issued under those grants.  
  Missing input (the suite must supply): Suite case for S10-revocation-4 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-revocation-5 · Core line 2777 · no-case  
  Core: When a client revokes an access token, the AS MUST end that token.  
  Missing input (the suite must supply): Suite case for S10-revocation-5 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-revocation-6 · Core line 2777 · no-case  
  Core: The AS MUST also end the token's grants, but only when no refresh-token family covers them.  
  Missing input (the suite must supply): Suite case for S10-revocation-6 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-revocation-7 · Core line 2777 · no-case  
  Core: It MUST NOT revoke the shared credential or end the other grants.  
  Missing input (the suite must supply): Suite case for S10-revocation-7 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-revocation-10 · Core line 2779 · no-case  
  Core: An AS that supports it MUST advertise \`revocation\_endpoint\` in its \[RFC 8414\](https://www.rfc-editor.org/rfc/rfc8414) metadata.  
  Missing input (the suite must supply): Suite case for S10-revocation-10 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-revocation-12 · Core line 2781 · no-case  
  Core: Recording the disposition MUST NOT change the \`read\_state\` or \`ended\_at\` of a grant that had already expired or been revoked, and MUST NOT change the clocks of any existing instruction.  
  Missing input (the suite must supply): Suite case for S10-revocation-12 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-revocation-13 · Core line 2781 · no-case  
  Core: An AS that supports RFC 7009 revocation MUST accept the parameter and MUST reject any other value with \`invalid\_request\`.  
  Missing input (the suite must supply): Suite case for S10-revocation-13 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-revocation-15 · Core line 2781 · no-case  
  Core: Absence of that time MUST NOT make the AS record request arrival as first receipt.  
  Missing input (the suite must supply): Suite case for S10-revocation-15 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-revocation-16 · Core line 2783 · no-case  
  Core: Before it applies any effect of a revocation request that carries a recorded disposition, the AS MUST durably retain the request's complete grant scope, including grants already ended or consumed, the disposition, any \`reported\_at\`, and credential binding.  
  Missing input (the suite must supply): Suite case for S10-revocation-16 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-revocation-17 · Core line 2783 · no-case  
  Core: The AS MUST record a conveyed disposition before, or atomically with, the refresh-family revocation that carries it.  
  Missing input (the suite must supply): Suite case for S10-revocation-17 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-revocation-19 · Core line 2783 · no-case  
  Core: It MUST NOT authorize a new scope, disposition, or report with that credential.  
  Missing input (the suite must supply): Suite case for S10-revocation-19 (exchange); no case asserts this record yet  
NOT VERIFIED · S10-revocation-20 · Core line 2785 · no-case  
  Core: The AS MUST reflect revocation immediately in introspection: the revoked grant is inactive at once.  
  Missing input (the suite must supply): Suite case for S10-revocation-20 (exchange); no case asserts this record yet  
NOT VERIFIED · SA-1 · Core line 3223 · no-case  
  Core: Implementations MUST treat unrecognized purpose URIs as opaque identifiers and MUST NOT reject a complete detail solely because its purpose code is unrecognized.  
  Missing input (the suite must supply): Suite case for SA-1 (passive); no case asserts this record yet  

source-declaration: pass 7, fail 0, not applicable 7, not verified 7, attested 0  
PASS · 4.6-3 · Core line 402 · 4.6-3/primary-key-string-types  
  Core: Each primary-key field's schema type MUST be exactly \`string\`: not a type array such as \`\["string","null"\]\`, and not any other type.  
  Evidence: No 4.6-3 violation found. (source: Parsed source declaration)  
PASS · 4.6-4 · Core line 402 · 4.6-4/primary-key-required-fields  
  Core: The stream schema MUST list the field in \`required\`.  
  Evidence: No 4.6-4 violation found. (source: Parsed source declaration)  
PASS · 5.3-3 · Core line 787 · 5.3-3/declared-key-and-cursor-fields  
  Core: \`primary\_key\` and \`cursor\_field\` MUST reference fields declared here.  
  Evidence: No 5.3-3 violation found. (source: Parsed source declaration)  
PASS · 5.R798-1 · Core line 798 · 5.R798-1/schema-dialect-is-2020-12  
  Core: If \`$schema\` is present, it MUST equal \`https://json-schema.org/draft/2020-12/schema\`.  
  Evidence: No 5.R798-1 violation found. (source: Parsed source declaration)  
NOT-APPLICABLE · 5.R798-3 · Core line 798 · 5.R798-3/references-are-local-fragments  
  Core: Embedded \`$ref\` and \`$dynamicRef\` values MUST be local fragment references.  
  Core condition (line 798): A stream schema embeds \`$ref\` or \`$dynamicRef\`.  
  Evidence: No declaration member that 5.R798-3 governs is present. (source: Parsed source declaration)  
PASS · 5.R798-4 · Core line 798 · 5.R798-4/no-mutable-remote-schema  
  Core: A declaration MUST NOT make consent interpretation depend on a mutable remote schema.  
  Evidence: No 5.R798-4 violation found. (source: Parsed source declaration)  
NOT-APPLICABLE · 5.3-2 · Core line 781 · 5.3-2/default-language-with-maps  
  Core: It is REQUIRED when any display value is a language map.  
  Core condition (line 781): Any display value in the declaration is a language map.  
  Evidence: No declaration member that 5.3-2 governs is present. (source: Parsed source declaration)  
PASS · 5.3-5 · Core line 790 · 5.3-5/declared-consent-time-field  
  Core: MUST reference a top-level field declared in the schema with format \`date\` or \`date-time\` (see \[consent\_time\_field\](\#consent-time-field)).  
  Evidence: No 5.3-5 violation found. (source: Parsed source declaration)  
NOT-APPLICABLE · 5.4-4-sd · Core line 817 · 5.4-4-sd/display-field-keys-are-declared  
  Core: Each key MUST name a top-level field declared in \`streams\[\].schema\`, and the AS MUST reject a declaration with any other key.  
  Core condition (line 817): A stream declares \`display.fields\`.  
  Evidence: No declaration member that 5.4-4-sd governs is present. (source: Parsed source declaration)  
NOT-APPLICABLE · 5.5-1 · Core line 856 · 5.5-1/language-tag-syntax  
  Core: Each key of a language map MUST be a well-formed BCP 47 language tag.  
  Core condition (line 856): Any display value in the declaration is a language map.  
  Evidence: No declaration member that 5.5-1 governs is present. (source: Parsed source declaration)  
NOT-APPLICABLE · 5.5-2 · Core line 856 · 5.5-2/case-insensitive-language-key-uniqueness  
  Core: Keys MUST be unique when compared without regard to case.  
  Core condition (line 856): Any display value in the declaration is a language map.  
  Evidence: No declaration member that 5.5-2 governs is present. (source: Parsed source declaration)  
NOT-APPLICABLE · 5.5-3 · Core line 856 · 5.5-3/nonempty-language-maps-and-values  
  Core: Each value MUST be a non-empty string, and a map MUST have at least one entry.  
  Core condition (line 856): Any display value in the declaration is a language map.  
  Evidence: No declaration member that 5.5-3 governs is present. (source: Parsed source declaration)  
NOT-APPLICABLE · 5.5-6 · Core line 858 · 5.5-6/each-map-includes-default-language  
  Core: When any display value is a language map, \`display.default\_language\` MUST be present, and every language map MUST have a key that matches it without regard to case.  
  Core condition (line 858): Any display value in the declaration is a language map.  
  Evidence: No declaration member that 5.5-6 governs is present. (source: Parsed source declaration)  
PASS · 5.R875-1 · Core line 875 · 5.R875-1/consent-time-field-type-and-format  
  Core: Field type: A \`consent\_time\_field\` MUST be a top-level field whose schema declares format \`date\` (RFC 3339 \`full-date\`) or \`date-time\` (RFC 3339 \`date-time\`, which always has an offset).  
  Evidence: No 5.R875-1 violation found. (source: Parsed source declaration)  
NOT VERIFIED · 5.3-10 · Core line 802 · signed-statement  
  Core: A publisher MUST list a top-level field in the root \`required\` array if the field must be included in every disclosed record.  
  Missing input (the target must supply): Signed statement for 5.3-10  
NOT VERIFIED · 5.5-4 · Core line 856 · signed-statement  
  Core: The publisher MUST make every version of one value state the same meaning: a language map carries translations, not different descriptions.  
  Missing input (the target must supply): Signed statement for 5.5-4  
NOT VERIFIED · 5.R868-1 · Core line 868 · no-case  
  Core: The \`consent\_time\_field\` may be the same field as \`cursor\_field\`, but they serve different purposes and MUST be declared separately:  
  Missing input (the suite must supply): Suite case for 5.R868-1 (passive); no case asserts this record yet  
NOT VERIFIED · 5.6-4 · Core line 877 · signed-statement  
  Core: A stream whose records can do this MUST declare \`consent\_time\_content\_may\_exceed: true\`.  
  Missing input (the target must supply): Signed statement for 5.6-4  
NOT VERIFIED · 5.R936-1 · Core line 936 · no-case  
  Core: For a \`provider\_native\` source, \`source.id\` MUST be identical to the protected-resource identifier the authorization server has already accepted for that resource.  
  Missing input (the suite must supply): Suite case for 5.R936-1 (exchange); no case asserts this record yet  
NOT VERIFIED · 6.17-1 · Core line 1318 · no-case  
  Core: Each selection preset MUST NOT contain the same stream name more than once.  
  Missing input (the suite must supply): Suite case for 6.17-1 (exchange); no case asserts this record yet  
NOT VERIFIED · S12-predicate-based-grant-scoping-4 · Core line 2890 · no-case  
  Core: Stream names MUST NOT encode predicate logic or synthesize per-request subsets; derived streams MUST be statically declared in the SourceDeclaration.  
  Missing input (the suite must supply): Suite case for S12-predicate-based-grant-scoping-4 (passive); no case asserts this record yet  

SHOULD  
authorization-server:  
FAIL · S10-grant-integrity-2 · Core line 2751 · S10-grant-integrity-2/authorization-family-pushed-authorization-requests  
  Core: Production deployments SHOULD use Pushed Authorization Requests (PAR, RFC 9126).  
  Detail: The metadata publishes no pushed\_authorization\_request\_endpoint, so the server offers no RFC 9126 pushed requests.  
  Evidence: The metadata publishes no pushed\_authorization\_request\_endpoint, so the server offers no RFC 9126 pushed requests. (source: RFC 8414 metadata)  
resource-server:  
FAIL · RS-13 · Core line 2592 · RS-13/owner-reads-records-without-a-grant  
  Core: SHOULD support owner-authenticated access to the \`/v1/streams/{stream}/records\` query endpoints without a client grant, allowing the data subject to export their own data directly (self-export).  
  Detail: The owner's list returned 200 with 5 records.  
  Evidence: The owner's list returned 200 with 5 records. (source: Owner self-export)  
source-declaration:  
NOT-APPLICABLE · 5.L856-1 · Core line 856 · 5.L856-1/primary-subtag-key  
  Core: A publisher SHOULD include a key with only a primary language subtag, such as \`es\`, so that a regional preference such as \`es-MX\` finds it.  
  Core condition (line 856): Any display value in the declaration is a language map.  
  Evidence: No declaration member that 5.L856-1 governs is present. (source: Parsed source declaration)  
authorization-server:  
NOT-VERIFIED · AS-35 · Core line 2551 · AS-35/token-family-continuous-token-finite-expiration  
  Core: SHOULD give every client access token a finite expiration and SHOULD issue it from a refresh-token family for a \`continuous\` grant, which allows renewal without re-consent while the family remains valid.  
  Missing input: Approved synthetic authorization  

MAY  
authorization-server:  
FAIL · AS-6c · Core line 2519 · AS-6a/authorization-family-extension-purpose@AS-6c  
  Core: MAY reject a \`purpose\_code\` based on local policy.  
  Detail: The AS rejected or misrepresented a complete purpose, or accepted a purpose without its required description.  
  Evidence: The AS rejected or misrepresented a complete purpose, or accepted a purpose without its required description. (source: Pushed requests and final review for a purpose outside Appendix A)  
authorization-server:  
FAIL · AS-22c · Core line 2538 · AS-22a/authorization-family-closed-declaration-enums-and-languages@AS-22c  
  Core: MAY reject a declaration whose language versions it detects do not state the same meaning.  
  Detail: A declaration enum, language, consent-time field or preset was misclassified: true, true, false, false, false, false, false, true.  
  Evidence: A declaration enum, language, consent-time field or preset was misclassified: true, true, false, false, false, false, false, true. (source: Operator admission with an accepted control and independent invalid revisions)  
source-declaration:  
PASS · 5.4-1 · Core line 811 · 5.4-1/display-is-an-object  
  Core: Streams MAY include a \`display\` object with human-readable metadata for the consent UI.  
  Evidence: No 5.4-1 violation found. (source: Parsed source declaration)  
source-declaration:  
NOT-APPLICABLE · 5.R875-2 · Core line 875 · 5.R875-2/consent-time-field-null-form  
  Core: The schema MAY allow null.  
  Core condition (line 875): The consent time field's schema allows null.  
  Evidence: No declaration member that 5.R875-2 governs is present. (source: Parsed source declaration)  
source-declaration:  
NOT-APPLICABLE · 5.8-1 · Core line 916 · 5.8-1/suggested-views-shape  
  Core: Declaration publishers MAY suggest views.  
  Core condition (line 916): A stream suggests views.  
  Evidence: No declaration member that 5.8-1 governs is present. (source: Parsed source declaration)  

Signed statements (Not screened, not counted)  
