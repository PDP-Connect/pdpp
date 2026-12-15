# Running a product: `run` and `compare`

`pdpp-conformance run` takes a product's contract files (declaration, parameters, launcher), starts the product through its
launcher, waits until it answers its health address, resets between cases, runs the cases, stops the product and writes one
result folder. It cleans up when a case, the launcher or the suite process itself dies. `pdpp-conformance compare A B`
compares two result folders per record and gives an exit status a CI job can gate on.

```
pdpp-conformance run --product DIR --out OUT [--executor suite --target T | --executor session]
                     [--select a,b] [--skip a,b] [--case-timeout S] [--run-timeout S] [--accept-unoffered]
pdpp-conformance compare A B [--json] [--regressions-only]
pdpp-conformance run cleanup --ledger OUT/.fence/ledger.json
```

`--product DIR` means `DIR/declaration.json`, `DIR/parameters.json`, and the launcher run from `DIR`. Exit status of `run`: 0
complete pass, 1 a record failed, 2 evidence incomplete, 64 contract or usage refused, 70 the launcher or the product did
not start, 75 cleanup could not be confirmed, 128+n a signal. Exit status of `compare`: 0 no difference, 1 a difference,
2 not comparable.

## What a kit can and cannot decide

- The launcher is not told which case runs. Every verb gets `PDPP_RUN_ID`, `PDPP_STATE_DIR`, `PDPP_PORT_<LISTENER>`,
  `PDPP_PEER_<ROLE>_URL` and an opaque `PDPP_CASE_NONCE`.
- What `env` prints fills only the `${NAME}` placeholders the parameters use. Other names are dropped and listed (names only)
  in `run.json`. The launcher's output never moves a listener, `{app}`, `{as}`, `{rs}` or a peer. Its values are not written to
  the result folder.
- Routes, pages, redirect templates and addresses must start at `{app}`, `{as}`, `{rs}`, `{peer.<role>}`, a path, or the
  loopback port the suite allocated. Health and discovery addresses cannot use a launcher value. Intake refuses the rest.
- A kit's `startSeconds` and `waitSeconds` are raised to the suite's floor (30 s, `--wait-floor`). `run.json` lists each raise.
- `crash`, `save state` and `restore state` are acts of the suite: it kills the instance's processes by process id and copies
  the state folder it named. They are not reports from the launcher.
- `run.json` carries `coverage` with both `everyRecordRan` and `everyOfferedRecordRan`, and which actions the kit does not
  offer (absent from the launcher, or exit 3). Exit 2 stands unless `--accept-unoffered`. What either fact lets a product claim
  is not decided here. When `everyRecordRan` is false, the selected records include one that did not run, which is what the governance
review calls `incomplete`; the run command adds no other word.

## Leaders, step by step

