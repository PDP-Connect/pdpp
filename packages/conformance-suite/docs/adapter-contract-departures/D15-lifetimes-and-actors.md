# D15. Suite-chosen lifetimes and separable test actors

**Leader.** Complement and the OpenID plan configuration use fixed test users and the product's real token lifetimes.

**What we do.** A throwaway product may be started with short lifetimes the kit states once per run
(`timings.lifetimes`, passed as `up --lifetimes`, at most one year each), and must let the suite act as up to five
actors (owner, second owner, grantor, app user, operator) that resolve to distinct Core subjects (contract sections
4.1 and 4.2).

**Why.** Expiry and lifecycle duties need time to pass; a product with no `clock` verb can still be tested in real time
if its lifetimes are short. Separate actors are the only way to observe duties between owners, grantors and operators.
The lifetimes are the same for every case, so they tell the product nothing about which case runs.
