# Reading the UU API client report

Report: `uu-api.report.json` and `uu-api.report.md`, one run of `scripts/uu-api-target.sh` against UU API
`c421ab74354f40440320d55b89600fffb7873679` (Node 24.22.1, `test-sandbox --net none --pg 18`, synthetic data,
fake auth, no hosted secrets). Counts: in scope 277; pass 3 (CL-3a, CL-7a, CL-7d). Assertions of CL-7b and CL-32a also
passed, but a record takes the worst outcome of its cases and a sibling case of each is Not verified; fail 1 (CL-2); not applicable 0; not verified 273
(target 160, suite 113).

## CL-2 is not a trustworthy Fail

The case read a peer 401 `grant_revoked` and expected UU API's own HTTP result to be 401 `grant_revoked`. Two things
make the Fail an artefact, not a finding about UU API:

1. The adapter reads UU API's app-facing answer (its own envelope), not the peer's wire status. UU API answered 503
   `lifecycle_unavailable`. The case's request-log checks held: one request, access token, no retry.
2. The seeded grant carries the peer's plain access token, which the peer's lifecycle endpoint does not recognise
   (the service log shows `lifecycle query failed ... 401 invalid_token`). UU API asks the AS after a 401, got no
   answer, and reported the grant `unknown`. A grant delivered through a real flow would let the AS answer.

Resolve both before treating CL-2 as a product result. The suite oracle (`src/tests/client.ts`, CL-2) judges the
surfaced status; Core line 2621 says only that the client "Uses access tokens (not raw grants) to authenticate"
and 10.8-14 (line 2787) concerns stopping use after the grant has ended.

## Not verified, by named input

- 52 records: a declared held-data deployment (operation, storage and failure-domain probes). UU API stores no record
  payload, so it has nothing to declare; it does keep grant, token and erasure-deadline state.
- 14: an isolated reader accepting fixture token responses (`openRecordReader` and `openIssuerBoundClient`). Both need a
  grant delivered through UU API's own authorization path.
- 5 plus: an authorization path UU API can take from the suite peer (it requires a Vana Account PAR and signed handoff).
- 4 plus: a Stream Sync client (UU API has no sync session).
- 4: read-back of what the client holds (`storedCopy`).
- 3: an application that discovers its query base from resource metadata (discovery runs only inside UU API's
  callback redemption).
- 2: a declared provenance policy.
- 113 records: the suite has no case yet (cause `suite`).
