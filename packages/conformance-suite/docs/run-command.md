# Running a product: `run` and `compare`

`pdpp-conformance run` takes a product's contract files (declaration, parameters, launcher), starts the product through its
launcher, waits until it answers its health address, resets between cases, runs the cases, stops the product and writes one
result folder. It cleans up when a case, the launcher or the suite process itself dies. `pdpp-conformance compare A B`
compares two result folders per record and gives an exit status a CI job can gate on.

```
pdpp-conformance run --product DIR --out OUT [--executor suite --target T | --executor session]
                     [--select a,b] [--skip a,b] [--case-timeout S] [--run-timeout S] [--accept-unoffered]
                     [--pass-env NAME]...
pdpp-conformance compare A B [--json] [--regressions-only] [--allow-suite-change] [--allow-product-change]
pdpp-conformance run cleanup --ledger FENCE/ledger.json     # FENCE is the `fence.ledger` path in OUT/run.json
```

`--product DIR` means `DIR/declaration.json`, `DIR/parameters.json`, and the launcher run from `DIR`. Exit status of `run`: 0
complete pass, 1 a record failed, 2 evidence incomplete, 64 contract or usage refused, 70 the launcher or the product did
not start, 75 cleanup could not be confirmed, 128+n a signal. Exit status of `compare`: 0 no difference, 1 a difference,
2 not comparable.

## What the command does not take on trust

- **Results.** The exit of a run is at least what its rows say: a `fail` row gives 1 and any other row that is not a `pass`
  gives 2, whatever the executor reported. An executor that decided no record, a row without a role, an id or a verdict, or
  one record twice makes the run `failed`. A `--select` id that no record, case or control case matched makes the run exit 2
  and is listed in `coverage.selectedButUnmatched`. The suite executor refuses `--skip` (its command line has `--cases` and no
  `--skip`) and any `--suite-arg` that sets an option the run command sets itself.
- **Coverage.** An empty run is neither `everyRecordRan` nor `everyOfferedRecordRan`. A `control:<name>` reason counts as an
  action the kit does not offer only when the run can show it: the launcher does not list the verb, the verb answered exit 3
  in this run, or the declaration lists the action in `notOffered`. Any other `control:` gap is counted as `notRunOther`, and
  `--accept-unoffered` does not turn it into a pass.
- **A reset that fails.** A `reset` verb that errors, times out or is stopped is a refusal. Only an absent verb, or exit 3,
  falls back to `down` then `up`. A launcher with no `down` is noted in `run.json`; the sweep stops the product.
