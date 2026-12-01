<!--
Copyright The PDP-Connect Contributors
SPDX-License-Identifier: Apache-2.0
-->

# PDPP conformance suite

Run the suite against the source, application, or server you want to assess. Each result identifies the Core text, suite release, target and roles it covers. A successful self-test establishes that the harness observed the expected behavior in its fixture. A claim about an implementation requires a run through that implementation.

This release uses the October 27 Core v0.1.0 text at commit `2553c73117642b8038fbe9807e65ac327763d87c`. The suite checks the SHA-256 of its [frozen copy](spec/spec-core.md) before scoring. Core §9 has 57 AS items, 33 RS items and 33 client items, including retired AS item 17. The [clause inventory](../../docs/reference/conformance-normative-matrix.md) covers obligations outside that index. The held-data and onward-disclosure tables add 36 named scenarios with distinct variants.

The report records a SHA-256 digest for the suite code, workspace validator sources, deterministic fixture code, reference target configuration and launcher, locked spec and dependency lockfile. Keep the target adapter revision and deployment evidence with the run.

## Run a target

Use Node 24 and the pnpm version in the root package manifest. From a checkout of this suite, install dependencies and run the package self-tests.

```sh
pnpm install --frozen-lockfile
pnpm --filter @pdpp/conformance-suite verify
```

| Subject  | Entry point                                                                                                 | Evidence                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Source   | [Source runner and manifest](SOURCE.md)                                                                     | The pinned declaration, reachability of inventoried endpoints and unprojected owner records served by each stream                     |
| Accessor | A module implementing [ClientUnderTest](src/harness/client-adapter.ts) on a target that claims `client`     | Requests emitted by the real application against controlled peers, its handling of responses, and any observable held-data operations |
| Operator | An [HTTP configuration](targets/http-target.example.json) or [TargetAdapter](src/harness/adapter.ts) module | Calls to the claimed AS, RS or both, with independently arranged grants and seeded records                                            |
| Fixture  | `--target reference`                                                                                        | Harness behavior on the bundled loopback AS and RS                                                                                    |

For an HTTP target, copy the example and configure its URLs, roles, capabilities, streams and credential environment variables. For a module target, default-export the adapter factory. Supply a distinct version or immutable build identifier and a disposable test namespace. Bind setup, grant issuance, owner choices, revocation and teardown to the target's normal operations. If the fixture cannot arrange a prerequisite, return the contract's missing-hook result or throw `PreconditionFailed`. Return actual observations from the adapter. The suite applies the assertions.

```sh
cd packages/conformance-suite
node --import tsx src/cli.ts --target /absolute/path/to/target.json \
  --json report.json --requirements-json requirements.json --markdown report.md
```

Use the same command with an absolute adapter module path to exercise a client. Use whole-string environment placeholders such as `${PDPP_OWNER_TOKEN}` in JSON configurations. Run against synthetic records and disposable grants. An operator plan can seed, revoke and delete. `SOURCE_DATE_EPOCH` fixes timestamps. Reproducing a result also requires the suite and target revisions, fixture state, enabled options, topology, and backend.

For isolated record cases, implement the optional `ClientUnderTest.openRecordReader` hook. Start the application with a fresh credential cache, deliver the fixture's token response through its usual grant handler, and return records from the application's output. Evidence cases also need a supported profile with valid test proofs and a way to observe which claims the application trusted. A missing control leaves the case incomplete. [Reader contract](src/harness/client-record-reader.ts)

### Held-data and independent-recipient adapters

Use a module adapter with an isolated test deployment, synthetic records,
and owner-approved test grants. The module binds each control to the target's
normal operation and declares its operation surfaces, storage surfaces, and
storage failure domains. The suite supplies the clock, operations, fixture data,
and assertions. Start with these exports from `@pdpp/conformance-suite`.

