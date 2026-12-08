# Reading the Vana report

Report: `vana-personal-server.report.json` and `vana-personal-server.report.md`, one run of the composed Vana deployment:
the Vana Personal Server (`scripts/vana-target.sh`, personal-server-ts `31958b7054fc6f023ce714453452943aa7e005d7`, the
`main` tip of 2026-12-07) as authorization server and resource server, with Vana Account (`scripts/vana-account.sh`,
unity-surfaces `origin/pdpp-conformance` at `dd18fd5b7`) as the owner's consent surface in front of it. Suite revision
`a43657e9c1` (named in the report's `suite` field). Two full runs on this tree gave the same outcome for every record.

Counts: in scope 1278; pass 218; fail 51 (50 required, 1 recommended: 8.L2052a, a SHOULD); not applicable 34; not verified 903 (target 878, suite 25); optional 69;
not tested 2; other party 1.

| Role                 | Pass | Fail | Not applicable | Not verified |
| -------------------- | ---: | ---: | -------------: | -----------: |
| authorization-server |  100 |   31 |             21 |          588 |
| resource-server      |  110 |   20 |              2 |          306 |
| source-declaration   |    8 |    0 |             11 |            9 |

The resource-server Fail column counts the one recommended Fail, 8.L2052a (SHOULD); 19 of its 20 are required.

## What changed and why

The previous report (suite `544f443919`, personal-server-ts `9b19e89c34`, the tip of `feat/pdpp-as-grants` of
2026-09-19) was a run of a branch that `main` has since left behind. This report is the run of `main`. Previous counts:
pass 41, fail 91, not applicable 15, not verified 1059 (target 1041, suite 18); authorization server 25/76/4/635 and
resource server 8/15/0/415 (pass/fail/not applicable/not verified).

Every outcome change against that report:

- Fail to Pass (41): 6.11-16, 6.11-4, 6.11-5, 6.6-5, 6.6-6, 6.8-1, 6.8-2, 6.9-7, 6.9-7-mn, 6.R1090-5a, 6.R1090-5b, 6.R1187-1, 6.R1206-1, 6.R1206-2, 6.R1210-1, 7-1692-0, 7.24-2, 7.24-3, 8.17-1, 8.17-10, 8.17-11, 8.17-13, 8.5-5, 8.L2001a, 8.L2047a, 8.L2417b, 8.L2417c, 8.L2442e, 8.L2482a, 8.L2482c, 8.L2484c, AS-14a, AS-14c, AS-32, AS-5b, AS-5c, AS-6b, O7-1, RS-11a, RS-16a, S10-revocation-10.
- Not verified to Pass (137): 4.10-1, 4.3-1, 4.3-3, 4.4-1, 4.4-14, 4.4-15, 4.4-3, 4.6-10, 4.6-7a, 4.7-14c, 4.7-16, 4.7-17a, 4.7-17b, 4.7-18, 4.7-20, 6.16-10, 6.16-12, 6.R1202-5, 6.R1262-4, 7-1376-4, 7-1378-6, 7-1402-4, 7-1402-5, 7-1402-6, 7-1402-7, 7-1402-8, 7-1403-4, 7-1403-5, 7-1484-4, 7-1484-4b, 7-1714-0, 7-1714-3, 7-1808-11, 8.12-19, 8.12-27, 8.12-7, 8.12-8, 8.12-9, 8.15-3, 8.16-7, 8.17-4, 8.L1963a, 8.L1967a, 8.L2036a, 8.L2036b, 8.L2036c, 8.L2044a, 8.L2046a, 8.L2107a, 8.L2107b, 8.L2109a, 8.L2110a, 8.L2110c, 8.L2110d, 8.L2110f, 8.L2218a, 8.L2218b, 8.L2221a, 8.L2223a, 8.L2223b, 8.L2224a, 8.L2225a, 8.L2226b, 8.L2230b, 8.L2232c, 8.L2234b, 8.L2247e, 8.L2251d, 8.L2253a, 8.L2253c, 8.L2364a, 8.L2367a, 8.L2369a, 8.L2380a, 8.L2384a, 8.L2384b, 8.L2414a, 8.L2416b, 8.L2418a, 8.L2420a, 8.L2422a, 8.L2424a, 8.L2425a, 8.L2429a, 8.L2434b, 8.L2500a, AS-20, AS-24a, AS-24b, AS-24c, AS-27e, AS-27f, AS-31b, AS-35, AS-35b, AS-40, D5-2, P4-5, P5-1, P5-2, P5-3, P5-4, P8-1, P8-2, P8-3, RS-10, RS-14, RS-16c, RS-19, RS-19-expired, RS-19-revoked, RS-21a, RS-21b, RS-22a, RS-22b, RS-22c, RS-26a, RS-30c, RS-31a, RS-31b, RS-32a, RS-5b, RS-6, RS-8, RS-9a, S10-revocation-13, S10-revocation-4, S10-revocation-5, S10-revocation-6, S10-revocation-9, S10-token-security-13, S10-token-security-15, S10-token-security-16, S10-token-security-17, S10-token-security-18, S10-token-security-6, S10-token-security-7.
- Fail to Not verified (32): 5.6-3, 6.0-1, 6.1-8, 6.11-10, 6.11-11, 6.11-12, 6.11-6, 6.12-14, 6.13-2, 6.13-3, 6.14-2, 6.14-3, 6.14-4, 6.14-6, 6.14-7, 6.14-8, 6.14-9, 6.15-5, 6.15-6, 6.15-8, 6.16-1, 6.16-19, 6.16-2, 6.16-20, 6.16-4, 6.16-5, 6.16-6, 7.2-14, 7.2-3, 7.3-2, 7.3-3, AS-9. The request the old server refused is now accepted, and the
  next step (an owner choice Account does not forward, or a read the deployment cannot supply) is the missing input.
- Not verified to Fail (32): 4.6-5b, 4.7-14a, 6.16-11, 6.16-9, 7-1403-6, 8.L1959b, 8.L1962a, 8.L2223c, 8.L2226a, 8.L2236b, 8.L2251a, 8.L2255b, 8.L2334a, 8.L2334b, 8.L2416a, AS-11a, AS-11c, AS-27a, AS-28a, AS-28c, AS-28d, AS-29e, AS-31a, AS-31c, AS-51a, AS-51b, RS-1, RS-20a, RS-20c, RS-23e, RS-2a, RS-7b. These are reads and reviews the old report could not reach.
- Not verified to Not applicable (19): 6.8-22-mn, 6.R1289-1, 6.R1296-1, 7-1650-0, 7.18-28, 8.L2421a, 8.L2423a, AS-36a, AS-36b, AS-36c, AS-36e, AS-36f, AS-36g, AS-37a, AS-37b, AS-37e, AS-42f, S10-token-security-8, S10-token-security-9.
- Pass to Fail (1): AS-18b. See "Read with care".

How the owner steps run: the owner's review, approval and denial go through Account's
`/api/pdpp-consent/:session/{review,approve,deny}` routes, which authenticate the Account owner and forward to the
server. An earlier run of this adapter with the server's own owner routes in place of Account gave the same outcomes,
record for record, as the matching Account run, so Account forwards faithfully.

How `main` boots differently from the old pin, all handled by the launcher and the target adapter (no Personal Server or
Account code changed):

- An owner token is issued for one source (`POST /pdpp/v1/owner/token` takes `{source_id}`) and refused for another.
- A record or blob write names the source's configured method and a binding generation. The boot file configures one
  method per declared source.
- The server refuses every record read and write with `ACCOUNT_MODE_UNKNOWN` (503) until it hears the owner's account mode.
  The launcher posts Account's one message, "not switched", to `POST /v1/account-mode/evidence` with the boot credential.
  The seeded records live in the mode of a person who has not switched to stream sync.
- Records are checked against the declaration when written. The resources declaration now says its consent time field may
  be null, as one of its fixture records is.
- `POST /pdpp/v1/revoke` takes the owner's disposition ("keep" or "delete") and answers 400 without one. The adapter sends it.
  Blob ids are now `sha256:` digests.

## Read with care

- **The client entry is played by the run.** The server's advertised `authorization_endpoint` (`/pdpp/v1/authorize`)
  answers a client `GET` with 404. In Vana's deployment a client never calls it: Context Gateway takes the client's
  request, and the owner's consent surface opens the server session (`POST /pdpp/v1/authorize` with the owner token).
  Context Gateway is outside this deployment, so the run plays that step with the client's own parameters. The report's
  limits say so, and evidence labelled "OAuth authorization endpoint (GET)" is that step.
- **What Account does not exercise.** Privy sign-in is replaced by one Account session row in a disposable database. The
  owner's Personal Server token is minted from the boot credential, not a wallet signature. The consent page is not
  rendered: it opens only from a Context Gateway flow. The review is read from the route the page calls.
- **AS-18b may be the run's arrangement, not the server.** The only credential that can call `POST /pdpp/v1/introspect`
  is an owner token (a client token is refused with `invalid_client`), so the run introspects the client's token as the
  resource server. The answer carries `pdpp_instance_bindings`, which Core 2002 gives the resource server and 2534 forbids
  returning "to a client". The old pin did not return it to this caller. Whether this is a server defect or a case that
  cannot be driven on this deployment is for the report's owner to decide; it is not settled by this run.
- **The 32 new Fails were read by the rule, not each on the wire.** Three that the run itself caused (the adapter's revoke
  lacked the disposition, so grants stayed live: 8.16-7, 8.L2425a, RS-19-revoked) were found and fixed before this run.
  The rest read as the server's answer on the deployment's seeded fixture but have not each been replayed by hand.

## Product Fails, with the Core text they break

Each group was read on the wire: the server's own `error_description` for the request named.

Fixed on `main` since the old pin, and now Pass: the resource server supports PDPP-Version `0.1` (RS-11a; the 168 read
records it held at Not verified now run), `["*"]` fields (6.11-4), Core-shaped presets and views at issuance (AS-5b, AS-5c,
6.R1187-1, 6.R1206-1, 6.R1206-2, 6.R1210-1), unknown members and processing permissions refused (6.6-5, 6.6-6, 6.8-1, 6.8-2,
6.9-7, 6.9-7-mn, AS-14a, AS-14c, O7-1), purposes outside Appendix A (AS-6b, 6.R1090-5a, 6.R1090-5b), retention `PnD`
(7.24-2, 7.24-3), `resources` with an invalid instance combination (6.11-5), the `{type, grant}` token response (AS-32,
8.L2001a, 8.L2047a) and 7-1692-0.

Still Fail from the old report (18): 6.11-14, 6.R1202-1, 6.11-17, AS-27b, AS-2a, 6.14-1, 6.15-1, 6.15-2, 6.15-3, 6.15-7,
6.15-9, 6.15-16, 6.15-17, 7.2-7, AS-12, 7.22-1, AS-33 (required), and 8.L2052a (recommended, a SHOULD).

1. **The owner review does not read Core-shaped presets and views.** A declaration with `selection_presets[].id` and
   per-stream `views[].id` is accepted at issuance, then the review answers "selection preset 'basic' is not defined by the
   retained snapshot" and "view 'chronological' is not defined for this source" (also "view 'summary' ..."). Core 1096 and
   1187 make both protocol-enforced. A valid request that uses a view or preset therefore never reaches review, which fails
   the controls of AS-27b, AS-2a, AS-53 (6.14-_, 6.15-_) and AS-12. The old report's reasons "`minimum` refused under the Core
   detail type" and "time bounds at millisecond precision" are gone: a `minimum` and a one-nanosecond time range are now
   accepted and reach review when sent without a view.
2. **No grant-lifecycle type.** The metadata does not advertise `https://pdpp.dev/grant-lifecycle` (AS-33, 7.22-1). Core 1804:
   "Every AS MUST support this type and advertise it in `authorization_details_types_supported`."
3. **No `resource_name` (recommended, not required).** The protected-resource metadata lacks it (8.L2052a). Core 2052
   makes it a SHOULD, so this Fail is a missed recommendation and does not decide the verdict.
4. **The final approval artifact (7.2-7)** does not carry every resolved term Core 1411 lists.

New Fails, from reads and reviews the old report could not reach (32, listed in the change list above). Core text for each
is in the report; the groups are: stream reads and incremental sync (8.L2226a, 8.L2251a, 8.L2255b, RS-7b, RS-20a, RS-20c,
8.L2334a, 8.L2334b, 8.L2236b, 8.L2416a, 8.L2223c, 4.6-5b, 4.7-14a, 7-1403-6, RS-1, RS-2a, 8.L1959b, 8.L1962a, RS-23e); the
owner review's disclosure of time, purpose, retention and required fields (AS-28a, AS-28c, AS-28d, 6.16-9, 6.16-11, AS-31a, AS-31c,
AS-51a, AS-51b); canonical resource keys (AS-11a, AS-11c); a declaration that names an integer field as a consent time
(AS-27a); and the token body revealing `pdpp_instance_bindings` or the internal subject to the client (AS-29e).

