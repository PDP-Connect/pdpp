# Reserved AI training: archived applicability (locked 8a8dbead)

At this pin, Core 1166 reserves the AI training identifier and
src/tests/processing-profiles.ts:28 registers no processing permission. A
reviewed metadata capture with an absent or empty permissions member can show
that the enabled branches of AS-36c, AS-36f and AS-36g do not apply to that
deployment. It proves neither consent validation, issuance/expiry nor owner
presentation. Claiming support for the reserved identifier fails the separate
discovery check; it cannot manufacture an enabled trial. Missing, malformed or
unbound capture remains not run. The result does not certify that an
implementation actually rejects requests carrying the reserved identifier.

This file consumes independently reviewed captured metadata only. No new
discovery or activation is implemented. The existing test glob discovers the
companion tests. Product reporting has no add-only case loader, and existing
registrations were not changed. The ten shared rows belong to the companion
patch from conf-mo-newtest-01-dot-1211 and are not implemented again here.

From the repository root, the owner can run:

`pnpm --filter @pdpp/conformance-suite typecheck`

`cd packages/conformance-suite && node --test --import tsx test/mo-archived-training.test.ts`

Neither command was run for this patch.
