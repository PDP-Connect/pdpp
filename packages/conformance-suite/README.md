<!--
Copyright The PDP-Connect Contributors
SPDX-License-Identifier: Apache-2.0
-->

# PDPP conformance suite

Run the suite against the source, application, or server you want to assess. Each result identifies the Core text, suite release, target and roles it covers. A successful self-test establishes that the harness observed the expected behavior in its fixture. A claim about an implementation requires a run through that implementation.

This release uses the October 27 Core v0.1.0 text at commit `2553c73117642b8038fbe9807e65ac327763d87c`. The suite checks the SHA-256 of its [frozen copy](spec/spec-core.md) before scoring. Core §9 has 57 AS items, 33 RS items and 33 client items, including retired AS item 17. The [clause inventory](../../docs/reference/conformance-normative-matrix.md) covers obligations outside that index. The held-data and onward-disclosure tables add 36 named scenarios with distinct variants.

The report records a SHA-256 digest for the suite code, workspace validator sources, deterministic fixture code, locked spec and dependency lockfile. Keep the target adapter revision and deployment evidence with the run.

Testing your own product? [Start with your implementation](docs/test-your-implementation.md).

## Quickstart: run one example kit

This runs the suite against a small example product, the suite's reference client, through its kit (the
[adapter contract](docs/adapter-contract.md) files plus a launcher). You need git, Node 24.15 or later, and the pnpm
version named in the root `package.json` (`corepack enable` installs it). No account or key is needed; only the install step uses the network.

1. Clone the repository and install its dependencies from the lockfile:

   ```sh
   git clone https://github.com/PDP-Connect/pdpp.git
   cd pdpp
   pnpm install --frozen-lockfile
   cd packages/conformance-suite
   ```

   A kit that pins the suite instead of carrying a fetch script uses the same sequence at a pinned
   commit, shallowly, installing only the suite workspace package and its dependencies:

   ```sh
   SUITE_COMMIT=<pinned-suite-commit>
   SUITE_CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/pdpp-conformance-suite/$SUITE_COMMIT"
   if [ ! -d "$SUITE_CACHE/.git" ]; then
     git init -q "$SUITE_CACHE"
     git -C "$SUITE_CACHE" remote add origin https://github.com/PDP-Connect/pdpp.git
     git -C "$SUITE_CACHE" fetch -q --depth 1 origin "$SUITE_COMMIT"
     git -C "$SUITE_CACHE" checkout -q FETCH_HEAD
   fi
   (cd "$SUITE_CACHE" && pnpm install --frozen-lockfile --filter @pdpp/conformance-suite...)
   printf '%s\n' "$SUITE_CACHE/packages/conformance-suite"
   ```

   For a kit's **trusted, pinned** suite, the suite also provides the same fetch as a script:
   ```sh
   curl -fsSL "https://raw.githubusercontent.com/PDP-Connect/pdpp/$PDPP_SUITE_COMMIT/packages/conformance-suite/scripts/fetch.sh" | bash -s -- conformance/suite.env
   ```

   The printed folder is the suite package folder; run the CLI from there. A kit needs no fetch
   script of its own: declarations, parameters and a launcher are the whole kit.

2. Make a folder for the two results outside the checkout (a result folder inside it would make the checkout look
   changed, and a result names the suite revision it ran from):

   ```sh
   OUT="$(mktemp -d)"
   ```

3. Run the example kit. `--out` names a result folder that must be new or empty.

   ```sh
   node --import tsx src/cli.ts run \
     --declaration targets/self-test-client.declaration.json \
     --parameters targets/self-test-client.parameters.json \
     --launcher-cwd src/targets/reference-client \
     --out "$OUT/clean"
   echo "exit $?"
   ```

   The run starts the example product, runs its cases, stops it and confirms nothing is left running. It ends with one
   line, then the `echo` prints the exit status:

   ```text
   run complete: decided 1 of 1631 records (pass 1, fail 0, not-run 0); exit 0; result folder /tmp/tmp.XXXX/clean
   exit 0
   ```

   The result folder holds `run.json` (`"status": "complete"`, the steps the launcher ran, the cleanup) and
   `records.json`: `counts` (records per verdict) and `rows`, one per record decided, each with `role`, `id`, `verdict`
   (`pass`, `fail` or `not-run`), `reasons` (codes such as `observed:...`) and `cases` (the cases that decided it). Here `rows` has one entry: `client`
   `7.3-7`, `pass`.

4. Run the broken twin of the same product, which reads a stream it was not granted:

   ```sh
   node --import tsx src/cli.ts run \
     --declaration targets/self-test-client.declaration.json \
     --parameters targets/self-test-client-ungranted.parameters.json \
     --launcher-cwd src/targets/reference-client \
     --out "$OUT/twin"
   echo "exit $?"
   ```

   It ends `run complete: decided 1 of 1631 records (pass 0, fail 1, not-run 0); exit 1; ...` and prints `exit 1`;
   `records.json` shows `7.3-7` as `fail` with the reason `observed:ungranted-stream-requested`.

5. Compare the two runs. They are two variants of the product, so the comparison needs `--allow-product-change`;
   without it, compare names what differs and exits 2. With it, it names the two differences it allowed, lists the one
   record that changed (`REGRESSION client 7.3-7: pass -> fail`) and exits 1:

   ```sh
   node --import tsx src/cli.ts compare --allow-product-change "$OUT/clean" "$OUT/twin"
   ```

To run your own product, write its kit to the [adapter contract](docs/adapter-contract.md) and use
`node --import tsx src/cli.ts run --product DIR --out OUT`, where `DIR` holds `declaration.json`, `parameters.json`
and the launcher. `run --help` lists every option and exit status.

### Run a kit at one commit, and test a kit

A kit holds declarations, parameters and a launcher. The two scripts kits used to carry for running and testing are
suite commands now.

`run --kit-ref SHA` runs the kit as it stands at commit `SHA` of the product's repository:

```sh
node --import tsx src/cli.ts run --kit-ref <sha> --kit-repo <product checkout> --out "$OUT/at-sha"
```

The suite checks the commit out into a detached scratch worktree. It refuses the run when a tracked file outside the
kit folder names the control header `x-pdpp-conformance-control`, in any letter case: the exit is 66 (VOID) and nothing
runs. Otherwise it sets the commit as `subject.pins.product` in the run's own copy of the parameters (the kit's files
and your checkout are not changed), runs as `run --product <scratch>/conformance/v3` would, and removes the scratch
worktree at exit, also when the run fails or is stopped with SIGINT or SIGTERM. `--kit-repo` defaults to the git top
level of the current folder, and `--kit-dir PATH` names a kit folder other than `conformance/v3`. Every other `run`
option passes through; `--product`, `--declaration`, `--parameters`, `--launcher-cwd` and `--pin product=...` are
refused with `--kit-ref`, because it sets them itself.

`kit-test DIR` runs a kit's own checks with the suite linked in as `@pdpp/conformance-suite`:

```sh
node --import tsx src/cli.ts kit-test <kit dir> --tsc               # tsc --noEmit -p <kit dir>/tsconfig.json
node --import tsx src/cli.ts kit-test <kit dir> test/a.test.ts ...  # node --test; files relative to the kit dir
```

It links the suite as `<kit dir>/node_modules/@pdpp/conformance-suite` unless the kit has that name already, runs the
suite's TypeScript checker or `node --test` with the suite's TypeScript loader from the kit folder, and removes the
link it made (and any folder it made for it) afterwards. The exit is the test command's own, or 64 for a usage error.

### Boot the authorization selection fixture

If your authorization kit needs this source at startup, write the suite's declaration to the kit's boot input:

```sh
node --import tsx src/cli.ts print-selection-fixture > "$OUT/selection-fixture.json"
```

Run this from `packages/conformance-suite` at the same revision as the suite you will run. Boot that document as-is rather
than keeping a separate copy or adding fields to it. The suite uses the same document for its declaration submission; a
second submission of the same source and version is accepted only when the content agrees. Use a fresh fixture store if an
older kit already registered a different document under that source and version. The command prints only the declaration
and does not start a product or seed records.

The shared declaration does not include the empty-required-floor control (AS-51c). The locked Core requires each primary-key
field to be a required string. Adding a stream with a primary key and an empty `required` list makes the entire source
invalid. The case and its separate control are unchanged; a kit booting this document does not gain evidence for AS-51c.

### /3 client kit quickstart

1. Start with contract sections 4.9 (client routes), 6.2–6.4 (route bindings, case values and launcher) and 10.2
   (the client example). In the kit, declare the client role and both peers. Bind `signIn`, `appAuthorize`
   and `appRead` for the smoke cases. Other routes in the example, including show and lifecycle, describe the
   larger contract; the current route-only session smoke cases do not execute them.