| Step | OpenID suite | Matrix Complement | Jakarta CDI TCK | Kubernetes (Sonobuoy) | We copy |
|---|---|---|---|---|---|
| Start | Does not start the product. A plan names a deployed server by discovery URL. | Starts the homeserver image itself, once per test, from the image contract. CMD may run many times. | The container adapter (Arquillian) starts the vendor's container from the porting package. | Sonobuoy creates a namespace and pods in the cluster named by a kubeconfig. | **Complement + CDI**: the product's launcher (`up`, `env`) starts it; the suite allocates ports and a fresh state folder per `up`. A static address (hosted product) skips `up`. |
| Ready | Not applicable. | Image HEALTHCHECK must pass within a spawn timeout (30 s default), `GET /versions` must answer 200; a broken image fails every test at deploy. | Container adapter's own start timeout. | `sonobuoy run --wait`; a plugin that does not report in time becomes `timeout`. | **Complement**: poll the declared health address until 2xx, bounded by `timings.startSeconds`. A product that never answers is a refusal that names the address and the wait, not a hang. |
| Reset | A plan configures fixed state; modules are independent. | A fresh container per test is the reset. | One archive deployed per test class. | Specs are independent; no reset. | **Complement**: `reset` verb if offered, else `down` then `up` (the contract says so). The `suite` executor runs the suite CLI as one unit; the `session` executor resets between cases. |
| Selection | A plan chooses modules by profile and variants; `--rerun 2:6`; expected-failures file. | `go test -run <regex>`. | TestNG `-Dtest=`; exclude list fixed by the spec body. | `--e2e-focus` / `--e2e-skip` regexes; a certified mode skips nothing. | **Kubernetes + OpenID**: `--select a,b` / `--skip a,b` on exact record or case ids (no regex: an exact id cannot silently match more). A selected run is marked partial in `run.json`. Skip is never a pass. |
| Timeout | Wait states have timeouts; per-module result INTERRUPTED. | Go `-timeout` for the whole run; spawn timeout per deployment. | `testTimeoutFactor` percentage on every timeout. | Plugin timeout; Ginkgo per-spec timeouts. | **Complement + K8s**: three bounds the contract does not carry, so they are flags with defaults: verb (`up` uses `timings.startSeconds`, others 120 s, `prepare`/`release` 30 min), case (`--case-timeout`, none by default so a one-hour case is allowed), whole run (`--run-timeout`). A timeout kills the verb's process group and is reported as that, not as a failure of the product. |
| Cleanup | Product is not ours to stop. | `Destroy` per test; a post-test hook runs before the container is removed; logs printed on failure. When the test binary is killed the containers outlive it (recovery recipe in the docs is `docker ps -f name=complement_`). No kill-proof fence found. | Container adapter shuts the container down in its own lifecycle; a killed JVM leaves it. None found. | `sonobuoy delete` removes the namespace; a killed client leaves the cluster to garbage-collect. None found. | **None of the four prove cleanup when the runner is killed.** We add: (1) a write-ahead ledger of every instance (state folder, ports, token) before `up`; (2) in-process cleanup on exit, SIGINT, SIGTERM, SIGHUP; (3) a separate watchdog process that does the same cleanup from the ledger when the suite dies without running its own (SIGKILL); (4) `down` then `release`, then a sweep by literal PID of anything still tied to the run (carries the run token, holds a file under the state folder, or listens on an allocated port); (5) a check that nothing survives, which sets exit 75 when it fails; (6) `run cleanup --ledger` for a machine where the watchdog was killed too. |
| Result layout | JSON log per module, plan export zip; flat results. | `go test -json`; server logs on failure. | Surefire/TestNG XML + HTML; coverage report maps assertions to tests. | Tarball with `e2e.log`, `junit_01.xml`, a `results` summary (counts + flat failed list); `PRODUCT.yaml` for a claim. | **Sonobuoy + OpenID**: one folder: `run.json` (manifest: contract, pins, digests, steps, exits, cleanup, status), `records.json` (one row per record: verdict, reason codes), `launcher/`, `instances/<n>/` (product logs, secrets redacted), `executor/` (the suite's own reports). Credentials never enter the folder. |
| Compare | `--expected-failures-file`: a list matched by test, variant, config and failing condition; a run differs when a failure is not on the list. | Implementations mark expected failures with build tags. | Exclude list is fixed. | `sonobuoy results` per tarball; no run-to-run diff in the tool. | **OpenID's matching rule, inverted into a diff**: key = (role, record id); print only rows whose verdict differs, rows only in one run, and the provenance fields that differ (suite revision, product pin). Exit 0 no difference, 1 difference (or 1 only on a regression with `--regressions-only`), 2 not comparable (a run that did not finish, or different contract). |


## Why a watchdog and not only signal handlers

A handler cannot run on SIGKILL, OOM kill or a power cut of the runner. Only another process can. The watchdog holds the
read end of a pipe whose write end only the suite holds; when the suite dies the kernel closes it and the watchdog reads
EOF without the word `done`. It then runs the same `cleanup(ledger)` function. Because the ledger is written before
each `up`, a kill during `up` still names the state folder and ports. Neither the launcher nor the product inherits the
write end (Node opens child pipes close-on-exec), so a living product never keeps the suite "alive".

## Result folder

`run.json` (manifest and final status: `complete`, `failed`, `refused`, `interrupted`, `killed`), `records.json` (one row per
record: role, id, verdict, sorted reason codes, case ids), `launcher/` (stderr of each verb; stdout except `env`),
`instances/<n>/` (product logs, secrets redacted), `executor/` (the suite's own reports), `cleanup.json`, `.fence/`.
