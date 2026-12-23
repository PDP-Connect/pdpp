# D12. Profile procedures are judged on inputs the suite chooses

**Leader.** WPT testdriver and the OpenID suite run vendor code only to drive the system under test; the suite's own
checks decide. Neither runs vendor code whose output is the thing under test.

**What we do.** An evidence or processing profile is code (attest, verify, acquire, cease). The suite runs the pinned
code in a sandbox with no network and a suite clock, on inputs it builds itself: valid items and copies changed in one
property each, with fresh random constants per run. It knows the right answer for every input and compares the
procedure's answer with it (contract sections 4.11 and 6.7). The procedure's own output never decides alone.

**Why.** A profile's behaviour is its conformance, so the suite has to run it. Asking the code to judge itself would let
a verifier that accepts everything pass. Changed inputs with a known answer make such a verifier fail.

**What this does not cover.** The subject's digest must equal a pin the kit declares. Unless that pin is anchored
outside the kit (a tag or registry digest), the code run is the publisher's word, and the result prints C2. The suite
makes valid and changed inputs look the same (canonical serialisation, fresh random constants, fresh valid inputs).
A procedure that recognises the suite's inputs by a feature the suite has not thought of is residual (threat (b)).
