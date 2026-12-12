# Measuring a hosted product that has no throwaway instance

Status: design, 2026-12-12. Read at `origin/lane/conf-suitebatch2-1211` (`9d66d51a43`). No code changed. Statements about the
suite carry a file and line. Statements about other programmes come from the research entry
`certification-programs/certification-programmes-bind-a-claim-to-the-deployment-tested-accept-applicant.md` in the
research corpus (quotes and accessed dates are there), and from two earlier entries named where used.

## 1. The problem in product words

A company that runs PDPP as a hosted service cannot hand the suite a copy of itself to boot, restart and wipe. Today the
suite's operator guide says "Use a disposable deployment with synthetic owners and records" ([OPERATORS.md](OPERATORS.md):3).
Such a company can still do most of what the suite needs: it can create a test tenant, register test clients, create
synthetic owners and records, and restart or reconfigure its own staging service. What it cannot do is let the suite
do those things. This page says how that company runs the suite, what the report then says, and what the register will
accept.

## 2. Expect it to work because

1. The control contract already lets every control be a binding or a tester step, and it turns a missing control into
   Not run guidance and never into Fail ([controls/README.md](src/controls/README.md):5, `performControl` at
   [perform.ts](src/controls/perform.ts):114-155).
2. Every programme read lets the applicant run the suite against the applicant's own system and publish the evidence.
   OpenID: "the party implementing a deployment of a product or service conducts its own review". CNCF Kubernetes: the
   applicant submits logs in a pull request. FIDO: the applicant self-validates on a tool hosted by FIDO.
3. The likeliest-wrong assumption was that leaders accept applicant-run results against a staging instance. The
   published rules settle it only in part, and the result changes the design:
   - OpenID, CNCF and FIDO accept applicant-run results. None of them says the instance must be production. None of
     them says it may be staging either; OpenID's pages are silent.
   - UK Open Banking says "certification will be against production environments unless otherwise agreed". UAE Open
     Finance (a draft) allows either, and a pre-production environment "should mirror the production environment,
     having the same architecture, network elements, and software versions".
   - OpenID's FAQ says "A different protocol endpoint is a different deployment and requires a separate
     certification". A result from a staging endpoint therefore certifies the staging endpoint. No programme read lets
     one environment's result stand for another.
   So the claim must name the environment that was tested (section 5). The "no throwaway instance" case is mostly a
   case of "no instance the kit controls": see section 3.
4. One premise in the brief is wrong in one place and the design depends on it. A hosted product can run the suite today
   with fewer results, but it cannot reach Registered with fewer results. Appendix A item 6a fails any required record
   that is not a Pass: `standing()` returns `missing` for a selected record without a pass
   ([admissions.ts](src/report/admissions.ts):459) and the role then carries the blocker "Required executable or eligible
   residual evidence ... is absent or does not pass" (admissions.ts:868). A Not run required record is such a record.
5. A second premise is also wrong. A tester step today does not pause the case for a person. Both call sites turn the
   tester step into a stop that ends as Not run, with the instructions as the reason
   ([lifecycle-case.ts](src/tests/lifecycle-case.ts):180-182, [peer-as-reads.ts](src/tests/peer-as-reads.ts):61-63).
   The instructions reach the tester only through the report. Section 4 proposes the change this design needs.

## 3. The instance the applicant provides

There are two honest options. The applicant names which one in the run.

| Kind | What it is | Leader that does the same |
| --- | --- | --- |
| `staging` | A persistent environment that is not production. It has its own data store, shares no data store with any production tenant, and mirrors production: same architecture, network elements and software versions. | UAE Open Finance draft: pre-production "should mirror the production environment". |
| `production-test-tenant` | A tenant inside production that holds only synthetic owners and records, created for this run. | UAE draft (certifying in production is allowed, with duties); UK Open Banking (production is the default). |

A product with neither cannot run the suite. OpenID's rule is the same in effect: it certifies an "online deployment".

An applicant that can create a fresh tenant for each run should do so. A fresh tenant gives the `deployment` control's
`reset` action. An applicant that must reuse a tenant gets no `reset`, and every case that needs a clean start reports
Not run naming `deployment`.

### The rule that no real user data is touched

1. The tenant holds synthetic data only. The suite builds the owners' records, grants and clients from its own fixtures.
   The applicant creates no tenant member from a real person.
