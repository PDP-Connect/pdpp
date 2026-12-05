# Reading the UU API client report

Report: `uu-api.report.json` and `uu-api.report.md`, one run of `scripts/uu-api-target.sh` against UU API
`c421ab74354f40440320d55b89600fffb7873679` (Node 24.22.1, `test-sandbox --net none --pg 18`, synthetic data,
fake auth, no hosted secrets), by suite revision `905b60c5021d7606c669e3504ce5571cc4529f70` (the report names it in its
`suite` field). Counts: in scope 277; pass 2 (CL-2, CL-3a); fail 0; not applicable 0; not verified 275
(target 158, suite 117).

## CL-2 passes now: the earlier Fail was an artefact

The earlier report showed CL-2 as a Fail. That was an artefact of the harness, and it is fixed. The adapter now seeds
the peer-issued token, and CL-2 is judged from the peer's wire log (one request, access token, no retry), not from
UU API's own envelope. It is a Pass on the same UU API commit as before.

## Records that moved in the 12-04 re-run

Pass and Fail did not change. CL-6b moved from suite to target (a case now asserts it and needs a declared held-data
deployment). C4-3, O5-1 and O5-2 moved from target to suite: the runner gives a verdict only to the records a case
observes, and the held-data cases do not observe those three (`HELD_DATA_UNOBSERVED_CELLS`).

## Records that moved since the report before that

- CL-2: Fail to Pass (above).
- CL-7a, CL-7d: Pass to Not verified (cause target). Their cases now need the client's surfaced outcome of a peer 403,
  and UU API's action results are its own envelope, so the suite cannot read it (the adapter would have to declare
  `surfacesPeerOutcome`). The earlier Pass read the envelope as if it were the peer's status.
- CL-32a: still Not verified; it now also names the surfaced outcome of a 2xx response with a wrong `PDPP-Version`.
- C1-2 and C1-5: Not verified (target) to Not verified (suite): no case asserts them any more.
- Other held-data records (C1, C1a, C2, C4, C6): still Not verified (target); each record now names only the cases that
  assert it.

## Not verified, by named input

Counts are by the first input each record names (160 records, cause `target`).

- 75: a signed statement for the record (the suite has no attested statement for UU API).
- 50: a declared held-data deployment (operation, storage and failure-domain probes). UU API stores no record payload,
  so it has nothing to declare; it does keep grant, token and erasure-deadline state.
- 14: an isolated reader accepting fixture token responses. It needs a grant delivered through UU API's own
  authorization path.
- 5: an authorization path UU API can take from the suite peer (it requires a Vana Account PAR and signed handoff).
- 4: read-back of what the client holds (`storedCopy`).
- 3: an application that discovers its query base from resource metadata (discovery runs only inside UU API's
  callback redemption).
- 3: a Stream Sync client (UU API has no sync session).
- 3: the client's surfaced outcome of a peer response (CL-7a, CL-7d, CL-32a); UU API answers in its own envelope.
- 2: a declared provenance policy.
- 1: an application that keeps issued grants in its own storage.
- 115 records: the suite has no case yet (cause `suite`).
