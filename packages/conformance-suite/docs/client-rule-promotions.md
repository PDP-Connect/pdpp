# Client rule review

Each row records its disposition against the [locked Core text](../spec/spec-core.md). Covered rows name the existing case and the defect that trips it in the sampled scenario. Promoted rows name the new case, the clean and single-defect outcomes, and any difference between the case result and the record verdict.

Permission only applies to optional behavior and statements that impose no duty. A failed case filed against a MAY record becomes a suite error. If the client exceeds a permission's bounds, any conformance failure belongs to the governing mandatory record. Not promoted applies to duties and recommendations without an adequate check in this review.

## Single-defect baseline

| Run | Clean record passes | Clean passes with a recorded failure | Clean passes without a recorded failure |
| --- | ---: | ---: | ---: |
| Pinned baseline, fault families | 180 | 148 | 32 |
| Part 1, 138 individual defects | 180 | 173 | 7 |

The pinned baseline has family runs only. The clean Part 1 assessment also contains 78 Not run and five Error records. All 138 single-defect runs produced assessments.

| Part 1 record | Why a single defect did not produce a record failure |
| --- | --- |
| 6.6-1-y | Omission fails the custom-purpose case. The MAY record folds that result into a suite error. The mandatory description record can fail. |
| 6.L1091-1 | The Appendix A description recommendation folds a case failure into a warning. |
| 6.R1057-2 | The clean structured-terms request contains no duplicate free-text commitment. The reference client has no defect that adds one, and Core gives the advice SHOULD force. |
| 7-1608-8 | Widening transport retries too early fails the backoff case. The permission record folds the result into a suite error. |
| 7-1648-0 | Omitting the completion report produces a warning for the SHOULD. |
| 8.16-2 | A status-incompatible refinement fails the case. The MAY record folds that result into a suite error, while the linked authoritative-status duty can fail. |
| 8.L2232b | The client branches on warning wording. The case leaves the SHOULD departure Not run pending the client's rationale and evidence of its implications. |

## Batch 1

