# D4. Credentials from the launcher

**Leader.** The OpenID plan configuration holds the client credentials and test-user details as fixed values.
Complement fixes a registration secret.

**What we do.** A credential in `parameters.json` is always a `${NAME}` reference, allowed only in an identity
`credential` or `secret` and a client or registration `secret`. Its value comes from the JSON object `up` writes once to
`$PDPP_ENV_FILE`. Every name must be in `launcher.envNames`, and none may start with `PDPP_`. The environment file can
fill nothing else: addresses, peers, routes and page patterns cannot hold a reference, so nothing the launcher writes
can move where the suite looks after intake. The file never holds a value in the kit. A hosted kit has no launcher: its
references are filled from a credential file the operator gives the runner, with names in `hosted.envNames`, never from
the kit or the runner's own environment. The suite keeps every value in memory and masks it before anything is
written.

**Why.** A throwaway instance mints its owner credential at start, sometimes in several steps (sign-in, then a device
approval). A fixed value cannot exist before the instance does. The credential is not evidence: the suite checks it with
a Core read before use and checks that each actor is a different subject.
