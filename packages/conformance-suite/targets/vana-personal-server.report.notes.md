# Reading the Vana report

Report: `vana-personal-server.report.json` and `vana-personal-server.report.md`, one run of the composed Vana deployment:
the Vana Personal Server (`scripts/vana-target.sh`, personal-server-ts `9b19e89c348bc152927034217d26c89c975f10c2`) as
authorization server and resource server, with Vana Account (`scripts/vana-account.sh`, unity-surfaces
`origin/pdpp-conformance` at `dd18fd5b7`) as the owner's consent surface in front of it. Suite revision `544f443919`
(named in the report's `suite` field).

Counts: in scope 1278; pass 41; fail 91; not applicable 15; not verified 1059 (target 1041, suite 18); optional 69;
not tested 2; other party 1.

| Role                 | Pass | Fail | Not applicable | Not verified |
| -------------------- | ---: | ---: | -------------: | -----------: |
| authorization-server |   25 |   76 |              4 |          635 |
| resource-server      |    8 |   15 |              0 |          415 |
| source-declaration   |    8 |    0 |             11 |            9 |

## What changed and why

The authorization and token families now run. Before this run, the suite had no way to get the owner to review a
request on this server, so almost every authorization record read Not verified for a target cause. Measured on the same
suite before the change (lane base `55aa1aac3a`): pass 31, fail 28, not applicable 15, not verified 1132 (target 1127).
The resource-server and source-declaration rows did not change.

Every outcome change against that baseline:

- Not verified to Fail (64): 6.0-1, 6.1-8, 6.11-4, 6.11-5, 6.11-6, 6.11-10, 6.11-11, 6.11-12, 6.11-14, 6.11-16, 6.11-17,
  6.12-14, 6.13-2, 6.13-3, 6.14-1, 6.14-2, 6.14-3, 6.14-4, 6.14-6, 6.14-7, 6.14-8, 6.14-9, 6.15-1, 6.15-2, 6.15-3, 6.15-5,
  6.15-6, 6.15-7, 6.15-8, 6.15-9, 6.15-16, 6.15-17, 6.16-1, 6.16-2, 6.16-4, 6.16-5, 6.16-6, 6.16-19, 6.16-20, 6.6-5,
  6.6-6, 6.8-1, 6.8-2, 6.9-7, 6.9-7-mn, 6.R1090-5a, 6.R1090-5b, 6.R1187-1, 6.R1202-1, 6.R1206-1, 6.R1206-2, 6.R1210-1,
  7.2-3, 7.2-14, 7.24-2, 7.24-3, AS-2a, AS-5b, AS-5c, AS-6b, AS-14a, AS-14c, AS-27b, O7-1.
- Not verified to Pass (9): 6.R1090-4, 6.R1090-6, 6.R1091-2, 8.4-3, AS-6a, AS-8, S10-revocation-20, SA-1, SA-1b.
- Fail to Pass (1): AS-1. See "Read with care" below.

How the owner steps run: the owner's review, approval and denial go through Account's
`/api/pdpp-consent/:session/{review,approve,deny}` routes, which authenticate the Account owner and forward to the
server. An earlier run of this adapter with the server's own owner routes in place of Account gave the same outcomes,
record for record, as the matching Account run, so Account forwards faithfully and every Fail below is the server's
answer.

## Read with care

- **The client entry is played by the run.** The server's advertised `authorization_endpoint` (`/pdpp/v1/authorize`)
  answers a client `GET` with 404. In Vana's deployment a client never calls it: Context Gateway takes the client's
  request, and the owner's consent surface opens the server session (`POST /pdpp/v1/authorize` with the owner token).
  Context Gateway is outside this deployment, so the run plays that step with the client's own parameters. The report's
  limits say so, and evidence labelled "OAuth authorization endpoint (GET)" is that step. AS-1 (accepts the RAR envelope)
  passes on what the server decided, not on the server serving a client GET. The previous report read the 404 as a Fail
  of 21 authorization records; that reading tested the missing Gateway, not the server.
- **What Account does not exercise.** Privy sign-in is replaced by one Account session row in a disposable database. The
  owner's Personal Server token is minted from the boot credential, not a wallet signature. The consent page is not
  rendered: it opens only from a Context Gateway flow. The review is read from the route the page calls.

## Product Fails, with the Core text they break

Each group was read on the wire: the server's own `error_description` for the request named, or its acceptance of a
request Core says it must refuse.

1. **Resource server does not support PDPP-Version `0.1`.** It selects `2026-04-06` when the header is absent, refuses an
   explicit `0.1` with 400, and its metadata does not publish `pdpp_provider_connect_version: "0.1"`. Fails RS-11a and
   holds 168 read records at Not verified ("Core HTTP 0.1 confirmed on the read") plus 15 more ("not confirmed on HTTP
   400"). Core 2438: "An RS claiming conformance to this specification MUST support `0.1` at its advertised
   `pdpp_core_query_base`." Core 2047: "the value MUST be `"0.1"` and that contract MUST be supported."
2. **`minimum` refused under the Core detail type.** "stream carries minimum, which requires the
   https://pdpp.dev/data-access/0.2 detail type" (24 refusals). Core 1189 lists `minimum` as a member of the Core
   `https://pdpp.dev/data-access` stream request. Fails 6.14-1 to 6.14-9, 6.15-*, 6.12-14, 6.16-19 and the AS-51 and
   AS-53 records that start from a valid minimum.
3. **Field wildcard refused.** `fields: ["*"]` answers "requests fields absent from the retained schema: \*". Core 1188:
   "`["*"]` requests all permitted fields; `*` MUST then be the only element." Fails 6.11-4.
4. **Core-shaped presets and views not read.** A declaration with `selection_presets[].id` and per-stream `views[].id`
   is accepted, then "selection preset 'basic' is not defined by the retained snapshot" and "view 'chronological' is not
   defined for this source". Core 1096 and 1187 make both protocol-enforced at issuance. Fails AS-5b, AS-5c and the
   stream-shape records 6.R1187-1, 6.R1206-1, 6.R1206-2, 6.R1210-1.
5. **Time bounds.** A `date-time` pair one nanosecond apart is refused as "since must precede until" (the server compares
   at millisecond precision). Core 1202: each bound "MUST have the type of the stream's `consent_time_field`" and the AS
   rejects "a `since` that is not before `until`". Fails AS-27b, 6.11-14, 6.11-16, 6.11-17, 6.R1202-1.
6. **Requests Core says must be refused are accepted.**
   - an unknown member in a detail (Core 1099: "the AS MUST reject a detail that carries a member that neither Core nor a
     profile the AS supports defines"): 6.6-5, 6.6-6, 6.0-1;
   - malformed, duplicate or unsupported `processing_permissions`, and the reserved AI-training identifier (Core 1126
     "MUST reject"; Core 1166 "MUST NOT advertise it and MUST reject a request that carries it"): AS-14a, AS-14c, 6.8-1,
     6.8-2, 6.9-7, 6.9-7-mn, O7-1;
   - a purpose outside Appendix A with no `purpose_description` (Core 2519, item 6: "Rejects a detail with a code outside
     Appendix A that lacks a non-empty `purpose_description`"): AS-6b, 6.R1090-5a, 6.R1090-5b;
   - retention `max_duration` other than `PnD` (Core 1847: "The AS MUST reject any other form"): 7.24-2, 7.24-3;
   - `resources` with an invalid instance combination: 6.11-5.
7. **Owner narrowing and recipient terms.** The AS-45, AS-51 and AS-30 records (6.11-6, 6.11-10 to 6.11-12, 6.13-2,
   6.13-3, 6.16-1 to 6.16-6, 6.16-20, 7.2-3, 7.2-14, 6.1-8) fail where the valid starting request is itself refused for
   reason 2 or 4, so the owner review they test is never reached.
8. **Kept from the previous report.** Token response and introspection carry a v0.1 summary, not `{type, grant}` (AS-32,
   8.L2001a, 7.3-2, 7.3-3; Core 2548: "Returns one `{ type, grant }` element per covered grant in every token
   response"), which also holds 32 records at Not verified. No grant-lifecycle type or `pdpp_grant_lifecycle_endpoint`
   in metadata (AS-33, 7.22-1, 7-1692-0). RS-16a, 8.L2052a, S10-revocation-10, AS-9, AS-12 and 5.6-3 are unchanged.

## What stays Not verified, and why

| Records | Missing input | Why the deployment cannot supply it |
| ------: | ------------- | ----------------------------------- |
| 168 + 15 | Core HTTP 0.1 on the read | product Fail 1 |
| 108 | Isolated lifecycle deployment and failure domains | no crash, restart or clock control |
| 47 | Owner-ending and erasure-history operation | the server has none; `/pdpp/v1/revoke` takes no disposition |
| 33 | Owner interaction location | the server refused the valid starting request (product Fails 2 to 5) |
| 33 | Owner review control that sets the grant expiry | Account forwards only instance choices and the review digest |
| 32 | Decoded Core grant issued with the token | product Fail 8 (AS-32) |
| 24 | Isolated requester metadata and trust control | no such control |
| 24 + 22 | RS-to-AS introspection capture; separated resource fixture | AS and RS are co-located in one process |
| 17 | Approved client grant for the case's synthetic selection | one instance per source; a second-instance grant is refused |
| 14 | `pdpp_grant_lifecycle_endpoint` | not published |
| 13 | Isolated owner eligibility control | no such control |
| 12 | Rendered owner disclosure | the consent page opens only from Context Gateway |
| 12 | Representative sessions | none |
| 11 | Owner language choice | Account's consent routes take none |
| 10 | Exact retained declaration read-back | the server publishes no route returning the accepted document |
| 10 | Registered confidential client | the server registers public clients only |

No reason reads "Family adapter: X" for a family this deployment serves. `heldData` is the client role, which a Personal
Server does not claim.

The 18 suite-caused Not verified are the suite's: 12 records written for a separated AS and RS whose planned Core
condition the co-located topology does not decide; two where AS-24 passed without recording the exchange that decides
7.0-1 and 7.0-2; and one each for a role-manifest capability condition, a complete client grant to compare with the RS,
a two-stream lookup fixture, and a version check on an HTTP 400.
