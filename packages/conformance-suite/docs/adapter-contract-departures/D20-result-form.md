# D20. A result is quoted in one form, with its conditions

**Leader.** The OpenID suite lists every test in a plan with its result (`PASSED`, `REVIEW`, `WARNING`, `SKIPPED`,
`FAILED`), and certification needs every test finished. Kubernetes conformance needs every required test in the
submitted results. Neither prints, inside the result, what the result does not assert: OpenID puts that in its
certification terms ("a statement that OIDF or any third party has independently verified the conformance claims" is
forbidden).

**What we do.** A result is quoted only with its readiness word, a count line over a fixed denominator with every
bucket (`pass`, `fail`, `warning`, `inconclusive`, `error`, `not-run`, `attested`), and the conditions C1 to C9 that
apply, word for word (contract section 3.5). "N passed" alone is not a quotation. Intake refuses a published
`conformance-report` whose summary leaves out a bucket or whose buckets do not sum to the denominator.

**Why.** Most results here are self-assessed, and there is no certification body whose terms travel with them. The
conditions put the leaders' warranty text into the result itself, so `not-run`, `attested` and self-declared pins
cannot hide behind a pass count.