2. The applicant states that the whole owner namespace the supplied credentials can reach is synthetic, including
   records the fixture did not list. This is the declaration the suite already requires before it sends an owner DELETE:
   "Set `multiInstanceOwnerNamespaceDisposable` only when the whole namespace reachable by the fixture's owner
   credential is disposable, including unlisted records" ([README.md](README.md):172;
   [multi-instance.ts](src/tests/multi-instance.ts):757-758 returns Not run without it). The declaration is the
   applicant's signed statement. The suite cannot verify it. The report labels it attested, not observed (section 5).
3. Proposed, not built: before any destructive case, the suite lists the owner's records and refuses to run if the list
   holds an id the fixture did not create. This check can show the presence of foreign records. It cannot show their
   absence in places the credential cannot see, so it adds to the signed statement and does not replace it.
4. A `production-test-tenant` run also carries UAE's duties: the applicant revokes the test credentials after the run
   and obtains any customer consent its own terms need. OpenID gives the same advice for logs: they "may contain client
   credentials, private keys, and other potentially sensitive data", so revoke before submitting.
5. Credentials come from environment placeholders and never enter a shared report ([README.md](README.md):103, :36).

## 4. Per control in `pdpp-conformance-controls/1`

The contract lists eleven operations ([v1.ts](src/controls/v1.ts):191-258). `deployment` through `peers` are audience
`server`. `app-driver` is audience `client`.

Three ways to satisfy a control without a throwaway instance:

- **Binding.** The applicant writes an adapter binding that calls its own tenant APIs. This is the automated route and
  it is observed evidence. It works today.
- **Awaited tester step.** A person performs the action in the tenant, confirms, and the suite then observes the product
  from outside. The person's confirmation is only a go signal. The pass still rests on the raw product response, as
  rule 8 of the build rules requires. This does **not** work today (section 2, item 5). It is the one suite change this
  design asks for. Leaders: OpenID shows "the instructions in the blue box at the top of each test" and tests where the
  tester logs in by hand, "more than once" in some; Inferno's g10 kit has the tester revoke a token by hand and then
  runs automated checks on the result, and shows a modal wait with a 300 s default timeout.
- **Signed statement.** Only for duties no test can observe. A statement "never changes an observed outcome" and "never
  covers a required executable observation" ([attestation.ts](src/report/attestation.ts):5-8). It closes a statement
  slot and nothing else. Leader: Inferno's g10 kit treats the refresh-token lifetime as an attestation, because
  "automated tests cannot determine how long the refresh token remains valid".

If none of the three is available the control is Not run. That is already the suite's behavior.

