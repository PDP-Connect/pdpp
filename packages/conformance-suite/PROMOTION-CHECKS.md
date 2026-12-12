# Promotion checks

A test is promoted when it starts to count toward a role's claim (authorization server, resource server, source
declaration, client). Every promotion, for any role, passes all checks below. Each check is deterministic: it reads the
promoted case's rows from one results file (`assessment.json`, schema `schema/assessment-3.schema.json`) and, where
named, the suite catalogue and the promotion review file. There is one check per group of the 12-11 audit of unsound
passes (`lead/allpass-groups.tsv`, outside the repo; the target-supplied part is checked in as
`audit/target-supplied-1212.tsv`, digest in `audit/SHA256SUMS`). A promotion that fails any check is refused with the
check's text; nothing is promoted on a reviewer's say-so alone. A reader's verdict (P6) is an input the checks bind to
the exact case text, never a promotion by itself.

The results file must come from a run with the provenance flag on (`"provenance": "enforced"`, ADAPTER-CONTRACT.md
5.6). Without it the file carries no `appended` mark and no harness-set `origin`, so `deciding` cannot be computed, and
every check is refused ("input missing").

Inputs, by name:

- `row`: the promoted case's entry in `required[]`, `should[]` or `may[]`: `caseId`, `outcome`, `evidence[]`
  (`source`, `observation`, `origin`, `appended`), `testedOn[]`, `requirement` (`id`, `text`, `level`,
  `evidenceMethod`, `trigger`), `legacy.partial` (`scope`, `reason`), `controlCalls[]` (`operation`, `action`,
  `binding`, `startedAt`). All are in `schema/assessment-3.schema.json`; `testedOn`, `legacy` and `controlCalls` are
  typed loosely there.
- `record`: the entry of `records[]` whose `record.id` is `row.requirement.id`: `state`, `verdict`, `evidenceMode`,
  `reasons`.
