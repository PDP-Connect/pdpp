# Running a product: `run` and `compare`

`pdpp-conformance run` takes a product's contract files (declaration, parameters, launcher), starts the product through its
launcher, waits until it answers its health address, resets between cases, runs the cases, stops the product and writes one
result folder. It cleans up when a case, the launcher or the suite process itself dies. `pdpp-conformance compare A B`
compares two result folders per record and gives an exit status a CI job can gate on.

```
pdpp-conformance run --product DIR --out OUT [--executor suite [--target T] | --executor session]
                     [--select a,b] [--skip a,b] [--case-timeout S] [--run-timeout S] [--accept-unoffered]
                     [--pass-env NAME]...
                     [--group FILE] [--before DIR] [--instances K]
pdpp-conformance run join --out OUT PART...                # join result folders without running the product again
pdpp-conformance compare A B [--json] [--regressions-only] [--allow-suite-change] [--allow-product-change]
pdpp-conformance check-kit DIR                              # the kit's own typecheck (DIR/tsconfig.json) and *.test.* files; 0 passed, 1 failed, 2 nothing to check
pdpp-conformance run cleanup --ledger FENCE/ledger.json     # the `fence.ledger` path in OUT/run.json, present only when cleanup was not confirmed
```

`--product DIR` means `DIR/declaration.json`, `DIR/parameters.json`, and the launcher run from `DIR`. Exit status of `run`: 0
complete pass, 1 a record failed, 2 evidence incomplete, 64 contract or usage refused, 70 the launcher or the product did
not start or a result was refused as not measured (below), 75 cleanup could not be confirmed, 128+n a signal. Exit status of `compare`: 0 no difference, 1 a difference,
2 not comparable.

For exit 70, the terminal receipt's `failure` object and the summary's `cause PHASE/KIND` give a suite-authored classification. These codes are not product verdicts and do not contain launcher text. For example, `assessment/assessment-refused` means the child assessment was rejected, while `lifecycle-finalization/failed-lifecycle-verb` can follow an accepted assessment. Look at private diagnostics separately to find the underlying error. The cause does not guess a case when the runner cannot prove which case owned the failure. The `result folder` field is last in the run summary. A `cause` may appear before it; consumers should read structured `run.json` where available.

### Declaration and mixed-collection evidence

For a kit with exactly one published declaration matching the kit subject and version, `--statements-dir DIR` invokes the same maker-statement screen as the suite executor. The run must have a successful `prepare` for its exact product/component pins. The bundle must match the run's party, configuration and artifact pins. Only selected, open maker slots can close. Invalid or absent input leaves the current not-run reason. `executor/declaration-attestations.json` lists accepted slot labels (under `executor/declarations/` for a mixed run); the executable verdict remains `not-run` with `evidenceMode: "attested"`, never a measured pass.

A mixed collection run forwards only provenance-checked fixture output counts, not private record bodies. Such a count alone does not establish source timestamp availability, out-of-window content, AS acceptance, selection presets, deployed consent UI or whether a request changes the stream inventory. Missing independent controls have their own reason codes.

## Joining result folders

Use `pdpp-conformance run join --out OUT PART...` to combine result folders from separate runs, including disjoint
`--select` slices run on different machines. OUT must be new or empty. The parts must agree on the suite revision,
product and contract files. For suite results the executor's assessments must also agree on Core and assessment
subject identity. The join uses the union of the selections and folds overlapping assessments by their worst
contributing verdict. Missing rows do not become passes. The joined record retains its evidence mode; screened
statement slots are carried as historical annotations, not re-screened by this command.

OUT holds `run.json`, `records.json`, and, for compatible suite parts, the public `assessment.json` and
`assessment.md`. `run --instances` writes these same joined result files beside its original slot folders.
The readable assessment starts with verdict totals by role, one line per measured failure and the most common reasons for unmeasured records. Run identity and detailed evidence follow. The JSON contract is unchanged.
An incompatible assessment is refused (exit 70); no joined assessment is written. A failure outside the Core rows
still fails the joined run. The offline join does not copy logs, private evidence packs, launcher state or credentials.

## What the command does not take on trust

