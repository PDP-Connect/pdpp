# Reference targets for the publisher and collection-runtime roles

PDPP Core v0.1.0 puts duties on people who are not a server or a client app: whoever publishes a processing or evidence
profile, whoever publishes a conformance report, whoever runs a collection runtime, and the registry and specification
publishers. A person assessing one of them supplies what it published. This page says what the suite holds for that: for
each role, a reference that follows the rules, broken twins that each break one rule, and the result for every record.

Nothing here is proven by a product run. The proof is the test files named below, each run alone, the type check, and each
twin run on every test run (every reference is a few milliseconds of in-process work; the ingest reference is a loopback
HTTP server that lives for one run).

## What each kind of pass proves

The headline number mixes passes of different strength. Each kind is named here and in the `forms` and `checks` columns of
the results table, so no one reads one count as one strength.

| Kind | Records | A pass shows | A pass does not show |
|---|---|---|---|
| Observed HTTP | 4.2-2a, 4.2-2b | The suite made the exchanges itself against a reference ingest and decided from the status and body each returned. The key, the data and the number of equal retries are random on every run, so a server cannot answer from a remembered sequence. The conflict body must name the key, the stored value must be unchanged after the differing write, equal writes must still be accepted after the conflict (any 2xx, the same rule the baseline writes follow; Core and the form declare no success status), and the owner duty is credited only after a decided write. A form that could not make the check fail (a conflict status of 200 or 404, a blank code, a read route without exactly one place for the key, a write path equal to the read path, an owner path with a place for the key) is refused before any write. A read-back that is not a 200 is no baseline: the findings stay incomplete. Twins flip one observable (status, body, key in the body, stored value, owner view, a server right only for the old fixed probe). | That a product's ingest does. Core defines no ingest wire form ("profile-defined"), so the form of a conflict (status 409, body `error: "conflict"` naming the key, an owner conflict list, a read route) is the suite's own reference profile, supplied to the check as a parameter. A server that recognises the suite by its address or request headers is not detected. |
| Executable fixture | 4.7-5, 4.7-6, 4.7-7, 4.7-34, 4.7-30a to 4.7-30d, 4.7-30h; 6.8-9, 6.8-10, 6.8-12a | The check tells a conforming in-process procedure from twins that depart in one behaviour, by calling the procedure and reading what it returns. 6.8-9 asks the verifier about a credential whose own deadline is far past the cap, just after the REGISTERED bound and again just after the one-hour cap, with the issuance instant and the binding chosen anew each run; the registered number alone decides nothing. 4.7-30h reads a verifier that threw, or answered nothing, as incomplete, never as a refusal. | That a product's procedure behaves so. The reference and its twins are written by the suite. |
| Document consistency | 4.6-1a, 4.6-2, 4.6-5a, 4.6-9a; HD-report-1, IR-report-1 | The check tells a document from mutated copies, by comparing it with itself (key against data) or with a recomputed taxonomy. Every record is held to every rule that needs no declaration (a string key, a non-empty key, a known op, a delete that names its key), whether or not its stream is declared; a stream declared twice, or with a primary key that holds a number or a blank, leaves its records unplaced, which fails 4.6-9a. | That the document came from a running runtime or a real run. A record with no `op` is read as an upsert (Core's default). Two records with the same key and different data are not decided by these four rules. |
| Report verdicts | HD-report-2, IR-report-2, HD-report-3, HD-test-1, HD-test-2, C7-2, O9a-1, C2-2, C2-3, C8-4, C8-5 | A report claims no more than its own evidence. One check, `evidenceBreak` in `report-verdicts.ts`, holds a pass and a not-applicable to the same things: every evidence role is a role the report claims; every claimed role the assertion binds has evidence (its Section 9 procedure's roles, or the role of its registered case); every outcome is the one the claim needs (tested, or not-applicable); the assertion's kind is one of the form's two kinds and equals the case observation's kind; and a case result exists and agrees (a Section 9 procedure has none). `passBreak` adds what only a pass needs (no open reason, a complete deployment where observed); `notApplicableBreak` adds what only a not-applicable needs (the condition and the sourced absence). A wrong-typed member, a verdict or kind outside the form's vocabulary, a case, assertion or scenario id that appears twice, and `reasons` that is not a list are each a defect of the report's form and fail every rule that reads the report's rows; a scope with no passing row is incomplete, never a pass. A not-applicable names a condition from the suite's own tables (see below), carries source and observation evidence, and has a case result or role evidence that agrees. An observed pass records what Core C2 and C8 ask. | That the run behind the report happened. The assessor's claimed roles are an input the runner supplies (`REFERENCE_REPORT_ROLES`), as the assessment plan does; a twin whose report narrows the roles shows the check reads them (`report-drops-a-claimed-role`). |

None of them proves a product conforms. A pass credits the check, and the twin that fails it shows the check can fail.

Model: the OpenID Foundation conformance suite, Jakarta CDI TCK, Matrix Complement, Kubernetes conformance and ISO 9646
(departures at the end). The client role has the same form: `docs/client-reference-target.md`.

## The count, from the catalogue

72 records in six roles (1,631 in the catalogue: authorization server 792, resource server 460, client 278).

| Role | Records | Methods |
|---|---|---|
| profile-publisher | 38 | passive 15, signed statement 23 |
| conformance-report-publisher | 17 | passive 17 |
| collection-runtime | 9 | passive 5, isolated control 2, signed statement 2 |
| specification-publisher | 4 | signed statement 4 |
| registry-maintainer | 3 | signed statement 2, passive 1 |
| declaration-publisher | 1 | signed statement 1 |

The catalogue also holds 29 `source-declaration` records. The plan does not count them: the source-connector work owns that
role, and head already has 23 cases, 5 statement slots and 1 optional record for it. They are not in these tables.

What decided each of the 72 on head, before this work (assessment plan with every role claimed and every artifact
supplied): 2 cases (4.2-2a, 4.2-2b), 32 statement slots, 3 optional, 35 gaps. Gaps: runtime 4, profile 13, registry 1,
report 17.

## What is here

| Piece | Where |
|---|---|
| Runtime reference with nineteen fault switches (output and ingest), and a loopback HTTP ingest | `src/publisher/reference-runtime.ts` |
| Reference documents and twins (runtime output, registry entry, full and shareable reports, profile observation files), executable evidence and processing profiles with weakened twins | `src/publisher/reference.ts`, `src/publisher/procedure-reference.ts` |
| The checks that read them | `src/publisher/runtime-records.ts`, `runtime-ingest.ts`, `evidence-profile.ts`, `processing-profile.ts`, `registry-entry.ts`, `report-verdicts.ts`, `report-scope.ts` (and the suite's `src/profile-publisher.ts` and `src/report/classification.ts`). The suite's resources-family case for 4.2-2a and 4.2-2b is not used: it decided from booleans the reference set itself, over exchanges the reference made up (a review found that) |
| The runner that puts every reference through its checks | `src/publisher/run.ts` |
| The bucket classifier | `src/publisher/records.ts` |
| The fault table | `src/publisher/fault-table.ts`, `scripts/publisher-tables.ts` |
| Tables | `targets/publisher-reference.results.tsv`, `.faults.tsv`, `.fault-coverage.tsv` |
| Tests | `test/publisher-reference-results.test.ts`, `test/publisher-partial-input.test.ts` |

Regenerate the tables with `node --import tsx scripts/publisher-tables.ts`. It refuses to write when a twin fails a
different set of records than it declares.

## The buckets

A record is in exactly one bucket. `classifyPublisherRecords` throws on a record in none, on a verdict beside a
disposition, and on a disposition for a record that is not one of these roles.

| Bucket | Meaning | Records |
|---|---|---|
| `tested-pass` | A check decides the record, no conforming form fails it, every form a publisher may publish passes it, and at least one twin fails it. The `forms` column shows each form. | 24 |
| `tested-fail` | A check decides the record and the conforming reference fails it. | 0 |
| `statement-only` | The catalogue's method is a signed statement, no check decides it, and nothing shows a check could (`why_open` is `cannot-be-decided`). The basis is the suite's own text for why no artifact shows the duty (`src/source/family-statements.ts`). A MAY with a signed-statement method is here too (6.R1112-4, 8.L2016c, 8.L2498a), as 7.13-1 is for the client. | 19 |
| `out-of-role` | A permission: no duty to test. The row names every duty it triggers, and a twin that fails one when a twin can. 4.6-1b is bounded by 4.6-1a (a twin fails it). 4.6-14 triggers 4.6-13, 4.6-12 (resource server) and 4.6-9a; 4.7-32 triggers 4.7-5, 4.7-6, 4.7-7, 4.7-34, 4.7-8a and 4.7-8b (resource server) and 4.7-9 (client). No twin defines a partial update or composes a binding, so no twin fails those two. | 3 |
| `not-yet-tested` | The rule binds the reference and no observation decides it yet, or a pass is not credited. The row names what is missing, and `why_open` says which: `form-not-chosen` (a check could decide it once a form exists), `deployment-provenance-missing`, `no-fault`, or `form-incomplete` (it passes on the full report and the shareable form omits the evidence the rule reads). | 26 |

**tested-pass (24).** Runtime: 4.2-2a, 4.2-2b, 4.6-1a, 4.6-2, 4.6-5a, 4.6-9a. Evidence profile: 4.7-5, 4.7-6, 4.7-7,
4.7-34, 4.7-30a, 4.7-30b, 4.7-30c, 4.7-30d, 4.7-30h. Processing profile: 6.8-9, 6.8-10, 6.8-12a. Report: HD-report-1,
HD-report-2, IR-report-1, IR-report-2, HD-test-1, C7-2. Every form passes and a twin fails it.

Seven report records (HD-report-3, HD-test-2, O9a-1, C2-2, C2-3, C8-4, C8-5) pass on the full report and read
**incomplete on the shareable report**, because that form is defined without the deployment and applicability evidence
they read. The earlier headline counted them as tested (31). A record is now credited only when every form a publisher
may publish passes, so they are in `not-yet-tested` with `why_open` = `form-incomplete` (26 = 19 + 7), and the basis names
the form. A twin for each still shows the full-form check can fail. They become tested when the shareable report carries
that evidence or Core says the full report is the only form that decides them.

**not-yet-tested (26).** The seven `form-incomplete` records above, and:

| Record | `why_open` | Missing |
|---|---|---|
| 7.3-11, 7.8-2, 8.17-2 | deployment-provenance-missing | The check tells the conforming observation file from the twin, and the twin fails. The conforming file is synthetic, and `inspectProfilePublisherEvidence` caps a synthetic file at incomplete. Needs a reference companion binding served by a running deployment, so the file carries deployment provenance. |
| C7-6 | form-not-chosen | A check reads cessation from a registry-entry document the suite invented (Core defines no entry; the digest is bound to no profile document). Its pass shows the check discriminates that form, so the record is not credited. Needs an entry form Core defines. |
| 4.6-13 | form-not-chosen | Core 412: "Core defines no partial-update syntax." Needs a profile that defines one and an append-only record it tries to change. |
| 4.7-30e, 4.7-30f | form-not-chosen | A typed answer in the executable evidence profile, checked by issuing items and reading them the way `ownerReads` is checked, would decide these. Not built. |
| 4.7-30g | form-not-chosen | The verification procedure takes no time input, so expiry and revocation need a form Core does not define. |
| 6.7-5, 8.3-20 | form-not-chosen | Whether a profile-defined class or kind is an absolute URI, and whether two profiles' collide, are decidable from a supplied list. The profile form carries none. That the publisher controls the URI stays a statement. |
| 6.8-5 | form-not-chosen | A before and after pair of registry entries in a form Core defines. |
| 6.8-11 | form-not-chosen | An executable profile form that takes an erasure state and issues. The verifier form has no erasure input. |
| 6.8-13, 7.0-3, 7.0-3b | form-not-chosen | A profile's recipient list, and a companion binding's resolved-detail definition, read from the definitions. The suite takes none. |
| C7-5 | form-not-chosen | Where the test reads a bound from shows in a trace of the tool, not in a report. |
| C2-7, C7-1, HD-test-3 | cannot-be-decided | They state how the test tool runs. A published report does not show it, and no interface observes a tool's procedure. |

**statement-only (19).** 6.8-6, 6.8-7, 6.8-8, 6.8-14 to 6.8-18, 6.16-7, 6.R1112-4, 8.6-2, 8.17-22, 8.17-23, 8.L2016c,
8.L2498a, 5.5-4, S10-credential-handling-1, S10-connector-trust-1, S11-auditability-and-transparency-boundary-2.

## The fault table

117 twins, each run alone. Each declares the records it breaks; `faultMismatches` is empty, so each fails exactly that set.
50 fail exactly one record, 67 fail more than one, 0 fail none. A check decides several records from one document (the
runtime envelope check reads one document for four rules), so some twins fail a second rule they cannot avoid breaking:
a key that is a number breaks 4.6-2, and as a consequence 4.6-5a and 4.6-9a. The table records the exact set, and
`test/publisher-reference-results.test.ts` fails when a twin fails one record more or fewer than it declares.

The full list is `targets/publisher-reference.faults.tsv`; the records each twin fails are in
`targets/publisher-reference.fault-coverage.tsv`.

## Integrator note: the signed statement list

Three records on the suite's signed statement list (`SOURCE_SIGNED_STATEMENT_DUTIES`, `src/source/family-statements.ts`)
are now decided by a check on a supplied processing profile: **6.8-9, 6.8-10, 6.8-12a**. Removing them changes the signed
statement digest, so the change needs one re-sign. It should land in the same batch as WP12. The branch does not change
the list; the removal is in the registration patch. `test/source-artifacts-family.test.ts` and the statement-answers test
read the list and must change with it.

6.8-9 stays in this removal: the check now asks the verifier about a credential whose own deadline is past the cap, so
the registered number alone decides nothing, and two twins (a registration over the cap, a verifier that ignores its
registered bound) fail it.

7.3-11, 7.8-2 and 8.17-2 stay on the list: the check discriminates, but the reference cannot show a pass without
deployment provenance. A product that supplies observations from its own deployment passes them without the statement.
6.7-5, 6.8-5, 6.8-11, 6.8-13, 7.0-3, 7.0-3b and 8.3-20 also stay on it: no check decides them yet (`form-not-chosen`).

## What each remaining "partly" does not prove

| Record(s) | Passes on | Does not prove |
|---|---|---|
| HD-report-3, HD-test-2, O9a-1, C2-2, C2-3, C8-4, C8-5 | The full report only | That a report a publisher may share (the shareable form) carries or passes the same evidence. They are open until it does. |
| 4.2-2a, 4.2-2b | Suite-written reference ingest, over a random probe | That a product's ingest conforms; that the conflict form is Core's (it is the suite's reference profile). 4.2-2b is a SHOULD and is credited only after a write the ingest decided. A stored value that changed after a reported conflict fails 4.2-2a (an append-only record keeps its first value); the suite reads this from the first write's read-back, so a form with no read route stays incomplete. |
| 4.6-1a, 4.6-2, 4.6-5a, 4.6-9a | A document | That a runtime produced it. Same key, different data across two records is not decided. A missing `op` is an upsert. A key passes 4.6-5a only when one is present that normalization could change. |
| 4.7-5 to 4.7-34, 4.7-30a to d, h | Suite-written executable profile | That a product's profile behaves so. 4.7-30h credits a "no" only when an owner item was refused or never issued, not when the verifier failed. |
| 6.8-9, 6.8-10, 6.8-12a | Suite-written verifier | That a product's verifier ends authority; 6.8-9 is held to the registered bound and the cap, with random constants, and not to a verifier that recognises the suite another way. |
| HD-report-1, IR-report-1, HD-report-2, IR-report-2, HD-test-1, C7-2 | The reference report | That the run happened. HD-test-1 takes its expected cases from the suite's own registered cases for the claimed roles, never from the report's case lists, so a report that drops a case with its row fails (twin `case-dropped-with-its-row`). Role evidence rows carry only a role and an outcome in the report's form, so "evidence of the pass" is checked against the suite's own tables (next section): the assertion is one the suite defines, its evidence names only roles the report claims and the assertion binds, each claimed role it binds is covered, the case result is present with the table's kind, and for a full report the deployment is complete. That evidence for a role is genuine, rather than written down, is not shown. C7-2 and O9a-1 are prohibitions on a claim: they hold when the report claims nothing, so a report that makes no claim passes them. |

### Not-applicable conditions in a report

A not-applicable is never accepted from the report's own words. For a case result it must name a condition that exists in
Core for that record, taken from the suite's tables, and carry evidence rows with a source and an observation
(`inapplicabilityProblem`, `src/requirements/declared-outcomes.ts`). The suite's table of which record excuses which
scenario is mine (`SCENARIO_CONDITION_RECORD` in `report-verdicts.ts`): scenario O9 is excused by O9a-1's Core trigger
("Not applicable until a supported registered profile can supply valid processing authority"), scenario C7 by C7-2's.
A scenario with a record of its own (O9, O9a, C7) is excused only by that record's condition, and the scenario is the one the
assertion's own id names in the suite's tables, not the container the report put it in: a row filed under another scenario
is a form defect that fails every rule. The generic HD-test-2 condition ("An unsupported optional capability") is accepted
only for a scenario with no record of its own, so it cannot be copied onto a record it does not belong to. The suite's tables do not
map a case to the Core records it decides (a case id names a client requirement, not a record), so the condition is bound
to the scenario, not to the individual record; a scenario other than O9, O9a and C7 therefore cannot show which of its records
the generic condition excuses. Source and observation are any non-blank text (nothing in the suite's tables names them). For a Section 9
procedure the condition is the suite's own procedure condition (`section9ProcedureById`), not a catalogue record, the
absence needs a source, and the detail must be the suite's own step text with that source named in it; in the shareable form
the source is a digest, so it is incomplete there.

### Every value the checks take from a submitted report or form

The same defect has now been found four times: a check exists, but one input to it was believed from the report. This table
lists every value `report-verdicts.ts` (RV) and `runtime-ingest.ts` (RI) read from the submitted document or form, what the
suite's own tables say it must be, and where that is enforced. "Not enforced" rows are stated and kept short. Each
enforced row is held by at least one twin in the fault table (report) or one unit test (form); a twin was run against the
round-4 checker (`c8515de5df`) and passes there.

What happens to an assertion the tables do not name: it is never credited. A pass or a not-applicable on it fails
(`...-names-an-assertion-the-suite-does-not-define`, RV:247). Its other verdicts (fail, pending, uncovered) are carried and
count toward no rule. The tables are `SECTION_9_SCENARIOS` (procedures: scenario, kind, roles, condition) and `ALL_CASES` (a
registered case: its observation kind) with `caseRole`; a registered case with no single Core role is not an assertion the
suite emits (`buildSection9ScenarioEvidence`), and none of the 140 assertions of the reference report is unnamed.

**Report (`report.json`)**

| Value from the report | What the suite's tables say it must be | Enforced at |
|---|---|---|
| `disclosure` | absent (full) or `"shareable"` | RV:155 |
| `target.roles` members | each a Core role; none the run did not claim, when the run's roles are supplied | RV:160, RV:162 (without run roles supplied: not enforced; HD-test-1 and the scope findings are then incomplete) |
| `section9Scenarios[].id` | one of `SECTION_9_SCENARIOS`; once | RV:174, RV:170 |
| Container scenario of an assertion | the scenario its own id names (procedure prefix, case id, or the scenario's own summary row) | RV:184. Every rule that keys on a scenario (C7-2, O9a-1, the excusing record, C2 and C8 content) reads the container, which is equal to the id-derived scenario whenever no form defect exists, and a defect fails every rule (RV:605) |
| Assertion `id` | non-blank; once; defined by the tables to be credited | RV:200, RV:178, RV:247 |
| `verdict` | in the form's vocabulary | RV:203 |
| `kind` | the table's kind: a procedure's kind, a registered case's observation kind; and in the form's vocabulary | RV:206, RV:276 |
| `reasons` | a list; empty for a pass | RV:209, RV:311 |
| `evidenceByRole` members | a Core role, an outcome in the vocabulary; each role once | RV:223, RV:257 |
| Evidence roles | claimed by the report and bound by the assertion (procedure scope, case role) | RV:254, RV:260 |
| Claimed roles an assertion binds | at least one (a claim on an assertion of roles the report does not hold is out of role: never credited); each covered | RV:264, RV:269 |
| Evidence outcomes | `tested` for a pass, `not-applicable` for a not-applicable | RV:273 |
| Case result for an assertion | present, same outcome; a review procedure has none | RV:279, RV:283; ids twice: RV:148 |
| Case observation `kind` | equals the assertion `kind` | RV:286 |
| A procedure reported as `pass` | never: a review is decided by a recorded review and the suite's own reading is fail, pending or not-applicable (`procedureReading`) | RV:304 |
| A processing-profile procedure reported as `pass` | never (the table's condition names a registered profile) | RV:300. The check reads the table's condition, not the report's `applicableWhen` |
| Assertion `observation` (full form) | the case result's observation, member for member | RV:315 |
| Assertion `observation` (shareable form) | absent; the form omits it | RV:315 |
| `observation.deployment` of an adapter-observed pass (full form) | present and complete (adapter, operation surfaces, storage surfaces, none unverified) | RV:321, RV:324. Its contents are free text; only presence and completeness are held (Core 2658) |
| `observation.deployment` content for C2, C8 and failure domains | what Core 2678 and 2683 list | `report-scope.ts` `DEPLOYMENT_CONTENT`, RV:454 (HD-report-3), RV:499 |
| Case-result `applicability.condition` (not-applicable case) | the Core trigger of the scenario's excusing record | RV:339, RV:361 (`inapplicabilityProblem`) |
| Case-result `applicability.evidence` | source and observation present | RV:373. Free text; nothing in the tables names it, so only presence is held. Not enforced beyond that |
| Procedure `applicableWhen` | equals the table's procedure condition | RV:383 |
| Procedure `sourcedAbsence.source` and `detail` | source present; the detail is the suite's own step text naming it | RV:393, RV:396. The source string itself is free text and is not compared with anything: not enforced beyond naming it |
| Case row `sourcedAbsence` | absent | RV:375 |
| `claimedRoles` argument | the run's own roles (an input from the assessor, not from the report) | RV:162 (report may not claim more); scope findings in `report-scope.ts` (report may not claim fewer) |

**Ingest form (`IngestConflictForm`)**

| Value from the form | What it must be | Enforced at |
|---|---|---|
| `conflictStatus` | an integer client-error status that is not one that says nothing about a conflict | RI:62, RI:65 |
| `conflictCode`, member names | non-blank; member names are plain names | RI:68, RI:72 |
| `writePath`, `readPath`, `ownerPath` | a plain absolute path of the declared origin: not `//host`, no scheme, no backslash, no query or fragment, valid percent-encoding, no empty or dot segment | RI:110 |
| The place for the key | `{key}` once, as a whole segment, in the read path only; no other brace anywhere | RI:110 |
| Three paths | pairwise different after percent-decoding and dropping a trailing slash | RI:92, RI:140 |
| Where each request goes | the base origin the check was pointed at; a redirect is not followed | RI:156, RI:161 |
| Server replies | not from the form: decided from exchanges the check made; a read-back must be a 200 holding the first data | RI:245 |

Declined, with the reason. A multi-role clause case: none exists among the registered Section 9 cases, and the suite emits no
assertion for one, so it falls under "an assertion the tables do not name" and is never credited; binding it to the clause's
role set would credit a row the suite cannot produce. Free text (`detail` on a case, evidence `source` and `observation`,
`sourcedAbsence.source`): no table holds a value to compare it with, so presence is the most a check can hold.

### Probes that must stop, never pass

A probe that cannot decide reads incomplete. These are asserted by unit tests (`test/publisher-partial-input.test.ts`),
because a twin that reads incomplete cannot be a fault-table twin (the table counts fails): an owner view that lists every
write; a server that answers a fixed call number as a conflict; a differing write answered 404 while the owner's view
gains the key; a read-back answered 404 with the data in its body; an unreachable ingest; an invalid supplied conflict form; a 4.7-30h verifier that throws; a 6.8-9 verifier
that refuses every credential at issuance; a report scope with no passing row.

## What the contract lacks

Against `conf/av-wp1-contract-1214` (`docs/adapter-contract.md`, both schemas).

1. **Roles.** `declaration.roles` is `authorization-server`, `resource-server`, `client`. None of the six roles here can be
   declared, so a publisher cannot state which role it claims.
2. **Document kinds.** `parameters.subjects[].kind` is `source-declaration`, `profile` or `client-metadata`. There is no
   kind for a runtime's output, a registry entry, a conformance report (full or shareable), an assessment, an executable
   evidence or processing profile, or a profile observation file. Each needs a name and a form Core defines.
3. **No slot runs a collection runtime.** `deployment` starts a server. A runtime emits RECORD envelopes from declared
   streams; no slot starts it with a declaration, captures its output, or writes to its ingest. 4.2-2a and 4.2-2b need a
   write route and a read of the owner's view, and the profile's own conflict form (Core defines none); the route list is
   closed and has neither.
4. **No slot supplies executable procedures.** An evidence or processing profile is code the suite runs (attest, verify,
   acquire, cease). The contract has `command` for client drivers only, with no stdin and stdout form for a profile.
5. **No way to bind a document to its subject.** The observation check reads `subject.id` and `subject.version` and does
   not tie them to the declaration; nothing in the declaration names the published documents' subject or the inventory a
   profile's `featureInventorySha256` points at.
6. **Deployment provenance for a publisher.** The three profile observation records need a companion binding run by a
   deployment, observed by the suite. `instance.kind: none` has no deployment, so every observation file a publisher
   supplies is the publisher's own word.
7. **A reference assessment form is not bound.** The `assessment-3` schema exists on that branch. This work reads no
   published assessment (see below).

## What is not here, and why

- **No published assessment.** The 12-12 attempt read the `assessment.json` form and its review found three defects:
  absence evidence credited to the wrong record, IR-report-2 passing on pending rows, and a partly supplied clause read as
  a suite error. The assessment reader is dropped. A published assessment now throws `InvalidPublisherDocument`, which the
  runner turns into an incomplete result that names the form. Reading it needs the schema's per-record observation
  binding, which the next package owns.
- **Subject binding and independent inventory provenance** (point 5 above) are not implemented. A test records the gap:
  a profile observation file with its subject removed still credits its per-finding passes and stays incomplete at file
  level (`test/publisher-partial-input.test.ts`, "KNOWN GAP"). No bucket depends on it.
- **Partly supplied input.** An unreadable document, an empty object, a document missing a part, and a claim of not
  applicable all read incomplete, never as a suite error. A rule the supplied part already breaks fails. A claim of not
  applicable is never decided from the file that makes it.

## Departures from the leaders

| Leader | What we did | Why |
|---|---|---|
| OpenID Foundation suite: a test module runs against a live provider | The checks read documents and run in-process stand-ins; no product launcher | These roles publish artifacts, and the contract has no slot that starts them (see above). |
| Jakarta CDI TCK: one negative test per rule | A twin breaks one rule, and a check that decides several records from one document fails each of them | The Core text states duties that share evidence; the table records the exact set per twin. |
| Matrix Complement: tests run against a real server image | The runtime ingest is a loopback HTTP server the check writes to and reads from, with a random key and data on each run; the conflict form is the suite's reference profile, passed to the check and validated before use | Nothing runs a product runtime yet (contract gap 3), and Core defines no ingest wire form. |
| Kubernetes conformance: every test maps to a spec statement | Every record maps to a bucket; a record with no deciding check is listed with what is missing | A suite that hides what it cannot test overstates its coverage. |
| ISO 9646 PICS/PIXIT: a static review of the declared items | A signed-statement record is `statement-only` with the suite's reason, even when its level is MAY | It follows the client precedent (7.13-1). |

## What the next package needs

1. A reference companion binding with deployment-provenance observations (7.3-11, 7.8-2, 8.17-2).
2. A form Core defines for a profile's partial-update instruction, canonical field list and holder binding (4.6-13, 4.7-30e
   to 4.7-30g), a registry entry (C7-6, 6.8-5), a profile's class and kind lists (6.7-5, 8.3-20), an issuer with an erasure
   input (6.8-11) and a companion binding definition (7.0-3), or a decision that those stay maintainers' rows.
3. An observed test procedure for a report publisher's tool (C2-7, C7-1, C7-5, HD-test-3).
4. The assessment-3 reader, with each of the three 12-12 defects as a failing test first.
5. The contract changes above (roles, document kinds, a runtime slot, executable procedure form, subject binding).