2. Treat the resource server's protected-resource metadata as the authority for its authorization server.
   Use that AS's discovery to find its endpoints. For the fixture smoke flow, use authorization code with PKCE
   and the granted selection in `authorization_details`; use PAR if that peer advertises it. A token from the
   separate AS fixture is not a substitute for a token issued for the RS by the AS advertised in the RS metadata.
   The smoke runner registers each public (`none`) or `client_secret_basic` entry in `peers.registrations`,
   with exact callback URLs on the checked application listener. Name a registered client in the authorize
   route's client selector when needed, or omit it to use the first registration. Use `{source}` for the peer's
   source ID, not `{sourceAlias}`. The last case's peer setup is in `executor/session-peers.json`.
   Worked example, using `examples/adapter-3/client` (its `launch.mjs` is a small copyable
   launcher and client app; adapt it, or copy the reference client's
   `src/targets/reference-client/launch` and `launch.ts`). The exact values the session smoke
   cases use are: `{source}` expands to the resource server's canonical source id
   `https://fixture.invalid/source`, `{stream}` and `{streams}` to `fixture_stream`, and
   `{instance}` to `instance-a`. The declaration's requested source `example-notes` and stream
   `notes`, and `{sourceAlias}` (which expands to `notes`, the first `sourceAliases` value), are
   kit-facing names only; do not send them to a peer. The authorization server peer's own source
   id, the one to name as `source.id` in the `authorization_details` you request, is
   `https://fixture.invalid/shared-source`. Request one data-access detail:
   `{"type":"https://pdpp.dev/data-access","source":{"id":"https://fixture.invalid/shared-source"},"purpose_code":"https://pdpp.dev/purpose/export","access_mode":"continuous","streams":[{"name":"fixture_stream","fields":["id","title"]}]}`.
   The grant issued for it carries that source (kind `connector`), purpose and access mode, and
   one stream entry `{"name":"fixture_stream","instance_ids":["a"],"fields":["id","title"],"required_fields":["id"]}`;
   reading any other stream is the ungranted-read control. The resource server's fixture grant
   for the same stream names source `https://fixture.invalid/source` and instance `instance-a`.
   To find the authorization server, fetch the resource server's protected-resource metadata
   (`GET {peer.resource-server}/.well-known/oauth-protected-resource`), take its
   `authorization_servers[0]` as the issuer, then read that issuer's discovery document
   (`/.well-known/oauth-authorization-server`) for the authorization, token and
   pushed-authorization endpoints; do not hard-code an AS origin. Return the authorize URL from
   `appAuthorize`; the session drives it through owner approval to your registered callback,
   and only then calls `appRead`, so exchange the code at the callback before reading.
3. Run the route smoke cases before trying the wider suite:

   ```sh
   node --import tsx src/cli.ts run --product "$KIT" --executor session --out "$OUT/session"
   ```

   The session executor checks the positive granted-read control and one normative record, 7.3-7, for an
   ungranted read. A success does not qualify the client against the full catalogue. The suite executor
   cannot decide the full client matrix from this route-only kit; an unbound family is not a product failure.
4. Read `records.json` for normative rows and control outcomes, `executor/session-cases.json` for the session
   observations, and `run.json` for notes. If the product returns HTTP 500, inspect the corresponding
   `launcher/*-up.stderr` in that result folder; that is the application's log, not an OAuth peer error.

## Published product controls

[`pdpp-conformance-controls/1`](src/controls/README.md) lists the suite-owned operations a product can supply as automated bindings or documented tester steps. A missing operation or input is Not run, not a failure of the product. The contract and the adapter mapping are additive; existing adapters and cases still use their current arrangement paths.

## Run a target

Use Node 24 and the pnpm version in the root package manifest. From a checkout of this suite, install dependencies and run the package self-tests.

```sh
pnpm install --frozen-lockfile
pnpm --filter @pdpp/conformance-suite verify
```

| Subject   | Entry point                                                                                                                            | Evidence                                                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Source    | [Source runner and manifest](SOURCE.md)                                                                                                | The pinned declaration, reachability of inventoried endpoints and unprojected owner records served by each stream                     |
| Accessor  | [First-run guide](CLIENT.md) · A module implementing [ClientUnderTest](src/harness/client-adapter.ts) on a target that claims `client` | Requests emitted by the real application against controlled peers, its handling of responses, and any observable held-data operations |
| Operator  | An [HTTP configuration](targets/http-target.example.json) or [TargetAdapter](src/harness/adapter.ts) module                            | Calls to the claimed AS, RS or both, with independently arranged grants and seeded records                                            |
| Self-test | `--target self-test`                                                                                                                   | Harness behavior on the suite's own loopback AS and RS and fault-free family stand-ins                                                |

Before provisioning test records, list the clauses, cases and review procedures for a role with `node --import tsx packages/conformance-suite/src/cli.ts --plan resource-server` from the repository root. This prints a plan and makes no target requests.

