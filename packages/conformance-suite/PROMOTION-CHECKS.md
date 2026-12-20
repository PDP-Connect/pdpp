# Promotion checks

A test is promoted when it starts to count toward a role's claim (authorization server, resource server, source
declaration, client). Every promotion, for any role, passes all checks below. Each check is deterministic: it reads the
promoted case's rows from one results file (`assessment.json`, schema `schema/assessment-3.schema.json`) and, where
named, the suite catalogue. There is one check per group of the 12-11 audit of unsound passes
(`lead/allpass-groups.tsv`). A promotion that fails any check is refused with the check's text; nothing is promoted on
a reviewer's say-so alone.

Inputs, by name:

- `row`: the promoted case's entry in `required[]`, `should[]` or `may[]`: `caseId`, `outcome`, `evidence[]`
  (`source`, `observation`, `origin`, `appended`), `testedOn[]`, `requirement` (`id`, `text`, `level`,
  `evidenceMethod`, `trigger`), `legacy.partial` (`scope`, `reason`), `controlCalls[]` (`operation`, `action`,
  `binding`, `startedAt`).
- `record`: the entry of `records[]` whose `record.id` is `row.requirement.id`: `state`, `verdict`, `evidenceMode`,
  `reasons`.
- `deciding`: `row.evidence` without the rows marked `appended`.
- `signedStatements[]`, `refused[]`, `subjectPinDigest` of the same file.
- Catalogue fields marked **new** do not exist yet; the check is refused ("input missing") until they do, never
  skipped.

## P1. Deciding evidence is a product capture (group: target-supplied)

- Reads: `row.outcome`, `deciding[].origin`.
- Condition: when `row.outcome` is `pass`, every row of `deciding` has `origin`, none has `origin: "kit-supplied"`,
  and at least one has `origin: "product-capture"`.
- Refusal: "Not promoted: `<caseId>` passes on evidence the suite did not capture from the product
  (`<u>` untagged and `<k>` kit-supplied deciding rows). Decide on a captured product response."
- The result builder already refuses a kit-supplied deciding row at run time (`kitSuppliedPassRefusal`,
  `src/report/result.ts`); P1 adds the untagged and the no-capture cases, which the builder cannot refuse until every
  row is tagged (docs/adapter-contract.md, "Provenance").

## P2. Every arm of the Core sentence is observed, or the rule is split (group: partial-arms)

