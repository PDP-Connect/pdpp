# Reading the Vana Personal Server report

Report: `vana-personal-server.report.json` and `vana-personal-server.report.md`, one run of `scripts/vana-target.sh`
against personal-server-ts `9b19e89c348bc152927034217d26c89c975f10c2`, by suite revision
`ffc41a2963a55502a812c756908e47e12c19d28c` (named in the report's `suite` field). Counts: in scope 1268; pass 16;
fail 47; not applicable 10; not verified 1195 (target 129, suite 1066). The previous report had pass 8, fail 5,
not applicable 10, not verified 1245 (target 179, suite 1066).

Read the Fails by cause before you read them as product results. Only the first cluster below is a cause this run
isolated in the product code; the rest are marked with what is and is not known.

## What moved, and why (51 records)

- 8 records, Not verified to Pass (RS-5b, RS-9a, RS-10, RS-12b, RS-21b, RS-26a, RS-30c, RS-32a): the resources family
  now exists for this target, so the cases run and the product answered as Core says.
- 17 records, Not verified to Fail (RS family), 25 more, Not verified to Fail (authorization family, one of them
  S10-grant-integrity-2), and 1 record (6.12-22) from target to suite: see the clusters. The five Fails of the earlier
  report did not change.

### Product code does what the case calls a failure (read at the pin)

- Single-record read and owner delete accept no `instance_id` (`KNOWN_QUERY_PARAMS` in `routes/pdpp-records.ts`:
  `getRecord: ["fields"]`, `deleteRecord: []`), so the suite's reads answer 400 `Unsupported query parameter`.
  Records: RS-1, RS-6. RS-22c, RS-22a (second case) and RS-23a (second case) follow from it, because every valid record read
  in them answered 400. Core line 2602 requires the parameter only when a query covers more than one instance, and the
  suite sends it always: a suite defect or a product gap, not settled.
- `blob_ref` carries no `fetch_url` (no `fetch_url` in the pinned tree). Records: RS-18a, RS-23e, RS-23a (second case).
- Version selection answers `2026-04-06` for an absent header and 400 for `0.1` (RS-11a); mixed granted and ungranted
  `fields` answers 400 `invalid_request`, not 403 `field_not_granted` (RS-31a); the 401 challenge names no
  `resource_metadata` and the metadata lacks a required `pdpp_` member (RS-16a).

### Cause not isolated

- RS-7b, RS-8, RS-20c, RS-20d: the first `changes_since` page carried no `next_changes_since`, and an incremental
  request answered 410. The product implements the member (`routes/pdpp-records.ts`), so the request form the case
  sends, or the reseeding this adapter does before each grant, may be the cause. Needs a read of the case's first request.
- RS-15a, RS-21a, RS-22a (first case): the case's own detail names the product behaviour (a stream metadata with fields
  the grant does not name; a page cursor accepted under another grant; date-bound ordering). Not reproduced outside the run.

### A fixture cause, known

- RS-13 (`owner-reads-records-without-a-grant`, Core line 2592, a SHOULD): the owner's list returned 200 with 5 records.
  The case expects the records of both instances in the cast, including `instances.second`. This server holds one
  instance per source, so the second instance cannot exist and the case cannot pass here. Read this Fail as
  "the fixture cannot supply a second instance", not as a failure of owner self-export.

### Authorization family (24 records plus S10-grant-integrity-2)

The server publishes no RFC 9126 pushed-authorization endpoint (`VANA_SERVER_LIMITS`). The cases then start each
request at `authorization_endpoint` with `authorization_details`
(`src/tests/authorization-family-support.ts`). This server's journey is an owner-authenticated session
(`POST /pdpp/v1/authorize`), so every request the cases send, valid or not, was refused ("Valid accepted: false").
The valid-request refusals mean the cases cannot tell a product refusal from a request this route never accepts. They
read as Fail, not Not verified. This is a suspected suite or adapter-fit defect, not confirmed: the server log records
no requests, so the refusal was not read on the wire. S10-grant-integrity-2 (Core Section 10, a SHOULD) is a true
statement about the product: no pushed endpoint is published.

## Resources family: supplied and missing

See `docs/targets/vana-personal-server.md`. Supplied: the five-stream cast seeded through the server's ingest and blob
routes, owner token, grant journey, owner remove, upsert and patch. Missing (stay Not verified, named input): a second
and an absent instance, a clock, and any control the server does not publish.