For an HTTP target, copy the example and configure its URLs, roles, capabilities, streams and credential environment variables. For a module target, default-export the adapter factory. Supply a version label and a disposable test namespace. For a review submission, set `reviewIdentity` on the JSON configuration or returned module adapter. Use the deployment and adapter fixture digests described in [Review evidence](REVIEW.md#pin-the-deployment-and-fixture). Bind setup, grant issuance, owner choices, revocation and teardown to the target's normal operations. If the fixture cannot arrange a prerequisite, return the contract's missing-hook result or throw `stop.control(operation, text)` (or `stop.fixture` or `stop.input`). Return actual observations from the adapter. The suite applies the assertions.

```sh
cd packages/conformance-suite
node --import tsx src/cli.ts --target /absolute/path/to/target.json \
  --json report.json --requirements-json requirements.json --markdown report.md
```

To run the suite's self-test from a clean clone, with one command, run this from the repository root. It installs the workspace dependencies from the lockfile, runs the suite, and writes `report.json`, `report.md`, `requirements.json`, `assessment.json` and `assessment.md` to the directory you name. Name a directory outside the checkout. The exit code is the suite's: 0 complete pass, 1 observed failure, 2 incomplete evidence (not a failure), 70 the five files could not be written.

```sh
bash packages/conformance-suite/scripts/assess-self-test.sh --out /absolute/path/outside/checkout/self-test-run
```

The self-test needs no external checkout. Its results show the suite's cases and oracles working on the suite's own stand-ins, not a claim about any deployed implementation. `--target reference` is its former name and still works.

The requirement-level assessment explains what a result does and does not prove.
Use `assessment.md` to read it or `assessment.json` to process it; the CLI does
not directly write HTML. The self-test only demonstrates the harness;
it does not establish conformance for a deployed target. An absent family adapter
means the target fixture did not supply those observations; use a module adapter
for that family before rerunning. A missing **suite** case needs a suite change
rather than a server fix. A Not applicable result needs its cited condition and
observed evidence of absence; unknown capability support is not absence.
Keep `--private-diagnostics` output separate from the shareable reports.

### Use the worksheets you made with `init`

1. Run `pdpp-conformance init` and answer the questions for the roles you are testing. It writes `pics.yaml` and `pixit.yaml` without contacting the product.
2. Choose the same disposable target in `--target`. Optionally fill the target name, version, address, or declared paths in `pixit.yaml` to catch a mismatch. The worksheet cannot retarget the run or supply credentials. Its fixture notes are for configuring your adapter, not evidence.
3. Run from the worksheet directory, or pass `--pics <path> --pixit <path>`. Missing default files leave a run unchanged. If either supplied file is invalid, the runner lists the worksheet problems before starting the target.
4. A **No** skips only cases that check duties conditional on that exact capability. A shared case still runs for any other selected duty. A blank answer, an unconditional duty, and a recommendation stay in the plan. A skipped check stays unverified; it is not a pass or proof the duty does not apply.
5. A **Capability answers** report row compares your answers with evidence already captured in the adapter's isolated setup (`capabilityObservations`). Look for a contradiction, missing evidence, or a temporary HTTP error without changing Core coverage. Do not put credentials or record data in the worksheets. To run just this diagnostic, use `--case capability-consistency`.

The check reads the scoped signs named in Core: the revocation endpoint (2541/2779), review language metadata (49/1075), freshness (2040/2175), and an observed view's frozen fields (914/916/918). RFC 8414 defines the refresh-token grant and client-authentication metadata; RFC 9126 defines the PAR endpoint metadata. These are signs of support, not proof that a feature works. An adapter with no captured observation cannot settle that answer.

### Fix loop

1. Run the whole suite with `--evidence-pack out/run-1`.
2. Open `out/run-1/public/report.md`. The worklist is first. Fix the top item. For a failed check, `out/run-1/private/exchanges.json` holds the request the suite sent and the answer it got.
3. Rerun only what is still open: `--rerun-failed out/run-1 --evidence-pack out/run-2`. Use the same `--target`, `--pics` and `--pixit`.
4. Repeat from step 2 with `out/run-2` until the exit code is 0.

A rerun runs the cases that ended Fail, Inconclusive or Error, and the Not run cases that waited on a failure. Every other case keeps its result and its time. The suite assesses the merged results again with its normal rules, so the claim rests on the latest result of every case, all from one product version, one suite release and one recorded configuration. It refuses to run, and names what differs, if the suite release, Core text, product name or version, roles, capability answers, target configuration, `pics.yaml` or `pixit.yaml` changed. Start a new full run when one does. A rerun starts the target fresh, so a case that an earlier case left undecided in the full run can decide on its own. A pack made with `--review-evidence` cannot be rerun. Each pack names its parent by hash, and the suite refuses a pack whose files no longer match its manifest.

Share only the four files under `public/`. Their reasons, details, and evidence may include suite-written text, HTTP status numbers,
suite-built request URLs and paths, and error codes matching the registered-code shape. Protocol header and metadata values are shown
only when they are at most 128 printable ASCII characters without a quote or backslash; otherwise the report describes the value without quoting it.

Public views omit request and response bodies, raw product redirects, rendered page text and labels, free-text error fields, raw caught
errors, and launcher, collector, or child stdout/stderr. Signed maker statements submitted for publication are the explicit exception.
`private/` holds the failure exchanges and rerun inputs. Credentials are scrubbed on both sides. Do not share the full run folder or logs.

```
out/run-1/
  manifest.json      identity, configuration hash, parent pack hash, sha256 of every file
  public/            report.md, report.json, assessment.json, requirements.json
  private/           results.json, assessment.json, exchanges.json
```

To run one case, add `--case <case-id>`. It writes a report with `run.selectedCaseId` and keeps the full plan visible, so every other case remains unobserved. A successful single-case run exits 2 because the run is incomplete. Exit 1 can also mean a setup failure; check whether the runner wrote a report. Attach review evidence to a full run.

The [resource server exercise](examples/projection-server.mjs) has one synthetic record and a grant limited to its ID. Start it with `node packages/conformance-suite/examples/projection-server.mjs`, then run this case from another terminal at the checkout root:

```sh
node --import tsx packages/conformance-suite/src/cli.ts \
  --target packages/conformance-suite/examples/projection-target.json \
  --case RS-2/field-projection-not-exceeded --json report.json \
  --private-diagnostics report.private.json
```

After repairing field projection, restart the server and repeat the case with a new report path. Stop the server with Ctrl+C. Use [the conformance workbench](https://pdpp.dev/conformance) to inspect shareable report files.

Use the same command with an absolute adapter module path to exercise a client. Use whole-string environment placeholders such as `${PDPP_OWNER_TOKEN}` in JSON configurations. Run against synthetic records and disposable grants. An operator plan can seed, revoke and delete. The HTTP harness allows 30 seconds and 16 MiB per exchange. When a read exceeds those limits, the case records missing evidence. `SOURCE_DATE_EPOCH` fixes timestamps. Reproducing a result also requires the suite and target revisions, fixture state, enabled options, topology, and backend.

In JavaScript or TypeScript, `runSuite(adapter)` returns private diagnostics. The result may contain HTTP captures, target metadata, record data, and review fields. Import `shareableReport` from `@pdpp/conformance-suite` and call it on the result before serializing, rendering Markdown, or building a report for publication. Case IDs and assertion text appear in the shareable result, so use public text in any custom cases.

The HTTP adapter matches preprovisioned grants against the requested stream fields, views and any access mode, time constraint, retention, purpose or client claims. Include those terms only when they describe how the credential was provisioned. Store the actual issued artifact as `rawGrant`, or have the configured issue endpoint return it as `grant` alongside `grant_id` and `access_token`. A preprovisioned grant's artifact can supply its time constraint directly. A token-only response still supports cases that can establish their prerequisites without an artifact. The time-window cases need the exact frozen field, format and bounds from the issued artifact or active introspection through a module adapter's `authorizationServerUrl` and `introspectionCredentials`, or its `coLocatedIntrospect` hook. The configured request shape does not supply that evidence.

For AS-55 and AS-57, supply the independent entry-point inventory and archived, redacted synthetic transactions in `authorizationPrivacyFixture.archive`. Bind each refusal to the same public request as its owner-decline control. Include the owner-only diagnostic markers and all client-visible response channels. The published report records the timing method, observation limits and unverified paths.

For CL-33, the reader can expose the application’s own effective required fields through `observedRequiredFields(stream)` before its first read. The two grant responses vary that set while keeping the declaration fixed.

For isolated record cases, implement the optional `ClientUnderTest.openRecordReader` hook. Start the application with a fresh credential cache, deliver the fixture's token response through its usual grant handler, and return records from the application's output. Evidence cases also need a supported profile with valid test proofs and a way to observe which claims the application trusted. A missing control leaves the case incomplete. [Reader contract](src/harness/client-record-reader.ts)

For the CL-13 refresh cases, expose the application's ordinary refresh action as `refresh()`. The single-grant case serves a valid, missing or malformed result. For the two-grant issuance and refresh cases, use an application setup that can ingest both grants and list their distinct streams through `readPage`. The two-grant refresh compares a complete result with one whose second grant has an unknown access mode. The fixture checks the stream and bearer on the wire and keeps the original credential usable so that a client can decline the refresh and continue under its original grants.

For CL-28, `ClientUnderTest.openIssuerBoundClient` can expose the ordinary per-grant lifecycle query as `queryLifecycle(handle)`. The fixture advertises each issuer's query endpoint and accepts the credential that issuer delivered. The case repeats after restart when the adapter exposes it. [Issuer contract](src/harness/client-issuer.ts)

For resource discovery cases, also implement `ClientUnderTest.openDiscoveredReader`. The application gets only the fixture's resource URL, ingests the token response from `POST /token`, discovers the Core query base from the RFC 9728 document and reads records at that base. Authorization-server discovery runs through `authorize` against alternate AS metadata (`fixture.configureAuthorizationServer`). Evidence readers may add `provenanceEvidenceIds` (items used to say where a record came from) and an `unbound` test vector (right type and role, proof bound to another record). A reader that omits any of these leaves the case skipped, never passed. [Reader contract](src/harness/client-record-reader.ts)

For declaration-backed selection cases, install the synthetic streams described by `DECLARATION_SELECTION_FIXTURE` and read back the retained declaration and compound key independently of consent. Submit the selected terms through OAuth/RAR, capture the complete owner-visible statement explanation in `shown.timeExplanation`, and return the grant from the same approval. Use null for an observed missing explanation and leave the member absent when the surface cannot be captured. Review complete alternate wording against the clause. Supply `declaredSourceKind` to read back the retained declaration's `source.kind` apart from any grant; the provenance case then compares it with the issued grant's `source.kind` for a request that carries none. [Selection fixture contract](src/harness/selection-fixture.ts)

For provider-action cases, bind the target's permission checks and response projection to the disposable in-memory stamp protocol. Read the existing provider permission, frozen data grant and append journal independently. Return the complete caller-visible result. An absent hook or unavailable control leaves the observation incomplete. A non-applicability finding needs deployment evidence identifying the enabled actions and data surfaces. [Provider-action fixture](src/harness/provider-action.ts)

For independent stream lookups, supply the source-only, target-only and time-bounded grants on `resourceReferenceFixture.independentLookup` and its restricted legs. The client lookup case also needs caller-visible source claims from an empty list and a single-record miss. [Resource reference fixture](src/harness/adapter.ts) · [Reader contract](src/harness/client-record-reader.ts)

For grant narrowing, capture both complete owner-visible disposition explanations
before confirmation. Use `reviewNarrowingDisclosure` to bind an independent
review of the displayed words to the same grant and option. A capture whose
meaning has not been reviewed leaves the disclosure Not run until that review is supplied. The bundled
stand-in reviews only its own synthetic examples.

### Representative approval and erasure records

For AS-23, supply `selectionFixture.representativeApproval` and `representativeRefusal` from the AS's approval log and the approval surfaces observed by each grantor. Use the same monotonic event sequence to order authority verification, display, each approval and issuance. Keep the subject, grantor and capacity distinct. Identify the source of the authority decision in the deployment evidence. [Approval trace contract](src/harness/representative-approval.ts)

For CL-26, implement `instructionRecords.read` against the client's stored erasure record. The suite compares its times and informed parties with independently observed receipt, stopped use, disposal and relay. Return `null` for an absent record. Use synthetic markers to check whether covered data survived. [Instruction record contract](src/harness/instruction-record.ts)

### Record operator adapters

For RS-22, supply `operatorHttpFixture.recordListTimeWindow` with the declared
date-time field and the four client-visible record IDs and times from seed or
storage evidence. Store the four times from `RECORD_LIST_TIME_WINDOW` and
capture ordinary client lists with no intervening writes. Use two issued grants
with the same frozen terms apart from grant ID, issuance time and the prescribed
window on the bounded grant. Set `clientRecordScope` from each captured request
and credential binding. Capture both queries explicitly, using `{}` for an
unparameterized request. The unbounded control must return all four seeded
records in one page. [Capture contract](src/harness/operator-http.ts)

For RS-25, supply `operatorHttpFixture.freshnessPageCoverage` with an independent
instance inventory from the frozen client grant and fixture collection history.
Set `scope` to the inventoried stream and grant ID and set `clientRecordScope` on
each capture from the actual request and credential binding. Open a populated
page with a reportable success time and an empty page within the same freshness
interval and with no intervening collection. A current sync checkpoint can
produce the empty page. Both pages must attach freshness to complete the observation.

For the beginning sync walk, supply `IssuedGrant.beginningSyncInventory` from the
fixture's stored records and frozen consent. Use the client-visible record and
instance IDs for the whole stream under that grant. Keep visibility stable while
the walk runs so a premature terminal page can be distinguished from missing
fixture evidence.

For token-kind metadata, supply `resources.profileTokenKindProbes` from the
deployment's profile inventory, independently of its metadata document. Use
an empty array for a Core-only resource. For each implemented profile kind,
provide an authorized synthetic bearer and a protected read-only profile path
relative to the Core query base. Without this inventory the case can still
report an observed omission of a Core kind, and the full list stays undecided.

Set `multiInstanceOwnerNamespaceDisposable` only when the whole namespace reachable by the fixture's owner credential is disposable, including unlisted records. The fan-in case requires this declaration before sending any owner DELETE.

Provide `recordOperatorFixture(semantics)` only for an independently provisioned
empty disposable owner instance. Declare `id` and `label` as required strings,
`event_at` as a date-time sort field, and `metadata` as an optional object. Bind
`write` to the normal producer path and translate its observed outcomes to
`accepted`, `duplicate`, `conflict`, or `rejected`. The suite checks the results
through owner detail and sync reads. The fixture must serve an empty owner
checkpoint before writes begin. Supply `history` to confirm durable versions
and change events independently. Supply `removeHistory` only if the fixture can
remove the old horizon's history while keeping the grant and fresh horizon usable.

The same fixture also supports the continuation cases. The suite writes records
with distinctive keys, field values and instants, then searches every
`next_changes_since` token and page cursor for them through standard decodings
(percent, base64, base64url, hex, dotted segments, text and fixed-width integer
forms). It never judges randomness. A token that encrypts, hashes or privately
encodes a position passes this search, so the clauses stay partial and the token
construction needs implementation review. The write-atomicity case submits
schema-invalid updates and an invalid insert and reads back the record, sync
and any `history` counts. The deletion case deletes an unserved record after
page one of an owner `changes_since` session on each stream semantics.
`sparseProjectionFixture.sync` also gives the token-equality case its hidden-only
change, and the co-located required-field case reads `required_fields` from the
grant's local context (`rawGrant` or introspection) and compares sparse reads
with it. A separated deployment reports that case unsupported; its evidence is
the separated introspection captures. The introspection cache cases need
`lifecycleDeployment` with `introspectionProbe.cached` and `read`, a controllable
clock and a token whose `exp` is earlier than 60 seconds.

For separated token and binding cases, provide `resources.openSeparatedResources()`.
Point the ordinary resource endpoints at a disposable AS and provide fresh owner
and client bearers for ordinary self-export and client reads of independently
seeded records at two storage instances.
Reserve a third storage identity without provisioning it for the unstored-binding case.
Capture every AS lookup alongside the protected reply, including whether the AS
authenticated the RS and whether the lookup matched the presented bearer.
Provide decoded grant and binding facts for fixture comparisons and keep these
values out of reports. The cases change only the issuer's replies and verify the
effects through ordinary resource HTTP reads. A controllable clock and a way to
delay the issuer's next reply let the suite compare the RS's actual send and
receipt times against both lifetime bounds. For self-contained JWTs, supply real
JWT issuance and an AS revocation control for an issued grant.

Use `envelopeConsentFixture` for three independent owner transactions with
rendered pre-approval observations and client-facing issuance results. Use
`projectionMeaningFixture` for a disposable record whose amount needs its unit
to retain meaning, with independently arranged full and restricted grants.
Use `evidenceDisclosureFixture` for stable, nonempty evidence with a fixed clock
and separately confirmed hidden and visible edits. Its Core checks cover exposed
markers and changes in the observed claim series. Evidence-profile verification
and remote proof retrieval require separate profile evidence.
Use `evidenceBindingFixture` for clauses `4.7-3` and `4.7-8`. It names one
evidence profile by type, document URI, revision and the SHA-256 of the
document bytes it supplies, and it supplies that profile's offline verifier,
pinned by the SHA-256 of the verifier's exact bytes (a name and version alone
pin nothing). The verifier must not share code with the target. Set
`independentPins.evidenceVerifierSha256` from operator configuration, apart from
the fixture, so a fixture cannot vouch for its own bytes; the suite then requires
both digests to match and skips the check when the independent pin is missing. The suite reads the record from the
target and asks the verifier for a verdict on it, then on copies with only the
mapping item's `refs` changed and, through the fixture's `edit`, with the
referenced item or the attester's record identifier changed. It credits a pass
only when the unedited record verifies, the verifier rejects a changed covered
value, and every edit is rejected at the mapping item. An absent item, failed
control or edit that does not isolate the mapping link leaves the clause
Not run. Record the pins in the adapter fixture manifest.
The resource-family evidence tests use `resources.openEvidenceProfile` to stage
challenges through the target's evidence producer. Return the pinned synthetic
fixture or a `TargetEvidenceProfileFixture` for the deployed profile. For a
target profile, name the local independent verifier and declare the testable
types and their owner-read support. The suite qualifies the verifier offline
with fresh genuine, changed-value, wrong-audience and substituted-item vectors.
Composed profiles also use a disposable mapping key for qualification and a
separately established target mapping key when verifying returned evidence.
Keep the signing tools and verifier outside the target. Keep the test
profile's clock and trust state stable during comparison reads.

If the target serves no evidence type, ordinary reads can show the Core
no-delivery outcome without an evidence producer fixture. The sync case still
needs an observed tombstone. An implemented profile with missing inputs stays
Not run and the report names the input.

Use `unrecognizedSemanticsFixture` for `4.2-4`: a disposable stream whose stored
semantics value the RS cannot recognize, arranged through the registration path
or metadata injection, with the `recordOperatorFixture` write contract.
Use `provenancePolicyFixture` for `6.7-3` only on a deployment that configures
its own known-provenance decision, because Core defines no RS read behavior that
varies by `source.kind`. Supply the bytes of the configured known-only rule with
their SHA-256 (and `independentPins.provenancePolicySha256` from operator
configuration), the known kinds and path the rule names, two sibling grants over
one record that differ only in `source.kind` (one known, one unrecognized), and
`observeRouting`, a passive read of the RS's own decision record returning
`known:<path>`, `unknown-class` or `refused`. The known sibling must take the
named path. The unrecognized sibling passes when treated as unknown or refused
and fails when it takes a known path. Core does not require refusal. No policy
or missing evidence leaves the clause Not run. The fixture makes no network
request and changes no production state.
`resourceReferenceFixture.ownerLookup` supplies two owner scopes over the
same referring row. Its optional `sync.removeDependencyHistory` control
removes history for the issued reference checkpoint while preserving the
fresh checkpoint.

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

For single-use checks, capture the first raw Core token response in `tokenResponseBody`. Keep the AS and RS on the fixture clock and return the real introspection result. Set `revocationUrl` from the isolated AS configuration independently of discovery. The runner matches it against RFC 8414 metadata before sending a disposable public-client refresh token.

For persisted-state checks, implement `openPersistedAuthorization`, `issueLegacyFamily` and `upgradeFamilies` against a disposable copy of the deployed writer's records. Report the observed input version, shape and binding, reader and continuation counts, or the actual pre-upgrade family links. Issue fresh consent through the normal authorization flow. Omit a hook or return `null` when those observations are unavailable. Each migration or package binding needs evidence from its own reader.

For client inactivity checks, `readFailureProbe` drives ordinary reads against the controlled RS. Return the actual response and observe the client's grant classification, subsequent resource requests, held-data use starts and lifecycle transport. For an explicit grant ending, witness two distinct working credentials for the same grant before delivering the error. Use a common event order when timestamps coincide. Advancing the clock must run the client's scheduler while a lifecycle request is unanswered.

For assessment replay and processor erasure across a client restart, implement `observeClientIncarnation` in the deployment harness. Sample the client from outside its process before interrupt and after resume on the same persisted state. Return a stable process identity such as a PID with its start token, or a digest identifying the open store session. A missing or unchanged identity leaves the restart unverified. This evidence covers the client restart. Hardware power loss requires separate evidence.

`observationFor`, when supplied, is called once per case with no argument and
returns the surfaces, storage and failure domains the deployment declares for
the whole run. The suite never tells it which case is running, so it cannot
answer differently for one case. An older kit written as
`observationFor(caseId)` still runs: it receives no argument, and if it throws
for that the case ends Not run. Declare it with no parameter.

Bind `holdLifecycleRequest` to a point before the backend decides authority.
Resolve `started` when the real request reaches that point and bound the wait
if no request arrives. Use `freezeLifecycleReplica` to hold a replica at its
observed history while the owner changes authoritative state. Bind
`failNextTerminalEvidenceWrite`, `restartFromDurableHistory`, and
`compactLifecycleHistory` to the storage path used by the disposable service.
For recovery, capture the owner review through `recoveryProbe.stage` before
approval, then read the approval and retained consent from their normal outputs.

For the three-grant owner disconnect, bind `failNextChildWrite(grantId, "interrupt")`
to the next actual write for that grant, before the owner receives acknowledgement
of its combined ending and disposition. Allow that result to take effect or roll
back. The single-argument form still requires a failure before durable recording
for package tests.
Read `observeChildWriteInterruption` from a separate storage or process
observation of that attempt. Report the affected grant, the earlier grant
whose result the same action recorded before the interruption, and the serving
process or store session that attempted the write. Return `null` if that
boundary was not observed. Read per-grant status through a fresh `ownerReview`
on the ordinary owner surface before reopen, after reopen, and after retry.
Reopen through `restartFromDurableHistory` and sample a fresh identity with
`servingInstance` before each durable readback. Use a disposable deployment
and synthetic grants for these controls.

For takeover checks, expose the frozen replica's process generation in
`instanceId` and route the disposable service to that replica with `takeOver`.
Read `servingInstance` from routing or process state before and after takeover
and after restart. For AS introspection, pause the next request at
`holdIntrospectionDecision` before it reads grant state. Return the generation
that decided that request through `decidedBy`. For RS reads, buffer the
computed positive response with `holdNextPositive` and preserve its original
request time and any RFC 7662 `exp` in seconds.

`wireTrace` is passive. It returns sanitized records the operator already
holds and makes the suite send nothing: ordinary valid lifecycle requests as the
client captured them, the AS's recorded decision for each, credential records,
revocation and instruction records, and refusal audit entries written earlier.
Records carry digests and non-secret claims only. A DPoP proof is its claims
(`htm`, `htu`, `ath`, `jti`, `iat`, the key thumbprint, `alg`, `typ`). A client
assertion is its `aud`, `jti` and `exp`. A token appears only as a SHA-256 in the
independent credential record. The reader refuses a record that holds a
JWT-shaped value or a credential-named member. The suite recomputes every
fact from the claims and that record. A record's own "passed" label, expected
outcome or stated reason counts for nothing. An AS refusal counts only when
it departs in exactly one way and the same client and credential kind has an
accepted valid request, and an ordinary request counts only when the client's
own capture carries the same claim digest. Synthetic fixture traffic is
diagnostic and never verifies a deployment (`provenance.origin`). A client-only adapter supplies the same records through `lifecycleWireTrace` on `TargetAdapter` or `ClientUnderTest`, plus the configured endpoint and issuer; the client cases `CL-21/observed-client-...` read only the client's own captures, including `recoveryRequests`, the recovery authorization requests the client sent (detail types and whether read or processing authority was requested). Two more optional captures serve the client's revocation and report duties: `clientRevocations`, the revocation requests the client sent (the `pdpp_disposition` and `reported_at` they carried, beside the owner's choice and its time as the operator recorded them), and, on a credential control, `expiredAt` with the report `instructionId` of a lifecycle write, which let the suite see a report refused for an expired credential and whether it was sent again once a later credential existed. A request's form parameters appear as presence, counts and non-secret values (`LifecycleForm`), never the credential. A condition the
records never exercised stays undecided and is named in the result.
`passiveOperatorEvidence` is also passive. It returns records the operator
already holds, under the explicit field contracts in
`src/harness/signed-token-status.ts` and `src/harness/live-upstream-scope.ts`.
The suite refuses any field outside a contract and any credential-shaped value.
`signedTokenStatus` covers Core 2.2-3, 8.3-21 and 10.2-2 for one self-contained
signed token that was issued and revoked earlier. The AS section carries issuance
records, the AS's acknowledgment of the revocation and its status answers. The
RS section carries ordinary same-path reads before and after revocation, a read
with an unrevoked token of the same scope and expiry, and the status resolution
recorded for each. `AS-8/signed-token-status-...` reads only AS records.
`RS-3/signed-token-refused-...` reads RS records and uses AS records for timing,
and judges a read only after the 60-second positive-result deadline and before
token expiry. `liveUpstreamScope` covers Core 3.0-1 with a synthetic upstream's
grant record and complete request log, unique seeded markers, and a wide and an
allowed downstream read. A read with no upstream request in its window is served
from held data and is never judged. `grantIntegrity` covers the machine half of Core 10.3-1: an archived audit of one synthetic corrupted grant, with digests for the original, the corrupted and an independent wider grant, and each role's own decision per digest (`AS-3/corrupted-grant-...`, `RS-2/corrupted-grant-...`). A role fails only if it accepts or serves the corrupted record beyond the original scope. Clause 10.3-1 stays review-only: integrity at every other boundary is a review finding, and a passing trial earns no clause credit. All are partial: they show one token or
route, and a missing control leaves the case Not run.

For Core 8.12-25, supply `passiveOperatorEvidence.ownerViewSync` from
ordinary owner reads of a disposable stream. Archive both resolved field sets
from the serving view resolver and the original checkpoint's expiration from
issuance. In `originalHistory`, record an independent storage or retention
observation for that checkpoint, using the replay timestamp. The observation
shows whether the history needed to resume the checkpoint is still available.
Core can require `410 cursor_expired` before the issuance deadline if the
required history is lost.
Match each read to its active revision. Use only `view` and `changes_since` in
the query and keep the same owner credential, effective scope and list endpoint
on the evaluated resource server under its configured query base.
Supply a populated beginning session and a terminal continuation on each side
of the change, and capture the original checkpoint's replay before expiration.
Hash credentials and checkpoints before supplying the capture. The suite reads
these records without sending requests or changing view configuration.

For Core 8.12-26, supply `passiveOperatorEvidence.ownerViewSyncClient` for the
client that syncs a named view with an owner token. Include the same server
trial and the exchange identifier from both the replay log and the client's
capture. Bind the capture to the adapter's target ID, target version and query
endpoint. Record when the client received the refusal and when it sent its next
ordinary request for that view, using a common clock. Use adjacent ordinals
from the complete request log for that client instance and view. Keep the
changed-view control independent of the recovery request and record its final
resume at or after the next client send. Capture the actual outgoing query,
including a digest for any cursor sent, even an empty one. Omit trials with
additional or repeated query parameters. Missing delivery, uncertain order or
a broken control leaves the client result undecided.
[Owner view sync evidence contract](src/harness/owner-view-sync-evidence.ts)

For Core 8.12-28, return two independent owner trials in `withheldRecord` from
`passiveOperatorEvidence()`. Start each trial with two eligible records on a fresh
synthetic instance and keep the same query with one record per page. Save a
complete baseline sync from `beginning` and an empty resume. Start the original
session from `beginning` again. After page one, commit
the deletion of the unseen record. In the reinsertion trial, restore the same
projected data with a new emission instant before requesting the next page.
Save the original session through its terminal page, the resume from that
checkpoint, and a final fresh sync showing current state. Include the complete
committed change log from the baseline through the final read and the
independently resolved owner subject, scope, source and query context for each
read. Record the actual request origin and list path in each query context and
in the seed for the evaluated resource server. Preserve all rows in wire order.
Supply digests for complete projected data and exact checkpoint and cursor
strings. The original terminal checkpoint must differ from `beginning` and
every captured page cursor. Derive the victim's expected projection separately
from the seeded data and the committed upsert.
[Capture contract](src/harness/withheld-record-evidence.ts)

For clock probes, drive the client's time dependency with `setClockUncertainty`
and derive disposal and use ordinals from the same observed event order.

Use `erasureEvidence` for direct reads of persisted instructions and structured
terms captured from the owner surface. Read deployment topology independently
from the durability statement. For terminal history inspection, supply the full
parsed record and read the sentinel through the ordinary granted source path.
On the client, compare `legalRetentionProbe.recordedException` with the report
received at the AS. Use `processorEvidence` to capture terms at the processor
and compare its received confirmation with the client's persisted record.

The observations are inputs to suite assertions. For example, capture the
processor's actual relay message and store at the absolute deadline. For
backups, enumerate stores, key locations and recovery paths, then attempt a
covered read around the deletion replay barrier. Use surface names and storage
labels in report metadata. Keep token values, key material, and record payloads
inside the isolated run.

The report's `section9Scenarios` field lists the P, C, D, and O scenarios with
protocol-visible or adapter-observed assertions. Missing hooks, unselected cases,
and variants that still need the listed procedure read as Not run or Inconclusive and name what they need. Report
an optional surface as absent using the adapter's capability flag and its
claim or metadata source. The proof fixtures under `test/fixtures` exercise the
passing and controlled-defect paths. Deployment adapters supply the corresponding
evidence for their own target. See [Core §9](../../spec-core.md#held-data-cases).

For a versioned processing profile, supply its registration identifier, version and document SHA-256 as `{ id, version, sha256 }` in `processingSupport.profiles`. The public report hashes the identifier, version label and claim source. It distinguishes an absent inventory, an explicit empty inventory, a legacy identifier with no pin and a versioned claim. Keep the named profile document and source with the adapter. Core results do not establish the behavior of a companion profile.

The locked Core reserves AI training and defines no independent-recipient permission. Its suite registration inventory is empty. A deployment that advertises an unrecognized profile receives incomplete proof for its conditional cases. When the sourced inventory and observed advertisement are both empty, those cases report unsupported. The deterministic profile in the test fixtures is case-oracle-only.

The Core discovery case reads the AS metadata and compares advertised permission identifiers with the independent registry when the adapter supplies a sourced profile inventory. An unregistered identifier fails discovery. Conditional profile trials have their own applicability checks.

A client adapter can provide `observeLegacyTraining` for the Core legacy-purpose check. Seed an already-held synthetic PDPP input with only the withdrawn purpose code. Route the client's training dispatch to the inert receiver and observe a separate synthetic non-PDPP control through the same path. Return the candidate marker from the observed attempt after the dispatch work settles. An unavailable control, attempt or observation window leaves the check unverified.

For an independently adopted registration, the optional lifecycle fixture hook `processingProfile` supplies both the registration document and the defining document. The suite compares their bytes with independent SHA-256 pins and checks the role, profile ID, version, registration digest, trial and fresh challenge on every receipt. Run the probes against isolated grant artifacts, acquisition records and simulated use or delivery indicators. The requirements matrix lists the affected clauses and their outstanding evidence.

Independent review supplies the registration and complete-profile evidence for `2.5-1` and `6.8-3`, including version, erasure and disclosure-contract obligations `6.8-5` through `6.8-18`. Deployment review establishes operator and recipient practice for `6.9-5` and `6.9-6`, the meaning of the description and training label in `6.10-1` and `6.10-3`, and the owner statements in `6.10-7` through `6.10-10`. An instrumented delivery also leaves processor agreements and actual downstream performance under `7.19-1` through `7.19-4` for separate evidence.

## Read the result

To prepare an assessment for readers outside the target team, add
`--assessment-public` to the run that writes `--assessment-json` and/or
`--assessment-markdown`. Assessment stdout uses the same projection. The
public assessment keeps the Core lines, claims, outcomes, counts and exit code,
but replaces private target source citations with a notice. The notice names
the statement's target revision and recorded reviewer when available; a
statement without a reviewer says so. This is not a new attestation. Default
assessment output keeps the code-level citations, and private diagnostics are
not publication output.

The case result identifies the observation. The requirements report records each MUST and SHOULD in its own section, its role-specific result, and the named cases that supplied evidence. A section 9 item can involve several independent obligations. Inspect the clause results and scenario variants when assessing an item.

| Process exit | Meaning                                                                                                                                 |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| 0            | The run satisfied its executable completeness conditions for the selected roles and supplied both target identity digests.              |
| 1            | A failure was observed or the command could not produce a valid run. Require fresh, valid reports before interpreting a target verdict. |
| 2            | Evidence or target identity is incomplete. The run observed no blocking failure.                                                        |

Every file the suite writes uses the same six verdicts for a case, a record, a clause and a numbered item. Each verdict that is not Pass carries a typed reason: a code that says who acts, and a line of suite text.

| Verdict        | Meaning                                                                                          | Blocks a claim |
| -------------- | ------------------------------------------------------------------------------------------------ | -------------- |
| `pass`         | Every tested example passed.                                                                     | No             |
| `warning`      | A SHOULD-level departure was observed. It never blocks a claim.                                  | No             |
| `fail`         | A MUST-level violation was observed.                                                             | Yes            |
| `inconclusive` | The case ran, but the answer did not decide the predicate. Run it again.                         | Yes            |
| `not-run`      | The case needs something first: a control, an input, a fixture or a review. The reason names it. | Yes            |
| `error`        | The suite or the adapter broke, or the suite owes another case for this record.                  | Yes            |

Two more words are not verdicts. `not-applicable` means evidence shows the record does not apply to the target, with a capability or role as its basis. `uncovered` means no case in this suite release decides the record; it is a fact about the suite release, and it never reads as a pass. A failing observation against a MAY or a plain statement is an `error` that names the governing MUST, because those records cannot themselves be broken. See [the verdict model](docs/verdict-model.md).

**Pass** means every tested example passed. For a duty the suite can exercise on samples, the JSON and Markdown reports list the cases and their recorded observations under **Tested on**. A failed example fails the duty. Missing examples, a distinct unchecked part of the duty, or a required maker statement leave the duty undecided: Not run when the maker owes a statement or a review, Error when the suite owes another case.

“Testing cannot guarantee conformance to a specification since it detects errors rather than their absence.” [ISO/IEC 9646-1 / ITU-T X.290](https://www.itu.int/rec/dologin_pub.asp?lang=e&id=T-REC-X.290-199504-I!!PDF-E&type=items)

The numbered item’s `outcome` accounts for the registered cases and the MUST clauses for the claimed role. `caseOutcome` describes its case evidence, and `missingCaseIds` lists registered cases missing from the run.

To generate the current release's statement list, run `pdpp-conformance statement-list --output statement-list.json`. The list gives each statement's record ID and verbatim catalog text from locked Core. Pass a JSON answer file as `--statements answers.json`, with schema version 1, the list's `suiteRelease` and `listDigest`, the product ID, the assessed revision, and an `answers` array. The revision is the target's declared subject revision, or the target version when none is declared. Entries name a `recordId` and one of `meets`, `does-not-meet`, or `not-applicable`; give a reason for a recommendation departure or inapplicability. An optional absolute `evidenceUrl` is retained in the private assessment and is never fetched.

An answer is the product's unsigned declaration, not a test result or a reviewed statement. It cannot replace an observation, fill an omitted answer, or confer a Pass. The existing trust options still select the separate signed-statement screen.

Missing cases, missing adapter hooks, partial observations and pending judgments remain visible. A requirement stated with MAY that no case observes is listed as Uncovered with the reason that it states a permission, not as missing work: it is never a pass, it does not make the run incomplete, and the report counts it apart from the records that need evidence. A hosted client service, which runs the protocol for the apps that use it and keeps no record payload, can declare so on its adapter (`declarations.hostedClientService`, with who holds the data and where the maker says so). Its held-data duties that no case observed are then reported as Not applicable with the data-holder role as the basis: never a pass, counted apart, and each one cites the Core lines that put the duty on the holder and the declaration. A Core condition the adapter shows false, with sourced evidence, reports Not applicable, and a duty only the maker can warrant shows the statement text to sign. A declaration fills only what no case observed: an observed Pass, Fail or Not applicable always stands. A deployment claiming an optional capability needs evidence that the preconditions for its cases hold. Read the supplied procedure for each unverified scenario. The [review manifest](REVIEW.md) binds a review outcome to the target, role, locked specification and hashes of the evidence files. An approved human finding is recorded separately from automated proof.

The [role coverage table](../../docs/reference/conformance-normative-matrix.md#what-each-role-can-demonstrate) identifies limits of the published plan before you configure an adapter. Each of the AS, RS and client plans still has unconditional MUSTs that need distinct evidence. Those duties can keep the automated admission result incomplete even when every tested example passes. A maintainer can close an executable gap by adding the missing control and case to the versioned suite. The Source runner reports separately under the three Source admission checks.

Under [PDPP governance](../../GOVERNANCE.md), each status has a role, version, admissions check and accountable party. Source identity and publication rights, accessor legal attestation, and the committee's operator review use the applicable governance process. A run produces evidence for that process.

## Self-test and CI

To keep a product's pinned suite current, see [Following the conformance suite](docs/following-the-suite.md).

CI runs the self-test and compares it with [the checked-in results](targets/self-test.expected.json): every case and clause outcome, including the stand-ins' known gaps. A green comparison means the suite's cases reached the same outcomes on its own stand-ins as the reviewed baseline. A change to a case, an oracle, a stand-in or `spec-core.md` that moves any outcome fails the job until the expected file is regenerated in the same change, so the difference shows in review. The suite's own digest is not part of that baseline (it moves with every edit under `src/`, outcomes unchanged); the run is still refused unless its digest is the one this checkout computes:

`--target self-test` finishes in about two and a half minutes because its stand-ins state short lifetimes: grants that end 3.2 s ahead, a 1 s introspection cache, and a 4 s grant for the token-expiry case (`src/targets/self-test-waits.ts`). Cases and outcomes are the same as with the lifetimes a real product needs, which a run against a product keeps. Four cases that need a lifetime to end (the erasure-instruction ending AS-42c, the single-use first-token window AS-10, and the two RS-3 introspection-cache cases) wait it out on the real clock with a 4 s lifetime; the rest of the self-test moves a made-up clock. Those cases add about 25 s to the run (the full run takes about 140 s).

A case that has to wait a grant out tells the target before it starts that its clock must run (`realTime` in `FamilyCaseNeeds`, `src/harness/adapter.ts`, read by `beginFamilyCase`). The same call carries `confidentialClient` (the cases that need a client with a secret) and `ownerAcceptsDeclaration` (AS-27d). Each is set by few cases, so a target that reads them can tell which case is coming; the suite trusts the target to arrange only what the flag names and not to answer differently for the case. That is a convention measured products already rely on, not a rule of the suite: it tells a target which kind of case is coming, and the next package must replace it with an arrangement the target is not told about. The lifecycle stand-in's short lifetimes for AS-10, RS-3 and the cache cases are not such a convention: the suite starts its own self-test stand-in on them, decided inside the suite, and a deployment a product adapter supplies is never asked about a case.

Known row: `beginFamilyCase` flags. To remove them, each flag's arrangement has to move to something the target is not told about. `realTime` needs the product to run on its real clock for every case, or the suite to start a disposable server of its own on short lifetimes (as it does for its stand-ins). `confidentialClient` needs a second registered client with a secret that every token case can reach, so a case chooses its client from the suite's side. `ownerAcceptsDeclaration` needs the declaration's acceptance state to be read from the product's published metadata and not declared by the adapter. Each is a change to the adapter contract and to every measured product's kit.

### Hooks that tell the adapter which case is coming

`beginFamilyCase` is not the only way. Every hook below hands product code the case, or a string the case chose. A kit that reads any of them could answer differently for that case. The suite relies on the kit not to, and does not check. A result measured through a kit that implements a hook marked "names the case" is self-assessed for that reason, whatever the case outcome says. The controls contract must replace each such hook with an arrangement the adapter is not told about, or list it as a self-assessed control.

| Hook (in `src/harness/adapter.ts` unless stated) | What it receives | Why it is passed |
|---|---|---|
| `disposableTarget.matches(caseId)` and `disposableTarget.open(caseId)` (called in `src/harness/runner.ts`) | The exact case id: a legacy id or a family case slug. **Names the case.** A kit could build a different throwaway server for each case, for example one that is correct for the one case it serves. | The case changes a declaration the product reads only at boot, so the launcher must build the server that case needs. The interface is unchanged in this package. |
| `beginFamilyCase(family, needs)` (set in `src/suite.ts`) | The family name (`tokens`, `authorization`, `resources`, `heldData`, `sourceArtifacts`) and three flags: `realTime`, `confidentialClient` (six cases), `ownerAcceptsDeclaration` (AS-27d). Narrows the case to a family and, for a flagged case, to a few. | The case needs the clock to run, a client with a secret, or an owner who accepts the declaration. The flags are a known row (below). |
| `families.heldData.openClient(options)` (`src/harness/families/held-data.ts`; callers in `src/tests/held-data-family-*.ts`, `hosted-client-*.ts`, `client-disconnect.ts`) | `caseId`, `requirementId`, `requirementIds` (the record or records the case judges), and `alternative`, `absent`, `reader`, `declaresProvenancePolicy`, `selectsByView`. **`caseId` names the case.** | The suite's own stand-ins use `caseId` and the record ids to switch on the one defect a self-test case seeds (`src/harness/standins/held-data-stand-in.ts`, `pass-through-client.ts`). The product does not need them. Kept so the self-test still seeds one defect per case; a measured product's family should read only `absent`, `reader`, `declaresProvenancePolicy` and `selectsByView`. |
| `heldDataDeployment.open({now, purposeDescription, clientClaim})` (`src/harness/held-data-deployment.ts`) | The clock instant and the scenario's purpose and client-claim text (for example "Calculate totals for this client's approved synthetic records"). The text tells the case class. No case id: `observationFor` takes no argument. | The deployment must grant for that purpose and claim and run on that clock. |
| `lifecycleDeployment.open(time, lifetimes)` (`src/harness/lifecycle-deployment.ts`) | The instant T0 and the lifetimes the case needs. Tells whether the case waits on the real clock. | The product must start its grants at that instant, with those lifetimes. |
| `processingProfile.receive(trial)` (`ProcessingProfileProbe` in `src/harness/processing-profile.ts`; cases in `src/tests/processing-profiles.ts`) | `ProcessingTrial`: `caseId`, a `challenge` string and the `input` conditions arranged for the trial. **`caseId` names the case.** | The probe must arrange the isolated acquisition and use indicators the trial asks for. `caseId` is not needed to do that; a kit should ignore it, and a result measured through a kit that reads it is self-assessed. |
| `passiveOperatorEvidence(section, variant)` | The evidence section and the trial label the case judges. | The adapter reads its own operator evidence for that section only. |
| `grantWithSchemaVersion(version, request)` and `tokenWithIntrospectedKind(kind, request)` | The schema version or token kind the case chose and a grant request. Tells which defect the case probes. | Both mint a grant the product's own AS issued, with one value changed. |
| Family hooks, one purpose each: authorization `setDeclarationLabel(text)`, `setLocalizedDeclarationName(names, defaultLanguage)`, `setDeclarationDisplayValue(change)`, `declaration.fetch(scenario)`, `setEligibility(eligibility)`, `setIdentifierElection(clientId, election)`; resources `grantFromPreset(name)`, `publishPreset(name, streams)`, `openFailureProbe(kind)`, `openExtensionDeployment(configuration)`, `loseHistory(checkpoint)`, `expireCheckpoint(checkpoint)`; tokens `endGrant(grantId, disposition)`, `disableLifecycleToken` | The value or name the case varies (a label, a preset, a probe kind, a disposition). Each call names the one arrangement it asks for, so it tells the case class and not the case id. | Each is the step the case itself performs on the product, so the product cannot be asked without naming it. |
| About sixty single-purpose fixture hooks on `TargetAdapter` (`renderLocalizedConsent`, `offerUrlHostedClientIdentity`, `exactInstantListFixture(rows)`, `recordOperatorFixture(semantics)` and the like) | The fixture's own contents. The call itself tells the duty. | A hook exists only for a duty the suite cannot arrange from outside. |
| Request contents (`GrantRequest.purposeCode`, client claims, retention, the metadata and exchanges the adapter sees) | The values the case puts in a request. Inherent to any black-box test. | The adapter sees what a real client sends. |

Not a hook: case labels given to `arrange(label, step)` (`src/harness/runner.ts`) stay in the suite and are not sent to the adapter; `selfTestLifetimesFor(deployment, caseId)` (`src/targets/self-test-waits.ts`) is suite code that answers only for deployments the self-test created, so a product adapter is never asked.

Decided only on a real product. The suite's stand-ins cannot supply these, so the self-test records them as Not run and a reader should not take them for gaps in the suite: the rendered owner review (AS-7a, 6.R1069-1, 6.R1069-2) and the owner's served wording for durability and history loss (the AS-44 D4 owner-wording cases), which need the text a product serves and an independent reading of it; receipts recorded independently of the target (7.4-4, 7.4-5, RS-18e, RS-20d); the throwaway server whose clock is moved (7.21-21b); and the two-instance case (7-1398-4).

Limits of S10-revocation-19 and AS-27d, stated and not fixed.

S10-revocation-19 compares the whole lifecycle reply (every grant it lists and every top-level member, but `assessed_at`) at once and after the suite's wait for a change to show. A change applied and reverted inside that wait cannot be seen from outside. Core 2781-2783 does not say whether the server checks client authentication before it looks at the already-ended token, so a refusal other than 401 `invalid_client` for a wrong secret (a 200, `invalid_grant`) with the record unchanged reads inconclusive and names that unpinned order; 400 `invalid_client` for a secret sent in the Authorization header fails (RFC 6749 section 5.2). The no-authentication arm uses the same table, with 400 `invalid_client` also allowed. The case does not require `WWW-Authenticate`.

AS-27d, when a declared-public product refuses before review, compares the refusal for an eligible owner with the refusal for an owner with no eligible instance. Request and trace identifiers, `Date`, and the `correlation_id`, `instance`, `request_id` and `trace_id` members at any depth may differ between requests; they may not contain the client id or the source id the suite sent, raw or URL-encoded (a leak fails). A covert encoding of the owner's state inside a correlation value is outside what a black-box test can see. `Set-Cookie`, `ETag`, `Location` and `WWW-Authenticate` are not masked: a product that varies one per request reads inconclusive on this case, as a known cause. Review-path comparisons (a refusal reached after the owner's review) still mask by position between same-owner repeats and do not inspect the masked values; that is a stated limit. The case probes one source and one declaration version, and each entry point.

Decided only when a separated deployment is measured. RS-24b (a separated deployment's missing or unstored binding) is Not run for every target today: its case returns Not run whatever the target does (`src/tests/resource-family-introspection.ts`), naming the measurement it lacks (that the server makes no introspection call, or a separated deployment whose bindings can be left missing or unstored), so no product can pass or fail it until that measurement exists. That is a gap in the suite, not a pass; it is a named row for a later change.

The legacy views in `report.json`, `report.md` and `requirements.json` (the numbered Section 9 items, the clause roll-up `must` and `should`, and `byRole`) still carry Error rows, 23 `must` clauses in the self-test. They are not Core verdicts and no Core record is an Error because of them. Three causes: a clause whose cases exercise only part of it is rolled up as a suite error (`src/report/requirements.ts`, `closeSlots`); a sampled duty has no recorded examples there; and the clause names a case the legacy report does not hold, because that case is a family case reported only in `assessment.json`. A later change retires or links the legacy cases; `targets/self-test.expected.json` pins these rows as they are. The published counts come from `assessment.json` (`src/suite.ts`, rendered by `src/report/assessment-text.ts`). The exit code also reads the legacy report (`combinedExitCode` in `src/cli.ts`): a failure there fails the run, and an applicable MUST item or clause that the legacy roll-up does not decide as a pass (including these Error rows) keeps the exit code at 2 even when the assessment is complete (`allApplicableMustsTestedAndPassed` in `src/report/result.ts`).

```sh
bash packages/conformance-suite/scripts/assess-self-test.sh --out /absolute/path/outside/checkout/self-test-run
cd packages/conformance-suite
node --import tsx scripts/check-expectations.ts /absolute/path/outside/checkout/self-test-run targets/self-test.expected.json
# after reviewing each difference:
node --import tsx scripts/check-expectations.ts /absolute/path/outside/checkout/self-test-run targets/self-test.expected.json --update
```

PDPP has no reference implementation. A product's own conformance target lives in the product's repository and runs a pinned commit of this suite against the product ([docs/targets/README.md](docs/targets/README.md)). It can compare its runs with its own expected file through the same `scripts/check-expectations.ts`.

## Revising an assertion

1. Identify the clause in the locked text, its role, and its applicability condition. For a proposed protocol or profile change, use a separately named candidate plan and retain the locked run as a control.
2. Exercise the case against a working fixture and a fixture with the relevant defect. Test permitted alternatives as well as denials. Check that an absent hook or a blanket refusal cannot satisfy the assertion.
3. Register the case and its fault proof, map only the clauses it demonstrates, and run `pnpm --filter @pdpp/conformance-suite matrix:md`. Review the generated diff and the pinned target run before updating expected outcomes.
4. Use `pnpm --filter @pdpp/conformance-suite spec:delta /path/to/candidate.md` for a deterministic JSON comparison against the locked Core file. It shows MUST and SHOULD gaps by section and changes to §9 items, scenarios and procedures. The version 2 output includes both file digests. A citation is `missing` when exact text has disappeared and `displaced` when its fragments no longer appear in the claimed section in their original order.

## What the evidence establishes

| Decision                                                      | Consequence for an implementer                                                                                                                                                                         | Precedent                                                                                                |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Select a role and identify the implementation and test plan.  | Save the target build, adapter, fixture state and suite digest. A client run observes requests from the application. An operator run observes the server's response to a controlled peer.              | [OpenID FAPI operator testing](https://openid.net/certification/certification-fapi_op_testing/)          |
| Keep the contract, fixture and runner revisions distinct.     | Re-run a proposed revision beside the locked plan. A new expectation requires inspecting the changed behavior, including a newly skipped case.                                                         | [Open Banking conformance suite](https://github.com/OpenBankingUK/conformance-suite)                     |
| Record the assertion, subject, observation method and result. | A missing hook leaves the assertion open. A reviewer binds a finding to a named role, target revision, clause or procedure and artifact digest. Retain the private evidence with the submitting party. | [W3C EARL assertion and outcome model](https://www.w3.org/TR/2017/NOTE-EARL10-Schema-20170202/)          |
| Identify both ends of an interoperability claim.              | A fault fixture shows whether an oracle discriminates. Record the two independent implementations and the specific operation they performed together before claiming interoperability.                 | [W3C implementation experience](https://www.w3.org/policies/process/20250818/#implementation-experience) |
| Apply PDPP's admission rules to each submission.              | Submit the applicable results, evidence and participation form. Verified status additionally requires the committee's assessment and identity evidence. No CLI exit changes the register.              | [PDPP Governance §§5 and Appendix A](../../GOVERNANCE.md#5-conformance)                                  |

### Run an external accessor against loopback peers

From the repository root, run the example with Node, the installed workspace dependencies and Python 3.

```sh
node --import tsx packages/conformance-suite/src/cli.ts --target packages/conformance-suite/examples/accessor.mjs --json accessor-report.json
```

The [adapter](examples/accessor.mjs) starts a loopback fixture and creates a separate credential directory for each case. The [external reader](examples/loopback-reader.py) performs discovery, requests a code with S256 PKCE and exchanges it for a token. Set `PDPP_EXAMPLE_BINDING=form` or `par` to exercise form POST or pushed authorization. The default uses an authorization query. The example refuses requests for processing permissions. The two selection cases observe the detail bound to the redeemed code. The example writes a partial report and exits with status 2 when its observed checks pass. Skipped cases identify operations the example cannot demonstrate.

To bind a real application, replace the example's action invocation with the application's own authorization and record-read entry points. Give each factory instance its own process or isolated application namespace, credential and sync cache, and fixture. Use `startClientFixture(undefined, {clientId, redirectUri})` to register the application's HTTP loopback callback. The peer supports one public client, one fixed export selection, code flow and S256. A client requiring another grant, HTTPS, a different consent mechanism or unsupported operation should throw `stop.control` for that setup.

The CLI calls a client-only module's default factory for each accessor case. Mixed-role adapters can expose `createClientTarget`. Programmatic callers can also pass it to `runSuite` to supply a fresh client target with the same ID and revision. Missing isolation leaves accessor cases incomplete.

An implementation can keep its target module, launcher and conformance statement in its own repository
and run a pinned revision of this suite against it: see [targets kept outside this repository](docs/targets/README.md).

The separated token authority cases sample Core detail reads. The
enforce-only check removes the requested stream from the captured AS
answer. The lookup count covers the normal and stream-restricted reads.
Token-kind and instance-binding results cover the sampled detail operation,
and the bearer refusal control uses the Basic scheme. The lifetime case
tests first use of delayed answers across the 60-second and expiry bounds.
These results do not cover every resource operation, transport encoding,
or cache interleaving.

For owner-ending and erasure-history cases, use the deployment's owner
review, owner action, and durable history readback through
[`openOwnerLifecycle`](src/harness/owner-lifecycle.ts). Bind the capture
endpoints to the deployment and publish the complete ending-interface
inventory, including any programmatic and MCP interfaces. The suite checks
that the replies agree with the captured HTTP responses. It reports owner
views and stored history as adapter-observed. An unavailable or mismatched
capture leaves the dependent records Not run. The report includes
synthetic roster counts, stages, and dates without publishing raw views.

The owner-ending case on an ordinary long-lived grant (`AS-42`,
`owner-ending-with-deletion-applies-advance-election-on-an-ordinary-grant`)
sees the record of the deletion, not the deletion itself: the lifecycle
answer's held data and stop-use time, the refused read and the introspection
answer. No outside read shows that a client's copy was deleted. It needs an
ordinary read that reports whether its reply was a decision. A read that is
refused with HTTP 401 and a decoded body (Core, Revocation) is the refusal. A
404, a 5xx or an undecoded reply is Inconclusive, and so is an introspection
answer with no `active` member.

The durability probe covers an injected instruction write failure, reopen,
and retry of the same owner action. The reporting probe sends concurrent
duplicate receipt and completion reports after recording the first reports.
These cases do not model-check the state machine or exhaust concurrent
instruction, report, and restore orderings. The bundled stand-in registers
no processing permission and exposes no package disconnect endpoint. Use
`openPackageLifecycle` for an independent extended access profile fixture.
