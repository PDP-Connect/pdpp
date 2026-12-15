# Reference targets for the publisher and collection-runtime roles

PDPP Core v0.1.0 puts duties on people who are not a server or a client app: whoever publishes a processing or evidence
profile, whoever publishes a conformance report, whoever runs a collection runtime, and the registry and specification
publishers. A person assessing one of them supplies what it published. This page says what the suite holds for that: for
each role, a reference that follows the rules, broken twins that each break one rule, and the result for every record.

Nothing here is proven by a product run. The proof is the test files named below, each run alone, the type check, and each
twin run on every test run (every reference is a few milliseconds of in-process work).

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

The catalogue also holds 29 `source-declaration` records. The plan does not count them: the data-connectors work owns that
role, and head already has 23 cases, 5 statement slots and 1 optional record for it. They are not in these tables.

What decided each of the 72 on head, before this work (assessment plan with every role claimed and every artifact
supplied): 2 cases (4.2-2a, 4.2-2b), 32 statement slots, 3 optional, 35 gaps. Gaps: runtime 4, profile 13, registry 1,
report 17.

## What is here

| Piece | Where |
|---|---|
| Runtime reference with seven fault switches (output and ingest) | `src/publisher/reference-runtime.ts` |
| Reference documents and twins (runtime output, registry entry, full and shareable reports, profile observation files), executable evidence and processing profiles with weakened twins | `src/publisher/reference.ts`, `src/publisher/procedure-reference.ts` |
| The checks that read them | `src/publisher/runtime-records.ts`, `evidence-profile.ts`, `processing-profile.ts`, `registry-entry.ts`, `report-verdicts.ts`, `report-scope.ts` (and the suite's `src/profile-publisher.ts`, `src/report/classification.ts`, and the resources-family case 4.2-2a/4.2-2b) |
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
| `tested-pass` | A check decides the record, the conforming reference passes it, and at least one twin fails it. | 32 |
| `tested-fail` | A check decides the record and the conforming reference fails it. | 0 |
| `statement-only` | The catalogue's method is a signed statement and no check decides it. The basis is the suite's own text for why no artifact shows the duty (`src/source/family-statements.ts`). A MAY with a signed-statement method is here too (6.R1112-4, 8.L2016c, 8.L2498a), as 7.13-1 is for the client. | 26 |
| `out-of-role` | A permission: no duty to test. The row names the duty that governs it and a twin that fails that duty (4.6-1b, 4.7-32). 4.6-14 names 4.6-13, which is not yet tested, so no twin fails the bound yet. | 3 |
| `not-yet-tested` | The rule binds the reference and no observation decides it yet. The row names what is missing. | 11 |

**tested-pass (32).** Runtime: 4.2-2a, 4.2-2b, 4.6-1a, 4.6-2, 4.6-5a, 4.6-9a. Evidence profile: 4.7-5, 4.7-6, 4.7-7,
4.7-34, 4.7-30a, 4.7-30b, 4.7-30c, 4.7-30d, 4.7-30h. Processing profile: 6.8-9, 6.8-10, 6.8-12a. Registry: C7-6. Report:
HD-report-1, HD-report-2, HD-report-3, IR-report-1, IR-report-2, HD-test-1, HD-test-2, C7-2, O9a-1, C2-2, C2-3, C8-4, C8-5.

**not-yet-tested (11).**

| Record | Missing |
|---|---|
| 7.3-11, 7.8-2, 8.17-2 | The check tells the conforming observation file from the twin, and the twin fails. The conforming file is synthetic, and `inspectProfilePublisherEvidence` caps a synthetic file at incomplete. Needs a reference companion binding served by a running deployment, so the file carries deployment provenance. |
| 4.6-13 | Core 412: "Core defines no partial-update syntax." Needs a profile that defines one and an append-only record it tries to change. |
| 4.7-30e, 4.7-30f | The executable profile form carries nothing these rules name; Core defines no form in which a profile states them. |
| 4.7-30g | Holder binding shows in the 4.7-5 probes, but the verification procedure takes no time input, so expiry and revocation need a form Core does not define. |
| C2-7, C7-1, C7-5, HD-test-3 | They state how the test tool runs. A published report does not show it, and Core defines no interface on which a tool's procedure is observed. |

**statement-only (26).** 6.7-5, 6.8-5, 6.8-6, 6.8-7, 6.8-8, 6.8-11, 6.8-13 to 6.8-18, 6.16-7, 7.0-3, 7.0-3b, 6.R1112-4,
8.3-20, 8.6-2, 8.17-22, 8.17-23, 8.L2016c, 8.L2498a, 5.5-4, S10-credential-handling-1, S10-connector-trust-1,
S11-auditability-and-transparency-boundary-2.

## The fault table

42 twins, each run alone. Each declares the records it breaks; `faultMismatches` is empty, so each fails exactly that set.
27 fail exactly one record, 15 fail more than one, 0 fail none. A check decides several records from one document (the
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

7.3-11, 7.8-2 and 8.17-2 stay on the list: the check discriminates, but the reference cannot show a pass without
deployment provenance. A product that supplies observations from its own deployment passes them without the statement.

## What the contract lacks

Against `conf/av-wp1-contract-1214` (`docs/adapter-contract.md`, both schemas).

1. **Roles.** `declaration.roles` is `authorization-server`, `resource-server`, `client`. None of the six roles here can be
   declared, so a publisher cannot state which role it claims.
2. **Document kinds.** `parameters.subjects[].kind` is `source-declaration`, `profile` or `client-metadata`. There is no
   kind for a runtime's output, a registry entry, a conformance report (full or shareable), an assessment, an executable
   evidence or processing profile, or a profile observation file. Each needs a name and a form Core defines.
3. **No slot runs a collection runtime.** `deployment` starts a server. A runtime emits RECORD envelopes from declared
   streams; no slot starts it with a declaration, captures its output, or writes to its ingest. 4.2-2a and 4.2-2b need a
   write route and a read of the owner's view; the route list is closed and has neither.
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
| Matrix Complement: tests run against a real server image | The runtime ingest is an in-process stub of the resources family interface, not a running service | Nothing runs a runtime yet (contract gap 3). |
| Kubernetes conformance: every test maps to a spec statement | Every record maps to a bucket; a record with no deciding check is listed with what is missing | A suite that hides what it cannot test overstates its coverage. |
| ISO 9646 PICS/PIXIT: a static review of the declared items | A signed-statement record is `statement-only` with the suite's reason, even when its level is MAY | It follows the client precedent (7.13-1). |

## What the next package needs

1. A reference companion binding with deployment-provenance observations (7.3-11, 7.8-2, 8.17-2).
2. A form Core defines for a profile's partial-update instruction, canonical field list and holder binding (4.6-13, 4.7-30e
   to 4.7-30g), or a decision that those stay maintainers' rows.
3. An observed test procedure for a report publisher's tool (C2-7, C7-1, C7-5, HD-test-3).
4. The assessment-3 reader, with each of the three 12-12 defects as a failing test first.
5. The contract changes above (roles, document kinds, a runtime slot, executable procedure form, subject binding).