- **Results.** The exit of a run is at least what its rows say: a `fail` row gives 1 and any other row that is not a `pass`
  gives 2, whatever the executor reported. An executor that decided no record, a row without a role, an id or a verdict, or
  one record twice makes the run `failed`. A `--select` id that no record, case or control case matched makes the run exit 2
  and is listed in `coverage.selectedButUnmatched`. The suite executor refuses `--skip` (its command line has `--cases` and no
  `--skip`) and any `--suite-arg` that sets an option the run command sets itself.
- **What an executor hands back.** Every row must be whole and unique and must be a record of the suite's own catalogue
  (`CORE_RECORDS`, 1631 records). A row for any other record makes the run `failed` with exit 70 and no rows are reported;
  it is never turned into "not run" rows. An executor that decides only some of the catalogue (the `session` executor
  decides two records) is a slice: `coverage.decidedRecords` and `coverage.catalogueRecords` say how many, `everyRecordRan`
  and `everyOfferedRecordRan` are false, and a note says so. The exit still says that what the executor decided passed.
- **The suite executor's target.** For a version 3 kit with no `--target`, the child runs the suite's own target
  (`src/targets/kit-target.ts`): the generic HTTP target built from the declaration and parameters as intake read them, the
  values `up` wrote to `$PDPP_ENV_FILE`, the addresses the suite allocated, and the product's checkout (the nearest folder
  above the kit with a `.git` entry) for the lines the declaration cites. The suite builds the authorization, tokens and
  resources families from the kit itself. `--target T` overrides it; a version 2 kit still needs one.
- **The suite executor's assessment.** Its child may run a target module the product's team supplies, so `assessment.json` is a
  claim until checked (`src/run/assessment-check.ts`). The run command checks:
  *schema* (it validates against `schema/assessment-3.schema.json`);
  *digest* (the suite name and revision, clean or changed, are this checkout's; the Core text shipped with the suite still
  hashes to the digest the suite pins and the file carries that digest; its counts equal the counts of its own rows; its
  exit code is one the command line that wrote it can produce from it: that exit also counts diagnostic cases outside
  every record, so an assessment that says 2 may come with exit 1);
  *origin* (the rows are exactly the suite's catalogue, each record once and worded as in the suite; every case a row names
  is a case the suite has; a row that says Pass, Warning or Fail names at least one case).
  Any problem refuses the whole file: status `failed`, exit 70, no rows. `run.json` `verified` lists the checks that passed.
  **Not proved:** that a case named in a Pass row ran against the product and saw what the row says. A target module that
  writes a complete, consistent file of its own passes these checks, because it runs in the suite's child. A result from a
  run with `--target` is as trustworthy as the target module's authors; one from the suite's own target is not.
- **Coverage.** An empty run is neither `everyRecordRan` nor `everyOfferedRecordRan`. A `control:<name>` reason counts as an
  action the kit does not offer only when the run can show it: the launcher does not list the verb, the verb answered exit 3
  in this run, or the declaration lists the action in `notOffered`. Any other `control:` gap is counted as `notRunOther`, and
  `--accept-unoffered` does not turn it into a pass. Nor does it pass a run whose child exited 1 or whose rows say Fail.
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
  `PDPP_PORT_<LISTENER>` (a version 3 kit gets `PDPP_LISTEN_<NAME>` instead), `PDPP_PEER_<ROLE>_URL` and an opaque `PDPP_CASE_NONCE`. What `env` prints fills only the `${NAME}`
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

### The rule for secrets, and where it is enforced

*Secret values* are: the run token; the value of every name given with `--pass-env`; every string the launcher's `env`
prints; the key of the run's ledger. Each must be at least 4 characters: a `--pass-env` value or an `env` string that is
shorter is refused (exit 64, or a refused run), because it cannot be hidden in a log.

*A secret may exist* in the memory of the suite and the watchdog, in the environment of the launcher and the executor's child
(the ones it was passed to), and in the private fence folder (`pdpp-fence-*`, mode 0700, in the runner's temporary directory;
removed after a confirmed cleanup). *A secret must never be* in the result folder (content or file name) or in anything the
command prints.