| Adapter property      | Implement with                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lifecycleDeployment` | A clean fixture per case with RFC 8414 metadata, owner actions, the AS clock, and the deployment's normal token and read operations. The suite submits lifecycle requests directly to the discovered endpoint. The restore control captures and restores the real main store along the declared path.                                                                                                                         |
| `heldDataDeployment`  | A clean client namespace per case, with acquisition through a controlled RS and authenticated lifecycle delivery through a controlled AS. Implement use, disclosure, and disposal against the actual client, with a clock that drives scheduled work. Observe stores, lineage, job cessation times, outbound payloads, and recipient sinks. On a client-only adapter this property can also be supplied on `ClientUnderTest`. |
| `processingSupport`   | An explicit list of supported registered processing profiles with a source label identifying the claim or metadata. An empty evidenced list marks C7 and O9a not applicable.                                                                                                                                                                                                                                                  |

Use `observationFor(caseId)` when assertions exercise different storage failure
domains or subsets of declared operations. The report names the exercised
domain or states that the case exercises ordinary operations.

The observations are inputs to suite assertions. For example, capture the
processor's actual relay message and store at the absolute deadline. For
backups, enumerate stores, key locations and recovery paths, then attempt a
covered read around the deletion replay barrier. Use surface names and storage
labels in report metadata. Keep token values, key material, and record payloads
inside the isolated run.

The report's `section9Scenarios` field lists the P, C, D, and O scenarios with
protocol-visible or adapter-observed assertions. Missing hooks, unselected cases,
and variants that still need the listed procedure read as `UNVERIFIED`. Report
an optional surface as absent using the adapter's capability flag and its
claim or metadata source. The proof fixtures under `test/fixtures` exercise the
passing and controlled-defect paths. Deployment adapters supply the corresponding
evidence for their own target. See [Core §9](../../spec-core.md#held-data-cases).

For a versioned processing profile, supply its registration identifier, version and document SHA-256 as `{ id, version, sha256 }` in `processingSupport.profiles`. The public report hashes the identifier, version label and claim source. It distinguishes an absent inventory, an explicit empty inventory, a legacy identifier with no pin and a versioned claim. Keep the named profile document and source with the adapter. Core results do not establish the behavior of a companion profile.

## Read the result

The case result identifies the observation. The requirements report records each MUST and SHOULD in its own section, its role-specific result, and the named cases that supplied evidence. A section 9 item can involve several independent obligations. Inspect the clause results and scenario variants when assessing an item.

| Process exit | Meaning                                                                                                                                 |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| 0            | The run satisfied its executable completeness conditions for the selected roles.                                                        |
| 1            | A failure was observed or the command could not produce a valid run. Require fresh, valid reports before interpreting a target verdict. |
| 2            | The run produced incomplete evidence and observed no blocking failure.                                                                  |

Missing cases, missing adapter hooks, partial observations and pending judgments remain visible. A deployment claiming an optional capability needs evidence that the preconditions for its cases hold. Read the supplied procedure for each unverified scenario. The [review manifest](REVIEW.md) binds a review outcome to the target, role, locked specification and hashes of the evidence files. An approved human finding is recorded separately from automated proof.

Under [PDPP governance](../../GOVERNANCE.md), each status has a role, version, admissions check and accountable party. Source identity and publication rights, accessor legal attestation, and the committee's operator review use the applicable governance process. A run produces evidence for that process.

## Reference implementation and CI

The launcher builds the pinned DataConnect checkout and starts its AS and RS against a fresh local database. Find the full commit in `PDPP_DC_PIN` in [reference-target.sh](scripts/reference-target.sh). Check out that revision in a separate DataConnect directory.

```sh
PDPP_DC_REF=/absolute/path/to/data-connect \
  packages/conformance-suite/scripts/reference-target.sh run --out /absolute/path/to/run
```

Run this command from the repository root. The launcher installs the pinned dependencies, builds the vendored packages, seeds two connections, and stops the server after testing. On hosts with `test-sandbox`, the run uses an isolated network namespace. Use `PDPP_DC_ALLOW_UNPINNED=1` for investigation against another checkout. Such a run has a different target identity.

CI compares the reference run with [the checked-in results](targets/reference-implementation.expected.json). A green comparison means the observed outcomes matched the reviewed baseline, including its failures and coverage gaps. Only the compact results file is uploaded. The local run directory can contain configuration and server diagnostics. Keep it private.

## Revising an assertion

1. Identify the clause in the locked text, its role, and its applicability condition. For a proposed protocol or profile change, use a separately named candidate plan and retain the locked run as a control.
2. Exercise the case against a working fixture and a fixture with the relevant defect. Test permitted alternatives as well as denials. Check that an absent hook or a blanket refusal cannot satisfy the assertion.
3. Register the case and its fault proof, map only the clauses it demonstrates, and run `pnpm --filter @pdpp/conformance-suite matrix:md`. Review the generated diff and the pinned target run before updating expected outcomes.
4. Use `pnpm --filter @pdpp/conformance-suite spec:delta /path/to/candidate.md` for a deterministic JSON comparison against the locked Core file. It shows MUST and SHOULD gaps by section, missing citations, and changed, missing, or new §9 items, scenarios, and procedures. The output is a proposed-spec delta with both file digests.

The design draws on OpenID's role-specific plans, including attaching owner-visible evidence to a particular FAPI test. The UK Open Banking suite versions its manifest and API schema separately. W3C EARL distinguishes an indeterminate result from an inapplicable or unexecuted test, and W3C implementation experience asks for independent interoperable implementations per feature. These distinctions determine how the runner identifies its evidence and which claims an implementation report can support. [OpenID FAPI](https://openid.net/certification/certification-fapi_op_testing/) · [Open Banking](https://github.com/OpenBankingUK/conformance-suite) · [EARL](https://www.w3.org/TR/EARL10-Schema/#OutcomeValue) · [W3C Process](https://www.w3.org/policies/process/#implementation-experience)
