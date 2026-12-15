# D1. Clock slot

**Leader.** Matrix Complement, the OpenID conformance suite and the CDI TCK never move the product's time. Inferno
waits in real time.

**What we do.** The `clock` verb lets the launcher move the instance's time (`clock --advance <seconds>`,
`clock --set-back <seconds>`). After each move the suite reads the HTTP `Date` header of the health address's reply and refuses the
step when the time moved by a different amount. Without the verb the product may run with short lifetimes
(`timings.lifetimes`) and the suite waits in real time, as Inferno does, up to its own wait cap of 120 s; a kit cannot
change the cap. Expiry is always judged from Core responses.

**Why.** PDPP Core has duties about expiry of tokens, codes, pending requests and grants, measured in hours or days, and
a client duty about a clock set back. Real-time waiting covers short lifetimes only. Without a clock control those
records would be `not-run` on every product.