*Enforcement is in one file, `src/run/output.ts`.* Every file of the result folder is written through `ResultFolder.put`
(which hides secrets in the text and in each path segment, refuses `..`, and does not write through a link). Every message
the command prints goes through `Redactor.say` (`run`, the watchdog, and `run cleanup`). At the end `ResultFolder.seal` reads
the whole folder once more, hides secrets in files the executor's child wrote itself, and renames any file or folder whose
name holds one. Secrets are hidden as written, JSON-escaped, URL-encoded, as base64 (padded, unpadded, URL alphabet), as hex,
and each line of a multi-line secret on its own, in each of those forms. A test (`test/run-output.test.ts`) leaks every
secret into every path the code has, in every form, and searches the whole folder and the output. A second test reads the
sources of `src/run` and fails if any file other than those named there writes a file or prints directly.

| Credential | Where | Removed |
| --- | --- | --- |
| Values the launcher's `env` prints | The suite's memory; the executor's context file; `secrets.json` in the private folder (so the watchdog can hide them) | With the private folder |
| The context file the executor's child reads | `pdpp-fence-*/context-<n>.json`, mode 0600 | After a confirmed cleanup |
| The run token | The environment of the launcher's verbs and the executor's child; the ledger in the private folder | After a confirmed cleanup |
| The ledger, its key, the secrets file, the watchdog's log | `pdpp-fence-*/`, mode 0600 in a 0700 folder | After a confirmed cleanup, by the suite or by the watchdog. Kept when cleanup is not confirmed, so `run cleanup` can finish it |
| Raw output of the launcher's verbs | `pdpp-fence-*/launcher/`, then published to `launcher/` with every learned value hidden when the run ends (also by the watchdog if the suite died). Output is cut at a whole line; a text with no line break in what is kept is not kept | The raw copy with the private folder |
| What `env` prints, stdout and stderr | Never stored | n/a |
| Output of `down` and `release` called by the cleanup | Not stored (status only in `cleanup.json`) | n/a |
| Product logs (`*.log` under the state folder) | Copied, the last 1 MB of each regular file, hidden; links are not followed, a file reached through a folder link is not read | Stays in the result folder, hidden |
| Command lines of processes the cleanup could not claim | `cleanup.json`, hidden | Stays, hidden |

The watchdog and `run cleanup` get the `--pass-env` names (and so the values) the run had, because cleanup calls `down` and
`release` with the same environment the run gave them.

## The case channel

The `suite` executor's child runs the cases; the run command owns the product's processes. A case asks the run to act
through the case channel (`src/run/case-channel.ts`; the case side is `src/harness/case-channel-client.ts`): HTTP on a
Unix socket in the executor's private folder (0700), named in the child's `PDPP_RUN_CHANNEL`, each request carrying
`PDPP_RUN_TOKEN` as a bearer credential. One action runs at a time. Every action is `POST /<name>` with a JSON body:

| Action | Body | What the run does, and what it checks itself |
|---|---|---|
| `abilities` | none | Says which actions this run offers: `stopProduct`, `clock` and `secondInstance` need a version 3 kit, `clock` also the launcher's `clock` verb |
| `crash` | `scope` (optional, `serving`) | Kills the product by process id; the health address must then not answer. With `serving`, kills only the server that answers at the health address and the launcher's foreground group; the product's other servers stay up, as after a `stop`. Where that server cannot be found or still answers, the whole product is killed |
| `prepare-serving-crash` | none | Finds that server's processes now, so that the next `crash` with `serving` lands within milliseconds |
| `start-again` | `configuration` (optional object, passed as `up --config`) | Starts the same state folder and ports; the health address must answer |
| `stop` | none | SIGTERM, then SIGKILL; answers `clean`; the health address must then not answer |
| `save-state`, `restore-state` | none; `handle` | Copies the stopped product's state folder, named by an opaque handle; copies a handle back |
| `search-state` | `values` (1 to 64 strings) | Read only: answers `files` (how many files the state folder holds) and `found` (one boolean per value: it occurs in some file). Never file bytes. The product may be up |
| `operator-events` | none | The operator events file, only after a clean stop |
| `clock` | `advance` or `setBack`, whole seconds; or `settle: true` | The run's `clock`: the launcher's verb, read back from the product's `Date` header. A move the product did not make refuses the run, unless the product was stopped before the move and still is: then only the case stops. `settle` takes the clock of a running product back to the machine's by the difference the `Date` header shows, and makes no move within 2 s |
| `second-instance`, `second-instance-stop` | `configuration`, `restoreFrom` (a handle); `id` | The run's second instance (`PDPP_INSTANCE=2`); its health address must answer, and after the stop must not. Its addresses and credentials are in its private context file, never in the answer |

