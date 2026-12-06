# One verdict ledger for the locked Core

The report of record is the four-outcome atomic duty assessment. A legacy case
summary is a diagnostic view, not another conformance score. At suite commit
`48293832d5d7bfc6f2b5dc4eeb501c6a916d0454`, the bundled stand-in produces
legacy 111 Pass and 309 Not verified while the assessment has zero Pass out
of 1,249 in-scope duties. They are distinct projections of distinct inputs:
`src/suite.ts` assembles registered family results; `src/report/plan.ts`
creates the duty plan and labels missing cases, and `src/harness/runner.ts`
requires the family adapter inputs. The mismatch is not a score on the product.

## Attribution and migration

Convert each defensible legacy case into a registered case that emits explicit
atomic assertions. Reuse its controlled observations and evidence projections;
do not project its aggregate status to every duty in a section. Remove the
duplicated executable once parity is established; a legacy compatibility view
can render the same observations, with old ID aliases where needed.

A registration binds the exact locked duty ID, role, subcase predicate, and
applicability condition to a named producer. A positive observation needs the
case identity, pinned suite and target identity, a successful same-operation
control, attributable role and context, and a decoded decision directly answering
that predicate. Output evidence describes only the bounded facts needed and
never includes server prose or credentials. For a multi-duty legacy case, emit
only individually demonstrated predicates. A shared spec line, parent label,
same HTTP status, or superficially similar name does not establish attribution.

Combine observations per predicate, not by choosing the most favorable case.
A decoded violation stands even if another required input or comparison is
missing later; an independently decoded wrong value is a failure. Transport,
timeouts, proxies, and non-attributable errors are Not verified naming the
missing decision. Pass requires all required predicates demonstrated for the
role and condition. Not applicable requires a Core condition and independent
evidence of its absence, with conflicts visible, never merely an adapter flag.
For remaining Not verified, report whether the missing item is a suite gap or
a named target/fixture input. A reserved signed slot without evidence is not a
test result. This ledger gates publication and should not drift from admission.

## Work inventory

The companion handoff file `assessment-backlog.tsv` was derived from the pinned bundled
stand-in's assessment, clause case index and legacy report. It lists candidates,
not proposed Pass mappings. Exact legacy IDs are candidates for the first
mechanical migration, not automatic verdicts. Same-line and parent matches
must be inspected against the atomic text. A `no-indexed-case` row means no
match by those lookups, not proof that no semantic equivalent exists.
The 160 missing family-input duties and 30 signed slots are separate lanes.

Verify a migration with an exact-ID good/bad pair, a contradictory early
decision followed by unavailable input, a missing-control mutation, and a diff
of the default duty ledger including its coverage denominators. Attribution
must not create new Pass rows merely by registering a case or copying a
legacy result.
