# D5. Signed statements as attested evidence

**Leader.** ISO 9646 reaches a verdict only by executing a test case. The OpenID suite asks the tester to upload
screenshots for a few manual checks, and a reviewer reads them.

**What we do.** A product team may answer a record on the suite's statement list (`src/requirements/statements.ts`) with
a signed statement in `statements/`. The list holds only duties no execution can observe, such as how a secret is
protected at rest; what a page shows or a published document says is captured or fetched by the suite and is never
statement-eligible. Signing and checking use `src/report/attestation.ts`: the signer, and the reviewer when there is one,
must be in the suite's trust root; the statement binds `subjectSha256` of this subject's pins and, for a reading, the
digest of the exact product text; it carries `issuedAt` and `expiresAt` and is refused when older than the maximum age
or signed by a revoked key. The result has evidence mode `attested`, never changes an observed outcome, is in no pass
count, and cannot support a Registered claim.

**Why.** Some Core duties are about internal behaviour. Without statements those records would be `not-run` forever;
with them the report says plainly who answered, and nothing they say can stand in for an observation.

**What this does not cover.** A valid statement closes its record for readiness before anyone reviews it, so a claim
can read `ready-for-review` with records only the product has answered. The result shows them in the `attested`
bucket and prints C8 ("Attested, not reviewed"). The statement binds the product at its pins, not the kit files.
Changing the declaration, parameters, launcher or page tasks after signing does not void it, because those decide
only which records run, and a statement closes only a statement-list record that the run selected.