An action the run could not confirm is answered with an error, so a product that does not restart, a crash that leaves
the server up, or a clock that does not move is never reported as done. The generic target (`targets/http-target.ts`)
builds `lifecycleDeployment` from the channel (`harness/run-lifecycle-deployment.ts`) when the run offers a crash and a
start again; outside a run there is no channel and no deployment, and lifecycle cases keep their not-run reason.

## Stopping what the run started

Cleanup stops processes only when the run itself made the link to them. This machine, and a test machine, run other
people's servers; a port or a folder name alone is never enough.

A process is stopped when it carries the run token in its environment; or it holds the run's state folder (working folder or
open file) and it started while a launcher call of this run was in progress (start time and call windows are read from the
same uptime clock; a call that has not ended counts until the moment of the sweep, never until a time written in advance); or
it was started, after its parent, by a process found this way. A port is a number anyone can bind, so a listener on a run port
is never linked by the time it started. Before each signal the process is read again: a process id that now names a different
process is left alone. A process that holds the state folder or a run port without that link is listed as `unclaimed` in
`run.json` and `cleanup.json`, is not signalled, and the cleanup is reported as not confirmed (exit 75). The processes the suite runs for the executor are protected
from a `crash`; the final cleanup stops them.

The ledger carries a keyed check. A ledger that was changed after the suite wrote it is refused, and nothing it names is
stopped or removed. A ledger with a good signature but a field of the wrong type (a path that is not text, a time span that
ends before it starts) is refused too. Deletes: every recursive delete in the run command, and in its tests, goes through
`Root` in `src/run/safe-remove.ts`: a folder this code made, with a fixed name prefix and a marker file only its maker knows,
and a path is removed only if it is inside that folder and not reached through a link out of it. The scratch folder and the
private fence folder are removed that way; a test reads the sources and the tests and fails on any other delete. Signals
are sent only by `signalIfSame` in `src/run/fence.ts` (process id and start time recorded by the run's own sweep) and, for
the child the run itself spawned, by `killGroup` in `src/run/launcher.ts` and `src/run/suite-executor.ts`; no code or test
signals by name or pattern.
Cleanup is not confirmed when `down` or `release` failed, when a process is left, when a port is still bound, or when a folder
is left.

## Limits

- Linux only. The sweep reads `/proc`; without it the run refuses to start rather than claim a cleanup it cannot prove.
  Start times assume 100 clock ticks per second.
- A product that runs as the same user as the suite can read the key next to the ledger, `secrets.json`, the raw launcher
  logs and the context file, and can read the token from its own environment. The keyed check stops a stray or careless
  change, and the rules above keep secrets out of the result folder; neither is a boundary against a product built to attack
  the runner. The marker that lets a folder be removed is a value a same-user product could also read.
- Between reading a process's start time and signalling it, and between checking that a log's path has no link and opening
  it, a same-user product can win a race. The signal path re-reads the start time immediately before the signal; the open
  refuses a link as the last component.
- A process started by one the run found is stopped on that ground alone (the descendant rule): a bystander that a found
  process starts is stopped with it.
- The nonce is one value per instance, so a launcher that logs the order of its verbs can infer where a case begins.
  Separating cases without a new instance is a change to the contract.
- Peers are per product instance. A launcher that wants a shared peer cannot have one.
- The classification of a gap as "not offered" is limited to the three proofs above. A suite whose `control:` reasons name
  something else counts them as `notRunOther` until the declaration says the action is not provided.

- **Where the suite executor's child writes.** In a folder of the private fence (0700, outside the result folder), under names
  made for the run. The run command opens the file without following a link, reads it through that descriptor (one name,
  this user, written after the child started), checks it, and publishes the checked content. A same-user product that learns
  the folder's name (from the child's environment, which it can read) can still write there while the child runs; only the
  contract's rule that the suite builds the target itself closes that. It is an ask, not built here.