| Control | How a hosted product satisfies it | Works today? | Leader that does the same |
| --- | --- | --- | --- |
| `deployment` (boot, reset, tear-down) | Replaced by the tenant of section 3. `boot` and `tear-down` become the applicant's own provisioning outside the suite. `reset` is a fresh tenant per run. The observed identity, roles, topology and components come from the applicant's deployment manifest ([REVIEW.md](REVIEW.md):10-14). | Yes, as a binding that returns the manifest values. | OpenID names a "Deployment" and a version, and for SaaS suggests the current month and year. CNCF Kubernetes lets a hosted platform use the same procedure as any other product. UAE mirror rule for staging. |
| `clients` | Binding that registers the suite's synthetic clients through the product's registration API, or clients registered by hand before the run. A hosted client needs a public client-metadata URL on the suite side. | Yes. | OpenID: "manually register three clients" with a per-applicant redirect alias, if no dynamic registration. |
| `identities` | Synthetic owners and a second subject created through the tenant's ordinary sign-up or admin path. Credentials arrive as environment placeholders. | Yes. | OpenID FAPI testing: two clients and a test user; "a dummy / reference account can be used" for UK Open Banking. |
| `declare` | The tenant's publisher or owner surface installs or reads the declaration, by binding or by hand before the run. | Yes for pre-arranged declarations. Revise-then-read inside a case needs a binding. | Inferno g10 ships a simulated server and synthetic data so that the tester does not invent a fixture. The suite's own fixtures play that part here. |
| `seed` | Synthetic records and blobs created through the product's ordinary producer path. A collection run with success, failure or confirmation needs a binding. | Yes by binding. | Same as `declare`. Inferno's public instance is "not for use with sensitive data or Protected Health Information". |
| `owner-review` | An awaited tester step with a screenshot, or a binding that drives the tenant's review page with a headless browser. The suite captures the HTML or image the owner saw. | Binding: yes. Awaited step: no. | OpenID asks for screenshots as test evidence and has the tester log in by hand. |
| `lifecycle` (end, withdraw, erasure, narrow, disable token, show ending) | Binding that calls the tenant's owner or operator action, or an awaited tester step that uses the same action and captures the ending view or receipt. | Binding: yes. Awaited step: no. | Inferno g10: the tester revokes by hand; the suite then checks the revoked token and the refresh. |
| `clock` (advance, declare test lifetimes) | The suite cannot move a hosted product's clock. Use the contract's second route: the applicant sets short lifetimes in the tenant and gives them as `declare-test-lifetimes` inputs, and the case waits in real time. A lifetime that is too long to wait for is a signed statement on its statement slot. | Short real-time waits and the lifetime declaration: yes by binding. | OpenID's suite really sleeps (a 30 s and a 62 s wait are examples) and has no control over the product's clock; Inferno g10 attests refresh lifetime. Source: `pdpp-conformance/openid-inferno-g10-kubernetes-and-complement-conformance-suites-wait-in-real-tim.md`. |
| `restart` (stop, restart, restore from backup) | The applicant restarts or restores its **staging** service itself. This is a binding if the applicant can script it, otherwise an awaited step. The observation is the product's own state after return (`state: "ready"`, `persistedState`). Restore paths the product does not detect are declared in `detectedRestorePaths`; the case is then Not applicable under Core 1814 ([controls/README.md](src/controls/README.md):41-51), which is no change to the suite. A `production-test-tenant` run cannot do this control and reports Not run. | Binding: yes. Declared paths: yes. Awaited step: no. | No programme read prescribes a restart. FIDO forbids "rebooting (including crashing), reconfiguring ..." during self-validation, which is the opposite rule (departure D3). CNCF skips tests "which may be disruptive" unless it is the certified-conformance mode. |
| `peers` (bind external AS, issuer, upstream, companion RS, declaration host) | The product must reach the suite's peer. The applicant allows the suite's egress address or a public tunnel to the peer and binds the peer in tenant configuration. If the product filters outbound calls to private addresses, the declaration-host redirect cases are Not run. | Binding: yes if the peer is reachable. | OpenID: "Allow outgoing calls from the suite's IP" and a unique redirect alias per applicant so that other users do not interfere. |
| `app-driver` (client only) | Applies only when the hosted product is a client. The applicant drives its staging app through the action and captures what it displayed and stored. | Binding: yes. | OpenID RP certification takes "log files, screen captures ... or both" as evidence. |

## 5. How the result is marked and what the admissions check accepts

### What exists

- A report names its subject and the evidence pins ([subject.ts](src/report/subject.ts):19-24). The pins are artifact
  digests, a configuration digest and the party.
- A review packet records `deploymentScope`, one of `test-deployment` or `matches-supplied-production`. The second means
  only that the tested pins equal a production release the caller supplied; "Production itself was not observed", and
  "the label never says production" (subject.ts:33-39, :141-166; [review-evidence.ts](src/report/review-evidence.ts):334).
- Each control call is logged with its operation, how it ended and a `binding` of `deployment` or `case`
  ([perform.ts](src/controls/perform.ts):130, :138).
- Evidence modes are `observed`, `judged:maker`, `judged:programme` and `attested` ([verdict.ts](src/report/verdict.ts):16).

### Marks this design asks for (proposed)

1. **Environment kind** in the subject block: `staging` or `production-test-tenant` (section 3), an opaque tenant id,
   and the build. The build is the artifact digests where the applicant can state them. Where it cannot, it is a
   deployer-signed statement of the version and the date, which is OpenID's rule for SaaS (month and year).
2. **A per-control mode**, taken from the control call log and extended: `binding`, `awaited-tester-step` or `not-run`.
   A reader can then see which results rested on a script and which on a person.
3. **Scope.** `deploymentScope` stays `test-deployment`. A hosted applicant may supply its production release pins to
   reach `matches-supplied-production`. That label means digest equality and nothing about what production serves. The
   register entry names the tested environment and does not use the word production for a staging run. This follows
   OpenID's "different protocol endpoint is a different deployment".
4. **The signed statements** of section 3 (synthetic namespace, mirror) and section 4 are shown as `attested` and not as
   observed.

### What the admissions check accepts today

- A run whose required records all pass, with the role stated (item 11) and a reproduced digest (item 6a), is accepted
  whatever the environment kind. The check has no item about the environment ([GOVERNANCE.md](../../GOVERNANCE.md), Appendix A).
