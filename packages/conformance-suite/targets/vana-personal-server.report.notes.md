# Reading the Vana Personal Server report

Report: `vana-personal-server.report.json` and `vana-personal-server.report.md`, one run of `scripts/vana-target.sh`
against personal-server-ts `9b19e89c348bc152927034217d26c89c975f10c2`, by suite revision
`905b60c5021d7606c669e3504ce5571cc4529f70` (named in the report's `suite` field). Counts: in scope 1270; pass 18;
fail 37; not applicable 10; not verified 1205 (target 137, suite 1068). The previous report (suite `a3dcaacfdf`) had in
scope 1266, pass 18, fail 44, not applicable 10, not verified 1194. Five records joined the inventory and one left it
(S10-revocation-12 split into 12a and 12b; AS-7b-mn, S10-token-security-12-mn and S12-predicate-based-grant-scoping-4-m
are new), so compare the Fail list, not only totals.

## Changes since the previous report

- Nine Fails became Not verified (cause suite): the runner now gives a verdict only to the records a case observes
  (`src/tests/case-judgements.ts`). AS-2c, AS-2d, AS-6c, AS-22c, AS-27a, AS-27c, AS-27d and AS-27f were sentences of a
  case that never observed them. RS-23a was judged from a blob `fetch_url` only. The product behaviour did not change.
- Two records went from Not verified to Fail: 7.24-2 and 7.24-3 (whole-day retention duration in an authorization
  request). The new case 7.24-3 observes them.
- Seven records went from "no case" to a case that cannot run here (cause target): 6.8-24b (needs an authenticated owner
  review control), 7.23-34, 7.23-35 and AS-44i (a registered confidential client for a tokenless query), AS-44c (owner
  revocation control, controlled clock), 8.3-2b and 8.L1997b (the case reads record n1 with `instance_id`; the server
  answers 400 for that optional parameter, so no read is observed).

Lane F5 read every new Fail of the previous report against the product at the pin, the adapter and the cases. The table
says which are the product's and which were the suite's or the adapter's. Every Fail left in this report was read in the
product code or on the wire; none is a guess.

## Verdicts

| Suspect | Records | Verdict | Evidence |
|---|---|---|---|
| Authorization endpoint refuses every request | 21 authorization-family records (5.10-4, 6.6-6, 6.11-4, 6.11-5, AS-1, AS-2a, AS-2b, AS-5a-c, AS-6a, AS-6b, AS-12, AS-14a-c, AS-22a, AS-22b, AS-27b, AS-27e, AS-33) | **Product Fail** (Core 954, 1099, 2514 and each record's own line) | The metadata names `authorization_endpoint` `/pdpp/v1/authorize` (`pdppAsMetadataHandler`). The only route there is `POST`, owner-authenticated, JSON (`app.post("/authorize")` in `routes/pdpp-auth.ts`). `GET /pdpp/v1/authorize?response_type=code&client_id=...` on the live server answered `404 NOT_FOUND`. The requests reached the server; the route is not an OAuth authorization endpoint (RFC 6749 Section 3.1: GET MUST be supported). The cases read it as Core 954 asks (`authorization_details` in an OAuth 2.0 authorization request) and cannot start a client request here. Read with care: the server's own owner-session journey works (the resources family uses it), so this says "a client cannot start a PDPP request at the advertised endpoint", not "grants cannot be issued". |
| RS-13 second instance | RS-13 | **Suite defect, fixed** (now Pass) | The case needed the second instance's records and also compared a client handle with the owner's records. Core 2592 asks that an owner lists its own data. The case now finds records by key, and looks for the second instance only when `fixture.storedInstances` holds one. |
| `instance_id` on single reads and deletes | RS-1, RS-6, RS-22c, RS-22a (second case) | **Suite defect, fixed** for RS-6 (now Pass), RS-22c and RS-1's read and delete steps; **product gap** kept | Core 2336: REQUIRED only when the query context covers more than one instance, otherwise OPTIONAL. The product's `getRecord` and `deleteRecord` accept no `instance_id` (`KNOWN_QUERY_PARAMS`), so it refuses the optional parameter with 400. A store with one instance has no context that covers more, so the cases leave the parameter out there. The product's refusal of the parameter is still visible in the cases that test it (RS-23a). The Vana adapter's own patch read sent it too, and its patches therefore overwrote the record; it no longer does. |
| `next_changes_since` absent on the first page | RS-7b, RS-8, RS-20c, RS-20d | **Product Fail** (Core 2226, item 7 at 2585 "starting from `beginning`") | The first request is `changes_since=beginning`; it answered `410 cursor_expired`. The store treats any truthy `changes_since` as a token (`decodeCursor("beginning")` throws, then `CursorExpiredError`); no code path handles `beginning`. The cases' failure text now carries the status and code. Not the adapter's reseeding and not the request form: `beginning` is the form Core names. |
| RS-23e relative `fetch_url` | RS-23e, RS-23a (second case), RS-18a | **Suite defect, fixed**; **product Fail** kept | `new URL(fetch_url)` threw on a relative reference; Core types it as a string (2918). The cases now resolve it against the response URL (RFC 3986). The product serves no `fetch_url` at all (no `fetch_url` in the pinned tree; Core 566 and 2354 require the RS to inject it with `instance_id`), so these three still Fail for that reason. |
| RS-15a | RS-15a | **Product Fail** (Core 2108 client-token paragraph, item 15 at 2594) | The client metadata carried `primary_key`, `cursor_field` (`emitted_at`) and `consent_time_field`. Core: a client token MUST NOT expose the current `cursor_field`, and the response is a closed projection of granted fields and frozen grant facts. |
| RS-21a | RS-21a | **Product Fail** (Core 2600) | A page cursor from one grant answered 200 under another grant. The list cursor carries only order, sort value and key (`encodeCursor({kind:"list",...})`); nothing binds it to a grant. |
| RS-22a | RS-22a (both cases), RS-22c | **Product Fail** (Core 2601) | `withinTimeConstraint` compares strings (`value < since`, `value >= until`): a date-time in a date field is readable under a date window (d4), and an instant written with an offset is not compared by its UTC value. |

## Product Fails not in the list above, unchanged from the previous report

RS-11a (version selection: absent header answers `2026-04-06`, `0.1` is refused), RS-16a (the 401 challenge names no
`resource_metadata`; the metadata lacks a required `pdpp_` member), RS-31a (mixed granted and ungranted `fields` answers 400
`invalid_request`, not 403 `field_not_granted`).

## What was not settled

- The 21 authorization-family Fails rest on the reading that Core 954 requires the AS to accept the client's authorization
  request at its advertised endpoint. Core Section 6 also says product-specific consent flows are out of scope. If the
  suite's owners decide an owner-session journey is a conformant alternative, these records move to Not verified with a named
  input ("a client-startable authorization request"). The product facts above do not change.
- S10-grant-integrity-2 (a SHOULD) reads Not verified in this suite revision (its Core condition now needs a
  production or test claim from the target); the earlier Fail came from the earlier record shape.
