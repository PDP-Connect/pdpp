# Proposal: feature absence applies to a case, not every record it cites

At the inspected pin, `plan.ts:557–578` and `result.ts:1045–1051` refuse a not-applicable observation for an unconditional record. This is intentional. The four grant facts are not optional, and a case's `input:capability:packages` is not a Core trigger. The kit's signing guard likewise derives its test ties from record triggers, so adding an alias alone does not establish a tie.

## What can be tied

- `legacy:AS-32/package-token-result-contains-distinct-immutable-grants` and `legacy:AS-32/package-refresh-preserves-distinct-immutable-grants`: propose a **case-only** packages tie. Core 1423: “For a credential that a companion binding defines to cover several grants, the AS MUST return every covered grant as a separate element.” Core 1415 still requires one element per covered grant for ordinary successful issuance. Core 1423's same-grant-facts rule (7.3-12) is also unconditional. The ordinary refusal in Core 1333 does not establish that a separate package binding is absent.
- `family:D1-1/token-family-restore-across-issuance-paths`, D1a-2: Core 2686, “A direct package fan-out sub-call also fails for G.” Only this contribution could use the package-fan-out premise. Do not opt out the whole recovery case or its other records. No restoration or credential-replay workflow is proposed.

A future planner API should carry an immutable reviewed `{caseId, recordId, capability, coreLine, condition}` for exact contributions, and verified absence evidence separately. Unknown or worksheet-only absence is not a tie. An observed failure or contradictory positive capability evidence must still stand. With no other qualified observation, an unconditional record remains open rather than becoming N/A. Both the case evaluator and its kit signing checker must use that same reviewed relation. Do not change the catalogue's unconditional records.

## Evidence profile parts to leave open

| Record | Core premise to keep | Why no blanket tie |
| --- | --- | --- |
| 4.7-8a, 4.7-8b | 443: “A binding MAY be composed”; a mapping item's references and proof then authenticate the complete referenced item and identifier. | Condition is composition. Feature absence does not replace a composition or independently measured absence in the case's domain. |
| 4.7-28.1 | 459–461: “A resource server MUST NOT deliver an evidence item unless all of these conditions are true”; it implements the item's type. | Re-based to the Core condition “deliver an evidence item” (466: “A resource server that implements no evidence type delivers no evidence and still conforms.”). Not applicable only when the case's client and owner reads served no item; no declaration ties it. |
| 4.7-28.2a, 4.7-28.2b | 462: It checks valid proof over served values and authenticates the type, attester and covered values. | Same condition and observation as 4.7-28.1; a declaration alone does not decide it. |
| 4.7-28.3 | 463: “The item's record binding verifies for this caller, directly or through a composed chain.” | Same condition and observation as 4.7-28.1. |
| 4.7-28.4 | 464: It checks the no-widening rule. | Same condition and observation as 4.7-28.1. |
| 4.7-29a | 466: “A resource server MUST NOT pass through an item that it cannot check”. | This covers unchecked items even without a registered local profile. |
| RS-28a | 2607: Delivers evidence only when type, proof, binding and no-widening conditions hold. | Condition “Delivers an `evidence` item”; observed reads, not a capability shortcut. |
| RS-28b | 457/2607: If deciding per record, the decision is independent of hidden data. | Its premise is a per-record decision, not just advertised support. |
| RS-28c | 2607: No added members, unresolved local reference, unchecked pass-through or applicability marking. | Condition “Delivers an `evidence` item”; observed reads. |
| RS-28e | 2607: Only types whose profile supports owner-token reads are delivered to that audience. | Condition “Delivers evidence on owner-token reads”; needs the owner-token read the case makes. |

If a future evidence case separates a genuinely positive 'produce a supported evidence type' contribution (Core 416), tie only that contribution to the existing `record-evidence` capability. Keep the already observed RS-28d result and all negative contributions. Acceptance: verified absent drops the exact optional contribution, verified present follows the existing observations, unknown stays open, and an independent ordinary failure remains Fail.