- A run with any required record Not run is refused at 6a. This includes every case that waited on an unbound control.
- A record that is Not applicable under a declared condition (for example an undetected restore path), excluded, or
  another party's duty does not block ([admissions.ts](src/report/admissions.ts):431-519).
- Reproduction is a signed intake fact: `reproductionVerified` and a digest of the exact report bytes
  (admissions.ts:557-565, :827). For a hosted product the maintainers cannot re-run the suite against the applicant's
  tenant, so reproduction can only be a check of the published evidence pack and its manifest, plus the public run recipe.
  Governance section 5.1 says results are published "so that anyone can reproduce them". That sentence cannot hold for a
  tenant that only the applicant can reach. This is departure D1.

### Recommendation

- Tier 1, no change to Governance: a hosted applicant runs the suite with bindings, publishes the evidence pack with the
  marks above, and is admitted to Registered when every required record passes or is not applicable. The applicant
  writes the bindings for `owner-review`, `lifecycle`, `restart` and `clock` in its own staging service. Most hosted
  products can do this, since the applicant operates the staging service.
- Tier 2, needs the awaited tester step (section 4): products whose owner-review or lifecycle actions have no API.
- A hosted product that still has a Not run required record gets the published report and no register status. It
  keeps what it can say about itself: "run, with these records Not run". FIDO has the same shape: a "First Implementer"
  "will not be allowed to make the claim that they are 'FIDO Certified'" but may state what it met.

## 6. Departures (choices no leader makes)

Each item is for the programme owner to decide. None is built.

- **D1. Reproduction of a hosted run.** The register rule "anyone can reproduce" fails for a tenant only the applicant
  reaches. Leaders differ: OpenID does not re-run and says it has "no obligation to validate" the logs; CNCF relies on
  anyone re-running an open tool on their own cluster; FIDO adds a second proctored step. Proposed: the maintainers
  verify the evidence pack by digest and manifest and accept that the run is not repeatable by them; the register says
  so. Departure: no leader publishes a claim that the programme itself cannot repeat and calls it automated.
- **D2. Staging evidence for a production claim.** No leader lets one environment's result stand for another, and
  UK Open Banking requires production. Proposed: the claim names the tested environment, and a production statement is
  the applicant's own signed statement, shown as attested. Departure: the register shows two kinds of claim, which no
  leader does.
- **D3. Restart in an applicant-run suite.** FIDO forbids restarts during a run. This suite's own cases require them for
  restore and persistence duties. No leader prescribes a restart. The design takes the suite's rule over FIDO's.
- **D4. Not run is not admissible.** OpenID accepts SKIPPED where the profile allows it; CNCF and FIDO forbid skips. The
  suite sits with CNCF and FIDO because Appendix A item 6a is exhaustive. A hosted product that cannot run a required
  record has no register status. A maintainers' decision on a lesser status would need an amendment of Appendix A under
  Governance section 9 and has no leader that fits: the nearest is FIDO's First Implementer, which is a statement, not a
  certification.
- **D5. Awaited tester step.** The suite today ends a tester step as Not run. Making it wait is new. The nearest leaders
  are OpenID's blue-box steps and Inferno's wait modal. Neither makes a human's confirmation part of a pass; this design
  keeps that rule, so the departure is only in the mechanism.
- **D6. Synthetic-namespace declaration.** No programme read requires a signed statement that the whole reachable data
  set is synthetic. Inferno disclaims PHI on a demo instance; UAE requires revoking test certificates and obtaining
  consent when testing in production. The suite's own pre-delete declaration (README.md:172) is the base here.
- **D7. Time-bound deployment name.** For a service with no build digests OpenID uses a month-and-year version. The suite
  pins by digest, so a hosted product that cannot give digests has a weaker pin. The design accepts a deployer-signed
  statement of version and date, marked attested.
- **D8. Foreign-record pre-check.** Section 3 item 3 is the suite's own idea. No leader checks the tenant before a run.

## 7. What was not checked

- No suite run was made. Statements about the suite are from reading the code at the head named above.
- EMVCo and similar lab programmes were not read.
- ONC's (g)(10) test-environment text and the Real World Testing rule were not read in the primary; the research entry
  says which statements rest on a search summary.
- UAE's page is a draft and says the guidelines are provisional.
- FIDO's policy was read at v1.3.7 (2018). A newer version may differ.
