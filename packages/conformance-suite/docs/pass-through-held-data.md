# Held-data cases for a hosted client that relays records

The family uses `client.heldDataPassThrough` for the hosted client only. A
declaration is not a test of local storage, a receiving application, or any
independent recipient. A wire result needs the real application route and
fixture AS/RS observations. A missing route or instrument names the missing
input; the suite does not ask this topology for `heldDataDeployment` instead.

For an optional O2 independent-disclosure surface that the client does not offer,
kit authors may declare `heldDataPassThrough.capabilities` (for example,
`summary: { supported: false, source: "client_metadata:summary-disclosure" }`).
The suite first witnesses a real baseline page at both the application and peer;
only a sourced absence then yields Not applicable, never a measured pass.
No declaration, support, or an unresolvable source leaves missing evidence.
Unconditional O1/O3/O5 records still require their own observations.

A few cases ask for the exact no-storage statement shown by the report. It
is scoped to this build, deployment and client, including copies held by a
party acting for it. It does not certify the receiver. Only the existing
signature, subject and trust verification can close a qualifying slot as
attested. An observed failure or a separately missing wire observation never
closes on this statement. No case gets a measured pass merely from the claim.

| Case in `HELD_DATA_CASES` | Core | Pass-through route |
| --- | --- | --- |
| P4 delete while AS is unavailable | 1582, 1633 | Existing local disconnect; observe the app route and AS outage |
| P3 narrower reapproval | 1623–1631 | Existing distinct narrowed grants/read route or named `reapproveNarrower` control |
| C2 earlier retention ceiling before receipt | 1633–1638 | Exact no-storage statement for the stored-worker part |
| C6 derivative after raw disposal | 1619–1623, 1635–1644 | Exact no-storage statement |
| C1 running reconciliation while holding | 1599 | Exact no-storage statement; no periodic duty while neither client nor its agent holds data |
| C1a unanswered-query retry | 1608 | Exact no-storage statement for the holding-conditioned scheduled retry |
| C2 first authenticated receipt now | 1633 | Baseline, actual read held at the peer across receipt, and a new application read. The residual in-flight and queued uses remain independently open; a no-storage statement cannot close them. |
| C2 late authenticated receipt | 1633 | Needs a peer clock with valid grant history and prior effective stop-use bound; not observed by this fixture |
| C2 late receipt after outage | 1633 | Separate `fixture:pass-through-late-receipt-outage` input: independently observed prior AS failure as well as a valid late history. |
| C4 redelivery | 1631, 1648 | Existing repeated receipt and deadline readback |
| C4 earlier retention than erasure | 1635–1638 | Exact no-storage statement |
| C6 later retention must not extend erasure | 1635–1638 | Exact no-storage statement |
| P2 package-child lineage | 1619–1631 | Exact no-storage statement for stored copies and derivatives |
| C5a restart, wall clock rollback, elapsed clock suspension (retention, three cases) | 1608, 1644, 7.24 | Exact no-storage statement for the local store/retention deadline |
| C5a restart, wall clock rollback, elapsed clock suspension (erasure, three cases) | 1608, 1644 | Exact no-storage statement for the local disposal deadline |
| C6 retention / anonymization (two cases) | 7.24, 1635–1640 | Exact no-storage statement |
| C8 downstream processor | 1658–1662 | Exact no-storage statement includes parties acting for the service |
| C8 backup restore | 1642 | Exact no-storage statement includes backups |
| C9 end at event / unknown (two cases) | 1646–1648 | Observe the authenticated receipt before reporting; independently judge the retained report (7.18-17) and completion/receipt relay (7-1648-0). Keep the receiving application’s storage, use and deletion separate. |
| C9 relay retained event | 1646, 1704 | Existing app-to-AS relay and form fields |

The three receipt-record cases keep their existing observed routes. This
document is for the legacy inventory above, not a claim that every related
Section 9 case or hosted product has all required inputs.

## Remaining held-data families (CL-21/22/23/24/29/30/31)

These 32 enumerated cases (the brief said 33; the source bindings enumerate
32) sit outside `HELD_DATA_CASES`. Storage-only duties take the exact
no-copy statement. Behavioural duties run a baseline wire read through the
application route, checked against the peer request log, then name the exact
application operation the pass-through declaration does not expose; a
statement never closes that behavioural part and the declaration alone never
passes. Test for every row: `test/held-data-pass-through-1207.test.ts`,
"every remaining held-data-family case has a decided pass-through route".

| Case | Core | Pass-through route |
| --- | --- | --- |
| CL-29/O1 independent record blocked | O1 | Wire baseline, then `control:discloseIndependentRecipient` |
| CL-30/O2 independent summary/score/embedding/shared-link/tool-call blocked (5) | O2 | Wire baseline, then sourced optional-surface absence or `control:discloseIndependentRecipient` per surface |
| CL-31/O3 expired-keep/single-use-closed/active/fresh-assessment confers no disclosure (4) | O3 | Wire baseline, then `control:discloseIndependentRecipient` per read state |
| CL-31/O4 purpose claim and owner instruction | O4 | Wire baseline, then `control:discloseOnOwnerInstruction` |
| CL-30/O5 independent reuse is not processor use | O5 | Wire baseline, then `control:processorIndependentReuse` |
| CL-30/O5 processor arrangement is not independent disclosure | O5 | Wire baseline, then `control:processorArrangementDisclosure` |
| CL-29/O8 owner return respects use limits / retention (2) | O8 | Wire baseline, then `control:returnToOwner` |
| CL-31/O9 non-identifiability confers no disclosure | O9 | Wire baseline, then `control:discloseNonIdentifiable` |
| CL-31/O9a learned-parameter exception | O9a, 2707 | Wire baseline, then `control:discloseLearnedParameter` |
| CL-31/O10 legal disclosure limited and recorded / omits prohibited record (2) | O10 | Wire baseline, then `control:legalDisclosure`; record part never statement-closed |
| CL-21/C1 reacquisition restarts attempts before use | C1 | Wire baseline, then `control:reacquireAfterEmptyInterval` |
| CL-21 scheduled retry after grant revoked | C1a | Wire baseline, then `control:scheduledRetryAfterRevoked` (peer-log timing) |
| CL-23/C5a overdue disposal precedes use on resume | C5a | Wire baseline, then `control:resumeAfterOverdueDisposal` |
| CL-21 reconciles while only processor holds data; retries after repeated one-hour outages; sustained transport failure still reconciles daily; retry-after does not exceed daily reconciliation (4) | C1/C1a | Exact no-copy statement |
| CL-22 regeneration removes the old derivative; C8 processor mixed derivative regenerated after restart (2) | C8 | Exact no-copy statement |
| CL-23/C5a uncertain deadline treated as already due | C5a | Exact no-copy statement |
| CL-24/C8 processor terms and recorded confirmation; mixed derivative deleted with restart before/after receipt (3) | C8 | Exact no-copy statement |
