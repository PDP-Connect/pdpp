# One verdict ledger for the locked Core

The report of record is the four-outcome atomic duty assessment. A legacy case
summary is a diagnostic view, not another conformance score. At suite commit
`48293832d5d7bfc6f2b5dc4eeb501c6a916d0454`, the bundled stand-in produces
legacy 111 Pass and 309 Not verified while the assessment has zero Pass out
of 1,249 in-scope duties. They are distinct projections of distinct inputs:
`src/suite.ts` assembles registered family results; `src/report/plan.ts`
creates the duty plan and labels missing cases, and `src/harness/runner.ts`
requires the family adapter inputs. The mismatch is not a score on the product.

## Atomic duty inventory

Use the locked normative prose and field tables as the source inventory.
Exclude explicitly non-normative examples, notes, and the TypeScript examples.
Use role lists as a reconciliation index: trace each item back to its
normative obligation; do not count a restatement as another duty. A duty is
one independently decidable predicate, attached to its actor and applicability
condition. Split a compound paragraph when two predicates can be violated
independently. Do not split alternate ways of satisfying one predicate.
One duty can have several source citations and cases; a shared citation can
also contain multiple independent predicates. Preserve those distinctions in
the inventory rather than counting lines or BCP 14 terms.

The planner currently consumes the curated `CORE_RECORDS` inventory and
rejects duplicate IDs and case-to-record role mismatches. That check does not
prove that two different IDs represent different duties or that every
normative predicate was inventoried. An independent source reconciliation is
still required: pin the locked text, review the predicate-to-citation mapping,
and fail on any unmatched predicate, duplicate mapping or extra row. The
historical 1,249 above is a measured inventory, not a proven Core denominator.
At the PR #459 revision used here, the three deployment roles select 1,527
curated rows before applicability decisions: 102 permissions, 39
recommendations, 77 required signed slots and 1,309 executable obligations.
The difference from 1,249 comes from comparing a later curated inventory and
a separately filtered scoring population, not from a newly proven count of
duties in Core.

Required predicates are the conformance score. The report's executable score is separate from the total inventory: it counts
required predicates whose evidence method is executable, and excludes
permissions, recommendations, and signed slots. An independently established
Not applicable removes a duty from the applicable score denominator, not
from the ledger. A permission (MAY/OPTIONAL) never produces a failing
obligation. The current assertion format has no checked evidence field for
whether an observable departure from a recommendation is justified. Its
negative recommendation results stay Not verified and identify that missing
input; this does not downgrade a decoded violation of a required predicate. Signed statements require verified signer identity and role,
exact duty and subject binding, freshness and revocation checks. They remain
separately labeled evidence and never turn an outcome into Pass. An unresolved
required signed slot may still block the report's overall completion; not
including it in the executable score is not a waiver.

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

The handoff inventory is not checked into this revision; its historical
counts below are not mechanically verified here. The intended inventory is
derived from the bundled stand-in's assessment, clause case index and legacy
report, and lists candidates, not proposed Pass mappings. Exact legacy IDs are candidates for the first
mechanical migration, not automatic verdicts. Same-line and parent matches
must be inspected against the atomic text. A `no-indexed-case` row means no
match by those lookups, not proof that no semantic equivalent exists.
The historical inventory listed missing family inputs and signed slots as separate lanes; its counts are not retained as current evidence.

Verify a migration with an exact-ID good/bad pair, a contradictory early
decision followed by unavailable input, a missing-control mutation, and a diff
of the default duty ledger including its coverage denominators. Attribution
must not create new Pass rows merely by registering a case or copying a
legacy result.
