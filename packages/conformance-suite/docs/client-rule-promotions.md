# Client rule review

Each row records its disposition against the [locked Core text](../spec/spec-core.md). Covered rows name the existing case and the defect that trips it in the sampled scenario. Promoted rows name the new case, the clean and single-defect outcomes, and any difference between the case result and the record verdict. Permission-only rows quote Core.

## Batch 1

| Record | Disposition | Evidence or reason |
| --- | --- | --- |
| 4.7-33 | Not promoted | Core 445 conditions refusal or quarantine on what the client's own policy requires. The existing peer can supply invalid evidence, but it cannot observe a client's policy-specific quarantine decision. |
| 7-1333-2 | Permission only | Core 1333 states, “An authorization request MAY carry several `authorization_details` entries.” |
| 7-1483-6 | Not promoted | Core 1483 limits repeated reads to the fixed window and unrevoked grant. The reference reader does not exercise a fixed-window grant through an independently observed window ending. |
| 7-1597-2 | Not promoted | Core 1597 permits continuation “as the grant permits”. The current failed-query control samples permitted use. A client that declines to continue is exercising its choice, and that case has no attempt beyond the grant's terms. |
| 7-1608-9 | Not promoted | Core 1608 permits waiting as instructed, subject to the reconciliation interval. The existing overlong-header case tests that separate deadline. It does not witness an eligible wait that exercises the option. |
| 7-1698-3 | Not promoted | Core 1698 permits repeated `grant_id` in a confidential query. Each current confidential issuer session has one grant at its issuer, so it cannot witness an authorized multi-grant query. |
| 7-1713-4 | Not promoted | Core 1713 makes the token optional for an authenticated confidential client. The current confidential fixture sends a token. Its separate authentication case does not exercise the token-omission branch. |
| 7-1804-0 | Promoted | `CL-21/recovery-request-names-distinct-grants`. The clean client passes, `recovery-repeats-grant-id` fails, and declining the recovery action is not applicable. |
| CL-8c | Not promoted | Core 2627 states that the client has nothing to check if it has no provenance-dependent policy. The absence of requests does not establish the absence of that policy. |
| C1-2 | Permission only | Core 2676 states, “While no held data remains, no attempt is required.” |
| C1-5 | Permission only | Core 2676 states, “Voluntary lifecycle queries do not fail this case.” |
| S10-revocation-11 | Not promoted | Core 2781 permits conveying the actual owner's `keep` or `delete` choice. The reference client has no controlled disconnect action that sends its RFC 7009 revocation. |
| S10-revocation-14 | Not promoted | Core 2781 ties `reported_at` to the owner's choice on delete. The current peer has no client disconnect action with a separately witnessed choice time. |
| 6.7-4-y | Permission only | Core 1112 states, “it MAY reject the grant as unsupported.” The mandatory rule against treating an unknown value as a known kind has [its own check](../src/tests/client-custody.ts#L231), failed by `normalize-unknown-source-kind`. |
| 6.8-19 | Not promoted | Core 1154 requires the processing permission in a separate detail. The client fixture has no registered permission it can exercise alongside an ordinary-access request. |
| 6.9-1 | Not promoted | Core 1164 requires valid authority under the defining profile for every contributing input. The locked Core reserves the training identifier pending registration, and the local legacy-purpose fixture does not stage independent per-input authority. |
| 6.9-4 | Not promoted | Core 1164 applies the prohibition when any contributing input's coverage and authority cannot be established. The legacy-purpose fixture does not exercise a mixed training input with independently observed coverage and dispatch. |
