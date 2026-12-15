# D1. Clock slot

**Leader.** Matrix Complement, the OpenID conformance suite and the CDI TCK never move the product's time. Inferno
waits in real time.

**What we do.** The `clock` slot lets the launcher move the instance's time forward (`clock --advance <seconds>`).
Without it, the product may declare short lifetimes (`timings.lifetimes`) and the suite waits in real time, as Inferno
does, up to `timings.waitSeconds`. Expiry is always judged from Core responses.

**Why.** PDPP Core has duties about expiry of tokens, codes, pending requests and grants, measured in hours or days.
Real-time waiting covers short lifetimes only. Without a clock control those records would be Not run on every
product.
