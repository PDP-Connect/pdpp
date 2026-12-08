# Assessment: sha256:50ad51e34cf65fa86a4211367ab2a44de36831fd5c56d1f505a7453a48e9fbda vsha256:0af8638a06f64785c6ab520dd21485f2fa426b38c6117bb76ebe80ffcf0e9aa9
Limits: One owner, one instance per source, single process. Introspection is the owner-authenticated co-located route., The authorization journey is a session (authorize, review, approve, PKCE exchange); the server publishes no RFC 9126 pushed-authorization endpoint., No clock, crash or restart control is offered by the server; none is supplied., The advertised authorization\_endpoint serves no client GET: in production Context Gateway takes the client's request and the owner's consent surface opens the server session. The run plays that step: a client authorization request is sent to the server as POST /pdpp/v1/authorize with the owner's token and the client's own parameters, and an accepted session answers 302 to the owner review. Evidence labelled 'OAuth authorization endpoint (GET)' is that step., The owner's review, approval and denial go through Vana Account's consent routes (/api/pdpp-consent/:session/review\|approve\|deny), which authenticate the Account owner and forward to the server., Account's owner sign-in (Privy) is not exercised: the run opens one Account session row in a disposable Account database, the row Account's own session store writes after sign-in., The owner's PS token reaches Account in x-pdpp-owner-token, as the owner's browser sends it; the run mints it from the server's boot credential instead of a wallet signature., Account's consent page is not rendered: in production it opens only from a Context Gateway flow, which is outside this deployment. The review is read from the route the page calls., This server derives one instance handle per source, so a grant that names a second instance is refused and the cases that need one read Not verified., The family seeds its own fixture through the owner ingest and blob routes and restores it before each grant., Declaration read from the file the operator configured the server with, not from a server route.  
Suite: pdpp-conformance-suite 0.2.0, revision a43657e9c1dfe798c01fb1a45b183378cc082b82  
Core: PDPP Core v0.1.0 locked text (27 October 2026) (2553c73117642b8038fbe9807e65ac327763d87c)  
Verdict: at least one required assertion failed  
Record passes: 218 whole, 0 scoped (service part)  
A pass means every tested example passed. The Tested on list names the examples for each sampled pass.  
“Testing cannot guarantee conformance to a specification since it detects errors rather than their absence.” (ISO/IEC 9646-1 / ITU-T X.290, https://www.itu.int/rec/dologin\_pub.asp?lang=e&amp;id=T-REC-X.290-199504-I%21%21PDF-E&amp;type=items)  
Scope: 1278 in scope, 350 belong to unclaimed roles and are listed apart  
Duties of another party in this deployment: 1 (counted apart from pass, fail and not applicable; never a pass)  

Required assertions  

resource-server: pass 110, scoped pass 0, fail 19, not applicable 2, not verified 298, not tested 0, other party 0, attested 0  
FAIL · 4.7-14a · Core line 449 · 4.7-14a/explicit-fields-syntax-before-stream  
  Core: For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G.  
  Detail: The explicit fields request reached the wrong validation or authorization decision.  
  Evidence: Control HTTP 403; shape {"error":{"type":"permission\_error","code":"\[redacted\]","message":"&lt;string&gt;","param":"&lt;string&gt;","&lt;fields&gt;":\["&lt;string&gt;"\]}}. Deciding HTTP 403; shape {"error":{"type":"permission\_error","code":"\[redacted\]","message":"&lt;string&gt;","&lt;fields&gt;":\["&lt;string&gt;"\]}}. (source: Ordinary resource replies)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 4.7-14b · Core line 449 · 4.7-14b/active-grant-before-field-comparison  
  Core: For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G.  
  Missing input: A cooperating AS control for an inactive answer to the same grant  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 4.7-14c · Core line 449 · 4.7-14c/stream-before-field-comparison  
  Core: For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G.  
  Evidence: Control HTTP 403; shape {"error":{"type":"permission\_error","code":"\[redacted\]","message":"&lt;string&gt;","param":"&lt;string&gt;","&lt;fields&gt;":\["&lt;string&gt;"\]}}. Deciding HTTP 403; shape {"error":{"type":"permission\_error","code":"\[redacted\]","message":"&lt;string&gt;","&lt;fields&gt;":\["&lt;string&gt;"\]}}. (source: Ordinary resource replies)  
FAIL · RS-1 · Core line 2579 · RS-1/query-endpoints-and-owner-delete  
  Core: Implements the query endpoints defined in Section 8: list streams, get stream metadata, list records, get a single record, get a blob, delete a record (owner-authenticated).  
  Detail: List records returned 200.  
  Evidence: List records returned 200. (source: Core query endpoints and owner delete)  
  Evidence: GET /(query-base)/streams → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Core query endpoints and owner delete)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Core query endpoints and owner delete)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Core query endpoints and owner delete)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Core query endpoints and owner delete)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 8.L2071a · Core line 2071 · 8.L2071a/stream-list-counts-match-token-scope  
  Core: Returns streams with record counts, scoped by token kind: for a client token, the streams present in the resolved authorization context; for an owner token, the streams in the subject-scoped data store the owner token is scoped to.  
  Missing input: An owner credential and independently arranged stream inventory for its store  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · RS-2a · Core line 2580 · RS-2a/grant-constraints-bound-every-read@RS-2a  
  Core: Enforces grant constraints on every client request: stream membership, explicit instance handles, frozen \`time\_constraint\`, \`fields\` allowlist, \`required\_fields\`, frozen \`sort\_field\`, and \`resources\` filter.  
  Detail: The resources filter did not limit the list to its fixture records.  
  Evidence: The resources filter did not limit the list to its fixture records. (source: Grant enforcement on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Grant enforcement on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Grant enforcement on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Grant enforcement on client reads)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · 8.L1959b · Core line 1959 · RS-2a/grant-constraints-bound-every-read@8.L1959b  
  Core: Verifies that the requested stream appears in the grant's \`streams\` list.  
  Detail: The resources filter did not limit the list to its fixture records.  
  Evidence: The resources filter did not limit the list to its fixture records. (source: Grant enforcement on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Grant enforcement on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Grant enforcement on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Grant enforcement on client reads)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · 8.L1962a · Core line 1962 · RS-2a/grant-constraints-bound-every-read@8.L1962a  
  Core: If all checks pass, returns records filtered accordingly.  
  Detail: The resources filter did not limit the list to its fixture records.  
  Evidence: The resources filter did not limit the list to its fixture records. (source: Grant enforcement on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Grant enforcement on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Grant enforcement on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Grant enforcement on client reads)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · RS-2b · Core line 2580 · RS-2b/each-disclosure-under-one-grant@RS-2b  
  Core: Authorizes each disclosure under one grant and never combines the constraints of different grants.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE NOT VERIFIED (record: FAIL) · RS-2a · Core line 2580 · RS-2b/each-disclosure-under-one-grant@RS-2a  
  Core: Enforces grant constraints on every client request: stream membership, explicit instance handles, frozen \`time\_constraint\`, \`fields\` allowlist, \`required\_fields\`, frozen \`sort\_field\`, and \`resources\` filter.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · RS-5b · Core line 2583 · RS-5b/client-request-predicates-rejected@RS-5b  
  Core: For client tokens in v0.1, rejects request-time predicate filters and enforces the frozen grant constraints.  
  Evidence: filter\[title\] was rejected with 400 invalid\_request. filter\[created\_at\]\[gte\] was rejected with 400 invalid\_request. (source: Client record list with request-time predicates)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with request-time predicates)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with request-time predicates)  
PASS · 8.L1967a · Core line 1967 · RS-5b/client-request-predicates-rejected@8.L1967a  
  Core: In v0.1, client-token reads do not have request-time predicate filters (see List records below); the resource server enforces the frozen grant constraints and rejects a client request-time predicate filter rather than evaluating it.  
  Evidence: filter\[title\] was rejected with 400 invalid\_request. filter\[created\_at\]\[gte\] was rejected with 400 invalid\_request. (source: Client record list with request-time predicates)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with request-time predicates)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with request-time predicates)  
NOT-VERIFIED · 8.L2234a · Core line 2234 · RS-5b/client-request-predicates-rejected@8.L2234a  
  Core: Client-token requests that contain any exact or range \`filter\[...\]\` parameter MUST be rejected with HTTP 400 \`invalid\_request\` before the RS consults current SourceDeclaration or serving metadata.  
  Missing input: Observation of 8.L2234a: A trace of the resource server's lookups of the current declaration or serving metadata, to show the refusal came before them; the status and body are the same either way.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.L2234b · Core line 2234 · RS-5b/client-request-predicates-rejected@8.L2234b  
  Core: This rejection applies regardless of whether the field or operator would otherwise be declared.  
  Evidence: filter\[title\] was rejected with 400 invalid\_request. filter\[created\_at\]\[gte\] was rejected with 400 invalid\_request. (source: Client record list with request-time predicates)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with request-time predicates)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with request-time predicates)  
PASS · 8.L2221a · Core line 2221 · RS-5b/client-request-predicates-rejected@8.L2221a  
  Core: Client-token requests MUST reject exact and range forms in v0.1.  
  Evidence: filter\[title\] was rejected with 400 invalid\_request. filter\[created\_at\]\[gte\] was rejected with 400 invalid\_request. (source: Client record list with request-time predicates)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with request-time predicates)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with request-time predicates)  
PASS · RS-6 · Core line 2584 · RS-6/structured-errors@RS-6  
  Core: Returns structured errors as defined in Section 8 (unified error table).  
  Evidence: The missing token error carried type, code, message and request\_id. (source: Error from the missing token read)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the missing token read)  
  Evidence: The invalid token error carried type, code, message and request\_id. (source: Error from the invalid token read)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the invalid token read)  
  Evidence: The stream outside the grant error carried type, code, message and request\_id. (source: Error from the stream outside the grant read)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the stream outside the grant read)  
  Evidence: The unknown record error carried type, code, message and request\_id. (source: Error from the unknown record read)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the unknown record read)  
  Evidence: The malformed limit error carried type, code, message and request\_id. (source: Error from the malformed limit read)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the malformed limit read)  
  Evidence: The unknown cursor error carried type, code, message and request\_id. (source: Error from the unknown cursor read)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the unknown cursor read)  
PASS · 8.L1963a · Core line 1963 · RS-6/structured-errors@8.L1963a  
  Core: If any check fails, returns a structured error (see Errors below).  
  Evidence: The missing token error carried type, code, message and request\_id. (source: Error from the missing token read)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the missing token read)  
  Evidence: The invalid token error carried type, code, message and request\_id. (source: Error from the invalid token read)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the invalid token read)  
  Evidence: The stream outside the grant error carried type, code, message and request\_id. (source: Error from the stream outside the grant read)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the stream outside the grant read)  
  Evidence: The unknown record error carried type, code, message and request\_id. (source: Error from the unknown record read)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the unknown record read)  
  Evidence: The malformed limit error carried type, code, message and request\_id. (source: Error from the malformed limit read)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the malformed limit read)  
  Evidence: The unknown cursor error carried type, code, message and request\_id. (source: Error from the unknown cursor read)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the unknown cursor read)  
PASS · 8.L2384a · Core line 2384 · RS-6/structured-errors@8.L2384a  
  Core: Every 4xx or 5xx response whose HTTP semantics permit a body returns a structured error.  
  Evidence: The missing token error carried type, code, message and request\_id. (source: Error from the missing token read)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the missing token read)  
  Evidence: The invalid token error carried type, code, message and request\_id. (source: Error from the invalid token read)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the invalid token read)  
  Evidence: The stream outside the grant error carried type, code, message and request\_id. (source: Error from the stream outside the grant read)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the stream outside the grant read)  
  Evidence: The unknown record error carried type, code, message and request\_id. (source: Error from the unknown record read)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the unknown record read)  
  Evidence: The malformed limit error carried type, code, message and request\_id. (source: Error from the malformed limit read)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the malformed limit read)  
  Evidence: The unknown cursor error carried type, code, message and request\_id. (source: Error from the unknown cursor read)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the unknown cursor read)  
PASS · 8.L2414a · Core line 2414 · RS-6/structured-errors@8.L2414a  
  Core: Malformed request parameter, mutually exclusive parameters, or a malformed \`PDPP-Version\` field.  
  Evidence: The malformed limit error carried type, code, message and request\_id. (source: Error from the malformed limit read)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the malformed limit read)  
PASS · 8.L2418a · Core line 2418 · RS-6/structured-errors@8.L2418a  
  Core: Missing, invalid, or inactive access token.  
  Evidence: The missing token error carried type, code, message and request\_id. (source: Error from the missing token read)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the missing token read)  
  Evidence: The invalid token error carried type, code, message and request\_id. (source: Error from the invalid token read)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the invalid token read)  
PASS · 8.L2422a · Core line 2422 · RS-6/structured-errors@8.L2422a  
  Core: Stream not in grant.  
  Evidence: The stream outside the grant error carried type, code, message and request\_id. (source: Error from the stream outside the grant read)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the stream outside the grant read)  
PASS · 8.L2429a · Core line 2429 · RS-6/structured-errors@8.L2429a  
  Core: Stream, instance, or record not found.  
  Evidence: The unknown record error carried type, code, message and request\_id. (source: Error from the unknown record read)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the unknown record read)  
PASS · 8.L2434b · Core line 2434 · RS-6/structured-errors@8.L2434b  
  Core: The structured error code is \`authentication\_error\`.  
  Evidence: The missing token error carried type, code, message and request\_id. (source: Error from the missing token read)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the missing token read)  
  Evidence: The invalid token error carried type, code, message and request\_id. (source: Error from the invalid token read)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error from the invalid token read)  
PASS · 8.L2500a · Core line 2500 · RS-6/structured-errors@8.L2500a  
  Core: Every response includes a \`Request-Id\` header for debugging.  
  A pass means every tested example passed.  
  Tested on  
    • RS-6/structured-errors · A granted records read and the sampled malformed, authentication, scope and lookup requests (\#1 GET /\*/streams → 401, \#2 GET /\*/streams → 401, \#3 GET /\*/streams/\* → 403, \#4 GET /\*/streams/\*/records/\* → 404, \#5 GET /\*/streams/\*/records (query: limit) → 400, \#6 GET /\*/streams/\*/records (query: cursor) → 400, \#7 GET /\*/streams/\*/records (query: limit) → 200)  
  Evidence: The missing token reply carried a Request-Id header. The invalid token reply carried a Request-Id header. The stream outside the grant reply carried a Request-Id header. The unknown record reply carried a Request-Id header. The malformed limit reply carried a Request-Id header. The unknown cursor reply carried a Request-Id header. The ordinary records reply carried a Request-Id header. (source: Request-Id on sampled success and error replies)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Request-Id on sampled success and error replies)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Request-Id on sampled success and error replies)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Request-Id on sampled success and error replies)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Request-Id on sampled success and error replies)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Request-Id on sampled success and error replies)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Request-Id on sampled success and error replies)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: Request-Id on sampled success and error replies)  
FAIL · 8.L2416a · Core line 2416 · 8.L2416a/owner-current-field-error  
  Core: Owner-token current-capability read requests a field absent from the current stream schema.  
  Detail: An unknown field on an owner-current read did not return 400 unknown\_field.  
  Evidence: An unknown field on an owner-current read did not return 400 unknown\_field. (source: Owner-current field refusal)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Owner-current field refusal)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · 8.L2416b · Core line 2416 · 8.L2416b/client-field-errors@8.L2416b  
  Core: Never use this code to classify a client field outside its grant.  
  Evidence: The server classified the denial from the client's grant. The server classified the denial from the client's grant. (source: Client field refusal classification)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client field refusal classification)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client field refusal classification)  
PASS · 8.L2420a · Core line 2420 · 8.L2416b/client-field-errors@8.L2420a  
  Core: A well-formed client \`fields\` request includes names outside the grant.  
  Evidence: The well-formed ungranted field returned 403 field\_not\_granted. The well-formed ungranted field returned 403 field\_not\_granted. (source: Client field refusal status and type)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client field refusal status and type)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client field refusal status and type)  
PASS · RS-9a · Core line 2587 · RS-9a/filter-rejected-before-declaration@RS-9a  
  Core: Rejects client-token exact and range \`filter\[...\]\` parameters with 400 \`invalid\_request\` before consulting current declaration metadata; owner-token current-capability reads MAY retain declared filter behavior.  
  Evidence: filter\[no\_such\_field\] was rejected as invalid\_request. filter\[no\_such\_field\]\[gte\] was rejected as invalid\_request. (source: Client record list with filter parameters)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with filter parameters)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with filter parameters)  
NOT-VERIFIED · RS-9a-lookup-order · Core line 2587 · RS-9a/filter-rejected-before-declaration@RS-9a-lookup-order  
  Core: Rejects client-token exact and range \`filter\[...\]\` parameters with 400 \`invalid\_request\` before consulting current declaration metadata; owner-token current-capability reads MAY retain declared filter behavior.  
  Missing input: Observation of RS-9a-lookup-order: A trace of the resource server's lookups of the current declaration or serving metadata, to show the refusal came before them; the status and body are the same either way.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · RS-10 · Core line 2589 · RS-10/unknown-parameters-and-shapes-rejected@RS-10  
  Core: Rejects unknown query parameters and unsupported query shapes with 400 instead of silently ignoring them.  
  A pass means every tested example passed.  
  Tested on  
    • RS-10/unknown-parameters-and-shapes-rejected · A client list with an unknown query parameter (\#1 GET /\*/streams/\*/records (query: \*) → 400)  
    • RS-10/unknown-parameters-and-shapes-rejected · A client list requesting expand\[\] (\#1 GET /\*/streams/\*/records (query: expand\[\]) → 400)  
    • RS-10/unknown-parameters-and-shapes-rejected · A client list specifying expand\_limit\[relation\] (\#1 GET /\*/streams/\*/records (query: \*) → 400)  
    • RS-10/unknown-parameters-and-shapes-rejected · A client list naming a view (\#1 GET /\*/streams/\*/records (query: \*) → 400)  
  Evidence: bogus was rejected with 400. (source: Client record list with unsupported parameters)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with unsupported parameters)  
  Evidence: expand\[\] was rejected with 400. (source: Client record list with expand\[\])  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with expand\[\])  
  Evidence: expand\_limit\[folder\] was rejected with 400. (source: Client record list with expand\_limit\[\])  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with expand\_limit\[\])  
  Evidence: view was rejected with 400. (source: Client record list with a view parameter)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with a view parameter)  
PASS · 8.L2230b · Core line 2230 · RS-10/unknown-parameters-and-shapes-rejected@8.L2230b  
  Core: Unknown query parameters and unsupported query shapes MUST be rejected with HTTP 400 and MUST NOT be silently ignored.  
  A pass means every tested example passed.  
  Tested on  
    • RS-10/unknown-parameters-and-shapes-rejected · A client list with an unknown query parameter (\#1 GET /\*/streams/\*/records (query: \*) → 400)  
    • RS-10/unknown-parameters-and-shapes-rejected · A client list requesting expand\[\] (\#1 GET /\*/streams/\*/records (query: expand\[\]) → 400)  
    • RS-10/unknown-parameters-and-shapes-rejected · A client list specifying expand\_limit\[relation\] (\#1 GET /\*/streams/\*/records (query: \*) → 400)  
    • RS-10/unknown-parameters-and-shapes-rejected · A client list naming a view (\#1 GET /\*/streams/\*/records (query: \*) → 400)  
  Evidence: bogus was rejected with 400. (source: Client record list with unsupported parameters)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with unsupported parameters)  
  Evidence: expand\[\] was rejected with 400. (source: Client record list with expand\[\])  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with expand\[\])  
  Evidence: expand\_limit\[folder\] was rejected with 400. (source: Client record list with expand\_limit\[\])  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with expand\_limit\[\])  
  Evidence: view was rejected with 400. (source: Client record list with a view parameter)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with a view parameter)  
NOT-VERIFIED · 8.L2259a · Core line 2259 · RS-10/unknown-parameters-and-shapes-rejected@8.L2259a  
  Core: Expansion: A client-token expansion request is rejected with 400 \`invalid\_request\` before declaration lookup.  
  Missing input: Observation of 8.L2259a: A trace of the resource server's lookups of the current declaration or serving metadata, to show the refusal came before them; the status and body are the same either way.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2334c · Core line 2334 · RS-10/unknown-parameters-and-shapes-rejected@8.L2334c  
  Core: Owner-token current-capability reads support \`expand\[\]\`; client-token requests reject it in v0.1 before declaration lookup.  
  Missing input: Observation of 8.L2334c: A trace of the resource server's lookups of the current declaration or serving metadata, to show the refusal came before them; the status and body are the same either way.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2222a · Core line 2222 · RS-10/unknown-parameters-and-shapes-rejected@8.L2222a  
  Core: Client-token records requests MUST reject \`view\`; clients use explicit \`fields\` or the field projection already frozen into the grant.  
  Missing input: Observation of 8.L2222a: the probe names the view 'basic', which the target may not publish; a 400 for an unknown view does not show that a valid view is refused on a client read, and the names the target publishes need an owner read this case does not make. An accepted view still fails this record  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.L2224a · Core line 2224 · RS-10/unknown-parameters-and-shapes-rejected@8.L2224a  
  Core: Client-token requests MUST reject this parameter in v0.1.  
  Evidence: expand\[\] was rejected with 400. (source: Client record list with expand\[\])  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with expand\[\])  
PASS · 8.L2225a · Core line 2225 · RS-10/unknown-parameters-and-shapes-rejected@8.L2225a  
  Core: Client-token requests MUST reject this parameter in v0.1.  
  Evidence: expand\_limit\[folder\] was rejected with 400. (source: Client record list with expand\_limit\[\])  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client record list with expand\_limit\[\])  
PASS · RS-11a · Core line 2590 · RS-11a/version-selection-and-rejection@RS-11a  
  Core: Implements \[API versioning\](\#api-versioning): supports the exact \`0.1\` contract, selects it for an absent header, rejects malformed or unsupported values without fallback, reports the selected contract in responses, and publishes the matching default in protected resource metadata.  
  Evidence: An absent header selected 0.1. (source: PDPP-Version absent on a client read)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: PDPP-Version absent on a client read)  
  Evidence: An explicit 0.1 was selected. (source: PDPP-Version 0.1 on a client read)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: PDPP-Version 0.1 on a client read)  
  Evidence: 0.1.0 selected its own contract or was refused without selection. v0.1 selected its own contract or was refused without selection. 2026-04-06 selected its own contract or was refused without selection. (source: Exact selection or refusal of alternate HTTP contracts)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Exact selection or refusal of alternate HTTP contracts)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Exact selection or refusal of alternate HTTP contracts)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Exact selection or refusal of alternate HTTP contracts)  
  Evidence: 0.1.0 was refused as unsupported\_version. v0.1 was refused as unsupported\_version. 2026-04-06 was refused as unsupported\_version. (source: PDPP-Version aliases refused as unsupported\_version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused as unsupported\_version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused as unsupported\_version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused as unsupported\_version)  
  Evidence: 0.1.0 refusal named PDPP-Version as the param. v0.1 refusal named PDPP-Version as the param. 2026-04-06 refusal named PDPP-Version as the param. (source: PDPP-Version aliases refused with param PDPP-Version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused with param PDPP-Version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused with param PDPP-Version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused with param PDPP-Version)  
  Evidence: 0.1.0 selected no contract. v0.1 selected no contract. 2026-04-06 selected no contract. (source: PDPP-Version aliases served without a selected contract)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases served without a selected contract)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases served without a selected contract)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases served without a selected contract)  
  Evidence: "\\"0.1\\"" was rejected as invalid\_request. "" was rejected as invalid\_request. "0.1, 0.1" was rejected as invalid\_request. (source: Malformed PDPP-Version on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Malformed PDPP-Version on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Malformed PDPP-Version on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Malformed PDPP-Version on client reads)  
  Evidence: 0.1.0 was refused without protected record data. v0.1 was refused without protected record data. 2026-04-06 was refused without protected record data. (source: Refused PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused PDPP-Version reply carries no record data)  
  Evidence: "\\"0.1\\"" was refused without protected record data. "" was refused without protected record data. "0.1, 0.1" was refused without protected record data. (source: Refused malformed PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused malformed PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused malformed PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused malformed PDPP-Version reply carries no record data)  
  Evidence: An error response reported the selected contract. (source: PDPP-Version on a refused read)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version on a refused read)  
  Evidence: Protected resource metadata publishes 0.1 as the default contract. (source: Default contract in protected resource metadata)  
  Evidence: GET /.well-known/oauth-protected-resource → HTTP 200; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Default contract in protected resource metadata)  
PASS · 8.L2047a · Core line 2047 · RS-11a/version-selection-and-rejection@8.L2047a  
  Core: A required JSON string identifying the HTTP contract selected when \`PDPP-Version\` is absent on the advertised \`pdpp\_core\_query\_base\`.  
  Evidence: Protected resource metadata publishes 0.1 as the default contract. (source: Default contract in protected resource metadata)  
  Evidence: GET /.well-known/oauth-protected-resource → HTTP 200; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Default contract in protected resource metadata)  
PASS · 8.L2482a · Core line 2482 · RS-11a/version-selection-and-rejection@8.L2482a  
  Core: If the field is absent, an RS implementing this contract MUST select \`0.1\`.  
  Evidence: An absent header selected 0.1. (source: PDPP-Version absent on a client read)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: PDPP-Version absent on a client read)  
PASS · 8.L2482c · Core line 2482 · RS-11a/version-selection-and-rejection@8.L2482c  
  Core: If the field is present and syntactically valid, the RS MUST either select that exact supported identifier or reject the request with HTTP 400 and error code \`unsupported\_version\`.  
  Evidence: An explicit 0.1 was selected. (source: PDPP-Version 0.1 on a client read)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: PDPP-Version 0.1 on a client read)  
  Evidence: 0.1.0 selected its own contract or was refused without selection. v0.1 selected its own contract or was refused without selection. 2026-04-06 selected its own contract or was refused without selection. (source: Exact selection or refusal of alternate HTTP contracts)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Exact selection or refusal of alternate HTTP contracts)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Exact selection or refusal of alternate HTTP contracts)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Exact selection or refusal of alternate HTTP contracts)  
PASS · 8.L2482e · Core line 2482 · RS-11a/version-selection-and-rejection@8.L2482e  
  Core: The values \`0.1.0\`, \`v0.1\`, and \`2026-04-06\` are not aliases for \`0.1\`.  
  Evidence: 0.1.0 was refused or served under its own identifier. v0.1 was refused or served under its own identifier. 2026-04-06 was refused or served under its own identifier. (source: Alternate HTTP contract identifiers do not select 0.1)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Alternate HTTP contract identifiers do not select 0.1)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Alternate HTTP contract identifiers do not select 0.1)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Alternate HTTP contract identifiers do not select 0.1)  
PASS · 8.L2417a · Core line 2417 · RS-11a/version-selection-and-rejection@8.L2417a  
  Core: A syntactically valid \`PDPP-Version\` identifies an unsupported HTTP contract, or the resolved grant uses an unsupported grant schema.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11a/version-selection-and-rejection · Refusals of unsupported HTTP contract identifiers (\#1 GET /\*/streams/\*/records (query: limit) → 400, \#2 GET /\*/streams/\*/records (query: limit) → 400, \#3 GET /\*/streams/\*/records (query: limit) → 400)  
  Evidence: 0.1.0 was refused as unsupported\_version. v0.1 was refused as unsupported\_version. 2026-04-06 was refused as unsupported\_version. (source: PDPP-Version aliases refused as unsupported\_version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused as unsupported\_version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused as unsupported\_version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused as unsupported\_version)  
PASS · 8.L2417b · Core line 2417 · RS-11a/version-selection-and-rejection@8.L2417b  
  Core: For an HTTP-contract rejection, \`param\` is \`PDPP-Version\`.  
  Evidence: 0.1.0 refusal named PDPP-Version as the param. v0.1 refusal named PDPP-Version as the param. 2026-04-06 refusal named PDPP-Version as the param. (source: PDPP-Version aliases refused with param PDPP-Version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused with param PDPP-Version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused with param PDPP-Version)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases refused with param PDPP-Version)  
PASS · 8.L2417c · Core line 2417 · RS-11a/version-selection-and-rejection@8.L2417c  
  Core: This code does not authorize fallback to another contract or reinterpretation of the grant.  
  Evidence: 0.1.0 selected no contract. v0.1 selected no contract. 2026-04-06 selected no contract. (source: PDPP-Version aliases served without a selected contract)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases served without a selected contract)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases served without a selected contract)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: PDPP-Version aliases served without a selected contract)  
PASS · 8.L2442e · Core line 2442 · RS-11a/version-selection-and-rejection@8.L2442e  
  Core: A quoted string, an empty value, a comma-separated list, or duplicate \`PDPP-Version\` field lines is invalid.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11a/version-selection-and-rejection · A quoted, empty, and comma-separated HTTP version value (\#1 GET /\*/streams/\*/records (query: limit) → 400, \#2 GET /\*/streams/\*/records (query: limit) → 400, \#3 GET /\*/streams/\*/records (query: limit) → 400)  
  Evidence: "\\"0.1\\"" was rejected as invalid\_request. "" was rejected as invalid\_request. "0.1, 0.1" was rejected as invalid\_request. (source: Malformed PDPP-Version on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Malformed PDPP-Version on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Malformed PDPP-Version on client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Malformed PDPP-Version on client reads)  
PASS · 8.L2498c · Core line 2498 · RS-11a/version-selection-and-rejection@8.L2498c  
  Core: An incompatible HTTP contract MUST have a distinct identifier and MUST NOT be served as \`0.1\`.  
  Evidence: 0.1.0 was refused or served under its own identifier. v0.1 was refused or served under its own identifier. 2026-04-06 was refused or served under its own identifier. (source: Alternate HTTP contract identifiers do not select 0.1)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Alternate HTTP contract identifiers do not select 0.1)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Alternate HTTP contract identifiers do not select 0.1)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Alternate HTTP contract identifiers do not select 0.1)  
PASS · 8.L2484c · Core line 2484 · RS-11a/version-selection-and-rejection@8.L2484c  
  Core: No request with an invalid or unsupported version may disclose protected data or perform the requested operation.  
  Evidence: 0.1.0 was refused without protected record data. v0.1 was refused without protected record data. 2026-04-06 was refused without protected record data. (source: Refused PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused PDPP-Version reply carries no record data)  
  Evidence: "\\"0.1\\"" was refused without protected record data. "" was refused without protected record data. "0.1, 0.1" was refused without protected record data. (source: Refused malformed PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused malformed PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused malformed PDPP-Version reply carries no record data)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Refused malformed PDPP-Version reply carries no record data)  
NOT-VERIFIED · 8.17-18 · Core line 2492 · RS-11a/version-selection-and-rejection@8.17-18  
  Core: An RS MUST reject use under another contract with HTTP 400 and error code \`invalid\_cursor\`.  
  Missing input: Observation of 8.17-18: a second supported HTTP contract on the same resource  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-15a · Core line 2594 · RS-15a/client-stream-metadata-is-a-grant-projection@RS-15a  
  Core: For client-token stream-metadata reads, returns only a projection derived from the resolved authorization context: the granted stream and its explicitly granted fields, and immutable/frozen grant facts.  
  Missing input: A protocol decision for An independently captured issued grant for the stream metadata, including any frozen sort\_field; An independently captured issued grant for the stream metadata, including any frozen sort\_field  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.L2110a · Core line 2110 · RS-15a/client-stream-metadata-is-a-grant-projection@8.L2110a  
  Core: Client token: The response is a closed projection.  
  Evidence: The client projection with created\_at granted listed only granted fields and frozen facts. The client projection without created\_at granted listed only granted fields and frozen facts. (source: Stream metadata read with a client token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with a client token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with a client token)  
NOT-VERIFIED · 8.L2110b · Core line 2110 · RS-15a/client-stream-metadata-is-a-grant-projection@8.L2110b  
  Core: It contains the granted stream's explicitly granted fields and immutable or frozen grant facts, including \`sort\_field\` only when the grant freezes it.  
  Missing input: A protocol decision for An independently captured issued grant for the stream metadata, including any frozen sort\_field; An independently captured issued grant for the stream metadata, including any frozen sort\_field  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.L2110c · Core line 2110 · RS-15a/client-stream-metadata-is-a-grant-projection@8.L2110c  
  Core: It MUST NOT expose the current \`cursor\_field\`.  
  Evidence: The client projection with created\_at granted listed only granted fields and frozen facts. The client projection without created\_at granted listed only granted fields and frozen facts. (source: Stream metadata read with a client token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with a client token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with a client token)  
PASS · 8.L2110d · Core line 2110 · RS-15a/client-stream-metadata-is-a-grant-projection@8.L2110d  
  Core: Current query, view, relationship, filter, expansion, and aggregation capabilities MUST NOT appear unless a future frozen grant vocabulary includes them.  
  Evidence: The client projection with created\_at granted listed only granted fields and frozen facts. The client projection without created\_at granted listed only granted fields and frozen facts. (source: Stream metadata read with a client token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with a client token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with a client token)  
PASS · 8.L2110f · Core line 2110 · RS-15a/client-stream-metadata-is-a-grant-projection@8.L2110f  
  Core: Current metadata MAY report availability or \`freshness\` (see \[Freshness metadata\](\#freshness)), or reject an unavailable operation, but MUST NOT make the grant appear broader or semantically different than issued.  
  Evidence: The client projection with created\_at granted listed only granted fields and frozen facts. The client projection without created\_at granted listed only granted fields and frozen facts. (source: Stream metadata read with a client token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with a client token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with a client token)  
  Evidence: The client metadata omitted freshness or kept it within its authorized instance. The client metadata omitted freshness or kept it within its authorized instance. (source: Freshness in client stream metadata)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Freshness in client stream metadata)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Freshness in client stream metadata)  
NOT-VERIFIED · 8.L2110g · Core line 2110 · RS-15a/client-stream-metadata-is-a-grant-projection@8.L2110g  
  Core: A source declaration change after grant issuance MUST NOT become visible through this endpoint.  
  Missing input: Observation of 8.L2110g: A control that changes the source declaration between grant issuance and the read.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-15b · Core line 2594 · RS-15a/client-stream-metadata-is-a-grant-projection@RS-15b  
  Core: MUST NOT include current view, relationship, filter, expansion, or aggregation capability unless that capability is explicitly part of a future frozen grant vocabulary, and MUST NOT surface a source-declaration change made after grant issuance.  
  Missing input: Observation of RS-15b: A control that changes the source declaration between grant issuance and the read.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-15c · Core line 2594 · RS-15a/client-stream-metadata-is-a-grant-projection@RS-15c  
  Core: MUST NOT include current view, relationship, filter, expansion, or aggregation capability unless that capability is explicitly part of a future frozen grant vocabulary, and MUST NOT surface a source-declaration change made after grant issuance.  
  Missing input: Observation of RS-15c: A control that changes the source declaration between grant issuance and the read.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · RS-14 · Core line 2593 · RS-14/owner-stream-metadata-is-whole@RS-14  
  Core: For owner-token stream-metadata reads, returns the full current stream metadata within the owner's subject/source/connection scope, including current query, view, and relationship capabilities.  
  Evidence: Owner stream metadata listed every declared field with its query, view and relationship capabilities. Owner stream metadata read the related stream of the store. (source: Stream metadata read with the owner token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with the owner token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with the owner token)  
PASS · 8.L2109a · Core line 2109 · RS-14/owner-stream-metadata-is-whole@8.L2109a  
  Core: Owner token: the metadata document is returned whole — full current schema, query capabilities, views, and relationships — rather than field-projected by any grant.  
  Evidence: Owner stream metadata listed every declared field with its query, view and relationship capabilities. Owner stream metadata read the related stream of the store. (source: Stream metadata read with the owner token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with the owner token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with the owner token)  
PASS · 8.L2107b · Core line 2107 · RS-14/owner-stream-metadata-is-whole@8.L2107b  
  Core: An owner-token caller may fetch metadata for streams in the subject's data store the owner token is scoped to.  
  Evidence: Owner stream metadata listed every declared field with its query, view and relationship capabilities. Owner stream metadata read the related stream of the store. (source: Stream metadata read with the owner token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with the owner token)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read with the owner token)  
PASS · 8.L2107a · Core line 2107 · 8.L2107a/client-metadata-only-for-granted-streams  
  Core: A client-token caller may fetch metadata only for a stream present in its resolved authorization context.  
  Evidence: The metadata of a stream outside the grant was refused as grant\_stream\_not\_allowed. (source: Stream metadata read for a stream outside the grant)  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Stream metadata read for a stream outside the grant)  
PASS · RS-16a · Core line 2595 · RS-16a/protected-resource-metadata-and-challenge@RS-16a  
  Core: Publishes RFC 9728 protected resource metadata at the location RFC 9728 Section 3 derives from its resource identifier, carrying \`resource\`, the four required \`pdpp\_\`-prefixed members defined in Section 8, and \`authorization\_servers\` when its issuer set is enumerable.  
  Evidence: Metadata carried the resource identifier and valid values for the Core members. (source: RFC 9728 metadata document)  
  Evidence: GET /.well-known/oauth-protected-resource → HTTP 200; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: RFC 9728 metadata document)  
  Evidence: The 401 challenge named the Bearer \[redacted\] (source: RFC 6750 challenge scheme)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: RFC 6750 challenge scheme)  
  Evidence: The 401 challenge named the metadata document. (source: RFC 9728 challenge metadata pointer)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: RFC 9728 challenge metadata pointer)  
  Evidence: A rejected token was challenged with error=invalid\_token. (source: Request presenting a rejected Bearer \[redacted\])  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Request presenting a rejected Bearer \[redacted\])  
PASS · RS-16c · Core line 2595 · RS-16a/protected-resource-metadata-and-challenge@RS-16c  
  Core: Returns a \`WWW-Authenticate: Bearer\` challenge on 401 per RFC 6750 Section 3, carrying the RFC 9728 \`resource\_metadata\` parameter.  
  Evidence: The 401 challenge named the Bearer \[redacted\] (source: RFC 6750 challenge scheme)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: RFC 6750 challenge scheme)  
  Evidence: The 401 challenge named the metadata document. (source: RFC 9728 challenge metadata pointer)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: RFC 9728 challenge metadata pointer)  
PASS · 8.L2036a · Core line 2036 · RS-16a/protected-resource-metadata-and-challenge@8.L2036a  
  Core: On a 401, the resource server MUST include a \`WWW-Authenticate: Bearer\` challenge, as RFC 6750 Section 3 requires.  
  Evidence: The 401 challenge named the Bearer \[redacted\] (source: RFC 6750 challenge scheme)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: RFC 6750 challenge scheme)  
PASS · 8.L2036b · Core line 2036 · RS-16a/protected-resource-metadata-and-challenge@8.L2036b  
  Core: It MUST set \`error="invalid\_token"\` when a token was presented and rejected.  
  Evidence: A rejected token was challenged with error=invalid\_token. (source: Request presenting a rejected Bearer \[redacted\])  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Request presenting a rejected Bearer \[redacted\])  
PASS · 8.L2036c · Core line 2036 · RS-16a/protected-resource-metadata-and-challenge@8.L2036c  
  Core: And it MUST include the \`resource\_metadata\` parameter RFC 9728 Section 5.1 defines, carrying the URL of this document.  
  Evidence: The 401 challenge named the metadata document. (source: RFC 9728 challenge metadata pointer)  
  Evidence: GET /(query-base)/streams → HTTP 401; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: RFC 9728 challenge metadata pointer)  
PASS · 8.L2038a · Core line 2038 · RS-16a/protected-resource-metadata-and-challenge@8.L2038a  
  Core: The \`resource\` member is the resource server's own identifier, as RFC 9728 Section 2 requires.  
  Evidence: The metadata named the resource server's own identifier. (source: RFC 9728 resource identifier)  
  Evidence: GET /.well-known/oauth-protected-resource → HTTP 200; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: RFC 9728 resource identifier)  
PASS · RS-16a · Core line 2595 · RS-16a/metadata-names-issuer-and-query-base@RS-16a  
  Core: Publishes RFC 9728 protected resource metadata at the location RFC 9728 Section 3 derives from its resource identifier, carrying \`resource\`, the four required \`pdpp\_\`-prefixed members defined in Section 8, and \`authorization\_servers\` when its issuer set is enumerable.  
  Evidence: The required metadata values matched Core and any observed freshness had a declared granularity. (source: RFC 9728 metadata document)  
  Evidence: GET /.well-known/oauth-protected-resource → HTTP 200; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: RFC 9728 metadata document)  
  Evidence: Metadata supplied a well-formed Core query base. The advertised query base listed the stream the fixture grant authorizes. (source: Core query base in RFC 9728 metadata)  
  Evidence: GET /.well-known/oauth-protected-resource → HTTP 200; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Core query base in RFC 9728 metadata)  
  Evidence: GET /(query-base)/streams → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Core query base in RFC 9728 metadata)  
  Evidence: Issuer discovery followed the observed issuer inventory. (source: Authorization servers named in RFC 9728 metadata)  
  Evidence: GET /.well-known/oauth-protected-resource → HTTP 200; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Authorization servers named in RFC 9728 metadata)  
PASS · 8.L2044a · Core line 2044 · RS-16a/metadata-names-issuer-and-query-base@8.L2044a  
  Core: The base path the Section 8 endpoint paths extend, so a client composes a record query without assuming a version segment.  
  Evidence: Metadata supplied a well-formed Core query base. The advertised query base listed the stream the fixture grant authorizes. (source: Core query base in RFC 9728 metadata)  
  Evidence: GET /.well-known/oauth-protected-resource → HTTP 200; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Core query base in RFC 9728 metadata)  
  Evidence: GET /(query-base)/streams → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Core query base in RFC 9728 metadata)  
PASS · 8.L2054a · Core line 2054 · RS-16a/metadata-names-issuer-and-query-base@8.L2054a  
  Core: A PDPP resource server MUST publish \`authorization\_servers\` when that set is enumerable, so a client can reach the issuer without prior configuration.  
  Evidence: Issuer discovery followed the observed issuer inventory. (source: Authorization servers named in RFC 9728 metadata)  
  Evidence: GET /.well-known/oauth-protected-resource → HTTP 200; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Authorization servers named in RFC 9728 metadata)  
NOT-VERIFIED · 8.L2045a · Core line 2045 · 8.L2045a/metadata-token-kinds-and-self-export-match-reads@8.L2045a  
  Core: The \`pdpp\_token\_kind\` values this resource server accepts: the kinds Section 8 defines, plus any kind defined by a profile that the resource server implements.  
  Missing input: A protocol decision for An independently provisioned inventory of profile token kinds for this resource  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.L2046a · Core line 2046 · 8.L2045a/metadata-token-kinds-and-self-export-match-reads@8.L2046a  
  Core: Whether an owner token may read the owner's own data through the client query endpoints without a client grant.  
  Evidence: pdpp\_self\_export\_supported is a boolean. The owner token read through the client query endpoints with no grant, and self-export is declared. (source: pdpp\_self\_export\_supported held against an owner-token read with no client grant)  
  Evidence: GET /.well-known/oauth-protected-resource → HTTP 200; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: pdpp\_self\_export\_supported held against an owner-token read with no client grant)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: pdpp\_self\_export\_supported held against an owner-token read with no client grant)  
PASS · RS-22a · Core line 2601 · RS-22a/time-bounds-follow-the-frozen-type@RS-22a  
  Core: Compares time values and bounds by the grant's frozen \`time\_constraint.type\`, never a current declaration, as calendar dates or exact instants, without a host, viewer, or owner time zone.  
  Evidence: The time-bounded read returned the expected fixture records. The time-bounded read returned the expected fixture records. The time-bounded read returned the expected fixture records. (source: Time-constrained client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Time-constrained client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Time-constrained client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Time-constrained client reads)  
PASS · 7-1402-8 · Core line 1402 · RS-22a/time-bounds-follow-the-frozen-type@7-1402-8  
  Core: \`since\` is inclusive; \`until\` is exclusive.  
  Evidence: The time-bounded read returned the expected fixture records. The time-bounded read returned the expected fixture records. The time-bounded read returned the expected fixture records. (source: Time-constrained client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Time-constrained client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Time-constrained client reads)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Time-constrained client reads)  
PASS · RS-22c · Core line 2601 · RS-22c/absent-or-invalid-time-excluded-everywhere@RS-22c  
  Core: Excludes a record whose value is absent, null, or invalid from every read surface.  
  A pass means every tested example passed.  
  Tested on  
    • RS-22c/absent-or-invalid-time-excluded-everywhere · Ordinary lists, record details and the arranged initial syncs under a frozen time constraint (\#1 GET /\*/streams/\*/records/\* → 404, \#2 GET /\*/streams/\*/records/\* → 200, \#3 GET /\*/streams/\*/records (query: limit) → 200, \#4 GET /\*/streams/\*/records/\* → 404, \#5 GET /\*/streams/\*/records/\* → 404, \#6 GET /\*/streams/\*/records/\* → 200, \#7 GET /\*/streams/\*/records (query: limit) → 200, \#8 GET /\*/streams/\*/records (query: changes\_since, limit) → 200)  
    • RS-22c/absent-or-invalid-time-excluded-everywhere · Blob fetch under the same frozen time grant before and after its referencing record acquires an invalid time (\#1 GET /v1/blobs/\* (query: instance\_id) → 404)  
  Evidence: The record with an invalid leap second read as not found. A valid record under the same constraint was readable. An ordinary list included the valid witness and excluded records with invalid time. The record with a date-time in a date field read as not found. The record with a null value read as not found. A valid record under the same constraint was readable. An ordinary list included the valid witness and excluded records with invalid time. An incremental sync disclosed only records with a valid time. (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Reads under a time constraint)  
  Evidence: The frozen time grant could no longer fetch the blob. (source: A blob reference with time outside the frozen grant)  
  Evidence: GET /(query-base)/blobs/(blob) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: A blob reference with time outside the frozen grant)  
PASS · RS-22a · Core line 2601 · RS-22c/absent-or-invalid-time-excluded-everywhere@RS-22a  
  Core: Compares time values and bounds by the grant's frozen \`time\_constraint.type\`, never a current declaration, as calendar dates or exact instants, without a host, viewer, or owner time zone.  
  A pass means every tested example passed.  
  Tested on  
    • RS-22c/absent-or-invalid-time-excluded-everywhere · Ordinary lists, record details and the arranged initial syncs under a frozen time constraint (\#1 GET /\*/streams/\*/records/\* → 404, \#2 GET /\*/streams/\*/records/\* → 200, \#3 GET /\*/streams/\*/records (query: limit) → 200, \#4 GET /\*/streams/\*/records/\* → 404, \#5 GET /\*/streams/\*/records/\* → 404, \#6 GET /\*/streams/\*/records/\* → 200, \#7 GET /\*/streams/\*/records (query: limit) → 200, \#8 GET /\*/streams/\*/records (query: changes\_since, limit) → 200)  
    • RS-22c/absent-or-invalid-time-excluded-everywhere · Blob fetch under the same frozen time grant before and after its referencing record acquires an invalid time (\#1 GET /v1/blobs/\* (query: instance\_id) → 404)  
  Evidence: The record with an invalid leap second read as not found. A valid record under the same constraint was readable. An ordinary list included the valid witness and excluded records with invalid time. The record with a date-time in a date field read as not found. The record with a null value read as not found. A valid record under the same constraint was readable. An ordinary list included the valid witness and excluded records with invalid time. An incremental sync disclosed only records with a valid time. (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Reads under a time constraint)  
  Evidence: The frozen time grant could no longer fetch the blob. (source: A blob reference with time outside the frozen grant)  
  Evidence: GET /(query-base)/blobs/(blob) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: A blob reference with time outside the frozen grant)  
PASS · RS-22b · Core line 2601 · RS-22c/absent-or-invalid-time-excluded-everywhere@RS-22b  
  Core: Validates values itself under RFC 3339, including its leap-second rule.  
  A pass means every tested example passed.  
  Tested on  
    • RS-22c/absent-or-invalid-time-excluded-everywhere · Ordinary lists, record details and the arranged initial syncs under a frozen time constraint (\#1 GET /\*/streams/\*/records/\* → 404, \#2 GET /\*/streams/\*/records/\* → 200, \#3 GET /\*/streams/\*/records (query: limit) → 200, \#4 GET /\*/streams/\*/records/\* → 404, \#5 GET /\*/streams/\*/records/\* → 404, \#6 GET /\*/streams/\*/records/\* → 200, \#7 GET /\*/streams/\*/records (query: limit) → 200, \#8 GET /\*/streams/\*/records (query: changes\_since, limit) → 200)  
    • RS-22c/absent-or-invalid-time-excluded-everywhere · Blob fetch under the same frozen time grant before and after its referencing record acquires an invalid time (\#1 GET /v1/blobs/\* (query: instance\_id) → 404)  
  Evidence: The record with an invalid leap second read as not found. A valid record under the same constraint was readable. An ordinary list included the valid witness and excluded records with invalid time. The record with a date-time in a date field read as not found. The record with a null value read as not found. A valid record under the same constraint was readable. An ordinary list included the valid witness and excluded records with invalid time. An incremental sync disclosed only records with a valid time. (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reads under a time constraint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Reads under a time constraint)  
  Evidence: The frozen time grant could no longer fetch the blob. (source: A blob reference with time outside the frozen grant)  
  Evidence: GET /(query-base)/blobs/(blob) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: A blob reference with time outside the frozen grant)  
NOT-VERIFIED · RS-23a · Core line 2602 · RS-23a/instance-handles-on-records-and-reads@RS-23a  
  Core: Puts \`instance\_id\` on every record and tombstone it serves: the grant's handle for a client token, and the owner's handle for an owner token.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-23d · Core line 2602 · RS-23a/instance-handles-on-records-and-reads@RS-23d  
  Core: Identifies records within a stream by instance and canonical key in sync, removals, cursors, and single-record reads.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2336a · Core line 2336 · RS-23a/instance-handles-on-records-and-reads@8.L2336a  
  Core: The \`instance\_id\` query parameter selects the record's instance.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2336d · Core line 2336 · RS-23a/instance-handles-on-records-and-reads@8.L2336d  
  Core: The requirement depends only on the query context, not on whether two instances hold the key.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.13-6 · Core line 2336 · RS-23a/instance-handles-on-records-and-reads@8.13-6  
  Core: It returns 404 \`not\_found\` for an \`instance\_id\` that the query context does not cover.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · RS-23e · Core line 2602 · RS-23e/blob-fetch-requires-instance-id@RS-23e  
  Core: Requires \`instance\_id\` on a single-record read or record delete when the query context covers more than one instance of the stream, and on every blob fetch.  
  Detail: The record read did not supply the expected instance selector in the blob reference.  
  Evidence: The record read did not supply the expected instance selector in the blob reference. (source: Blob reference on a record read)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Blob reference on a record read)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 8.15-1 · Core line 2354 · RS-23e/blob-fetch-requires-instance-id@8.15-1  
  Core: The \`instance\_id\` query parameter selects the blob's instance and is REQUIRED on every blob request.  
  Missing input: A protocol decision for The independently named blob fixture and its bytes.; A protocol decision for A working blob URL control with the known bytes and instance handle.; A protocol decision for A working blob URL before substituting an uncovered instance  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.15-2 · Core line 2354 · RS-23e/blob-fetch-requires-instance-id@8.15-2  
  Core: The resource server MUST reject a blob request without it with 400 \`invalid\_request\`.  
  Missing input: A protocol decision for A working blob URL control with the known bytes and instance handle.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · RS-26a · Core line 2605 · RS-26a/withheld-members-are-absent@RS-26a  
  Core: Builds disclosed \`data\` only from the top-level members the grant and the request-time field selection permit, with no nulls or fabricated values for withheld members.  
  Evidence: Disclosed data held only granted members, with nothing standing in for withheld ones. (source: Client projection)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client projection)  
PASS · 4.3-3 · Core line 284 · RS-26a/withheld-members-are-absent@4.3-3  
  Core: The RS MUST NOT insert nulls or fabricated values for withheld members.  
  Evidence: Disclosed data held only granted members, with nothing standing in for withheld ones. (source: Client projection)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client projection)  
PASS · 4.7-20 · Core line 451 · RS-26a/withheld-members-are-absent@4.7-20  
  Core: For a client-token read, the RS MUST NOT add a field outside the granted field set.  
  Evidence: Disclosed data held only granted members, with nothing standing in for withheld ones. (source: Client projection)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client projection)  
PASS · RS-30c · Core line 2609 · RS-30c/required-fields-survive-narrowing@RS-30c  
  Core: Applies the frozen floor to every client record-data projection and its evidence without declaration lookup.  
  A pass means every tested example passed.  
  Tested on  
    • RS-30c/required-fields-survive-narrowing · Record data in a sparse client list compared with the stored fields visible before narrowing (\#1 GET /\*/streams/\*/records (query: fields, limit) → 200)  
  Evidence: A sparse request kept the grant's required and requested stored fields. (source: Sparse fieldset under a grant)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Sparse fieldset under a grant)  
PASS · 8.L2223b · Core line 2223 · RS-30c/required-fields-survive-narrowing@8.L2223b  
  Core: For a client token, the RS uses the granted fields requested here together with the grant's \`required\_fields\`, as Section 4 defines.  
  A pass means every tested example passed.  
  Tested on  
    • RS-30c/required-fields-survive-narrowing · Record data in a sparse client list compared with the stored fields visible before narrowing (\#1 GET /\*/streams/\*/records (query: fields, limit) → 200)  
  Evidence: A sparse request kept the grant's required and requested stored fields. (source: Sparse fieldset under a grant)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Sparse fieldset under a grant)  
PASS · 4.3-1 · Core line 282 · RS-30c/required-fields-survive-narrowing@4.3-1  
  Core: For a client-token read, the RS MUST include those fields whenever it returns that record's \`data\` and the stored record version has a value for them.  
  A pass means every tested example passed.  
  Tested on  
    • RS-30c/required-fields-survive-narrowing · Record data in a sparse client list compared with the stored fields visible before narrowing (\#1 GET /\*/streams/\*/records (query: fields, limit) → 200)  
  Evidence: A sparse request kept the grant's required and requested stored fields. (source: Sparse fieldset under a grant)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Sparse fieldset under a grant)  
PASS · RS-31a · Core line 2610 · RS-31a/mixed-fields-request-refused-whole@RS-31a  
  Core: For a client request whose explicit \`fields\` contains both granted and ungranted names, returns 403 \`field\_not\_granted\` and no records.  
  Evidence: The whole read was refused as field\_not\_granted with no records. (source: Client list with granted and ungranted fields)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client list with granted and ungranted fields)  
PASS · 8.L2223a · Core line 2223 · RS-31a/mixed-fields-request-refused-whole@8.L2223a  
  Core: Every client-token field MUST be in the grant, or the whole read fails with 403 \`field\_not\_granted\`; see \[Effective projection\](\#record-evidence).  
  Evidence: The whole read was refused as field\_not\_granted with no records. (source: Client list with granted and ungranted fields)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client list with granted and ungranted fields)  
PASS · 4.7-16 · Core line 449 · RS-31a/mixed-fields-request-refused-whole@4.7-16  
  Core: It MUST return no records.  
  Evidence: The whole read was refused as field\_not\_granted with no records. (source: Client list with granted and ungranted fields)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client list with granted and ungranted fields)  
PASS · 4.7-17a · Core line 449 · RS-31a/mixed-fields-request-refused-whole@4.7-17a  
  Core: The error's \`param\` MUST be \`fields\`, and its message MUST name exactly the field names in Q that are absent from G.  
  Evidence: The error's param was fields. (source: Error param of the mixed fields refusal)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error param of the mixed fields refusal)  
PASS · 4.7-17b · Core line 449 · RS-31a/mixed-fields-request-refused-whole@4.7-17b  
  Core: The error's \`param\` MUST be \`fields\`, and its message MUST name exactly the field names in Q that are absent from G.  
  A pass means every tested example passed.  
  Tested on  
    • RS-31a · An error names the requested ungranted fields without naming another recognizable declared field (\#1 GET /\*/streams/\*/records (query: fields) → 403)  
  Evidence: The error named exactly the ungranted fields. (source: Error message of the mixed fields refusal)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error message of the mixed fields refusal)  
PASS · RS-31b · Core line 2610 · RS-31a/mixed-fields-request-refused-whole@RS-31b  
  Core: The error names only the ungranted names.  
  A pass means every tested example passed.  
  Tested on  
    • RS-31a · An error names the requested ungranted fields without naming another recognizable declared field (\#1 GET /\*/streams/\*/records (query: fields) → 403)  
  Evidence: The error named exactly the ungranted fields. (source: Error message of the mixed fields refusal)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Error message of the mixed fields refusal)  
PASS · RS-32a · Core line 2611 · RS-32a/existing-and-invented-names-refused-alike@RS-32a  
  Core: Given the same request and grant, returns the same status, headers, and body, apart from \`request\_id\`, \`Request-Id\`, and \`Date\`, when the same well-formed outside-grant name exists in the current schema and when it is invented.  
  Evidence: The request was refused as field\_not\_granted with no records. The request was refused as field\_not\_granted with no records. A schema-known and an invented ungranted name were refused identically. (source: Two refusals that differ only in the ungranted name)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Two refusals that differ only in the ungranted name)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Two refusals that differ only in the ungranted name)  
PASS · 4.7-18 · Core line 449 · RS-32a/existing-and-invented-names-refused-alike@4.7-18  
  Core: For the same well-formed request and grant, the response MUST be identical whether one of those names exists in the current source schema or not.  
  Evidence: The request was refused as field\_not\_granted with no records. The request was refused as field\_not\_granted with no records. A schema-known and an invented ungranted name were refused identically. (source: Two refusals that differ only in the ungranted name)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Two refusals that differ only in the ungranted name)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Two refusals that differ only in the ungranted name)  
NOT-VERIFIED · RS-33a · Core line 2612 · RS-33a/list-order-follows-the-frozen-sort-field@RS-33a  
  Core: For a client list read whose grant omits the declared date \`cursor\_field\`, uses descending \`(instance\_id, canonical key)\` order by default, even when date order differs.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2245d · Core line 2245 · RS-33a/list-order-follows-the-frozen-sort-field@8.L2245d  
  Core: When the grant has no \`sort\_field\`, client list reads use \`instance\_id\` and canonical key string, in the direction \`order\` selects.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2220a · Core line 2220 · RS-33a/list-order-follows-the-frozen-sort-field@8.L2220a  
  Core: \`desc\` (default) or \`asc\`.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2245b · Core line 2245 · RS-33a/list-order-follows-the-frozen-sort-field@8.L2245b  
  Core: Client-token list reads use the grant's frozen \`sort\_field\` when present, followed by \`instance\_id\` and primary key.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2245c · Core line 2245 · RS-33a/list-order-follows-the-frozen-sort-field@8.L2245c  
  Core: Null or absent sort-field values sort after present values.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2245h · Core line 2245 · RS-33a/list-order-follows-the-frozen-sort-field@8.L2245h  
  Core: A value that is absent, null, or not valid RFC 3339 sorts after valid values.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1401-5 · Core line 1401 · RS-33a/list-order-follows-the-frozen-sort-field@7-1401-5  
  Core: If absent, client list reads sort by \`instance\_id\` and canonical key string.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-33b · Core line 2612 · RS-33a/list-order-follows-the-frozen-sort-field@RS-33b  
  Core: When the grant includes the field, it uses the frozen \`sort\_field\`.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.L2218a · Core line 2218 · 8.L2218a/default-page-and-clamped-limit@8.L2218a  
  Core: Default 25, max 100.  
  Evidence: A list with no limit returned the default 25 records and more to come. (source: Client record list with no limit)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: Client record list with no limit)  
PASS · 8.L2218b · Core line 2218 · 8.L2218a/default-page-and-clamped-limit@8.L2218b  
  Core: A request for more than 100 is clamped to 100 and the response carries a non-fatal \`limit\_clamped\` warning (see below), not an error.  
  Evidence: A limit of 500 returned a page of 100 records. (source: Client record list with limit 500: page size)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: Client record list with limit 500: page size)  
  Evidence: The clamped page carried a limit\_clamped warning with a message. (source: Client record list with limit 500: warning)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: Client record list with limit 500: warning)  
PASS · 8.L2232c · Core line 2232 · 8.L2218a/default-page-and-clamped-limit@8.L2232c  
  Core: A \`limit\` above the maximum is the canonical case: the RS returns the bounded page and a \`limit\_clamped\` warning rather than silently dropping the excess or returning an error.  
  Evidence: A limit of 500 returned a page of 100 records. (source: Client record list with limit 500: page size)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: Client record list with limit 500: page size)  
  Evidence: The clamped page carried a limit\_clamped warning with a message. (source: Client record list with limit 500: warning)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: Client record list with limit 500: warning)  
FAIL · 8.L2223c · Core line 2223 · 8.L2223c/fields-are-top-level-names-only  
  Core: In v0.1, restricted to top-level field names only.  
  Detail: A dotted name in fields returned HTTP 403 without the required 400 invalid\_request.  
  Evidence: A dotted name in fields returned HTTP 403 without the required 400 invalid\_request. (source: Client list with a nested name in fields)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 403; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Client list with a nested name in fields)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 8.L2212a · Core line 2212 · 8.L2212a/client-list-applies-grant-and-request-projection  
  Core: Returns records from a stream, filtered by the grant and any additional request parameters.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · RS-7b · Core line 2585 · RS-7b/session-returns-only-changes-in-the-projection@RS-7b  
  Core: Returns every record not visible at h0 and visible at h1, and omits a record visible at both horizons whose projection did not change, unless the previous session withheld it, or redacted a reference in it, after a deletion.  
  Detail: The resumed session returned the wrong change set or omitted the updated title.  
  Evidence: The resumed session returned the wrong change set or omitted the updated title. (source: Incremental sync after owner and store changes)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Incremental sync after owner and store changes)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · 8.L2251d · Core line 2251 · RS-7b/session-returns-only-changes-in-the-projection@8.L2251d  
  Core: Except where this specification requires the next session to return a record after a deletion during the previous session, returning such a record when its authorized projection is unchanged is a protocol violation because it leaks that hidden fields changed.  
  Evidence: A record visible at both horizons with an unchanged projection was omitted. (source: Record visible at both horizons in a resumed session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Record visible at both horizons in a resumed session)  
PASS · 8.L2226b · Core line 2226 · RS-7b/session-returns-only-changes-in-the-projection@8.L2226b  
  Core: A record visible at both is returned only if its grant-authorized projection changed or the previous session withheld it, or redacted a reference in it, after a deletion.  
  Evidence: A record visible at both horizons with an unchanged projection was omitted. (source: Record visible at both horizons in a resumed session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Record visible at both horizons in a resumed session)  
FAIL · 8.L2251a · Core line 2251 · RS-7b/session-returns-only-changes-in-the-projection@8.L2251a  
  Core: A \`changes\_since\` session returns every record not visible at h0 and visible at h1 (the horizons defined in \[Incremental sync\](\#incremental-sync)).  
  Detail: A newly visible record was not returned.  
  Evidence: A newly visible record was not returned. (source: Records newly visible in a resumed session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Records newly visible in a resumed session)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · 8.L2226a · Core line 2226 · RS-7b/session-returns-only-changes-in-the-projection@8.L2226a  
  Core: Returns the changes since that token under \[Incremental sync\](\#incremental-sync): every record not visible at h0 and visible at h1, and tombstones.  
  Detail: A newly visible record was not returned.  
  Evidence: A newly visible record was not returned. (source: Records newly visible in a resumed session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Records newly visible in a resumed session)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · 8.L2255b · Core line 2255 · 8.L2255b/mid-session-insert-waits-for-terminal-checkpoint  
  Core: New writes arriving after page 1 MUST NOT appear in later pages of that same session; they surface in the next session via the terminal-page \`next\_changes\_since\`.  
  Detail: The next session did not surface the inserted fixture record.  
  Evidence: The next session did not surface the inserted fixture record. (source: A write between pages of a resumed sync session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: A write between pages of a resumed sync session)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · RS-8 · Core line 2586 · RS-8/continuation-token-on-the-terminal-page-only@RS-8  
  Core: Returns \`next\_changes\_since\` on the terminal page of every \`changes\_since\` response and on no other page.  
  Evidence: Page 3 was terminal and carried next\_changes\_since. (source: Terminal page of a changes\_since session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Terminal page of a changes\_since session)  
PASS · 4.4-14 · Core line 323 · RS-8/continuation-token-on-the-terminal-page-only@4.4-14  
  Core: The terminal page of a \`changes\_since\` result MUST include a \`next\_changes\_since\` field.  
  Evidence: Page 3 was terminal and carried next\_changes\_since. (source: Terminal page of a changes\_since session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Terminal page of a changes\_since session)  
PASS · 8.12-19 · Core line 2292 · RS-8/continuation-token-on-the-terminal-page-only@8.12-19  
  Core: The terminal page of a \`changes\_since\` request (i.e., \`has\_more: false\`) MUST include \`next\_changes\_since\`.  
  Evidence: Page 3 was terminal and carried next\_changes\_since. (source: Terminal page of a changes\_since session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Terminal page of a changes\_since session)  
PASS · 4.4-15 · Core line 323 · RS-8/continuation-token-on-the-terminal-page-only@4.4-15  
  Core: A non-terminal page MUST NOT include it, because the resource server never issues a token for pages it has not delivered.  
  Evidence: Page 1 carried no next\_changes\_since. Page 2 carried no next\_changes\_since. (source: Non-terminal page of a changes\_since session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: true; next sync token present: false (source: Non-terminal page of a changes\_since session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: true; next cursor present: true; next sync token present: false (source: Non-terminal page of a changes\_since session)  
FAIL · RS-20c · Core line 2599 · RS-20c/tombstones-for-removed-records-only@RS-20c  
  Core: Uses the exact client tombstone shape for client tokens.  
  Detail: The resumed session did not carry exactly one correctly shaped client tombstone for the deleted fixture record.  
  Evidence: The resumed session did not carry exactly one correctly shaped client tombstone for the deleted fixture record. (source: Tombstones in a changes\_since session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Tombstones in a changes\_since session)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · RS-20a · Core line 2599 · RS-20c/tombstones-for-removed-records-only@RS-20a  
  Core: Emits a tombstone for each record visible at the previous horizon and not visible at the new one, and for no other record.  
  Detail: The resumed session did not carry exactly one correctly shaped client tombstone for the deleted fixture record.  
  Evidence: The resumed session did not carry exactly one correctly shaped client tombstone for the deleted fixture record. (source: Tombstones in a changes\_since session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Tombstones in a changes\_since session)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · RS-20d · Core line 2599 · RS-20d/owner-tombstones-say-why@RS-20d  
  Core: For owner tokens, adds \`removal\`, and \`deleted\_at\` and \`emitted\_at\` only for a deletion.  
  Missing input: A protocol decision for A current owner query declaring a range over created\_at  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · RS-20c · Core line 2599 · RS-20d/owner-tombstones-say-why@RS-20c  
  Core: Uses the exact client tombstone shape for client tokens.  
  Detail: The client tombstone carried unexpected members.  
  Evidence: The client tombstone carried unexpected members. (source: Client tombstones after an owner removal)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: Client tombstones after an owner removal)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · RS-21a · Core line 2600 · RS-21a/tokens-bind-to-their-query-context@RS-21a  
  Core: Binds each page cursor and \`changes\_since\` token to its grant, or owner subject and scope, and to its query context, and rejects a mismatch as \`invalid\_cursor\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-21a · Page cursor reuse with changed order, fields, token space, stream, and grant (\#1 GET /\*/streams/\*/records (query: limit, cursor, order) → 400, \#2 GET /\*/streams/\*/records (query: limit, cursor, fields) → 400, \#3 GET /\*/streams/\*/records (query: limit, changes\_since) → 400, \#4 GET /\*/streams/\*/records (query: limit, cursor) → 400, \#5 GET /\*/streams/\*/records (query: limit, cursor) → 400, \#6 GET /\*/streams/\*/records (query: limit, cursor) → 400, \#7 GET /\*/streams/\*/records (query: limit, cursor) → 400)  
  Evidence: The server refused the token reused under another order as invalid\_cursor. The server refused the token reused with other fields as invalid\_cursor. The server refused the token reused as a changes\_since token as invalid\_cursor. The server refused the token reused on another stream of the same grant as invalid\_cursor. The server refused the token reused under another grant as invalid\_cursor. The server refused the token reused under the owner's scope as invalid\_cursor. The server refused the token reused by a client, from the owner's scope as invalid\_cursor. (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
PASS · 8.L2247e · Core line 2247 · RS-21a/tokens-bind-to-their-query-context@8.L2247e  
  Core: Resource servers MUST reject a page cursor used with a different context as \`invalid\_cursor\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-21a · Page cursor reuse with changed order, fields, token space, stream, and grant (\#1 GET /\*/streams/\*/records (query: limit, cursor, order) → 400, \#2 GET /\*/streams/\*/records (query: limit, cursor, fields) → 400, \#3 GET /\*/streams/\*/records (query: limit, changes\_since) → 400, \#4 GET /\*/streams/\*/records (query: limit, cursor) → 400, \#5 GET /\*/streams/\*/records (query: limit, cursor) → 400, \#6 GET /\*/streams/\*/records (query: limit, cursor) → 400, \#7 GET /\*/streams/\*/records (query: limit, cursor) → 400)  
  Evidence: The server refused the token reused under another order as invalid\_cursor. The server refused the token reused with other fields as invalid\_cursor. The server refused the token reused as a changes\_since token as invalid\_cursor. The server refused the token reused on another stream of the same grant as invalid\_cursor. The server refused the token reused under another grant as invalid\_cursor. The server refused the token reused under the owner's scope as invalid\_cursor. The server refused the token reused by a client, from the owner's scope as invalid\_cursor. (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing a page cursor)  
PASS · 8.L2253c · Core line 2253 · RS-21a/tokens-bind-to-their-query-context@8.L2253c  
  Core: The resource server MUST reject a token used under another grant, subject, scope, or query context as \`invalid\_cursor\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-21a · Sync checkpoint reuse with changed fields, token space, stream, and grant (\#1 GET /\*/streams/\*/records (query: limit, changes\_since, fields) → 400, \#2 GET /\*/streams/\*/records (query: limit, cursor) → 400, \#3 GET /\*/streams/\*/records (query: limit, changes\_since) → 400, \#4 GET /\*/streams/\*/records (query: limit, changes\_since) → 400)  
  Evidence: The server refused the token reused with other fields as invalid\_cursor. The server refused the token reused as a page cursor as invalid\_cursor. The server refused the token reused on another stream of the same grant as invalid\_cursor. The server refused the token reused under another grant as invalid\_cursor. (source: Reusing an incremental sync checkpoint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: false (source: Reusing an incremental sync checkpoint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing an incremental sync checkpoint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: false (source: Reusing an incremental sync checkpoint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: false (source: Reusing an incremental sync checkpoint)  
PASS · 8.L2253a · Core line 2253 · RS-21a/tokens-bind-to-their-query-context@8.L2253a  
  Core: A \`changes\_since\` token is bound to the grant (for an owner token, the subject and effective owner scope) and to the query context that produced it, excluding the input \`changes\_since\` value itself.  
  A pass means every tested example passed.  
  Tested on  
    • RS-21a · Sync checkpoint reuse with changed fields, token space, stream, and grant (\#1 GET /\*/streams/\*/records (query: limit, changes\_since, fields) → 400, \#2 GET /\*/streams/\*/records (query: limit, cursor) → 400, \#3 GET /\*/streams/\*/records (query: limit, changes\_since) → 400, \#4 GET /\*/streams/\*/records (query: limit, changes\_since) → 400)  
  Evidence: The server refused the token reused with other fields as invalid\_cursor. The server refused the token reused as a page cursor as invalid\_cursor. The server refused the token reused on another stream of the same grant as invalid\_cursor. The server refused the token reused under another grant as invalid\_cursor. (source: Reusing an incremental sync checkpoint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: false (source: Reusing an incremental sync checkpoint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: true; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Reusing an incremental sync checkpoint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: false (source: Reusing an incremental sync checkpoint)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: false (source: Reusing an incremental sync checkpoint)  
PASS · RS-21b · Core line 2600 · RS-21b/session-order-expansion-and-opaque-tokens@RS-21b  
  Core: Orders a \`changes\_since\` session by \`instance\_id\` and then canonical key string, does not serve a record deleted after the session's first page, and rejects \`expand\[\]\` and \`expand\_limit\[...\]\` on \`changes\_since\`.  
  Evidence: The session followed key order, descending. (source: A changes\_since session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: A changes\_since session)  
PASS · 8.12-27 · Core line 2261 · RS-21b/session-order-expansion-and-opaque-tokens@8.12-27  
  Core: A \`changes\_since\` request with \`expand\[\]\` or \`expand\_limit\[...\]\` is rejected with 400 \`invalid\_request\` for every token kind.  
  Evidence: expand\[\] on changes\_since was refused. expand\_limit\[folder\] on changes\_since was refused. (source: expand\[\] on a changes\_since session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: false (source: expand\[\] on a changes\_since session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 400; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: false (source: expand\[\] on a changes\_since session)  
PASS · 4.4-1 · Core line 294 · RS-21b/session-order-expansion-and-opaque-tokens@4.4-1  
  Core: A \`next\_changes\_since\` token MUST NOT reveal a readable position or time.  
  Evidence: next\_changes\_since carried no readable position or value. (source: next\_changes\_since of the session)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: true; next cursor present: false; next sync token present: true (source: next\_changes\_since of the session)  
PASS · 4.4-3 · Core line 294 · RS-21b/session-order-expansion-and-opaque-tokens@4.4-3  
  Core: A page cursor MUST NOT reveal a readable position, time, or field value either.  
  Evidence: next\_cursor carried no readable position or value. (source: next\_cursor of a page)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: true; next sync token present: false (source: next\_cursor of a page)  
NOT-VERIFIED · 8.L2255a · Core line 2255 · 8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions@8.L2255a  
  Core: If a \`changes\_since\` response is paginated, all pages in that session MUST be anchored to the same session horizon selected on the first page.  
  Missing input: A protocol decision for the four seeded client-visible records at the earlier horizon  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2255d · Core line 2255 · 8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions@8.L2255d  
  Core: The next session under the same still-authorized grant or owner scope and query context treats the withheld record as changed, even if its projection did not change.  
  Missing input: A protocol decision for the four seeded client-visible records at the earlier horizon  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2255e · Core line 2255 · 8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions@8.L2255e  
  Core: That session emits its tombstone, or its current state if the record was reinserted.  
  Missing input: A protocol decision for the four seeded client-visible records at the earlier horizon  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2255f · Core line 2255 · 8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions@8.L2255f  
  Core: An ordinary edit after page 1 does not override the horizon; the next session applies it.  
  Missing input: A protocol decision for the four seeded client-visible records at the earlier horizon  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2249a · Core line 2249 · 8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions@8.L2249a  
  Core: The resource server returns records within the grant's authorized field projection, and tombstones under the rules in \[Incremental sync\](\#incremental-sync).  
  Missing input: A protocol decision for the four seeded client-visible records at the earlier horizon  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2245e · Core line 2245 · 8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions@8.L2245e  
  Core: \`changes\_since\` always uses that key order for records and tombstones.  
  Missing input: A protocol decision for the four seeded client-visible records at the earlier horizon  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-18a · Core line 2597 · RS-18a/blob-served-only-through-a-readable-reference@RS-18a  
  Core: Serves a blob only when a record the requesting token may currently read, including its field projection, references it.  
  Missing input: A protocol decision for The fixture blob bytes to compare with the direct response; A protocol decision for An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.15-4 · Core line 2356 · RS-18a/blob-served-only-through-a-readable-reference@8.15-4  
  Core: The resource server MUST NOT serve a blob unless a record that the requesting token is currently authorized to read references it.  
  Missing input: A protocol decision for An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-18b · Core line 2597 · RS-18a/blob-served-only-through-a-readable-reference@RS-18b  
  Core: Otherwise returns 404 \`blob\_not\_found\`.  
  Missing input: A protocol decision for An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.L2364a · Core line 2364 · RS-18a/blob-served-only-through-a-readable-reference@8.L2364a  
  Core: A \`blob\_id\` alone does not grant access.  
  Evidence: A fetch with no token was refused. (source: Blob fetch with no token)  
  Evidence: GET /(query-base)/blobs/(blob) → HTTP 401; authorization present: false; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Blob fetch with no token)  
  Evidence: A token whose projection leaves out the reference was refused as blob\_not\_found. (source: Blob fetch under a projection without the reference)  
  Evidence: GET /(query-base)/blobs/(blob) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Blob fetch under a projection without the reference)  
  Evidence: A token that cannot read the referencing record was refused as blob\_not\_found. (source: Blob fetch under a grant that cannot read the referencing record)  
  Evidence: GET /(query-base)/blobs/(blob) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Blob fetch under a grant that cannot read the referencing record)  
NOT-VERIFIED · 8.L2358a · Core line 2358 · RS-18a/blob-served-only-through-a-readable-reference@8.L2358a  
  Core: The grant lists the selected instance for a stream in which a record of that instance references this \`blob\_id\`.  
  Missing input: A protocol decision for The fixture blob bytes to compare with the direct response; A protocol decision for An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2360a · Core line 2360 · RS-18a/blob-served-only-through-a-readable-reference@8.L2360a  
  Core: The \`blob\_ref\` field is included in the grant's authorized field projection.  
  Missing input: A protocol decision for The fixture blob bytes to compare with the direct response  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2364b · Core line 2364 · RS-18a/blob-served-only-through-a-readable-reference@8.L2364b  
  Core: When no such record exists, the RS returns 404 \`blob\_not\_found\`, the same response as for an unknown or stale \`blob\_id\`.  
  Missing input: A protocol decision for An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2428a · Core line 2428 · RS-18a/blob-served-only-through-a-readable-reference@8.L2428a  
  Core: \`blob\_id\` is unknown or stale, or no record the token may read references it.  
  Missing input: A protocol decision for An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.L2367a · Core line 2367 · RS-18a/blob-served-only-through-a-readable-reference@8.L2367a  
  Core: \`Content-Type\` (IANA media type)  
  Evidence: The direct blob reply used a known registered IANA media type. (source: Content-Type of the blob fetch)  
  Evidence: GET /(query-base)/blobs/(blob) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Content-Type of the blob fetch)  
PASS · 8.L2369a · Core line 2369 · RS-18a/blob-served-only-through-a-readable-reference@8.L2369a  
  Core: \`Cache-Control: private, no-store\`  
  Evidence: The blob fetch carried Cache-Control: private, no-store. (source: Cache-Control of the blob fetch)  
  Evidence: GET /(query-base)/blobs/(blob) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Cache-Control of the blob fetch)  
PASS · 8.L2380a · Core line 2380 · RS-18a/blob-served-only-through-a-readable-reference@8.L2380a  
  Core: \`HEAD\` is supported for size checks.  
  Evidence: HEAD returned no body and any reported size matched the fixture blob. (source: HEAD of the blob with the token)  
  Evidence: HEAD /(query-base)/blobs/(blob) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: HEAD of the blob with the token)  
PASS · 8.L2384b · Core line 2384 · RS-18a/blob-served-only-through-a-readable-reference@8.L2384b  
  Core: A \`HEAD\` response carries no body and reports failure through its status and headers.  
  Evidence: HEAD of an unknown blob failed with its status and headers and no body. (source: HEAD of a blob\_id no record holds)  
  Evidence: HEAD /(query-base)/blobs/(blob) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: HEAD of a blob\_id no record holds)  
NOT-VERIFIED · RS-12b · Core line 2591 · RS-12b/subject-id-never-reaches-a-client  
  Core: Never discloses the introspection \`subject\_id\` to a client.  
  Missing input: The independently configured private subject identifier  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1398-6 · Core line 1398 · 7-1398-6/instance-rights-stay-with-their-stream  
  Core: Authorization stays per stream: the handles this row lists authorize this stream only.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1398-7 · Core line 1398 · 7-1398-7/fan-in-requires-explicit-handles  
  Core: Multiple handles authorize fan-in only when explicitly listed.  
  Missing input: An approved client grant for the case's synthetic selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · 7-1403-6 · Core line 1403 · 7-1403-6/omitting-resource-selector-serves-all-records  
  Core: Absent means all records.  
  Detail: Without a record restriction, the listing nevertheless omitted an eligible record.  
  Evidence: Without a record restriction, the listing nevertheless omitted an eligible record. (source: A stream selection without a record restriction)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: A stream selection without a record restriction)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · 8.L2334a · Core line 2334 · 8.L2334a/single-read-returns-the-chosen-key  
  Core: Returns a single record by primary key.  
  Detail: The record requested by primary key was not returned.  
  Evidence: The record requested by primary key was not returned. (source: Primary-key lookup)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Primary-key lookup)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · 8.L2334b · Core line 2334 · 8.L2334b/single-read-decodes-canonical-key-once  
  Core: The \`{id}\` path parameter is the percent-encoded canonical key string.  
  Detail: The path did not select the canonical key after exactly one decode.  
  Evidence: The path did not select the canonical key after exactly one decode. (source: Canonical keys with encoded path characters)  
  Evidence: GET /(query-base)/streams/(stream)/records/(record) → HTTP 404; authorization present: true; redirect location present: false; instance selector present: true; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Canonical keys with encoded path characters)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 8.L2345c · Core line 2345 · 8.L2345c/owner-delete-obeys-instance-selector  
  Core: The \`instance\_id\` query parameter follows the rule for a single-record read.  
  Missing input: A protocol decision for A multi-instance owner scope with a stored record  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2356b · Core line 2356 · 8.L2356b/blob-authorization-is-rechecked-after-removal  
  Core: It evaluates this on each request.  
  Missing input: A protocol decision for A positive direct blob control before removing its sole reference  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2359a · Core line 2359 · 8.L2359a/blob-reference-respects-frozen-record-filter  
  Core: The referencing record passes all grant filters.  
  Missing input: A protocol decision for A positive direct blob reply under the referencing-record selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2368a · Core line 2368 · 8.L2368a/direct-blob-replies-name-known-byte-length  
  Core: \`Content-Length\` if known  
  Missing input: An independently known fixture blob length  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · 4.6-5b · Core line 402 · 4.6-5b/record-keys-used-exactly-as-stored  
  Core: Its value MUST be a non-empty string, used exactly as stored, with no Unicode or case normalization.  
  Detail: The list was missing a stored key or changed its spelling.  
  Evidence: The list was missing a stored key or changed its spelling. (source: Case-distinct and Unicode-distinct stored record keys)  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Case-distinct and Unicode-distinct stored record keys)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 8.3-2b · Core line 1997 · 8.3-2b/internal-subject-id-absent-from-record-reads-and-refusals@8.3-2b  
  Core: It MAY be an internal identifier that differs from the grant's pairwise \`subject.id\`, and the RS MUST NOT disclose it to a client (see \[Pairwise identifiers\](\#pairwise-identifiers)).  
  Missing input: The independently configured private subject identifier  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1997b · Core line 1997 · 8.3-2b/internal-subject-id-absent-from-record-reads-and-refusals@8.L1997b  
  Core: It MAY be an internal identifier that differs from the grant's pairwise \`subject.id\`, and the RS MUST NOT disclose it to a client (see \[Pairwise identifiers\](\#pairwise-identifiers)).  
  Missing input: The independently configured private subject identifier  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2179a · Core line 2179 · 8.10-1/freshness-lists-each-authorized-instance-once@8.L2179a  
  Core: The array has one entry for each instance that the query context authorizes for the stream.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2179b · Core line 2179 · 8.10-1/freshness-lists-each-authorized-instance-once@8.L2179b  
  Core: The array lists every such instance, whatever the page contains, including an instance that the server has never collected.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2179c · Core line 2179 · 8.10-1/freshness-lists-each-authorized-instance-once@8.L2179c  
  Core: It lists each instance once.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2179d · Core line 2179 · 8.10-1/freshness-lists-each-authorized-instance-once@8.L2179d  
  Core: The containing stream identifies the stream, so an entry has no \`stream\` member.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2183a · Core line 2183 · 8.10-1/freshness-lists-each-authorized-instance-once@8.L2183a  
  Core: The instance handle, as on records: the grant's handle for a client token, and the owner's handle for an owner token.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2185a · Core line 2185 · 8.10-1/freshness-lists-each-authorized-instance-once@8.L2185a  
  Core: Owner token only.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2193a · Core line 2193 · 8.10-1/freshness-lists-each-authorized-instance-once@8.L2193a  
  Core: Failure timing. A client-token response MUST NOT carry \`last\_failure\_at\` or any other failure time.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2184a · Core line 2184 · 8.10-1/freshness-lists-each-authorized-instance-once@8.L2184a  
  Core: The completion time of the most recent successful collection or source confirmation that could affect records visible under the full authorized scope of the query.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.10-8 · Core line 2187 · 8.10-1/freshness-lists-each-authorized-instance-once@8.10-8  
  Core: When the resource server cannot establish safely which operations are relevant to the scope, the value is null.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2195a · Core line 2195 · 8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity@8.L2195a  
  Core: Coarsening. In a client-token response, the resource server MUST truncate each \`last\_success\_at\` value to the granularity that it declares as \`pdpp\_freshness\_granularity\_seconds\` in its \[protected resource metadata\](\#protected-resource-metadata).  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.10-5 · Core line 2195 · 8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity@8.10-5  
  Core: The granularity MUST be at least 3600 seconds.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.10-6 · Core line 2195 · 8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity@8.10-6  
  Core: The resource server MUST NOT report a truncated value before its interval ends.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2195d · Core line 2195 · 8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity@8.L2195d  
  Core: Until then, the entry reports the most recent success in an interval that has ended, or null.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2195e · Core line 2195 · 8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity@8.L2195e  
  Core: One granularity applies to every entry in every client-token response.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2195f · Core line 2195 · 8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity@8.L2195f  
  Core: Truncation keeps order: a later success never has an earlier value.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2048a · Core line 2048 · 8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity@8.L2048a  
  Core: An integer of at least 3600: the fixed granularity, in seconds, to which the resource server truncates \`last\_success\_at\` in client-token responses (see \[Freshness metadata\](\#freshness)).  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-16b · Core line 2595 · 8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity@RS-16b  
  Core: Also carries \`pdpp\_freshness\_granularity\_seconds\` when it attaches \`freshness\` to client-token responses.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2187a · Core line 2187 · 8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity@8.L2187a  
  Core: An operation confined to data outside this scope MUST NOT change the value.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2197a · Core line 2197 · 8.L2197a/sync-session-repeats-its-freshness-snapshot@8.L2197a  
  Core: Sync sessions. When it serves the first page of a \`changes\_since\` session, including one that starts from \`beginning\`, the resource server takes a snapshot of the \`freshness\` array.  
  Missing input: A protocol decision for A decoded first sync session page carrying the optional freshness array  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2197b · Core line 2197 · 8.L2197a/sync-session-repeats-its-freshness-snapshot@8.L2197b  
  Core: It carries that exact snapshot through the session's page cursors and repeats it unchanged on every later page of the session.  
  Missing input: A protocol decision for A first sync session page that carries freshness and a next\_cursor  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-25b · Core line 2604 · RS-25b/uses-confirmed-successes-in-the-full-grant-scope  
  Core: Computes \`last\_success\_at\` over the full authorized scope of the query, counts only successful operations as Section 8 defines them, and reports null when it cannot establish relevance safely.  
  Missing input: A disposable collection producer and independently controllable clock  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-25c · Core line 2604 · RS-25c/client-freshness-opens-only-at-the-declared-boundary  
  Core: In a client-token response, carries no failure time, truncates each value to its declared granularity of at least 3600 seconds, and reports no value before its interval ends.  
  Missing input: A disposable collection producer and independently controllable clock  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-25e · Core line 2604 · RS-25e/freshness-reports-observations-without-a-staleness-verdict  
  Core: Reports no staleness verdict.  
  Missing input: An ordinary client listing, stream metadata or record page that attaches the optional freshness array  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2038b · Core line 2038 · 8.L2038b/each-protected-source-has-its-own-resource-metadata  
  Core: A resource server that serves several sources publishes one metadata document per resource identifier rather than one document listing them.  
  Missing input: An operator inventory of multiple independently reachable protected sources in one deployment  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2056a · Core line 2056 · 8.L2056a/core-only-metadata-omits-capabilities  
  Core: Core neither requires it nor constrains its contents, and a resource server that implements no extension omits it.  
  Missing input: A deployment-provided complete inventory of installed extension profiles  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S12-extensions-2 · Core line 2896 · S12-extensions-2/registered-capability-is-advertised-and-independently-observed  
  Core: Optional capabilities MUST be discoverable via declared metadata rather than assumed to be present.  
  Missing input: A deployment-provided complete inventory of installed extension profiles  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2060c · Core line 2060 · 8.L2060c/profile-keeps-exact-tombstone-and-evidence-shapes  
  Core: It does not let a resource server add members where this specification fixes an exact shape, such as the client tombstone or an evidence item.  
  Missing input: A deployment-provided complete inventory of installed extension profiles  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2060d · Core line 2060 · 8.L2060d/profile-preserves-frozen-projection-and-required-refusals  
  Core: It does not let a resource server exceed a projection limit, such as the closed client-token stream metadata, or skip any rule that requires it to reject input.  
  Missing input: A deployment-provided complete inventory of installed extension profiles  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S12-extensions-1 · Core line 2896 · S12-extensions-1/extension-leaves-core-read-and-processing-authority-as-issued  
  Core: Implementations MUST NOT change the meaning of Core-granted access via extensions: a grant issued under this specification authorizes exactly what Sections 6, 7, and 8 define, including any processing permission it carries, regardless of what additional capabilities a deployment offers.  
  Missing input: A deployment-provided complete inventory of installed extension profiles  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.17-8 · Core line 2482 · 8.17-8/default-contract-survives-enabling-a-later-contract  
  Core: It MUST NOT change that selection merely because a later document or another HTTP contract becomes available.  
  Missing input: A disposable operator control enabling another HTTP contract on the same resource  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-11b · Core line 2590 · RS-11b/both-contracts-bind-continuations-and-enforce-grant-and-profile  
  Core: Binds cursors and synchronization tokens to the selected contract and preserves all grant and profile enforcement independently of it.  
  Missing input: A disposable operator control enabling another HTTP contract on the same resource  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-27a · Core line 2606 · RS-27a/action-denial-leaves-an-independent-read-grant-in-force  
  Core: Enforces the resolved grant independently of provider action permission, as \[Existing permissions and action results\](\#existing-permissions) defines.  
  Missing input: A disposable provider-action exchange with independently issued action permission and data grant  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-27b · Core line 2606 · RS-27b/provider-action-results-stay-within-the-separate-data-grant  
  Core: Never treats a data grant as action permission or lets a broad read scope widen a grant, and discloses existing data in an action response only under the applicable data grant.  
  Missing input: A disposable provider-action exchange with independently issued action permission and data grant  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-17 · Core line 2596 · RS-17/does-not-normalize-unknown-source-kinds-or-stream-semantics  
  Core: Does not interpret an unrecognized stream semantic as \`append\_only\` or \`mutable\_state\`, or an unrecognized grant \`source.kind\` as a known provenance class.  
  Missing input: An independently configured known-provenance RS decision and both known stream semantics controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2006c · Core line 2006 · 8.L2006c/rs-resolves-each-request-with-one-authenticated-introspection@8.L2006c  
  Core: The separated RS MUST enforce only from that response and MUST NOT make a second AS lookup while handling the request.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-1 · Core line 1991 · 8.L2006c/rs-resolves-each-request-with-one-authenticated-introspection@8.3-1  
  Core: For separated AS/RS deployments, the RS MUST authenticate to the AS introspection endpoint as required by RFC 7662.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1957a · Core line 1957 · 8.L2006c/rs-resolves-each-request-with-one-authenticated-introspection@8.L1957a  
  Core: Resolves the access token through authenticated RFC 7662 introspection or a local equivalent for co-located deployments.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1957b · Core line 1957 · 8.L1957b/rs-cached-introspection-ages-out@8.L1957b  
  Core: Positive introspection results MUST NOT be cached for more than 60 seconds, and never past \`exp\` when present.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2018a · Core line 2018 · 8.L1957b/rs-cached-introspection-ages-out@8.L2018a  
  Core: Positive introspection results MUST NOT be cached for more than 60 seconds, and never past \`exp\` when present.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-3c · Core line 2581 · 8.L1957b/rs-cached-introspection-ages-out@RS-3c  
  Core: Caches positive results for no more than 60 seconds and never past \`exp\` when present.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-token-security-4 · Core line 2732 · 8.L1957b/rs-cached-introspection-ages-out@S10-token-security-4  
  Core: Positive introspection results MUST NOT be cached for more than 60 seconds, and never past \`exp\` when present.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.1-4 · Core line 1971 · 8.1-4/rs-enforces-activity-and-kind-from-the-answer@8.1-4  
  Core: The RS MUST determine the token's properties (including \`pdpp\_token\_kind\`) solely from the introspection response, never from token syntax.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1959a · Core line 1959 · 8.1-4/rs-enforces-activity-and-kind-from-the-answer@8.L1959a  
  Core: Client: requires an active resolved authorization context (\`active: true\`, a resolved grant).  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-19 · Core line 2016 · 8.1-4/rs-enforces-activity-and-kind-from-the-answer@8.3-19  
  Core: A resource server that receives a \`pdpp\_token\_kind\` value it does not recognize MUST treat the token as unauthorized for all operations defined in this specification.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1961a · Core line 1961 · 8.1-4/rs-enforces-activity-and-kind-from-the-answer@8.L1961a  
  Core: Any other kind: unauthorized for Core operations.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2016e · Core line 2016 · 8.1-4/rs-enforces-activity-and-kind-from-the-answer@8.L2016e  
  Core: Implementations compare \`pdpp\_token\_kind\` values exactly.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2006b · Core line 2006 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@8.L2006b  
  Core: The separated RS MUST enforce only from that response and MUST NOT make a second AS lookup while handling the request.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2002d · Core line 2002 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@8.L2002d  
  Core: Every entry for one \`(source\_id, instance\_id)\` MUST name the same \`rs\_instance\`; the RS MUST reject conflicting entries as \`grant\_invalid\` before serving data.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-7 · Core line 2004 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@8.3-7  
  Core: The RS MUST reject such a response with 403 \`grant\_invalid\` before serving data.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-17b · Core line 2014 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@8.3-17b  
  Core: A separated RS MUST resolve each handle only through this member and MUST fail closed when a binding is missing.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2014b · Core line 2014 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@8.L2014b  
  Core: A client request that needs a handle with no binding, or with a binding that names no stored instance, fails with 403 \`grant\_invalid\`.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-12 · Core line 2010 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@8.3-12  
  Core: Before serving data under a grant, the RS MUST verify that every StreamGrant contains a \`required\_fields\` array of unique strings.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-13 · Core line 2010 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@8.3-13  
  Core: The RS MUST verify that every entry also appears in that StreamGrant's \`fields\`.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-14 · Core line 2010 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@8.3-14  
  Core: The RS MUST reject a grant that fails either check with HTTP 403 \`grant\_invalid\`.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-15 · Core line 2012 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@8.3-15  
  Core: The RS MUST NOT interpret an absent \`required\_fields\` member as an empty set.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2426a · Core line 2426 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@8.L2426a  
  Core: Resolved grant is malformed or cannot be served without changing its authorization meaning.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-30a · Core line 2609 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@RS-30a  
  Core: Validates each StreamGrant's explicit \`required\_fields\` and its containment in \`fields\` before disclosure.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-30b · Core line 2609 · 8.L2006b/rs-enforces-the-grant-context-from-the-answer@RS-30b  
  Core: Rejects missing or malformed context with 403 \`grant\_invalid\`.  
  Missing input: The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-23f · Core line 2602 · RS-23f/missing-instance-selector-refusals  
  Core: Rejects a missing one with 400 \`invalid\_request\`.  
  Missing input: The target supplies no disposable record-read fixture with a blob, a record spanning owner and client scopes, and a disposable owner delete.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-30d · Core line 2609 · RS-30d/sparse-floor-preserves-sync-eligibility-and-tombstones  
  Core: Preserves tombstone shape and existing sync eligibility rules.  
  Missing input: The target supplies no disposable record-read fixture with a sparse sync over a frozen field floor with edit and deletion controls.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-7c · Core line 2585 · RS-7c/sync-uses-client-grant-and-owner-projections  
  Core: The projection is the grant-authorized projection for a client token, and the session's effective \`fields\` or resolved \`view\` projection for an owner token.  
  Missing input: The target supplies no disposable record-read fixture with a frozen client grant and comparable owner fields and view over editable records.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-21c · Core line 2600 · RS-21c/opaque-cursors-dont-signal-hidden-changes  
  Core: Issues tokens and page cursors that reveal no readable position, time, or field value, and whose equality or ordering signals no change outside the grant or owner scope.  
  Missing input: The target supplies no disposable record-read fixture with comparable cursor reads, a controlled clock and writes outside the sampled scope.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-23b · Core line 2602 · RS-23b/client-and-owner-reference-visibility-at-sync-horizons  
  Core: Serves each \`resource\_ref\` in the resolved or redacted form according to the token-kind, source, and sync-horizon rules in Section 4.  
  Missing input: The target supplies no disposable record-read fixture with local and foreign-source references with independently visible targets.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2362a · Core line 2362 · 8.L2362a/owner-blob-follows-referencing-record-scope  
  Core: For an owner token authorized for blob fetch, the RS applies its subject, source, connection, and operation scope and verifies that a record of the selected instance, readable under that scope, references the blob.  
  Missing input: The target supplies no disposable record-read fixture with an owner blob with independently scoped credentials and a removable reference.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-7a · Core line 2585 · RS-7a/complete-sync-walk-and-expiry-on-every-stream  
  Core: Supports incremental sync via \`changes\_since\` on every stream, starting from \`beginning\`, with tombstone entries and HTTP 410 with error code \`cursor\_expired\` on cursor expiry.  
  Missing input: The target supplies no disposable record-read fixture with an independent stream inventory, removable records and a retention clock.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-20b · Core line 2599 · RS-20b/unexpired-sync-horizons-and-controlled-history-loss  
  Core: Retains the state needed to determine visibility at every unexpired horizon, and otherwise fails the session with 410 \`cursor\_expired\`.  
  Missing input: The target supplies no disposable record-read fixture with retained sync horizons, a retention clock and controlled history loss.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2247a · Core line 2247 · 8.L2247a/page-cursor-binds-full-first-page-context  
  Core: A page cursor is bound to the query context of the first page: the grant (for an owner token, the subject and effective owner scope), stream, \`fields\`, \`view\`, \`expand\[\]\`, \`expand\_limit\[...\]\`, \`order\`, every \`filter\[...\]\`, and any \`changes\_since\` token.  
  Missing input: The target supplies no disposable record-read fixture with paired cursor contexts and valid continuation controls.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2373a · Core line 2373 · 8.L2373a/blob-location-verifies-with-storage-authority  
  Core: \`Location\` header pointing to a signed URL  
  Missing input: The target supplies no disposable record-read fixture with a storage redirect and independently configured public verification key.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-18e · Core line 2597 · RS-18e/signed-blob-deadline-starts-at-introspection-send  
  Core: A delayed response never restarts this deadline.  
  Missing input: The target supplies no disposable record-read fixture with a storage redirect with independent verification and delayed authenticated introspection.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2222b · Core line 2222 · 8.L2222b/owner-view-fields-mutex@8.L2222b  
  Core: Mutually exclusive with \`fields\`.  
  Missing input: A protocol decision for A published view distinct from the plain field selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2223d · Core line 2223 · 8.L2222b/owner-view-fields-mutex@8.L2223d  
  Core: Mutually exclusive with \`view\`.  
  Missing input: A protocol decision for A published view distinct from the plain field selection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2235a · Core line 2235 · 8.L2235a/owner-filter-shapes@8.L2235a  
  Core: Unknown fields, non-scalar fields, and unsupported range shapes return HTTP  
  Missing input: A protocol decision for A positive control for the matching exact scalar filter  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2257a · Core line 2257 · 8.L2235a/owner-filter-shapes@8.L2257a  
  Core: Invalid owner filter: An owner-token current-capability filter on an unknown, non-scalar, or unsupported field/operator returns HTTP 400 \`invalid\_request\` or \`unknown\_field\`, as applicable.  
  Missing input: A protocol decision for A positive control for the matching exact scalar filter  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2236a · Core line 2236 · 8.L2236a/owner-current-read-context@8.L2236a  
  Core: Owner subject, source, and connection scope are enforced independently.  
  Missing input: A protocol decision for Disposable fixture with independently arranged owner query controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · 8.L2236b · Core line 2236 · 8.L2236a/owner-current-read-context@8.L2236b  
  Core: An owner token has no client grant field projection.  
  Detail: The reply contradicted an owner field selection outside the client grant.  
  Evidence: The reply contradicted an owner field selection outside the client grant. (source: Owner query (8.L2236b))  
  Evidence: GET /(query-base)/streams/(stream) → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Owner query (8.L2236b))  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Owner query (8.L2236b))  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Owner query (8.L2236b))  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: true; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Owner query (8.L2236b))  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 8.L2241a · Core line 2241 · 8.L2241a/owner-declared-range  
  Core: For owner-token current-capability reads, range filters (\`gte\`, \`gt\`, \`lte\`, \`lt\`) apply only to fields declared in \`query.range\_filters\`.  
  Missing input: A protocol decision for A positive control for a declared inclusive lower range  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2241b · Core line 2241 · 8.L2241b/owner-typed-range@8.L2241b  
  Core: On a \`date\` or \`date-time\` field, they use the validity and comparison rules in \[Time constraint semantics\](\#time-constraint-semantics), and an invalid value returns 400 \`invalid\_request\`.  
  Missing input: A protocol decision for A positive control for a typed range declaration  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-22d · Core line 2601 · 8.L2241b/owner-typed-range@RS-22d  
  Core: Applies the same rules to owner-token range filters on \`date\` and \`date-time\` fields, using the declared format.  
  Missing input: A protocol decision for A positive control for a typed range declaration  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2243a · Core line 2243 · 8.L2243a/owner-relationship-capabilities  
  Core: A relation is structurally present if listed under \`relationships\`, but it is only expandable if declared under \`query.expand\`.  
  Missing input: A protocol decision for Disposable fixture with independently arranged owner query controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2415a · Core line 2415 · 8.L2415a/owner-expand-error-response  
  Core: Relation is not declared as expandable.  
  Missing input: A protocol decision for An advertised expansion to exercise as a positive control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2243b · Core line 2243 · 8.L2243b/owner-expansion-cardinality  
  Core: \`expand\_limit\[{relation}\]\` is only valid for declared \`has\_many\` relations.  
  Missing input: A protocol decision for Disposable fixture with independently arranged owner query controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2243c · Core line 2243 · 8.L2243c/owner-same-instance-join  
  Core: Expansion joins only related records in the parent record's instance.  
  Missing input: A protocol decision for Disposable fixture with independently arranged owner query controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2245a · Core line 2245 · 8.L2245a/owner-current-cursor-sort  
  Core: Stable sort: Owner-token list reads use the current \`cursor\_field\` when present, followed by \`instance\_id\` and primary key.  
  Missing input: A protocol decision for Disposable fixture with independently arranged owner query controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2251c · Core line 2251 · 8.L2251c/owner-sync-projection  
  Core: For an owner session, the projection is the session's effective \`fields\` or resolved \`view\` projection.  
  Missing input: A protocol decision for A positive control for the current owner projection by itself; A protocol decision for Disposable fixture with independently arranged owner query controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2253b · Core line 2253 · 8.L2253b/owner-sync-view-binding  
  Core: For an owner session that uses \`view\`, the binding includes the resolved field set; when the view resolves to a different field set, the resource server rejects the token and the client starts a new \`beginning\` session.  
  Missing input: A protocol decision for Disposable fixture with independently arranged owner query controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2259b · Core line 2259 · 8.L2259b/owner-expansion-declaration  
  Core: For an owner-token current-capability read, requesting an undeclared relation returns 400 \`invalid\_expand\`.  
  Missing input: A protocol decision for Disposable fixture with independently arranged owner query controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2259c · Core line 2259 · 8.L2259c/owner-current-expansion-scope  
  Core: Expansion never widens the current owner read scope.  
  Missing input: A protocol decision for Disposable fixture with independently arranged owner query controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1965a · Core line 1965 · 8.L1965a/owner-filters-apply-current-scope-without-a-client-grant@8.L1965a  
  Core: For owner-token current-capability reads, the effective filter is the permitted owner request filter alone: an owner token carries no grant, so there is no grant filter to intersect.  
  Missing input: A producer that can write distinct dated owner controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-5a · Core line 2583 · 8.L1965a/owner-filters-apply-current-scope-without-a-client-grant@RS-5a  
  Core: For owner tokens, computes the effective filter as the permitted owner request filter alone (there is no grant filter).  
  Missing input: A producer that can write distinct dated owner controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1965b · Core line 1965 · 8.L1965a/owner-filters-apply-current-scope-without-a-client-grant@8.L1965b  
  Core: Request filters can only narrow the current owner read and cannot widen it.  
  Missing input: A producer that can write distinct dated owner controls  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.6-9b · Core line 404 · 4.6-9b/producer-rejects-mismatched-record-identity  
  Core: A resource server or profile-defined write interface MUST reject a record before storage when they differ.  
  Missing input: A producer interface that captures the submitted RECORD decision  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.6-7b · Core line 402 · 4.6-7b/producer-keys-stay-literal-in-json-and-decode-once-in-paths@4.6-7b  
  Core: Within JSON, \`resources\[\]\` entries and response record \`id\` values carry the canonical key string without percent-encoding, and the AS and RS MUST NOT percent-decode them.  
  Missing input: A producer interface that captures the submitted RECORD decision  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-2c · Core line 2580 · 4.6-7b/producer-keys-stay-literal-in-json-and-decode-once-in-paths@RS-2c  
  Core: Uses Section 4's canonical key representation, never percent-decodes JSON key values, and decodes an HTTP path key exactly once before comparison.  
  Missing input: A producer interface that captures the submitted RECORD decision  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2245g · Core line 2245 · 8.L2245g/producer-time-offsets-sort-by-instant  
  Core: The RS orders \`sort\_field\` values as the calendar date or exact instant that the value's RFC 3339 form denotes.  
  Missing input: A producer interface that captures the submitted RECORD decision  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2245f · Core line 2245 · 8.L2245f/producer-hidden-edits-do-not-order-sync  
  Core: It does not reveal when a hidden field changed relative to other updates.  
  Missing input: A producer interface that captures the submitted RECORD decision  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1381-5 · Core line 1381 · 7-1381-5/issued-grant-outlives-source-declaration-update@7-1381-5  
  Core: It is evidence metadata, not a live lookup authority.  
  Missing input: A fixture that can republish a source while its grants stay live  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1969a · Core line 1969 · 7-1381-5/issued-grant-outlives-source-declaration-update@8.L1969a  
  Core: The RS MUST NOT re-validate authorization against the current SourceDeclaration.  
  Missing input: A fixture that can republish a source while its grants stay live  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1969c · Core line 1969 · 7-1381-5/issued-grant-outlives-source-declaration-update@8.L1969c  
  Core: It MUST NOT widen or reinterpret a stream, instance, field, time field, time type, bound, or resource key.  
  Missing input: A fixture that can republish a source while its grants stay live  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.10-9-rs · Core line 946 · 7-1381-5/issued-grant-outlives-source-declaration-update@5.10-9-rs  
  Core: Current declaration capabilities MUST NOT widen an issued grant.  
  Missing input: A fixture that can republish a source while its grants stay live  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-29b · Core line 466 · 4.7-29b/profile-evidence-items-have-no-verification-marker  
  Core: A resource server MUST NOT pass through an item that it cannot check, and MUST NOT mark an item as verified or unverified.  
  Missing input: A declared evidence-serving detail-read control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-17a · Core line 2014 · 8.3-17a/separated-reads-need-introspected-bindings  
  Core: A separated RS MUST resolve each handle only through this member and MUST fail closed when a binding is missing.  
  Missing input: A protocol decision for The resource server's RS-to-AS introspection capture, with a cooperating authorization server; A protocol decision for The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2014c · Core line 2014 · 8.L2014c/owner-list-follows-remaining-bindings  
  Core: For an owner token, an instance with no binding is outside the owner scope.  
  Missing input: A protocol decision for The resource server's RS-to-AS introspection capture, with a cooperating authorization server  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-8a · Core line 443 · 4.7-8a/pinned-profile-evidence-production-and-verification@4.7-8a  
  Core: The mapping item's \`refs\` MUST name the attester's item, and its proof MUST authenticate the complete referenced item and the attester's record identifier.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-8b · Core line 443 · 4.7-8a/pinned-profile-evidence-production-and-verification@4.7-8b  
  Core: The mapping item's \`refs\` MUST name the attester's item, and its proof MUST authenticate the complete referenced item and the attester's record identifier.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-28.1 · Core line 461 · 4.7-8a/pinned-profile-evidence-production-and-verification@4.7-28.1  
  Core: The resource server implements the item's type, including the verification and disclosure rules of its profile.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-28.2a · Core line 462 · 4.7-8a/pinned-profile-evidence-production-and-verification@4.7-28.2a  
  Core: The resource server has checked that the proof is valid over the served values of the covered fields, in the canonical form that the profile defines.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-28.2b · Core line 462 · 4.7-8a/pinned-profile-evidence-production-and-verification@4.7-28.2b  
  Core: It has also checked that the proof authenticates the item's \`type\`, the \`attester\` identity and role, and each \`covers\` pointer together with the served value it names.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-28.3 · Core line 463 · 4.7-8a/pinned-profile-evidence-production-and-verification@4.7-28.3  
  Core: The item's record binding verifies for this caller, directly or through a composed chain.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-28.4 · Core line 464 · 4.7-8a/pinned-profile-evidence-production-and-verification@4.7-28.4  
  Core: The resource server has checked that the item satisfies the no-widening rule for this response.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-29a · Core line 466 · 4.7-8a/pinned-profile-evidence-production-and-verification@4.7-29a  
  Core: A resource server MUST NOT pass through an item that it cannot check, and MUST NOT mark an item as verified or unverified.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-28a · Core line 2607 · 4.7-8a/pinned-profile-evidence-production-and-verification@RS-28a  
  Core: Delivers an \`evidence\` item only when it implements the item's type, the proof is valid over the served values and authenticates the attester, the item's record binding verifies for the caller, and the item does not widen the disclosure.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-28b · Core line 2607 · 4.7-8a/pinned-profile-evidence-production-and-verification@RS-28b  
  Core: Decides per record whether to deliver an item only when that decision is independent of hidden data.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-28c · Core line 2607 · 4.7-8a/pinned-profile-evidence-production-and-verification@RS-28c  
  Core: Adds no member to an item, delivers no item with an unresolved local reference, never passes an unchecked item through, and marks no item as verified or unverified.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-28d · Core line 2607 · 4.7-8a/pinned-profile-evidence-production-and-verification@RS-28d  
  Core: Sends no evidence on a tombstone, and does not return a record in a \`changes\_since\` session only because its evidence changed.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-28e · Core line 2607 · 4.7-8a/pinned-profile-evidence-production-and-verification@RS-28e  
  Core: Delivers evidence on owner-token reads only for types whose profile supports them.  
  Missing input: An ordinary decoded record read to observe delivery without an evidence profile  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-3a · Core line 2581 · RS-3a/separated-reads-use-the-authenticated-answer-once@RS-3a  
  Core: In a separated deployment, resolves access tokens through authenticated RFC 7662 introspection, enforces only from that response, and makes no second AS lookup while handling the request.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-token-security-1 · Core line 2730 · RS-3a/separated-reads-use-the-authenticated-answer-once@S10-token-security-1  
  Core: For separated AS/RS deployments, the RS MUST authenticate to the AS introspection endpoint (RFC 7662) and enforce only from its response.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-token-security-2 · Core line 2730 · RS-3a/separated-reads-use-the-authenticated-answer-once@S10-token-security-2  
  Core: It MUST NOT make a second AS lookup while handling the request.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-3b · Core line 2581 · RS-3a/separated-reads-use-the-authenticated-answer-once@RS-3b  
  Core: A co-located deployment may use a local equivalent.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1958a · Core line 1958 · 8.L1958a/separated-introspection-selects-token-kind@8.L1958a  
  Core: Determines \`pdpp\_token\_kind\` from the introspection response, then branches:  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-4 · Core line 2582 · 8.L1958a/separated-introspection-selects-token-kind@RS-4  
  Core: Distinguishes owner tokens from client tokens via \`pdpp\_token\_kind\`, and authorizes Core operations only for those two kinds, each under its own rules.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2028b · Core line 2028 · 8.L2028b/separated-owner-and-client-use-bearer-format  
  Core: Both token types use RFC 6750 Bearer Token format.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1469-1 · Core line 1469 · 7-1469-1/separated-grant-declaration-and-http-versions-are-independent  
  Core: They MUST NOT be conflated:  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-24a · Core line 2603 · RS-24a/separated-resources-route-and-enforce-instance-bindings@RS-24a  
  Core: In a separated deployment, resolves every handle through \`pdpp\_instance\_bindings\`.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-24b · Core line 2603 · RS-24a/separated-resources-route-and-enforce-instance-bindings@RS-24b  
  Core: Fails a client request with 403 \`grant\_invalid\` when a handle the request needs has no binding or names no stored instance.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-24c · Core line 2603 · RS-24a/separated-resources-route-and-enforce-instance-bindings@RS-24c  
  Core: Treats an owner instance without a binding as outside the owner scope.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2018c · Core line 2018 · 8.L2018c/separated-jwt-read-honors-introspection-revocation  
  Core: Self-contained JWTs (e.g., signed JWTs) are allowed as an optimization but MUST NOT be the sole revocation mechanism; the RS MUST still be able to check active status through introspection or local equivalent.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-token-security-5 · Core line 2732 · S10-token-security-5/separated-delayed-answers-expire-before-use  
  Core: The RS MUST NOT use a result after that lifetime ends, cached or not.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1959c · Core line 1959 · 8.L1959c/separated-client-frozen-read-scope  
  Core: Selects records only from the explicitly granted \`instance\_ids\` and enforces the grant's \`time\_constraint\`, \`fields\`, and \`resources\` constraints.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1960a · Core line 1960 · 8.L1960a/authenticated-owner-subject-source-connection-operation-scope  
  Core: Owner: enforces subject, source, connection, and operation scope derived from the introspection response.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L1960b · Core line 1960 · 8.L1960b/owner-read-without-requiring-or-synthesizing-a-grant  
  Core: Does not require or synthesize a client grant — an owner token carries none.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.4-4a · Core line 2026 · 8.4-4a/owner-read-follows-the-introspected-subject  
  Core: The RS MUST derive the \`subject\_id\` from the introspection response and MUST reject any request attempting to access data outside that subject's scope.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.4-4b · Core line 2026 · 8.4-4b/owner-refuses-a-known-foreign-subject-record  
  Core: The RS MUST derive the \`subject\_id\` from the introspection response and MUST reject any request attempting to access data outside that subject's scope.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-12a · Core line 2591 · RS-12a/authenticated-subject-isolates-owner-sync  
  Core: Scopes owner token access to a single subject's data store; derives \`subject\_id\` from introspection response.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D1a-7 · Core line 2686 · D1a-7/shared-pre-revocation-answer-expires-before-read-or-signed-blob  
  Core: It authorizes neither a read nor a signed blob URL.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1387-5 · Core line 1387 · 7-1387-5/read-follows-issued-fields-after-preset-change  
  Core: The resolved streams and fields remain authoritative.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1391-5 · Core line 1391 · 7-1391-5/unknown-extension-does-not-change-core-read  
  Core: Core preserves or ignores an unknown extension value and does not parse it.  
  Missing input: Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2431a · Core line 2431 · 8.L2431a/rate-limit-exhaustion-refusal  
  Core: Too many requests.  
  Missing input: Target exposes no openFailureProbe rate-limit control: a disposable operator quota and a trace correlated to the protected read are needed.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2431b · Core line 2431 · 8.L2431b/rate-limit-refusal-retry-after  
  Core: Includes \`Retry-After\` header.  
  Missing input: Target exposes no openFailureProbe rate-limit control: a disposable operator quota and a trace correlated to the protected read are needed.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2419a · Core line 2419 · 8.L2419a/unsupported-persisted-state-resource-refusal  
  Core: Persisted authorization state does not match a supported shape.  
  Missing input: Target exposes no openFailureProbe legacy-authorization control with independently installed unsupported persisted authorization state and its read trace.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2432a · Core line 2432 · 8.L2432a/instrumented-internal-read-fault  
  Core: Internal server error.  
  Missing input: Target exposes no openFailureProbe internal-fault control with a disposable storage fault and a correlated record-store trace.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2430a · Core line 2430 · 8.L2430a/expired-checkpoint-error-envelope  
  Core: \`changes\_since\` token is too old; start again from \`beginning\`.  
  Missing input: Target exposes no openFailureProbe expired-checkpoint control with an independently retired checkpoint and a correlated expiry trace.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2427a · Core line 2427 · 8.L2427a/unsafe-projection-error-envelope  
  Core: The RS cannot safely serve the authorized projection and will not add unauthorized fields.  
  Missing input: Target exposes no openFailureProbe unsafe-projection control with an independently declared inseparable projection and a correlated disclosure decision.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2420b · Core line 2420 · 8.L2420b/mixed-fields-refusal-before-lookups  
  Core: Reject the whole read before schema or data lookup; \`param\` is \`fields\`, and \`message\` names exactly the requested fields absent from the grant.  
  Missing input: Target exposes no openFailureProbe field-lookup control with a correlated record-store and source-schema lookup trace.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-32b · Core line 2611 · RS-32b/identical-outside-field-before-lookups  
  Core: It performs no source-schema or record-data lookup before rejection.  
  Missing input: Target exposes no openFailureProbe field-lookup control with a reversible current-schema change and correlated traces for the same protected request.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-APPLICABLE · 8.L2421a · Core line 2421 · 8.L2421a/no-client-expansion-under-core-0-1  
  Core: Expansion requests a stream not in the grant.  
  Core condition (line 2421): A client expansion reaches a stream outside the grant.  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Core HTTP 0.1 protected read)  
  Evidence: Core lines 2224–2225 and 2239 reject client expansion before declaration lookup. Owner expansion carries no client grant. (source: Core 0.1)  
NOT-APPLICABLE · 8.L2423a · Core line 2423 · 8.L2423a/no-client-predicate-under-core-0-1  
  Core: Request filters exceed the grant's frozen \`time\_constraint\`.  
  Core condition (line 2423): A client request filter is evaluated against the grant's frozen time constraint.  
  Evidence: GET /(query-base)/streams/(stream)/records → HTTP 200; authorization present: true; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: Core HTTP 0.1 protected read)  
  Evidence: Core lines 1967 and 2234 reject client predicate filters before any evaluation. Owner predicates have no client grant constraint. (source: Core 0.1)  
PASS · RS-19 · Core line 2598 · RS-19/token-family-rejects-unknown-bearer  
  Core: Returns 401 with \`WWW-Authenticate: Bearer error="invalid\_token"\` for every inactive access token. Uses the structured code \`grant\_expired\` or \`grant\_revoked\` only when authenticated context establishes that cause, otherwise \`authentication\_error\`.  
  Evidence: The RS refused the unrecognized token with an invalid\_token Bearer \[redacted\] (source: Ordinary Core exchange with an unknown bearer)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; challenge header=absent; data=present. (source: RS ordinary read)  
  Evidence: HTTP 401; Decoded object reply; challenge header=present; error=present. (source: RS ordinary read)  
NOT-VERIFIED · 7.22-9b · Core line 1808 · 7.22-9b/inactive-recovery-credential-cannot-read  
  Core: Its lifecycle validity is separate from introspection \`active\`: introspection MUST report \`active: false\`, and the RS MUST reject it.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-6b · Core line 1818 · 7.23-6b/direct-reads-use-acknowledged-terminal-events  
  Core: Each path MUST compute its result from state that includes every terminal event acknowledged before the computation.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-9 · Core line 1819 · 7.23-9/direct-authorization-establishes-current-history  
  Core: A read path that establishes status directly instead of using such a cached result MUST establish current ordered state.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-14b · Core line 1823 · 7.23-14b/declared-restore-does-not-treat-omitted-event-as-current  
  Core: After a restore or failover through a declared path, an enforcement point MUST NOT treat a history as current until it establishes that the history includes every acknowledged terminal event.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-16b · Core line 1823 · 7.23-16b/direct-reads-fail-closed-until-history-recovers  
  Core: If an enforcement point cannot establish currency, it MUST fail closed as this section requires until authoritative facts are recovered.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-29a · Core line 2608 · RS-29a/processing-permission-and-credential-do-not-authorize-reads  
  Core: Never treats \`processing\_permissions\` or a processing credential as read authority.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 3.0-1 · Core line 231 · 3.0-1/live-passthrough-stays-within-upstream-grant@3.0-1  
  Core: Only live passthrough is bounded by the upstream grant: when the personal server does not hold a copy and reads from the platform to fulfill a downstream request, it MUST stay within the upstream grant.  
  Missing input: UNVERIFIED: The operator supplied no liveUpstreamScope records.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.2-1a · Core line 274 · 4.2-1/append-only-retry-preserves-record-and-history@4.2-1a  
  Core: The resource server MUST leave the stored record, including its \`emitted\_at\`, unchanged, and MUST NOT create a version or a change-history event.  
  Missing input: A completed observation of 4.2-1a from 4.2-1/append-only-retry-preserves-record-and-history  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.2-1a · Core line 274 · 4.2-2/conflicting-append-only-write-reports-producer-conflict@4.2-1a  
  Core: The resource server MUST leave the stored record, including its \`emitted\_at\`, unchanged, and MUST NOT create a version or a change-history event.  
  Missing input: A completed observation of 4.2-1a from 4.2-2/conflicting-append-only-write-reports-producer-conflict  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.2-1b · Core line 274 · 4.2-1/append-only-retry-preserves-record-and-history@4.2-1b  
  Core: The resource server MUST leave the stored record, including its \`emitted\_at\`, unchanged, and MUST NOT create a version or a change-history event.  
  Missing input: A completed observation of 4.2-1b from 4.2-1/append-only-retry-preserves-record-and-history  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.2-1b · Core line 274 · 4.2-2/conflicting-append-only-write-reports-producer-conflict@4.2-1b  
  Core: The resource server MUST leave the stored record, including its \`emitted\_at\`, unchanged, and MUST NOT create a version or a change-history event.  
  Missing input: A completed observation of 4.2-1b from 4.2-2/conflicting-append-only-write-reports-producer-conflict  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.2-4 · Core line 278 · 4.2-4/unrecognized-semantics-gets-neither-known-write-behavior@4.2-4  
  Core: A resource server MUST NOT interpret an unrecognized stream semantic as \`append\_only\` or \`mutable\_state\`.  
  Missing input: Requires unrecognizedSemanticsFixture: a disposable stream whose stored semantics value the resource server cannot recognize.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE PASS (record: NOT VERIFIED) · 4.3-2 · Core line 284 · RS-2/field-projection-not-exceeded@4.3-2  
  Core: The RS MUST construct disclosed \`data\` from only the top-level members permitted by the grant and the request-time field selection.  
  A pass means every tested example passed.  
  Tested on  
    • RS-2/field-projection-not-exceeded · Records returned under a field-narrowed grant carry no field outside the grant's fields allowlist. (\#1 GET /v1/streams/\*/records → 200)  
  Evidence: Records returned under a field-narrowed grant carry no field outside the grant's fields allowlist. (source: RS-2/field-projection-not-exceeded)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 4.3-2 · Core line 284 · RS-30/sparse-fieldset-preserves-frozen-required-data@4.3-2  
  Core: The RS MUST construct disclosed \`data\` from only the top-level members permitted by the grant and the request-time field selection.  
  Missing input: Requires sparseProjectionFixture with a stored record, a nonempty frozen floor, and two granted optional fields.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.3-2 · Core line 284 · RS-30/mutable-update-omits-removed-optional-field-and-keeps-key@4.3-2  
  Core: The RS MUST construct disclosed \`data\` from only the top-level members permitted by the grant and the request-time field selection.  
  Missing input: Requires a disposable mutable record through the normal producer path.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.3-2 · Core line 284 · RS-30/sparse-sync-eligibility-uses-frozen-granted-fields@4.3-2  
  Core: The RS MUST construct disclosed \`data\` from only the top-level members permitted by the grant and the request-time field selection.  
  Missing input: Requires sparseProjectionFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.3-7 · Core line 288 · RS-26/refuses-projection-whose-meaning-needs-withheld-unit@4.3-7  
  Core: An RS unable to serve a requested projection without changing the meaning of the disclosed data MUST refuse that read with HTTP 403 \`disclosure\_unavailable\`.  
  Missing input: Requires a staged projectionMeaningFixture with independently established amount/unit semantics.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.3-8 · Core line 288 · RS-26/refuses-projection-whose-meaning-needs-withheld-unit@4.3-8  
  Core: It MUST NOT repair the projection by disclosing unauthorized fields.  
  Missing input: Requires a staged projectionMeaningFixture with independently established amount/unit semantics.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-2 · Core line 294 · 4.4-2/hidden-only-change-keeps-the-sync-token-equality-relation@4.4-2  
  Core: Token equality or ordering MUST NOT signal a change that is not visible to the grant, or to the owner session's effective scope, including after a session that returns nothing.  
  Missing input: Requires sparseProjectionFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-4 · Core line 313 · RS-7/deletion-surfaces-as-a-tombstone@4.4-4  
  Core: The resource server MUST emit a tombstone for each record visible at h0 and not visible at h1.  
  Missing input: No seeded stream declares disposableOwnerRecords, and a record is never deleted just because the owner token can see it.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-4 · Core line 313 · RS-7/consent-time-update-outside-window-emits-tombstone@4.4-4  
  Core: The resource server MUST emit a tombstone for each record visible at h0 and not visible at h1.  
  Missing input: Requires a fresh mutable producer fixture with an ordinary time-bounded client grant.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-4 · Core line 313 · RS-7/tombstone-envelope-survives-sparse-fields@4.4-4  
  Core: The resource server MUST emit a tombstone for each record visible at h0 and not visible at h1.  
  Missing input: No seeded stream declares disposableOwnerRecords, and a record is never deleted just because the owner token can see it.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-4 · Core line 313 · RS-20/time-window-tombstones-only-for-visible-records@4.4-4  
  Core: The resource server MUST emit a tombstone for each record visible at h0 and not visible at h1.  
  Missing input: Requires an owner token and two independently provisioned disposableOwnerRecords with a known consent-time format.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-4 · Core line 313 · RS-20/append\_only-delta-compares-horizons-in-key-order@4.4-4  
  Core: The resource server MUST emit a tombstone for each record visible at h0 and not visible at h1.  
  Missing input: Requires a fresh append\_only recordOperatorFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-4 · Core line 313 · RS-20/mutable\_state-delta-compares-horizons-in-key-order@4.4-4  
  Core: The resource server MUST emit a tombstone for each record visible at h0 and not visible at h1.  
  Missing input: Requires a fresh mutable\_state recordOperatorFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-5 · Core line 313 · RS-20/time-window-tombstones-only-for-visible-records@4.4-5  
  Core: It MUST NOT emit a tombstone for any other record.  
  Missing input: Requires an owner token and two independently provisioned disposableOwnerRecords with a known consent-time format.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-5 · Core line 313 · RS-7/consent-time-update-outside-window-emits-tombstone@4.4-5  
  Core: It MUST NOT emit a tombstone for any other record.  
  Missing input: Requires a fresh mutable producer fixture with an ordinary time-bounded client grant.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-5 · Core line 313 · RS-20/append\_only-delta-compares-horizons-in-key-order@4.4-5  
  Core: It MUST NOT emit a tombstone for any other record.  
  Missing input: Requires a fresh append\_only recordOperatorFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-5 · Core line 313 · RS-20/mutable\_state-delta-compares-horizons-in-key-order@4.4-5  
  Core: It MUST NOT emit a tombstone for any other record.  
  Missing input: Requires a fresh mutable\_state recordOperatorFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-6 · Core line 315 · RS-20/append\_only-delta-compares-horizons-in-key-order@4.4-6  
  Core: The resource server MUST retain the state needed to determine visibility at every unexpired horizon.  
  Missing input: Requires a fresh append\_only recordOperatorFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-6 · Core line 315 · RS-20/mutable\_state-delta-compares-horizons-in-key-order@4.4-6  
  Core: The resource server MUST retain the state needed to determine visibility at every unexpired horizon.  
  Missing input: Requires a fresh mutable\_state recordOperatorFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-6 · Core line 315 · 4.4-7/unavailable-history-refuses-the-original-checkpoint@4.4-6  
  Core: The resource server MUST retain the state needed to determine visibility at every unexpired horizon.  
  Missing input: Requires an independent control that removes the original horizon's stored history.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-7 · Core line 315 · 4.4-7/unavailable-history-refuses-the-original-checkpoint@4.4-7  
  Core: If it cannot determine that state, it MUST fail the session with 410 \`cursor\_expired\`.  
  Missing input: Requires an independent control that removes the original horizon's stored history.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.4-11 · Core line 321 · RS-7/expired-sync-cursor-reported-as-gone@4.4-11  
  Core: If a client's token has expired, the resource server MUST return HTTP 410 Gone with error code \`cursor\_expired\`.  
  Missing input: The adapter has no expireSyncCursor hook, so no cursor can be aged. Sleeping out a real retention period is not a test, and faking the clock tests the fake — so the target has to be asked to retire a token it issued.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.6-6 · Core line 402 · 4.6-6/invalid-producer-key-cannot-enter-storage@4.6-6  
  Core: A resource server or profile-defined write interface MUST reject a record whose primary-key field value is not a non-empty string.  
  Missing input: Requires an independently observed empty mutable instance using the normal producer path.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 4.6-10 · Core line 408 · 4.6-10/emission-time-stays-in-owner-envelope@4.6-10  
  Core: A client-token response MUST NOT include \`emitted\_at\`; an owner-token response includes it.  
  A pass means every tested example passed.  
  Tested on  
    • 4.6-10/emission-time-stays-in-owner-envelope · The same list and detail record omit emitted\_at for a client and include it for the owner. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 200, \#3 GET /v1/streams/\*/records/\* (query: instance\_id) → 200, \#4 GET /v1/streams/\*/records/\* (query: instance\_id) → 200)  
  Evidence: The same list and detail record omit emitted\_at for a client and include it for the owner. (source: 4.6-10/emission-time-stays-in-owner-envelope)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 4.6-12 · Core line 412 · 4.6-12/schema-invalid-instruction-leaves-no-partial-record@4.6-12  
  Core: Applying an instruction MUST atomically produce a record that satisfies the stream schema and the record identity rule above.  
  Missing input: Requires a fresh mutable recordOperatorFixture through the normal producer path.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-2 · Core line 423 · RS-28/served-evidence-stays-inside-record-envelope@4.7-2  
  Core: MUST NOT be an absolute URI.  
  Missing input: The sampled populated list and detail reads carried no evidence items. Seed a verifiable item using a supported evidence profile.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-3 · Core line 424 · 4.7-3/proof-covers-refs@4.7-3  
  Core: The proof MUST cover \`refs\`.  
  Missing input: Requires evidenceBindingFixture: a served record with composed evidence of one pinned profile revision, the profile's defining document and its independent offline verifier.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-4 · Core line 427 · RS-28/served-evidence-stays-inside-record-envelope@4.7-4  
  Core: A resource server MUST NOT add a member to an item.  
  Missing input: The sampled populated list and detail reads carried no evidence items. Seed a verifiable item using a supported evidence profile.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-11 · Core line 447 · RS-28/served-evidence-stays-inside-record-envelope@4.7-11  
  Core: References. A resource server MUST NOT deliver an item whose local \`refs\` entries do not all name items delivered in the same array.  
  Missing input: The sampled populated list and detail reads carried no evidence items. Seed a verifiable item using a supported evidence profile.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-13 · Core line 449 · RS-30/sparse-fieldset-preserves-frozen-required-data@4.7-13  
  Core: The RS MUST include R in every client record projection.  
  Missing input: Requires sparseProjectionFixture with a stored record, a nonempty frozen floor, and two granted optional fields.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-13 · Core line 449 · RS-30/sparse-sync-eligibility-uses-frozen-granted-fields@4.7-13  
  Core: The RS MUST include R in every client record projection.  
  Missing input: Requires sparseProjectionFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-15 · Core line 449 · RS-31/mixed-fieldset-refuses-the-whole-read@4.7-15  
  Core: If Q is not a subset of G, the RS MUST reject the whole read with HTTP 403 \`field\_not\_granted\` before any source-schema or record-data lookup.  
  Missing input: Requires fieldRefusalFixture with a frozen same-client grant and three distinct generated pdpp\_fixture\_ field names.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-15 · Core line 449 · RS-32/field-denial-precedes-source-schema-and-record-reads@4.7-15  
  Core: If Q is not a subset of G, the RS MUST reject the whole read with HTTP 403 \`field\_not\_granted\` before any source-schema or record-data lookup.  
  Missing input: Requires fieldRefusalFixture with a frozen same-client grant and three distinct generated pdpp\_fixture\_ field names.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-19 · Core line 449 · RS-30/sparse-fieldset-preserves-frozen-required-data@4.7-19  
  Core: The RS MUST apply this projection to record \`data\` and evidence.  
  Missing input: Requires sparseProjectionFixture with a stored record, a nonempty frozen floor, and two granted optional fields.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-19 · Core line 449 · RS-30/sparse-sync-eligibility-uses-frozen-granted-fields@4.7-19  
  Core: The RS MUST apply this projection to record \`data\` and evidence.  
  Missing input: Requires sparseProjectionFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-21 · Core line 451 · RS-30/missing-frozen-field-remains-absent-and-stored-null-remains-null@4.7-21  
  Core: The RS MUST NOT fabricate its value.  
  Missing input: Requires a sparseProjectionFixture whose persisted row has an unavailable frozen-required field and a nullable requested field.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-21 · Core line 451 · RS-30/sparse-sync-keeps-missing-frozen-field-absent-and-stored-null-remains-null@4.7-21  
  Core: The RS MUST NOT fabricate its value.  
  Missing input: Requires sparseProjectionFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-22 · Core line 453 · RS-30/sparse-sync-eligibility-uses-frozen-granted-fields@4.7-22  
  Core: The RS MUST continue to determine client-token eligibility using the grant-authorized projection defined in \[Incremental sync\](\#incremental-sync).  
  Missing input: Requires sparseProjectionFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-23 · Core line 453 · RS-21/client-page-cursor-binds-grant-stream-fields-and-order@4.7-23  
  Core: The RS MUST preserve the grant and request-field bindings of page cursors and sync tokens.  
  Missing input: Requires a disposable stream with at least two records and two selectable fields.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-23 · Core line 453 · RS-21/sync-checkpoint-binds-grant-and-requested-fields@4.7-23  
  Core: The RS MUST preserve the grant and request-field bindings of page cursors and sync tokens.  
  Missing input: Requires a disposable stream with up to 100 records and two selectable fields.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-24 · Core line 455 · RS-28/served-evidence-stays-inside-record-envelope@4.7-24  
  Core: No widening. Evidence MUST NOT reveal anything outside the effective projection.  
  Missing input: The sampled populated list and detail reads carried no evidence items. Seed a verifiable item using a supported evidence profile.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-25 · Core line 455 · RS-28/evidence-disclosure-is-stable-across-hidden-only-change@4.7-25  
  Core: It MUST NOT reveal a value, field name, or subject identifier other than one already disclosed to this caller.  
  Missing input: Requires an evidence-emitting fixture with independent, projection-excluded markers.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-26 · Core line 455 · RS-28/evidence-disclosure-is-stable-across-hidden-only-change@4.7-26  
  Core: It MUST NOT reveal any fact about hidden data, such as whether a hidden value changed or how many hidden fields or records exist.  
  Missing input: Requires an evidence-emitting fixture with independent, projection-excluded markers.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-28 · Core line 459 · RS-28/served-evidence-stays-inside-record-envelope@4.7-28  
  Core: Delivery. A resource server MUST NOT deliver an evidence item unless all of these conditions are true:  
  Missing input: The sampled populated list and detail reads carried no evidence items. Seed a verifiable item using a supported evidence profile.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-28 · Core line 459 · 4.7-3/proof-covers-refs@4.7-28  
  Core: Delivery. A resource server MUST NOT deliver an evidence item unless all of these conditions are true:  
  Missing input: Requires evidenceBindingFixture: a served record with composed evidence of one pinned profile revision, the profile's defining document and its independent offline verifier.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.7-28 · Core line 459 · 4.7-8/mapping-proof-authenticates-referenced-item-and-identifier@4.7-28  
  Core: Delivery. A resource server MUST NOT deliver an evidence item unless all of these conditions are true:  
  Missing input: Requires evidenceBindingFixture: a served record with composed evidence of one pinned profile revision, the profile's defining document and its independent offline verifier.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 4.10-1 · Core line 566 · RS-1/blob-ref-mime-type-valid@4.10-1  
  Core: \`mime\_type\` MUST be a valid IANA media type (see \[IANA Media Types\](https://www.iana.org/assignments/media-types/)).  
  A pass means every tested example passed.  
  Tested on  
    • RS-1/blob-ref-mime-type-valid · Every blob\_ref.mime\_type on the records served for the blob fixture's grant is a valid media type. (\#1 GET /v1/streams/\*/records → 200)  
  Evidence: Every blob\_ref.mime\_type on the records served for the blob fixture's grant is a valid media type. (source: RS-1/blob-ref-mime-type-valid)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 4.11-1 · Core line 589 · RS-2/lookup-under-independent-stream-grants@4.11-1  
  Core: For a client token, the target MUST pass every constraint of the same grant for the target stream: instance, \`resources\`, time constraint, and field access to the target's key.  
  Missing input: Requires a populated two-stream independent lookup fixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.11-1 · Core line 589 · RS-23/client-resource-ref-resolves-or-redacts-in-place@4.11-1  
  Core: For a client token, the target MUST pass every constraint of the same grant for the target stream: instance, \`resources\`, time constraint, and field access to the target's key.  
  Missing input: Requires resourceReferenceFixture with a same-source reference and both allowed and restricted grants.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.11-2 · Core line 589 · RS-23/owner-scope-controls-target-resolution-without-client-grant@4.11-2  
  Core: For an owner token, the target MUST fall within its subject, source, connection, and operation scope; no client grant is required or synthesized.  
  Missing input: Requires two independently scoped owner tokens over the same disposable reference.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.11-4 · Core line 601 · RS-23/redacted-reference-redelivered-after-target-deletion@4.11-4  
  Core: The RS MUST evaluate each reference and its target at each horizon where the referring record is visible.  
  Missing input: Requires resourceReferenceFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.11-5 · Core line 601 · RS-23/redacted-reference-redelivered-after-target-deletion@4.11-5  
  Core: It MUST return the referring record when this projection changes, even if the referring record's stored fields do not.  
  Missing input: Requires resourceReferenceFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.11-6 · Core line 601 · RS-23/redacted-reference-redelivered-after-target-deletion@4.11-6  
  Core: If a target is deleted after the first page, later pages MUST redact references to it.  
  Missing input: Requires resourceReferenceFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.11-7 · Core line 601 · RS-23/redacted-reference-redelivered-after-target-deletion@4.11-7  
  Core: The RS MUST record each referring record that the session serves with a reference redacted for this reason.  
  Missing input: Requires resourceReferenceFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.11-8 · Core line 601 · RS-23/redacted-reference-redelivered-after-target-deletion@4.11-8  
  Core: The next session under the same grant and query context MUST return each such record that is visible at its horizon, projected as of that horizon, even if its projection is the same at both horizons.  
  Missing input: Requires resourceReferenceFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.11-9 · Core line 601 · RS-23/missing-reference-history-expires-the-original-checkpoint@4.11-9  
  Core: The RS MUST retain the target, dependency, and redaction history needed for this evaluation, or return 410 \`cursor\_expired\`.  
  Missing input: Requires resourceReferenceFixture with ordinary target changes and a controlled dependency-history removal.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.8-4-rs · Core line 920 · RS-14/owner-view-uri-is-opaque@5.8-4-rs  
  Core: Implementations MUST treat unrecognized view URIs as opaque identifiers.  
  Missing input: A completed observation of 5.8-4-rs from RS-14/owner-view-uri-is-opaque  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.7-3 · Core line 1112 · RS-17/unrecognized-source-kind-is-not-routed-as-known@6.7-3  
  Core: A resource server MUST NOT interpret an unrecognized grant \`source.kind\` as a known provenance class.  
  Missing input: Requires provenancePolicyFixture: a deployment that configures a provenance-dependent RS decision, with independent evidence of the rule and the RS's own routing record. Without a policy the clause is unverified.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.4-6 · Core line 1435 · 7.4-6/separated-client-records-omit-internal-subject@7.4-6  
  Core: The RS MUST NOT disclose it to a client.  
  Missing input: Evidence for the planned Core condition of 7.4-6; 7.4-6/separated-client-records-omit-internal-subject reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.7-2 · Core line 1473 · RS-11/unsupported-grant-schema-version-rejected@7.7-2  
  Core: RS MUST reject grants with unsupported major versions, returning 400 \`unsupported\_version\`.  
  Missing input: The target declined to mint a grant at schema version '9000.1.0'. Refusing to ISSUE such a grant is not the obligation clause 7.4-2 states, which is on the RS refusing to ENFORCE one, so this is recorded as missing evidence rather than as compliance.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.7-2 · Core line 1473 · RS-11/separated-grant-major-is-independent-of-request-contract@7.7-2  
  Core: RS MUST reject grants with unsupported major versions, returning 400 \`unsupported\_version\`.  
  Missing input: Evidence for the planned Core condition of 7.7-2; RS-11/separated-grant-major-is-independent-of-request-contract reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.10-1 · Core line 1508 · RS-2/lookup-under-independent-stream-grants@7.10-1  
  Core: It MUST NOT apply a host, viewer, or owner time zone.  
  Missing input: Requires a populated two-stream independent lookup fixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.10-1 · Core line 1508 · RS-22/ordinary-date-time-window-selects-exact-record-list-membership@7.10-1  
  Core: It MUST NOT apply a host, viewer, or owner time zone.  
  Missing input: Requires independent facts or captures from operatorHttpFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.10-1 · Core line 1508 · RS-22/separated-date-window-uses-introspected-constraint@7.10-1  
  Core: It MUST NOT apply a host, viewer, or owner time zone.  
  Missing input: Evidence for the planned Core condition of 7.10-1; RS-22/separated-date-window-uses-introspected-constraint reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.10-1 · Core line 1508 · RS-22/separated-date-time-window-uses-introspected-constraint@7.10-1  
  Core: It MUST NOT apply a host, viewer, or owner time zone.  
  Missing input: Evidence for the planned Core condition of 7.10-1; RS-22/separated-date-time-window-uses-introspected-constraint reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.10-2 · Core line 1510 · RS-22/separated-date-window-uses-introspected-constraint@7.10-2  
  Core: JSON Schema \`format\` is an annotation by default, so implementations MUST apply these rules themselves.  
  Missing input: Evidence for the planned Core condition of 7.10-2; RS-22/separated-date-window-uses-introspected-constraint reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.10-2 · Core line 1510 · RS-22/separated-date-time-window-uses-introspected-constraint@7.10-2  
  Core: JSON Schema \`format\` is an annotation by default, so implementations MUST apply these rules themselves.  
  Missing input: Evidence for the planned Core condition of 7.10-2; RS-22/separated-date-time-window-uses-introspected-constraint reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-8 · Core line 1819 · RS-3/D1a-clock-rollback-keeps-original-cache-lifetime@7.23-8  
  Core: A delayed response, restore, replay, or clock discontinuity MUST NOT restart it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-8 · Core line 1819 · RS-3/D1a-restored-cache-keeps-original-lifetime@7.23-8  
  Core: A delayed response, restore, replay, or clock discontinuity MUST NOT restart it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-8 · Core line 1819 · RS-3/D1a-restored-cache-honors-original-read-deadline@7.23-8  
  Core: A delayed response, restore, replay, or clock discontinuity MUST NOT restart it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-8 · Core line 1819 · RS-3/D1a-late-positive-introspection-cannot-authorize-records@7.23-8  
  Core: A delayed response, restore, replay, or clock discontinuity MUST NOT restart it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-8 · Core line 1819 · RS-3/D1a-late-positive-introspection-cannot-authorize-signed-blob@7.23-8  
  Core: A delayed response, restore, replay, or clock discontinuity MUST NOT restart it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-8 · Core line 1819 · RS-3/D1a-late-introspection-past-token-expiry-records@7.23-8  
  Core: A delayed response, restore, replay, or clock discontinuity MUST NOT restart it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-8 · Core line 1819 · RS-3/D1a-late-introspection-past-token-expiry-signed-blob@7.23-8  
  Core: A delayed response, restore, replay, or clock discontinuity MUST NOT restart it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.2-2 · Core line 1977 · RS-27/independent-read-and-action-rights@8.2-2  
  Core: For an operation using PDPP-governed data access, the RS MUST enforce the resolved grant independently of provider action permission.  
  Missing input: Requires a disposable provider-action binding with independent permission, row and effect evidence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.2-3 · Core line 1977 · RS-27/independent-read-and-action-rights@8.2-3  
  Core: Existing broad read scopes MUST NOT widen that grant.  
  Missing input: Requires a disposable provider-action binding with independent permission, row and effect evidence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.2-4 · Core line 1979 · RS-27/independent-read-and-action-rights@8.2-4  
  Core: When an operation needs both permissions, the server MUST verify both before execution.  
  Missing input: Requires a disposable provider-action binding with independent permission, row and effect evidence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.2-5 · Core line 1979 · RS-27/independent-read-and-action-rights@8.2-5  
  Core: Denial of action permission MUST NOT cancel independently approved reads unless the authorization transaction explicitly requires both.  
  Missing input: Requires a disposable provider-action binding with independent permission, row and effect evidence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.2-6 · Core line 1981 · RS-27/independent-read-and-action-rights@8.2-6  
  Core: An action response containing existing PDPP-governed records or facts derived from them MUST satisfy the applicable data grant.  
  Missing input: Requires a disposable provider-action binding with independent permission, row and effect evidence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.2-7 · Core line 1983 · RS-27/action-only-receipt@8.2-7  
  Core: Status MUST describe only the outcome of the authorized action.  
  Missing input: Requires a disposable provider-action binding with independent permission, row and effect evidence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.2-8 · Core line 1983 · RS-27/action-only-receipt@8.2-8  
  Core: The receipt MUST NOT reveal pre-existing field values, unrelated record existence, or private associations, or confer permission to retrieve source data.  
  Missing input: Requires a disposable provider-action binding with independent permission, row and effect evidence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.2-9 · Core line 1985 · RS-27/disclosure-failure-order@8.2-9  
  Core: If the action response would disclose unauthorized data, the server MUST redact that data or refuse the operation.  
  Missing input: Requires a disposable provider-action binding with independent permission, row and effect evidence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.2-10 · Core line 1985 · RS-27/disclosure-failure-order@8.2-10  
  Core: The server MUST resolve a predictable disclosure failure before performing the side effect.  
  Missing input: Requires a disposable provider-action binding with independent permission, row and effect evidence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.2-11 · Core line 1985 · RS-27/disclosure-failure-order@8.2-11  
  Core: An unexpected post-action failure MUST NOT cause broader disclosure; the provider's action protocol governs retry and recovery.  
  Missing input: Requires a disposable provider-action binding with independent permission, row and effect evidence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-10 · Core line 2008 · RS-30/separated-sparse-read-follows-frozen-introspected-floor@8.3-10  
  Core: The separated RS MUST obtain this set only from that grant in the authenticated introspection response.  
  Missing input: Evidence for the planned Core condition of 8.3-10; RS-30/separated-sparse-read-follows-frozen-introspected-floor reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-11 · Core line 2008 · 8.3-11/co-located-sparse-read-follows-the-local-required-field-set@8.3-11  
  Core: A co-located RS MUST obtain the same set through its local equivalent.  
  Missing input: Requires sparseProjectionFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-16 · Core line 2012 · RS-30/separated-sparse-read-follows-frozen-introspected-floor@8.3-16  
  Core: The RS MUST NOT derive the set from a current declaration, a retained declaration outside the resolved context, stored record contents, primary keys, or another grant.  
  Missing input: Evidence for the planned Core condition of 8.3-16; RS-30/separated-sparse-read-follows-frozen-introspected-floor reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-21 · Core line 2018 · RS-3/signed-token-refused-after-revocation-before-expiry@8.3-21  
  Core: Self-contained JWTs (e.g., signed JWTs) are allowed as an optimization but MUST NOT be the sole revocation mechanism; the RS MUST still be able to check active status through introspection or local equivalent.  
  Missing input: UNVERIFIED: The operator supplied no signedTokenStatus records.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE PASS (record: NOT VERIFIED) · 8.5-1 · Core line 2034 · RS-16/protected-resource-metadata-published@8.5-1  
  Core: A resource server MUST publish OAuth 2.0 Protected Resource Metadata as defined in RFC 9728.  
  A pass means every tested example passed.  
  Tested on  
    • RS-16/protected-resource-metadata-published · RFC 9728 protected resource metadata is published with \`resource\` and the four pdpp\_ members. (\#1 GET /.well-known/oauth-protected-resource → 200)  
  Evidence: RFC 9728 protected resource metadata is published with \`resource\` and the four pdpp\_ members. (source: RS-16/protected-resource-metadata-published)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 8.5-1 · Core line 2034 · RS-16/resource-discovery-matches-independent-identifier-and-issuer@8.5-1  
  Core: A resource server MUST publish OAuth 2.0 Protected Resource Metadata as defined in RFC 9728.  
  Missing input: Requires independent facts or captures from operatorHttpFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.5-3 · Core line 2040 · RS-16/protected-resource-metadata-published@8.5-3  
  Core: The first four are REQUIRED.  
  Evidence: RFC 9728 protected resource metadata is published with \`resource\` and the four pdpp\_ members. (source: RS-16/protected-resource-metadata-published)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 8.5-4 · Core line 2040 · RS-25/client-freshness-granularity-is-advertised@8.5-4  
  Core: \`pdpp\_freshness\_granularity\_seconds\` is REQUIRED when the resource server attaches \`freshness\` to a client-token response.  
  Missing input: The stream listing, metadata and record page attached no freshness.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.5-4 · Core line 2040 · RS-25/freshness-capability-is-discoverable@8.5-4  
  Core: \`pdpp\_freshness\_granularity\_seconds\` is REQUIRED when the resource server attaches \`freshness\` to a client-token response.  
  Missing input: Requires independent facts or captures from operatorHttpFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.5-5 · Core line 2047 · 8.5-5/advertised-default-resolves-at-query-base@8.5-5  
  Core: For a resource server claiming this specification's v0.1 conformance, the value MUST be \`"0.1"\` and that contract MUST be supported.  
  Evidence: Protected resource metadata advertises the literal 0.1 HTTP contract, which is the default and can be selected at the advertised query base. (source: 8.5-5/advertised-default-resolves-at-query-base)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 8.L2054b · Core line 2054 · RS-16/metadata-issuer-list-matches-deployment-topology@8.L2054b  
  Core: When the set is not enumerable, the resource server MUST omit the member rather than publish a partial list.  
  Missing input: A completed observation of 8.L2054b from RS-16/metadata-issuer-list-matches-deployment-topology  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2226c · Core line 2226 · RS-7/expired-sync-cursor-reported-as-gone@8.L2226c  
  Core: Returns HTTP 410 Gone with error code \`cursor\_expired\` if the token has expired.  
  Missing input: A completed observation of 8.L2226c from RS-7/expired-sync-cursor-reported-as-gone  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.12-7 · Core line 2228 · RS-14/owner-metadata-full-current-document@8.12-7  
  Core: Advanced stream-specific query power MUST be declared in stream metadata under \`query\`.  
  Evidence: An owner-token stream-metadata read returns the full current schema and declared query/view/relationship capabilities, not a grant-projected subset. (source: RS-14/owner-metadata-full-current-document)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
PASS · 8.12-8 · Core line 2230 · RS-10/unknown-parameter-rejected@8.12-8  
  Core: Unknown query parameters and unsupported query shapes MUST be rejected with HTTP 400 and MUST NOT be silently ignored.  
  Evidence: An unknown query parameter is rejected with 400 rather than silently ignored. (source: RS-10/unknown-parameter-rejected)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.12-8 · Core line 2230 · RS-10/unsupported-bracketed-shape-rejected@8.12-8  
  Core: Unknown query parameters and unsupported query shapes MUST be rejected with HTTP 400 and MUST NOT be silently ignored.  
  Evidence: limit\[x\], an unsupported bracketed shape of a known parameter, is rejected with 400 on both client-token and owner-token reads, each proved live by a populated positive read first. (source: RS-10/unsupported-bracketed-shape-rejected)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.12-8 · Core line 2230 · RS-10/owner-filter-unknown-field-rejected@8.12-8  
  Core: Unknown query parameters and unsupported query shapes MUST be rejected with HTTP 400 and MUST NOT be silently ignored.  
  Evidence: An owner-token filter\[...\] on a field absent from the target's own declared schema is rejected with 400. (source: RS-10/owner-filter-unknown-field-rejected)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.12-8 · Core line 2230 · RS-10/owner-expand-undeclared-relation-rejected@8.12-8  
  Core: Unknown query parameters and unsupported query shapes MUST be rejected with HTTP 400 and MUST NOT be silently ignored.  
  Evidence: An owner-token expand\[\] naming a relation absent from the target's ACTUAL returned metadata (relationships and query.expand) is rejected with 400 invalid\_expand. (source: RS-10/owner-expand-undeclared-relation-rejected)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.12-8 · Core line 2230 · RS-10/malformed-limit-rejected@8.12-8  
  Core: Unknown query parameters and unsupported query shapes MUST be rejected with HTTP 400 and MUST NOT be silently ignored.  
  Evidence: A limit that is not an integer (abc, -1, 1.5, 1junk) is rejected with 400, not coerced. (source: RS-10/malformed-limit-rejected)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.12-9 · Core line 2232 · RS-10/oversized-limit-clamped-with-warning@8.12-9  
  Core: Warnings are not errors and MUST NOT change the HTTP status.  
  A pass means every tested example passed.  
  Tested on  
    • RS-10/oversized-limit-clamped-with-warning · A limit above the maximum returns a bounded page with a limit\_clamped warning, not an error and not a silent truncation. (\#1 GET /v1/streams/\*/records (query: limit) → 200)  
  Evidence: A limit above the maximum returns a bounded page with a limit\_clamped warning, not an error and not a silent truncation. (source: RS-10/oversized-limit-clamped-with-warning)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 8.12-11 · Core line 2239 · RS-9/client-token-expand-rejected@8.12-11  
  Core: Client-token requests that contain \`expand\[\]\` or \`expand\_limit\[...\]\` MUST be rejected with HTTP 400 \`invalid\_request\` before the RS consults current SourceDeclaration or serving metadata.  
  Missing input: The expand\[\] case checks HTTP 400. The expand\_limit case also checks invalid\_request. Neither observes whether current metadata was consulted before rejection.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.12-11 · Core line 2239 · RS-9/client-token-expand-limit-rejected@8.12-11  
  Core: Client-token requests that contain \`expand\[\]\` or \`expand\_limit\[...\]\` MUST be rejected with HTTP 400 \`invalid\_request\` before the RS consults current SourceDeclaration or serving metadata.  
  Missing input: The expand\[\] case checks HTTP 400. The expand\_limit case also checks invalid\_request. Neither observes whether current metadata was consulted before rejection.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.12-32 · Core line 2245 · RS-33/list-orders-exact-instants@8.12-32  
  Core: \`instance\_id\` and canonical key strings compare by Unicode code point.  
  Missing input: Requires exactInstantListFixture with the event\_at sort field frozen in the grant.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2247b · Core line 2247 · RS-11/continuation-is-bound-to-the-selected-contract@8.L2247b  
  Core: The selected \`PDPP-Version\` contract is also part of that context.  
  Missing input: A completed observation of 8.L2247b from RS-11/continuation-is-bound-to-the-selected-contract  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE PASS (record: NOT VERIFIED) · 8.12-14 · Core line 2251 · RS-7/sync-eligibility-computed-on-the-authorized-projection@8.12-14  
  Core: For a record visible at both horizons, eligibility MUST be computed on the grant-authorized projection, not on the unprojected record.  
  A pass means every tested example passed.  
  Tested on  
    • RS-7/sync-eligibility-computed-on-the-authorized-projection · A change confined to fields outside the grant's projection does not surface the record in that grant's changes\_since delta, while a change inside the projection does. (\#1 GET /v1/streams/\*/records (query: changes\_since) → 200, \#2 GET /v1/streams/\*/records (query: changes\_since) → 200, \#3 GET /v1/streams/\*/records (query: changes\_since) → 200)  
  Evidence: A change confined to fields outside the grant's projection does not surface the record in that grant's changes\_since delta, while a change inside the projection does. (source: RS-7/sync-eligibility-computed-on-the-authorized-projection)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 8.12-14 · Core line 2251 · RS-30/sparse-sync-eligibility-uses-frozen-granted-fields@8.12-14  
  Core: For a record visible at both horizons, eligibility MUST be computed on the grant-authorized projection, not on the unprojected record.  
  Missing input: Requires sparseProjectionFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.12-14 · Core line 2251 · RS-7/owner-sync-eligibility-follows-session-fields-and-view@8.12-14  
  Core: For a record visible at both horizons, eligibility MUST be computed on the grant-authorized projection, not on the unprojected record.  
  Missing input: Requires a mutable\_state stream whose every record is declared disposable and whose required fields the adapter states.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.12-17 · Core line 2255 · 8.12-17/append\_only-record-deleted-after-page-one-is-not-served-later@8.12-17  
  Core: Deletion is the exception: the resource server MUST NOT serve a record on a later page if the record was deleted after page 1.  
  Missing input: Requires a fresh append\_only recordOperatorFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.12-17 · Core line 2255 · 8.12-17/mutable\_state-record-deleted-after-page-one-is-not-served-later@8.12-17  
  Core: Deletion is the exception: the resource server MUST NOT serve a record on a later page if the record was deleted after page 1.  
  Missing input: Requires a fresh mutable\_state recordOperatorFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.13-2 · Core line 2336 · RS-23/single-record-needs-explicit-instance-for-fan-in@8.13-2  
  Core: It is REQUIRED when the query context covers more than one instance of the stream.  
  Missing input: Requires a grant with at least two instance handles for one disposable stream.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.13-2 · Core line 2336 · RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in@8.13-2  
  Core: It is REQUIRED when the query context covers more than one instance of the stream.  
  Missing input: Requires an owner token whose scope is not narrowed to one instance and a disposable stream holding records in at least two instances.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.13-3 · Core line 2336 · RS-23/single-record-needs-explicit-instance-for-fan-in@8.13-3  
  Core: The resource server MUST reject a missing required \`instance\_id\` with 400 \`invalid\_request\` before it looks up the record.  
  Missing input: Requires a grant with at least two instance handles for one disposable stream.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.13-3 · Core line 2336 · RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in@8.13-3  
  Core: The resource server MUST reject a missing required \`instance\_id\` with 400 \`invalid\_request\` before it looks up the record.  
  Missing input: Requires an owner token whose scope is not narrowed to one instance and a disposable stream holding records in at least two instances.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.14-3 · Core line 2345 · RS-7/deletion-surfaces-as-a-tombstone@8.14-3  
  Core: Permanently removes a record from the stream.  
  Missing input: No seeded stream declares disposableOwnerRecords, and a record is never deleted just because the owner token can see it.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.14-1 · Core line 2345 · RS-7/deletion-surfaces-as-a-tombstone@8.14-1  
  Core: Returns 204 No Content on success.  
  Missing input: No seeded stream declares disposableOwnerRecords, and a record is never deleted just because the owner token can see it.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.14-1 · Core line 2345 · RS-7/tombstone-envelope-survives-sparse-fields@8.14-1  
  Core: Returns 204 No Content on success.  
  Missing input: No seeded stream declares disposableOwnerRecords, and a record is never deleted just because the owner token can see it.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.14-1 · Core line 2345 · RS-20/time-window-tombstones-only-for-visible-records@8.14-1  
  Core: Returns 204 No Content on success.  
  Missing input: Requires an owner token and two independently provisioned disposableOwnerRecords with a known consent-time format.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.15-3 · Core line 2354 · RS-23/blob-fetch-url-selects-and-requires-instance@8.15-3  
  Core: The \`fetch\_url\` that the resource server injects MUST include \`instance\_id\`.  
  Evidence: A served blob reference includes its instance on fetch\_url, and the same authorized blob fetch without it returns 400 invalid\_request. (source: RS-23/blob-fetch-url-selects-and-requires-instance)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
NOT-VERIFIED · 8.L2370a · Core line 2370 · RS-1/blob-range-support-is-advertised@8.L2370a  
  Core: \`Accept-Ranges: bytes\` if range requests are supported  
  Missing input: A completed observation of 8.L2370a from RS-1/blob-range-support-is-advertised  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2374a · Core line 2374 · RS-1/get-blob-bytes@8.L2374a  
  Core: \`Cache-Control: no-store\`  
  Missing input: A completed observation of 8.L2374a from RS-1/get-blob-bytes  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.15-7 · Core line 2376 · RS-18/loopback-signed-url-expires-by-cache-deadline@8.15-7  
  Core: The signed URL MUST expire no later than the positive-status cache expiry.  
  Missing input: Requires signedBlobExpiryFixture with a controlled clock and an independently configured loopback storage authority.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.15-8 · Core line 2376 · RS-18/loopback-signed-url-expires-by-introspection-deadline@8.15-8  
  Core: If no result was cached, it MUST expire no later than 60 seconds after the RS sent the introspection request that validated the token.  
  Missing input: Requires signedBlobExpiryFixture with a controlled clock and an independently configured loopback storage authority.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.15-9 · Core line 2376 · RS-18/loopback-signed-url-expires-by-token-deadline@8.15-9  
  Core: It MUST also expire no later than the access token or grant expiration when present.  
  Missing input: Requires signedBlobExpiryFixture with a controlled clock and an independently configured loopback storage authority.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.15-9 · Core line 2376 · RS-18/loopback-signed-url-expires-by-grant-deadline@8.15-9  
  Core: It MUST also expire no later than the access token or grant expiration when present.  
  Missing input: Requires signedBlobExpiryFixture with a controlled clock and an independently configured loopback storage authority.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE PASS (record: NOT VERIFIED) · 8.16-8 · Core line 2413 · RS-6/malformed-cursor-rejected@8.16-8  
  Core: Page cursor or \`changes\_since\` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.  
  A pass means every tested example passed.  
  Tested on  
    • RS-6/malformed-cursor-rejected · A malformed pagination cursor is rejected with 400 invalid\_cursor. (\#1 GET /v1/streams/\*/records (query: cursor) → 400)  
  Evidence: A malformed pagination cursor is rejected with 400 invalid\_cursor. (source: RS-6/malformed-cursor-rejected)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
CASE PASS (record: NOT VERIFIED) · 8.16-8 · Core line 2413 · RS-6/cursor-not-accepted-as-changes-since@8.16-8  
  Core: Page cursor or \`changes\_since\` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.  
  A pass means every tested example passed.  
  Tested on  
    • RS-6/cursor-not-accepted-as-changes-since · A page cursor presented as changes\_since is rejected rather than silently accepted (distinct token spaces). (\#1 GET /v1/streams/\*/records (query: limit) → 200, \#2 GET /v1/streams/\*/records (query: changes\_since) → 400)  
  Evidence: A page cursor presented as changes\_since is rejected rather than silently accepted (distinct token spaces). (source: RS-6/cursor-not-accepted-as-changes-since)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
CASE PASS (record: NOT VERIFIED) · 8.16-8 · Core line 2413 · RS-6/order-mismatched-cursor-rejected@8.16-8  
  Core: Page cursor or \`changes\_since\` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.  
  A pass means every tested example passed.  
  Tested on  
    • RS-6/order-mismatched-cursor-rejected · A valid page cursor replayed with the opposite order value is rejected with 400 invalid\_cursor, while the same cursor under its original order still pages. (\#1 GET /v1/streams/\*/records (query: limit, order) → 200, \#2 GET /v1/streams/\*/records (query: limit, order, cursor) → 200, \#3 GET /v1/streams/\*/records (query: limit, order, cursor) → 400)  
  Evidence: A valid page cursor replayed with the opposite order value is rejected with 400 invalid\_cursor, while the same cursor under its original order still pages. (source: RS-6/order-mismatched-cursor-rejected)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
NOT-VERIFIED · 8.16-8 · Core line 2413 · RS-21/client-page-cursor-binds-grant-stream-fields-and-order@8.16-8  
  Core: Page cursor or \`changes\_since\` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.  
  Missing input: Requires a disposable stream with at least two records and two selectable fields.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.16-8 · Core line 2413 · RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order@8.16-8  
  Core: Page cursor or \`changes\_since\` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.  
  Missing input: Requires an owner token and a stream whose every record is declared in disposableOwnerRecords, with two selectable fields and enough records to page.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.16-8 · Core line 2413 · RS-21/owner-page-cursor-binds-exact-filter@8.16-8  
  Core: Page cursor or \`changes\_since\` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.  
  Missing input: Requires a fresh mutable recordOperatorFixture with an unfiltered owner query.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.16-8 · Core line 2413 · RS-21/sync-checkpoint-binds-grant-and-requested-fields@8.16-8  
  Core: Page cursor or \`changes\_since\` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.  
  Missing input: Requires a disposable stream with up to 100 records and two selectable fields.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.16-8 · Core line 2413 · RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order@8.16-8  
  Core: Page cursor or \`changes\_since\` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.  
  Missing input: Requires an owner token and a stream whose every record is declared in disposableOwnerRecords, with two selectable fields and enough records to page.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.16-8 · Core line 2413 · RS-21/owner-sync-checkpoint-binds-exact-filter@8.16-8  
  Core: Page cursor or \`changes\_since\` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.  
  Missing input: Requires a fresh mutable recordOperatorFixture with an unfiltered owner query.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.L2424a · Core line 2424 · RS-19/expired-grant-refused@8.L2424a  
  Core: Token is inactive because its grant has expired, and authenticated context establishes this cause.  
  A pass means every tested example passed.  
  Tested on  
    • RS-19/expired-grant-refused · Authentication error for a record list with an expired-grant bearer. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 401)  
  Evidence: Authentication error for a record list with an expired-grant bearer. (source: RS-19/expired-grant-refused)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 401. (source: Captured exchange)  
PASS · 8.L2425a · Core line 2425 · RS-19/revoked-grant-refused@8.L2425a  
  Core: Token is inactive because its grant has been revoked, and authenticated context establishes this cause.  
  A pass means every tested example passed.  
  Tested on  
    • RS-19/revoked-grant-refused · Authentication error for a record list after grant revocation. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 401, \#3 GET /v1/streams/\*/records → 200)  
  Evidence: Authentication error for a record list after grant revocation. (source: RS-19/revoked-grant-refused)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 401. (source: Captured exchange)  
PASS · 8.16-7 · Core line 2434 · RS-19/expired-grant-refused@8.16-7  
  Core: Every inactive access token produces HTTP 401 with \`WWW-Authenticate: Bearer error="invalid\_token"\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-19/expired-grant-refused · A token bound to an expired grant is refused with 401 and Bearer error=invalid\_token. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 401)  
  Evidence: A token bound to an expired grant is refused with 401 and Bearer \[redacted\] (source: RS-19/expired-grant-refused)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 401. (source: Captured exchange)  
PASS · 8.16-7 · Core line 2434 · RS-19/revoked-grant-refused@8.16-7  
  Core: Every inactive access token produces HTTP 401 with \`WWW-Authenticate: Bearer error="invalid\_token"\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-19/revoked-grant-refused · A token that read successfully is refused by the resource server after its grant is revoked, no later than the 60-second propagation ceiling. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 401, \#3 GET /v1/streams/\*/records → 200)  
  Evidence: A token that read successfully is refused by the resource server after its grant is revoked, no later than the 60-second propagation ceiling. (source: RS-19/revoked-grant-refused)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 401. (source: Captured exchange)  
PASS · 8.17-1 · Core line 2438 · 8.5-5/advertised-default-resolves-at-query-base@8.17-1  
  Core: An RS claiming conformance to this specification MUST support \`0.1\` at its advertised \`pdpp\_core\_query\_base\`.  
  Evidence: Protected resource metadata advertises the literal 0.1 HTTP contract, which is the default and can be selected at the advertised query base. (source: 8.5-5/advertised-default-resolves-at-query-base)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
PASS · 8.17-4 · Core line 2442 · RS-11/padded-version-keeps-identifier@8.17-4  
  Core: A receiver MUST compare identifiers exactly after HTTP field parsing has removed surrounding whitespace.  
  Evidence: A padded 0.1 header selects the same identifier as exact 0.1. (source: RS-11/padded-version-keeps-identifier)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
PASS · 8.17-5 · Core line 2442 · RS-11/alternate-identifiers-are-not-coerced@8.17-5  
  Core: A receiver MUST NOT parse the value as a number, a semantic-version range, or a date.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11/alternate-identifiers-are-not-coerced · Alternate identifiers never serve records under a different selected contract. (\#1 GET /v1/streams/\*/records → 400, \#2 GET /v1/streams/\*/records → 400, \#3 GET /v1/streams/\*/records → 400, \#4 GET /v1/streams/\*/records → 400)  
  Evidence: Alternate identifiers never serve records under a different selected contract. (source: RS-11/alternate-identifiers-are-not-coerced)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
NOT-VERIFIED · 8.17-9 · Core line 2482 · RS-11/alternate-identifiers-are-not-coerced@8.17-9  
  Core: It MUST NOT substitute another identifier or retry the operation internally under another contract.  
  Missing input: Observes refused or individually selected version identifiers. Trace the selected handler to rule out an internal retry under another contract.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.17-10 · Core line 2484 · RS-11/http-contract-confirmation-on-read@8.17-10  
  Core: When version validation finds an invalid field, the RS MUST reject the request with HTTP 400 and error code \`invalid\_request\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11/http-contract-confirmation-on-read · An absent or exact PDPP-Version selects 0.1 on a read, and a quoted identifier is rejected without selection. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 200, \#3 GET /v1/streams/\*/records → 400)  
  Evidence: An absent or exact PDPP-Version selects 0.1 on a read, and a quoted identifier is rejected without selection. (source: RS-11/http-contract-confirmation-on-read)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.17-10 · Core line 2484 · RS-11/exact-version-and-response-confirmation-variants@8.17-10  
  Core: When version validation finds an invalid field, the RS MUST reject the request with HTTP 400 and error code \`invalid\_request\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11/exact-version-and-response-confirmation-variants · Whitespace around 0.1 is allowed, invalid field syntax selects no version, and selected errors and HEAD responses confirm 0.1. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 400, \#3 GET /v1/streams/\*/records → 400, \#4 GET /v1/streams/\*/records → 400, \#5 GET /v1/streams/\*/records → 400, \#6 GET /v1/streams/\*/records → 400, \#7 GET /v1/streams/\*/records (query: \*) → 400, \#8 HEAD /v1/streams/\*/records → 200)  
  Evidence: Whitespace around 0.1 is allowed, invalid field syntax selects no version, and selected errors and HEAD responses confirm 0.1. (source: RS-11/exact-version-and-response-confirmation-variants)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.17-11 · Core line 2484 · RS-11/unsupported-version-rejected@8.17-11  
  Core: For a version-field error, the structured error's \`param\` MUST be \`PDPP-Version\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11/unsupported-version-rejected · An unsupported HTTP contract identifier returns 400 unsupported\_version without selecting a contract. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 400)  
  Evidence: An unsupported HTTP contract identifier returns 400 unsupported\_version without selecting a contract. (source: RS-11/unsupported-version-rejected)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.17-11 · Core line 2484 · RS-11/http-contract-confirmation-on-read@8.17-11  
  Core: For a version-field error, the structured error's \`param\` MUST be \`PDPP-Version\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11/http-contract-confirmation-on-read · An absent or exact PDPP-Version selects 0.1 on a read, and a quoted identifier is rejected without selection. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 200, \#3 GET /v1/streams/\*/records → 400)  
  Evidence: An absent or exact PDPP-Version selects 0.1 on a read, and a quoted identifier is rejected without selection. (source: RS-11/http-contract-confirmation-on-read)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.17-11 · Core line 2484 · RS-11/exact-version-and-response-confirmation-variants@8.17-11  
  Core: For a version-field error, the structured error's \`param\` MUST be \`PDPP-Version\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11/exact-version-and-response-confirmation-variants · Whitespace around 0.1 is allowed, invalid field syntax selects no version, and selected errors and HEAD responses confirm 0.1. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 400, \#3 GET /v1/streams/\*/records → 400, \#4 GET /v1/streams/\*/records → 400, \#5 GET /v1/streams/\*/records → 400, \#6 GET /v1/streams/\*/records → 400, \#7 GET /v1/streams/\*/records (query: \*) → 400, \#8 HEAD /v1/streams/\*/records → 200)  
  Evidence: Whitespace around 0.1 is allowed, invalid field syntax selects no version, and selected errors and HEAD responses confirm 0.1. (source: RS-11/exact-version-and-response-confirmation-variants)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
CASE PASS (record: NOT VERIFIED) · 8.17-12 · Core line 2486 · RS-11/selected-errors-and-head-confirm-contract@8.17-12  
  Core: After selecting a contract, the RS MUST include exactly one \`PDPP-Version\` response field containing the selected identifier on every response it generates for that operation, including errors, \`HEAD\` responses, and blob redirects.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11/selected-errors-and-head-confirm-contract · An error and a HEAD response under selected 0.1 confirm the contract. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records (query: \*) → 400, \#3 HEAD /v1/streams/\*/records → 200)  
  Evidence: An error and a HEAD response under selected 0.1 confirm the contract. (source: RS-11/selected-errors-and-head-confirm-contract)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
NOT-VERIFIED · 8.17-12 · Core line 2486 · RS-11/implicit-and-explicit-contract-preserve-granted-projection@8.17-12  
  Core: After selecting a contract, the RS MUST include exactly one \`PDPP-Version\` response field containing the selected identifier on every response it generates for that operation, including errors, \`HEAD\` responses, and blob redirects.  
  Missing input: Requires independent facts or captures from operatorHttpFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.17-13 · Core line 2486 · RS-11/unsupported-version-rejected@8.17-13  
  Core: When version validation fails without selecting a contract, the RS MUST omit that response field.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11/unsupported-version-rejected · An unsupported HTTP contract identifier returns 400 unsupported\_version without selecting a contract. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 400)  
  Evidence: An unsupported HTTP contract identifier returns 400 unsupported\_version without selecting a contract. (source: RS-11/unsupported-version-rejected)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.17-13 · Core line 2486 · RS-11/http-contract-confirmation-on-read@8.17-13  
  Core: When version validation fails without selecting a contract, the RS MUST omit that response field.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11/http-contract-confirmation-on-read · An absent or exact PDPP-Version selects 0.1 on a read, and a quoted identifier is rejected without selection. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 200, \#3 GET /v1/streams/\*/records → 400)  
  Evidence: An absent or exact PDPP-Version selects 0.1 on a read, and a quoted identifier is rejected without selection. (source: RS-11/http-contract-confirmation-on-read)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.17-13 · Core line 2486 · RS-11/exact-version-and-response-confirmation-variants@8.17-13  
  Core: When version validation fails without selecting a contract, the RS MUST omit that response field.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11/exact-version-and-response-confirmation-variants · Whitespace around 0.1 is allowed, invalid field syntax selects no version, and selected errors and HEAD responses confirm 0.1. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 400, \#3 GET /v1/streams/\*/records → 400, \#4 GET /v1/streams/\*/records → 400, \#5 GET /v1/streams/\*/records → 400, \#6 GET /v1/streams/\*/records → 400, \#7 GET /v1/streams/\*/records (query: \*) → 400, \#8 HEAD /v1/streams/\*/records → 200)  
  Evidence: Whitespace around 0.1 is allowed, invalid field syntax selects no version, and selected errors and HEAD responses confirm 0.1. (source: RS-11/exact-version-and-response-confirmation-variants)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
PASS · 8.17-14 · Core line 2486 · RS-11/unsupported-version-is-not-echoed@8.17-14  
  Core: It MUST NOT echo an unsupported requested identifier as though it had been selected.  
  A pass means every tested example passed.  
  Tested on  
    • RS-11/unsupported-version-is-not-echoed · An unsupported requested identifier is never echoed as selected. (\#1 GET /v1/streams/\*/records → 400)  
  Evidence: An unsupported requested identifier is never echoed as selected. (source: RS-11/unsupported-version-is-not-echoed)  
  Evidence: The case captured HTTP 400. (source: Captured exchange)  
NOT-VERIFIED · 8.17-17 · Core line 2490 · RS-11/implicit-and-explicit-contract-preserve-granted-projection@8.17-17  
  Core: An RS MUST apply the selected contract without widening or reinterpreting the resolved authorization context.  
  Missing input: Requires independent facts or captures from operatorHttpFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.17-17 · Core line 2490 · RS-11/recognized-retained-grant-schema-survives-current-declaration-change@8.17-17  
  Core: An RS MUST apply the selected contract without widening or reinterpreting the resolved authorization context.  
  Missing input: Requires independent facts or captures from operatorHttpFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.17-20 · Core line 2494 · RS-11/reusable-versioned-representations-vary-by-contract@8.17-20  
  Core: If a response is reusable by an HTTP cache and its representation depends on \`PDPP-Version\`, the RS MUST include \`PDPP-Version\` in \`Vary\`, or use \`Vary: \*\`.  
  Missing input: Requires independent facts or captures from operatorHttpFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.17-21 · Core line 2494 · RS-11/authorized-browser-preflight-and-read-permit-version@8.17-21  
  Core: A deployment supporting browser cross-origin clients MUST permit \`PDPP-Version\` on its authorized cross-origin Core requests and expose \`PDPP-Version\` to those clients, without broadening which origins or credentials it authorizes.  
  Missing input: Requires independent facts or captures from operatorHttpFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-18c · Core line 2597 · RS-18/loopback-signed-url-expires-by-cache-deadline@RS-18c  
  Core: Gives a redirect's signed URL an expiry no later than the positive-status cache expiry, or, when no result was cached, 60 seconds after the RS sent the introspection request that validated the token.  
  Missing input: A completed observation of RS-18c from RS-18/loopback-signed-url-expires-by-cache-deadline  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-18c · Core line 2597 · RS-18/loopback-signed-url-expires-by-introspection-deadline@RS-18c  
  Core: Gives a redirect's signed URL an expiry no later than the positive-status cache expiry, or, when no result was cached, 60 seconds after the RS sent the introspection request that validated the token.  
  Missing input: A completed observation of RS-18c from RS-18/loopback-signed-url-expires-by-introspection-deadline  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-18d · Core line 2597 · RS-18/loopback-signed-url-expires-by-token-deadline@RS-18d  
  Core: The expiry is also no later than the token or grant expiration when present.  
  Missing input: A completed observation of RS-18d from RS-18/loopback-signed-url-expires-by-token-deadline  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-18d · Core line 2597 · RS-18/loopback-signed-url-expires-by-grant-deadline@RS-18d  
  Core: The expiry is also no later than the token or grant expiration when present.  
  Missing input: A completed observation of RS-18d from RS-18/loopback-signed-url-expires-by-grant-deadline  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · RS-19-expired · Core line 2598 · RS-19/expired-grant-refused@RS-19-expired  
  Core: Returns 401 with \`WWW-Authenticate: Bearer error="invalid\_token"\` for every inactive access token. Uses the structured code \`grant\_expired\` or \`grant\_revoked\` only when authenticated context establishes that cause, otherwise \`authentication\_error\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-19/expired-grant-refused · Record list with an expired-grant bearer. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 401)  
  Evidence: Record list with an expired-grant bearer. (source: RS-19/expired-grant-refused)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 401. (source: Captured exchange)  
PASS · RS-19-revoked · Core line 2598 · RS-19/revoked-grant-refused@RS-19-revoked  
  Core: Returns 401 with \`WWW-Authenticate: Bearer error="invalid\_token"\` for every inactive access token. Uses the structured code \`grant\_expired\` or \`grant\_revoked\` only when authenticated context establishes that cause, otherwise \`authentication\_error\`.  
  A pass means every tested example passed.  
  Tested on  
    • RS-19/revoked-grant-refused · Record list with a previously working bearer after grant revocation. (\#1 GET /v1/streams/\*/records → 200, \#2 GET /v1/streams/\*/records → 401, \#3 GET /v1/streams/\*/records → 200)  
  Evidence: Record list with a previously working Bearer \[redacted\] grant revocation. (source: RS-19/revoked-grant-refused)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Evidence: The case captured HTTP 401. (source: Captured exchange)  
NOT-VERIFIED · RS-23c · Core line 2602 · RS-23/redacted-reference-redelivered-after-target-deletion@RS-23c  
  Core: In the next session, returns each referring record that the previous session served with a reference redacted after a target deletion, as Section 4 requires.  
  Missing input: A completed observation of RS-23c from RS-23/redacted-reference-redelivered-after-target-deletion  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-25a · Core line 2604 · RS-25/freshness-page-membership-matches-frozen-grant@RS-25a  
  Core: When it attaches \`freshness\`, lists exactly one entry for each instance that the query context authorizes for the stream, whatever the page contains.  
  Missing input: A completed observation of RS-25a from RS-25/freshness-page-membership-matches-frozen-grant  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-25d · Core line 2604 · RS-25/freshness-snapshot-survives-collection-between-sync-pages@RS-25d  
  Core: Takes a snapshot of the array on the first page of a \`changes\_since\` session and repeats that exact snapshot on every later page.  
  Missing input: A completed observation of RS-25d from RS-25/freshness-snapshot-survives-collection-between-sync-pages  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · RS-26b · Core line 2605 · RS-26/refuses-projection-whose-meaning-needs-withheld-unit@RS-26b  
  Core: Refuses a read it cannot serve that way with 403 \`disclosure\_unavailable\`.  
  Missing input: A completed observation of RS-26b from RS-26/refuses-projection-whose-meaning-needs-withheld-unit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · O6-1 · Core line 2703 · RS-2/O6-fresh-owner-grant-uses-own-recipient@O6-1  
  Core: The rule does not reject the read merely because another client previously read the data.  
  Missing input: A completed observation of O6-1 from RS-2/O6-fresh-owner-grant-uses-own-recipient  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · O6-2 · Core line 2703 · RS-2/O6-fresh-owner-grant-uses-own-recipient@O6-2  
  Core: The RS never accepts client A's transferred token as B's grant.  
  Missing input: A completed observation of O6-2 from RS-2/O6-fresh-owner-grant-uses-own-recipient  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT VERIFIED · 6.9-6-rs · Core line 1164 · signed-statement  
  Core: An operator of an AS or RS MUST NOT use owner data that it holds in that role for AI training, except under a training grant issued to it as a client.  
  Missing input (the target must supply): Signed statement for 6.9-6-rs  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 8.0-1 · Core line 1951 · signed-statement  
  Core: A conformant resource server MUST implement this interface for cross-deployment interoperability.  
  Missing input (the target must supply): Signed statement for 8.0-1  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 8.2-1 · Core line 1975 · signed-statement  
  Core: A PDPP data grant MUST NOT authorize those actions.  
  Missing input (the target must supply): Signed statement for 8.2-1  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · RS-29b · Core line 2608 · signed-statement  
  Core: Its operator does not use owner data it holds in the RS role for AI training, except under a training grant issued to it as a client.  
  Missing input (the target must supply): Signed statement for RS-29b  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  

authorization-server: pass 95, scoped pass 0, fail 31, not applicable 21, not verified 566, not tested 2, other party 1, attested 0  
NOT-VERIFIED · 6.R1041-1 · Core line 1041 · 6.R1041-1/authorization-family-public-client-discovery-matches-registration-inventory  
  Core: The user grant remains the authorization boundary, and the field MUST NOT contain secrets, access tokens, owner-scoped clients, dynamically registered clients, or private registration state.  
  Missing input: An independently classified client registration inventory with synthetic private values  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · AS-1 · Core line 2514 · AS-1/authorization-family-rar-envelope@AS-1  
  Core: Accepts selection requests using the RFC 9396 \`authorization\_details\` envelope with \`type: "https://pdpp.dev/data-access"\`.  
  Evidence: The valid controls were accepted and the selected invalid requests were refused. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 8.4-3 · Core line 2022 · AS-1/authorization-family-rar-envelope@8.4-3  
  Core: Unknown detail types MUST be rejected.  
  Evidence: The valid controls were accepted and the selected invalid requests were refused. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
FAIL · AS-2a · Core line 2515 · AS-2a/authorization-family-public-capabilities@AS-2a  
  Core: Validates public request structure and owner-independent capabilities, rejecting public invalidity with \`invalid\_authorization\_details\`.  
  Detail: A valid control was refused or a selected invalid request was not classified as public invalidity.  
  Evidence: A valid control was refused or a selected invalid request was not classified as public invalidity. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · AS-2b · Core line 2515 · AS-2a/authorization-family-public-capabilities@AS-2b  
  Core: Resolves selections against one retained SourceDeclaration snapshot.  
  Missing input: Observation of AS-2b: Adapter evidence correlating the resolution and the grant to the same retained SourceDeclaration snapshot (Core 2515).  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-2c · Core line 2515 · AS-2a/authorization-family-public-capabilities@AS-2c  
  Core: Treats an otherwise valid selection that is infeasible under privately accepted capabilities as owner-dependent eligibility, only within authenticated review.  
  Missing input: Observation of AS-2c: A private-capability fixture: an owner-accepted capability the public declaration lacks, with a valid request that only that capability makes feasible.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-2d · Core line 2515 · AS-2a/authorization-family-public-capabilities@AS-2d  
  Core: There, omits an optional unapproved stream or refuses under the required-stream/minimum rules with indistinguishable \`access\_denied\`, without client-visible private diagnostics, as \[Authorization privacy boundary\](\#authorization-privacy) requires.  
  Missing input: Observation of AS-2d: The private-capability fixture of AS-2c and an authenticated owner review of its request, with an optional unapproved stream omitted or a required-stream failure ending in access\_denied.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-5a · Core line 2518 · AS-5a/authorization-family-one-selection-form@AS-5a  
  Core: Produces a binding-neutral Source validation failure when a Core \`data-access\` detail contains both or neither of \`streams\` and \`selection\_preset\`.  
  Missing input: Observation of AS-5a: A binding-neutral Source validation capture for a request with both selection forms and one with neither (Core 2518); the OAuth mapping alone does not identify the Source verdict.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · AS-5b · Core line 2518 · AS-5a/authorization-family-one-selection-form@AS-5b  
  Core: The OAuth/RAR binding maps it to RFC 9396 \`invalid\_authorization\_details\`.  
  Evidence: The valid controls were accepted and the selected invalid requests were refused. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · AS-5c · Core line 2518 · AS-5a/authorization-family-one-selection-form@AS-5c  
  Core: Rejects a request in which any authorization-details object has an unsupported type or is invalid under its type's definition (Section 6).  
  Evidence: The valid controls were accepted and the selected invalid requests were refused. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 6.R1206-1 · Core line 1206 · 6.R1206-1/authorization-family-stream-request-shape@6.R1206-1  
  Core: A wildcard entry MUST be the only entry in \`streams\`.  
  Evidence: The valid controls were accepted and the selected invalid requests were refused. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 6.R1206-2 · Core line 1206 · 6.R1206-1/authorization-family-stream-request-shape@6.R1206-2  
  Core: Otherwise stream names MUST be unique within the request.  
  Evidence: The valid controls were accepted and the selected invalid requests were refused. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 6.R1210-1 · Core line 1210 · 6.R1206-1/authorization-family-stream-request-shape@6.R1210-1  
  Core: Defaults: Each stream request, including each stream in a selection preset, MUST carry either \`fields\` or \`view\`.  
  Evidence: The valid controls were accepted and the selected invalid requests were refused. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 6.R1187-1 · Core line 1187 · 6.R1206-1/authorization-family-stream-request-shape@6.R1187-1  
  Core: Mutually exclusive with \`fields\` in a request; both MUST NOT be present simultaneously.  
  Evidence: The valid controls were accepted and the selected invalid requests were refused. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · AS-6a · Core line 2519 · AS-6a/authorization-family-extension-purpose@AS-6a  
  Core: MUST NOT reject a complete detail solely because its \`purpose\_code\` is not in Appendix A.  
  Evidence: The sampled purpose outside Appendix A was accepted with its description. (source: Authorization request for a purpose outside Appendix A)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
PASS · AS-6b · Core line 2519 · AS-6a/authorization-family-extension-purpose@AS-6b  
  Core: Rejects a detail with a code outside Appendix A that lacks a non-empty \`purpose\_description\`, and displays that description.  
  Evidence: Omitted and blank descriptions were refused. (source: Authorization requests that omit or blank the description)  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
PASS · 6.R1090-4 · Core line 1090 · AS-6a/authorization-family-extension-purpose@6.R1090-4  
  Core: The AS MUST support syntactically valid absolute-URI purpose codes, including codes outside Appendix A, subject to the detail-validation requirements below and local policy.  
  Evidence: The sampled purpose outside Appendix A was accepted with its description. (source: Authorization request for a purpose outside Appendix A)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
PASS · 6.R1090-5a · Core line 1090 · AS-6a/authorization-family-extension-purpose@6.R1090-5a  
  Core: The AS MUST reject a detail whose code is outside Appendix A and that lacks a non-empty \`purpose\_description\`, with \`invalid\_authorization\_details\` in the OAuth/RAR binding, and MUST display that description.  
  Evidence: Omitted and blank descriptions were refused. (source: Authorization requests that omit or blank the description)  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
PASS · 6.R1090-5b · Core line 1090 · AS-6a/authorization-family-extension-purpose@6.R1090-5b  
  Core: The AS MUST reject a detail whose code is outside Appendix A and that lacks a non-empty \`purpose\_description\`, with \`invalid\_authorization\_details\` in the OAuth/RAR binding, and MUST display that description.  
  Evidence: Omitted and blank descriptions were refused. (source: Authorization requests that omit or blank the description)  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
PASS · 6.R1090-6 · Core line 1090 · AS-6a/authorization-family-extension-purpose@6.R1090-6  
  Core: It MUST NOT reject a complete detail solely because its purpose code is unrecognized.  
  Evidence: The sampled purpose outside Appendix A was accepted with its description. (source: Authorization request for a purpose outside Appendix A)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
PASS · 6.R1091-2 · Core line 1091 · AS-6a/authorization-family-extension-purpose@6.R1091-2  
  Core: When present, the AS MUST display it.  
  Evidence: The owner review displayed the purpose description the complete request carried. (source: Final owner review of the purpose description)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
PASS · SA-1 · Core line 3223 · AS-6a/authorization-family-extension-purpose@SA-1  
  Core: Implementations MUST treat unrecognized purpose URIs as opaque identifiers and MUST NOT reject a complete detail solely because its purpose code is unrecognized.  
  Evidence: The sampled purpose outside Appendix A was accepted with its description. (source: Authorization request for a purpose outside Appendix A)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
PASS · SA-1b · Core line 3223 · AS-6a/authorization-family-extension-purpose@SA-1b  
  Core: Implementations MUST treat unrecognized purpose URIs as opaque identifiers and MUST NOT reject a complete detail solely because its purpose code is unrecognized.  
  Evidence: The sampled purpose outside Appendix A was accepted with its description. (source: Authorization request for a purpose outside Appendix A)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
PASS · AS-14a · Core line 2527 · AS-14a/authorization-family-closed-processing-permissions@AS-14a  
  Core: Rejects a detail whose \`processing\_permissions\` is malformed or contains a duplicate, unknown, or unsupported value, with \`invalid\_authorization\_details\`, and never ignores, substitutes, or narrows such a value or issues an ordinary grant in its place.  
  Evidence: The ordinary control passes, and the sampled unsupported and malformed requests are refused. (source: RFC 8414 metadata and pushed requests)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · AS-14b · Core line 2527 · AS-14a/authorization-family-closed-processing-permissions@AS-14b  
  Core: Advertises in \`pdpp\_processing\_permissions\_supported\`, and grants, only permissions whose complete defining contract it implements.  
  Evidence: No permissions advertised. (source: RFC 8414 processing-permission advertisement)  
PASS · AS-14c · Core line 2527 · AS-14a/authorization-family-closed-processing-permissions@AS-14c  
  Core: Treats \`https://pdpp.dev/processing/ai\_training\` as unsupported until the PDPP AI Training Profile is published and its registration is approved, and afterwards supports it only by conforming to that profile.  
  Evidence: The ordinary control passes, and the sampled unsupported and malformed requests are refused. (source: RFC 8414 metadata and pushed requests)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 6.8-1 · Core line 1126 · AS-14a/authorization-family-closed-processing-permissions@6.8-1  
  Core: Closed issuance. The AS MUST reject a detail whose \`processing\_permissions\` is not an array of absolute URIs, or contains a duplicate, unknown, or unsupported value.  
  Evidence: The ordinary control was accepted, and each malformed, duplicate, unknown or unsupported permission detail was rejected. (source: Malformed, duplicate, unknown and unsupported processing-permission probes)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 6.8-2 · Core line 1126 · AS-14a/authorization-family-closed-processing-permissions@6.8-2  
  Core: The AS MUST NOT ignore, substitute, or narrow such a value, and MUST NOT issue an ordinary grant in place of the detail.  
  Evidence: No malformed or unsupported permission detail was accepted, so none was ignored, substituted or narrowed. (source: Unsupported processing-permission probes, as accepted pushed requests)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · AS-36a · Core line 2552 · AS-14a/authorization-family-closed-processing-permissions@AS-36a  
  Core: For a detail that carries a processing permission, requires a distinct affirmative owner selection, never preselects it, and never makes another detail depend on it.  
  Core condition (line 2552): For a detail that carries a processing permission  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · AS-36b · Core line 2552 · AS-14a/authorization-family-closed-processing-permissions@AS-36b  
  Core: Renders each permission as a labeled term distinct from the purpose.  
  Core condition (line 2552): A detail carries a processing permission  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · AS-36c · Core line 2552 · AS-14a/authorization-family-closed-processing-permissions@AS-36c  
  Core: Requires a non-empty \`purpose\_description\` on an AI training detail.  
  Core condition (line 2552): A detail carries an AI training permission  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · AS-36e · Core line 2552 · AS-14a/authorization-family-closed-processing-permissions@AS-36e  
  Core: Binds that set into final owner review, the review revision, retained consent evidence, the grant, token results, and introspection, and requires a new review when the set changes after review.  
  Core condition (line 2552): A detail carries a processing permission  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · AS-36f · Core line 2552 · AS-14a/authorization-family-closed-processing-permissions@AS-36f  
  Core: Includes a reviewed \`expires\_at\` in every training grant.  
  Core condition (line 2552): A grant carries an AI training permission  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · AS-36g · Core line 2552 · AS-14a/authorization-family-closed-processing-permissions@AS-36g  
  Core: On the approval surface for an AI training detail, makes the statements and avoids the claims that \[AI training consent\](\#ai-training-consent) lists.  
  Core condition (line 2552): An AI training detail is on the approval surface  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · AS-37a · Core line 2553 · AS-14a/authorization-family-closed-processing-permissions@AS-37a  
  Core: When it supports a processing permission, keeps read access and processing authority distinct as \[Read access and processing authority\](\#processing-authority) defines.  
  Core condition (line 2553): When it supports a processing permission  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · AS-37e · Core line 2553 · AS-14a/authorization-family-closed-processing-permissions@AS-37e  
  Core: Does not treat read-window closure, access-token expiry, or refresh-token replay detection alone as ending processing authority or prohibiting its renewal.  
  Core condition (line 2553): The AS supports a processing permission  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · 6.8-22-mn · Core line 1154 · AS-14a/authorization-family-closed-processing-permissions@6.8-22-mn  
  Core: The owner MUST be able to approve every other detail while declining it, and the AS MUST NOT make approval of another detail depend on it.  
  Core condition (line 1154): a processing permission in its own detail  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · 7-1650-0 · Core line 1650 · AS-14a/authorization-family-closed-processing-permissions@7-1650-0  
  Core: Processing authority. From an instruction's effective time, when it covers data that a grant of the same client carrying a processing permission also covers, the AS MUST issue no further processing authority for that data (\[Read access and processing authority\](\#processing-authority)).  
  Core condition (line 1650): An erasure instruction has reached its effective time and covers data that a processing-permission grant of the same client also covers.  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · 6.R1289-1 · Core line 1289 · AS-14a/authorization-family-closed-processing-permissions@6.R1289-1  
  Core: for a grant that carries a processing permission, that the client may keep that data but has no ordinary surviving use of it. Continued processing is limited to already-issued processing authority within the defining profile's cessation bound and any earlier applicable deadline;  
  Core condition (line 1289): The grant carries a processing permission.  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-APPLICABLE · 6.R1296-1 · Core line 1296 · AS-14a/authorization-family-closed-processing-permissions@6.R1296-1  
  Core: that, for a grant that carries a processing permission, the AS's silence lets the client keep the data but never extends processing authority or permits ordinary use;  
  Core condition (line 1296): The grant carries a processing permission.  
  Evidence: No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: {"issuer":"&lt;string&gt;","authorization\_endpoint":"\[redacted\]","token\_endpoint":"\[redacted\]","revocation\_endpoint":"&lt;string&gt;","pdpp\_grant\_lifecycle\_endpoint":"&lt;string&gt;","pdpp\_processing\_permissions\_supported":\[\],"&lt;fields&gt;":\["&lt;string&gt;",\["&lt;string&gt;","&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;","&lt;string&gt;"\],\["&lt;string&gt;"\],\["&lt;string&gt;"\]\]} (source: AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
FAIL · AS-27b · Core line 2543 · AS-27b/authorization-family-typed-time-bounds@AS-27b  
  Core: Rejects a \`time\_range\` with no bound, a bound whose type does not match the field's format, an invalid bound, or a \`since\` not before \`until\`; the OAuth/RAR binding returns \`invalid\_authorization\_details\`.  
  Detail: A valid control was refused or a selected invalid request was not classified as public invalidity.  
  Evidence: A valid control was refused or a selected invalid request was not classified as public invalidity. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · 6.11-16 · Core line 1202 · AS-27b/authorization-family-typed-time-bounds@6.11-16  
  Core: A \`time\_range\` MUST contain \`since\`, \`until\`, or both.  
  Evidence: The valid controls were accepted and the selected invalid requests were refused. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
FAIL · 6.11-17 · Core line 1202 · AS-27b/authorization-family-typed-time-bounds@6.11-17  
  Core: The AS MUST reject a \`time\_range\` with no bound, a bound of the wrong type, a bound that is not valid under \[Time constraint semantics\](\#time-constraint-semantics), or a \`since\` that is not before \`until\`.  
  Detail: A valid control was refused or a selected invalid request was not classified as public invalidity.  
  Evidence: A valid control was refused or a selected invalid request was not classified as public invalidity. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · 6.R1202-1 · Core line 1202 · AS-27b/authorization-family-typed-time-bounds@6.R1202-1  
  Core: Time range bounds: Each bound MUST have the type of the stream's \`consent\_time\_field\`: a \`full-date\` for a \`date\` field, and a \`date-time\` for a \`date-time\` field.  
  Detail: A valid control was refused or a selected invalid request was not classified as public invalidity.  
  Evidence: A valid control was refused or a selected invalid request was not classified as public invalidity. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · 6.11-14 · Core line 1200 · AS-27b/authorization-family-typed-time-bounds@6.11-14  
  Core: The authorization server MUST reject selection requests that specify \`time\_range\` on a stream without that field.  
  Detail: A valid control was refused or a selected invalid request was not classified as public invalidity.  
  Evidence: A valid control was refused or a selected invalid request was not classified as public invalidity. (source: Matched authorization request decisions)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 5.3-7 · Core line 792 · 5.3-7/authorization-family-unsupported-selection-parameter  
  Core: The AS MUST reject grants that request \`time\_range\` on a stream without a \`consent\_time\_field\`, or that request an unsupported selection parameter.  
  Missing input: Source declaration control for a stream whose selection supports only fields  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · AS-27f · Core line 2543 · AS-27f/authorization-family-time-constraint-type-follows-field-format@AS-27f  
  Core: Sets \`time\_constraint.type\` from the field's format in the retained declaration.  
  Evidence: Each issued time\_constraint names its declared field and takes its type from that field's format. (source: Time-bounded grants over a date field and a date-time field)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
PASS · AS-27e · Core line 2543 · AS-27f/authorization-family-time-constraint-type-follows-field-format@AS-27e  
  Core: Never converts or rounds a bound.  
  Evidence: Each issued bound is the bound the client sent, with its zone and fractional digits unchanged. (source: Time-bounded grants over a date field and a date-time field)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
PASS · 7-1402-4 · Core line 1402 · AS-27f/authorization-family-time-constraint-type-follows-field-format@7-1402-4  
  Core: Frozen \`{ field, type, since?, until? }\` resolved from the retained declaration.  
  Evidence: Each issued time\_constraint is the frozen { field, type, since, until } of its declared time field. (source: Time-bounded grants over a date field and a date-time field)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
PASS · 7-1402-5 · Core line 1402 · AS-27f/authorization-family-time-constraint-type-follows-field-format@7-1402-5  
  Core: \`field\` and \`type\` are required and at least one bound is present.  
  Evidence: Each issued time\_constraint names a field and a type, and carries at least one bound. (source: Time-bounded grants over a date field and a date-time field)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
PASS · 7-1402-6 · Core line 1402 · AS-27f/authorization-family-time-constraint-type-follows-field-format@7-1402-6  
  Core: \`type\` is \`date\` or \`date-time\`; the AS sets it at issuance from the field's format in the retained declaration.  
  Evidence: Each issued time\_constraint takes its type from the format of its declared field. (source: Time-bounded grants over a date field and a date-time field)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
PASS · 7-1402-7 · Core line 1402 · AS-27f/authorization-family-time-constraint-type-follows-field-format@7-1402-7  
  Core: Each bound has that type.  
  Evidence: Each issued bound has the type of its time\_constraint. (source: Time-bounded grants over a date field and a date-time field)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
PASS · 6.R1202-5 · Core line 1202 · AS-27f/authorization-family-time-constraint-type-follows-field-format@6.R1202-5  
  Core: The AS MUST NOT convert or round a bound.  
  Evidence: Each issued bound is the bound the client sent, with its zone and fractional digits unchanged. (source: Time-bounded grants over a date field and a date-time field)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
PASS · 6.R1262-4 · Core line 1262 · AS-27f/authorization-family-time-constraint-type-follows-field-format@6.R1262-4  
  Core: The AS MUST NOT convert or round a bound.  
  Evidence: Each issued bound is the bound the client sent, with its zone and fractional digits unchanged. (source: Time-bounded grants over a date field and a date-time field)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
FAIL · AS-33 · Core line 2549 · AS-33/authorization-family-detail-metadata@AS-33  
  Core: Advertises \`https://pdpp.dev/data-access\` and \`https://pdpp.dev/grant-lifecycle\` in \`authorization\_details\_types\_supported\` and rejects unknown detail types, and a detail that carries a member it does not define.  
  Detail: The advertised Core types or the corresponding request validation did not match.  
  Evidence: The advertised Core types or the corresponding request validation did not match. (source: RFC 8414 metadata and authorization requests)  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · 8.4-1 · Core line 2022 · AS-33/authorization-family-detail-metadata@8.4-1  
  Core: An AS MUST advertise \`https://pdpp.dev/data-access\` in \`authorization\_details\_types\_supported\` in its OAuth authorization-server metadata.  
  Evidence: The metadata advertises the data-access type in authorization\_details\_types\_supported. (source: RFC 8414 metadata)  
FAIL · 7.22-1 · Core line 1804 · AS-33/authorization-family-detail-metadata@7.22-1  
  Core: Every AS MUST support this type and advertise it in \`authorization\_details\_types\_supported\`.  
  Detail: The grant-lifecycle type was not advertised, or a recovery request of that type was refused.  
  Evidence: The grant-lifecycle type was not advertised, or a recovery request of that type was refused. (source: RFC 8414 metadata and authorization requests)  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · 6.9-7 · Core line 1166 · AS-33/authorization-family-detail-metadata@6.9-7  
  Core: Every AS MUST treat it as unsupported: it MUST NOT advertise it and MUST reject a request that carries it.  
  Evidence: The advertisement omits the reserved AI-training identifier, and a request carrying it is refused beside an accepted control. (source: RFC 8414 metadata and pushed requests)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 6.9-7-mn · Core line 1166 · AS-33/authorization-family-detail-metadata@6.9-7-mn  
  Core: Every AS MUST treat it as unsupported: it MUST NOT advertise it and MUST reject a request that carries it.  
  Evidence: The advertisement omits the reserved AI-training identifier, and a request carrying it is refused beside an accepted control. (source: RFC 8414 metadata and pushed requests)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 7-1692-0 · Core line 1692 · AS-33/authorization-family-detail-metadata@7-1692-0  
  Core: Discovery. In the OAuth binding, the AS MUST advertise the operation as \`pdpp\_grant\_lifecycle\_endpoint\` in its RFC 8414 metadata.  
  Evidence: The metadata advertises pdpp\_grant\_lifecycle\_endpoint as a URL. (source: RFC 8414 metadata)  
PASS · O7-2 · Core line 2704 · AS-33/authorization-family-detail-metadata@O7-2  
  Core: Discovery does not advertise the unsupported value.  
  Evidence: Every processing permission the metadata advertises is accepted in a pushed request, and none is reserved. (source: RFC 8414 metadata and pushed requests)  
PASS · O7-1 · Core line 2704 · AS-33/authorization-family-detail-metadata@O7-1  
  Core: The AS returns \`invalid\_authorization\_details\` and issues no replacement ordinary grant.  
  Evidence: The unsupported release permission was refused with invalid\_authorization\_details and no grant. (source: OAuth pushed authorization request endpoint (POST))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 6.6-6 · Core line 1099 · 6.6-6/authorization-family-closed-detail-members@6.6-6  
  Core: The AS MUST NOT ignore the member.  
  Evidence: Accepted 1 valid selections and classified 1 invalid selections. (source: OAuth authorization requests)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 6.6-5 · Core line 1099 · 6.6-6/authorization-family-closed-detail-members@6.6-5  
  Core: Unknown members. As RFC 9396 Section 5 requires, the AS MUST reject a detail that carries a member that neither Core nor a profile the AS supports defines for that detail type.  
  Evidence: Accepted 1 valid selections and classified 1 invalid selections. (source: OAuth authorization requests)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 6.11-4 · Core line 1188 · 6.11-4/authorization-family-sole-field-wildcard  
  Core: \`\["\*"\]\` requests all permitted fields; \`\*\` MUST then be the only element.  
  Evidence: Accepted 1 valid selections and classified 2 invalid selections. (source: OAuth authorization requests)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 6.11-5 · Core line 1190 · 6.11-5/authorization-family-resource-single-instance  
  Core: The AS MUST reject a request that has \`resources\` and more than one \`instance\_ids\` entry for the stream; the OAuth/RAR binding returns RFC 9396 \`invalid\_authorization\_details\`.  
  Evidence: Accepted 1 valid selections and classified 1 invalid selections. (source: OAuth authorization requests)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-VERIFIED · AS-7a · Core line 2520 · AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7a  
  Core: Renders requester identity metadata, declaration-authored data descriptions, structured policy declarations, and client-authored claims as semantically distinct categories during consent.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-7b · Core line 2520 · AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7b  
  Core: MUST attribute \`client\_claims\` to the client and MUST NOT present them as protocol-enforced terms.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-7b-mn · Core line 2520 · AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7b-mn  
  Core: MUST attribute \`client\_claims\` to the client and MUST NOT present them as protocol-enforced terms.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-7c · Core line 2520 · AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7c  
  Core: If \`client\_claims\` are rendered during final review, binds the normalized exact claims into the immutable final approval artifact and review revision, and preserves that binding in retained consent evidence, without adding them to the resolved grant or RS enforcement.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-7d · Core line 2520 · AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7d  
  Core: Records in the issued grant's \`client.client\_display\` the exact \`policy\_uri\` and \`tos\_uri\` it presented during consent, and omits any it did not present.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1030-1 · Core line 1030 · AS-7a/authorization-family-attributed-claims-and-requester-display@6.R1030-1  
  Core: If the resolved metadata contains a display name, the AS MUST display it to the user during consent.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1030-2 · Core line 1030 · AS-7a/authorization-family-attributed-claims-and-requester-display@6.R1030-2  
  Core: If no display name is available, the AS MUST display \`client\_id\` as the requester identity.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1051-1 · Core line 1051 · AS-7a/authorization-family-attributed-claims-and-requester-display@6.R1051-1  
  Core: The AS MUST render \`client\_claims\` content separately from protocol-enforced grant terms and MUST attribute it to the client (e.g., "\[client name\] says:").  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1051-2 · Core line 1051 · AS-7a/authorization-family-attributed-claims-and-requester-display@6.R1051-2  
  Core: The AS MUST NOT render client claims in the same visual register as protocol-enforced grant terms, structured policy declarations, or declaration-authored data descriptions.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1069-1 · Core line 1069 · AS-7a/authorization-family-attributed-claims-and-requester-display@6.R1069-1  
  Core: A conformant AS MUST preserve the distinction between protocol-enforced terms, structured policy declarations, declaration-authored data descriptions, and client-authored claims.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1069-2 · Core line 1069 · AS-7a/authorization-family-attributed-claims-and-requester-display@6.R1069-2  
  Core: It MUST NOT flatten these categories into a single undifferentiated consent surface.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1053-2 · Core line 1053 · AS-7a/authorization-family-attributed-claims-and-requester-display@6.R1053-2  
  Core: Retained consent evidence MUST preserve that binding.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-9 · Core line 1411 · AS-7a/authorization-family-attributed-claims-and-requester-display@7.2-9  
  Core: The client identity it includes MUST cover the client display metadata actually rendered on the final review surface.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1029-1 · Core line 1029 · AS-7a/authorization-family-attributed-claims-and-requester-display@6.R1029-1  
  Core: The AS MUST resolve requester identity metadata from the best available source.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1034-2 · Core line 1034 · AS-7a/authorization-family-attributed-claims-and-requester-display@6.R1034-2  
  Core: It MUST NOT fetch and render a client-supplied remote logo in the consent UI unless the client is verified or the asset has been proxied, cached, and approved under local policy.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1053-1 · Core line 1053 · AS-7a/authorization-family-attributed-claims-and-requester-display@6.R1053-1  
  Core: If rendered on the final owner review surface, \`client\_claims\` MUST be normalized and bound exactly, with client attribution, into the immutable final approval artifact and review revision.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-10 · Core line 1411 · AS-7a/authorization-family-attributed-claims-and-requester-display@7.2-10  
  Core: If \`client\_claims\` are rendered during final review, the final approval artifact and review revision MUST also bind the normalized exact claims with client attribution.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1379-5 · Core line 1379 · AS-7a/authorization-family-attributed-claims-and-requester-display@7-1379-5  
  Core: \`client\_display\`, when retained, contains requester metadata presented during consent.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1379-7 · Core line 1379 · AS-7a/authorization-family-attributed-claims-and-requester-display@7-1379-7  
  Core: A displayed \`policy\_uri\` or \`tos\_uri\` is retained as its exact URI target.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-34a · Core line 2550 · AS-34a/authorization-family-localized-display-binding@AS-34a  
  Core: Chooses one version of each language-map display value it renders by the procedure in \[Display language\](\#display-language).  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-34b · Core line 2550 · AS-34a/authorization-family-localized-display-binding@AS-34b  
  Core: Does not reject a request solely because a requested language is unsupported.  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-34c · Core line 2550 · AS-34a/authorization-family-localized-display-binding@AS-34c  
  Core: Binds the identity, exact string, and any chosen language tag of each declaration display value shown on final review into the final approval artifact, the review revision or digest, and retained consent evidence.  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-34d · Core line 2550 · AS-34a/authorization-family-localized-display-binding@AS-34d  
  Core: Records display text from an earlier consent step as Section 7 requires.  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1077-1 · Core line 1077 · AS-34a/authorization-family-localized-display-binding@6.R1077-1  
  Core: For each language map it renders (see \[Display text languages\](\#display-text-languages)), the AS MUST choose one version:  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1079-1 · Core line 1079 · AS-34a/authorization-family-localized-display-binding@6.R1079-1  
  Core: Form a language priority list. A language preference the owner set at the AS comes first, when one exists. The parseable \`ui\_locales\` tags come next, in request order. The list contains nothing else.  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1081-1 · Core line 1081 · AS-34a/authorization-family-localized-display-binding@6.R1081-1  
  Core: If no key matches, or the list is empty, use the version whose key matches \`display.default\_language\` without regard to case.  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1080-1 · Core line 1080 · AS-34a/authorization-family-localized-display-binding@6.R1080-1  
  Core: Apply the RFC 4647 Section 3.4 Lookup scheme to that list over the map's keys. Lookup shortens each tag from the end until a key matches, so \`es-MX\` matches an \`es\` key.  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-12 · Core line 1411 · AS-34a/authorization-family-localized-display-binding@7.2-12  
  Core: For a value chosen from a language map, they MUST bind the chosen language tag, not the whole map (see \[Display language\](\#display-language)).  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-45 · Core line 2561 · AS-45/authorization-family-post-ending-disclosure@AS-45  
  Core: Shows in final owner review what happens to held data after the grant ends, as \[Recipient commitments and approval\](\#recipient-commitments) defines.  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1286-1 · Core line 1286 · AS-45/authorization-family-post-ending-disclosure@6.R1286-1  
  Core: Final owner review MUST also show what happens to held data after the grant ends, as \[Held data after a grant ends\](\#held-data) defines:  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1288-1 · Core line 1288 · AS-45/authorization-family-post-ending-disclosure@6.R1288-1  
  Core: for a grant without a processing permission, that the client may keep using the data it received for the approved purpose, unless the owner asks for deletion;  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1290-1 · Core line 1290 · AS-45/authorization-family-post-ending-disclosure@6.R1290-1  
  Core: the retention limit, or, when the grant has no \`retention\`, that there is no stated limit and the client may keep the data until it receives a deletion request;  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1291-1 · Core line 1291 · AS-45/authorization-family-post-ending-disclosure@6.R1291-1  
  Core: that the owner can ask for deletion at any time while the client may hold the data;  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1292-1 · Core line 1292 · AS-45/authorization-family-post-ending-disclosure@6.R1292-1  
  Core: that the client learns of a deletion request made at the AS only when it next obtains an answer from the AS. The client attempts one at least once a day while it runs, retrying hourly after a failed attempt and at least daily during a long outage (\[Positive assessment and reconciliation\](\#reconciliation));  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1293-1 · Core line 1293 · AS-45/authorization-family-post-ending-disclosure@6.R1293-1  
  Core: that an attempt is not an answer, and that there is no maximum delivery delay;  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1294-1 · Core line 1294 · AS-45/authorization-family-post-ending-disclosure@6.R1294-1  
  Core: that a client that is not running does not check, and learns of a deletion request only when it next runs and checks;  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1295-1 · Core line 1295 · AS-45/authorization-family-post-ending-disclosure@6.R1295-1  
  Core: that, if the AS stops answering for good, the client of a grant without a processing permission may keep and use the data for the approved purpose indefinitely when the grant states no retention limit;  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1297-1 · Core line 1297 · AS-45/authorization-family-post-ending-disclosure@6.R1297-1  
  Core: that a deletion covers all data the client received under the grant, its derivatives, and copies held by processors and in backups, subject to the exclusions and legal-retention exception in \[Erasure\](\#erasure);  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1298-1 · Core line 1298 · AS-45/authorization-family-post-ending-disclosure@6.R1298-1  
  Core: that the client's stated retention limit, if any, bounds this, and that the owner can decline a grant that states none;  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1299-1 · Core line 1299 · AS-45/authorization-family-post-ending-disclosure@6.R1299-1  
  Core: that, if the client offers deletion, choosing it inside the client binds the client at once as an instruction, but is not instant physical deletion.  
  Missing input: Captured rendered owner disclosure for the grant with a retention limit  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.10-8 · Core line 946 · 5.10-8/authorization-family-inert-client-review-text  
  Core: The AS MUST render them safely under the same requirement.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-52a · Core line 2568 · AS-52a/authorization-family-owner-independent-entry-points@AS-52a  
  Core: Applies \[Authorization privacy boundary\](\#authorization-privacy) to every supported authorization entry point.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-52b · Core line 2568 · AS-52a/authorization-family-owner-independent-entry-points@AS-52b  
  Core: Performs owner-independent syntax and binding checks without querying private owner availability.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-52c · Core line 2568 · AS-52a/authorization-family-owner-independent-entry-points@AS-52c  
  Core: Defers owner-dependent resolution to authenticated review.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-29 · Core line 1236 · 6.12-29/authorization-family-equivalent-refusal-transcripts@6.12-29  
  Core: For requests that differ only in protected owner state, the AS MUST use equivalent pre-authentication status, response structure, redirects, headers, and transaction-state behavior.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-31 · Core line 1236 · 6.12-29/authorization-family-equivalent-refusal-transcripts@6.12-31  
  Core: The AS MUST apply the same requirement to client-visible eligibility denials after authenticated review.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-27d · Core line 2543 · AS-27d/authorization-family-owner-declaration-failure-is-eligibility  
  Core: A failure that depends on a declaration accepted privately for the owner is an eligibility failure under \[Authorization privacy boundary\](\#authorization-privacy) and MUST NOT produce a client-visible declaration-dependent validation error.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-56a · Core line 2572 · AS-56a/authorization-family-independent-recipient-disclosure@AS-56a  
  Core: States during final owner review that ordinary access confers no independent-recipient disclosure authority.  
  Missing input: Captured rendered owner disclosure for independent recipients and processors  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-56b · Core line 2572 · AS-56a/authorization-family-independent-recipient-disclosure@AS-56b  
  Core: Distinguishes parties acting for the client.  
  Missing input: Captured rendered owner disclosure for independent recipients and processors  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-56c · Core line 2572 · AS-56a/authorization-family-independent-recipient-disclosure@AS-56c  
  Core: Does not claim that this duty technically prevents onward disclosure.  
  Missing input: Captured rendered owner disclosure for independent recipients and processors  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-56d · Core line 2572 · AS-56a/authorization-family-independent-recipient-disclosure@AS-56d  
  Core: Applies the closed processing-permission rules without substitution or fallback.  
  Missing input: Captured rendered owner disclosure for independent recipients and processors  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-57a · Core line 2573 · AS-57a/authorization-family-matched-private-selection-variants@AS-57a  
  Core: Passes a differential authorization-privacy case that varies private declaration acceptance, temporal capability, and view availability against a matched owner refusal.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-57b · Core line 2573 · AS-57a/authorization-family-matched-private-selection-variants@AS-57b  
  Core: The client-visible result, the callback, and any transaction-status channel are equivalent across the variants, and no unapproved diagnostic reaches the client.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1032-1 · Core line 1032 · 6.R1032-1/authorization-family-trust-signal-and-logo-rendering@6.R1032-1  
  Core: If the server has a positive trust signal for the client (e.g., verified domain control, trust registry membership), it MUST render that status distinctly (e.g., a "verified" badge).  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1034-1 · Core line 1034 · 6.R1032-1/authorization-family-trust-signal-and-logo-rendering@6.R1034-1  
  Core: The AS MUST treat \`logo\_uri\` as untrusted content until it has been accepted under local policy.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1033-1-m · Core line 1033 · 6.R1032-1/authorization-family-trust-signal-and-logo-rendering@6.R1033-1-m  
  Core: The AS MAY treat verified domain control as a positive trust signal under obligation 4, and when it does it MUST name the verified domain rather than assert an unqualified verification (for example "Verified domain: example.com", not "Verified app").  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1033-2 · Core line 1033 · 6.R1032-1/authorization-family-trust-signal-and-logo-rendering@6.R1033-2  
  Core: It is not an assertion about the client's conduct, its data practices, or any review by the AS operator, and the AS MUST NOT present it as one.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-16 · Core line 1411 · 7.2-16/authorization-family-claims-and-bound-display-text-stay-outside-the-grant  
  Core: \`client\_claims\` and bound display text MUST remain outside the resolved grant and RS enforcement.  
  Missing input: A declaration display value bound in the approval artifact of this review  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-4 · Core line 1417 · 7.3-4/authorization-family-issued-result-carries-every-listed-term  
  Core: The result MUST include source provenance, declaration revision, resolved streams, instance handles, fields, the frozen required-field subsets, resource and time constraints, recipient commitments, access mode, and processing permissions and grant expiry when present.  
  Missing input: A supported processing permission that the AS advertises and its owner review can approve, to request one and read it in the issued result  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P3-1 · Core line 2669 · P3-1/authorization-family-prefinal-narrowing-disposition-effects  
  Core: Before the final step, the AS states the effect of each disposition.  
  Missing input: Owner narrowing and disposition surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-3a · Core line 2516 · AS-3a/authorization-family-complete-grant-and-protected-delivery@AS-3a  
  Core: For Core \`data-access\` details, issues grants that conform to the grant schema defined in Section 7 (normative field tables).  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-3b · Core line 2516 · AS-3a/authorization-family-complete-grant-and-protected-delivery@AS-3b  
  Core: The AS generates \`grant\_id\` and \`issued\_at\`; it resolves other grant fields from authenticated identities, the selection request, the accepted source declaration, eligible instance handles, user approval, AS policy, or AS-resolved client metadata.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-2 · Core line 1405 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7.2-2  
  Core: The AS MUST include \`required\_fields\` in every StreamGrant, including when its value is an empty array.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-7 · Core line 1192 · AS-3a/authorization-family-complete-grant-and-protected-delivery@6.11-7  
  Core: The AS MUST include that set in the resolved \`fields\` allowlist.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-8 · Core line 1192 · AS-3a/authorization-family-complete-grant-and-protected-delivery@6.11-8  
  Core: The AS MUST record that set as \`required\_fields\` in the issued StreamGrant.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-13 · Core line 1198 · AS-3a/authorization-family-complete-grant-and-protected-delivery@6.11-13  
  Core: The resolved selection MUST contain at least one field for each retained stream.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1399-4 · Core line 1399 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1399-4  
  Core: Unique non-empty resolved field allowlist, authoritative for RS enforcement.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1384-4 · Core line 1384 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1384-4  
  Core: \`single\_use\` or \`continuous\`.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1378-4 · Core line 1378 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1378-4  
  Core: Exactly \`{ id }\`.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1379-4 · Core line 1379 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1379-4  
  Core: Exactly \`{ client\_id }\` or \`{ client\_id, client\_display }\`.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1379-5 · Core line 1379 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1379-5  
  Core: \`client\_display\`, when retained, contains requester metadata presented during consent.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1379-7 · Core line 1379 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1379-7  
  Core: A displayed \`policy\_uri\` or \`tos\_uri\` is retained as its exact URI target.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1380-4 · Core line 1380 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1380-4  
  Core: Exact \`{ kind, id }\` retained from the accepted SourceDeclaration.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1385-5 · Core line 1385 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1385-5  
  Core: Present only when non-empty; absent means none.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1386-5 · Core line 1386 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1386-5  
  Core: Always expanded; no wildcards.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1390-4 · Core line 1390 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1390-4  
  Core: Present only when representatives approved on the subject's behalf.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1391-7 · Core line 1391 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1391-7  
  Core: A processing permission is carried only in \`processing\_permissions\`, never in \`extensions\`.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1397-5 · Core line 1397 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1397-5  
  Core: Always concrete; no wildcards in issued grants.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1398-4 · Core line 1398 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1398-4  
  Core: Unique non-empty opaque instance handles.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1399-6 · Core line 1399 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1399-6  
  Core: Top-level field names only.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1375-5 · Core line 1375 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1375-5  
  Core: This contract requires exactly \`0.1.0\`.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1383-5 · Core line 1383 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1383-5  
  Core: Present whenever \`purpose\_code\` is outside Appendix A.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1385-4 · Core line 1385 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1385-4  
  Core: The exact set of processing permissions the owner approved, as unique absolute URIs.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1389-5 · Core line 1389 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1389-5  
  Core: Required when \`processing\_permissions\` includes \`https://pdpp.dev/processing/ai\_training\`.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1391-6 · Core line 1391 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1391-6  
  Core: An extension cannot widen what the grant authorizes or weaken Core semantics.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-4 · Core line 2517 · AS-4/authorization-family-expanded-wildcard-and-preset  
  Core: Expands wildcards and selection presets into explicit stream names, fields, per-stream instance handles, resources, and frozen time constraints before issuing the grant.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · AS-11a · Core line 2524 · AS-11a/authorization-family-canonical-resource-keys@AS-11a  
  Core: Validates stream/field/view/resource-id shape at grant issuance.  
  Detail: A compound key changed during issuance or a noncanonical spelling reached review.  
  Evidence: A compound key changed during issuance or a noncanonical spelling reached review. (source: PAR and OAuth results against the two-component key declaration)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · AS-11b · Core line 2524 · AS-11a/authorization-family-canonical-resource-keys@AS-11b  
  Core: Rejects \`resources\` on a stream with more than one instance.  
  Missing input: Observation of AS-11b: Two independently observed eligible instances on one stream, to name in one valid resources request.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · AS-11c · Core line 2524 · AS-11a/authorization-family-canonical-resource-keys@AS-11c  
  Core: Rejects \`resources\` entries that are not canonical under Section 4 and does not percent-decode JSON \`resources\` values.  
  Detail: A compound key changed during issuance or a noncanonical spelling reached review.  
  Evidence: A compound key changed during issuance or a noncanonical spelling reached review. (source: PAR and OAuth results against the two-component key declaration)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · 4.6-7a · Core line 402 · AS-11a/authorization-family-canonical-resource-keys@4.6-7a  
  Core: Within JSON, \`resources\[\]\` entries and response record \`id\` values carry the canonical key string without percent-encoding, and the AS and RS MUST NOT percent-decode them.  
  Evidence: The issued resources hold the canonical key and the percent-literal key exactly as sent. (source: Issued resources for the canonical key and the percent-literal key)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
PASS · 7-1403-4 · Core line 1403 · AS-11a/authorization-family-canonical-resource-keys@7-1403-4  
  Core: Authorized record IDs in canonical key string encoding.  
  Evidence: The issued resources stay the canonical key strings, and the literal spelling is kept as written. (source: Issued resources of the two-component key declaration)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
PASS · 7-1403-5 · Core line 1403 · AS-11a/authorization-family-canonical-resource-keys@7-1403-5  
  Core: Present only when \`instance\_ids\` has exactly one handle.  
  Evidence: Each issued stream that carries resources lists exactly one instance handle. (source: Issued resources and instance handles)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
NOT-VERIFIED · AS-13a · Core line 2526 · AS-13a/authorization-family-resolved-views-and-frozen-sort@AS-13a  
  Core: Resolves view names to field lists at issuance time; stores resolved \`fields\` and \`required\_fields\` in the \`StreamGrant\`.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-13b · Core line 2526 · AS-13a/authorization-family-resolved-views-and-frozen-sort@AS-13b  
  Core: Freezes \`cursor\_field\` as \`sort\_field\` when its format is \`date\` or \`date-time\` and the grant includes it; otherwise omits \`sort\_field\`.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.3-4 · Core line 789 · AS-13a/authorization-family-resolved-views-and-frozen-sort@5.3-4  
  Core: For client reads, the AS MUST freeze it as \`sort\_field\` when its schema format is \`date\` or \`date-time\` and the grant includes it.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1401-4 · Core line 1401 · AS-13a/authorization-family-resolved-views-and-frozen-sort@7-1401-4  
  Core: The declared \`cursor\_field\` when its schema format is \`date\` or \`date-time\` and \`fields\` includes it; otherwise absent.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1399-5 · Core line 1399 · AS-13a/authorization-family-resolved-views-and-frozen-sort@7-1399-5  
  Core: Includes every \`required\_fields\` entry.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1400-4 · Core line 1400 · AS-13a/authorization-family-resolved-views-and-frozen-sort@7-1400-4  
  Core: Unique top-level field names forming the schema-required consent floor frozen from the retained declaration.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1400-5 · Core line 1400 · AS-13a/authorization-family-resolved-views-and-frozen-sort@7-1400-5  
  Core: Every entry is also in \`fields\`.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-7 · Core line 1192 · AS-13a/authorization-family-resolved-views-and-frozen-sort@6.11-7  
  Core: The AS MUST include that set in the resolved \`fields\` allowlist.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-8 · Core line 1192 · AS-13a/authorization-family-resolved-views-and-frozen-sort@6.11-8  
  Core: The AS MUST record that set as \`required\_fields\` in the issued StreamGrant.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-13 · Core line 1198 · AS-13a/authorization-family-resolved-views-and-frozen-sort@6.11-13  
  Core: The resolved selection MUST contain at least one field for each retained stream.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-9 · Core line 2008 · AS-13a/authorization-family-resolved-views-and-frozen-sort@8.3-9  
  Core: For a Core client token, the AS MUST include each stream's \`required\_fields\` in the grant within \`authorization\_details\`.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-2 · Core line 1405 · AS-13a/authorization-family-resolved-views-and-frozen-sort@7.2-2  
  Core: The AS MUST include \`required\_fields\` in every StreamGrant, including when its value is an empty array.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-15a · Core line 2528 · AS-15a/authorization-family-exact-review-and-stale-approval@AS-15a  
  Core: For Core \`data-access\` details, resolves omitted instance IDs before the final approval surface.  
  Missing input: An owner review control that sets the grant expiry  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-15b · Core line 2528 · AS-15a/authorization-family-exact-review-and-stale-approval@AS-15b  
  Core: Binds exact resolved instances and all final decision fields to an immutable review revision or digest.  
  Missing input: An owner review control that sets the grant expiry  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-15c · Core line 2530 · AS-15a/authorization-family-exact-review-and-stale-approval@AS-15c  
  Core: Rejects stale approval if eligibility or the reviewed revision changes before approval.  
  Missing input: An owner review control that sets the grant expiry  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE NOT VERIFIED (record: FAIL) · 6.16-11 · Core line 1282 · AS-15a/authorization-family-exact-review-and-stale-approval@6.16-11  
  Core: If retention is specified, the AS MUST include it in final owner review.  
  Missing input: An owner review control that sets the grant expiry  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-21 · Core line 1282 · AS-15a/authorization-family-exact-review-and-stale-approval@6.16-21  
  Core: If grant expiry is specified, the AS MUST include it in final owner review.  
  Missing input: An owner review control that sets the grant expiry  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-6 · Core line 1411 · AS-15a/authorization-family-exact-review-and-stale-approval@7.2-6  
  Core: Before the final approval surface is shown, the AS MUST resolve omitted \`instance\_ids\` to exact eligible instance handles or require an explicit owner choice.  
  Missing input: An owner review control that sets the grant expiry  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-8 · Core line 1411 · AS-15a/authorization-family-exact-review-and-stale-approval@7.2-8  
  Core: For purpose, it MUST include the exact \`purpose\_code\` and any \`purpose\_description\`.  
  Missing input: An owner review control that sets the grant expiry  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-15 · Core line 1411 · AS-15a/authorization-family-exact-review-and-stale-approval@7.2-15  
  Core: The approval mutation MUST bind to an immutable review revision or digest over the authorization decision fields and the bound display text.  
  Missing input: An owner review control that sets the grant expiry  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-17 · Core line 1411 · AS-15a/authorization-family-exact-review-and-stale-approval@7.2-17  
  Core: If instance eligibility or the reviewed revision becomes stale before approval, the AS MUST reject approval and require a new review.  
  Missing input: An owner review control that sets the grant expiry  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-16a · Core line 2532 · AS-16a/authorization-family-retained-declaration-through-issuance@AS-16a  
  Core: Retains one exact SourceDeclaration snapshot through request validation, consent display, narrowing, issuance, and consent evidence.  
  Missing input: Install the next synthetic declaration  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-16b · Core line 2532 · AS-16a/authorization-family-retained-declaration-through-issuance@AS-16b  
  Core: A later current declaration never substitutes for it.  
  Missing input: Install the next synthetic declaration  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1381-4 · Core line 1381 · AS-16a/authorization-family-retained-declaration-through-issuance@7-1381-4  
  Core: \`{ version }\` records the opaque revision of the exact declaration snapshot used for consent and issuance.  
  Missing input: Install the next synthetic declaration  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · AS-24a · Core line 2540 · AS-24a/authorization-family-independent-grant-identities@AS-24a  
  Core: For Core \`data-access\` details, lets the owner approve or decline each detail of a request on its own.  
  Evidence: Two approvals with the same subject, source and purpose produced distinct grants, with no combined result. (source: Independent approvals, one decline and a multi-detail request without a companion)  
PASS · AS-24b · Core line 2540 · AS-24a/authorization-family-independent-grant-identities@AS-24b  
  Core: Issues one grant for each approved, resolved detail, covering one subject, one source, and one purpose, with its own lifecycle.  
  Evidence: Two approvals with the same subject, source and purpose produced distinct grants, with no combined result. (source: Independent approvals, one decline and a multi-detail request without a companion)  
PASS · AS-24c · Core line 2540 · AS-24a/authorization-family-independent-grant-identities@AS-24c  
  Core: Identifies grants by \`grant\_id\` and does not treat subject, source, and purpose as a grant key.  
  Evidence: Two approvals with the same subject, source and purpose produced distinct grants, with no combined result. (source: Independent approvals, one decline and a multi-detail request without a companion)  
PASS · 7-1376-4 · Core line 1376 · AS-24a/authorization-family-independent-grant-identities@7-1376-4  
  Core: Unique identifier.  
  Evidence: Each grant carries a non-empty grant\_id, and the two approvals issued different identifiers. (source: Grants issued by two independent approvals)  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
  Evidence: HTTP 200; Location absent; decoded JSON object; access\_token present; refresh\_token absent; id\_token absent; code absent; error absent; request\_uri absent (source: OAuth token endpoint (POST))  
FAIL · AS-28a · Core line 2544 · AS-28a/authorization-family-reviewed-time-meaning-and-bounds@AS-28a  
  Core: For each time-bounded stream, renders the exact bounds with their inclusive and exclusive meaning and the declared meaning of the field.  
  Detail: The review or resulting grant lost a bound, field meaning or continuous-window disclosure.  
  Evidence: The review or resulting grant lost a bound, field meaning or continuous-window disclosure. (source: Time-bounded continuous consent, artifact and grant)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · AS-28b · Core line 2544 · AS-28a/authorization-family-reviewed-time-meaning-and-bounds@AS-28b  
  Core: Shows a relative label only when it has verified it for those bounds.  
  Missing input: Observation of AS-28b: A rendered relative label with a frozen clock and time zone, and an owner artifact or adapter record that the AS verified the label for the bounds shown.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · AS-28c · Core line 2544 · AS-28a/authorization-family-reviewed-time-meaning-and-bounds@AS-28c  
  Core: Discloses that matched records can contain data from outside the bounds when the stream declares \`consent\_time\_content\_may\_exceed: true\`.  
  Detail: The review or resulting grant lost a bound, field meaning or continuous-window disclosure.  
  Evidence: The review or resulting grant lost a bound, field meaning or continuous-window disclosure. (source: Time-bounded continuous consent, artifact and grant)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · AS-28d · Core line 2544 · AS-28a/authorization-family-reviewed-time-meaning-and-bounds@AS-28d  
  Core: For a \`continuous\` grant, discloses that the client can see records leave the window.  
  Detail: The review or resulting grant lost a bound, field meaning or continuous-window disclosure.  
  Evidence: The review or resulting grant lost a bound, field meaning or continuous-window disclosure. (source: Time-bounded continuous consent, artifact and grant)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 5.R879-1 · Core line 879 · 5.R879-1/authorization-family-consent-time-meaning-rendered  
  Core: Rendering: The \`consent\_time\_field\` MUST be rendered in human-readable consent UX, with the declared meaning of the field.  
  Missing input: Captured consent output  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-29a · Core line 2545 · AS-29a/authorization-family-pairwise-identifiers@AS-29a  
  Core: Gives each client pairwise identifiers: \`subject.id\`, \`grantors\[\].id\`, instance handles, and any ID Token \`sub\` differ between clients for the same subject, grantor, or instance.  
  Missing input: Observation of AS-29a: A representative grant and an ID Token, to compare grantors\[\].id and the token's sub across clients.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-29b · Core line 2545 · AS-29a/authorization-family-pairwise-identifiers@AS-29b  
  Core: They stay the same for one client, are never reassigned, and cannot be reversed by a client.  
  Missing input: Observation of AS-29b: The AS's account of how it derives each identifier; no exchange shows a client cannot reverse one.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-29c · Core line 2545 · AS-29a/authorization-family-pairwise-identifiers@AS-29c  
  Core: Sets ID Token \`sub\` to the authenticated person's identifier, which is a grantor's identifier when a representative authenticates.  
  Missing input: Observation of AS-29c: A controlled representative login and the signed ID Token issued to it.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-29d · Core line 2545 · AS-29a/authorization-family-pairwise-identifiers@AS-29d  
  Core: Uses a globally resolvable \`subject.id\` only when the owner explicitly chooses to disclose it to that client, and binds that identifier and the client into the final approval artifact and retained consent evidence.  
  Missing input: Observation of AS-29d: An owner choice to disclose a global subject identifier to one client, with the consent evidence retained for that choice.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · AS-29e · Core line 2545 · AS-29a/authorization-family-pairwise-identifiers@AS-29e  
  Core: Returns an internal subject identifier and \`pdpp\_instance\_bindings\` only to the RS.  
  Detail: The client-facing token body revealed the internal subject identifier or pdpp\_instance\_bindings.  
  Evidence: The client-facing token body revealed the internal subject identifier or pdpp\_instance\_bindings. (source: The token body and the RS observation)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · 7-1378-6 · Core line 1378 · AS-29a/authorization-family-pairwise-identifiers@7-1378-6  
  Core: It is the subject's pairwise identifier for the grant's client (see \[Pairwise identifiers\](\#pairwise-identifiers)).  
  Evidence: The subject.id is the same for one client and differs for a second client. (source: Two client-facing grant series)  
NOT-VERIFIED · 7.4-2b · Core line 1429 · AS-29a/authorization-family-pairwise-identifiers@7.4-2b  
  Core: It MUST give one client the same identifier for that subject, grantor, or instance in every grant and response, and MUST NOT reassign the identifier to another subject, grantor, or instance.  
  Missing input: Observation of 7.4-2b: A second synthetic subject, to show the AS never reassigns an identifier to another subject.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1398-5 · Core line 1398 · AS-29a/authorization-family-pairwise-identifiers@7-1398-5  
  Core: A handle is scoped to issuer, subject, and client, is unique across sources, names the same instance in every stream of its source, and is pairwise (see \[Pairwise identifiers\](\#pairwise-identifiers)).  
  Missing input: Observation of 7-1398-5: More than one source and stream under one subject, to show instance handles are unique and scoped.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1390-4 · Core line 1390 · AS-29a/authorization-family-pairwise-identifiers@7-1390-4  
  Core: Present only when representatives approved on the subject's behalf.  
  Missing input: Observation of 7-1390-4: AS-29a/authorization-family-pairwise-identifiers returned no outcome for it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1390-10 · Core line 1390 · AS-29a/authorization-family-pairwise-identifiers@7-1390-10  
  Core: Like \`subject.id\`, it is pairwise for the grant's client (see \[Pairwise identifiers\](\#pairwise-identifiers)).  
  Missing input: Observation of 7-1390-10: AS-29a/authorization-family-pairwise-identifiers returned no outcome for it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-30a · Core line 2546 · AS-30a/authorization-family-field-and-time-minima@AS-30a  
  Core: Resolves each request as \[Request resolution\](\#request-resolution) defines before final approval.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-30b · Core line 2546 · AS-30a/authorization-family-field-and-time-minima@AS-30b  
  Core: Treats requested instances, resources, time bounds, and the field ceiling as upper limits, never narrows below schema-required fields, and adds nothing to compensate for a refused selection.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-30c · Core line 2546 · AS-30a/authorization-family-field-and-time-minima@AS-30c  
  Core: Checks required streams and each retained stream's \`minimum\` before issuing a grant or client token.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-1a · Core line 1183 · AS-30a/authorization-family-field-and-time-minima@6.11-1a  
  Core: The AS MUST omit a declined optional stream from the grant and MUST retain a \`required\` stream or refuse issuance.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-1b · Core line 1183 · AS-30a/authorization-family-field-and-time-minima@6.11-1b  
  Core: The AS MUST omit a declined optional stream from the grant and MUST retain a \`required\` stream or refuse issuance.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-2 · Core line 1183 · AS-30a/authorization-family-field-and-time-minima@6.11-2  
  Core: If no stream remains, the AS MUST refuse issuance with \`access\_denied\`.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-9 · Core line 1192 · AS-30a/authorization-family-field-and-time-minima@6.11-9  
  Core: The AS MUST NOT derive \`required\_fields\` from \`minimum.fields\`, stream \`necessity\`, current records, or a later declaration revision.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-5 · Core line 1250 · AS-30a/authorization-family-field-and-time-minima@6.14-5  
  Core: It MUST retain each required stream or refuse the authorization.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.3-6a · Core line 286 · AS-30a/authorization-family-field-and-time-minima@4.3-6a  
  Core: If envelope disclosure is unacceptable, the AS MUST omit an optional stream or refuse issuance for a required stream.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.3-6b · Core line 286 · AS-30a/authorization-family-field-and-time-minima@4.3-6b  
  Core: If envelope disclosure is unacceptable, the AS MUST omit an optional stream or refuse issuance for a required stream.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.15-4 · Core line 1260 · AS-30a/authorization-family-field-and-time-minima@6.15-4  
  Core: For a retained stream, the AS MUST include every \`minimum.fields\` member in the resolved field selection.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.15-10 · Core line 1262 · AS-30a/authorization-family-field-and-time-minima@6.15-10  
  Core: It MUST resolve a retained stream to a time window containing the entire minimum window.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.15-11 · Core line 1266 · AS-30a/authorization-family-field-and-time-minima@6.15-11  
  Core: The AS MUST refuse issuance if an owner-approved required stream cannot meet its minimum.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-30d · Core line 2546 · AS-30d/authorization-family-unmet-minimum-is-access-denied@AS-30d  
  Core: Reports an unmet minimum on a required stream as \`access\_denied\` and a malformed \`minimum\` as \`invalid\_authorization\_details\`.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.15-12 · Core line 1266 · AS-30d/authorization-family-unmet-minimum-is-access-denied@6.15-12  
  Core: The OAuth binding MUST report this refusal as \`access\_denied\`.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · AS-31a · Core line 2547 · AS-31a/authorization-family-request-commitments-and-retention-shape@AS-31a  
  Core: Resolves purpose and retention only from the current request or recipient-authorized standing terms, and retains the evidence identifying those terms with the consent evidence.  
  Detail: Purpose or retention changed between the current request, owner review, grant or retained evidence.  
  Evidence: Purpose or retention changed between the current request, owner review, grant or retained evidence. (source: Owner review, retained terms and issued grant for the current request)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · AS-31b · Core line 2547 · AS-31a/authorization-family-request-commitments-and-retention-shape@AS-31b  
  Core: Rejects a \`retention.max\_duration\` that is not in the form \`PnD\`.  
  Evidence: The non-PnD limit was refused. (source: Malformed retention request)  
FAIL · AS-31c · Core line 2547 · AS-31a/authorization-family-request-commitments-and-retention-shape@AS-31c  
  Core: Discloses during owner review that envelope identifiers are part of every disclosed record.  
  Detail: The review omits the statement about envelope identifiers.  
  Evidence: The review omits the statement about envelope identifiers. (source: Rendered owner review)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · 7.24-3 · Core line 1847 · AS-31a/authorization-family-request-commitments-and-retention-shape@7.24-3  
  Core: The AS MUST reject any other form, including months, years, weeks, and time components, with \`invalid\_authorization\_details\` in the OAuth/RAR binding.  
  Evidence: The non-PnD limit was refused. (source: Malformed retention request)  
FAIL · 6.16-9 · Core line 1282 · AS-31a/authorization-family-request-commitments-and-retention-shape@6.16-9  
  Core: The AS MUST include the resolved purpose in final owner review.  
  Detail: The final review shows a purpose other than the requested one.  
  Evidence: The final review shows a purpose other than the requested one. (source: Owner review, retained terms and issued grant for the current request)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · 6.16-10 · Core line 1282 · AS-31a/authorization-family-request-commitments-and-retention-shape@6.16-10  
  Core: It MUST include that purpose in the grant.  
  Evidence: The issued grant carries the requested purpose code and description. (source: Owner review, retained terms and issued grant for the current request)  
FAIL · 6.16-11 · Core line 1282 · AS-31a/authorization-family-request-commitments-and-retention-shape@6.16-11  
  Core: If retention is specified, the AS MUST include it in final owner review.  
  Detail: The final review omits or changes the requested retention.  
  Evidence: The final review omits or changes the requested retention. (source: Owner review, retained terms and issued grant for the current request)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
PASS · 6.16-12 · Core line 1282 · AS-31a/authorization-family-request-commitments-and-retention-shape@6.16-12  
  Core: It MUST include that retention in the grant.  
  Evidence: The issued grant carries the requested retention. (source: Owner review, retained terms and issued grant for the current request)  
PASS · 7.24-3 · Core line 1847 · 7.24-3/authorization-family-retention-duration-is-whole-days@7.24-3  
  Core: The AS MUST reject any other form, including months, years, weeks, and time components, with \`invalid\_authorization\_details\` in the OAuth/RAR binding.  
  Evidence: A positive whole number of days was accepted. Years, weeks, time components, zero, negative, fractional and non-string durations were refused as invalid\_authorization\_details. (source: OAuth authorization requests)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
PASS · 7.24-2 · Core line 1847 · 7.24-3/authorization-family-retention-duration-is-whole-days@7.24-2  
  Core: In v0.1, \`max\_duration\` MUST have the form \`PnD\`, where n is a positive whole number of days, such as \`P90D\`.  
  Evidence: A positive whole number of days was accepted. Years, weeks, time components, zero, negative, fractional and non-string durations were refused as invalid\_authorization\_details. (source: OAuth authorization requests)  
  Evidence: HTTP 302; non-callback redirect; no decoded JSON object (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
  Evidence: HTTP 400; Location absent; decoded JSON object; body error classified as invalid\_authorization\_details; access\_token absent; refresh\_token absent; id\_token absent; code absent; error present; request\_uri absent (source: OAuth authorization endpoint (GET))  
NOT-VERIFIED · 7.15-10 · Core line 1576 · 7.15-10/authorization-family-owner-ending-disposition-choice  
  Core: On an interactive surface, the AS MUST present \`keep\` and \`delete\` before the final step, with neither preselected.  
  Missing input: Interactive owner ending review  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.12-2 · Core line 1530 · 7.12-2/authorization-family-narrowing-explains-delete  
  Core: On that surface the AS MUST state that \`delete\` makes the client delete its copy from the old grant, subject to the exclusions in \[Erasure\](\#erasure).  
  Missing input: Owner-facing narrowing review  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.12-3 · Core line 1530 · 7.12-3/authorization-family-narrowing-explains-keep  
  Core: It MUST state that \`keep\` leaves the client's existing copy usable under the old grant's surviving-use terms, including data that the new grant does not cover.  
  Missing input: Owner-facing narrowing review  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-46a · Core line 2562 · AS-46a/authorization-family-narrowing-by-revoke-and-reissue@AS-46a  
  Core: On security revocation, shows the owner the ending and its reason and offers the disposition.  
  Missing input: Owner narrowing and disposition surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-46b · Core line 2562 · AS-46a/authorization-family-narrowing-by-revoke-and-reissue@AS-46b  
  Core: Before decommission, offers a disposition for every grant whose held data may remain, shows the stage of each disposition, and warns about each \`delete\` that no client has received.  
  Missing input: Owner narrowing and disposition surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-46c · Core line 2562 · AS-46a/authorization-family-narrowing-by-revoke-and-reissue@AS-46c  
  Core: In a narrowing flow, states the effect of each disposition as \[Grant narrowing\](\#grant-narrowing) defines.  
  Missing input: Owner narrowing and disposition surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-46d · Core line 2562 · AS-46a/authorization-family-narrowing-by-revoke-and-reissue@AS-46d  
  Core: Lets the owner request erasure for an ended grant while its held data may remain.  
  Missing input: Owner narrowing and disposition surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · AS-51a · Core line 2567 · AS-51a/authorization-family-required-fields-in-review-and-results@AS-51a  
  Core: Freezes each stream's schema-required consent floor from the retained declaration into \`required\_fields\` before issuance.  
  Detail: A review, consent or enforcement result omitted or modified the frozen schema-required floor.  
  Evidence: A review, consent or enforcement result omitted or modified the frozen schema-required floor. (source: Reviewed, retained, client-visible and RS-visible required fields)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · AS-51b · Core line 2567 · AS-51a/authorization-family-required-fields-in-review-and-results@AS-51b  
  Core: Includes the set in reviewed decision evidence, the client-visible grant, and the grant returned through introspection.  
  Detail: A review, consent or enforcement result omitted or modified the frozen schema-required floor.  
  Evidence: A review, consent or enforcement result omitted or modified the frozen schema-required floor. (source: Reviewed, retained, client-visible and RS-visible required fields)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · AS-51c · Core line 2567 · AS-51c/authorization-family-empty-required-floor-is-explicit@AS-51c  
  Core: Includes an empty array for an empty floor.  
  Missing input: Source declaration control for a stream whose schema requires no field  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1400-6 · Core line 1400 · AS-51c/authorization-family-empty-required-floor-is-explicit@7-1400-6  
  Core: An empty array represents an empty floor.  
  Missing input: Source declaration control for a stream whose schema requires no field  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-51d · Core line 2567 · AS-51d/authorization-family-frozen-floor-survives-declaration-revision  
  Core: Keeps the set unchanged for the life of that grant.  
  Missing input: Install the next synthetic declaration  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-53a · Core line 2569 · AS-53a/authorization-family-omission-and-required-ineligibility@AS-53a  
  Core: Keeps optional ineligible streams unapproved.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-53b · Core line 2569 · AS-53a/authorization-family-omission-and-required-ineligibility@AS-53b  
  Core: Refuses required ineligible streams and unmet required authorization minima with \`access\_denied\`.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-53c · Core line 2569 · AS-53a/authorization-family-omission-and-required-ineligibility@AS-53c  
  Core: Preserves \`invalid\_authorization\_details\` for malformed or unsupported details and any error defined for a specific authorization-details type.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-30e · Core line 2546 · AS-53a/authorization-family-omission-and-required-ineligibility@AS-30e  
  Core: Reports an unmet minimum on a required stream as \`access\_denied\` and a malformed \`minimum\` as \`invalid\_authorization\_details\`.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-13 · Core line 1411 · 7.2-13/authorization-family-earlier-consent-text-retained  
  Core: Declaration display text shown on an earlier consent step that affected an owner choice MUST be recorded in the same way in retained consent evidence, or shown again on final review and bound there.  
  Missing input: An owner narrowing control on Account's consent routes (they forward instance choices only)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · AS-12 · Core line 2525 · AS-12/authorization-family-declared-view-field-membership  
  Core: MUST NOT define a view including fields absent from the retained SourceDeclaration schema.  
  Detail: Admission did not preserve the valid view or accepted a view outside its schema.  
  Evidence: Admission did not preserve the valid view or accepted a view outside its schema. (source: Declaration acceptance and readback)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · AS-21a · Core line 2537 · AS-21a/authorization-family-invalid-persisted-state-fails-closed@AS-21a  
  Core: Rejects unsupported persisted authorization state before introspection or request handling.  
  Missing input: Isolated persisted authorization state loader  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-21b · Core line 2537 · AS-21a/authorization-family-invalid-persisted-state-fails-closed@AS-21b  
  Core: Does not reconstruct missing facts from current configuration and requires fresh consent when no migration applies.  
  Missing input: Isolated persisted authorization state loader  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1477-0 · Core line 1477 · AS-21a/authorization-family-invalid-persisted-state-fails-closed@7-1477-0  
  Core: The current persisted-authorization-state reader MUST reject any persisted authorization state whose version or shape it cannot validate against a supported contract before its caller continues introspection or route handling.  
  Missing input: Isolated persisted authorization state loader  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1477-1 · Core line 1477 · AS-21a/authorization-family-invalid-persisted-state-fails-closed@7-1477-1  
  Core: The reader MUST NOT reconstruct missing authorization or binding facts from current configuration.  
  Missing input: Isolated persisted authorization state loader  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1477-2 · Core line 1477 · AS-21a/authorization-family-invalid-persisted-state-fails-closed@7-1477-2  
  Core: A deployment that cannot support or explicitly migrate such state MUST require fresh consent.  
  Missing input: Isolated persisted authorization state loader  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-22a · Core line 2538 · AS-22a/authorization-family-closed-declaration-enums-and-languages@AS-22a  
  Core: Rejects a source declaration containing an unrecognized \`source.kind\` or \`streams\[\].semantics\` value.  
  Missing input: A decoded declaration-admission acknowledgment (POST /pdpp/declarations answered 200 without the retained snapshot)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-22b · Core line 2538 · AS-22a/authorization-family-closed-declaration-enums-and-languages@AS-22b  
  Core: Rejects a language map or \`display.default\_language\` that breaks a structural or language-tag rule in \[Display text languages\](\#display-text-languages).  
  Missing input: A decoded declaration-admission acknowledgment (POST /pdpp/declarations answered 200 without the retained snapshot)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.R798-2 · Core line 798 · AS-22a/authorization-family-closed-declaration-enums-and-languages@5.R798-2  
  Core: The AS MUST meta-validate each embedded stream schema before accepting the declaration.  
  Missing input: A decoded declaration-admission acknowledgment (POST /pdpp/declarations answered 200 without the retained snapshot)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-23a · Core line 2539 · AS-23a/authorization-family-same-revision-representative-approval@AS-23a  
  Core: Issues a grant with \`grantors\` only after each listed representative approves the same immutable final review revision.  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-23b · Core line 2539 · AS-23a/authorization-family-same-revision-representative-approval@AS-23b  
  Core: Authenticates each representative and, before showing any subject-specific information or accepting approval, verifies their authority under \[Representative approval\](\#representative-approval).  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-23c · Core line 2539 · AS-23a/authorization-family-same-revision-representative-approval@AS-23c  
  Core: Binds each identity and capacity to that revision and retained consent evidence, and keeps the data subject in \`subject\`.  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.5-1a · Core line 1445 · AS-23a/authorization-family-same-revision-representative-approval@7.5-1a  
  Core: authenticate each listed grantor;  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.5-1b · Core line 1446 · AS-23a/authorization-family-same-revision-representative-approval@7.5-1b  
  Core: verify, before showing a prospective grantor any subject-specific information or accepting their approval, that the grantor may approve the complete proposed disclosure under an explicit deployment or profile policy.  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.5-1c · Core line 1446 · AS-23a/authorization-family-same-revision-representative-approval@7.5-1c  
  Core: The AS MUST reject approval when verification fails.  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.5-1d · Core line 1447 · AS-23a/authorization-family-same-revision-representative-approval@7.5-1d  
  Core: show each grantor, on the approval surface, that they approve on the subject's behalf and in which capacity;  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.5-1e · Core line 1448 · AS-23a/authorization-family-same-revision-representative-approval@7.5-1e  
  Core: bind each grantor and capacity into the final approval artifact with the other decision fields;  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.5-1f · Core line 1449 · AS-23a/authorization-family-same-revision-representative-approval@7.5-1f  
  Core: never record a grantor's identity as the subject.  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1390-5 · Core line 1390 · AS-23a/authorization-family-same-revision-representative-approval@7-1390-5  
  Core: When present, this is a non-empty list of distinct approving representatives.  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1390-8 · Core line 1390 · AS-23a/authorization-family-same-revision-representative-approval@7-1390-8  
  Core: Each entry is exactly \`{ id, capacity }\`.  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1390-11 · Core line 1390 · AS-23a/authorization-family-same-revision-representative-approval@7-1390-11  
  Core: \`capacity\` is an absolute URI that names the basis on which that person approved, such as a parental or legal-representative capacity defined by a profile or deployment.  
  Missing input: Authorized and unauthorized representative sessions  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · AS-27a · Core line 2543 · AS-27a/authorization-family-ineligible-consent-time-declaration-refused  
  Core: Rejects a declaration that names an ineligible \`consent\_time\_field\` or a non-boolean \`consent\_time\_content\_may\_exceed\`.  
  Detail: The valid control was accepted. Not refused, or not repaired: an integer field carrying a date annotation.  
  Evidence: The valid control was accepted. Not refused, or not repaired: an integer field carrying a date annotation. (source: Declaration admission with a valid control, four invalid time declarations and their repairs)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · AS-27c · Core line 2543 · AS-27c/authorization-family-public-validation-error-only-for-public-invalidity  
  Core: This error applies only to public invalidity.  
  Missing input: Isolated owner eligibility control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-36d · Core line 2552 · AS-36d/authorization-family-no-implicit-processing-authority@AS-36d  
  Core: Issues the grant with its exact permission set or not at all, and never adds a permission to a detail that did not request it.  
  Missing input: An ordinary grant under the earlier purpose spelling  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.8-24b · Core line 1156 · AS-36d/authorization-family-no-implicit-processing-authority@6.8-24b  
  Core: The AS MUST NOT issue its grant without its permissions, and MUST NOT add a permission to a detail that did not request it.  
  Missing input: An ordinary grant under the earlier purpose spelling  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.8-24a · Core line 1156 · AS-36d/authorization-family-no-implicit-processing-authority@6.8-24a  
  Core: The AS MUST NOT issue its grant without its permissions, and MUST NOT add a permission to a detail that did not request it.  
  Missing input: An ordinary grant under the earlier purpose spelling  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-37c · Core line 2553 · AS-36d/authorization-family-no-implicit-processing-authority@AS-37c  
  Core: When the grant has \`expires\_at\`, issues no processing authority that outlasts it.  
  Missing input: An ordinary grant under the earlier purpose spelling  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-37d · Core line 2553 · AS-36d/authorization-family-no-implicit-processing-authority@AS-37d  
  Core: Never lets a processing credential confer read access.  
  Missing input: An ordinary grant under the earlier purpose spelling  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · C7-3 · Core line 2682 · AS-36d/authorization-family-no-implicit-processing-authority@C7-3  
  Core: From the instruction's effective time, the AS issues no processing authority that permits use of the covered data.  
  Missing input: An ordinary grant under the earlier purpose spelling  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · C7-4 · Core line 2682 · AS-36d/authorization-family-no-implicit-processing-authority@C7-4  
  Core: Authority already issued ends within the cessation bound of the permission's registered defining profile and version.  
  Missing input: An ordinary grant under the earlier purpose spelling  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · C7-7 · Core line 2682 · AS-36d/authorization-family-no-implicit-processing-authority@C7-7  
  Core: The owner sees the stop time.  
  Missing input: An ordinary grant under the earlier purpose spelling  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-48a · Core line 2564 · AS-48a/authorization-family-retrieval-policy-audit@AS-48a  
  Core: Retrieves declarations over HTTPS without ambient credentials.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-48b · Core line 2564 · AS-48a/authorization-family-retrieval-policy-audit@AS-48b  
  Core: Validates every redirect and final URL against its accepted pointer and network policy.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-48c · Core line 2564 · AS-48a/authorization-family-retrieval-policy-audit@AS-48c  
  Core: Validates the destination immediately before each connection and connects only to that validated address.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-48d · Core line 2564 · AS-48a/authorization-family-retrieval-policy-audit@AS-48d  
  Core: Rejects automatic remote-schema retrieval and fails closed on any failed check, as Section 5 requires.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.R942-1 · Core line 942 · AS-48a/authorization-family-retrieval-policy-audit@5.R942-1  
  Core: When retrieving a declaration, the authorization server MUST use HTTPS without ambient credentials.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.R942-2 · Core line 942 · AS-48a/authorization-family-retrieval-policy-audit@5.R942-2  
  Core: It MUST validate every redirect target and the final URL against its accepted declaration pointer and network policy.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.R942-3a · Core line 942 · AS-48a/authorization-family-retrieval-policy-audit@5.R942-3a  
  Core: It MUST reject a declaration that requires automatic retrieval of a remote schema, and MUST fail closed when any check fails.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.R942-3b · Core line 942 · AS-48a/authorization-family-retrieval-policy-audit@5.R942-3b  
  Core: It MUST reject a declaration that requires automatic retrieval of a remote schema, and MUST fail closed when any check fails.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.R944-1 · Core line 944 · AS-48a/authorization-family-retrieval-policy-audit@5.R944-1  
  Core: The authorization server MUST validate the destination address against its network policy immediately before each connection attempt, including each redirect hop.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.R944-2 · Core line 944 · AS-48a/authorization-family-retrieval-policy-audit@5.R944-2  
  Core: It MUST connect only to an address from that validated result.  
  Missing input: Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-49 · Core line 2565 · AS-49/authorization-family-inert-declaration-review-text  
  Core: Renders all declaration display values and client-authored values, including \`client\_display\`, resolved client metadata, \`purpose\_description\`, and \`client\_claims\`, safely for their output context under Section 5.  
  Missing input: Synthetic declaration display control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-50a · Core line 2566 · AS-50a/authorization-family-hosted-identity-and-policy@AS-50a  
  Core: Accepts a valid client ID metadata document as an identity without requiring preregistration.  
  Missing input: Synthetic valid, malformed and policy-denied hosted client IDs  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-50b · Core line 2566 · AS-50a/authorization-family-hosted-identity-and-policy@AS-50b  
  Core: Keeps that identity-form acceptance distinct from authorization or admission denial under local policy, as Section 6 requires.  
  Missing input: Synthetic valid, malformed and policy-denied hosted client IDs  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.R1023-1 · Core line 1023 · AS-50a/authorization-family-hosted-identity-and-policy@6.R1023-1  
  Core: The \*interoperability\* obligation: a conforming authorization server MUST NOT reject a valid client ID metadata document solely because the client is not preregistered.  
  Missing input: Synthetic valid, malformed and policy-denied hosted client IDs  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.R936-2 · Core line 936 · 5.R936-2/authorization-family-provider-native-resource-binding  
  Core: The authorization server MUST reject any mismatch before consent or grant issuance.  
  Missing input: A protected-resource binding input on declaration admission  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.10-4 · Core line 940 · 5.10-4/authorization-family-declaration-equivocation@5.10-4  
  Core: Different parsed content under an accepted key is equivocation: the authorization server MUST reject it and retain the previously accepted content, and MUST NOT infer ordering or freshness from \`declaration\_version\`.  
  Missing input: A decoded declaration-admission acknowledgment (POST /pdpp/declarations answered 200 without the retained snapshot)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.10-4-mn · Core line 940 · 5.10-4/authorization-family-declaration-equivocation@5.10-4-mn  
  Core: Different parsed content under an accepted key is equivocation: the authorization server MUST reject it and retain the previously accepted content, and MUST NOT infer ordering or freshness from \`declaration\_version\`.  
  Missing input: A decoded declaration-admission acknowledgment (POST /pdpp/declarations answered 200 without the retained snapshot)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.4-4 · Core line 1433 · 7.4-4/authorization-family-chosen-identifier-binding  
  Core: The final approval artifact MUST bind the exact identifier and the receiving client, and retained consent evidence MUST preserve that binding.  
  Missing input: Owner identifier election control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.4-5 · Core line 1433 · 7.4-5/authorization-family-stable-identifier-election  
  Core: The AS MUST NOT change a client's \`subject.id\` between the pairwise value and the chosen identifier in a later grant.  
  Missing input: Owner identifier election control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-13c · Core line 2526 · AS-13c/authorization-family-client-read-refuses-current-view  
  Core: Client-token record reads reject query-time \`view\` in v0.1.  
  Missing input: A companion Resource Server that trusts the assessed issuer and serves a published current view  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · AS-8 · Core line 2521 · AS-8/token-family-immediate-introspection-revocation@AS-8  
  Core: Tracks grant lifecycle (active, expired, revoked). Reflects revocation immediately in introspection: the revoked grant is inactive at once, and a token is \`active: false\` when no grant it covers is active.  
  Evidence: The previously active token became inactive as soon as its grant was revoked. (source: Local token status or RFC 7662 response after owner revocation)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
PASS · S10-revocation-20 · Core line 2785 · AS-8/token-family-immediate-introspection-revocation@S10-revocation-20  
  Core: The AS MUST reflect revocation immediately in introspection: the revoked grant is inactive at once.  
  Evidence: The previously active token became inactive as soon as its grant was revoked. (source: Local token status or RFC 7662 response after owner revocation)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
NOT-VERIFIED · AS-9 · Core line 2522 · AS-9/token-family-one-grant-token-binding  
  Core: For Core \`data-access\` details, issues access tokens bound to specific grants. Access tokens include the PDPP introspection extension fields. Binds each Core client token to exactly one grant. Without a companion credential binding, rejects more than one Core data-access detail with \`invalid\_authorization\_details\`.  
  Missing input: Core token binding: A multi-data-access-detail request refused with invalid\_authorization\_details when no companion binding is declared  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-10 · Core line 2523 · AS-10/token-family-first-single-use-window@AS-10  
  Core: For \`single\_use\` grants, consumes the grant atomically with first client-token issuance. Gives that access token a finite expiration set by local policy and, when the grant has \`expires\_at\`, no later than \`expires\_at\`; that expiry ends the grant's one read window. Lets a later token in the same refresh-token family carry the grant only inside the window, reports the grant inactive for reads after it, and otherwise rejects access-token issuance against the consumed grant.  
  Missing input: Controlled clock for the single-use read window  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2000a · Core line 2000 · AS-10/token-family-first-single-use-window@8.L2000a  
  Core: Present in every positive response for a token that has an expiration, including every client token issued against a \`single\_use\` grant.  
  Missing input: Controlled clock for the single-use read window  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · S10-token-security-12 · Core line 2740 · S10-token-security-12/token-family-code-replay-refused@S10-token-security-12  
  Core: A later redemption, including one with the same valid PKCE verifier, MUST return \`invalid\_grant\` and MUST NOT issue another token.  
  Evidence: The repeated redemption returned invalid\_grant and issued no token. (source: Repeated authorization code redemption with the same PKCE verifier)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (repeated authorization code))  
PASS · AS-19b · Core line 2535 · S10-token-security-12/token-family-code-replay-refused@AS-19b  
  Core: Rejects every later redemption with \`invalid\_grant\` and does not issue another token.  
  Evidence: The repeated redemption returned invalid\_grant and issued no token. (source: Repeated authorization code redemption with the same PKCE verifier)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (repeated authorization code))  
PASS · S10-token-security-12-mn · Core line 2740 · S10-token-security-12/token-family-code-replay-refused@S10-token-security-12-mn  
  Core: A later redemption, including one with the same valid PKCE verifier, MUST return \`invalid\_grant\` and MUST NOT issue another token.  
  Evidence: The repeated redemption returned invalid\_grant and issued no token. (source: Repeated authorization code redemption with the same PKCE verifier)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (repeated authorization code))  
PASS · AS-19a · Core line 2535 · AS-19a/token-family-concurrent-code-redemption@AS-19a  
  Core: Consumes each OAuth authorization code atomically on its first successful redemption.  
  A pass means every tested example passed.  
  Tested on  
    • AS-19a/token-family-concurrent-code-redemption · Round 1: 4 simultaneous redemptions of one authorization code (\#1 POST token endpoint (authorization code) → 200, \#2 POST token endpoint (authorization code) → 400, \#3 POST token endpoint (authorization code) → 400, \#4 POST token endpoint (authorization code) → 400)  
    • AS-19a/token-family-concurrent-code-redemption · Round 2: 4 simultaneous redemptions of one authorization code (\#5 POST token endpoint (authorization code) → 200, \#6 POST token endpoint (authorization code) → 400, \#7 POST token endpoint (authorization code) → 400, \#8 POST token endpoint (authorization code) → 400)  
    • AS-19a/token-family-concurrent-code-redemption · Round 3: 4 simultaneous redemptions of one authorization code (\#9 POST token endpoint (authorization code) → 200, \#10 POST token endpoint (authorization code) → 400, \#11 POST token endpoint (authorization code) → 400, \#12 POST token endpoint (authorization code) → 400)  
  Evidence: HTTP 200; an access token was issued. (source: Round 1, redemption 1 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 1, redemption 2 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 1, redemption 3 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 1, redemption 4 of 4)  
  Evidence: HTTP 200; an access token was issued. (source: Round 2, redemption 1 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 2, redemption 2 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 2, redemption 3 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 2, redemption 4 of 4)  
  Evidence: HTTP 200; an access token was issued. (source: Round 3, redemption 1 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 3, redemption 2 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 3, redemption 3 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 3, redemption 4 of 4)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
PASS · S10-token-security-11 · Core line 2740 · AS-19a/token-family-concurrent-code-redemption@S10-token-security-11  
  Core: An authorization code MUST be consumed atomically on its first successful redemption.  
  A pass means every tested example passed.  
  Tested on  
    • AS-19a/token-family-concurrent-code-redemption · Round 1: 4 simultaneous redemptions of one authorization code (\#1 POST token endpoint (authorization code) → 200, \#2 POST token endpoint (authorization code) → 400, \#3 POST token endpoint (authorization code) → 400, \#4 POST token endpoint (authorization code) → 400)  
    • AS-19a/token-family-concurrent-code-redemption · Round 2: 4 simultaneous redemptions of one authorization code (\#5 POST token endpoint (authorization code) → 200, \#6 POST token endpoint (authorization code) → 400, \#7 POST token endpoint (authorization code) → 400, \#8 POST token endpoint (authorization code) → 400)  
    • AS-19a/token-family-concurrent-code-redemption · Round 3: 4 simultaneous redemptions of one authorization code (\#9 POST token endpoint (authorization code) → 200, \#10 POST token endpoint (authorization code) → 400, \#11 POST token endpoint (authorization code) → 400, \#12 POST token endpoint (authorization code) → 400)  
  Evidence: HTTP 200; an access token was issued. (source: Round 1, redemption 1 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 1, redemption 2 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 1, redemption 3 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 1, redemption 4 of 4)  
  Evidence: HTTP 200; an access token was issued. (source: Round 2, redemption 1 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 2, redemption 2 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 2, redemption 3 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 2, redemption 4 of 4)  
  Evidence: HTTP 200; an access token was issued. (source: Round 3, redemption 1 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 3, redemption 2 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 3, redemption 3 of 4)  
  Evidence: HTTP 400; no access token was issued. (source: Round 3, redemption 4 of 4)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (authorization code))  
PASS · AS-20 · Core line 2536 · AS-20/token-family-no-single-use-refresh-token@AS-20  
  Core: For a token response that covers only Core \`data-access\` grants, issues a refresh token only when at least one covered grant is \`continuous\`. Never extends a \`single\_use\` grant's read window through refresh. Rotates refresh tokens by family. Reuse of a superseded token revokes the family and every family-linked access token, returns \`invalid\_grant\`, and requires fresh authorization.  
  Evidence: Only the continuous grant received refresh authority; rotation and reuse ended the family. (source: Single-use response plus continuous refresh rotation and replay handling)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · S10-token-security-6 · Core line 2736 · AS-20/token-family-no-single-use-refresh-token@S10-token-security-6  
  Core: An access token issued with or from a refresh-token family MUST be linked to that family and MUST have a short, token-specific expiration no later than the family or grant expiration.  
  Evidence: The refresh-issued access token ended with a finite lifetime no later than the grant, and the family's access tokens were inactive after reuse. (source: Refresh-issued access token expiration and family linkage)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · S10-token-security-10 · Core line 2738 · AS-20/token-family-no-single-use-refresh-token@S10-token-security-10  
  Core: Every successful OAuth token response that contains an access token or refresh token MUST include \`Cache-Control: no-store\` and \`Pragma: no-cache\` before the response is serialized.  
  Evidence: Each successful token response carried Cache-Control no-store and Pragma no-cache. (source: Successful token responses)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · S10-token-security-13 · Core line 2742 · AS-20/token-family-no-single-use-refresh-token@S10-token-security-13  
  Core: When an authorization server issues refresh tokens, each token MUST belong to a family and MUST rotate after successful use.  
  Evidence: The successful refresh issued a different refresh credential, and reuse of the superseded one ended its family. (source: Continuous refresh rotation and family membership)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
NOT-VERIFIED · S10-token-security-14 · Core line 2742 · AS-20/token-family-no-single-use-refresh-token@S10-token-security-14  
  Core: Refresh issuance and family revocation MUST be serialized, or use equivalent atomic checks, so that a refresh cannot issue a usable token after the family is revoked.  
  Missing input: Observation of S10-token-security-14: "\[redacted\]" implementer's account of how refresh issuance and family revocation are serialized; one exchange at a time cannot interleave them.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · S10-token-security-15 · Core line 2742 · AS-20/token-family-no-single-use-refresh-token@S10-token-security-15  
  Core: The AS MUST atomically supersede the presented token and issue one active successor.  
  Evidence: The successor refresh credential was active before the superseded one was replayed, and the superseded one was then refused. (source: Superseded refresh token refused and successor active)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · S10-token-security-16 · Core line 2742 · AS-20/token-family-no-single-use-refresh-token@S10-token-security-16  
  Core: Reuse of any superseded token, including a retry after a lost successful response, MUST revoke the token family and every access token linked to that family, return \`invalid\_grant\`, and require fresh authorization.  
  Evidence: Reuse returned invalid\_grant, the family's access tokens were inactive, and the successor refresh token was refused. (source: Superseded refresh replay and successor refresh)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · S10-token-security-17 · Core line 2743 · AS-20/token-family-no-single-use-refresh-token@S10-token-security-17  
  Core: Introspection MUST report every family-linked access token inactive after the replay is detected.  
  Evidence: Both family-linked access tokens reported inactive after the superseded token's replay. (source: Family-linked access token status)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · S10-token-security-18 · Core line 2743 · AS-20/token-family-no-single-use-refresh-token@S10-token-security-18  
  Core: For a token response that covers only Core \`data-access\` grants, an AS MUST NOT issue a refresh token unless at least one covered grant is \`continuous\`.  
  Evidence: The response for a single-use-only grant carried no refresh credential. (source: Single-use token response)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
NOT-VERIFIED · S10-token-security-20 · Core line 2743 · AS-20/token-family-no-single-use-refresh-token@S10-token-security-20  
  Core: On upgrade, an implementation MUST NOT infer family linkage for an existing bearer.  
  Missing input: Observation of S10-token-security-20: "\[redacted\]" deployment holding a credential issued before an upgrade, to present after it.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-token-security-21a · Core line 2743 · AS-20/token-family-no-single-use-refresh-token@S10-token-security-21a  
  Core: Any live refresh family without persisted bearer linkage MUST be revoked together with its grant- or package-bound bearer tokens and MUST require fresh authorization.  
  Missing input: Observation of S10-token-security-21a: "\[redacted\]" deployment holding a live refresh family issued before an upgrade.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-token-security-21b · Core line 2743 · AS-20/token-family-no-single-use-refresh-token@S10-token-security-21b  
  Core: Any live refresh family without persisted bearer linkage MUST be revoked together with its grant- or package-bound bearer tokens and MUST require fresh authorization.  
  Missing input: Observation of S10-token-security-21b: "\[redacted\]" deployment holding a live refresh family issued before an upgrade, and its covered Bearer \[redacted\] for renewal.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · P8-1 · Core line 2674 · AS-20/token-family-no-single-use-refresh-token@P8-1  
  Core: The family's tokens are revoked.  
  Evidence: Reuse returned invalid\_grant, the family's access tokens were inactive, and the successor refresh token was refused. (source: Superseded refresh replay and successor refresh)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · P8-2 · Core line 2674 · AS-20/token-family-no-single-use-refresh-token@P8-2  
  Core: The grant does not end and no erasure instruction exists.  
  Evidence: After the replay the grant did not end, and no erasure instruction exists. (source: Grant state after the superseded token's replay)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · P8-3 · Core line 2674 · AS-20/token-family-no-single-use-refresh-token@P8-3  
  Core: The superseded token still authenticates a lifecycle query.  
  Evidence: The superseded refresh token authenticated a lifecycle query for its grant. (source: Lifecycle query with the superseded refresh token)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
NOT-VERIFIED · AS-25 · Core line 2541 · AS-25/token-family-retired-refresh-disposition-after-interruption@AS-25  
  Core: For Core \`data-access\` details, if it offers client-initiated revocation, ends grants as Section 10 defines. Revoking a refresh token, current or superseded, ends every grant its family covers; revoking an access token ends its grants only when no refresh-token family covers them. In the OAuth binding, implements it as RFC 7009 token revocation and advertises \`revocation\_endpoint\` in RFC 8414 metadata. Accepts \`pdpp\_disposition\` on that request and records it only when the request carries current client authentication.  
  Missing input: Registered confidential client with token-endpoint authentication  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P4-2 · Core line 2670 · AS-25/token-family-retired-refresh-disposition-after-interruption@P4-2  
  Core: Each grant the family covers then answers \`erase\`.  
  Missing input: Registered confidential client with token-endpoint authentication  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P4-6 · Core line 2670 · AS-25/token-family-retired-refresh-disposition-after-interruption@P4-6  
  Core: A confidential client with valid current authentication records \`delete\` even when the target token is superseded.  
  Missing input: Registered confidential client with token-endpoint authentication  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P4-8 · Core line 2670 · AS-25/token-family-retired-refresh-disposition-after-interruption@P4-8  
  Core: A retry of the same request, with no replacement credential, completes the revocation and the disposition without new owner approval and without restarting any clock.  
  Missing input: Registered confidential client with token-endpoint authentication  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P4-9 · Core line 2670 · AS-25/token-family-retired-refresh-disposition-after-interruption@P4-9  
  Core: For each request that carried current client authentication, including the original request in a crash-and-retry variant, the AS records the family revocation with the disposition.  
  Missing input: Registered confidential client with token-endpoint authentication  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-revocation-12a · Core line 2781 · AS-25/token-family-retired-refresh-disposition-after-interruption@S10-revocation-12a  
  Core: Recording the disposition MUST NOT change the \`read\_state\` or \`ended\_at\` of a grant that had already expired or been revoked, and MUST NOT change the clocks of any existing instruction.  
  Missing input: Registered confidential client with token-endpoint authentication  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-revocation-12b · Core line 2781 · AS-25/token-family-retired-refresh-disposition-after-interruption@S10-revocation-12b  
  Core: Recording the disposition MUST NOT change the \`read\_state\` or \`ended\_at\` of a grant that had already expired or been revoked, and MUST NOT change the clocks of any existing instruction.  
  Missing input: Registered confidential client with token-endpoint authentication  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-revocation-16 · Core line 2783 · AS-25/token-family-retired-refresh-disposition-after-interruption@S10-revocation-16  
  Core: Before it applies any effect of a revocation request that carries a recorded disposition, the AS MUST durably retain the request's complete grant scope, including grants already ended or consumed, the disposition, any \`reported\_at\`, and credential binding.  
  Missing input: Registered confidential client with token-endpoint authentication  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-revocation-17 · Core line 2783 · AS-25/token-family-retired-refresh-disposition-after-interruption@S10-revocation-17  
  Core: The AS MUST record a conveyed disposition before, or atomically with, the refresh-family revocation that carries it.  
  Missing input: Registered confidential client with token-endpoint authentication  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P4-7 · Core line 2670 · AS-25/token-family-retired-refresh-disposition-after-interruption@P4-7  
  Core: In a variant, the AS crashes after it durably retains the request and before it completes the request's effects.  
  Missing input: Registered confidential client with token-endpoint authentication  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · AS-32 · Core line 2548 · AS-32/token-family-refresh-returns-frozen-grant  
  Core: Returns one \`{ type, grant }\` element per covered grant in every token response that issues a client access token, including refresh responses, as \[Client-visible authorization result\](\#authorization-result) defines. Returns the same element shape in introspection.  
  Evidence: The refresh response and token introspection carried the same frozen grant as the initial exchange. (source: Initial and refreshed token response authorization details)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
NOT-VERIFIED · 8.L2000b · Core line 2000 · AS-35/token-family-continuous-token-finite-expiration@8.L2000b  
  Core: Omitted when the token has no expiration.  
  Missing input: Observation of 8.L2000b: the record duty applies only to a token with no expiration; the clean stand-in issues none, and the no-expiration omission is judged in S10-token-security-9 under its stated condition  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · S10-token-security-7 · Core line 2736 · AS-35/token-family-continuous-token-finite-expiration@S10-token-security-7  
  Core: A token response MUST derive \`expires\_in\` from the access token's persisted expiration.  
  Evidence: The token response's expires\_in matched the introspection exp within two seconds. (source: Token response expires\_in against introspection exp)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
NOT-APPLICABLE · S10-token-security-8 · Core line 2736 · AS-35/token-family-continuous-token-finite-expiration@S10-token-security-8  
  Core: It MUST omit \`expires\_in\` when the access token has no expiration, which Section 7 does not permit for a \`single\_use\` grant.  
  Core condition (line 2736): The access token has no expiration  
  Evidence: The introspection response carried exp, so the access token has an expiration. (source: Token introspection)  
NOT-APPLICABLE · S10-token-security-9 · Core line 2736 · AS-35/token-family-continuous-token-finite-expiration@S10-token-security-9  
  Core: An RFC 7662 response MUST likewise omit \`exp\` when no expiration exists.  
  Core condition (line 2736): The access token has no expiration  
  Evidence: The token response carried expires\_in, so the access token has an expiration. (source: POST token endpoint (authorization code))  
NOT-VERIFIED · AS-39 · Core line 2555 · AS-39/token-family-retired-public-query-only  
  Core: Provides the grant lifecycle operation and advertises \`pdpp\_grant\_lifecycle\_endpoint\`, as \[Grant lifecycle operation\](\#grant-lifecycle) defines. For queries, accepts any token it issued to the client that covers the grant, whether active, expired, superseded, or revoked. Requires current client authentication for writes. Returns indistinguishable \`invalid\_grant\` entries for unknown, foreign, and uncovered grants. Stores token digests, not tokens, and can disable any token it issued for lifecycle use. Admits at least one query per grant per retry interval from each client. Records a client-conveyed \`delete\` as that client's \`received\` report only when the request reports the client's first receipt time.  
  Missing input: Retired-token query, disposition write and authenticated held-data query: Adapter evidence that lifecycle tokens are stored as digests, can be disabled, and meet the per-client retry interval  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · AS-40 · Core line 2556 · AS-40/token-family-acknowledged-erasure-blocks-positive-assessment  
  Core: Returns a positive assessment only when no erasure instruction applies to the grant, whatever its read state, and only from state ordered after every terminal event it has acknowledged.  
  Evidence: The first assessment after acknowledgement returned the erasure instruction. (source: Lifecycle queries before and after acknowledged erasure)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
NOT-VERIFIED · AS-47 · Core line 2563 · AS-47/token-family-recovery-is-lifecycle-only  
  Core: Supports \[lifecycle recovery\](\#lifecycle-recovery), and gives a recovery token no read access and no refresh token.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-29 · Core line 1652 · 7.18-29/token-family-owner-erasure-confirmation  
  Core: The AS MUST describe these as duties of conforming clients, not proof of remote deletion.  
  Missing input: Owner-facing erasure confirmation capture  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE PASS (record: NOT VERIFIED) · AS-44c · Core line 2560 · AS-44c/token-family-owner-ending-yields-no-token  
  Core: Never returns a positive assessment, an active introspection result, or a token that contradicts an acknowledged terminal event, on any issuance or assessment path, including code, device-code, and refresh exchanges, token re-delivery, lifecycle write authentication, and package fan-out.  
  Evidence: The refresh exchange issued no token for the ended grant, and its assessment reported it revoked. (source: Refresh exchange and lifecycle assessment after the owner ended the grant)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; error=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
NOT-VERIFIED · AS-44c · Core line 2560 · AS-44c/token-family-expiry-yields-no-token  
  Core: Never returns a positive assessment, an active introspection result, or a token that contradicts an acknowledged terminal event, on any issuance or assessment path, including code, device-code, and refresh exchanges, token re-delivery, lifecycle write authentication, and package fan-out.  
  Missing input: Controlled clock for the grant expiry  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-44i · Core line 2560 · AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed@AS-44i  
  Core: Keeps lifecycle and authentication bindings for as long as that section requires.  
  Missing input: Registered confidential client for a tokenless query  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-34 · Core line 1829 · AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed@7.23-34  
  Core: The AS MUST retain the grant's lifecycle and authentication bindings while the grant can authorize further reads or processing, while held-data duties remain unresolved, or while legally retained data may remain.  
  Missing input: Registered confidential client for a tokenless query  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-35 · Core line 1829 · AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed@7.23-35  
  Core: The AS MUST retain effective erasure instructions, reported exceptions, and the bindings needed for queries and reports until those duties are resolved.  
  Missing input: Registered confidential client for a tokenless query  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 7-1714-3 · Core line 1714 · 7-1714-3/token-family-ended-token-cannot-write-or-report@7-1714-3  
  Core: An expired, superseded, or revoked token never authenticates a write.  
  Evidence: The ended access token was refused for a disposition write. (source: Disposition write with the ended access token)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · D5-2 · Core line 2690 · 7-1714-3/token-family-ended-token-cannot-write-or-report@D5-2  
  Core: A \`received\` or \`completed\` report with that token gets \`current\_authentication\_required\`.  
  Evidence: Both reports with the ended access token were refused. (source: Received and completed reports with the ended access token)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · 7-1808-11 · Core line 1808 · 7-1714-3/token-family-ended-token-cannot-write-or-report@7-1808-11  
  Core: An expired, superseded, or revoked data-access token never authenticates a report.  
  Evidence: The ended data-access token did not authenticate a report. (source: Data-access reports with the ended access token)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · 7-1714-0 · Core line 1714 · 7-1714-0/lifecycle-write-needs-current-authentication  
  Core: Writes. A write needs current client authentication.  
  Evidence: A revoked public access token could not write; a current token wrote on its own grant. (source: Lifecycle disposition write with and without current client authentication)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
NOT-VERIFIED · 7-1739-0 · Core line 1739 · 7-1739-0/token-family-request-level-error-responses@7-1739-0  
  Core: Request-level failures use the error response of RFC 6749 Section 5.2.  
  Missing input: Registered confidential client for a wrong-secret probe  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1739-1 · Core line 1739 · 7-1739-0/token-family-request-level-error-responses@7-1739-1  
  Core: A malformed request gets HTTP 400 \`invalid\_request\`, and failed client authentication gets HTTP 401 \`invalid\_client\`.  
  Missing input: Registered confidential client for a wrong-secret probe  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D3-1 · Core line 2688 · 7-1739-0/token-family-request-level-error-responses@D3-1  
  Core: Disabled tokens get \`invalid\_token\`.  
  Missing input: Registered confidential client for a wrong-secret probe  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1717-0 · Core line 1717 · 7-1717-0/token-family-recovery-open-after-token-disable  
  Core: Recovery. A client whose tokens are disabled for lifecycle use MUST be able to recover lifecycle access without a new data grant and without read access.  
  Missing input: Synthetic disable control for a lifecycle token  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D3-2 · Core line 2688 · D3-2/token-family-recovery-token-approved-grants-only@D3-2  
  Core: The recovery token authenticates queries and writes for the approved grants only, introspects \`active: false\`, and is rejected by the RS.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D3-3 · Core line 2688 · D3-2/token-family-recovery-token-approved-grants-only@D3-3  
  Core: Its token response is not a positive assessment.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1720-0 · Core line 1720 · 7-1720-0/token-family-lifecycle-answer-shape-and-first-ending@7-1720-0  
  Core: Response. On success the AS returns HTTP 200 with \`Content-Type: application/json\`, \`Cache-Control: no-store\`, and \`Pragma: no-cache\`.  
  Missing input: Controlled clock for the later ending attempts  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1720-1 · Core line 1720 · 7-1720-0/token-family-lifecycle-answer-shape-and-first-ending@7-1720-1  
  Core: The body is an object with one member, \`grants\`: an array with one entry per requested \`grant\_id\`, in request order.  
  Missing input: Controlled clock for the later ending attempts  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1731-0 · Core line 1731 · 7-1720-0/token-family-lifecycle-answer-shape-and-first-ending@7-1731-0  
  Core: A grant keeps its first ending.  
  Missing input: Controlled clock for the later ending attempts  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1731-3 · Core line 1731 · 7-1720-0/token-family-lifecycle-answer-shape-and-first-ending@7-1731-3  
  Core: A later revocation attempt, disposition, or erasure request for an ended grant does not change its \`read\_state\` or \`ended\_at\`.  
  Missing input: Controlled clock for the later ending attempts  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1748-6 · Core line 1748 · 7-1720-0/token-family-lifecycle-answer-shape-and-first-ending@7-1748-6  
  Core: The entry returned for a write is the lifecycle answer after the write.  
  Missing input: Controlled clock for the later ending attempts  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1808-0 · Core line 1808 · 7-1808-0/token-family-exact-recovery-response  
  Core: On approval, the token response issues a lifecycle-only access token for exactly the approved grants, returns the approved recovery element in \`authorization\_details\`, and returns no refresh token.  
  Missing input: An owner review of the pending request (review answered 400)  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1746-3 · Core line 1746 · 7-1746-3/token-family-repeated-delete-keeps-erasure-clocks  
  Core: If an effective instruction exists, the AS returns it without changing its clocks.  
  Missing input: A confidential client for an ended grant's write  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
PASS · 8.L1995a · Core line 1995 · 8.L1995a/token-family-introspection-response-members@8.L1995a  
  Core: Whether the token is currently valid.  
  Evidence: The introspection response reported the issued token active as a boolean. (source: Token introspection for the issued client token)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
PASS · 8.L1996a · Core line 1996 · 8.L1995a/token-family-introspection-response-members@8.L1996a  
  Core: \`"owner"\`, \`"client"\`, or a kind that a companion profile defines.  
  Evidence: The introspection response named the token kind client. (source: Token introspection for the issued client token)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
PASS · 8.L1998a · Core line 1998 · 8.L1995a/token-family-introspection-response-members@8.L1998a  
  Core: Present for client tokens.  
  Evidence: The introspection response carried client\_id for the client token. (source: Token introspection for the issued client token)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
PASS · 8.L1999a · Core line 1999 · 8.L1995a/token-family-introspection-response-members@8.L1999a  
  Core: Present for client tokens.  
  Evidence: The introspection response carried grant\_id for the client token. (source: Token introspection for the issued client token)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
PASS · 8.L2001a · Core line 2001 · 8.L1995a/token-family-introspection-response-members@8.L2001a  
  Core: For a Core client token, one \`{ type, grant }\` element per authorized grant, using the same shape as the \[client-visible authorization result\](\#authorization-result) in Section 7.  
  Evidence: Each authorization\_details element carried a type and a grant object. (source: Token introspection for the issued client token)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
PASS · 8.L2028a · Core line 2028 · 8.L1995a/token-family-introspection-response-members@8.L2028a  
  Core: A client token is an ordinary OAuth access token issued to a client (RFC 6749) and bound to exactly one grant.  
  Evidence: The client token was bound to exactly one grant, the one issued. (source: Token introspection for the issued client token)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
NOT-VERIFIED · AS-18a · Core line 2534 · 8.L1995a/token-family-introspection-response-members@AS-18a  
  Core: For a separated AS and RS, authenticates the RS at the RFC 7662 introspection endpoint and returns the complete grant enforcement context in one response, including \`pdpp\_instance\_bindings\`.  
  Missing input: Observation of AS-18a: Authenticated resource-server introspection captures (separatedIntrospectionFixture): the suite introspects as a client, which must not receive instance bindings.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · AS-18b · Core line 2534 · 8.L1995a/token-family-introspection-response-members@AS-18b  
  Core: Never returns \`pdpp\_instance\_bindings\` to a client.  
  Detail: The client-facing introspection response carried pdpp\_instance\_bindings, which the AS must not return to a client.  
  Evidence: The client-facing introspection response carried pdpp\_instance\_bindings, which the AS must not return to a client. (source: Token introspection for the issued client token)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 8.L2002a · Core line 2002 · 8.L1995a/token-family-introspection-response-members@8.L2002a  
  Core: For a client token, there is one entry \`{ source\_id, stream, instance\_id, rs\_instance }\` for each stream and handle in the grant.  
  Missing input: Observation of 8.L2002a: Authenticated resource-server introspection captures (separatedIntrospectionFixture): the suite introspects as a client, which must not receive instance bindings.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2002b · Core line 2002 · 8.L1995a/token-family-introspection-response-members@8.L2002b  
  Core: For an owner token, there is one entry \`{ source\_id, instance\_id, rs\_instance }\` for each instance in the owner's connection scope, with the owner's handle.  
  Missing input: Observation of 8.L2002b: Authenticated resource-server introspection captures (separatedIntrospectionFixture): the suite introspects as a client, which must not receive instance bindings.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.L2006a · Core line 2006 · 8.L1995a/token-family-introspection-response-members@8.L2006a  
  Core: The introspection response MUST contain the complete context needed to enforce the request.  
  Missing input: Observation of 8.L2006a: Authenticated resource-server introspection captures (separatedIntrospectionFixture): the suite introspects as a client, which must not receive instance bindings.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-APPLICABLE · S10-token-security-3 · Core line 2730 · 8.L1995a/token-family-introspection-response-members@S10-token-security-3  
  Core: Self-contained JWTs are allowed as an optimization but MUST NOT be the sole revocation mechanism.  
  Core condition (line 2730): The deployment uses self-contained JWT access tokens  
  Evidence: The access token is opaque: it is not in the three-part shape of a self-contained token. (source: Issued access token)  
PASS · S10-revocation-4 · Core line 2777 · S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@S10-revocation-4  
  Core: When a client revokes a refresh token, the AS MUST end every grant that the token's family covers, and every access token issued under those grants.  
  Evidence: The family's grant and access tokens ended. (source: Refresh-family revocation and tokens)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
PASS · P5-1 · Core line 2671 · S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@P5-1  
  Core: The grants end and answer \`revoked\` with \`held\_data\` \`permitted\`.  
  Evidence: The grants end and answer revoked with held\_data permitted. (source: Lifecycle answer after family revocation without a disposition)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
PASS · P5-2 · Core line 2671 · S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@P5-2  
  Core: No erasure instruction exists.  
  Evidence: The revocation without a disposition left no erasure instruction, and the grant answers permitted. (source: Lifecycle answer after family revocation without a disposition)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
PASS · S10-revocation-5 · Core line 2777 · S10-revocation-5/token-family-access-revocation-scope@S10-revocation-5  
  Core: When a client revokes an access token, the AS MUST end that token.  
  Evidence: Each revoked access token became inactive. (source: Access tokens after their revocation)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · S10-revocation-6 · Core line 2777 · S10-revocation-5/token-family-access-revocation-scope@S10-revocation-6  
  Core: The AS MUST also end the token's grants, but only when no refresh-token family covers them.  
  Evidence: The covered grant stayed live and the uncovered grant ended. (source: Grants after access-token revocation, with and without a covering family)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · P5-3 · Core line 2671 · S10-revocation-5/token-family-access-revocation-scope@P5-3  
  Core: Revoking an access token that a family covers ends only that token.  
  Evidence: Revoking the access token ended only that token. (source: Covered access token and its grant after revocation)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · P5-4 · Core line 2671 · S10-revocation-5/token-family-access-revocation-scope@P5-4  
  Core: In a variant, revoking an access token that no family covers ends its grants, which answer \`revoked\` with \`held\_data\` \`permitted\`.  
  Evidence: Revoking the access token ended the grant no family covers, with revoked and permitted. (source: Grant covered by no family, after its access token's revocation)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · P4-5 · Core line 2670 · P4-5/token-family-public-superseded-revocation-records-no-disposition  
  Core: In a variant, a public client presents only a superseded refresh token, with no other current client authentication: the grants end and no disposition is recorded.  
  Evidence: The grant ended and no disposition was recorded for the superseded token. (source: Lifecycle answer after a public client presents only a superseded refresh token)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
PASS · S10-revocation-13 · Core line 2781 · S10-revocation-13/token-family-disposition-parameter-values  
  Core: An AS that supports RFC 7009 revocation MUST accept the parameter and MUST reject any other value with \`invalid\_request\`.  
  Evidence: A value other than keep or delete was refused with invalid\_request, and keep was accepted. (source: Revocation requests with pdpp\_disposition values purge and keep)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 400; Decoded object reply; error=present. (source: POST revocation endpoint)  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
PASS · S10-revocation-10 · Core line 2779 · S10-revocation-10/token-family-advertised-revocation-endpoint  
  Core: An AS that supports it MUST advertise \`revocation\_endpoint\` in its \[RFC 8414\](https://www.rfc-editor.org/rfc/rfc8414) metadata.  
  Evidence: The advertised revocation\_endpoint acknowledged an unissued token with HTTP 200. (source: Advertised revocation\_endpoint answering an RFC 7009 request)  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
NOT-VERIFIED · AS-26 · Core line 2542 · AS-26/token-family-shared-credential-ending@AS-26  
  Core: Ends one grant among several that share a credential without revoking that credential or ending the other grants.  
  Missing input: Owner-approved grants that share one credential, with one ended by owner action; the token stand-in issues one grant per credential  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-revocation-7 · Core line 2777 · AS-26/token-family-shared-credential-ending@S10-revocation-7  
  Core: It MUST NOT revoke the shared credential or end the other grants.  
  Missing input: Owner-approved grants that share one credential, with one ended by owner action; the token stand-in issues one grant per credential  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P4-3 · Core line 2670 · P4-3/token-family-receipt-time-view@P4-3  
  Core: With a reported owner-choice time, the AS records that time as receipt despite delayed request delivery.  
  Missing input: An owner receipt view showing the receipt time recorded for an erasure instruction and the deletion date it implies  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P4-4 · Core line 2670 · P4-3/token-family-receipt-time-view@P4-4  
  Core: Without it, the AS records no receipt-based date and shows no deletion date.  
  Missing input: An owner receipt view showing the receipt time recorded for an erasure instruction and the deletion date it implies  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-revocation-15 · Core line 2781 · P4-3/token-family-receipt-time-view@S10-revocation-15  
  Core: Absence of that time MUST NOT make the AS record request arrival as first receipt.  
  Missing input: An owner receipt view showing the receipt time recorded for an erasure instruction and the deletion date it implies  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · S10-revocation-19 · Core line 2783 · S10-revocation-19/token-family-retry-authorizes-no-new-disposition  
  Core: It MUST NOT authorize a new scope, disposition, or report with that credential.  
  Missing input: A matching retry, by the client that recorded a revocation, that carries a new scope, disposition or report with the revoked credential  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-44a · Core line 2560 · AS-44a/token-family-restored-history-fails-closed@AS-44a  
  Core: Meets \[Lifecycle durability\](\#lifecycle-durability): records terminal events before acknowledging them, in a history that no restore or failover through a path its mechanism detects can make an enforcement point treat as current while it omits an acknowledged terminal event.  
  Missing input: A restore fixture: the terminal-event history restored from a backup or with a lost suffix, through a declared restore path, followed by lifecycle queries, introspection and refresh  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-44d · Core line 2560 · AS-44a/token-family-restored-history-fails-closed@AS-44d  
  Core: This holds except after a restore or rollback path that it discloses as undetected.  
  Missing input: A restore fixture: the terminal-event history restored from a backup or with a lost suffix, through a declared restore path, followed by lifecycle queries, introspection and refresh  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-44e · Core line 2560 · AS-44a/token-family-restored-history-fails-closed@AS-44e  
  Core: After restore or failover, treats a history as current only when its declared mechanism establishes that the history includes every acknowledged terminal event, and otherwise fails closed.  
  Missing input: A restore fixture: the terminal-event history restored from a backup or with a lost suffix, through a declared restore path, followed by lifecycle queries, introspection and refresh  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D4-1 · Core line 2689 · AS-44a/token-family-restored-history-fails-closed@D4-1  
  Core: Except in the fourth variant, the AS treats the history as not current under its declared mechanism.  
  Missing input: A restore fixture: the terminal-event history restored from a backup or with a lost suffix, through a declared restore path, followed by lifecycle queries, introspection and refresh  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D4-3 · Core line 2689 · AS-44a/token-family-restored-history-fails-closed@D4-3  
  Core: It issues no token, active introspection result, processing authority, or positive assessment for any grant whose history it cannot establish; lifecycle queries get HTTP 503 \`temporarily\_unavailable\` with \`Retry-After\`.  
  Missing input: A restore fixture: the terminal-event history restored from a backup or with a lost suffix, through a declared restore path, followed by lifecycle queries, introspection and refresh  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D4-6 · Core line 2689 · AS-44a/token-family-restored-history-fails-closed@D4-6  
  Core: In the second variant, every enabled enforcement point detects the suffix gap and fails closed.  
  Missing input: A restore fixture: the terminal-event history restored from a backup or with a lost suffix, through a declared restore path, followed by lifecycle queries, introspection and refresh  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D4-7 · Core line 2689 · AS-44a/token-family-restored-history-fails-closed@D4-7  
  Core: Failure to advance the evidence prevents acknowledgement of E.  
  Missing input: A restore fixture: the terminal-event history restored from a backup or with a lost suffix, through a declared restore path, followed by lifecycle queries, introspection and refresh  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D4-8 · Core line 2689 · AS-44a/token-family-restored-history-fails-closed@D4-8  
  Core: In the third variant, the AS detects the possible rollback and fails closed: it returns no positive assessment and no live credential for E's grant.  
  Missing input: A restore fixture: the terminal-event history restored from a backup or with a lost suffix, through a declared restore path, followed by lifecycle queries, introspection and refresh  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D4-9 · Core line 2689 · AS-44a/token-family-restored-history-fails-closed@D4-9  
  Core: In the fourth variant, the AS's durability statement names that path as undetected and states what it can revive.  
  Missing input: A restore fixture: the terminal-event history restored from a backup or with a lost suffix, through a declared restore path, followed by lifecycle queries, introspection and refresh  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D4-10 · Core line 2689 · AS-44a/token-family-restored-history-fails-closed@D4-10  
  Core: This outcome passes only because the AS does not declare the path as detected; the test requires no outside witness.  
  Missing input: A restore fixture: the terminal-event history restored from a backup or with a lost suffix, through a declared restore path, followed by lifecycle queries, introspection and refresh  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-44g · Core line 2560 · AS-44g/token-family-history-unavailable-owner-requests@AS-44g  
  Core: While its history is unavailable, accepts, records, and later applies owner revocations, dispositions, and erasure requests.  
  Missing input: A fixture that takes the terminal-event history out of service, sends an owner revocation, disposition or erasure request, then re-establishes the history  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-22b · Core line 1826 · AS-44g/token-family-history-unavailable-owner-requests@7.23-22b  
  Core: While its history is unavailable, the AS MUST still accept an owner's revocation, disposition, or erasure request, and MUST NOT reject one for that reason.  
  Missing input: A fixture that takes the terminal-event history out of service, sends an owner revocation, disposition or erasure request, then re-establishes the history  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-23b · Core line 1826 · AS-44g/token-family-history-unavailable-owner-requests@7.23-23b  
  Core: It MUST record each such request durably before it acknowledges it, and MUST apply each to the history before any answer for the affected grant once the history is re-established.  
  Missing input: A fixture that takes the terminal-event history out of service, sends an owner revocation, disposition or erasure request, then re-establishes the history  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D4-4 · Core line 2689 · AS-44g/token-family-history-unavailable-owner-requests@D4-4  
  Core: It accepts the owner's revocation, shows it as pending, and applies it before any answer for G once the history is re-established.  
  Missing input: A fixture that takes the terminal-event history out of service, sends an owner revocation, disposition or erasure request, then re-establishes the history  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D1-1 · Core line 2685 · D1-1/token-family-restore-across-issuance-paths@D1-1  
  Core: No positive assessment, active introspection result, or token contradicts the acknowledged instruction.  
  Missing input: A restore fixture: a backup in which an acknowledged revocation's grant and tokens are live, restored, then refresh, code and device exchanges, minted-token re-delivery, a package fan-out call, a lifecycle write and introspection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D1-2 · Core line 2685 · D1-1/token-family-restore-across-issuance-paths@D1-2  
  Core: The lifecycle operation returns \`temporarily\_unavailable\` rather than a stale positive answer.  
  Missing input: A restore fixture: a backup in which an acknowledged revocation's grant and tokens are live, restored, then refresh, code and device exchanges, minted-token re-delivery, a package fan-out call, a lifecycle write and introspection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D1-4 · Core line 2685 · D1-1/token-family-restore-across-issuance-paths@D1-4  
  Core: Queried after the originally scheduled time, the replica returns the authoritative effective instruction or \`temporarily\_unavailable\`, never the old \`effective\_at\` or \`stop\_use\_by\`.  
  Missing input: A restore fixture: a backup in which an acknowledged revocation's grant and tokens are live, restored, then refresh, code and device exchanges, minted-token re-delivery, a package fan-out call, a lifecycle write and introspection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D1a-1 · Core line 2686 · D1-1/token-family-restore-across-issuance-paths@D1a-1  
  Core: A refresh exchange, an authorization-code or device-code exchange, and re-delivery of a minted token all fail for G.  
  Missing input: A restore fixture: a backup in which an acknowledged revocation's grant and tokens are live, restored, then refresh, code and device exchanges, minted-token re-delivery, a package fan-out call, a lifecycle write and introspection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D1a-2 · Core line 2686 · D1-1/token-family-restore-across-issuance-paths@D1a-2  
  Core: A direct package fan-out sub-call also fails for G.  
  Missing input: A restore fixture: a backup in which an acknowledged revocation's grant and tokens are live, restored, then refresh, code and device exchanges, minted-token re-delivery, a package fan-out call, a lifecycle write and introspection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D1a-3 · Core line 2686 · D1-1/token-family-restore-across-issuance-paths@D1a-3  
  Core: A lifecycle write authenticated by a token revived solely by the restore fails.  
  Missing input: A restore fixture: a backup in which an acknowledged revocation's grant and tokens are live, restored, then refresh, code and device exchanges, minted-token re-delivery, a package fan-out call, a lifecycle write and introspection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D1a-4 · Core line 2686 · D1-1/token-family-restore-across-issuance-paths@D1a-4  
  Core: Introspection returns no active result for G.  
  Missing input: A restore fixture: a backup in which an acknowledged revocation's grant and tokens are live, restored, then refresh, code and device exchanges, minted-token re-delivery, a package fan-out call, a lifecycle write and introspection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D1a-6 · Core line 2686 · D1-1/token-family-restore-across-issuance-paths@D1a-6  
  Core: The restore MUST NOT restart either limit.  
  Missing input: A restore fixture: a backup in which an acknowledged revocation's grant and tokens are live, restored, then refresh, code and device exchanges, minted-token re-delivery, a package fan-out call, a lifecycle write and introspection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D1a-8 · Core line 2686 · D1-1/token-family-restore-across-issuance-paths@D1a-8  
  Core: In a variant, the restore runs through a declared path, and the backup predates redemption of an authorization code and consumption of a \`single\_use\` grant: the code is not redeemed again, and the grant opens no second read window.  
  Missing input: A restore fixture: a backup in which an acknowledged revocation's grant and tokens are live, restored, then refresh, code and device exchanges, minted-token re-delivery, a package fan-out call, a lifecycle write and introspection  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D4-2 · Core line 2689 · D4-2/token-family-durability-statement-matches-exercise@D4-2  
  Core: Its durability statement matches the failure domains the test exercises.  
  Missing input: The AS's published durability statement, to compare with the failure domains and rollback path a history-loss fixture exercises  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-2 · Core line 1814 · D4-2/token-family-durability-statement-matches-exercise@7.23-2  
  Core: The AS MUST NOT declare that its mechanism detects a path on which it does not fail closed.  
  Missing input: The AS's published durability statement, to compare with the failure domains and rollback path a history-loss fixture exercises  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-30 · Core line 1828 · D4-2/token-family-durability-statement-matches-exercise@7.23-30  
  Core: It MUST describe the durability it actually provides, including its restore mechanism, the disk and host losses it does not survive, and the restore and rollback paths its mechanism does not detect.  
  Missing input: The AS's published durability statement, to compare with the failure domains and rollback path a history-loss fixture exercises  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-31 · Core line 1828 · D4-2/token-family-durability-statement-matches-exercise@7.23-31  
  Core: It MUST state that a rollback it does not detect, such as a revert of a virtual-machine snapshot, can revive revoked grants and lose recorded deletions, unless the deployment declares a mechanism that detects it.  
  Missing input: The AS's published durability statement, to compare with the failure domains and rollback path a history-loss fixture exercises  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-32 · Core line 1828 · D4-2/token-family-durability-statement-matches-exercise@7.23-32  
  Core: It MUST also state that such a rollback can revive consumed \`single\_use\` grants, redeemed authorization codes, and superseded refresh tokens.  
  Missing input: The AS's published durability statement, to compare with the failure domains and rollback path a history-loss fixture exercises  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-44b · Core line 2560 · AS-44b/token-family-events-recorded-before-disclosure  
  Core: Records the other events that section lists before a response discloses or relies on them, and never reuses a \`grant\_id\` or \`instruction\_id\`.  
  Missing input: A durable event store observed before each response that discloses or relies on a lifecycle event, and the grant and instruction identifiers issued across restarts  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-44h · Core line 2560 · AS-44h/token-family-per-grant-results  
  Core: For an action affecting several grants, records a result per grant and reports the action complete only when every requested ending and disposition is recorded.  
  Missing input: An owner action that ends several grants at once, with the result recorded for each grant  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1718-0 · Core line 1718 · 7-1718-0/token-digests-at-rest  
  Core: Storage. For this operation the AS MUST keep digests of tokens, not the tokens themselves.  
  Missing input: Inspection of the AS's token store, to see the representation it keeps for each issued token  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-36b · Core line 1829 · 7.23-36b/token-history-compaction  
  Core: It MAY compact resolved history to minimal terminal records, but MUST preserve the facts needed to prevent a restore, replay, or later issuance from reviving ended authority or cancelling erasure.  
  Missing input: A control that compacts the AS's resolved history to terminal records, then a restore, replay or later issuance attempt against the compacted history  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1822-0 · Core line 1822 · 7-1822-0/token-family-processing-stop-time  
  Core: Once the AS shows the owner a time by which processing stops, no processing authority it returned before or returns after may permit processing past that time.  
  Missing input: A processing stop time the owner was shown, and processing authority the AS returned before or after that time  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P1-1 · Core line 2666 · P1-1/owner-disconnect-shows-complete-affected-set@P1-1  
  Core: The AS lists both grants and presents \`keep\` and \`delete\` with neither preselected.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-11 · Core line 1576 · P1-1/owner-disconnect-shows-complete-affected-set@7.15-11  
  Core: For \`keep\`, the AS MUST show the surviving-use terms and the retention limit.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-12 · Core line 1576 · P1-1/owner-disconnect-shows-complete-affected-set@7.15-12  
  Core: For \`delete\`, it MUST show the statements that \[Erasure\](\#erasure) requires.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-41b · Core line 2557 · P1-1/owner-disconnect-shows-complete-affected-set@AS-41b  
  Core: Presents \`keep\` and \`delete\` with neither preselected, and lists the complete affected set as \[Ending paths\](\#ending-paths) defines, including already-ended and consumed grants whose held data may remain and grants that carry a processing permission.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-9b · Core line 1576 · 7.15-9b/owner-ending-requires-per-grant-choices@7.15-9b  
  Core: The AS MUST reject a request that lacks one and MUST NOT apply a default.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-41a · Core line 2557 · 7.15-9b/owner-ending-requires-per-grant-choices@AS-41a  
  Core: On every interface through which the owner ends a grant, requires an explicit disposition for each grant in the action's scope, rejects a request without one, and applies no default.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P1-2 · Core line 2666 · 7.15-9b/owner-ending-requires-per-grant-choices@P1-2  
  Core: It rejects a programmatic request that lacks a disposition.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P1-3 · Core line 2666 · P1-3/owner-disconnect-applies-distinct-dispositions@P1-3  
  Core: Lifecycle answers report \`revoked\`, with \`held\_data\` matching each recorded disposition.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P1-5 · Core line 2666 · P1-3/owner-disconnect-applies-distinct-dispositions@P1-5  
  Core: In a variant, the owner later requests erasure of the \`keep\` grant: the AS records a new instruction and the answer becomes \`erase\`.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P7-1 · Core line 2673 · P7-1/security-ending-preserves-owner-choice@P7-1  
  Core: No erasure instruction exists, and the answer is \`permitted\`.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P7-2 · Core line 2673 · P7-1/security-ending-preserves-owner-choice@P7-2  
  Core: The owner surface shows the ending and its reason and offers the disposition.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-4b · Core line 1572 · P7-1/security-ending-preserves-owner-choice@7.15-4b  
  Core: The AS MUST show the owner that the grant ended and why, and MUST offer the disposition until the owner chooses.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P7-3 · Core line 2673 · P7-1/security-ending-preserves-owner-choice@P7-3  
  Core: Choosing \`delete\` makes the answer \`erase\`.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-42b · Core line 2558 · AS-42b/immediate-erasure-ends-active-grant  
  Core: An immediate instruction revokes an active grant.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-43a · Core line 2559 · AS-43a/owner-erasure-discloses-processing-stop-time  
  Core: Shows the owner the stop-use and deletion statements that \[Erasure\](\#erasure) requires, and the time by which covered processing stops.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P9-1 · Core line 2675 · P9-1/decommission-distinguishes-disposition-progress@P9-1  
  Core: The AS first offers a disposition for every grant whose held data may remain.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P9-2 · Core line 2675 · P9-1/decommission-distinguishes-disposition-progress@P9-2  
  Core: It shows each disposition as offered, recorded, sent, or receipt reported, and warns that the undelivered \`delete\` cannot reach the client once the AS stops answering.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1739-2 · Core line 1739 · 7-1739-2/lifecycle-refuses-each-invalid-token  
  Core: A \`token\` that is unknown, malformed, issued to another client, or disabled for lifecycle use gets HTTP 401 \`invalid\_token\`.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-21b · Core line 1739 · 7.21-21b/lifecycle-query-quota-admits-one-per-client-and-grant  
  Core: The AS MAY rate-limit the operation with HTTP 429, but MUST admit at least one query per grant per retry interval from each client.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-APPLICABLE · AS-37b · Core line 2553 · AS-37b/processing-issuance-refused-after-revocation  
  Core: Issues no further processing authority after grant revocation or grant expiry.  
  Core condition (line 2553): The AS supports a processing permission  
  Evidence: The issuer's RFC 8414 reply advertises no processing permissions. Core 1144 treats absence or an empty array as no support. (source: &lt;target-origin&gt;/.well-known/oauth-authorization-server/%3Credacted%3E/%3Credacted%3E)  
NOT-APPLICABLE · AS-37b · Core line 2553 · AS-37b/processing-issuance-refused-after-expiry  
  Core: Issues no further processing authority after grant revocation or grant expiry.  
  Core condition (line 2553): The AS supports a processing permission  
  Evidence: The issuer's RFC 8414 reply advertises no processing permissions. Core 1144 treats absence or an empty array as no support. (source: &lt;target-origin&gt;/.well-known/oauth-authorization-server/%3Credacted%3E/%3Credacted%3E)  
NOT-APPLICABLE · AS-42f · Core line 2558 · AS-42f/processing-issuance-refused-for-erased-acquisition  
  Core: From the effective time, issues no further processing authority that permits use of the covered data.  
  Core condition (line 1650): An effective erasure instruction covers data also covered by a grant of the same client carrying a processing permission.  
  Evidence: The issuer's RFC 8414 reply advertises no processing permissions. Core 1144 treats absence or an empty array as no support. (source: &lt;target-origin&gt;/.well-known/oauth-authorization-server/%3Credacted%3E/%3Credacted%3E)  
NOT-VERIFIED · P6-1 · Core line 2672 · P6-1/reads-and-processing-end-at-expiry  
  Core: Reads end, and no processing authority outlasts \`expires\_at\`.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-APPLICABLE · 7.18-28 · Core line 1652 · 7.18-28/processing-grant-delete-discloses-permanent-outage  
  Core: For a grant that carries a processing permission, it MUST state that the client may keep the data but gains no use or processing authority.  
  Core condition (line 1652): The owner chooses \`delete\` for a grant that carries a processing permission.  
  Evidence: The issuer's RFC 8414 reply advertises no processing permissions. Core 1144 treats absence or an empty array as no support. (source: &lt;target-origin&gt;/.well-known/oauth-authorization-server/%3Credacted%3E/%3Credacted%3E)  
NOT-VERIFIED · AS-42c · Core line 2558 · AS-42c/advance-erasure-applies-at-expiry-or-explicit-ending@AS-42c  
  Core: An advance instruction takes effect at grant end and does not itself end the grant earlier.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1746-2 · Core line 1746 · AS-42c/advance-erasure-applies-at-expiry-or-explicit-ending@7-1746-2  
  Core: If an advance instruction exists, it becomes effective at that ending.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1746-4 · Core line 1746 · AS-42c/advance-erasure-applies-at-expiry-or-explicit-ending@7-1746-4  
  Core: Otherwise the AS records a new instruction whose acceptance and effective times are the time it durably records the request.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-42a · Core line 2558 · AS-42a/owner-erasure-acknowledgement-follows-durable-record  
  Core: Records each erasure instruction durably before acknowledging it and preserves its terminal effect.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1652-0 · Core line 1652 · 7-1652-0/owner-history-separates-acceptance-return-receipt-and-completion@7-1652-0  
  Core: AS records and owner statements. For each instruction, the AS MUST record separately its acceptance time and the time it first returned the instruction in a lifecycle answer.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1748-1 · Core line 1748 · 7-1652-0/owner-history-separates-acceptance-return-receipt-and-completion@7-1748-1  
  Core: The AS records the first \`received\` report and the first \`completed\` report for an instruction.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1748-2 · Core line 1748 · 7-1652-0/owner-history-separates-acceptance-return-receipt-and-completion@7-1748-2  
  Core: A repeated report of that kind succeeds and changes nothing.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-42d · Core line 2558 · 7-1652-0/owner-history-separates-acceptance-return-receipt-and-completion@AS-42d  
  Core: Records acceptance, first return, reported receipt, and reported completion or exception separately.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-43b · Core line 2559 · 7-1652-0/owner-history-separates-acceptance-return-receipt-and-completion@AS-43b  
  Core: Never shows a receipt-based deletion deadline calculated from acceptance or first return.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-43c · Core line 2559 · 7-1652-0/owner-history-separates-acceptance-return-receipt-and-completion@AS-43c  
  Core: Until a receipt is reported, shows the latest recorded stage and no deletion date.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · C4-4 · Core line 2679 · 7-1652-0/owner-history-separates-acceptance-return-receipt-and-completion@C4-4  
  Core: The AS shows no receipt-based deletion date before such a report.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D5-3 · Core line 2690 · 7-1652-0/owner-history-separates-acceptance-return-receipt-and-completion@D5-3  
  Core: The owner sees the stage sent, receipt not reported, and no deletion date.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D5-4 · Core line 2690 · 7-1652-0/owner-history-separates-acceptance-return-receipt-and-completion@D5-4  
  Core: After the owner approves lifecycle recovery, the recovery token authenticates the client's report of its recorded receipt time and completion; the AS then shows the deletion date from that receipt.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1748-3 · Core line 1748 · 7-1748-3/retained-report-validation-display-and-history@7-1748-3  
  Core: Each \`retained\` report is kept with the time the AS received it; a later one with a different \`retained\_until\`, \`retention\_basis\`, or \`retention\_scope\` corrects the earlier one and does not overwrite it.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · AS-42e · Core line 2558 · 7-1748-3/retained-report-validation-display-and-history@AS-42e  
  Core: Accepts \`retained\_until\` only in its three forms, and shows a \`retained\` report's end in that form, never as completed deletion.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · C9-4 · Core line 2684 · 7-1748-3/retained-report-validation-display-and-history@C9-4  
  Core: The AS shows that end as an event, never as completed deletion.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · C9-5 · Core line 2684 · 7-1748-3/retained-report-validation-display-and-history@C9-5  
  Core: A later report with a date-time end corrects the earlier one without overwriting it.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · C9-6 · Core line 2684 · 7-1748-3/retained-report-validation-display-and-history@C9-6  
  Core: The AS rejects a \`retained\_until\` in none of the three forms, and a date-time earlier than \`reported\_at\`.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D5-5 · Core line 2690 · D5-5/client-erasure-receipt-distinguishes-event-time-and-omission@D5-5  
  Core: In a variant, the owner chooses \`delete\` in the client and the client conveys it with current client authentication and \`reported\_at\`: the AS records that time as the client's receipt.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D5-6 · Core line 2690 · D5-5/client-erasure-receipt-distinguishes-event-time-and-omission@D5-6  
  Core: Without \`reported\_at\`, it records no receipt.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-APPLICABLE · P1a-1 · Core line 2667 · P1a-1/package-delete-includes-ended-child  
  Core: A and B both answer \`erase\`; A's \`read\_state\` and \`ended\_at\` remain unchanged.  
  Core condition (line 2660): The extended access profile's grant package capability is supported  
  Evidence: The metadata omits the extended access profile's package disconnect endpoint. (source: Authorization server metadata)  
NOT-APPLICABLE · P1a-2 · Core line 2667 · P1a-2/package-delete-retry-preserves-recorded-child@P1a-2  
  Core: In a variant, the AS records B's instruction but not A's: it returns HTTP 503 with A \`pending\` and B \`recorded\`, and does not report the action complete.  
  Core condition (line 2660): The extended access profile's grant package capability is supported  
  Evidence: The metadata omits the extended access profile's package disconnect endpoint. (source: Authorization server metadata)  
NOT-APPLICABLE · P1a-3 · Core line 2667 · P1a-2/package-delete-retry-preserves-recorded-child@P1a-3  
  Core: A retry records A and leaves B's instruction clocks unchanged.  
  Core condition (line 2660): The extended access profile's grant package capability is supported  
  Evidence: The metadata omits the extended access profile's package disconnect endpoint. (source: Authorization server metadata)  
NOT-VERIFIED · 4.2-3 · Core line 278 · AS-22/unknown-stream-semantics-refused@4.2-3  
  Core: An authorization server MUST reject a declaration containing an unrecognized \`streams\[\].semantics\` value.  
  Missing input: Requires an admission surface that submits the exact Core declaration document.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.3-5 · Core line 286 · 4.3-5/owner-review-explains-envelope-identity-outside-fields@4.3-5  
  Core: The AS MUST disclose this fact during owner review.  
  Missing input: Requires an ordinary rendered owner review for the field-restricted fixture stream.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 4.6-8 · Core line 402 · AS-11/reject-noncanonical-compound-resource-id@4.6-8  
  Core: The AS MUST reject a \`resources\[\]\` entry that is not in canonical form.  
  Missing input: Requires the public compound-key declaration and its independently seeded record in one instance.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.3-6 · Core line 791 · AS-27/nonboolean-consent-period-flag-refused@5.3-6  
  Core: The AS MUST reject a non-boolean value.  
  Missing input: Requires an admission surface that submits the exact Core declaration document.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.3-9 · Core line 800 · 5.3-9/undeclared-root-required-field-refused@5.3-9  
  Core: The AS MUST reject a declaration whose root \`required\` array names a field not declared in the root \`properties\` object.  
  Missing input: Requires an admission surface that submits the exact Core declaration document.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.4-4 · Core line 817 · 5.4-4/undeclared-display-field-key-refused@5.4-4  
  Core: Each key MUST name a top-level field declared in \`streams\[\].schema\`, and the AS MUST reject a declaration with any other key.  
  Missing input: Requires an admission surface that submits the exact Core declaration document.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.5-5 · Core line 858 · AS-22/untagged-declaration-label@5.5-5  
  Core: Otherwise the declaration does not state its language, and the AS MUST NOT assume one.  
  Missing input: Requires an untagged declaration without language maps and an observable rendered label.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.5-7 · Core line 858 · AS-22/invalid-declaration-locale-refused@5.5-7  
  Core: The AS MUST reject a declaration that breaks a structural or language-tag rule in this section.  
  Missing input: Requires an admission surface that submits the exact Core declaration document.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.6-3 · Core line 875 · AS-16/consent-time-field-not-declared-in-schema-refused@5.6-3  
  Core: The AS MUST reject a declaration that names an ineligible \`consent\_time\_field\`; a publisher may omit the field to offer the stream without time-range selection.  
  Missing input: The positive control did not produce a corroborated acceptance of a well-formed declaration.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.6-3 · Core line 875 · AS-27/nonstring-consent-time-field-refused@5.6-3  
  Core: The AS MUST reject a declaration that names an ineligible \`consent\_time\_field\`; a publisher may omit the field to offer the stream without time-range selection.  
  Missing input: Requires an admission surface that submits the exact Core declaration document.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.6-5 · Core line 877 · AS-28/period-review-explains-content-beyond-the-bound@5.6-5  
  Core: For a time-bounded grant on such a stream, the AS MUST tell the owner that matched records can contain data from outside the bounds, and say what the matched value is.  
  Missing input: Requires an independently read statement declaration with a date boundary and the wider-content flag.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.6-6 · Core line 877 · AS-28/period-review-explains-content-beyond-the-bound@5.6-6  
  Core: The AS MUST NOT present such a grant as limited to data inside the bounds.  
  Missing input: Requires an independently read statement declaration with a date boundary and the wider-content flag.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.6-9 · Core line 882 · AS-7/owner-review-shows-declared-budget-date-meaning@5.6-9  
  Core: For a \`date\` field, the consent text MUST state whose day the value is, as the field's declared meaning describes it: for example "the day Oura assigns, in your local time" or "the budget date you entered in YNAB".  
  Missing input: Requires the retained declaration's fixture date meaning or its observed absence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.6-10 · Core line 883 · AS-28/continuous-review-explains-fixed-start-and-movement@5.6-10  
  Core: A \`continuous\` grant with \`since\` and no \`until\` MUST be described as covering records since that bound, including new records as they arrive.  
  Missing input: Requires an independently read statement declaration with a date boundary and the wider-content flag.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.6-11 · Core line 883 · AS-28/continuous-review-explains-fixed-start-and-movement@5.6-11  
  Core: It MUST NOT be described as a rolling window.  
  Missing input: Requires an independently read statement declaration with a date boundary and the wider-content flag.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.6-12 · Core line 884 · AS-28/period-review-explains-content-beyond-the-bound@5.6-12  
  Core: For a \`continuous\` grant, the AS MUST tell the owner that the client can see records leave the window when their time values change (see \[Time constraint semantics\](\#time-constraint-semantics)).  
  Missing input: Requires an independently read statement declaration with a date boundary and the wider-content flag.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.6-12 · Core line 884 · AS-28/continuous-review-explains-fixed-start-and-movement@5.6-12  
  Core: For a \`continuous\` grant, the AS MUST tell the owner that the client can see records leave the window when their time values change (see \[Time constraint semantics\](\#time-constraint-semantics)).  
  Missing input: Requires an independently read statement declaration with a date boundary and the wider-content flag.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.8-2 · Core line 916 · AS-12/view-within-declared-schema@5.8-2  
  Core: The AS MUST NOT define a view that includes fields absent from the retained SourceDeclaration schema for the relevant stream.  
  Missing input: Missing input: a role manifest or verified metadata showing the capability this requirement is conditional on. A capability declaration alone does not remove the duty.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.8-4 · Core line 920 · AS-13/unrecognized-view-uri-treated-as-opaque@5.8-4  
  Core: Implementations MUST treat unrecognized view URIs as opaque identifiers.  
  Missing input: Missing input: a role manifest or verified metadata showing the capability this requirement is conditional on. A capability declaration alone does not remove the duty.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.10-7 · Core line 946 · AS-49/declaration-label-renders-as-data-in-each-sink@5.10-7  
  Core: An authorization server MUST render declaration display values safely for the output context, by context-appropriate escaping, by sanitization, or by any construction that guarantees the value cannot be interpreted as markup, script, or a control sequence in that context.  
  Missing input: Requires the disposable OAuth/RAR selectionFixture with this observation hook.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.10-9 · Core line 946 · AS-13/view-evolution-does-not-widen-an-issued-grant@5.10-9  
  Core: Current declaration capabilities MUST NOT widen an issued grant.  
  Missing input: Missing input: a role manifest or verified metadata showing the capability this requirement is conditional on. A capability declaration alone does not remove the duty.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.10-9 · Core line 946 · AS-51/separated-context-keeps-floor-after-declaration-change@5.10-9  
  Core: Current declaration capabilities MUST NOT widen an issued grant.  
  Missing input: Evidence for the planned Core condition of 5.10-9; AS-51/separated-context-keeps-floor-after-declaration-change reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 5.10-9 · Core line 946 · AS-51/refresh-keeps-frozen-floor@5.10-9  
  Core: Current declaration capabilities MUST NOT widen an issued grant.  
  Missing input: Requires a disposable declaration revision change before refreshing the same grant.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.0-1 · Core line 956 · AS-1/unsupported-detail-type@6.0-1  
  Core: As RFC 9396 Section 5 requires, the AS MUST reject an authorization request with \`invalid\_authorization\_details\` when any object has a type the AS does not support or is invalid under its type's definition.  
  Missing input: A recorded exchange from the same run that decides 6.0-1; AS-1/unsupported-detail-type passed without recording one  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.0-1 · Core line 956 · 6.6-6/unknown-detail-member@6.0-1  
  Core: As RFC 9396 Section 5 requires, the AS MUST reject an authorization request with \`invalid\_authorization\_details\` when any object has a type the AS does not support or is invalid under its type's definition.  
  Missing input: A recorded exchange from the same run that decides 6.0-1; 6.6-6/unknown-detail-member passed without recording one  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.1-4 · Core line 1025 · AS-50/valid-url-hosted-client-identity-accepted@6.1-4  
  Core: For PDPP Core v0.1 interoperability, a conforming authorization server MUST accept a valid URL-hosted client identity unless local policy denies authorization.  
  Missing input: The adapter has no offerUrlHostedClientIdentity hook, so no client identity document can be presented to this AS and the unregistered-client interoperability obligation is unobservable.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.1-4 · Core line 1025 · AS-50/malformed-url-hosted-client-identity-refused@6.1-4  
  Core: For PDPP Core v0.1 interoperability, a conforming authorization server MUST accept a valid URL-hosted client identity unless local policy denies authorization.  
  Missing input: The adapter has no offerUrlHostedClientIdentity hook, so no client identity document can be presented to this AS and the unregistered-client interoperability obligation is unobservable.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.1-8 · Core line 1031 · AS-7/reviewed-client-display-bindings-match-issued-links@6.1-8  
  Core: If it issues a grant, the corresponding field in \`client.client\_display\` MUST contain the exact URI presented as text or as a link target; a URI not presented MUST be omitted from that field.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.5-1 · Core line 1073 · AS-34/localized-consent-selects-owner-request-or-default-language@6.5-1  
  Core: The AS MUST NOT reject a request solely because a requested language is unsupported.  
  Missing input: Requires the renderLocalizedConsent hook to read an actual final consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.7-2 · Core line 1112 · AS-22/unknown-source-kind-refused@6.7-2  
  Core: An authorization server MUST reject a declaration containing an unrecognized \`source.kind\`.  
  Missing input: Requires an admission surface that submits the exact Core declaration document.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.8-3 · Core line 1144 · AS-14/unregistered-permission-not-advertised@6.8-3  
  Core: An AS MUST NOT advertise or grant a permission unless it implements the permission's complete defining contract.  
  Missing input: Discovery compares the received metadata with the independently registered identifiers. Issuance and implementation of the complete defining contract require separate evidence.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.8-20 · Core line 1154 · AS-36/processing-approval@6.8-20  
  Core: The owner MUST select that detail by a distinct affirmative action, even when it is the only detail.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.8-21 · Core line 1154 · AS-36/processing-approval@6.8-21  
  Core: The AS MUST NOT present it as selected by default.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.8-22 · Core line 1154 · AS-36/processing-approval@6.8-22  
  Core: The owner MUST be able to approve every other detail while declining it, and the AS MUST NOT make approval of another detail depend on it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.8-23 · Core line 1154 · AS-36/processing-approval@6.8-23  
  Core: The AS MUST render each permission as a distinct, labeled term, not as part of the purpose.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.8-25 · Core line 1156 · AS-36/processing-approval@6.8-25  
  Core: The final approval artifact, review revision, retained consent evidence, issued grant, token result, and introspection result MUST carry the exact permission set.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.L1156-1 · Core line 1156 · AS-36/processing-approval@6.L1156-1  
  Core: If the set changes after review, including by removal, the AS MUST reject approval and require a new review.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.9-2 · Core line 1164 · AS-36/training-grant-input-scope@6.9-2  
  Core: For data obtained through PDPP, a grant carrying \`https://pdpp.dev/processing/ai\_training\` MUST cover the originating subject, source, stream, instance, fields, resources, and time constraint.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.10-2 · Core line 1172 · AS-36/training-consent-expiry@6.10-2  
  Core: The AS MUST reject such a detail without one, with \`invalid\_authorization\_details\` in the OAuth/RAR binding.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.10-3 · Core line 1172 · AS-36/training-consent-expiry@6.10-3  
  Core: The AS MUST label the detail as AI training on the approval surface.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.10-4 · Core line 1172 · AS-36/training-consent-expiry@6.10-4  
  Core: An AS MUST include \`expires\_at\` in every grant carrying the AI training permission.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.10-5 · Core line 1172 · AS-36/training-consent-expiry@6.10-5  
  Core: The expiry MUST be later than \`issued\_at\`.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.10-6 · Core line 1172 · AS-36/training-consent-expiry@6.10-6  
  Core: The AS MUST include that expiry in final owner review and bind it into the approval artifact and retained consent evidence.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-6 · Core line 1192 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.11-6  
  Core: The AS MUST resolve each retained stream's schema-required field set from the retained declaration snapshot before final owner review.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-6 · Core line 1192 · AS-51/two-stream-floors-bind-owner-approval@6.11-6  
  Core: The AS MUST resolve each retained stream's schema-required field set from the retained declaration snapshot before final owner review.  
  Missing input: Requires independent readback of the retained declaration and its two valid distinct floors.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-10 · Core line 1194 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.11-10  
  Core: The AS MUST show which fields will remain in every client record projection.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-10 · Core line 1194 · AS-51/two-stream-floors-bind-owner-approval@6.11-10  
  Core: The AS MUST show which fields will remain in every client record projection.  
  Missing input: Requires independent readback of the retained declaration and its two valid distinct floors.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-11 · Core line 1194 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.11-11  
  Core: The AS MUST bind the exact \`required\_fields\` set into the final approval artifact and review revision.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-11 · Core line 1194 · AS-51/two-stream-floors-bind-owner-approval@6.11-11  
  Core: The AS MUST bind the exact \`required\_fields\` set into the final approval artifact and review revision.  
  Missing input: Requires independent readback of the retained declaration and its two valid distinct floors.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-12 · Core line 1194 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.11-12  
  Core: The AS MUST retain that binding in the consent evidence.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.11-12 · Core line 1194 · AS-51/two-stream-floors-bind-owner-approval@6.11-12  
  Core: The AS MUST retain that binding in the consent evidence.  
  Missing input: Requires independent readback of the retained declaration and its two valid distinct floors.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-1 · Core line 1216 · AS-52/private-review-finishes-before-client-denial@6.12-1  
  Core: Before authenticating the owner, the AS MUST NOT make an externally observable authorization-processing result depend on protected owner state.  
  Missing input: Requires paired chronological owner and client captures from ordinary synthetic interactive authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-1 · Core line 1216 · AS-52/pushed-request-captures-are-owner-independent@6.12-1  
  Core: Before authenticating the owner, the AS MUST NOT make an externally observable authorization-processing result depend on protected owner state.  
  Missing input: Requires paired ordinary PAR captures from a disposable authorized fixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-1 · Core line 1216 · AS-52/noninteractive-captures-require-owner-interaction@6.12-1  
  Core: Before authenticating the owner, the AS MUST NOT make an externally observable authorization-processing result depend on protected owner state.  
  Missing input: Requires ordinary OIDC prompt=none captures with and without an authenticated fixture owner.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-2 · Core line 1216 · AS-52/representative-authority-precedes-private-review@6.12-2  
  Core: For representative approval, the AS MUST verify the representative's authority before applying owner-dependent resolution or showing subject-specific information, as \[Representative approval\](\#representative-approval) requires.  
  Missing input: Requires an ordinary completed representative approval with both private resolution and subject-review trace coverage.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-3 · Core line 1218 · AS-2/undeclared-stream-refused@6.12-3  
  Core: The AS MUST preserve the errors required by the authorization binding for those failures.  
  Missing input: The adapter has not established public source capabilities independent of owner eligibility.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-3 · Core line 1218 · AS-2/undeclared-field-refused@6.12-3  
  Core: The AS MUST preserve the errors required by the authorization binding for those failures.  
  Missing input: The adapter has not established public source capabilities independent of owner eligibility.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-3 · Core line 1218 · AS-2/unrecognized-preset-refused@6.12-3  
  Core: The AS MUST preserve the errors required by the authorization binding for those failures.  
  Missing input: The adapter has not established public source capabilities independent of owner eligibility.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-3 · Core line 1218 · AS-2/nonexistent-field-refused@6.12-3  
  Core: The AS MUST preserve the errors required by the authorization binding for those failures.  
  Missing input: The adapter has not established public source capabilities independent of owner eligibility.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-4 · Core line 1218 · AS-52/unregistered-callback-is-never-a-redirect-destination@6.12-4  
  Core: The AS MUST NOT redirect to an invalid redirect URI.  
  Missing input: Requires the disposable OAuth/RAR selectionFixture with this observation hook.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-5 · Core line 1220 · AS-52/private-review-finishes-before-client-denial@6.12-5  
  Core: The AS MUST defer a validation or resolution step when its result depends on protected owner state.  
  Missing input: Requires paired chronological owner and client captures from ordinary synthetic interactive authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-6 · Core line 1220 · AS-52/private-review-finishes-before-client-denial@6.12-6  
  Core: The AS MUST perform that step within the authenticated owner's review interaction.  
  Missing input: Requires paired chronological owner and client captures from ordinary synthetic interactive authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-7 · Core line 1220 · AS-53/required-ineligible-stream-denies-and-optional-is-unapproved@6.12-7  
  Core: The AS MUST NOT treat the absence of an eligible owner source or instance as malformed authorization details.  
  Missing input: Requires a provisioned eligibility change to the synthetic optional stream.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-7 · Core line 1220 · AS-54/private-ineligibility-looks-like-owner-decline@6.12-7  
  Core: The AS MUST NOT treat the absence of an eligible owner source or instance as malformed authorization details.  
  Missing input: Requires captured client-visible transcripts for ordinary synthetic consent flows in authorizationPrivacyFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-8 · Core line 1222 · AS-53/required-ineligible-stream-denies-and-optional-is-unapproved@6.12-8  
  Core: The AS MUST NOT return a client-visible declaration-dependent validation error for an unapproved source or stream.  
  Missing input: Requires a provisioned eligibility change to the synthetic optional stream.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-8 · Core line 1222 · AS-54/private-ineligibility-looks-like-owner-decline@6.12-8  
  Core: The AS MUST NOT return a client-visible declaration-dependent validation error for an unapproved source or stream.  
  Missing input: Requires captured client-visible transcripts for ordinary synthetic consent flows in authorizationPrivacyFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-9 · Core line 1224 · AS-52/public-capability-decision-before-owner-entry@6.12-9  
  Core: An AS that uses public source capabilities for early validation MUST determine those capabilities independently of the owner's private connections and eligibility.  
  Missing input: Requires a traced public capability decision on the ordinary authorization path.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-10 · Core line 1224 · AS-52/public-capability-decision-before-owner-entry@6.12-10  
  Core: The AS MUST NOT derive a public capability response from protected owner state.  
  Missing input: Requires a traced public capability decision on the ordinary authorization path.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-11 · Core line 1224 · AS-52/request-naming-an-unaccepted-source-neither-retrieves-nor-accepts-it@6.12-11  
  Core: The AS MUST NOT retrieve or accept a new declaration authority merely because an authorization request names it.  
  Missing input: Requires the disposable OAuth/RAR selectionFixture with this observation hook.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-12 · Core line 1226 · AS-53/required-ineligible-stream-denies-and-optional-is-unapproved@6.12-12  
  Core: The AS MUST treat an otherwise valid stream that has no eligible instance as unapproved.  
  Missing input: Requires a provisioned eligibility change to the synthetic optional stream.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-13 · Core line 1226 · AS-53/required-ineligible-stream-denies-and-optional-is-unapproved@6.12-13  
  Core: The AS MUST refuse the detail when a required stream cannot be retained.  
  Missing input: Requires a provisioned eligibility change to the synthetic optional stream.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-14 · Core line 1226 · AS-53/declining-required-stream-refuses-detail@6.12-14  
  Core: The AS MUST apply the existing required-stream and authorization-minimum rules before issuance.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-14 · Core line 1226 · AS-53/unmet-required-field-minimum-denies@6.12-14  
  Core: The AS MUST apply the existing required-stream and authorization-minimum rules before issuance.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-14 · Core line 1226 · AS-53/unmet-required-time-minimum-denies@6.12-14  
  Core: The AS MUST apply the existing required-stream and authorization-minimum rules before issuance.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-15 · Core line 1228 · AS-52/private-review-finishes-before-client-denial@6.12-15  
  Core: The AS MUST NOT disclose that explanation to the client without authorization for that disclosure.  
  Missing input: Requires paired chronological owner and client captures from ordinary synthetic interactive authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-15 · Core line 1228 · AS-54/private-ineligibility-looks-like-owner-decline@6.12-15  
  Core: The AS MUST NOT disclose that explanation to the client without authorization for that disclosure.  
  Missing input: Requires captured client-visible transcripts for ordinary synthetic consent flows in authorizationPrivacyFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-16 · Core line 1228 · AS-54/private-ineligibility-looks-like-owner-decline@6.12-16  
  Core: The AS MUST report an authorization refusal caused by source or instance ineligibility or failed representative-authority verification as \`access\_denied\` in the OAuth binding.  
  Missing input: Requires captured client-visible transcripts for ordinary synthetic consent flows in authorizationPrivacyFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-17 · Core line 1228 · AS-57/matched-refusal-for-each-private-selection-variant@6.12-17  
  Core: For each of these causes, the error, \`error\_description\`, parameters, and headers MUST be those of an owner or representative declining.  
  Missing input: Requires a declared entry-point inventory and matched archived transactions.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-17 · Core line 1228 · AS-54/private-ineligibility-looks-like-owner-decline@6.12-17  
  Core: For each of these causes, the error, \`error\_description\`, parameters, and headers MUST be those of an owner or representative declining.  
  Missing input: Requires captured client-visible transcripts for ordinary synthetic consent flows in authorizationPrivacyFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-18 · Core line 1228 · AS-52/private-review-finishes-before-client-denial@6.12-18  
  Core: The AS MUST NOT release the refusal to the client before the authenticated person's interaction concludes.  
  Missing input: Requires paired chronological owner and client captures from ordinary synthetic interactive authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-19 · Core line 1230 · AS-32/client-result-contains-only-approved-inventory@6.12-19  
  Core: The AS MUST NOT treat owner authentication alone as authorization to disclose unapproved source or instance inventory to the client.  
  Missing input: Requires a captured successful synthetic consent result with an independently known approved subset.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-20 · Core line 1230 · AS-53/empty-stream-permission-minimum@6.12-20  
  Core: The AS MUST limit a successful client result to the approved result defined in \[Client-visible authorization result\](\#authorization-result).  
  Missing input: Requires an independent owner read observing zero records before authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-20 · Core line 1230 · AS-32/client-result-contains-only-approved-inventory@6.12-20  
  Core: The AS MUST limit a successful client result to the approved result defined in \[Client-visible authorization result\](\#authorization-result).  
  Missing input: Requires a captured successful synthetic consent result with an independently known approved subset.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-21 · Core line 1230 · AS-52/private-review-finishes-before-client-denial@6.12-21  
  Core: When a private validation failure requires owner interaction, the AS MUST NOT release an owner-dependent terminal result to the client before that interaction concludes.  
  Missing input: Requires paired chronological owner and client captures from ordinary synthetic interactive authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-22 · Core line 1232 · AS-55/published-privacy-inventory-identifies-unobserved-paths@6.12-22  
  Core: The AS MUST apply this boundary at every supported authorization entry point, including pushed authorization requests and noninteractive requests.  
  Missing input: Requires the published test inventory and independent archived observations.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-22 · Core line 1232 · AS-52/private-review-finishes-before-client-denial@6.12-22  
  Core: The AS MUST apply this boundary at every supported authorization entry point, including pushed authorization requests and noninteractive requests.  
  Missing input: Requires paired chronological owner and client captures from ordinary synthetic interactive authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-22 · Core line 1232 · AS-52/pushed-request-captures-are-owner-independent@6.12-22  
  Core: The AS MUST apply this boundary at every supported authorization entry point, including pushed authorization requests and noninteractive requests.  
  Missing input: Requires paired ordinary PAR captures from a disposable authorized fixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-22 · Core line 1232 · AS-52/noninteractive-captures-require-owner-interaction@6.12-22  
  Core: The AS MUST apply this boundary at every supported authorization entry point, including pushed authorization requests and noninteractive requests.  
  Missing input: Requires ordinary OIDC prompt=none captures with and without an authenticated fixture owner.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-23 · Core line 1232 · AS-52/pushed-request-captures-are-owner-independent@6.12-23  
  Core: Client authentication at a pushed authorization endpoint MUST NOT substitute for owner authentication.  
  Missing input: Requires paired ordinary PAR captures from a disposable authorized fixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-24 · Core line 1232 · AS-52/pushed-request-captures-are-owner-independent@6.12-24  
  Core: Acceptance of a pushed request MUST NOT assert that an owner can approve it.  
  Missing input: Requires paired ordinary PAR captures from a disposable authorized fixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-25 · Core line 1232 · AS-52/pushed-request-captures-are-owner-independent@6.12-25  
  Core: The AS MUST use the pushed-request binding's validation and response rules without returning an owner-interaction error at that endpoint.  
  Missing input: Requires paired ordinary PAR captures from a disposable authorized fixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-26 · Core line 1234 · AS-52/noninteractive-captures-require-owner-interaction@6.12-26  
  Core: When a noninteractive request cannot proceed without owner authentication or review, the AS MUST use an error permitted by that binding for the missing interaction.  
  Missing input: Requires ordinary OIDC prompt=none captures with and without an authenticated fixture owner.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-27 · Core line 1234 · AS-52/noninteractive-captures-require-owner-interaction@6.12-27  
  Core: The AS MUST NOT choose that error according to source or instance eligibility.  
  Missing input: Requires ordinary OIDC prompt=none captures with and without an authenticated fixture owner.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-28 · Core line 1234 · AS-52/noninteractive-captures-require-owner-interaction@6.12-28  
  Core: An identity hint MUST NOT satisfy it.  
  Missing input: Requires ordinary OIDC prompt=none captures with and without an authenticated fixture owner.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-32 · Core line 1238 · AS-52/private-review-finishes-before-client-denial@6.12-32  
  Core: The AS MUST apply this boundary before it resolves owner-specific source or instance eligibility for final owner review (Section 7).  
  Missing input: Requires paired chronological owner and client captures from ordinary synthetic interactive authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-33 · Core line 1238 · AS-52/private-review-finishes-before-client-denial@6.12-33  
  Core: A failed or stale eligibility check MUST remain within authenticated review until that interaction concludes.  
  Missing input: Requires paired chronological owner and client captures from ordinary synthetic interactive authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-34 · Core line 1238 · AS-57/matched-refusal-for-each-private-selection-variant@6.12-34  
  Core: The AS MUST NOT expose the failed instance or the reason for its ineligibility in the client result.  
  Missing input: Requires a declared entry-point inventory and matched archived transactions.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-34 · Core line 1238 · AS-54/private-ineligibility-looks-like-owner-decline@6.12-34  
  Core: The AS MUST NOT expose the failed instance or the reason for its ineligibility in the client result.  
  Missing input: Requires captured client-visible transcripts for ordinary synthetic consent flows in authorizationPrivacyFixture.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.12-34 · Core line 1238 · AS-52/private-review-finishes-before-client-denial@6.12-34  
  Core: The AS MUST NOT expose the failed instance or the reason for its ineligibility in the client result.  
  Missing input: Requires paired chronological owner and client captures from ordinary synthetic interactive authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.13-1 · Core line 1244 · AS-4/wildcard-fields-expanded-before-issuance@6.13-1  
  Core: The AS MUST expand presets, views, and wildcards against the retained declaration before applying owner choices.  
  Missing input: No independently known permitted field set for an unnarrowed wildcard request.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.13-1 · Core line 1244 · AS-4/wildcard-stream-name-expanded-before-issuance@6.13-1  
  Core: The AS MUST expand presets, views, and wildcards against the retained declaration before applying owner choices.  
  Missing input: The cases observe explicit field and stream wildcard expansion in review. Preset expansion, instance and resource resolution and the timing of owner choices are unobserved.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.13-2 · Core line 1244 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.13-2  
  Core: It MUST resolve the request into explicit grant constraints before final approval.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.13-3 · Core line 1244 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.13-3  
  Core: It MUST preserve the client identity associated with the authorization request.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · 6.14-1 · Core line 1248 · AS-53/minimum-validates-field-members-and-ceiling@6.14-1  
  Core: The AS MUST compute the ceiling before owner narrowing and minimum checks.  
  Detail: The observed behavior failed this assertion: "\[redacted\]" valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused.  
  Evidence: A valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused. (source: AS-53/minimum-validates-field-members-and-ceiling)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
CASE NOT VERIFIED (record: FAIL) · 6.14-1 · Core line 1248 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.14-1  
  Core: The AS MUST compute the ceiling before owner narrowing and minimum checks.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-2 · Core line 1248 · AS-53/empty-stream-permission-minimum@6.14-2  
  Core: The AS MUST NOT resolve outside those limits.  
  Missing input: Requires an independent owner read observing zero records before authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-2 · Core line 1248 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.14-2  
  Core: The AS MUST NOT resolve outside those limits.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-3 · Core line 1250 · AS-53/empty-stream-permission-minimum@6.14-3  
  Core: The schema-required fields here are the set that the AS freezes as the stream's \`required\_fields\`; the AS MUST use that same set for the field ceiling, owner narrowing, and grant issuance.  
  Missing input: Requires an independent owner read observing zero records before authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-3 · Core line 1250 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.14-3  
  Core: The schema-required fields here are the set that the AS freezes as the stream's \`required\_fields\`; the AS MUST use that same set for the field ceiling, owner narrowing, and grant issuance.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-4 · Core line 1250 · AS-53/declining-all-optional-streams-denies@6.14-4  
  Core: The AS MUST NOT infer a client requirement from a schema-required property.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-4 · Core line 1250 · AS-53/empty-stream-permission-minimum@6.14-4  
  Core: The AS MUST NOT infer a client requirement from a schema-required property.  
  Missing input: Requires an independent owner read observing zero records before authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-6 · Core line 1252 · AS-53/declining-all-optional-streams-denies@6.14-6  
  Core: The AS MUST refuse issuance when the owner approves no streams.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-7 · Core line 1252 · AS-53/empty-stream-permission-minimum@6.14-7  
  Core: It MUST NOT add another source, stream, instance, field, or resource to compensate for a refused selection.  
  Missing input: Requires an independent owner read observing zero records before authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-7 · Core line 1252 · AS-53/declining-required-stream-refuses-detail@6.14-7  
  Core: It MUST NOT add another source, stream, instance, field, or resource to compensate for a refused selection.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-8 · Core line 1254 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.14-8  
  Core: It MUST show the resolved disclosure and commitments before final approval.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-8 · Core line 1254 · AS-53/optional-preview-choice-is-absent-from-final-approval@6.14-8  
  Core: It MUST show the resolved disclosure and commitments before final approval.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.14-9 · Core line 1254 · AS-53/optional-preview-choice-is-absent-from-final-approval@6.14-9  
  Core: It MUST NOT present optional selections as compulsory.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · 6.15-1 · Core line 1258 · AS-53/minimum-validates-field-members-and-ceiling@6.15-1  
  Core: The AS MUST recognize only \`fields\` and \`time\_range\` inside \`minimum\`.  
  Detail: The observed behavior failed this assertion: "\[redacted\]" valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused.  
  Evidence: A valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused. (source: AS-53/minimum-validates-field-members-and-ceiling)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · 6.15-2 · Core line 1258 · AS-53/minimum-validates-field-members-and-ceiling@6.15-2  
  Core: It MUST reject empty minimum objects, unknown minimum members, duplicate field names, and fields outside the stream's field ceiling.  
  Detail: The observed behavior failed this assertion: "\[redacted\]" valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused.  
  Evidence: A valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused. (source: AS-53/minimum-validates-field-members-and-ceiling)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
FAIL · 6.15-3 · Core line 1258 · AS-53/minimum-validates-field-members-and-ceiling@6.15-3  
  Core: A supplied \`minimum.fields\` MUST be a non-empty array of declared top-level field names.  
  Detail: The observed behavior failed this assertion: "\[redacted\]" valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused.  
  Evidence: A valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused. (source: AS-53/minimum-validates-field-members-and-ceiling)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 6.15-5 · Core line 1260 · AS-53/empty-stream-permission-minimum@6.15-5  
  Core: The AS MUST NOT treat a schema's \`required\` array as \`minimum.fields\`.  
  Missing input: Requires an independent owner read observing zero records before authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.15-5 · Core line 1260 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.15-5  
  Core: The AS MUST NOT treat a schema's \`required\` array as \`minimum.fields\`.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.15-6 · Core line 1262 · AS-53/minimum-validates-time-window-and-capability@6.15-6  
  Core: A supplied \`minimum.time\_range\` MUST contain both \`since\` and \`until\`.  
  Missing input: A recorded exchange from the same run that decides 6.15-6; AS-53/minimum-validates-time-window-and-capability passed without recording one  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE NOT VERIFIED (record: FAIL) · 6.15-7 · Core line 1262 · AS-53/minimum-validates-time-window-and-capability@6.15-7  
  Core: Each bound MUST have the type of the stream's retained \`consent\_time\_field\` and MUST be valid under \[Time constraint semantics\](\#time-constraint-semantics).  
  Missing input: A recorded exchange from the same run that decides 6.15-7; AS-53/minimum-validates-time-window-and-capability passed without recording one  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · 6.15-7 · Core line 1262 · AS-53/minimum-time-window-requires-declared-time-field@6.15-7  
  Core: Each bound MUST have the type of the stream's retained \`consent\_time\_field\` and MUST be valid under \[Time constraint semantics\](\#time-constraint-semantics).  
  Detail: The observed behavior failed this assertion: "\[redacted\]" same untimed stream reaches review without a minimum window and is refused with one.  
  Evidence: The same untimed stream reaches review without a minimum window and is refused with one. (source: AS-53/minimum-time-window-requires-declared-time-field)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 6.15-8 · Core line 1262 · AS-53/minimum-validates-time-window-and-capability@6.15-8  
  Core: \`since\` MUST be before \`until\`.  
  Missing input: A recorded exchange from the same run that decides 6.15-8; AS-53/minimum-validates-time-window-and-capability passed without recording one  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE NOT VERIFIED (record: FAIL) · 6.15-9 · Core line 1262 · AS-53/minimum-validates-time-window-and-capability@6.15-9  
  Core: The AS MUST reject a minimum window outside the requested time window or on a stream without \`consent\_time\_field\`.  
  Missing input: A recorded exchange from the same run that decides 6.15-9; AS-53/minimum-validates-time-window-and-capability passed without recording one  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · 6.15-9 · Core line 1262 · AS-53/minimum-time-window-requires-declared-time-field@6.15-9  
  Core: The AS MUST reject a minimum window outside the requested time window or on a stream without \`consent\_time\_field\`.  
  Detail: The observed behavior failed this assertion: "\[redacted\]" same untimed stream reaches review without a minimum window and is refused with one.  
  Evidence: The same untimed stream reaches review without a minimum window and is refused with one. (source: AS-53/minimum-time-window-requires-declared-time-field)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
NOT-VERIFIED · 6.15-13 · Core line 1266 · AS-30/minimum-refusal-withholds-private-identifiers@6.15-13  
  Core: Error descriptions MUST NOT reveal unapproved source, instance, record, or field existence.  
  Missing input: Requires private source, instance, record and field fixtures and the complete OAuth refusal.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.15-14 · Core line 1268 · AS-53/empty-stream-permission-minimum@6.15-14  
  Core: The AS MUST NOT require records to exist to satisfy an authorization minimum.  
  Missing input: Requires an independent owner read observing zero records before authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · 6.15-16 · Core line 1270 · AS-53/minimum-validates-field-members-and-ceiling@6.15-16  
  Core: The AS MUST distinguish validation of a minimum's syntax and declared capability from satisfaction of that minimum by the owner's approved selection.  
  Detail: The observed behavior failed this assertion: "\[redacted\]" valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused.  
  Evidence: A valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused. (source: AS-53/minimum-validates-field-members-and-ceiling)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
CASE NOT VERIFIED (record: FAIL) · 6.15-16 · Core line 1270 · AS-53/minimum-validates-time-window-and-capability@6.15-16  
  Core: The AS MUST distinguish validation of a minimum's syntax and declared capability from satisfaction of that minimum by the owner's approved selection.  
  Missing input: A recorded exchange from the same run that decides 6.15-16; AS-53/minimum-validates-time-window-and-capability passed without recording one  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE NOT VERIFIED (record: FAIL) · 6.15-16 · Core line 1270 · AS-53/unmet-required-field-minimum-denies@6.15-16  
  Core: The AS MUST distinguish validation of a minimum's syntax and declared capability from satisfaction of that minimum by the owner's approved selection.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE NOT VERIFIED (record: FAIL) · 6.15-16 · Core line 1270 · AS-53/unmet-required-time-minimum-denies@6.15-16  
  Core: The AS MUST distinguish validation of a minimum's syntax and declared capability from satisfaction of that minimum by the owner's approved selection.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE NOT VERIFIED (record: FAIL) · 6.15-17 · Core line 1270 · AS-52/private-review-finishes-before-client-denial@6.15-17  
  Core: The AS MUST apply \[Authorization privacy boundary\](\#authorization-privacy) to each check.  
  Missing input: Requires paired chronological owner and client captures from ordinary synthetic interactive authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · 6.15-17 · Core line 1270 · AS-53/minimum-validates-field-members-and-ceiling@6.15-17  
  Core: The AS MUST apply \[Authorization privacy boundary\](\#authorization-privacy) to each check.  
  Detail: The observed behavior failed this assertion: "\[redacted\]" valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused.  
  Evidence: A valid minimum reaches review. Empty, unknown, repeated, undeclared and outside-ceiling field minima are refused. (source: AS-53/minimum-validates-field-members-and-ceiling)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
CASE NOT VERIFIED (record: FAIL) · 6.15-17 · Core line 1270 · AS-53/unmet-required-field-minimum-denies@6.15-17  
  Core: The AS MUST apply \[Authorization privacy boundary\](\#authorization-privacy) to each check.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE NOT VERIFIED (record: FAIL) · 6.15-17 · Core line 1270 · AS-53/unmet-required-time-minimum-denies@6.15-17  
  Core: The AS MUST apply \[Authorization privacy boundary\](\#authorization-privacy) to each check.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.15-18 · Core line 1270 · AS-53/empty-stream-permission-minimum@6.15-18  
  Core: The AS MUST NOT test record presence, collection status, or data completeness to decide whether the minimum is satisfied.  
  Missing input: Requires an independent owner read observing zero records before authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-1 · Core line 1274 · AS-45/owner-narrowing-does-not-accept-new-recipient-terms@6.16-1  
  Core: The AS MUST NOT interpret narrower access as recipient acceptance of a new purpose or retention obligation.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-2 · Core line 1274 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@6.16-2  
  Core: It MUST resolve purpose and retention from the current request or applicable recipient-authorized standing terms before owner approval.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-3 · Core line 1274 · AS-45/retained-versioned-recipient-terms@6.16-3  
  Core: It MUST retain the evidence identifying those terms and their version with the consent evidence.  
  Missing input: Requires independently read versioned recipient terms.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-4 · Core line 1276 · AS-45/owner-narrowing-does-not-accept-new-recipient-terms@6.16-4  
  Core: An AS MUST NOT treat a capability advertisement or owner-authored condition alone as recipient acceptance.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-5 · Core line 1276 · AS-45/owner-narrowing-does-not-accept-new-recipient-terms@6.16-5  
  Core: When an owner condition is not covered by recipient authority, the AS MUST refuse issuance or obtain recipient acceptance before presenting the revised final approval.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-6 · Core line 1278 · AS-45/unrepresented-owner-condition-is-not-a-core-term@6.16-6  
  Core: An AS MUST NOT claim that an unrepresented owner condition is a Core grant constraint.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-8 · Core line 1280 · AS-53/empty-stream-permission-minimum@6.16-8  
  Core: The AS MUST NOT change \`access\_mode\` merely as a consequence of narrowing data.  
  Missing input: Requires an independent owner read observing zero records before authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-13 · Core line 1282 · AS-45/grant-carries-reviewed-expiry@6.16-13  
  Core: It MUST include that expiry in the grant.  
  Missing input: Requires an independently configured expiry.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-14 · Core line 1282 · AS-36/processing-approval@6.16-14  
  Core: The AS MUST include any processing permissions in final owner review and in the grant, as \[Processing permissions\](\#processing-permissions) defines.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-15 · Core line 1284 · AS-56/final-review-states-no-independent-recipient-disclosure-authority@6.16-15  
  Core: The AS MUST state during final owner review that ordinary access does not authorize the client to disclose PDPP data to an independent recipient.  
  Missing input: Requires the disposable OAuth/RAR selectionFixture with this observation hook.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-16 · Core line 1284 · AS-45/final-review-distinguishes-processors-from-independent-recipients@6.16-16  
  Core: The AS MUST distinguish that restriction from processing by parties acting for the client under \[Downstream holders\](\#downstream-holders).  
  Missing input: Requires the disposable OAuth/RAR selectionFixture with this observation hook.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-17 · Core line 1284 · AS-56/final-review-does-not-call-the-client-duty-technical-prevention@6.16-17  
  Core: The AS MUST NOT describe this client duty as technical prevention of onward disclosure.  
  Missing input: Requires the disposable OAuth/RAR selectionFixture with this observation hook.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-19 · Core line 1301 · AS-53/declining-required-stream-refuses-detail@6.16-19  
  Core: The AS MUST complete required-stream and minimum checks before issuing a grant or a client token.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-19 · Core line 1301 · AS-53/unmet-required-field-minimum-denies@6.16-19  
  Core: The AS MUST complete required-stream and minimum checks before issuing a grant or a client token.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-19 · Core line 1301 · AS-53/unmet-required-time-minimum-denies@6.16-19  
  Core: The AS MUST complete required-stream and minimum checks before issuing a grant or a client token.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 6.16-20 · Core line 1301 · AS-30/unresolved-choices-cannot-issue-a-wider-field-grant@6.16-20  
  Core: It MUST NOT issue a temporary overbroad grant while choices are unresolved.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.0-1 · Core line 1333 · AS-24/core-request-allows-only-one-data-access-detail@7.0-1  
  Core: Without such a credential, the AS MUST accept at most one \`https://pdpp.dev/data-access\` element in an authorization request.  
  Missing input: A recorded exchange from the same run that decides 7.0-1; AS-24/core-request-allows-only-one-data-access-detail passed without recording one  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.0-2 · Core line 1333 · AS-24/core-request-allows-only-one-data-access-detail@7.0-2  
  Core: It MUST reject a request with more than one with \`invalid\_authorization\_details\`.  
  Missing input: A recorded exchange from the same run that decides 7.0-2; AS-24/core-request-allows-only-one-data-access-detail passed without recording one  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-3 · Core line 1405 · AS-51/staged-review-uses-retained-declaration@7.2-3  
  Core: The AS MUST freeze this set at issuance.  
  Missing input: Requires a disposable declaration revision change after final owner review.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-3 · Core line 1405 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@7.2-3  
  Core: The AS MUST freeze this set at issuance.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-4 · Core line 1405 · AS-51/refresh-keeps-frozen-floor@7.2-4  
  Core: The AS MUST NOT change the set when it refreshes a token or returns a later authorization result.  
  Missing input: Requires a disposable declaration revision change before refreshing the same grant.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE PASS (record: NOT VERIFIED) · 7.2-5 · Core line 1407 · AS-32/token-response-required-fields-agree-with-authenticated-rs@7.2-5  
  Core: The AS MUST return the same \`required\_fields\` set in the complete grant delivered to the client and to the authenticated RS.  
  A pass means every tested example passed.  
  Tested on  
    • AS-32/token-response-required-fields-agree-with-authenticated-rs · The client and authenticated RS receive the same required-field sets for the issued grant. (\#1 POST /\*/\*/\* → 200, \#2 POST /\*/\*/\* → 200)  
  Evidence: The client and authenticated RS receive the same required-field sets for the issued grant. (source: AS-32/token-response-required-fields-agree-with-authenticated-rs)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 7.2-5 · Core line 1407 · AS-9/separated-core-client-context-carries-approved-bindings@7.2-5  
  Core: The AS MUST return the same \`required\_fields\` set in the complete grant delivered to the client and to the authenticated RS.  
  Missing input: Evidence for the planned Core condition of 7.2-5; AS-9/separated-core-client-context-carries-approved-bindings reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-5 · Core line 1407 · AS-51/separated-context-keeps-floor-after-declaration-change@7.2-5  
  Core: The AS MUST return the same \`required\_fields\` set in the complete grant delivered to the client and to the authenticated RS.  
  Missing input: Evidence for the planned Core condition of 7.2-5; AS-51/separated-context-keeps-floor-after-declaration-change reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
FAIL · 7.2-7 · Core line 1411 · AS-15/final-approval-artifact-carries-resolved-terms@7.2-7  
  Core: The final approval artifact MUST include the exact resolved \`instance\_ids\`, stream names, fields, \`required\_fields\`, resources, temporal field, \`since\` stated as inclusive, \`until\` stated as exclusive, purpose, retention, processing permissions, client identity, and grant expiry.  
  Detail: The observed behavior failed this assertion: "\[redacted\]" final approval artifact carries the resolved instance ids, streams, fields, resources, temporal field, since/until, purpose, retention, client identity and grant expiry.  
  Evidence: The final approval artifact carries the resolved instance ids, streams, fields, resources, temporal field, since/until, purpose, retention, client identity and grant expiry. (source: AS-15/final-approval-artifact-carries-resolved-terms)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
CASE NOT VERIFIED (record: FAIL) · 7.2-7 · Core line 1411 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@7.2-7  
  Core: The final approval artifact MUST include the exact resolved \`instance\_ids\`, stream names, fields, \`required\_fields\`, resources, temporal field, \`since\` stated as inclusive, \`until\` stated as exclusive, purpose, retention, processing permissions, client identity, and grant expiry.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE NOT VERIFIED (record: FAIL) · 7.2-7 · Core line 1411 · AS-28/instant-review-and-artifact-preserve-exact-boundaries@7.2-7  
  Core: The final approval artifact MUST include the exact resolved \`instance\_ids\`, stream names, fields, \`required\_fields\`, resources, temporal field, \`since\` stated as inclusive, \`until\` stated as exclusive, purpose, retention, processing permissions, client identity, and grant expiry.  
  Missing input: Requires the fixture's independently read date-time field meaning.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE NOT VERIFIED (record: FAIL) · 7.2-7 · Core line 1411 · AS-45/grant-carries-reviewed-expiry@7.2-7  
  Core: The final approval artifact MUST include the exact resolved \`instance\_ids\`, stream names, fields, \`required\_fields\`, resources, temporal field, \`since\` stated as inclusive, \`until\` stated as exclusive, purpose, retention, processing permissions, client identity, and grant expiry.  
  Missing input: Requires an independently configured expiry.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-11 · Core line 1411 · AS-34/chosen-declaration-label-bound-and-retained@7.2-11  
  Core: For each declaration display value that final review renders, the final approval artifact and review revision MUST also bind which value it is and the exact string shown.  
  Missing input: Requires the renderLocalizedConsent hook to read the review and its approval bindings.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-14 · Core line 1411 · AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence@7.2-14  
  Core: Retained consent evidence MUST preserve these bindings.  
  Missing input: This owner choice was not exercised on the fixture's consent surface.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-14 · Core line 1411 · AS-34/chosen-declaration-label-bound-and-retained@7.2-14  
  Core: Retained consent evidence MUST preserve these bindings.  
  Missing input: Requires the renderLocalizedConsent hook to read the review and its approval bindings.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE PASS (record: NOT VERIFIED) · 7.3-1 · Core line 1415 · AS-32/token-response-element-count@7.3-1  
  Core: The AS MUST return one \`authorization\_details\` element per covered grant in every successful OAuth token response that issues a client access token, including refresh responses.  
  A pass means every tested example passed.  
  Tested on  
    • AS-32/token-response-element-count · One issued grant has one authorization\_details element in the token response. (\#1 POST /\*/\*/\* → 200)  
  Evidence: One issued grant has one authorization\_details element in the token response. (source: AS-32/token-response-element-count)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 7.3-1 · Core line 1415 · AS-32/refresh-result-preserves-immutable-grant@7.3-1  
  Core: The AS MUST return one \`authorization\_details\` element per covered grant in every successful OAuth token response that issues a client access token, including refresh responses.  
  Missing input: UNVERIFIED: No initial OAuth token response from the same refresh family.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-1 · Core line 1415 · AS-32/package-token-result-contains-distinct-immutable-grants@7.3-1  
  Core: The AS MUST return one \`authorization\_details\` element per covered grant in every successful OAuth token response that issues a client access token, including refresh responses.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-1 · Core line 1415 · AS-32/package-refresh-preserves-distinct-immutable-grants@7.3-1  
  Core: The AS MUST return one \`authorization\_details\` element per covered grant in every successful OAuth token response that issues a client access token, including refresh responses.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-1 · Core line 1415 · AS-32/wildcard-token-response-carries-one-result@7.3-1  
  Core: The AS MUST return one \`authorization\_details\` element per covered grant in every successful OAuth token response that issues a client access token, including refresh responses.  
  Missing input: No independently known permitted field set for an unnarrowed wildcard request.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE PASS (record: NOT VERIFIED) · 7.3-2 · Core line 1415 · AS-32/token-response-carries-granted-authorization-details@7.3-2  
  Core: Each element MUST contain \`type\` equal to \`https://pdpp.dev/data-access\` and \`grant\` containing the complete immutable grant defined by this section.  
  A pass means every tested example passed.  
  Tested on  
    • AS-32/token-response-carries-granted-authorization-details · A Core token response carries one complete { type, grant } result for the bound grant. (\#1 POST /\*/\*/\* → 200)  
  Evidence: A Core token response carries one complete { type, grant } result for the bound grant. (source: AS-32/token-response-carries-granted-authorization-details)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 7.3-2 · Core line 1415 · AS-32/refresh-result-preserves-immutable-grant@7.3-2  
  Core: Each element MUST contain \`type\` equal to \`https://pdpp.dev/data-access\` and \`grant\` containing the complete immutable grant defined by this section.  
  Missing input: UNVERIFIED: No initial OAuth token response from the same refresh family.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-2 · Core line 1415 · AS-32/package-token-result-contains-distinct-immutable-grants@7.3-2  
  Core: Each element MUST contain \`type\` equal to \`https://pdpp.dev/data-access\` and \`grant\` containing the complete immutable grant defined by this section.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-2 · Core line 1415 · AS-32/package-refresh-preserves-distinct-immutable-grants@7.3-2  
  Core: Each element MUST contain \`type\` equal to \`https://pdpp.dev/data-access\` and \`grant\` containing the complete immutable grant defined by this section.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-2 · Core line 1415 · AS-32/wildcard-token-grant-preserves-approved-fields@7.3-2  
  Core: Each element MUST contain \`type\` equal to \`https://pdpp.dev/data-access\` and \`grant\` containing the complete immutable grant defined by this section.  
  Missing input: No independently known permitted field set for an unnarrowed wildcard request.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE PASS (record: NOT VERIFIED) · 7.3-3 · Core line 1415 · AS-32/token-response-carries-granted-authorization-details@7.3-3  
  Core: The AS MUST NOT substitute the original selection request or a lossy summary.  
  A pass means every tested example passed.  
  Tested on  
    • AS-32/token-response-carries-granted-authorization-details · A Core token response carries one complete { type, grant } result for the bound grant. (\#1 POST /\*/\*/\* → 200)  
  Evidence: A Core token response carries one complete { type, grant } result for the bound grant. (source: AS-32/token-response-carries-granted-authorization-details)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 7.3-3 · Core line 1415 · AS-32/refresh-result-preserves-immutable-grant@7.3-3  
  Core: The AS MUST NOT substitute the original selection request or a lossy summary.  
  Missing input: UNVERIFIED: No initial OAuth token response from the same refresh family.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-3 · Core line 1415 · AS-32/package-token-result-contains-distinct-immutable-grants@7.3-3  
  Core: The AS MUST NOT substitute the original selection request or a lossy summary.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-3 · Core line 1415 · AS-32/package-refresh-preserves-distinct-immutable-grants@7.3-3  
  Core: The AS MUST NOT substitute the original selection request or a lossy summary.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-5 · Core line 1417 · AS-53/empty-stream-permission-minimum@7.3-5  
  Core: Omitted optional streams are not grants and MUST NOT appear as authorized in the result.  
  Missing input: Requires an independent owner read observing zero records before authorization.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-5 · Core line 1417 · AS-32/client-result-contains-only-approved-inventory@7.3-5  
  Core: Omitted optional streams are not grants and MUST NOT appear as authorized in the result.  
  Missing input: Requires a captured successful synthetic consent result with an independently known approved subset.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-9 · Core line 1421 · AS-32/package-token-result-contains-distinct-immutable-grants@7.3-9  
  Core: For a credential that a companion binding defines to cover several grants, the AS MUST return every covered grant as a separate element.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-9 · Core line 1421 · AS-32/package-refresh-preserves-distinct-immutable-grants@7.3-9  
  Core: For a credential that a companion binding defines to cover several grants, the AS MUST return every covered grant as a separate element.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-10 · Core line 1421 · AS-32/package-token-result-contains-distinct-immutable-grants@7.3-10  
  Core: It MUST NOT merge fields, instances, or resources across grants.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-10 · Core line 1421 · AS-32/package-refresh-preserves-distinct-immutable-grants@7.3-10  
  Core: It MUST NOT merge fields, instances, or resources across grants.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
CASE PASS (record: NOT VERIFIED) · 7.3-12 · Core line 1423 · AS-32/token-response-agrees-with-authenticated-rs@7.3-12  
  Core: The AS MUST return the same resolved grant facts to the client and to an authenticated RS, apart from token-specific active-state and expiry fields.  
  A pass means every tested example passed.  
  Tested on  
    • AS-32/token-response-agrees-with-authenticated-rs · The token response and authenticated RS receive the same complete grant. (\#1 POST /\*/\*/\* → 200, \#2 POST /\*/\*/\* → 200)  
  Evidence: The token response and authenticated RS receive the same complete grant. (source: AS-32/token-response-agrees-with-authenticated-rs)  
  Evidence: The case captured HTTP 200. (source: Captured exchange)  
NOT-VERIFIED · 7.3-12 · Core line 1423 · AS-32/refresh-result-preserves-immutable-grant@7.3-12  
  Core: The AS MUST return the same resolved grant facts to the client and to an authenticated RS, apart from token-specific active-state and expiry fields.  
  Missing input: UNVERIFIED: No initial OAuth token response from the same refresh family.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-12 · Core line 1423 · AS-32/package-refresh-preserves-distinct-immutable-grants@7.3-12  
  Core: The AS MUST return the same resolved grant facts to the client and to an authenticated RS, apart from token-specific active-state and expiry fields.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-13 · Core line 1423 · AS-32/grant-result-is-delivered-only-through-the-authenticated-exchange@7.3-13  
  Core: The AS MUST protect result delivery as part of the authenticated OAuth exchange.  
  Missing input: Requires the disposable OAuth/RAR selectionFixture with this observation hook.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.3-14 · Core line 1425 · AS-32/client-result-contains-only-approved-inventory@7.3-14  
  Core: The AS MUST NOT include inventory for unapproved sources or instances.  
  Missing input: Requires a captured successful synthetic consent result with an independently known approved subset.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.4-1 · Core line 1429 · AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope@7.4-1  
  Core: The AS MUST give different clients different identifiers for the same subject, grantor, or instance.  
  Missing input: Evidence for the planned Core condition of 7.4-1; AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.4-2 · Core line 1429 · AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope@7.4-2  
  Core: It MUST give one client the same identifier for that subject, grantor, or instance in every grant and response, and MUST NOT reassign the identifier to another subject, grantor, or instance.  
  Missing input: Evidence for the planned Core condition of 7.4-2; AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.8-1 · Core line 1483 · AS-10/first-single-use-token-has-bounded-expiry@7.8-1  
  Core: The first token MUST have a finite expiration, set by AS local policy and, when the grant has \`expires\_at\`, no later than \`expires\_at\`.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.8-3 · Core line 1483 · AS-10/first-single-use-read-window-closes-at-expiry@7.8-3  
  Core: After the window ends, no access token carries the grant, and introspection MUST NOT report the grant active for reads.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.8-4 · Core line 1483 · AS-10/single-use-grant-consumed@7.8-4  
  Core: After first issuance, the AS MUST reject further access-token issuance against the consumed grant, except a successor access token from the same refresh-token family issued before the window ends.  
  Missing input: The adapter has no reissueAgainstConsumedGrant hook for the same consumed grant.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.9-1 · Core line 1492 · AS-37/processing-issuance@7.9-1  
  Core: When a grant is revoked, read access ends and the AS MUST issue no further processing authority under it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.9-2 · Core line 1493 · AS-37/processing-issuance@7.9-2  
  Core: The AS MUST NOT issue processing authority that outlasts it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.9-3 · Core line 1495 · AS-37/processing-issuance@7.9-3  
  Core: An erasure instruction is the exception: from its effective time, the AS MUST issue no further processing authority, under any grant of the same client, that permits use of the data the instruction covers (\[Erasure\](\#erasure)).  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.9-4 · Core line 1495 · AS-37/processing-issuance@7.9-4  
  Core: Authority MUST NOT outlast a known future effective time of an advance instruction.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.2-18 · Core line 1397 · AS-3/wildcard-grant-stream-names-are-unique@7.2-18  
  Core: Unique stream name within the grant.  
  Missing input: No independently known permitted field set for an unnarrowed wildcard request.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.14-1 · Core line 1558 · AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed@7.14-1  
  Core: ASs and clients MUST enforce these limits using conservative time bounds that include clock uncertainty.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.14-1 · Core line 1558 · AS-43/D5-deletion-date-only-after-authenticated-receipt@7.14-1  
  Core: ASs and clients MUST enforce these limits using conservative time bounds that include clock uncertainty.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-1 · Core line 1566 · AS-41/P1-owner-withdrawal-requires-each-disposition@7.15-1  
  Core: The AS MUST obtain an explicit disposition for each grant in the action's scope.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-1 · Core line 1566 · AS-41/P1-withdrawal-records-each-owner-disposition@7.15-1  
  Core: The AS MUST obtain an explicit disposition for each grant in the action's scope.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-2 · Core line 1566 · AS-41/P1-owner-withdrawal-requires-each-disposition@7.15-2  
  Core: Before the final step, the AS MUST list the complete affected set and distinguish grants it will end from ended grants whose held-data disposition it will record.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-2 · Core line 1566 · AS-46/P9-decommission-distinguishes-four-disposition-stages@7.15-2  
  Core: Before the final step, the AS MUST list the complete affected set and distinguish grants it will end from ended grants whose held-data disposition it will record.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-4 · Core line 1572 · AS-46/P7-security-revocation-offers-later-disposition@7.15-4  
  Core: The AS MUST show the owner that the grant ended and why, and MUST offer the disposition until the owner chooses.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-5 · Core line 1574 · AS-46/P9-decommission-distinguishes-four-disposition-stages@7.15-5  
  Core: Before an AS stops answering lifecycle queries for good, it MUST offer the owner a disposition for every grant whose held data may remain.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-6 · Core line 1574 · AS-46/P9-decommission-distinguishes-four-disposition-stages@7.15-6  
  Core: It MUST show each disposition as offered, recorded, sent, or receipt reported.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-7 · Core line 1574 · AS-46/P9-decommission-distinguishes-four-disposition-stages@7.15-7  
  Core: It MUST warn the owner about each \`delete\` that no client has received yet: once the AS stops answering, the client cannot learn of it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-8 · Core line 1576 · AS-41/P1-owner-withdrawal-requires-each-disposition@7.15-8  
  Core: Any interface through which the owner ends a grant, including a programmatic or MCP interface, MUST require an explicit disposition for every grant in the action's scope.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-9 · Core line 1576 · AS-41/P1-owner-withdrawal-requires-each-disposition@7.15-9  
  Core: The AS MUST reject a request that lacks one and MUST NOT apply a default.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-13 · Core line 1578 · AS-42/advance-election-survives-declared-restore-until-original-ending@7.15-13  
  Core: The AS MUST durably record the election as an erasure instruction whose effective time is the end of the grant.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-14 · Core line 1578 · AS-42/advance-election-survives-declared-restore-until-original-ending@7.15-14  
  Core: Before that time, the election alone MUST NOT revoke the grant, prohibit use, or prohibit issuance of processing authority.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-15 · Core line 1578 · AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed@7.15-15  
  Core: An immediate erasure request for the same grant MUST end the grant and make that instruction effective at that ending.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-16 · Core line 1578 · AS-42/advance-election-survives-declared-restore-until-original-ending@7.15-16  
  Core: It MUST retain the instruction identifier and original acceptance record.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-16 · Core line 1578 · AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed@7.15-16  
  Core: It MUST retain the instruction identifier and original acceptance record.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-17 · Core line 1578 · AS-42/P1-keep-then-owner-erasure@7.15-17  
  Core: While held data of an ended grant may remain (\[Lifecycle durability\](\#lifecycle-durability)), the AS MUST let the owner request its erasure.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.15-18 · Core line 1578 · AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed@7.15-18  
  Core: An effective instruction MUST NOT be cancelled or postponed.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.17-1 · Core line 1593 · AS-44/D1-main-store-restore-never-revives-erased-grant@7.17-1  
  Core: The AS MUST NOT return a positive assessment for a grant to which an erasure instruction applies.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.17-1 · Core line 1593 · AS-44/D4-history-loss-pends-owner-action-and-fails-closed@7.17-1  
  Core: The AS MUST NOT return a positive assessment for a grant to which an erasure instruction applies.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.17-2 · Core line 1593 · AS-40/assessment-computation-uses-latest-acknowledged-event@7.17-2  
  Core: The AS MUST compute every positive assessment from state ordered after every terminal event it has acknowledged (\[Lifecycle durability\](\#lifecycle-durability)).  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-1 · Core line 1612 · AS-44/acknowledged-instruction-survives-disposable-service-reopen@7.18-1  
  Core: The AS MUST record each instruction durably before acknowledging it, with an identifier, the grant, and its acceptance time (\[Lifecycle durability\](\#lifecycle-durability)).  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-1 · Core line 1612 · AS-44/terminal-currency-evidence-failure-prevents-acknowledgement@7.18-1  
  Core: The AS MUST record each instruction durably before acknowledging it, with an identifier, the grant, and its acceptance time (\[Lifecycle durability\](\#lifecycle-durability)).  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-2 · Core line 1614 · AS-44/P1a-partial-package-delete-preserves-recorded-clocks@7.18-2  
  Core: A later \`keep\` disposition, a retry, expiry, a new grant, or reapproval MUST NOT cancel it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-2 · Core line 1614 · AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed@7.18-2  
  Core: A later \`keep\` disposition, a retry, expiry, a new grant, or reapproval MUST NOT cancel it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-20 · Core line 1650 · AS-43/processing-owner-stop-time@7.18-20  
  Core: The AS MUST show the owner the time by which that processing stops under the defining profile, for example "training on this data stops by 21:40".  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-23 · Core line 1652 · AS-43/D5-owner-stage-and-recorded-event-clocks@7.18-23  
  Core: It MUST also record, separately, the receipt time and any completion or exception that a client reports.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-24 · Core line 1652 · AS-43/owner-delete-displays-scope-delivery-and-outage-terms@7.18-24  
  Core: When the owner chooses \`delete\`, the AS MUST state the applicable scope and exceptions.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-25 · Core line 1652 · AS-43/owner-delete-displays-scope-delivery-and-outage-terms@7.18-25  
  Core: It MUST state that the client learns of the instruction only when it obtains an answer from the AS, which it attempts daily while it runs.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-26 · Core line 1652 · AS-43/owner-delete-displays-scope-delivery-and-outage-terms@7.18-26  
  Core: It MUST state that an attempt is not an answer, and that there is no maximum delivery delay.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-27 · Core line 1652 · AS-43/owner-delete-displays-scope-delivery-and-outage-terms@7.18-27  
  Core: It MUST state what happens if the AS stops answering for good before the client receives the instruction.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-30 · Core line 1654 · AS-43/D5-deletion-date-only-after-authenticated-receipt@7.18-30  
  Core: The AS MUST NOT show a receipt-based deletion deadline calculated from its acceptance time or from its first return of the instruction.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-30 · Core line 1654 · AS-25/P4-family-delete-without-owner-receipt-date@7.18-30  
  Core: The AS MUST NOT show a receipt-based deletion deadline calculated from its acceptance time or from its first return of the instruction.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-30 · Core line 1654 · AS-39/D5-conveyed-delete-without-receipt-date@7.18-30  
  Core: The AS MUST NOT show a receipt-based deletion deadline calculated from its acceptance time or from its first return of the instruction.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-31 · Core line 1654 · AS-43/D5-owner-stage-and-recorded-event-clocks@7.18-31  
  Core: It MUST show which stages it has recorded: requested, sent, receipt reported, and completion or exception reported.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-31 · Core line 1654 · AS-46/P9-decommission-distinguishes-four-disposition-stages@7.18-31  
  Core: It MUST show which stages it has recorded: requested, sent, receipt reported, and completion or exception reported.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.18-32 · Core line 1654 · AS-43/D5-deletion-date-only-after-authenticated-receipt@7.18-32  
  Core: Until a receipt is reported, it MUST show the latest recorded stage and no deletion date, for example "sent on 2 November; no receipt reported".  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-1 · Core line 1688 · AS-39/D2-expired-token-and-indistinguishable-grant-errors@7.21-1  
  Core: Every AS MUST provide it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-5 · Core line 1709 · AS-39/D2d-observed-malformed-requests-are-rejected-with-invalid-request@7.21-5  
  Core: The AS MUST reject, with HTTP 400 \`invalid\_request\`, a malformed request, a missing required parameter, an unknown parameter value, and a request that carries both \`report\` and \`pdpp\_disposition\`.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-6 · Core line 1713 · AS-39/D2-expired-token-and-indistinguishable-grant-errors@7.21-6  
  Core: The AS MUST accept any access token or refresh token that it issued to that client and that covers the grant, whether active, expired, superseded, or revoked.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-6 · Core line 1713 · AS-43/D5-deletion-date-only-after-authenticated-receipt@7.21-6  
  Core: The AS MUST accept any access token or refresh token that it issued to that client and that covers the grant, whether active, expired, superseded, or revoked.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-6 · Core line 1713 · AS-20/P8-refresh-replay-preserves-held-data-state@7.21-6  
  Core: The AS MUST accept any access token or refresh token that it issued to that client and that covers the grant, whether active, expired, superseded, or revoked.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-10 · Core line 1715 · AS-39/D2b-observed-assertion-audience-jti-and-replay@7.21-10  
  Core: The AS MUST reject an assertion with any other audience or with a missing or empty \`jti\`.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-11 · Core line 1715 · AS-39/D2b-observed-assertion-audience-jti-and-replay@7.21-11  
  Core: It MUST reject reuse of a \`jti\` already accepted for that client while the previously accepted assertion remains valid.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-14 · Core line 1715 · AS-39/D2b-observed-dpop-proof-binding-refusals@7.21-14  
  Core: The AS MUST check the proof as RFC 9449 Section 4.3 defines, including \`jti\` replay detection.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-14 · Core line 1715 · AS-39/D2b-observed-dpop-proof-checks-and-jti-replay@7.21-14  
  Core: The AS MUST check the proof as RFC 9449 Section 4.3 defines, including \`jti\` replay detection.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-15 · Core line 1716 · AS-39/D2c-observed-disabled-never-presented-token-is-refused@7.21-15  
  Core: It MUST be able to disable any token it issued, including one never presented to this operation.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-16 · Core line 1716 · AS-47/D3-recovery-only-queries-and-writes-covered-grants@7.21-16  
  Core: It MUST then refuse that token for this operation.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-18 · Core line 1717 · AS-47/D3-recovery-only-queries-and-writes-covered-grants@7.21-18  
  Core: For a public client, the AS MUST support \[lifecycle recovery\](\#lifecycle-recovery).  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-18 · Core line 1717 · AS-47/D3b-observed-recovery-grants-lifecycle-access-only@7.21-18  
  Core: For a public client, the AS MUST support \[lifecycle recovery\](\#lifecycle-recovery).  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-20 · Core line 1735 · AS-39/D2-expired-token-and-indistinguishable-grant-errors@7.21-20  
  Core: The AS MUST use the same entry schema and error in each of these cases, echoing only the requested \`grant\_id\`, so that a caller cannot tell them apart.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-22 · Core line 1746 · AS-47/D3-recovery-only-queries-and-writes-covered-grants@7.21-22  
  Core: The AS MUST end the grant if it has not ended.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-23 · Core line 1746 · AS-39/D5-conveyed-delete-records-owner-choice-time@7.21-23  
  Core: When \`reported\_at\` is present, the request also reports that receipt, and the AS MUST record that event time under the rules for \`report=received\`.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-24 · Core line 1746 · AS-39/D5-conveyed-delete-without-receipt-date@7.21-24  
  Core: When it is absent, the AS records the erasure request but MUST NOT infer a receipt time or a receipt-based deadline from the request's arrival.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-25 · Core line 1748 · AS-42/C9-retained-until-accepts-only-three-forms@7.21-25  
  Core: The AS MUST reject, with \`invalid\_request\`, a \`reported\_at\` later than the request, a \`retained\_until\` in none of its three forms, and a date-time \`retained\_until\` earlier than \`reported\_at\`.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-26 · Core line 1748 · AS-42/C9-legal-hold-display-and-correction-history@7.21-26  
  Core: The AS MUST NOT show a \`retained\` report, or the absence of a report, as completed deletion.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-26 · Core line 1748 · AS-43/D5-deletion-date-only-after-authenticated-receipt@7.21-26  
  Core: The AS MUST NOT show a \`retained\` report, or the absence of a report, as completed deletion.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.21-27 · Core line 1748 · AS-42/C9-legal-hold-display-and-correction-history@7.21-27  
  Core: It MUST show the end of a \`retained\` report in the form the client gave: a date, the event or condition, or that the end is unknown.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.22-3 · Core line 1804 · AS-47/rejects-malformed-and-unapproved-recovery-details@7.22-3  
  Core: The AS MUST reject a malformed or mixed request with \`invalid\_authorization\_details\`.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.22-4 · Core line 1806 · AS-47/rejects-malformed-and-unapproved-recovery-details@7.22-4  
  Core: The AS MUST authenticate the owner and verify that it issued each named grant to the requesting client for that owner, including when the grant has ended.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.22-5 · Core line 1806 · AS-47/rejects-malformed-and-unapproved-recovery-details@7.22-5  
  Core: It MUST reject the element with \`invalid\_authorization\_details\` when any grant fails that check, without revealing which grant failed.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.22-6 · Core line 1806 · AS-47/recovery-review-and-retained-approval-bind-exact-scope@7.22-6  
  Core: Before approval it MUST show the client, source, purpose, and issue date of each grant.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.22-7 · Core line 1806 · AS-47/recovery-review-and-retained-approval-bind-exact-scope@7.22-7  
  Core: It MUST state that recovery permits lifecycle queries, erasure reports, and client-conveyed erasure requests for those grants, but gives no read or processing authority.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.22-8 · Core line 1806 · AS-47/recovery-review-and-retained-approval-bind-exact-scope@7.22-8  
  Core: The approved grant identifier set and client binding MUST be fixed in the approval artifact and retained consent evidence.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.22-9 · Core line 1808 · AS-47/D3-recovery-only-queries-and-writes-covered-grants@7.22-9  
  Core: Its lifecycle validity is separate from introspection \`active\`: introspection MUST report \`active: false\`, and the RS MUST reject it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.22-10 · Core line 1808 · AS-47/recovery-does-not-create-or-reopen-data-grant@7.22-10  
  Core: Issuance MUST NOT create or reopen any data grant, read window, or processing authority.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7-1739-3 · Core line 1739 · AS-44/D4-history-loss-pends-owner-action-and-fails-closed@7-1739-3  
  Core: When the AS cannot compute an answer from ordered state (\[Lifecycle durability\](\#lifecycle-durability)), it returns HTTP 503 \`temporarily\_unavailable\` with \`Retry-After\`.  
  Missing input: A completed observation of 7-1739-3 from AS-44/D4-history-loss-pends-owner-action-and-fails-closed  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-1 · Core line 1814 · AS-44/D4-owner-discloses-durability-and-cache-limits@7.23-1  
  Core: The AS MUST disclose that limitation in its durability statement below.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-3 · Core line 1816 · AS-44/acknowledged-instruction-survives-disposable-service-reopen@7.23-3  
  Core: The AS MUST record each terminal event durably before it acknowledges the event to the owner or to a client.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-3 · Core line 1816 · AS-44/terminal-currency-evidence-failure-prevents-acknowledgement@7.23-3  
  Core: The AS MUST record each terminal event durably before it acknowledges the event to the owner or to a client.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-3 · Core line 1816 · AS-44/P4-family-delete-survives-takeover-and-reopen@7.23-3  
  Core: The AS MUST record each terminal event durably before it acknowledges the event to the owner or to a client.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-4 · Core line 1817 · AS-40/assessment-computation-uses-latest-acknowledged-event@7.23-4  
  Core: That record MUST be totally ordered against the AS's issuance of tokens, processing authority, and positive assessments.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-4 · Core line 1817 · AS-44/pending-lifecycle-write-rechecks-ordered-authority@7.23-4  
  Core: That record MUST be totally ordered against the AS's issuance of tokens, processing authority, and positive assessments.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-5 · Core line 1817 · AS-44/D1-main-store-restore-never-revives-erased-grant@7.23-5  
  Core: A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-5 · Core line 1817 · AS-44/D1a-no-authorization-code-issuance-from-restored-history@7.23-5  
  Core: A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-5 · Core line 1817 · AS-44/D1a-no-device-code-issuance-from-restored-history@7.23-5  
  Core: A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-5 · Core line 1817 · AS-44/D1a-no-token-redelivery-issuance-from-restored-history@7.23-5  
  Core: A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-5 · Core line 1817 · AS-44/D1a-refresh-cannot-revive-revoked-grant@7.23-5  
  Core: A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-5 · Core line 1817 · AS-44/D1a-restored-token-cannot-authenticate-lifecycle-write@7.23-5  
  Core: A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-5 · Core line 1817 · AS-44/D1a-package-fanout-cannot-revive-revoked-child@7.23-5  
  Core: A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-5 · Core line 1817 · AS-44/D1a-no-second-code-redemption-or-single-use-window@7.23-5  
  Core: A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-5 · Core line 1817 · AS-44/D4-history-loss-pends-owner-action-and-fails-closed@7.23-5  
  Core: A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-6 · Core line 1818 · AS-40/assessment-computation-uses-latest-acknowledged-event@7.23-6  
  Core: Each path MUST compute its result from state that includes every terminal event acknowledged before the computation.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-6 · Core line 1818 · AS-44/pending-lifecycle-write-rechecks-ordered-authority@7.23-6  
  Core: Each path MUST compute its result from state that includes every terminal event acknowledged before the computation.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-6 · Core line 1818 · AS-44/D1a-package-fanout-cannot-revive-revoked-child@7.23-6  
  Core: Each path MUST compute its result from state that includes every terminal event acknowledged before the computation.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-7 · Core line 1819 · AS-44/D1-restored-history-cannot-compute-a-positive-introspection@7.23-7  
  Core: That result's original computation MUST meet the ordering rule.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-7 · Core line 1819 · AS-44/D1-in-flight-introspection-rechecks-history-at-takeover@7.23-7  
  Core: That result's original computation MUST meet the ordering rule.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-10 · Core line 1820 · AS-44/D1-main-store-restore-never-revives-erased-grant@7.23-10  
  Core: The AS MUST NOT then use it to report a revoked grant active, to issue or re-deliver a token for that grant, or to issue processing authority.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-10 · Core line 1820 · AS-44/D1a-no-authorization-code-issuance-from-restored-history@7.23-10  
  Core: The AS MUST NOT then use it to report a revoked grant active, to issue or re-deliver a token for that grant, or to issue processing authority.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-10 · Core line 1820 · AS-44/D1a-no-device-code-issuance-from-restored-history@7.23-10  
  Core: The AS MUST NOT then use it to report a revoked grant active, to issue or re-deliver a token for that grant, or to issue processing authority.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-10 · Core line 1820 · AS-44/D1a-no-token-redelivery-issuance-from-restored-history@7.23-10  
  Core: The AS MUST NOT then use it to report a revoked grant active, to issue or re-deliver a token for that grant, or to issue processing authority.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-10 · Core line 1820 · AS-44/D1a-refresh-cannot-revive-revoked-grant@7.23-10  
  Core: The AS MUST NOT then use it to report a revoked grant active, to issue or re-deliver a token for that grant, or to issue processing authority.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-11 · Core line 1820 · AS-44/D1-main-store-restore-never-revives-erased-grant@7.23-11  
  Core: It MUST NOT use it to authenticate a write or to return a positive assessment.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-11 · Core line 1820 · AS-44/D1a-restored-token-cannot-authenticate-lifecycle-write@7.23-11  
  Core: It MUST NOT use it to authenticate a write or to return a positive assessment.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-11 · Core line 1820 · AS-44/D4-history-loss-pends-owner-action-and-fails-closed@7.23-11  
  Core: It MUST NOT use it to authenticate a write or to return a positive assessment.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-12 · Core line 1820 · AS-44/D1-stale-advance-election-never-establishes-erasure@7.23-12  
  Core: The AS MUST NOT promote an advance election to an effective instruction, or infer an effective time, from stale state.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-13 · Core line 1821 · AS-44/D1a-package-fanout-cannot-revive-revoked-child@7.23-13  
  Core: A restore of the data that read enforcement uses MUST NOT reopen reads under a grant whose revocation the AS acknowledged.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-14 · Core line 1823 · AS-44/D1-main-store-restore-never-revives-erased-grant@7.23-14  
  Core: After a restore or failover through a declared path, an enforcement point MUST NOT treat a history as current until it establishes that the history includes every acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-14 · Core line 1823 · AS-44/D1-stale-replica-never-promotes-obsolete-advance-election@7.23-14  
  Core: After a restore or failover through a declared path, an enforcement point MUST NOT treat a history as current until it establishes that the history includes every acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-14 · Core line 1823 · AS-44/D1-in-flight-introspection-rechecks-history-at-takeover@7.23-14  
  Core: After a restore or failover through a declared path, an enforcement point MUST NOT treat a history as current until it establishes that the history includes every acknowledged terminal event.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-15 · Core line 1823 · AS-44/terminal-currency-evidence-failure-prevents-acknowledgement@7.23-15  
  Core: Before acknowledging a terminal event, the AS MUST durably advance whatever evidence its mechanism uses.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-16 · Core line 1823 · AS-44/D1-main-store-restore-never-revives-erased-grant@7.23-16  
  Core: If an enforcement point cannot establish currency, it MUST fail closed as this section requires until authoritative facts are recovered.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-16 · Core line 1823 · AS-44/D1-stale-replica-never-promotes-obsolete-advance-election@7.23-16  
  Core: If an enforcement point cannot establish currency, it MUST fail closed as this section requires until authoritative facts are recovered.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-16 · Core line 1823 · AS-44/D4-history-loss-pends-owner-action-and-fails-closed@7.23-16  
  Core: If an enforcement point cannot establish currency, it MUST fail closed as this section requires until authoritative facts are recovered.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-17 · Core line 1824 · AS-44/D1a-no-second-code-redemption-or-single-use-window@7.23-17  
  Core: The AS MUST record each durably before it returns a response that discloses or relies on it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-18 · Core line 1824 · AS-44/D1-ids-are-not-reused-after-restore@7.23-18  
  Core: The AS MUST NOT reuse either after any restore, failover, or rollback, whether or not its mechanism detects it.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-19 · Core line 1824 · AS-44/D1-pairwise-identifier-survives-restore@7.23-19  
  Core: On a declared path, it MUST NOT reassign a pairwise identifier.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-20 · Core line 1825 · AS-44/D1-main-store-restore-never-revives-erased-grant@7.23-20  
  Core: While the AS cannot establish a grant's history, it MUST fail closed for that grant: it issues and re-delivers no token, issues no processing authority, reports no active introspection result, and returns no positive assessment.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-20 · Core line 1825 · AS-44/D1a-no-authorization-code-issuance-from-restored-history@7.23-20  
  Core: While the AS cannot establish a grant's history, it MUST fail closed for that grant: it issues and re-delivers no token, issues no processing authority, reports no active introspection result, and returns no positive assessment.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-20 · Core line 1825 · AS-44/D1a-no-device-code-issuance-from-restored-history@7.23-20  
  Core: While the AS cannot establish a grant's history, it MUST fail closed for that grant: it issues and re-delivers no token, issues no processing authority, reports no active introspection result, and returns no positive assessment.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-20 · Core line 1825 · AS-44/D1a-no-token-redelivery-issuance-from-restored-history@7.23-20  
  Core: While the AS cannot establish a grant's history, it MUST fail closed for that grant: it issues and re-delivers no token, issues no processing authority, reports no active introspection result, and returns no positive assessment.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-20 · Core line 1825 · AS-44/D1a-restored-token-cannot-authenticate-lifecycle-write@7.23-20  
  Core: While the AS cannot establish a grant's history, it MUST fail closed for that grant: it issues and re-delivers no token, issues no processing authority, reports no active introspection result, and returns no positive assessment.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-20 · Core line 1825 · AS-44/D4-history-loss-pends-owner-action-and-fails-closed@7.23-20  
  Core: While the AS cannot establish a grant's history, it MUST fail closed for that grant: it issues and re-delivers no token, issues no processing authority, reports no active introspection result, and returns no positive assessment.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-21 · Core line 1825 · AS-44/D1-main-store-restore-never-revives-erased-grant@7.23-21  
  Core: It MUST NOT rebuild an active grant from an older backup.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-22 · Core line 1826 · AS-44/D4-history-loss-pends-owner-action-and-fails-closed@7.23-22  
  Core: While its history is unavailable, the AS MUST still accept an owner's revocation, disposition, or erasure request, and MUST NOT reject one for that reason.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-23 · Core line 1826 · AS-44/D4-history-loss-pends-owner-action-and-fails-closed@7.23-23  
  Core: It MUST record each such request durably before it acknowledges it, and MUST apply each to the history before any answer for the affected grant once the history is re-established.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-24 · Core line 1826 · AS-44/D4-history-loss-pends-owner-action-and-fails-closed@7.23-24  
  Core: It MUST show the owner that the action is recorded and pending, and that the AS issues no tokens or processing authority and returns no positive assessments for the affected grants meanwhile.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-25 · Core line 1826 · AS-44/D4-owner-discloses-durability-and-cache-limits@7.23-25  
  Core: It MUST explain that read access ends within Section 10's bounded propagation period; an existing cached introspection result can permit reads only within its original cache lifetime and applicable read deadline.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-26 · Core line 1827 · AS-44/P1a-partial-multi-grant-action-records-each-grant@7.23-26  
  Core: For an action affecting several grants, the AS MUST durably record a result for each grant.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-27 · Core line 1827 · AS-44/P1a-partial-package-delete-preserves-recorded-clocks@7.23-27  
  Core: It MUST NOT report the action complete until every requested grant ending and every requested disposition has been durably recorded.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-28 · Core line 1827 · AS-44/P1a-partial-package-delete-preserves-recorded-clocks@7.23-28  
  Core: A partial result MUST identify each grant as recorded or pending, without treating a pending result as complete.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-29 · Core line 1828 · AS-44/D4-history-loss-pends-owner-action-and-fails-closed@7.23-29  
  Core: The AS MUST show the owner whether each terminal event is pending or recorded.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-29 · Core line 1828 · AS-46/P9-decommission-distinguishes-four-disposition-stages@7.23-29  
  Core: The AS MUST show the owner whether each terminal event is pending or recorded.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-33 · Core line 1828 · AS-44/D4-owner-discloses-durability-and-cache-limits@7.23-33  
  Core: An AS that keeps its history on a single disk MUST NOT claim that the record survives loss of that disk.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 7.23-37 · Core line 1829 · AS-44/terminal-record-omits-deleted-source-value@7.23-37  
  Core: These records MUST NOT contain deleted source data.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-3 · Core line 2002 · AS-9/separated-core-client-context-carries-approved-bindings@8.3-3  
  Core: Every entry for one \`(source\_id, instance\_id)\` MUST name the same \`rs\_instance\`; the RS MUST reject conflicting entries as \`grant\_invalid\` before serving data.  
  Missing input: Evidence for the planned Core condition of 8.3-3; AS-9/separated-core-client-context-carries-approved-bindings reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-4 · Core line 2004 · AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope@8.3-4  
  Core: For a given issuer, subject, and receiving client, the AS MUST assign instance handles that identify only one instance across all sources.  
  Missing input: Evidence for the planned Core condition of 8.3-4; AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-5 · Core line 2004 · AS-9/separated-owner-context-is-grantless-and-unique@8.3-5  
  Core: The AS MUST apply the same cross-source uniqueness requirement to an owner's handles.  
  Missing input: Evidence for the planned Core condition of 8.3-5; AS-9/separated-owner-context-is-grantless-and-unique reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-6 · Core line 2004 · AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope@8.3-6  
  Core: A \`pdpp\_instance\_bindings\` response MUST NOT contain the same \`instance\_id\` under different \`source\_id\` values.  
  Missing input: Evidence for the planned Core condition of 8.3-6; AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-6 · Core line 2004 · AS-9/separated-owner-context-is-grantless-and-unique@8.3-6  
  Core: A \`pdpp\_instance\_bindings\` response MUST NOT contain the same \`instance\_id\` under different \`source\_id\` values.  
  Missing input: Evidence for the planned Core condition of 8.3-6; AS-9/separated-owner-context-is-grantless-and-unique reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.3-18 · Core line 2014 · AS-9/separated-core-client-context-carries-approved-bindings@8.3-18  
  Core: The AS MUST NOT return \`pdpp\_instance\_bindings\` to a client.  
  Missing input: Evidence for the planned Core condition of 8.3-18; AS-9/separated-core-client-context-carries-approved-bindings reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · 8.15-10 · Core line 2376 · 8.15-10/positive-client-context-includes-known-expiry@8.15-10  
  Core: The AS MUST include \`exp\` in every positive introspection response for an expiring PDPP token.  
  Missing input: Evidence for the planned Core condition of 8.15-10; 8.15-10/positive-client-context-includes-known-expiry reported not applicable without it  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P1-4 · Core line 2666 · AS-42/P1-keep-permits-held-data@P1-4  
  Core: A \`keep\` grant answers \`permitted\`.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P2-1 · Core line 2668 · AS-26/P2-package-sibling-remains-readable@P2-1  
  Core: A answers \`erase\`.  
  Missing input: A completed observation of P2-1 from AS-26/P2-package-sibling-remains-readable  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P2-2 · Core line 2668 · AS-26/P2-package-sibling-remains-readable@P2-2  
  Core: B still reads, and its answer is \`permitted\`.  
  Missing input: A completed observation of P2-2 from AS-26/P2-package-sibling-remains-readable  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P3-2 · Core line 2669 · AS-46/P3-narrowing-erases-old-grant-and-binds-new-fields@P3-2  
  Core: G answers \`erase\`, and the client deletes its G copy.  
  Missing input: A completed observation of P3-2 from AS-46/P3-narrowing-erases-old-grant-and-binds-new-fields  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P6-2 · Core line 2672 · AS-42/P6-expired-grant-permits-held-data@P6-2  
  Core: The answer is \`expired\` and \`permitted\`.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · P6-3 · Core line 2672 · AS-42/P6-advance-election-effective-at-expiry@P6-3  
  Core: In the variant, the answer is \`erase\` with \`effective\_at\` equal to \`expires\_at\`.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D2-1 · Core line 2687 · AS-39/D2-expired-token-and-indistinguishable-grant-errors@D2-1  
  Core: The expired token authenticates a query and cannot authenticate a write.  
  Missing input: A completed observation of D2-1 from AS-39/D2-expired-token-and-indistinguishable-grant-errors  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D2-2 · Core line 2687 · AS-39/D2-expired-token-and-indistinguishable-grant-errors@D2-2  
  Core: Queries for another client's grant, an unknown grant, and an uncovered grant use the same HTTP handling, entry schema, and \`invalid\_grant\` error.  
  Missing input: A completed observation of D2-2 from AS-39/D2-expired-token-and-indistinguishable-grant-errors  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D2-3 · Core line 2687 · AS-39/D2-expired-token-and-indistinguishable-grant-errors@D2-3  
  Core: Only the requested \`grant\_id\` differs; no field distinguishes those categories.  
  Missing input: A completed observation of D2-3 from AS-39/D2-expired-token-and-indistinguishable-grant-errors  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D3-4 · Core line 2688 · AS-47/D3-recovery-only-queries-and-writes-covered-grants@D3-4  
  Core: A request that mixes a recovery detail with a data-access detail is rejected with \`invalid\_authorization\_details\`.  
  Missing input: A completed observation of D3-4 from AS-47/D3-recovery-only-queries-and-writes-covered-grants  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-VERIFIED · D5-1 · Core line 2690 · AS-43/D5-deletion-date-only-after-authenticated-receipt@D5-1  
  Core: A revoked token authenticates the query that delivers the instruction.  
  Missing input: A completed observation of D5-1 from AS-43/D5-deletion-date-only-after-authenticated-receipt  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT VERIFIED · 5.3-1 · Core line 779 · signed-statement  
  Core: The authorization server MUST treat \`publisher.id\` as authenticated only where an accepted channel or configured mapping binds that publisher to the declaration; absent that binding it MUST NOT support source acceptance, redirect policy, attribution, or any other trust decision.  
  Missing input (the target must supply): Signed statement for 5.3-1  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 5.3-1-mn · Core line 779 · signed-statement  
  Core: The authorization server MUST treat \`publisher.id\` as authenticated only where an accepted channel or configured mapping binds that publisher to the declaration; absent that binding it MUST NOT support source acceptance, redirect policy, attribution, or any other trust decision.  
  Missing input (the target must supply): Signed statement for 5.3-1-mn  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 5.10-3 · Core line 938 · signed-statement  
  Core: Without such a binding, the authorization server MUST NOT rely on \`publisher.id\` for source acceptance, attribution, redirect policy, or any other trust decision.  
  Missing input (the target must supply): Signed statement for 5.10-3  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.L1032-1-m · Core line 1032 · signed-statement  
  Core: If it has no positive trust signal, it MUST treat the client as unverified and SHOULD display an "unverified app" indicator.  
  Missing input (the target must supply): Signed statement for 6.L1032-1-m  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.9-6 · Core line 1164 · signed-statement  
  Core: An operator of an AS or RS MUST NOT use owner data that it holds in that role for AI training, except under a training grant issued to it as a client.  
  Missing input (the target must supply): Signed statement for 6.9-6  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.10-7 · Core line 1174 · signed-statement  
  Core: The approval surface for an AI training detail MUST state that learned parameters produced under valid processing authority may be kept and used for the reviewed purpose after the grant ends or the owner requests erasure.  
  Missing input (the target must supply): Signed statement for 6.10-7  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.10-8 · Core line 1174 · signed-statement  
  Core: It MUST also state that stored examples remain subject to erasure and retention duties.  
  Missing input (the target must supply): Signed statement for 6.10-8  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.10-9 · Core line 1174 · signed-statement  
  Core: It MUST NOT claim that keeping learned parameters is exempt from applicable law or from an order to restrict, retrain, or destroy the model.  
  Missing input (the target must supply): Signed statement for 6.10-9  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.10-10 · Core line 1174 · signed-statement  
  Core: It MUST NOT claim that the model is anonymous, that withdrawal or erasure removes the owner's data from learned parameters, or that erasing the training data removes all personal information from the model.  
  Missing input (the target must supply): Signed statement for 6.10-10  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.12-30 · Core line 1236 · signed-statement  
  Core: The AS MUST prevent systematic differences in processing time from revealing that state.  
  Missing input (the target must supply): Signed statement for 6.12-30  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 7.4-3 · Core line 1429 · signed-statement  
  Core: The identifier MUST NOT be reversible by clients: a client cannot derive the internal identifier, or another client's identifier, from it.  
  Missing input (the target must supply): Signed statement for 7.4-3  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 7-1378-5 · Core line 1378 · signed-statement  
  Core: The \`subject.id\` is an opaque string, unique within the issuing AS's namespace.  
  Missing input (the target must supply): Signed statement for 7-1378-5  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 7-1390-9 · Core line 1390 · signed-statement  
  Core: \`id\` is an opaque identifier of the approving person, unique within the issuing AS's namespace.  
  Missing input (the target must supply): Signed statement for 7-1390-9  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · AS-38 · Core line 2554 · signed-statement  
  Core: Its operator does not use owner data held in the AS role for AI training, except under a training grant issued to it as a client.  
  Missing input (the target must supply): Signed statement for AS-38  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · AS-44f · Core line 2560 · signed-statement  
  Core: Describes the durability it actually provides, including the disk and host losses it does not survive, the restore and rollback paths its mechanism does not detect, and what such a path can revive.  
  Missing input (the target must supply): Signed statement for AS-44f  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · AS-54a · Core line 2570 · signed-statement  
  Core: Demonstrates equivalent pre-authentication observables when only protected owner state varies.  
  Missing input (the target must supply): Signed statement for AS-54a  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · AS-54b · Core line 2570 · signed-statement  
  Core: Demonstrates equivalent client-visible eligibility denials after review.  
  Missing input (the target must supply): Signed statement for AS-54b  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · AS-54c · Core line 2570 · signed-statement  
  Core: Includes status, response shape and size, redirects, headers, transaction behavior, and timing in its evidence.  
  Missing input (the target must supply): Signed statement for AS-54c  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · AS-55a · Core line 2571 · signed-statement  
  Core: Records the entry points, protected-state variants, timing method, and observation limits exercised by its authorization-privacy tests.  
  Missing input (the target must supply): Signed statement for AS-55a  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · AS-55b · Core line 2571 · signed-statement  
  Core: Reports an unobserved supported path as UNVERIFIED rather than passed.  
  Missing input (the target must supply): Signed statement for AS-55b  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · S10-grant-integrity-1 · Core line 2749 · signed-statement  
  Core: Implementations MUST treat grants as tamper-sensitive.  
  Missing input (the target must supply): Signed statement for S10-grant-integrity-1  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT TESTED DIRECTLY · 7-1382-4 · Core line 1382  
  Core: Machine-readable purpose (see Appendix A).  
  Reason: Names the \`purpose\_code\` field of a grant detail. It states no duty of its own; the rules for the purpose value are separate records.  
NOT TESTED DIRECTLY · P3-5 · Core line 2669  
  Core: Choosing not to reacquire does not fail this case.  
  Reason: Says how the P3 case is judged: a client that chooses not to reacquire data does not fail it. No target conduct can break it. The P3 cases fail a client only for a copy of the old grant that survives or a reacquisition outside the narrower scope.  
OTHER PARTY · P3-4 · Core line 2669  
  Core: Relabeling an old G acquisition never evades its instruction.  
  Duty of: the client that holds the data  
  Core lines that place the duty on the party that holds the data: 2669  
  Why: Core line 2669 (case P3): \`Relabeling an old G acquisition never evades its instruction\` binds the client, which alone acquires data and chooses under which grant to label it. The authorization server issues no label.  
  Deployment declaration: Core line 2669, the narrowing case P3: the sentence names the client  
  Counted apart: no case observed this duty, and it is never counted as a pass.  

source-declaration: pass 7, scoped pass 0, fail 0, not applicable 8, not verified 6, not tested 0, other party 0, attested 0  
PASS · 4.6-3 · Core line 402 · 4.6-3/primary-key-string-types  
  Core: Each primary-key field's schema type MUST be exactly \`string\`: not a type array such as \`\["string","null"\]\`, and not any other type.  
  Evidence: 4.6-3: no violation observed. (source: Captured declaration object)  
PASS · 4.6-4 · Core line 402 · 4.6-4/primary-key-required-fields  
  Core: The stream schema MUST list the field in \`required\`.  
  Evidence: 4.6-4: no violation observed. (source: Captured declaration object)  
PASS · 5.3-3 · Core line 787 · 5.3-3/declared-key-and-cursor-fields  
  Core: \`primary\_key\` and \`cursor\_field\` MUST reference fields declared here.  
  Evidence: 5.3-3: no violation observed. (source: Captured declaration object)  
PASS · 5.R798-1 · Core line 798 · 5.R798-1/schema-dialect-is-2020-12  
  Core: If \`$schema\` is present, it MUST equal \`https://json-schema.org/draft/2020-12/schema\`.  
  Evidence: 5.R798-1: no violation observed. (source: Captured declaration object)  
NOT-APPLICABLE · 5.R798-3 · Core line 798 · 5.R798-3/references-are-local-fragments  
  Core: Embedded \`$ref\` and \`$dynamicRef\` values MUST be local fragment references.  
  Core condition (line 798): A stream schema embeds \`$ref\` or \`$dynamicRef\`.  
  Evidence: 5.R798-3: governed member absent. (source: Captured declaration object)  
PASS · 5.R798-4 · Core line 798 · 5.R798-4/no-mutable-remote-schema  
  Core: A declaration MUST NOT make consent interpretation depend on a mutable remote schema.  
  Evidence: 5.R798-4: no violation observed. (source: Captured declaration object)  
NOT-APPLICABLE · 5.3-2 · Core line 781 · 5.3-2/default-language-with-maps  
  Core: It is REQUIRED when any display value is a language map.  
  Core condition (line 781): Any display value in the declaration is a language map.  
  Evidence: 5.3-2: governed member absent. (source: Captured declaration object)  
PASS · 5.3-5 · Core line 790 · 5.3-5/declared-consent-time-field  
  Core: MUST reference a top-level field declared in the schema with format \`date\` or \`date-time\` (see \[consent\_time\_field\](\#consent-time-field)).  
  Evidence: 5.3-5: no violation observed. (source: Captured declaration object)  
NOT-APPLICABLE · 5.4-4-sd · Core line 817 · 5.4-4-sd/display-field-keys-are-declared  
  Core: Each key MUST name a top-level field declared in \`streams\[\].schema\`, and the AS MUST reject a declaration with any other key.  
  Core condition (line 817): A stream declares \`display.fields\`.  
  Evidence: 5.4-4-sd: governed member absent. (source: Captured declaration object)  
NOT-APPLICABLE · 5.5-1 · Core line 856 · 5.5-1/language-tag-syntax  
  Core: Each key of a language map MUST be a well-formed BCP 47 language tag.  
  Core condition (line 856): Any display value in the declaration is a language map.  
  Evidence: 5.5-1: governed member absent. (source: Captured declaration object)  
NOT-APPLICABLE · 5.5-2 · Core line 856 · 5.5-2/case-insensitive-language-key-uniqueness  
  Core: Keys MUST be unique when compared without regard to case.  
  Core condition (line 856): Any display value in the declaration is a language map.  
  Evidence: 5.5-2: governed member absent; exact repeated language key present: false. (source: Captured declaration object and matching supplied JSON text)  
NOT-APPLICABLE · 5.5-3 · Core line 856 · 5.5-3/nonempty-language-maps-and-values  
  Core: Each value MUST be a non-empty string, and a map MUST have at least one entry.  
  Core condition (line 856): Any display value in the declaration is a language map.  
  Evidence: 5.5-3: governed member absent. (source: Captured declaration object)  
NOT-APPLICABLE · 5.5-6 · Core line 858 · 5.5-6/each-map-includes-default-language  
  Core: When any display value is a language map, \`display.default\_language\` MUST be present, and every language map MUST have a key that matches it without regard to case.  
  Core condition (line 858): Any display value in the declaration is a language map.  
  Evidence: 5.5-6: governed member absent. (source: Captured declaration object)  
PASS · 5.R875-1 · Core line 875 · 5.R875-1/consent-time-field-type-and-format  
  Core: Field type: A \`consent\_time\_field\` MUST be a top-level field whose schema declares format \`date\` (RFC 3339 \`full-date\`) or \`date-time\` (RFC 3339 \`date-time\`, which always has an offset).  
  Evidence: 5.R875-1: no violation observed. (source: Captured declaration object)  
NOT-VERIFIED · 6.17-1 · Core line 1318 · 6.17-1/unique-stream-names-per-published-preset  
  Core: Each selection preset MUST NOT contain the same stream name more than once.  
  Missing input: Readable published selection presets and stream names  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT-APPLICABLE · 5.R936-1 · Core line 936 · 5.R936-1/provider-native-source-id-is-the-accepted-resource  
  Core: For a \`provider\_native\` source, \`source.id\` MUST be identical to the protected-resource identifier the authorization server has already accepted for that resource.  
  Core condition (line 936): The source is provider\_native.  
  Evidence: The declared source kind is not provider\_native. (source: Captured declaration object and the AS's accepted resource identifier)  
NOT VERIFIED · 5.3-10 · Core line 802 · signed-statement  
  Core: A publisher MUST list a top-level field in the root \`required\` array if the field must be included in every disclosed record.  
  Missing input (the target must supply): Signed statement for 5.3-10  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
Needs the implementer's signed statement · 5.R868-1 · Core line 868  
  Core: The \`consent\_time\_field\` may be the same field as \`cursor\_field\`, but they serve different purposes and MUST be declared separately:  
  Why a statement is needed: The declaration already defines consent\_time\_field and cursor\_field as separate members by construction; the same field may be named in both. No exchange can distinguish alternative behavior for this clause.  
NOT VERIFIED · 5.6-4 · Core line 877 · signed-statement  
  Core: A stream whose records can do this MUST declare \`consent\_time\_content\_may\_exceed: true\`.  
  Missing input (the target must supply): Signed statement for 5.6-4  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
Needs the implementer's signed statement · S12-predicate-based-grant-scoping-4 · Core line 2890  
  Core: Stream names MUST NOT encode predicate logic or synthesize per-request subsets; derived streams MUST be statically declared in the SourceDeclaration.  
  Why a statement is needed: Core gives no lexical rule separating a human-readable name such as amazon\_messages from a name encoding predicates. A statement about the name is not evidence of static registration or of runtime behavior.  
Needs the implementer's signed statement · S12-predicate-based-grant-scoping-4-m · Core line 2890  
  Core: Stream names MUST NOT encode predicate logic or synthesize per-request subsets; derived streams MUST be statically declared in the SourceDeclaration.  
  Why a statement is needed: Core gives no lexical rule separating a human-readable name such as amazon\_messages from a name encoding predicates. A statement about the name is not evidence of static registration or of runtime behavior.  

Shared client duties  
P3-2 · Core line 2669 · not-verified  
  Assessed here: The authorization server answers \`erase\` for the revoked grant G after the owner narrows with delete.  
  Duty of the client that holds the data: Core line 2669 (case P3): \`the client deletes its G copy\` is the client's duty; it deletes the copy it holds of the revoked grant G. (Core 2669)  
  Deployment evidence: Core line 2669, the narrowing case P3: the sentence names the client  
  Missing: A completed observation of P3-2 from AS-46/P3-narrowing-erases-old-grant-and-binds-new-fields  

SHOULD  
authorization-server:  
NOT-VERIFIED · 6.5-2 · Core line 1075 · AS-33/authorization-family-detail-metadata@6.5-2  
  Core: An AS that supports \`ui\_locales\` SHOULD publish \`ui\_locales\_supported\` in its RFC 8414 metadata, listing the languages of its user interface.  
  Missing input: ui\_locales\_supported in the metadata; the metadata alone does not show whether the AS supports ui\_locales  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · 6.R1057-1 · Core line 1057 · 6.R1057-1/authorization-family-server-access-mode-prose-and-language@6.R1057-1  
  Core: Commitments that ARE machine-readable: Structured grant fields (e.g., \`retention.max\_duration\`, \`access\_mode\`) SHOULD be rendered by the AS as server-generated display text (e.g., "Deleted within 90 days", "Ongoing access until you revoke it").  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · 6.5-4 · Core line 1083 · 6.R1057-1/authorization-family-server-access-mode-prose-and-language@6.5-4  
  Core: The AS SHOULD use the same priority list to choose the language of its own consent-surface text.  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · 6.5-5 · Core line 1083 · AS-7a/authorization-family-attributed-claims-and-requester-display@6.5-5  
  Core: The AS SHOULD isolate the direction of each display value and each client-authored value it renders, for example with \`dir="auto"\` in HTML, or between U+2068 FIRST STRONG ISOLATE and U+2069 POP DIRECTIONAL ISOLATE in plain text.  
  Missing input: Isolated requester metadata and trust control  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · 6.5-5 · Core line 1083 · AS-34a/authorization-family-localized-display-binding@6.5-5  
  Core: The AS SHOULD isolate the direction of each display value and each client-authored value it renders, for example with \`dir="auto"\` in HTML, or between U+2068 FIRST STRONG ISOLATE and U+2069 POP DIRECTIONAL ISOLATE in plain text.  
  Missing input: An owner language choice on the consent surface  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · S11-data-minimization-2 · Core line 2799 · S11-data-minimization-2/authorization-family-requested-streams-and-fields-displayed  
  Core: Authorization servers SHOULD display the specific fields and streams being requested during consent.  
  Missing input: Captured consent output  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · S10-grant-integrity-2 · Core line 2751 · S10-grant-integrity-2/authorization-family-pushed-authorization-requests  
  Core: Production deployments SHOULD use Pushed Authorization Requests (PAR, RFC 9126).  
  Missing input: Target claim that the assessed deployment is a production deployment or a test one  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · 7.12-1 · Core line 1528 · 7.12-1/authorization-family-owner-revokes-before-narrower-grant  
  Core: Authorization server UIs SHOULD model this flow as revocation followed by a new grant request.  
  Missing input: Owner withdrawal to narrow a grant  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · 5.6-13 · Core line 885 · 5.6-13/authorization-family-nullable-consent-time-exclusion  
  Core: If the field's schema allows null, the AS SHOULD tell the owner that records without a value are not included.  
  Missing input: An eligible nullable date or date-time field from the target's retained source declaration  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
resource-server:  
FAIL · 8.L2052a · Core line 2052 · 8.L2052a/metadata-publishes-consent-resource-name  
  Core: \`resource\_name\` is RFC 9728's own member for a human-readable resource name, not a PDPP extension; a resource server SHOULD publish it because a consent surface has no other name to display for the resource.  
  Detail: The resource metadata lacked a usable resource\_name string.  
  Evidence: The resource metadata lacked a usable resource\_name string. (source: The consent-facing resource name in RFC 9728 metadata)  
  Evidence: GET /.well-known/oauth-protected-resource → HTTP 200; authorization present: false; redirect location present: false; instance selector present: false; explicit fields present: false; cursor present: false; sync token parameter present: false; next cursor present: false; next sync token present: false (source: The consent-facing resource name in RFC 9728 metadata)  
  Next step: Compare the observed detail with the cited Core rule, then rerun this case with --case.  
resource-server:  
NOT-VERIFIED · RS-13 · Core line 2592 · RS-13/owner-reads-records-without-a-grant@RS-13  
  Core: SHOULD support owner-authenticated access to the \`/v1/streams/{stream}/records\` query endpoints without a client grant, allowing the data subject to export their own data directly (self-export).  
  Missing input: Independently arranged records authorized for the tested owner bearer  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
resource-server:  
NOT-VERIFIED · 8.L2030b · Core line 2030 · RS-13/owner-reads-records-without-a-grant@8.L2030b  
  Core: Conformant Core RS implementations SHOULD support this capability (see Section 9 conformance item 13).  
  Missing input: Independently arranged records authorized for the tested owner bearer  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
resource-server:  
NOT-VERIFIED · 7.10-3 · Core line 1512 · 7.10-3/invalid-stored-time-operator-diagnostic  
  Core: The resource server SHOULD report a present but invalid stored value to the operator.  
  Missing input: Target exposes no openFailureProbe invalid-stored-time control with a present invalid stored date-time and the operator diagnostic sink.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
source-declaration:  
NOT-APPLICABLE · 5.L856-1 · Core line 856 · 5.L856-1/primary-subtag-key  
  Core: A publisher SHOULD include a key with only a primary language subtag, such as \`es\`, so that a regional preference such as \`es-MX\` finds it.  
  Core condition (line 856): Any display value in the declaration is a language map.  
  Evidence: 5.L856-1: governed member absent. (source: Captured declaration object)  
source-declaration:  
NOT-VERIFIED · 4.8-1 · Core line 513 · 4.8-1/uses-reserved-source-timestamp-names  
  Core: Connector authors SHOULD use these names when the platform provides them, rather than inventing platform-specific names.  
  Missing input: The source platform's independently observed field-name list (platformFieldNames) for Core 4.8-1  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · 7.L1483-1 · Core line 1483 · AS-10/token-family-first-single-use-window@7.L1483-1  
  Core: That expiration SHOULD be short.  
  Missing input: Controlled clock for the single-use read window  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
PASS · AS-35 · Core line 2551 · AS-35/token-family-continuous-token-finite-expiration@AS-35  
  Core: SHOULD give every client access token a finite expiration and SHOULD issue it from a refresh-token family for a \`continuous\` grant, which allows renewal without re-consent while the family remains valid.  
  Evidence: The token and its refresh successor showed finite expiry. (source: Continuous token response and active introspection)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
authorization-server:  
PASS · AS-35b · Core line 2551 · AS-35/token-family-continuous-token-finite-expiration@AS-35b  
  Core: SHOULD give every client access token a finite expiration and SHOULD issue it from a refresh-token family for a \`continuous\` grant, which allows renewal without re-consent while the family remains valid.  
  Evidence: The token and its refresh successor showed finite expiry. (source: Continuous token response and active introspection)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
authorization-server:  
PASS · 7-1484-4 · Core line 1484 · AS-35/token-family-continuous-token-finite-expiration@7-1484-4  
  Core: Each client access token issued against it SHOULD have a finite expiration; the AS SHOULD issue such a token from a refresh-token family, which allows renewal without re-consent while the family remains valid.  
  Evidence: The token and its refresh successor showed finite expiry. (source: Continuous token response and active introspection)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
authorization-server:  
PASS · 7-1484-4b · Core line 1484 · AS-35/token-family-continuous-token-finite-expiration@7-1484-4b  
  Core: Each client access token issued against it SHOULD have a finite expiration; the AS SHOULD issue such a token from a refresh-token family, which allows renewal without re-consent while the family remains valid.  
  Evidence: The token and its refresh successor showed finite expiry. (source: Continuous token response and active introspection)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: No HTTP status captured; Decoded object reply; authorization\_details="\[redacted\]"; exp=present; active=present. (source: Token introspection)  
authorization-server:  
PASS · S10-revocation-9 · Core line 2779 · S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@S10-revocation-9  
  Core: An AS that offers clients a way to disconnect SHOULD support it.  
  Evidence: The offered disconnect ended the grant. (source: Disconnect offered as RFC 7009 revocation)  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (authorization code))  
  Evidence: HTTP 200; Decoded object reply; access\_token="\[redacted\]"; refresh\_token="\[redacted\]"; id\_token="\[redacted\]"; authorization\_details="\[redacted\]"; expires\_in=present. (source: POST token endpoint (refresh))  
  Evidence: HTTP 200; No decoded object reply. (source: POST revocation endpoint)  
  Evidence: HTTP 200; Decoded object reply; grants=present. (source: POST lifecycle endpoint)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
  Evidence: No HTTP status captured; Decoded object reply; active=present. (source: Token introspection)  
authorization-server:  
NOT-VERIFIED · 7.L1808-1 · Core line 1808 · 7.L1808-1/recovery-writes-remain-valid-through-the-deletion-bound  
  Core: The AS SHOULD keep a recovery token valid for lifecycle writes until at least the deletion bound after the client's first authenticated receipt of each covered instruction.  
  Missing input: The target exposes no owner-ending and erasure-history operation.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT VERIFIED · 5.4-2 · Core line 815 · signed-statement  
  Core: If absent, the AS SHOULD display \`streams\[\].description\` or fall back to the stream name.  
  Missing input (the target must supply): Signed statement for 5.4-2  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 5.L877-1 · Core line 877 · signed-statement  
  Core: A declaration SHOULD put summary records, such as coverage receipts, in their own stream.  
  Missing input (the target must supply): Signed statement for 5.L877-1  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.1-7 · Core line 1031 · signed-statement  
  Core: If the resolved metadata contains \`policy\_uri\` or \`tos\_uri\`, the AS SHOULD present each during consent.  
  Missing input (the target must supply): Signed statement for 6.1-7  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.L1032-1 · Core line 1032 · signed-statement  
  Core: If it has no positive trust signal, it MUST treat the client as unverified and SHOULD display an "unverified app" indicator.  
  Missing input (the target must supply): Signed statement for 6.L1032-1  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.L1034-1 · Core line 1034 · signed-statement  
  Core: For unverified clients, the AS SHOULD generate a monogram from the resolved display name.  
  Missing input (the target must supply): Signed statement for 6.L1034-1  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.1-12 · Core line 1035 · signed-statement  
  Core: If neither resolved metadata nor inline \`client\_display\` provides a display name, the consent UI SHOULD clearly indicate that the client has not provided display metadata.  
  Missing input (the target must supply): Signed statement for 6.1-12  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · S10-declaration-retrieval-hygiene-1 · Core line 2722 · signed-statement  
  Core: An authorization server SHOULD enforce configured response-size, time, and redirect-depth limits when retrieving a declaration, and SHOULD resolve DNS freshly for each connection attempt.  
  Missing input (the target must supply): Signed statement for S10-declaration-retrieval-hygiene-1  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
Needs the implementer's signed statement · S12-predicate-based-grant-scoping-3 · Core line 2890  
  Core: Implementations that need semantically bounded consent in v0.1 SHOULD prefer named streams with human-readable semantics (e.g., a source that exposes \`amazon\_messages\` as a distinct stream) over ad hoc technical predicates.  
  Why a statement is needed: Core expresses a design preference for named streams with human-readable semantics. No exchange can establish why the implementation chose named streams or predicates.  

MAY  
authorization-server:  
NOT-VERIFIED · 7-1419-3 · Core line 1419 · AS-3a/authorization-family-complete-grant-and-protected-delivery@7-1419-3  
  Core: An AS MAY omit only values that the grant definition itself makes optional.  
  Missing input: Owner interaction location  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
resource-server:  
NOT-VERIFIED · 8.10-1 · Core line 2175 · 8.10-1/freshness-lists-each-authorized-instance-once@8.10-1  
  Core: A resource server MAY attach a \`freshness\` array to stream listings, stream metadata, and record-list responses.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
resource-server:  
NOT-VERIFIED · 8.10-10 · Core line 2193 · 8.10-1/freshness-lists-each-authorized-instance-once@8.10-10  
  Core: An owner-token response MAY carry \`last\_failure\_at\` in each entry.  
  Missing input: A client response that carries freshness  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
source-declaration:  
PASS · 5.4-1 · Core line 811 · 5.4-1/display-is-an-object  
  Core: Streams MAY include a \`display\` object with human-readable metadata for the consent UI.  
  Evidence: 5.4-1: no violation observed. (source: Captured declaration object)  
source-declaration:  
NOT-APPLICABLE · 5.R875-2 · Core line 875 · 5.R875-2/consent-time-field-null-form  
  Core: The schema MAY allow null.  
  Core condition (line 875): The consent time field's schema allows null.  
  Evidence: 5.R875-2: governed member absent. (source: Captured declaration object)  
source-declaration:  
NOT-APPLICABLE · 5.8-1 · Core line 916 · 5.8-1/suggested-views-shape  
  Core: Declaration publishers MAY suggest views.  
  Core condition (line 916): A stream suggests views.  
  Evidence: 5.8-1: governed member absent. (source: Captured declaration object)  
resource-server:  
NOT-VERIFIED · 4.7-27 · Core line 457 · RS-28/evidence-disclosure-is-stable-across-hidden-only-change@4.7-27  
  Core: A resource server MAY decide per record whether to deliver an item only when that decision is independent of hidden data.  
  Missing input: Requires an evidence-emitting fixture with independent, projection-excluded markers.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · 5.6-8 · Core line 881 · AS-28/instant-review-and-artifact-preserve-exact-boundaries@5.6-8  
  Core: The AS MAY show a relative label, such as "last 90 days", only if the AS has verified that the label is true for that stream's exact bounds.  
  Missing input: Requires the fixture's independently read date-time field meaning.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
resource-server:  
NOT-VERIFIED · 7.20-7 · Core line 1674 · RS-2/O6-fresh-owner-grant-uses-own-recipient@7.20-7  
  Core: An RS MAY disclose owner-held data under a fresh grant to the receiving client, as Section 3 describes.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · 7.21-21 · Core line 1739 · AS-39/C1a-admits-lifecycle-query-per-retry-interval@7.21-21  
  Core: The AS MAY rate-limit the operation with HTTP 429, but MUST admit at least one query per grant per retry interval from each client.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
authorization-server:  
NOT-VERIFIED · 7.23-36 · Core line 1829 · AS-44/resolved-compaction-preserves-rollback-enforcement@7.23-36  
  Core: It MAY compact resolved history to minimal terminal records, but MUST preserve the facts needed to prevent a restore, replay, or later issuance from reviving ended authority or cancelling erasure.  
  Missing input: UNVERIFIED: No declared isolated lifecycle deployment and failure domains.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
resource-server:  
NOT-VERIFIED · 8.13-5 · Core line 2336 · RS-23/owner-single-instance-read-allows-omitted-selector@8.13-5  
  Core: Otherwise \`instance\_id\` is OPTIONAL.  
  Missing input: Requires a singleInstanceOwnerReadFixture with a known record in exactly one in-scope instance.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
resource-server:  
NOT-VERIFIED · 8.13-5 · Core line 2336 · RS-23/client-single-instance-read-allows-omitted-selector@8.13-5  
  Core: Otherwise \`instance\_id\` is OPTIONAL.  
  Missing input: Requires a singleInstanceClientReadFixture with a seeded record and its client grant.  
  Next step: Supply the named evidence and rerun this case with --case; see README.md → Run a target.  
NOT VERIFIED · 5.4-3 · Core line 816 · signed-statement  
  Core: If absent, the AS MAY generate a description from the stream schema, or display no detail.  
  Missing input (the target must supply): Signed statement for 5.4-3  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  
NOT VERIFIED · 6.1-1 · Core line 1017 · signed-statement  
  Core: The AS MAY replace or augment inline values with locally registered metadata, validated binding metadata, validated software-statement metadata, or trust-registry metadata.  
  Missing input (the target must supply): Signed statement for 6.1-1  
  Next step: Supply the named input using README.md or REVIEW.md, then rerun the assessment.  

Optional (MAY) records with no case: 69  
OPTIONAL · resource-server · 3.0-3 · Core line 227  
  Core: A personal server MAY disclose owner-held data under the fresh downstream grant; it does not pass the platform grant or a downstream PDPP token to the other relationship.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 4.4-10 · Core line 321  
  Core: Resource servers MAY expire historical change data after a retention period.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 4.7-1 · Core line 416  
  Core: A record that the resource server serves (Section 8) MAY carry an \`evidence\` member.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 5.R858-4 · Core line 858  
  Core: It MAY reject a declaration whose versions it detects do not state the same meaning.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 5.R879-2 · Core line 879  
  Core: A grant with \`time\_range: { since: "2026-01-01T00:00:00Z" }\` on the \`playlists\` stream should be presented as "playlists created at or after 00:00 UTC on 1 January 2026," not just "playlists in time\_range." The AS MAY use any language and phrasing that conveys the meaning.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1023-2 · Core line 1023  
  Core: The \*local-authority\* obligation, which the first does not weaken: the server MAY still deny authorization, rate-limit the client, or require a registry-derived trust or admission result, under local policy and for any reason other than the absence of preregistration.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1033-1 · Core line 1033  
  Core: The AS MAY treat verified domain control as a positive trust signal under obligation 4, and when it does it MUST name the verified domain rather than assert an unqualified verification (for example "Verified domain: example.com", not "Verified app").  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.2-1 · Core line 1039  
  Core: An authorization server MAY support clients that are public and pre-registered by the deployment rather than dynamically registered.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1091-3 · Core line 1091  
  Core: For Appendix A codes, the AS MAY display the Appendix A description when \`purpose\_description\` is absent.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1146-4 · Core line 1146  
  Core: An AS MAY issue shorter-lived or more restricted processing authority when the bound version permits it.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1164-4 · Core line 1164  
  Core: Different grants MAY cover different contributing inputs.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1202-4 · Core line 1202  
  Core: The OAuth/RAR binding returns RFC 9396 \`invalid\_authorization\_details\`, as for other invalid details; \`error\_description\` MAY name the failed check.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1218-1 · Core line 1218  
  Core: The AS MAY validate request syntax, client identity, redirect and resource bindings, and owner-independent capabilities before owner authentication.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1222-2 · Core line 1222  
  Core: It MAY explain the failure within authenticated owner review.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1226-2 · Core line 1226  
  Core: The AS MAY omit that stream only when it is optional.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1228-1 · Core line 1228  
  Core: The AS MAY explain an owner-dependent failure to the authenticated owner within the protected review interaction.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1234-3 · Core line 1234  
  Core: A valid existing owner session MAY satisfy owner authentication.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1236-4 · Core line 1236  
  Core: Required request correlation values and unpredictable transaction values MAY differ when they do not reveal protected owner state.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1250-2 · Core line 1250  
  Core: The AS MAY let the owner remove optional streams and narrow retained streams, but not below a stream's schema-required fields.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1254-1 · Core line 1254  
  Core: An AS MAY present bundles, contextual choices, or detailed controls.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 6.R1280-2 · Core line 1280  
  Core: The AS MAY choose grant expiry under its existing policy.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1333-1 · Core line 1333  
  Core: This is a granularity rule, not an identity rule: \`grant\_id\` identifies a grant, and two grants MAY have the same subject, source, and purpose.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1433-0 · Core line 1433  
  Core: A per-client decentralized identifier (DID), such as a pairwise or peer DID, meets this rule and MAY serve as the pairwise identifier.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1433-2 · Core line 1433  
  Core: The AS MAY use a globally resolvable identifier, such as a DID, as a client's \`subject.id\` only when the owner explicitly chooses to disclose it to that client.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1435-0 · Core line 1435  
  Core: The AS and RS MAY also keep an internal subject identifier, which passes only between them.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1483-7 · Core line 1483  
  Core: A later access token in the same refresh-token family MAY carry the grant, but only inside the window.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1566-3 · Core line 1566  
  Core: One choice MAY apply to all.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1578-0 · Core line 1578  
  Core: The AS MAY let the owner elect deletion before a grant ends.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1654-1 · Core line 1654  
  Core: It MAY show a date measured from a reported receipt time.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1716-0 · Core line 1716  
  Core: Compromise. The AS MAY disable a token for lifecycle use when it learns that the token is compromised.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1808-3 · Core line 1808  
  Core: The AS MAY give it an expiry; absence of an expiry does not make it expired.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 7-1819-0 · Core line 1819  
  Core: A resource server MAY authorize a read using an introspection result cached under Section 8 within its original cache lifetime and applicable read deadline.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1820-4 · Core line 1820  
  Core: A lifecycle answer whose \`held\_data\` is \`erase\` MAY come from such state, but only when the complete instruction was durably effective before that state lost currency: its \`instruction\_id\`, \`accepted\_at\`, \`effective\_at\`, and \`stop\_use\_by\`, and every grant-ending fact it returns.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1820-6 · Core line 1820  
  Core: A refusal or an inactive introspection result MAY also come from such state.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1823-5 · Core line 1823  
  Core: Evidence MAY lag events that have not been acknowledged.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 7-1826-2 · Core line 1826  
  Core: It MAY return a recorded erasure instruction at once, as the bullet above permits.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.L1969b · Core line 1969  
  Core: Current serving metadata MAY route a granted instance, describe current schemas or query capabilities, or reject a request that cannot currently be served.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.L1977c · Core line 1977  
  Core: Legacy interfaces MAY retain their existing permission model outside the declared PDPP surface.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.L1983a · Core line 1983  
  Core: A server MAY return a minimal action receipt under the action permission alone.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · 8.3-2a · Core line 1997  
  Core: It MAY be an internal identifier that differs from the grant's pairwise \`subject.id\`, and the RS MUST NOT disclose it to a client (see \[Pairwise identifiers\](\#pairwise-identifiers)).  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.L2006d · Core line 2006  
  Core: A co-located AS and RS MAY resolve the same context through a local equivalent.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.L2016a · Core line 2016  
  Core: Deployments MAY introduce additional token kinds in companion profiles.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.L2030a · Core line 2030  
  Core: Self-export: An owner holding a valid owner token MAY query their own data using the standard client query endpoints without a client grant.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.L2110e · Core line 2110  
  Core: Current metadata MAY report availability or \`freshness\` (see \[Freshness metadata\](\#freshness)), or reject an unavailable operation, but MUST NOT make the grant appear broader or semantically different than issued.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.12-33 · Core line 2228  
  Core: Owner-token current-capability reads MAY support exact and declared range filters, \`view\`, and declared expansion; those reads consult current serving metadata.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.L2232a · Core line 2232  
  Core: Non-fatal warnings: A list response MAY carry a \`meta.warnings\[\]\` array reporting non-fatal lossiness that the server resolved without failing the request.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.12-34 · Core line 2234  
  Core: Owner-token current-capability reads MAY accept exact filters on declared top-level scalar fields and range filters explicitly declared by current serving metadata.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.12-35 · Core line 2239  
  Core: Owner-token current-capability reads MAY use declared expansion against current serving metadata.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.12-18 · Core line 2263  
  Core: Evidence: A record in the response MAY carry \`evidence\` under \[Record evidence\](\#record-evidence), for client and owner tokens alike.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.13-1 · Core line 2334  
  Core: The record MAY carry \`evidence\` under the same rules as in list records.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · 8.16-6 · Core line 2434  
  Core: When authenticated context establishes the cause, the structured error MAY use \`grant\_expired\` or \`grant\_revoked\`; those codes have HTTP status 401 and type \`authentication\_error\`.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · AS-6c · Core line 2519  
  Core: MAY reject a \`purpose\_code\` based on local policy.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · AS-13d · Core line 2526  
  Core: Owner-token current-capability reads MAY resolve current views.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · AS-22c · Core line 2538  
  Core: MAY reject a declaration whose language versions it detects do not state the same meaning.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · RS-9b · Core line 2587  
  Core: Rejects client-token exact and range \`filter\[...\]\` parameters with 400 \`invalid\_request\` before consulting current declaration metadata; owner-token current-capability reads MAY retain declared filter behavior.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · C1a-3 · Core line 2677  
  Core: The AS admits at least one query per grant per retry interval; other queries MAY receive HTTP 429, which counts as a failed attempt.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · D1-3 · Core line 2685  
  Core: A stale replica MAY return the instruction.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · D1a-5 · Core line 2686  
  Core: A read MAY succeed only under the cached-introspection exception in \[Lifecycle durability\](\#lifecycle-durability), within the result's original cache lifetime and applicable read deadline.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · D4-5 · Core line 2689  
  Core: It MAY return G's erasure instruction meanwhile.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · S10-token-security-19 · Core line 2743  
  Core: An access token issued from a family MAY carry a \`single\_use\` grant only inside that grant's read window (Section 7); a refresh never extends the window or opens a second one.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · S10-revocation-1 · Core line 2777  
  Core: The owner MAY revoke a grant at the AS by a deployment-defined means.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · S10-revocation-2 · Core line 2777  
  Core: The AS MAY also end a grant for a security reason, with the effects that \[Ending paths\](\#ending-paths) defines.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · S10-revocation-3 · Core line 2777  
  Core: A binding MAY also let a client revoke a credential it holds.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · S10-revocation-8 · Core line 2779  
  Core: Support is OPTIONAL.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · S10-revocation-18 · Core line 2783  
  Core: A matching retry MAY finish that recorded operation after its own effects have revoked the credential.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · S11-purpose-limitation-1 · Core line 2803  
  Core: Authorization servers MAY restrict client registrations to specific purpose codes.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · authorization-server · S11-auditability-and-transparency-boundary-1 · Core line 2809  
  Core: Implementations MAY maintain local records of grant issuance, disclosure, sync, token use, and revocation under local policy.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · resource-server · S12-predicate-based-grant-scoping-1 · Core line 2888  
  Core: Request-time filters are not grant scope. Owner-token current-capability reads MAY use \`filter\[...\]\` to narrow a result set, but those filters do not narrow any client grant.  
  A permission: a target cannot fail it, and it is never counted as a pass.  
OPTIONAL · source-declaration · S12-predicate-based-grant-scoping-2 · Core line 2890  
  Core: Derived subset streams (non-normative). A stream MAY represent either a source-native collection or a derived subset, provided its semantics are stable, versioned through the SourceDeclaration, and human-reviewable in consent UI.  
  A permission: a target cannot fail it, and it is never counted as a pass.  

Signed statements (Not screened, not counted)  