## What stays Not verified, and why

| Records | Missing input                                              | Why the deployment cannot supply it                                                                                                             |
| ------: | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
|     108 | Isolated lifecycle deployment and failure domains          | no crash, restart or clock control                                                                                                              |
|      47 | Owner-ending and erasure-history operation                 | the run supplies no owner ending that records an erasure history; `/pdpp/v1/revoke` takes a disposition but the cases need more than it returns |
|      24 | Owner interaction location                                 | the owner review refused the request (see Fail 1)                                                                                               |
|      24 | Isolated requester metadata and trust control              | no such control                                                                                                                                 |
| 24 + 22 | RS-to-AS introspection capture; separated resource fixture | AS and RS are co-located in one process                                                                                                         |
|      20 | Owner choices on the consent surface                       | Account forwards only instance choices and the review digest                                                                                    |
|      20 | A client response that carries freshness                   | not observed in this run                                                                                                                        |
|      17 | Approved client grant for the case's synthetic selection   | a second-instance grant is refused                                                                                                              |
|      16 | Owner narrowing control                                    | Account's consent routes forward instance choices only                                                                                          |
|      13 | An owner review of the pending request                     | the review answered 400 for a preset or view the server does not read (Fail 1)                                                                  |
|      13 | Isolated owner eligibility control                         | no such control                                                                                                                                 |
|      12 | Rendered owner disclosure                                  | the consent page opens only from Context Gateway                                                                                                |
|      12 | Representative sessions                                    | none                                                                                                                                            |
|      11 | Owner language choice                                      | Account's consent routes take none                                                                                                              |
|      10 | Exact retained declaration read-back                       | the server publishes no route returning the accepted document                                                                                   |
|      10 | Registered confidential client                             | the server registers public clients only                                                                                                        |

The 25 suite-caused Not verified are the suite's: records written for a separated AS and RS whose planned Core condition the
co-located topology does not decide, and a few where a case passed without recording the exchange that decides a clause.
`heldData` is the client role, which a Personal Server does not claim.