- **Addresses.** Intake refuses a route, page, redirect template or address whose text only starts like a listener: the
  origin must be followed by `/`, `?`, `#` or the end; no backslash; no `${NAME}` after the origin; a path-only address may not
  start `//` or `/\`; a `returns` key must be one the contract lists. At run time every URL is parsed after it is filled and
  its origin must be a listener the suite allocated or a peer, with no user name in it. A redirect is read and never followed.
- **Values from the product.** A route's `returns` can set only `grantId`, `grantIds`, `clientId`, `connectionId`,
  `authorizeUrl`, `appKey` and `session`. The suite's own values (`app`, `as`, `rs`, listener addresses, `appUser.secret`) cannot
  be set by a reply.
- **What a kit can decide.** The launcher is not told which case runs. Every verb gets `PDPP_RUN_ID`, `PDPP_STATE_DIR`,
  `PDPP_PORT_<LISTENER>`, `PDPP_PEER_<ROLE>_URL` and an opaque `PDPP_CASE_NONCE`. What `env` prints fills only the `${NAME}`
  placeholders the parameters use; other names are dropped and listed (names only) in `run.json`.
- **Waits.** A kit's `startSeconds` and `waitSeconds` are raised to the suite's floor (30 s, `--wait-floor`), and its
  `healthIntervalMs` is held between 100 ms and 5 s. `run.json` lists each raise.
- **The suite's own acts.** `crash`, `save state` and `restore state` are done by the suite: it kills the instance's
  processes by process id and copies the state folder it named (links inside it are copied as links, never followed).

## The runner's environment and credentials

The launcher, the product it starts, the watchdog and the executor's child get a short fixed part of the runner's
environment (`PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TZ`, `TMPDIR`, `TERM`), plus the names given with
`--pass-env` (never a name that starts with `PDPP_`), plus what the suite sets. A `${NAME}` placeholder is filled from the
launcher's `env` output or the suite's values, never from the runner's environment. The names passed on are recorded in
`run.json` (names only).

Where each credential lives during a run, and when it is removed:

| Credential | Where | Removed |
| --- | --- | --- |
| Values the launcher's `env` prints | The suite's memory; the executor's context file; the watchdog's memory (sent over its stdin, never written) | The context file with the run; memory when the process ends |
| The context file the executor's child reads | `pdpp-fence-*/context-<n>.json`, mode 0600, in a private folder of the runner's temporary directory | After a confirmed cleanup |
| The run token (marks the run's own processes) | The environment of the launcher's verbs and the executor's child; the ledger in the private folder | After a confirmed cleanup |
| The ledger, its key, the watchdog's log | `pdpp-fence-*/`, mode 0600 in a 0700 folder | After a confirmed cleanup, by the suite or by the watchdog. Kept when cleanup is not confirmed, so `run cleanup` can finish it |
| Launcher output of `up` and `prepare` | Held in memory until the `env` output is read, then written with every learned value hidden | Stays in the result folder, masked |
| What `env` prints, stdout and stderr | Never stored | n/a |
| Product logs (`*.log` under the state folder) | Copied, the last 1 MB of each regular file, with learned values hidden; links are not followed | Stays in the result folder, masked |

The result folder never holds the run token, the ledger or its key. A value the parameters use that is shorter than 4 characters, or is not a string, is refused: it cannot be hidden in a log.

## Stopping what the run started

Cleanup stops processes only when the run itself made the link to them. This machine, and a test machine, run other
people's servers; a port or a folder name alone is never enough.

A process is stopped when it carries the run token in its environment; or it holds the run's state folder (working folder or
open file) or listens on a port the run allocated, and it started while a launcher call of this run was in progress (start
time and call windows are read from the same uptime clock); or it was started, after its parent, by a process found this way.
Before each signal the process is read again: a process id that now names a different process is left alone. A process that
holds the state folder or a run port without that link is listed as `unclaimed` in `run.json` and `cleanup.json`, is not
signalled, and the cleanup is reported as not confirmed (exit 75). The processes the suite runs for the executor are protected
from a `crash`; the final cleanup stops them.

The ledger carries a keyed check. A ledger that was changed after the suite wrote it is refused, and nothing it names is
stopped or removed. Only the run's own scratch folder (a real folder, owned by this user, marked with the run id) is removed.
Cleanup is not confirmed when `down` or `release` failed, when a process is left, when a port is still bound, or when a folder
is left.

## Limits

- Linux only. The sweep reads `/proc`; without it the run refuses to start rather than claim a cleanup it cannot prove.
  Start times assume 100 clock ticks per second.
- A product that runs as the same user as the suite can read the key next to the ledger. The keyed check stops a stray or
  careless change; it is not a boundary against a product built to attack the runner.
- The nonce is one value per instance, so a launcher that logs the order of its verbs can infer where a case begins.
  Separating cases without a new instance is a change to the contract.
- Peers are per product instance. A launcher that wants a shared peer cannot have one.
- A secret shorter than 4 characters passed with `--pass-env` is not hidden in logs.
- The classification of a gap as "not offered" is limited to the three proofs above. A suite whose `control:` reasons name
  something else counts them as `notRunOther` until the declaration says the action is not provided.

## Design choices

| Step | Choice |
| --- | --- |
| Start | The product's launcher (`up`, `env`) starts it; the suite allocates ports and a fresh state folder per `up`. A static address (hosted product) skips `up`. |
| Ready | Poll the declared health address until 2xx, bounded by `timings.startSeconds`. A product that never answers is a refusal that names the address and the wait, not a hang. |
| Reset | The `reset` verb if offered, else `down` then `up`. The `suite` executor runs the suite CLI as one unit; the `session` executor resets between cases. |
| Selection | `--select a,b` / `--skip a,b` on exact record or case ids (no regex: an exact id cannot silently match more). A selected run is marked partial in `run.json`. Skip is never a pass. |
| Timeout | Three bounds, as flags with defaults: verb (`up` uses `timings.startSeconds`, others 120 s, `prepare`/`release` 30 min), case (`--case-timeout`, none by default so a one-hour case is allowed), whole run (`--run-timeout`). A timeout kills the verb's process group and is reported as that, not as a failure of the product. |
| Cleanup | A write-ahead ledger of every instance (state folder, ports, token, launcher call windows) before `up`; in-process cleanup on exit, SIGINT, SIGTERM, SIGHUP; a separate watchdog that does the same cleanup from the ledger when the suite dies without running its own (SIGKILL); `down` then `release`, then a sweep by process id as above; a check that nothing survives, which sets exit 75 when it fails; `run cleanup --ledger` for a machine where the watchdog was killed too. |
| Result layout | One folder: `run.json` (manifest: contract, pins, digests, steps, exits, cleanup, status, coverage), `records.json` (one row per record: verdict, reason codes), `launcher/`, `instances/<n>/` (product logs, secrets masked), `executor/` (the suite's own reports). Credentials never enter the folder. |
| Compare | Key = (role, record id). Print only rows whose verdict or reasons differ, rows only in one run, and coverage that dropped. Exit 0 no difference, 1 a difference (or 1 only on a regression with `--regressions-only`), 2 not comparable. |

`compare` refuses (exit 2) a folder that is unreadable, not valid JSON, not in the format this command writes, empty, with a
record twice, with counts that do not match its rows, or with no coverage; two runs that differ in contract, declaration
digest, executor or selection; two runs from different suite revisions or a changed suite working tree unless
`--allow-suite-change`; and two runs of a different product id, parameters file or product pins unless `--allow-product-change`. A record that was `pass` and is no longer, one that was
`not-applicable` and is now anything but `pass`, one that vanished, and less coverage are regressions; `--regressions-only`
reports only those.

## Why a watchdog and not only signal handlers

A handler cannot run on SIGKILL, OOM kill or a power cut of the runner. Only another process can. The watchdog holds the
read end of a pipe whose write end only the suite holds; when the suite dies the kernel closes it and the watchdog reads
EOF without the word `done`. It then runs the same `cleanup(ledger)` function. Because the ledger is written before
each `up`, a kill during `up` still names the state folder and ports. Neither the launcher nor the product inherits the
write end (Node opens child pipes close-on-exec), so a living product never keeps the suite "alive".

## Result folder

`run.json` (manifest and final status: `complete`, `failed`, `refused`, `interrupted`, `killed`), `records.json` (one row per
record: role, id, verdict, sorted reason codes, case ids), `launcher/` (stderr and stdout of each verb except `env`),
`instances/<n>/` (product logs, secrets masked), `executor/` (the suite's own reports), `cleanup.json`. `run.json` has `fence`:
`{ removed: true }` after a confirmed cleanup, or `{ kept, ledger }` naming the private folder that `run cleanup` needs.
