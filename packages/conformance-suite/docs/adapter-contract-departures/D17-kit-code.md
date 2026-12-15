# D17. Kit code the operator runs

**Leader.** In Matrix Complement the product is a container image the suite starts: the suite, not the vendor's code,
decides how the product runs. The OpenID suite reaches a running service and runs no vendor code. Both leave the
question "is this the real product?" to the submitter: OpenID by the implementer's signed warranty ("OIDF relies on the
veracity of Implementer's Certification and has no obligation to validate any of the claims"), FIDO by "trust but
verify".

**What we do.** A throwaway kit ships its own launcher (and a client with no page or route, a command driver). The
suite runs it as argv with no shell. Its first element must be a regular file inside the kit. The environment is built
from nothing, writes go only to the state directory, and network is limited to loopback, the allocated listeners and
the suite peers where the runner can enforce it (contract section 6.7). Intake computes a kit digest, and every result
prints it with C3 (and C9 when the network could not be confined). Pin anchors tie the pins to a public tag or registry
digest; with none the result prints C2.

**Why.** PDPP products are not all containers: desktop clients, connector runtimes and multi-process servers need
their own start code, and a container rule would shut those teams out. Kit code can still start something that is not
the product. No test design closes that (threat (c), section 2.1), so the contract makes it attributable and prints
it, as the leaders do with their warranties. This is weaker than Complement, which is why it has a page.
