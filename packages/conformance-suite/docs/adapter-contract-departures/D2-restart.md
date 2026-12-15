# D2. Restart slot

**Leader.** Complement says the image's start command may run more than once. It has no crash, backup or restore.

**What we do.** The `restart` slot offers `restart`, `restart --hard` (a crash with no clean shutdown), `backup <dir>`
and `restore <dir>`. The suite reads Core state before and after and compares.

**Why.** PDPP Core has durability duties: a grant ended before a restart stays ended, and a restore does not bring an
ended grant back. They cannot be observed without stopping and restoring the instance.
