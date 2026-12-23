# D6. Hosted runs cannot be Registered yet

**Leader.** The OpenID Foundation certifies deployed services: the implementer runs the suite against its service and
submits the logs.

**What we do.** A run against a `staging` or `production-test-tenant` instance is reported, but cannot be a Registered
claim until the programme decides how a hosted run is reproduced (contract open question Q3).

**Why.** PDPP Registered claims are reproduced from pins: anyone can start the same product commit and run the same
suite commit. A hosted service has no such pin, and the suite cannot reset it. The rule is temporary and lifts when Q3
is settled.