- **The final read of the result folder.** A link or special file there is removed; a file or folder it cannot read makes the
  run `failed` (exit 70) because the folder is not known to be free of secrets. When cleanup was not confirmed, a process the
  run could not stop may write after the read; the folder says so in `notes`.
- **Secrets that other forms could hide.** The hidden forms are fixed (raw, JSON-escaped, URL-encoded with upper-case hex,
  base64 in both alphabets and unpadded, hex, each line of a multi-line value). A secret re-encoded another way (double
  encoding, lower-case percent escapes, `\uXXXX`, compression, split across writes) is not found. The `compare` output
  prints what two finished folders say; it removes control characters but has no secret list, because the folders it reads
  were already read and hidden by their own runs.
- **The delete's check and the delete are two steps.** `Root.remove` checks the real path and then deletes by path; a
  same-user process that swaps a parent for a link in between can redirect it. The marker is the run id, readable by the same
  user. Neither is a boundary against a product built to attack the runner.
- **A product that daemonizes and drops every tie** (token, state folder, run port) is not found by the sweep, and cleanup
  can report ok. The suite reports what it can tie; it cannot tie what hides.
- **`compare` relations.** It treats a verdict that changed to a weaker word as a regression for the pairs it lists
  (`compare.ts`); a pair not listed, and a smaller catalogue in the second run, are not flagged by it. A job that needs
  those reads `catalogueRecords` and `decidedRecords` in each `run.json` itself.
- **The session executor** checks a credential on its way to a peer in the request body only; a credential in a route or in a
  cookie value is not checked. It buffers one chunk before the size cap applies.
- **The static tests** read `src/run` (not subfolders) and the `run-*` tests and fixtures by name, and match source text.
  An indirect call (a renamed import, a computed property, a shell `rm`) is not found by them.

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
record: role, id, verdict, sorted reason codes, case ids), `launcher/` (stderr and stdout of `prepare` and `up`, with secrets hidden; `env` is never stored),
`instances/<n>/` (product logs, secrets masked), `executor/` (the suite's own reports), `cleanup.json`. `run.json` has `fence`:
`{ state: ... }` while the run lives (no path: the private folder holds the key), `{ removed: true }` after a confirmed cleanup, or
`{ kept, ledger }` naming the private folder that `run cleanup` needs. `compare` refuses a folder whose `exit` is 75 or whose
`cleanup.ok` is not true, whose coverage does not equal what its rows give, or that holds a verdict this suite does not use.
Treat the result folder as private. `launcher/`, `instances/<n>/`, collector stdout/stderr, and the child suite logs
in `executor/` are diagnostics, not shareable reports. An evidence pack mirrored under `executor/evidence/` has
its own `public/` and `private/` folders: share only the four files in `public/`, not the surrounding executor
folder, manifest, standalone output, or private exchanges. See [the publication boundary](verdict-model.md#publication-boundary).

A pass that lost cases, a failure or warning that is no longer shown, a record that vanished with evidence, and a new record that
fails are regressions. The `--allow-*` flags the caller used are printed and recorded as `allowed`.

## Group runs and shared runs

`--group FILE` selects the tests a file names (case ids as `--cases` takes them, separated by commas or lines, `#` comments);
it adds to `--select`. With `--group` or `--before DIR` the folder also gets `measure.json`: each test's outcome in the earlier
run and in this one, the suite revision and product pins read from `run.json`, the time and the exit. `--instances K` (2 to 8)
shares the tests between K instances, each a whole run in `OUT/slot-<n>` with its own launcher, state folder and ports. Tests go
longest first to the instance with the least time, by the durations in `--before`; with `--before`, the tests of one record stay
together. `OUT` then holds the joined `records.json` and `run.json` (`compare` reads them like any other), `measure.json`,
`logs/slot-<n>.log` and `groups/slot-<n>.txt`. A record decided in two instances is folded to the worst row and named in `notes`.
