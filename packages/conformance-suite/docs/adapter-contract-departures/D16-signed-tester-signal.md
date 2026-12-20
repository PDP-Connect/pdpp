# D16. The awaited tester signal is signed

**Leader.** Inferno and the OpenID suite take a tester's answer to a wait state from the tester's authenticated suite
session.

**What we do.** The answer is a signed object (`awaitedSignal`): a key in the suite's trust root signs the run nonce and
the SHA-256 of the exact request, and the suite uses it once (contract section 9.3).

**Why.** The suite here may run on the product team's own machine, so there is no suite account the team does not
control. A signature from a trust-root key binds the answer to one person, one run and one request. This is stricter
than both leaders, which is why it has a page.
