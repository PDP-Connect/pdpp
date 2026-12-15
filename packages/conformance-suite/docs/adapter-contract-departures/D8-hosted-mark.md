# D8. Hosted environment mark

**Leader.** The OpenID conformance suite tests a deployed service at the addresses in the plan configuration and has no
check that each response came from the intended test environment.

**What we do.** A hosted kit names its tenant and a mark (a response header or a discovery field, and its value). The
suite checks the mark on every response and stops the run on a mismatch. The mark is a guard against testing the wrong
tenant, for example production in place of a test tenant; it is not evidence and changes no verdict.

**Why.** A hosted run cannot reset the service and shares it with other users. Without a mark, a redirect or a
misconfigured address could send part of a run to a different environment with no trace in the report.