- Reads: `row.requirement.id`, catalogue `arms` (**new**: the arm ids of the record's Core sentence, authored by the
  programme from the sentence's "and"/"or"/list structure), `deciding[].arm` (**new**: the arm a row observes).
- Condition: when `row.outcome` is `pass`, either the catalogue gives the record at most one arm, or every arm id is
  the `arm` of at least one `deciding` row with `origin: "product-capture"`. A row whose arm was waived (an
  always-true expectation, a skipped leg when a control is absent) carries no arm.
- Refusal: "Not promoted: `<caseId>` passes `<record>` without observing arm(s) `<missing>`. Observe each arm, split
  the record so each arm has its own, or leave the missing arm Not run."
- Audit rows refused here: 8.L2236a, RS-11b, AS-57a, D2-3, AS-29d, RS-32a, and the 37 partial-arms rows.

## P3. A universal duty is not decided by one sample without a stated reason (group: sampled)

- Reads: `row.requirement.text`, `row.testedOn[]`, `row.legacy.partial`, `deciding[]`, catalogue `members`
  (**new**: for a fixture that enumerates a finite set, the member ids).
- Condition: when `row.outcome` is `pass` and `row.requirement.text` matches `/\b(every|all|each|any)\b/iu`:
  1. if the catalogue lists `members`, every member id is named by a `testedOn[]` entry or a `deciding` row's `member`
     (**new** field);
  2. otherwise the pass is marked sampled (`legacy.partial.scope === "sample"` or `testedOn` present) and
     `legacy.partial.reason` is non-blank and states why the members cannot be enumerated (a runtime input the suite
     does not choose);
  3. a pass with exactly one `product-capture` deciding row and neither (1) nor (2) is refused.
- Refusal: "Not promoted: `<caseId>` decides the universal duty of `<record>` on `<n>` sample(s)
  (`<testedOn ids>`) with no stated reason. Check every member, or state why the members cannot be enumerated."
- Audit rows refused here: 8.12-27, 6.11-9, 7.15-5, RS-33a, and the 20 sampled rows.

## P4. A statement row is bound to its rule id (group: statement)

- Reads: `row.requirement.evidenceMethod`, `record.evidenceMode`, `signedStatements[].requirementIds`,
  `refused[].statement`, `subjectPinDigest`.
- Condition: when `row.requirement.evidenceMethod` is `signed-statement` or `record.evidenceMode` is `attested`,
  there is a statement in `signedStatements` (not in `refused`) whose `requirementIds` contains
  `row.requirement.id`, and whose subject pin equals `subjectPinDigest`. A statement that names another rule, or no
  rule, does not count.
- Refusal: "Not promoted: `<record>` is attested, but no screened statement names `<record>` for this subject."

## P5. An internal-state duty is a statement, not a pass (group: internal-state)

- Reads: catalogue `observability` (**new**: `"external"` or `"internal"`, set by the programme only where Core states
  the duty about stored or internal state and not through an observable effect), `record.evidenceMode`,
  `row.controlCalls[]`.
- Condition: when `observability` is `"internal"`, `record.evidenceMode` is `attested` and `row.outcome` is not
  `pass` on `observed` evidence. For any duty, a `pass` whose `controlCalls` include a white-box member (the dropped
  members of docs/adapter-contract.md, "What the suite owns") is refused.
- Refusal: "Not promoted: `<record>` states a duty on the product's internal state; it is answered by a signed
  statement, not by an observed pass." or "Not promoted: `<caseId>` passed after a white-box control (`<member>`)."

## P6. Cannot-tell is a review row, never a pass (group: cannot-tell)

- Reads: the promotion review file (`promotion-review.json`: `caseId` → reader verdict `sound` | `unsound` |
  `cannot-tell`, from the independent reading every promotion gets), `row.outcome`.
- Condition: a case with verdict `cannot-tell` is not promoted while `row.outcome` is `pass`; it is listed as a review
  row with the reader's question. A case with no reader verdict is `cannot-tell`.
- Refusal: "Not promoted: the reader could not tell whether `<caseId>`'s pass decides `<record>`. It stays a review
  row until a reading says sound."

## P7. A timing duty is not decided by a moved clock (group: timing)

- Reads: catalogue `duty` (**new**: `"timing"` for ordering, expiry, lifetime and deadline duties), `row.controlCalls[]`
  (`operation`, `action`, `startedAt`), the time of the first `deciding` product capture (`exchanges[].startedAt`
  **new** on the row).
- Condition: when `duty` is `"timing"` and `row.outcome` is `pass`, no control call with `operation: "clock"` and
  `action: "advance"` (or a legacy `advanceTo`, `rsClock`, `systemClock` call in the trail) starts before the last
  deciding capture. Real waiting and declared short lifetimes are allowed.
- Refusal: "Not promoted: `<caseId>` decides the timing duty of `<record>` after moving the product's clock. Decide it
  on real time with declared short lifetimes, or leave it Not run."

## P8. A semantic duty rests on an independent reading of the captured text (group: semantic)

- Reads: `record.evidenceMode`, `deciding[]`.
- Condition: when `record.evidenceMode` is `judged:maker` or `judged:programme` and `row.outcome` is `pass`, a
  `deciding` row cites a reading (`source` starting `reading:`) whose text digest equals the digest of a
  `product-capture` row of the same case, and the reading's reader is not the product's party.
- Refusal: "Not promoted: `<caseId>` judges wording without an independent reading keyed to the captured text."

## P9. A registry duty is checked against a pinned snapshot (group: external-registry)

- Reads: catalogue `registry` (**new**: the external registry a duty names, such as IANA or BCP 47), `deciding[]`.
- Condition: when `registry` is set and `row.outcome` is `pass`, a `deciding` row has `source`
  `registry:<name>@<sha256>` and the suite ships a snapshot file with that digest.
- Refusal: "Not promoted: `<caseId>` checks `<registry>` without a pinned registry snapshot shipped with the suite."

## P10. Unclassified (group: other)

- Condition: a case the audit could not place in a group is not promoted until a reader places it; then the checks of
  that group apply.
- Refusal: "Not promoted: `<caseId>` has no audit group yet."

## Order

P1 runs first: a pass that fails it is not read further. P6 and P10 run last, on what is left. Each refusal names one
check; a case that fails several lists every refusal.