- `deciding`: `row.evidence` without the rows marked `appended`.
- `signedStatements[]`, `refused[]`, `subjectPinDigest` of the same file.
- `review`: the promotion review file (**new**, `promotion-review.json`), one entry per case read, defined in P6.
- Any input marked **new** does not exist yet; the check is refused ("input missing") until it does, never skipped.
  The **new** inputs: catalogue `arms`, `members`, `observability`, `duty`, `registry`; row fields `deciding[].arm`,
  `deciding[].member`, `deciding[].capture` (the recorder's `bodySha256` of the capture a row cites),
  `exchanges[].startedAt`, `controlCalls[].member`; the review file; the audit-group file of P10.

## P1. Deciding evidence is a product capture (group: target-supplied)

- Reads: `row.outcome`, `deciding[].origin`.
- Condition: when `row.outcome` is `pass`, every row of `deciding` has `origin`, none has `origin: "kit-supplied"`,
  and at least one has `origin: "product-capture"`. The result builder already enforces this with the flag on; P1
  re-checks it on the file, so a file built with the flag off is refused here.
- Refusal: "Not promoted: `<caseId>` passes on evidence the suite did not capture from the product
  (`<u>` untagged and `<k>` kit-supplied deciding rows). Decide on a captured product response."
- P1 does not judge whether the capture is relevant to the record; P2 (arms) and P6 (reading) do.

## P2. Every arm of the Core sentence is observed, or the rule is split (group: partial-arms)

- Reads: `row.requirement.id`, catalogue `arms` (**new**: the arm ids of the record's Core sentence, authored by the
  programme from the sentence's "and"/"or"/list structure), `deciding[].arm` (**new**: the arm a row observes).
- Condition: when `row.outcome` is `pass`, every arm id the catalogue gives the record (one or more; a record with no
  `arms` entry is "input missing") is the `arm` of at least one `deciding` row with `origin: "product-capture"`. A
  single-arm record is no exception: its one arm must be observed. Only the suite sets `arm`, from the case's
  declared arm list; a leg the case skipped (an always-true expectation, a control absent) produces no row, so its
  arm is missing and the check refuses.
- Refusal: "Not promoted: `<caseId>` passes `<record>` without observing arm(s) `<missing>`. Observe each arm, split
  the record so each arm has its own, or leave the missing arm Not run."
- Audit rows owned here: 8.L2236a, RS-11b, AS-57a, D2-3, AS-29d, RS-32a, and the 37 partial-arms rows.

## P3. A universal duty is not decided by one sample without a stated reason (group: sampled)

- Reads: `row.requirement.text`, `row.testedOn[]`, `row.legacy.partial`, `deciding[]`, catalogue `members`
  (**new**: for a fixture that enumerates a finite set, the member ids).
- Condition: when `row.outcome` is `pass` and `row.requirement.text` matches `/\b(every|all|each|any)\b/iu`:
  1. if the catalogue lists `members`, every member id is named by a `testedOn[]` entry or a `deciding` row's `member`
     (**new** field);
  2. otherwise the catalogue marks the record `members: "runtime"` (**new**: the programme states that the members are
     a runtime input the suite does not choose), and the pass is marked sampled (`legacy.partial.scope === "sample"`
     or `testedOn` present). A sentence in `legacy.partial.reason` does not satisfy this branch: no deterministic check
     can judge it;
  3. a pass with exactly one `product-capture` deciding row and neither (1) nor (2) is refused.
- Refusal: "Not promoted: `<caseId>` decides the universal duty of `<record>` on `<n>` sample(s)
  (`<testedOn ids>`) with no stated reason. Check every member, or state why the members cannot be enumerated."
- Audit rows owned here: 8.12-27, 6.11-9, 7.15-5, RS-33a, and the 20 sampled rows.
- Naming a member in `testedOn` is not observing it: branch 1 counts a member only when a `deciding` product-capture
  row carries its `member`.

## P4. A statement row is bound to its rule id (group: statement)

- Reads: `row.requirement.evidenceMethod`, `record.evidenceMode`, `signedStatements[].requirementIds`,
  `refused[].statement`, `subjectPinDigest`.
- Condition: when `row.requirement.evidenceMethod` is `signed-statement` or `record.evidenceMode` is `attested`,
  there is a statement in `signedStatements` (not in `refused`) whose `requirementIds` contains
  `row.requirement.id`, and whose subject pin equals `subjectPinDigest`. A statement that names another rule, or no
  rule, does not count. P4 trusts the statement screen for signature, signer, expiry and revocation (it reads only
  `refused`); `signedStatements` items are untyped in the schema, so `requirementIds` and the subject pin are read by
  name and a statement lacking either is "input missing".
- Refusal: "Not promoted: `<record>` is attested, but no screened statement names `<record>` for this subject."

## P5. An internal-state duty is a statement, not a pass (group: internal-state)

- Reads: catalogue `observability` (**new**: `"external"` or `"internal"`, set by the programme only where Core states
  the duty about stored or internal state and not through an observable effect), `record.evidenceMode`,
  `row.controlCalls[]`.
- Condition: when `observability` is `"internal"`, `record.evidenceMode` is `attested` and `row.outcome` is not
  `pass` on `observed` evidence. For any duty, a `pass` whose `controlCalls` name a white-box member (the dropped
  members of ADAPTER-CONTRACT.md section 4) in `controlCalls[].member` (**new**: the tagging proxy records member calls;
  today legacy members never enter the trail) is refused. A trail that was cut at its 25-call cap (`controlCalls`
  length 25 and a truncation mark, **new**) is "input missing", because absence from a cut trail proves nothing.
- Refusal: "Not promoted: `<record>` states a duty on the product's internal state; it is answered by a signed
  statement, not by an observed pass." or "Not promoted: `<caseId>` passed after a white-box control (`<member>`)."

## P6. Cannot-tell is a review row, never a pass (group: cannot-tell)

- Reads (**new**, all): the promotion review file `promotion-review.json`, one entry per reading: `caseId`,
  `caseDigest` (SHA-256 of the case's source file and the suite commit it was read at), `reader` (an identity that is
  not the case's author, the kit's party or the product's party), `readAt`, `verdict` (`sound` | `unsound` |
  `cannot-tell`), `question` (for cannot-tell). And `row.outcome`, plus the promoted case's current digest computed the
  same way.
- Condition: a case is promoted only with a `sound` entry whose `caseDigest` equals the current digest and whose
  `reader` differs from the case's author. A changed case has no matching entry and is `cannot-tell`. A case with no
  matching entry is `cannot-tell`; a `cannot-tell` case is listed as a review row with the reader's question. A `sound`
  verdict alone never promotes: P1 to P5 and P7 to P9 must also pass.
- Refusal: "Not promoted: the reader could not tell whether `<caseId>`'s pass decides `<record>`. It stays a review
  row until a reading says sound."

## P7. A timing duty is not decided by a moved clock (group: timing)

- Reads: catalogue `duty` (**new**: `"timing"` for ordering, expiry, lifetime and deadline duties), `row.controlCalls[]`
  (`operation`, `action`, `startedAt`), the time of the last `deciding` product capture (`exchanges[].startedAt`
  **new** on the row, joined to the deciding row through `deciding[].capture`, **new**). Legacy clock members
  (`advanceTo`, `rsClock`, `systemClock`) enter the trail only through the tagging proxy (`controlCalls[].member`,
  **new**).
- Condition: when `duty` is `"timing"` and `row.outcome` is `pass`, no control call with `operation: "clock"` and
  `action: "advance"` (or a legacy `advanceTo`, `rsClock`, `systemClock` call in the trail) starts before the last
  deciding capture. Real waiting and declared short lifetimes are allowed.
- Refusal: "Not promoted: `<caseId>` decides the timing duty of `<record>` after moving the product's clock. Decide it
  on real time with declared short lifetimes, or leave it Not run."

## P8. A semantic duty rests on an independent reading of the captured text (group: semantic)

- Reads: `record.evidenceMode`, `deciding[]`, and the readings file (**new**: `readings.json`, versioned with the
  suite, one entry per reading: `readingId`, `textDigest` (SHA-256 of the extracted text the reading judges),
  `reader`, `readerParty`, `readAt`, `judgement`), and on the row `deciding[].reading` (**new**: the `readingId` a row
  rests on) and `deciding[].capture` (**new**).
- Condition: when `record.evidenceMode` is `judged:maker` or `judged:programme` and `row.outcome` is `pass`, a
  `deciding` row names a `reading` whose `textDigest` equals the digest of the text the suite extracted from the
  capture named by a `product-capture` row of the same case, and whose `readerParty` is not the product's party (from
  the subject) or the kit's. A `source` text such as `reading:` is ignored: only the typed fields count.
- Refusal: "Not promoted: `<caseId>` judges wording without an independent reading keyed to the captured text."

## P9. A registry duty is checked against a pinned snapshot (group: external-registry)

- Reads: catalogue `registry` (**new**: the external registry a duty names, such as IANA or BCP 47), `deciding[]`.
- Condition: when `registry` is set and `row.outcome` is `pass`, a `deciding` row has `registrySnapshot` (**new**:
  `<name>@<sha256>`), the suite release ships a snapshot file of that registry with that digest (a third input, listed
  in the release manifest), and the snapshot is non-empty and names the registry the catalogue names. A `source` text
  is ignored.
- Refusal: "Not promoted: `<caseId>` checks `<registry>` without a pinned registry snapshot shipped with the suite."

## P10. Unclassified (group: other)

- Reads: the audit-group file (**new** in the repo: `audit/groups.tsv`, `caseId` → group, with `other` an explicit
  group). A case absent from the file has no group; a case in group `other` has one.
- Condition: a case with no group, or in group `other`, is not promoted until a reader places it in a named group;
  then that group's check applies.
- Refusal: "Not promoted: `<caseId>` has no audit group yet."

## Order

Every check runs on every promoted case, and a case that fails several lists every refusal, in the order P1 to P10.
Nothing is skipped because an earlier check failed. Each audit row has one owning check (the "Refused by" column of
ADAPTER-CONTRACT.md 5.3 and the "owned here" lists above), so per-group refusal counts add up; a case may also fail
other checks, which are listed but not counted for its group.
