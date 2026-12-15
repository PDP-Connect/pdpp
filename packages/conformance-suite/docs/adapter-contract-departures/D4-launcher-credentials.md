# D4. Credentials from the launcher

**Leader.** The OpenID plan configuration holds the client credentials and test-user details as fixed values.
Complement fixes a registration secret.

**What we do.** A credential in `parameters.json` is always a `${NAME}` reference. Its value may come from the
launcher's `env` output for that instance, or from the runner's environment. The file never holds the value.

**Why.** A throwaway instance mints its owner credential at start, sometimes in several steps (sign-in, then a device
approval). A fixed value cannot exist before the instance does. The credential is not evidence: the suite checks it
with a Core read before use.
