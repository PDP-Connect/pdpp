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
| **peer-pass** | **52** | The suite's peer saw or served what decided it, the client passes, and a seeded fault that breaks only that duty fails it. **This is the only count that says what a product could earn today.** |
| oracle-pass | 88 | The same, but a case that decides the record reads the client's own account (its held-data deployment, its stored copy, the ids it says it read). A check of the suite's oracle on its own stand-in, not a pass a product can earn. Never added to peer-pass. |
| tested-fail | 0 | A case decides the record and the client fails it. |
| statement-only | 66 | The catalog's method is a signed statement. Each row gives its own reason no case can decide it. |
| out-of-role | 14 | The rule grants a freedom, or binds a client that does something the reference client does not. For a permission: only when the case named for it, run alone, is failed by a seeded fault. |
| not-yet-tested | 58 | The rule binds the reference client and nothing shows a check able to fail: 34 pass a case that no on-duty fault fails, 13 have no case that runs, 5 have a case that ends in an error, and 6 are permissions or exemptions whose governing check no fault fails. |

Verdict words hidden inside the buckets, so no one has to look for them: 5 `error` rows and 6 `uncovered` rows are in
not-yet-tested; 9 `uncovered` and 5 `not-run` rows are in out-of-role; all 66 statement-only rows are `not-run` (their
verdict is the product's signed answer).

**The number for the held-data slot is 88.** Of the 140 records the suite shows able to fail, 88 (63%) are decided from
the client's own account and 52 from what the peer saw. 69 of the 88 rest on the held-data deployment or the disconnect flow (what the
client holds, when it disposes, what it reports: the C-, O- and P-series records, CL-20 to CL-31, CL-6 and the 7.16 to
7.24 rules); 13 on the client's stored copy (CL-5, CL-10, CL-15, 4.4, 8.17); 6 on ids the client says it read. These move to peer-observed when the contract gives a slot that reads
what a client holds (`heldDataDeployment` / `appHeld` in the suite's own types), and the contract's round 2 settles
that such a read is `judged:maker` and never counts toward a pass. A pass about held data then needs an observation the suite
makes itself: a page capture of what the application shows (the contract's `app-show` task), or the suite's peer
being asked, after the disposal deadline, for the data the client should have deleted (the peer's own log). The
measurement that draws the line is in `src/targets/self-test-client-measure.ts`: a case is `own` when, run alone, it
reads a member of the client under test that reports on itself (`self-test-client-readback.ts`) or its own results cite
the client's deployment. Cases that read the `ok` or `status` of an action result still count as peer; a case that reads
`recordIds` counts as own, conservatively.

## What is here

| Piece | Where | What it is |
|---|---|---|
| Reference client, in process | `src/targets/self-test-client.ts` | The held-data stand-in's client behind the target interface. `--target self-test-client` (a module target works without registration). |
| Broken twin | `src/targets/self-test-client-faults.ts` | The same client with named departures switched on, one switch at a time. |
| Reference client, as a product | `src/targets/reference-client/` | A launcher and a small HTTP app, written to adapter contract round 2 (`pdpp-conformance-controls/2`, `627742a825`). Its files: `targets/self-test-client.declaration.json`, `targets/self-test-client.parameters.json`, and `targets/self-test-client-faulty.parameters.json` for the twin. |
| Result for every client record | `targets/self-test-client.results.tsv`, `src/targets/self-test-client-results.ts` | One row per client record, in one bucket. |
| Why no case decides a statement-only record | `src/targets/self-test-client-statements.ts` | One reason per record. |
| What the tables are measured from | `src/targets/self-test-client-measure.ts`, `self-test-client-readback.ts`, `self-test-client-verify.ts` | Clean run, per-case reads, live fault checks, the digest. |
| Fault table | `targets/self-test-client.faults.tsv`, `targets/self-test-client.fault-coverage.tsv`, `targets/self-test-client.tables.json` | For each seeded defect, the duty it breaks (chosen by hand) and every record it turns to a fail; for each passing record, the on-duty defects that fail it; the digest of both with what they came from. |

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

| Run | Where | Time | What it does |
|---|---|---|---|
| Default (`test/self-test-client-*.test.ts`) | any desktop | results about 70 seconds, fault table about 17 seconds, on a loaded desktop | One clean assessment. For every on-duty row, a group run of only the cases that decide the records it names: if a record no longer fails, the test fails. Re-measures which cases read the client's own account. Recomputes the coverage table from the fault table. Checks a digest of both tables and of what they were computed from (the defect list, every case that decides a client record, the clean verdicts, and the three files that give a defect its behaviour). Recomputes `results.tsv` and compares. |
| Long (`test/long/self-test-client-tables.long.ts`) | a CI lane, not a desktop | about 25 minutes | Every defect, one full assessment each. The only code allowed to rewrite the four table files (`PDPP_CLIENT_TABLES_WRITE=1`); without that flag it fails on any difference. |

It must run in a CI lane: it starts the suite's peers 135 times, one after another. Run it when the default test fails
on the digest, and commit its output. Not covered by the default run: that a defect's other effects (the records it
leaves unrun, a record it newly fails) are unchanged. Only the long run sees them.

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

135 seeded defects, each run alone. Three further switches (`lifecycle-names-two-grants`, `sends-unauthenticated-report`,
`wrong-reader`) were added by editing existing stand-in files this work does not own, do nothing, and are not counted.

Each row names the duty the defect breaks, written by hand per defect (`FAULT_DUTIES`), and says what kind it is:

| Kind | Defects | Rule |
|---|---|---|
| on-duty | 108 | No record that passed is left unrun, at least one record fails, and the duty named is among them. Only these count toward a pass. 32 fail exactly one record, 57 fail two or three, 19 fail more than three. |
| breaks-upstream | 24 | Some record that passed is neither pass nor fail under the defect (its case could not run). What it fails is not credited to its duty: a client that breaks the case it stands on is not shown to fail the duty. `block-owner-return` and `branch-on-warning-message` fail nothing. |
| no-effect | 3 | No verdict changes: `client-defaults-invalid-retention`, `omit-erasure-completion-report`, `record-replay-delivery-against-original`. |

A SHOULD that fails shows as a `should-departure` warning; the table reads it as a failure. That is why
`omit-receipt-report` and `omit-completion-report` fail 7-1648-0 and are on-duty. A client that never reports fails the
report duty where a case can see the absence by a deadline the suite controls (these two); where it cannot, the record
has no fault and is not-yet-tested.

On the strict reading 140 of the 174 passing records have an on-duty fault. Counting the 24 breaks-upstream defects too,
170 would; the 30 that differ are not credited.

## What the review found, and what became of it

| Finding | Status |
|---|---|
| P1-1 own-account passes counted as client passes | Fixed: two buckets, never added. Headline is peer-pass only. The 88 name the slot that would move them. |
| P1-2 synthetic lifecycle trace | Fixed: one issuer session, ids and method from the issuer's own state and log; no merging, rewriting or recomputing. 7.21-3, 7.21-4 and 7.21-7 are not-yet-tested as a result. |
| P1-3 default test does not verify tables | Fixed: live group run of every on-duty row, tables recomputed, digest of both tables and their inputs; the long run is the only writer. Not fixed: the long run does not run on this desktop, and no CI workflow is added here (a shared file). |
| P1-4 omission evades failure | Fixed as described above; defects that leave records unrun are breaks-upstream. |
| P1-5 hollow governing duty | Fixed: the test runs the named case alone under a defect and requires it to fail a governing record. Five permissions moved to not-yet-tested. |
| P2-6 duty is alphabetical; no-op switches counted | Fixed: duty chosen per defect, checked to be among the records an on-duty defect fails; three no-ops dropped. |
| P2-7 assertions that cannot fail | Fixed: removed the bucket-sum, `basis.length > 20` and duty-vs-`dutyOf` assertions; the product schema test reads vendored schemas, fails if one is missing, checks every file, and a second test shows a broken file is refused. |
| P2-8 statement-only boilerplate | Fixed: one reason per record, the test requires them distinct. Whether a case could in principle decide one is still a judgement the reader can dispute. |
| P2-9 out-of-role rows | Re-decided per row, above. |
| P2-10/11 product form | See below. |
| P3 | Fixed: headline table; the 5 `error` and 15 `uncovered` verdicts named. |

## What the product form proves, and what it does not

`test/self-test-client-product.test.ts` drives the product through `parameters.json` only, with the smallest runner
(`test/fixtures/contract-product-driver.ts`). It proves:

- the three files validate against the contract's schemas (vendored in `test/fixtures/contract-schemas/`, round 2);
- `up` runs in the foreground, writes `$PDPP_ENV_FILE`, and the runner stops it with SIGTERM to its group; there is no
  `env` verb;
- the conforming product reports one grant, authenticated as the confidential client, to the issuer that delivered it,
  read from the issuer's own log; the twin (`--faults report-completed`) sends `completed`, and the same log shows it;
- `appRead` returns the record the resource peer served; a stream the grant does not name is refused; `appLifecycleReport`
  is a contract route now.

It does not prove: that any case runs through the routes (the suite has no contract runner yet; the 278-record result and
the fault table come from the in-process client); that the app shows a user anything (its `appRead` output is
`judged:maker` and counts toward no pass, and the app has no page for an `app-show` capture); that disconnect revoked a
grant at the peer (the 404 afterwards is the app's own state); behaviour of a client that registers as public.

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
| Cases that read `appRead` / `appHeld` output move to a capture or the peer's log | Not done: they are in the 88 and the 52 as measured; the contract says that output counts toward no pass. |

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
