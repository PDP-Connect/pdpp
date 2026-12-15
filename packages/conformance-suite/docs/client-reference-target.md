# The client reference target

PDPP Core v0.1.0 puts duties on client apps. The suite tests a client by playing the server side for it (the
authorization server and the resource server) and reading what the client sent. This page says what the suite holds for
that: a reference client that follows the rules, a broken twin of it, and the result for every client record.

Model: the OpenID Foundation conformance suite for relying parties. The suite is the provider; the module under test is
the relying party; a verdict is read from what the suite's own peer received.

## What the numbers say, in one table

278 client records, on the conforming reference client, measured against the contract head `627742a825`.

| Bucket | Records | What it means |
|---|---|---|
| **peer-pass** | **6** | No case that decides the record takes any value from the client, in the conforming run or in the run of a seeded fault that fails it, and each exchange the verdict rests on is named in the record's basis (method, path, status). The client passes, and a seeded fault that breaks only that duty fails it. **This is the only count that says what a product could earn today.** |
| oracle-pass | 134 | The same, but a case that decides the record consumes at least one value the client gave the suite (a held-data deployment member, the client's stored copy, the ids it says it read, or only the `ok` or `status` of an action it was asked to take). A check of the suite's oracle on its own stand-in, not a pass a product can earn. Never added to peer-pass. |
| tested-fail | 0 | A case decides the record and the client fails it. |
| statement-only | 66 | The catalog's method is a signed statement. Each row gives its own reason no case can decide it. |
| out-of-role | 14 | The rule grants a freedom, or binds a client that does something the reference client does not. For a permission: only when the case named for it, run alone, is failed by a seeded fault. |
| not-yet-tested | 58 | The rule binds the reference client and nothing shows a check able to fail: 34 pass a case that no on-duty fault fails, 13 have no case that runs, 5 have a case that ends in an error, and 6 are permissions or exemptions whose governing check no fault fails. |

Verdict words hidden inside the buckets, so no one has to look for them: 5 `error` rows and 6 `uncovered` rows are in
not-yet-tested; 9 `uncovered` and 5 `not-run` rows are in out-of-role; all 66 statement-only rows are `not-run` (their
verdict is the product's signed answer).

**The number a product could earn today is 6.** Of the 140 records the suite shows able to fail, 134 (96%) are decided in
part from what the client says about itself and 6 only from what the peer recorded. An earlier count said 52; it counted
a record as peer-observed unless the case read a member that reports on the client's own account. A case that read the
`ok` or `status` of an action, or `recordIds`, counted as peer. That was the wrong way round, and round 3 reverses it.
The rule now: **a record is peer-pass only when nothing a deciding case consumes came from the client, and the exchanges
it rests on are named.** Every other passing record is oracle-pass. Of the 52, 46 moved to oracle-pass (43 in round 3, 3 in round 4: 7.3-6, 7.3-7, CL-13b, which read a value the round 3 log did not
see); the 6 that stayed are listed below. The split that follows is the round 3 split and was not recomputed. By what the case takes from the client (each record counted once, in the first that applies): 69
the held-data deployment or the disconnect flow (what the client holds, when it disposes, what it reports); 13 the
client's stored copy; 28 the records or ids it says it read; 21 only the `ok`, `status` or refusal of an action it was
asked to take. These move to peer-observed when the contract gives a slot that reads what a client holds
(`heldDataDeployment` / `appHeld` in the suite's own types), and the contract's round 2 settles that such a read is
`judged:maker` and never counts toward a pass. A pass about held data then needs an observation the suite makes itself:
a page capture of what the application shows (the contract's `app-show` task), or the suite's peer being asked, after the
disposal deadline, for the data the client should have deleted (the peer's own log).

How a case is placed. `src/targets/self-test-client-readback.ts` wraps each client the suite opens so that every value a
case reads from it is logged (round 4 closed the bypasses of that claim; see "Round 4"): a defined primitive; a member under a call result; whether a field is absent; whether a
call result has a member; a non-plain object (Map, class instance) the moment the case receives it. Objects the suite
handed to the client are not counted when they come back. Running the case alone with the log on gives the same verdict
as running it with the log off (checked once over the records when the log was written; not enforced by a test), so the log changes nothing it measures. A case whose log is
empty is `peer-pass` only if its results also name at least one exchange the verdict rests on, and the record's basis
lists them. A case whose log is empty in the conforming run but not in the run of a defect that fails it is read from
the defect's run too (a case can take a value from the client only on the path a defect opens); that gives oracle-pass.
The six peer-pass records are: 8.12-1
(cursors are forwarded as given), 8.L2247c (a continuation keeps its cursor's context), 8.L2442b and 8.17-19 (one
version field line, kept through pagination), CL-2 and S10-revocation-22 (no further request after a revoked grant).

What a peer-pass does not prove is stated under "What each remaining 'partly' does not prove".

## What is here

| Piece | Where | What it is |
|---|---|---|
| Reference client, in process | `src/targets/self-test-client.ts` | The held-data stand-in's client behind the target interface. `--target self-test-client` (a module target works without registration). |
| Broken twin | `src/targets/self-test-client-faults.ts` | The same client with named departures switched on, one switch at a time. |
| Reference client, as a product | `src/targets/reference-client/` | A launcher (`launch`, which runs `launch.ts`) and a small HTTP app, on adapter contract version 3 (`pdpp-conformance-controls/3`). Its files: `targets/self-test-client.declaration.json`, `targets/self-test-client.parameters.json`, and `targets/self-test-client-faulty.parameters.json` and `targets/self-test-client-ungranted.parameters.json` for the twins. |
| Result for every client record | `targets/self-test-client.results.tsv`, `src/targets/self-test-client-results.ts` | One row per client record, in one bucket. |
| Why no case decides a statement-only record | `src/targets/self-test-client-statements.ts` | One reason per record. |
| What the tables are measured from | `src/targets/self-test-client-measure.ts`, `self-test-client-readback.ts`, `self-test-client-verify.ts` | Clean run, per-case reads of the client, the deciding exchanges, and every seeded defect run against every case that decides a passing record. No stored digest or label is trusted. |
| Fault table | `targets/self-test-client.faults.tsv`, `targets/self-test-client.fault-coverage.tsv` | For each seeded defect, the duty it breaks (chosen by hand), its kind (derived from the run), and every record it turns to a fail or leaves unrun; for each passing record, the on-duty defects that fail it. |

## Can the peer run with no product kit

Yes. The closure of `src/targets/self-test-client.ts` is under `src/`; its only external imports are
`@pdpp/list-envelope`, `@pdpp/reference-contract/public/source`, `ajv`, `ajv-formats`, `bcp-47` and `node:*`, all suite
dependencies. A run against the stand-in peers with no product kit installed takes about ten seconds.

## The lifecycle trace is what the suite's issuer logged

The CL-21 cases read the client's lifecycle requests from one session of the suite's own issuer. The client id, the grant
ids and the authentication method come from that issuer's state (`IssuerFixture.issuance()`, added to
`src/harness/client-issuer.ts`) and its request log, per session. Sessions from different issuers are not merged, claim
URLs are not rewritten, digests are not recomputed. The suite has one confidential session, so the two cases that need a
public session or a JWT assertion (`observed-client-names-grants-as-lifecycle-requires`,
`observed-client-authentication-and-assertions`) do not run, and 7.21-3, 7.21-4 and 7.21-7 are not-yet-tested.

## The two test runs

Nothing a reader can edit is trusted. A committed table that no longer equals what the suite computes fails the default
test, so there is no digest and no `tables.json`.

| Run | Where | Time | What it does |
|---|---|---|---|
| Default `test/self-test-client-results.test.ts` | any desktop, once | about 4 minutes of one process on a loaded desktop (214 s to derive all 135 defect rows, 20 s to measure reads) | One clean assessment. Every one of the 135 defects against every case that decides a passing record (a group run of only those cases, 8 defects at a time, `PDPP_CLIENT_TABLE_CONCURRENCY`): the rows, kinds and the coverage table are derived from those runs and compared with the committed `faults.tsv` and `fault-coverage.tsv`. Per-case reads of the client and the deciding exchanges are measured again. `results.tsv` is recomputed and compared. A reviewer who relabels a breaks-upstream row on-duty, clears its `unrun` cell and regenerates coverage fails it: the test derives the label and says which defect differs (the test also feeds exactly that edit to the comparison and requires it to be refused). |
| Default `test/self-test-client-fault-table.test.ts` | any desktop | about 20 seconds | The row logic with no run: a record with no verdict under a defect is unrun, so a defect cannot be on-duty over it; duty is checked against the fails; coverage is recomputed from rows. |
| Long `test/long/self-test-client-tables.long.ts` | a CI lane, not a desktop | about 25 minutes | Every defect, one full assessment each, serial. It checks that the group derivation the default test uses gives the same rows as a full run (a case that decides a record is the only thing a group run leaves out, so a difference means a case outside the list moved a verdict). It is the only code that rewrites the three table files (`PDPP_CLIENT_TABLES_WRITE=1`); without the flag it fails on any difference. |

Which change needs which run:

| Change | Run that notices it |
|---|---|
| A case that decides a client record, a defect's behaviour, the stand-in client, the issuer, the clean run | The default results test fails and names the differing row or record. Rewrite the tables with the long run's writer (`PDPP_CLIENT_TABLES_WRITE=1`) and commit them. |
| A case that does not decide any passing client record, yet moves a verdict through a shared stand-in | The long run only: the group derivation leaves that case out, so the default test cannot see the move. |
| A new defect or a new client record | The default test (no row for it, no bucket for it). |

No workflow for the long run is committed with this branch (a workflow file is shared); it is handed over as a patch,
which also raises the self-test job's timeout from 10 to 30 minutes, because the suite's `verify` now runs the default
results test.

## The buckets

A record is in exactly one bucket; `classifyClientRecords` throws on a record in none, or on a disposition that
contradicts a verdict.

- A **pass** is counted only when a seeded fault that is on-duty (below) fails the record in a run made now. Otherwise a
  passing record is `not-yet-tested`.
- **7.13-1** is a permission whose governing duty is 7.13-2 (CL-19a). The processing profile defines that duty and no
  profile is registered (Core 2660, 2682), so both rows are `statement-only`.
- **A permission** is `out-of-role` only if the case named for it, run alone under a seeded fault, fails a governing
  record. Five permissions do not meet it: 7-1608-9, 7-1698-3, 7-1713-4, S10-revocation-11 and S10-revocation-14 are
  `not-yet-tested`.
- Rows moved by the review: 7.21-7, 6.6-4, O9a-2 (a case that ends in an error is never out of role) and 7.21-3,
  7.21-4 are `not-yet-tested`, each with what is missing. CL-8c, CL-15c, C1-2, C1-5 stay as exemptions: each states a
  condition under which no check is owed; each names the governing duty and the case that fails it, and the test proves it.

## The fault table

135 seeded defects, each run alone (the default test derives the row of every one by a group run; the long run checks that against a full assessment). Three further switches (`lifecycle-names-two-grants`, `sends-unauthenticated-report`,
`wrong-reader`) were added by editing existing stand-in files this work does not own, do nothing, and are not counted.

Each row names the duty the defect breaks, written by hand per defect (`FAULT_DUTIES`). Its kind is derived from the run: a record the defect leaves with no verdict is unrun (a missing verdict is never a pass), and the kind follows from the unrun, fails and duty:

| Kind | Defects | Rule |
|---|---|---|
| on-duty | 107 | No record that passed is left unrun, at least one record fails, and the duty named is among them. Only these count toward a pass. 31 fail exactly one record, 57 fail two or three, 19 fail more than three. |
| breaks-upstream | 25 | Some record that passed is neither pass nor fail under the defect (its case could not run). What it fails is not credited to its duty: a client that breaks the case it stands on is not shown to fail the duty. `block-owner-return` and `branch-on-warning-message` fail nothing. |
| no-effect | 3 | No verdict changes: `client-defaults-invalid-retention`, `omit-erasure-completion-report`, `record-replay-delivery-against-original`. |

A SHOULD that fails shows as a `should-departure` warning; the table reads it as a failure. That is why
`omit-completion-report` fails 7-1648-0 and is on-duty. `omit-receipt-report` also fails it, but leaves C4-3 with no verdict, so it is breaks-upstream and credits nothing; before round 3 it was on-duty because the table read a missing verdict as a pass. A client that never reports fails the
report duty where a case can see the absence by a deadline the suite controls (this one); where it cannot, the record
has no fault and is not-yet-tested.

On the strict reading 140 of the 174 passing records have an on-duty fault. Counting the 25 breaks-upstream defects too,
170 would; the 30 that differ are not credited.

## What the review found, and what became of it

| Finding | Status |
|---|---|
| P1-1 own-account passes counted as client passes | Round 2: two buckets, never added. Round 3 (second read, P1-A): the line moved. A record is peer-pass only when no deciding case consumes any value from the client and the basis names each exchange; 52 became 9, 43 moved to oracle-pass. |
| P1-2 synthetic lifecycle trace | Fixed: one issuer session, ids and method from the issuer's own state and log; no merging, rewriting or recomputing. 7.21-3, 7.21-4 and 7.21-7 are not-yet-tested as a result. |
| P1-3 default test does not verify tables | Fixed in round 3: the default test derives every row (above); no digest. Not fixed: the long run (a full assessment per defect) is not run on a desktop, and no workflow is committed here. |
| P1-4 omission evades failure | Round 3 (P1-B): a missing verdict is unrun, never a pass; the kind is derived from the run and never stored or trusted. One row moved: `omit-receipt-report`, on-duty to breaks-upstream. |
| P1-5 hollow governing duty | Fixed: the test runs the named case alone under a defect and requires it to fail a governing record. Five permissions moved to not-yet-tested. |
| P2-6 duty is alphabetical; no-op switches counted | Fixed: duty chosen per defect, checked to be among the records an on-duty defect fails; three no-ops dropped. |
| P2-7 assertions that cannot fail | Fixed: removed the bucket-sum, `basis.length > 20` and duty-vs-`dutyOf` assertions; the product schema test reads vendored schemas, fails if one is missing, checks every file, and a second test shows a broken file is refused. |
| P2-8 statement-only boilerplate | Fixed: one reason per record, the test requires them distinct. Whether a case could in principle decide one is still a judgement the reader can dispute. |
| P2-9 out-of-role rows | Re-decided per row, above. |
| P2-10/11 product form | See below. Round 3 (P2-C): an unbound route is a rule not run, with a reason. A route that always answers yes earns nothing. |
| P2-D stale tables | Round 3: nothing stored is trusted; see "The two test runs". |
| P2-E the issuer change | Additive; see below. |
| P3 | Fixed: headline table; the 5 `error` and 15 `uncovered` verdicts named. |

## What each remaining "partly" does not prove

- **The six peer-passes.** The readback sees what a case reads through the client's interface. It does not see a case that
  takes a value from the stand-in by another path (a shared object, module state). The verdict-equality check (log on
  versus off, checked once when it was written and not enforced by a test) and the deciding exchanges named in each basis are the evidence; neither shows that no such path
  exists. A product-form run of these six would read each from the peer's request log; none has been run that way here.
- **The deciding exchanges.** The basis names every exchange the case's results mark as deciding (rows not marked as
  context). A case could also rely on an exchange its results do not list. The names are what the results state, not an
  independent capture.
- **The 134 oracle-passes.** Each is shown able to fail on the suite's own stand-in. A product could not earn any of them,
  and the table does not say it would pass them.
- **The fault table.** A defect is on-duty when it turns the duty's record to a fail and leaves no passing record unrun,
  in a group run of only the cases that decide passing records. The long run is what shows a group run equals a full run;
  until that run is repeated on a CI machine after a change, the default test's rows are the group rows.
- **The reads of the clean run.** A case that reads nothing in the conforming run may read on a path only a defect opens.
  For records with no clean read, the reads under each defect that fails the record are also taken; a path no seeded
  defect reaches stays unseen.
- **Not-yet-tested.** 58 records have no check shown able to fail; this says nothing about whether a product passes them.

## What the product form proves, and what it does not

`test/self-test-client-product.test.ts` drives the product through `parameters.json` only, with the smallest runner
(`test/fixtures/contract-product-driver.ts`). It proves:

- the three files validate against the contract's schemas (vendored in `test/fixtures/contract-schemas/`, round 2);
- `up` runs in the foreground, writes `$PDPP_ENV_FILE`, and the runner stops it with SIGTERM to its group; there is no
  `env` verb;
- the conforming product reports one grant, authenticated as the confidential client, to the issuer that delivered it,
  read from the issuer's own log; the twin (`--faults report-completed`) sends `completed`, and the same log shows it;
- `appRead` returns the record the resource peer served; a stream the grant does not name is refused; `appLifecycleReport`
  is a contract route now;
- a route the parameters file does not bind makes the runner return a reply marked not-run, with the reason (`The
  parameters file binds no route X, so nothing was sent`), and `notRunForUnboundRoutes` gives each rule that needs it the
  verdict `not-run` with that reason; the runner never throws and nothing is sent to the peer;
- a lifecycle route bound to a URL that always answers 200 earns nothing: the suite does not read the route's answer as an
  input. What decides a lifecycle rule is what the suite's issuer logged: an authenticated write to its lifecycle path.
  The test binds `appLifecycleReport` to a health URL, sees the 200, and shows the issuer's accepted-report count is 0 and
  its log holds no report.

It does not prove: that any case runs through the routes (the suite has no contract runner yet; the 278-record result and
the fault table come from the in-process client); that the app shows a user anything (its `appRead` output is
`judged:maker` and counts toward no pass, and the app has no page for an `app-show` capture); that disconnect revoked a
grant at the peer (the 404 afterwards is the app's own state); behaviour of a client that registers as public.

## The issuer change is additive

Round 2 changed `src/harness/client-issuer.ts` (a file other work shares) to let the suite read what its own issuer
issued. The change adds: an exported `IssuerIssuance` type (`clientId`, `grantIds`, optional `registeredAuthMethod`); an
`issuance()` member on `IssuerFixture`; an `export` on the existing `LIFECYCLE_CLIENT_SECRET` constant; and a
`seededGrantIds` list that `seedGrant()` appends to. No existing line is changed in meaning: no signature, no default, no
log entry. The diff against `bec3cd8523` is in the report; the test files that import the file or build on it were run
singly and pass.

## Contract round 2 (`627742a825`)

| Item | Status |
|---|---|
| Declaration and parameters in the round 2 shape (`peers.needs`, `registrations`, `presentation`, `{listener.APP}`, no `deployment`) | Done; validates. |
| Foreground `up`, `$PDPP_ENV_FILE`, no `env` verb, `PDPP_LISTEN_APP`, `PDPP_PEER_<KIND>_URL` | Done. |
| Lifecycle routes `appLifecycleQuery`, `appLifecycleReport` | Done. |
| `subject.selfTest` for both files (no pins) | Done. |
| `peers.registrations` with a second registration (public client) | Not done: the app has no public-client session. One registration, confidential. |
| `app-show` page task | Not done: the app has no page. |
| `appRevoke`, `appRecover`, `appHeld` | Not done: the app has no such routes. |
| Cases that read `appRead` / `appHeld` output move to a capture or the peer's log | Not done: they are in the oracle-pass records as measured; the contract says that output counts toward no pass. |

## Departures from the OpenID model

| Leader | What we did | Why |
|---|---|---|
| OpenID RP test: the module reads the peer's log | The target supplies a hook that builds the lifecycle trace from the suite's own issuer, instead of the case reading the peer itself | The case library already asks the client under test for the hook; the hook here reads only the peer. A product kit cannot supply it. |
| OpenID RP test: a test module per rule | One case decides a rule and its checklist companion (7.3-8 and CL-13a read the same exchange), so a seeded defect fails both | The catalog states one duty twice; splitting the case would repeat it. The fault table names the duty and lists the set. |
| OpenID: one client registration per plan item | The product-form reference client registers as one confidential client | Public and confidential duties need two registrations. |

## Open question Q7: may data a client returns through a driver count as evidence

Settled by the contract's round 2, and this work follows it: a driver's output (`appRead`, `appHeld`, any command or route
return) is `judged:maker` and counts toward no pass. A pass about what an app shows needs a page capture the suite took; a
pass about what it does on the wire needs the suite peer's log. Bucket oracle-pass is that line applied to the suite's own
reference client.

## Round 4: the read log's bypasses, and the stated limits

Read 3 (`bea8c67514`) found three serious faults. Each red test is in `test/self-test-client-readback.test.ts` (the log) or
`test/self-test-client-fault-table.test.ts` (the baseline); the log tests fail on the round 3 wrapper (6 of 7) and pass now.

| Finding | Status |
|---|---|
| P1-1 (a) key names, key count, array length read unlogged | Closed: the proxy over a call's result notes `ownKeys` (`Object.keys`, for-in, spread, JSON) and an array's `length`. |
| P1-1 (b) a function-valued member, an undefined return | Closed: a function member of a call result is noted when read; an undefined return is noted (the client saying nothing is a signal). Every case that calls a void method now has that read, so it is oracle-pass. |
| P1-1 (c) throws and rejections | Closed: a throw or rejection of a call is noted, then rethrown. |
| P1-1 (d) objects the suite handed in | Closed for a change made during a call: the arguments are snapshotted and compared when the call settles; a change is noted. |
| P1-2 reads measured alone, verdicts in a group | Part closed: the deployment citation is now read from the run being measured, also under a defect. Disputed for the rest: every client case gets a fresh target from the factory (`src/suite.ts:241`) and every held-data case a fresh stand-in (`src/targets/self-test-client.ts:94`), so an earlier case cannot prime a later one through the client; module-level state is the limit below. |
| P1-3 no defect-free baseline | Closed: `deriveFaultRows` runs the same group with no defect (`measureBaselineVerdicts`) and `faultRow` counts a record that does not pass there as unrun, never as the defect's fail. A timeout scored as a fail is not told apart from a fail (limit). |
| P2-1 missing fault-read entry defaults to none | Not changed; `measureEvidence` fills every confirmed defect (limit). |
| P2-2 deciding exchanges thin | Limit: the basis names method, path and status, not the cursor or version values the verdict turns on. |
| P2-3 product form | Limit: the runner has no case runner or verdict mapper; `name in routes` counts an inherited name as bound; a bound route whose fetch fails throws. |
| P2-4 doc can go stale | Limit: no test compares this document's numbers with the tables. Change the document with the tables. |
| P3-1 unenforced 263-record claim | Fixed: the claim now says it was checked once and is not enforced. |

Limits this round leaves, stated as limits:

- A change to a handed-in object made after the call has settled (a timer in the client) is not seen. The top-level
  `fixture` is the suite's own peer and is returned unwatched; a client that returned a suite object other than through
  `fixture` after changing it is seen only if the change happened inside a call.
- State shared between cases through module variables is invisible to the log. The cases run against a fresh client each,
  so only module-level state outside the client could carry over.
- A defect whose effect is a timeout shows as a fail in the group run.
- Round 4 moved 7.3-6, 7.3-7 and CL-13b from peer-pass to oracle-pass: their cases read a returned array's length or a
  key listing. The other three results rows changed only in the read names their basis lists.

Round 4 results: 278 records = 6 peer-pass, 134 oracle-pass, 66 statement-only, 14 out-of-role, 58 not-yet-tested, 0
tested-fail. The fault table did not change (107 on-duty, 25 breaks-upstream, 3 no-effect).
