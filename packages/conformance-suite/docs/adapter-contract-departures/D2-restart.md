# D2. Restart, crash, backup and restore done by the suite

**Leader.** Matrix Complement says the image's start command may run more than once. It has no crash, backup or restore,
and it does not own the server process beyond starting and removing the container.

**What we do.** There is no restart slot. The suite owns the process: `up` runs in the foreground in its own process
group. A stop is SIGTERM to the group. A crash is SIGKILL to the group, then a check that every allocated port is free.
A backup is a copy of `$PDPP_STATE_DIR` the suite makes while the instance is stopped; a restore copies it back before
the next `up`. The product's duties are to keep all durable state in `$PDPP_STATE_DIR` and to resume from it on `up`.
The suite reads Core state before and after and compares.

**Why.** PDPP Core has durability duties: a grant ended before a restart stays ended, and a restore does not bring an
ended grant back. They cannot be observed without stopping and restoring the instance. When the kit did these steps
(round 1), a kit could stop cleanly and call it a crash, or restore a chosen snapshot. Now the suite does them, so the
kit has nothing to choose. Stale-replica and history-loss restore paths have no state-directory form and are dropped
(contract section 12).