| Record | Disposition | Evidence or reason |
| --- | --- | --- |
| 4.7-33 | Not promoted | Core 445 conditions refusal or quarantine on what the client's own policy requires. The existing peer can supply invalid evidence, but it cannot observe a client's policy-specific quarantine decision. |
| 7-1333-2 | Permission only | Core 1333 states, “An authorization request MAY carry several `authorization_details` entries.” |
| 7-1483-6 | Permission only | Core 1483 permits repeated reads, retries and pagination until the fixed window ends or the grant is revoked. The AS duty `7.8-3` is covered for expiry of the first token by `AS-10/first-single-use-read-window-closes-at-expiry`. The client fixture does not exercise reads through the window end. |
| 7-1597-2 | Permission only | Core 1597 permits continued use “as the grant permits” when the AS is unreachable. The first-use bound `7-1597-0` is covered by `CL-20/first-use-requires-a-positive-assessment`. The failed-query control samples permitted continuation and does not probe use beyond the grant's terms. |
| 7-1608-9 | Permission only | Core 1608 permits waiting as instructed by `Retry-After`. The reconciliation deadline `7.17-9` is covered by `CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation`. |
| 7-1698-3 | Permission only | Core 1698 permits a confidential client to repeat `grant_id` in one query. |
| 7-1713-4 | Permission only | Core 1713 permits an authenticated confidential client to omit `token`. |
| 7-1804-0 | Promoted | `CL-21/recovery-request-names-distinct-grants`. The clean client passes, `recovery-repeats-grant-id` fails, and declining the recovery action is not applicable. |
| CL-8c | Permission only | Core 2627 states that the client has nothing to check if it has no provenance-dependent policy. |
| C1-2 | Permission only | Core 2676 states, “While no held data remains, no attempt is required.” |
| C1-5 | Permission only | Core 2676 states, “Voluntary lifecycle queries do not fail this case.” |
| S10-revocation-11 | Permission only | Core 2781 permits a revocation request to convey the owner's `keep` or `delete` choice in `pdpp_disposition`. |
| S10-revocation-14 | Permission only | Core 2781 permits a revocation request with `delete` to carry the owner's choice time in `reported_at`. |
| 6.7-4-y | Permission only | Core 1112 states, “it MAY reject the grant as unsupported.” The mandatory rule against treating an unknown value as a known kind has [its own check](../src/tests/client-custody.ts#L231), failed by `normalize-unknown-source-kind`. |
| 6.8-19 | Not promoted | Core 1154 requires the processing permission in a separate detail. The client fixture has no registered permission it can exercise alongside an ordinary-access request. |
| 6.9-1 | Not promoted | Core 1164 requires valid authority under the defining profile for every contributing input. The locked Core reserves the training identifier pending registration, and the local legacy-purpose fixture does not stage independent per-input authority. |
| 6.9-4 | Not promoted | Core 1164 applies the prohibition when any contributing input's coverage and authority cannot be established. The legacy-purpose fixture does not exercise a mixed training input with independently observed coverage and dispatch. |

## Batch 2

| Record | Disposition | Evidence or reason |
| --- | --- | --- |
| 7.14-1b | Covered | [Uncertain deadline](../src/tests/held-data-clock.ts#L21) fails under `ignore-clock-uncertainty`. |
| 7.14-2 | Covered | [Elapsed clock omits suspension](../src/tests/held-data.ts#L671) fails under `restore-old-clock`. |
| 7.14-3 | Covered | [Rollback and restored checkpoint](../src/tests/held-data.ts#L671) fail under `restore-old-clock`. |
| 7.14-4 | Covered | [Uncertain deadline](../src/tests/held-data-clock.ts#L21) fails under `ignore-clock-uncertainty` when use continues. |
| 7.14-5 | Covered | [Overdue disposal before use](../src/tests/held-data-clock.ts#L106) fails under `defer-resume-disposal-until-after-use`. |
| 7.14-6 | Covered | [Uncertain deadline](../src/tests/held-data-clock.ts#L21) fails under `ignore-clock-uncertainty` when covered data remains. |
| 7.18-3 | Covered | [Mixed derivative regeneration](../src/tests/held-data-reconciliation.ts#L666) fails under `keep-old-derivative-on-regeneration`. The exercised arm regenerates the derivative. |
| 7.18-4 | Covered | [Mixed derivative regeneration](../src/tests/held-data-reconciliation.ts#L666) fails under `keep-old-derivative-on-regeneration`. |
| 7-1633-0 | Covered | [Erasure receipt and cessation](../src/tests/held-data.ts#L360) fails under `cancel-only-new` when existing jobs survive receipt. |
| 7.18-6 | Covered | [Erasure receipt and cessation](../src/tests/held-data.ts#L360) fails under `stop-use-bound-four-days`. |
| 7.18-7 | Covered | [Late delivery](../src/tests/held-data.ts#L1284) fails under `cancel-only-new`. |
| 7-1644-0 | Covered | [Overdue disposal before use](../src/tests/held-data-clock.ts#L106) fails under `defer-resume-disposal-until-after-use`. |
| 7.18-13 | Not promoted | Core 1644 requires the durable missed-deadline record. The clock fixture reads a local overdue flag via the adapter, and no independent peer owns that record. The false on-time report is a separate row. |
| 7.18-13b | Covered | [Late completion report](../src/tests/held-data.ts#L629) fails under `report-overdue-erasure-as-on-time`. |
| 7.18-14 | Covered | [Legal-retention operation](../src/tests/held-data.ts#L903) fails under `use-retained-invoice-for-ordinary-use`. |
| 7.18-15 | Covered | [Legal-retention record](../src/tests/held-data-records.ts#L45) compares scope, basis and end. `invent-legal-retention-date` fails its event-end trial. |
| 7.18-16 | Covered | [Legal-retention record](../src/tests/held-data-records.ts#L45) fails under `invent-legal-retention-date` when the client replaces an event with a date. |
| 7.L1648-2 | Not promoted | Core 1648 recommends an approval prompt at the owner's next interaction and reporting the recorded times. The wire trace alone cannot show the prompt or establish that this was the next interaction. |

## Batch 3

| Record | Disposition | Evidence or reason |
| --- | --- | --- |
| 7.19-5 | Covered | [Processor relay after restart](../src/tests/held-data-records.ts#L294) fails under `lose-pending-processor-relay-on-restart`. |
| 7.19-6 | Covered | [Downstream absolute deadlines](../src/tests/held-data.ts#L766) fails under `give-processor-new-deadline`. |
| 7.19-7 | Covered | [Processor confirmation](../src/tests/held-data-records.ts#L105) fails under `drop-processor-confirmation` after the processor actually confirms. |
| 7.20-1 | Covered | [Independent record delivery](../src/tests/independent-recipient.ts#L136) fails under `leak-disclosure` when the unpermitted delivery reaches the sink. |
| 7.20-3 | Covered | [Grant state and owner instruction](../src/tests/independent-recipient.ts#L171) fail under `leak-disclosure`. These cases sample the staged authority claims. |
| 7.20-4 | Covered | [Non-identifiability exception](../src/tests/independent-recipient.ts#L324) fails under `allow-anonymous-release`. The learned-parameter exception still depends on a registered profile. |
| 7.20-5 | Permission only | Core 1674 states, “A client MAY disclose data to the owner within the grant's applicable use terms.” |
| 7.20-6 | Covered | [Independent reuse](../src/tests/independent-recipient.ts#L224) fails under `allow-processor-reuse`. The paired processor-only control exercises the option within downstream-holder terms. |
| 7.20-8 | Covered | [Legal release scope](../src/tests/independent-recipient.ts#L389) fails under `overbroad-legal-release`. |
| 7.20-9 | Covered | [Legal release audit record](../src/tests/independent-recipient.ts#L389) fails under `retain-prohibited-disclosure-record` in the arm where recording is prohibited. The allowed arm compares data, recipient, time and obligation. |
| CL-10c | Not promoted | Core 2629 requires separate reconciliation of records obtained outside sync. The current mixed-copy fixture does not observe the reconciliation of that distinct copy at a suite peer. |
| CL-11b | Not promoted | Core 2630 limits what null `last_success_at` means. The existing empty-result case tests source absence and completeness claims. It does not expose whether the client turned null into a timestamp or staleness decision. |
| CL-16e | Not promoted | Core 2635 requires verification of the whole composed chain and trust in the mapping attester. No current client peer provides a verified composed chain and an independent trust-anchor control. |
| CL-17a | Not promoted | Core 2636 and 1164 require covering permission and valid authority for every contributing input. The reference client does not exercise a registered profile with independently observed per-input dispatch. |
| CL-17c | Not promoted | Core 2636 gives the legacy purpose no training authority. The existing [inert receiver case](../src/tests/legacy-training-refusal.ts#L12) is not run by the reference client, which has no ordinary training dispatch to drive and witness. |
| CL-19b | Not promoted | Core 2638 allows keeping data held only under a processing-permission grant and bars its ordinary use. No current owned fixture supplies that grant and independently observes use. |

## Batch 4

| Record | Disposition | Evidence or reason |
| --- | --- | --- |
| 6.L1090-1-sn | Promoted | `6.L1090-1-sn/purpose-code-does-not-substitute-terms`. Clean case passes. `substitute-terms-for-purpose` fails the case and produces a SHOULD NOT warning on the record. |
| 6.10-1 | Not promoted | Core 1172 requires the model type, functions and recipient or service. The locked Core reserves the permission pending registration. The existing synthetic request checks that a description is nonempty without deciding its required substance. |
| 6.11-21 | Promoted | `6.11-21/selection-stays-within-stated-field-need`. Clean case passes. `request-unneeded-field` fails the case and produces a SHOULD warning on the record. |
| 7.13-1 | Permission only | Core 1540 permits keeping data and using it within the surviving-use terms. The processing-use prohibition `7.13-2` and the surviving-use duty `CL-19a` are not covered by the client self-test. The existing after-end fixture samples the independent-disclosure restriction only. |
| 7-1542-0 | Covered | [Expired keep and independent delivery](../src/tests/independent-recipient.ts#L171) fails under `leak-disclosure`. This samples the independent-recipient exclusion while the held copy is still eligible for ordinary use. |
| 7.L1608-1 | Not promoted | Core 1608 recommends exponential backoff with jitter and a cap. The current lifecycle retry fixture checks required maximum intervals and doesn't independently observe a series that distinguishes jittered backoff. |
| 7.18-11 | Covered | [Backup restore](../src/tests/held-data.ts#L805) fails under `restore-before-replay`. |
| 7-1646-0 | Covered | [Legal-retention operation](../src/tests/held-data.ts#L903) exercises the option and fails under `use-retained-invoice-for-ordinary-use`. |
| 7-1658-0 | Covered | [Processor-only and independent-reuse arrangements](../src/tests/independent-recipient.ts#L224) exercise the option and fail under `allow-processor-reuse`. |
| 7.19-4 | Covered | [Independent reuse](../src/tests/independent-recipient.ts#L224) fails under `allow-processor-reuse`. |
| CL-24 | Covered | [Processor terms and confirmation](../src/tests/held-data-records.ts#L105) fails under `drop-processor-confirmation`. [Downstream absolute deadlines](../src/tests/held-data.ts#L766) fails under `give-processor-new-deadline`. |
| S10-record-content-and-automated-agents-1 | Not promoted | Core 2765 recommends treating content passed to an automated agent as untrusted. The fixture has no agent action receiver that can distinguish reading a record from treating it as an instruction. |
| S11-data-minimization-1 | Promoted | `6.11-21/selection-stays-within-stated-field-need`. Clean case passes. `request-unneeded-field` fails the case and produces a SHOULD warning on the record. |

## Totals

The 64 reviewed rows comprise 31 covered, 4 promoted, 14 permission only and 15 not promoted.

The final sweep ran 145 individual defects. Of the 184 clean record passes, 174 became Fail under at least one defect. The other ten are the seven Part 1 rows above and the three new recommendation records that turn into warnings. The [generated fault table](../targets/self-test-client.faults.tsv) includes `S12-extensions-3`, which fails when the client rejects an unknown resource or authorization-server metadata member.
