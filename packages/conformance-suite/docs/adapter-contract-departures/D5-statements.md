# D5. Signed statements as attested evidence

**Leader.** ISO 9646 reaches a verdict only by executing a test case. The OpenID suite asks the tester to upload
screenshots for a few manual checks, and a reviewer reads them.

**What we do.** A product team may answer a tester step with a signed statement in `statements/`. The suite shows the
result with evidence mode `attested`, never `observed`. A statement covers only what the product's interface cannot
show (behaviour after a crash inside storage, what a person reads on a page, what the product's own documents say).

**Why.** Some Core duties are about internal behaviour or human reading. Without statements those records would be
Not run forever; with them the report says plainly who answered and how.
