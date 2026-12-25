# Adapter contract: what a product team supplies

Contract id: `pdpp-conformance-controls/3`. Status: draft for PDPP Core v0.1.0. This contract is specific to the PDPP
protocol: the `PDPP_` environment names, the `pdpp_core_query_base` member and the schema ids are the protocol's own,
not a product's. It replaces the TypeScript adapter
interface (`TargetAdapter` and its families) as the thing a product team writes. Version 1 (`src/controls/v1.ts`) stays
readable until the suite moves to this version; section 11 maps every version 1 input to its place here, and lists what
changed from the round-2 draft (`/2`).

A product team supplies two small files, optional signed statements, and at most two executables. The suite owns
everything else: cases, requests, captures, stand-in peers, the browser, verdicts and the report. Nothing a kit supplies
decides a verdict. A kit only puts the product into a state that the suite then observes for itself, and the suite
checks everything a kit supplies before it uses it (section 3). Section 2.1 says what the contract defends against, and
section 3.5 says what a result asserts and what it does not.

## 1. Leaders this contract copies

Each row copies one element from one leader. Where we do not copy a leader, a page under
[`adapter-contract-departures/`](./adapter-contract-departures/README.md) names the leader, what we do and why. The
programme owner approves each departure.

| Element | Leader | What we copy |
|---|---|---|
| A closed list of duties, versioned with the suite | Jakarta CDI TCK porting package (a fixed SPI the vendor implements, released with the TCK) | The form only: the slot and action lists are closed per suite release (section 4). We do not copy its size: CDI has about 14 methods; this contract has 11 slots and 52 actions, because PDPP Core has owner, lifecycle and client duties CDI has no equivalent for. |
| How to start, stop and reach the product | Matrix Complement image contract (ports, health, own storage, environment injection, start may repeat) | Suite-allocated listeners, the health address, suite-injected peer addresses, all durable state in one directory. |
| State built through the product's own interface | Complement blueprints | `identities`, `clients`, `declare` and `seed` use the product's ordinary routes. |
| One configuration file, with two clients and browser tasks; consent is always in the browser | OpenID Foundation conformance suite plan configuration (`client`, `client2`, `browser` tasks of text, click and wait) | `parameters.json`, the `clients` list, page tasks. Owner review is a page task only; no route stands in for it. |
| Product declaration and run parameters, reviewed before testing | ISO/IEC 9646 PICS and PIXIT, static conformance review; every PICS item derives from the standard | `declaration.json` (PICS) and `parameters.json` (PIXIT). Every capability item cites a Core line (section 7.1). Intake reviews both files before any case runs. The declaration names no test. |
| Typed inputs; a wait state for a tester, 300 s | Inferno test kit | Every input is named and typed. Awaited tester steps time out after 300 s. |
| Named commands for actions with no standard interface | WPT testdriver (closed command list; a vendor file implements it) | The command form for clients with no page or route (section 6.6). Unlike WPT, command output never decides a verdict (D9). |
| A claim cannot skip a required test | Kubernetes conformance (a certified run reports every test, none skipped) | A required record that does not pass leaves the claim `incomplete` or `failed` (section 3.3). |

Departures, one page each: D1 clock, D2 suite-performed restart, D3 product routes, D4 credentials from the launcher,
D5 signed statements, D6 hosted runs cannot be Registered, D8 hosted environment mark, D9 driver output never decides,
D10 declaration answers checked and cited, D11 collection runtime, D12 procedures judged on suite inputs, D13 published
documents with provenance, D14 client display capture, D15 suite-chosen lifetimes and separable test actors, D16 signed
tester signal, D17 kit code the operator runs, D18 confined browser, D19 declared configurations, D20 printed result
conditions, D21 a consent decision is the owner's act. D7 (hosted report expiry) is withdrawn.

## 2. What a product team supplies

| Item | Required | What it is | Schema |
|---|---|---|---|
| `declaration.json` | yes | Roles, an answer with a source for every capability item of those roles, limits, actions not offered, the client's requested selection. | [`adapter-declaration-3`](../schema/adapter-declaration-3.schema.json) |
| `parameters.json` | yes | Pins, instance kind, launcher, listeners, addresses, peers, identities, clients, routes, page tasks, collection runs, procedures, published documents. | [`adapter-parameters-3`](../schema/adapter-parameters-3.schema.json) |
| launcher | when the suite runs the product | One executable with the verbs in section 6.4. | [`adapter-io-3`](../schema/adapter-io-3.schema.json) `envFile` |
| command driver | only for a client with no page or route | One executable for the app-driver actions (section 6.6). | `adapter-io-3` `commandRequest`, `commandResponse` |
| `statements/` | no | Signed answers for records on the suite's statement list only (section 8.1). | `src/report/attestation.ts` |

A kit carries no case code, capture code, browser driver, conversion step or verdict logic. Section 10 has one complete
kit per product kind.

### 2.1 What this contract defends against

**Who writes a kit.** The product team, or a party it names; the kit is part of the team's submission. **Who runs it.**
An operator: the team itself (a self-assessment), or a reviewer or lab that chooses to run the team's kit. The runner
executes the kit's launcher and driver with the operator's authority. **What a result claims.** That the suite, at the
pinned suite commit, observed the printed outcomes for the records it selected, on the instance the kit started or
reached, under the conditions the result prints (section 3.5). It does not claim that the instance is the released
product or that the kit is honest. The submitter answers for those.

Two leading programmes split the work the same way. The OpenID Foundation certification programme enforces, through
its suite, that every test in the profile ran and finished, and takes the package only from the suite: "All tests MUST
be in the 'FINISHED' status", and certification needs "'PASSED', 'REVIEW', 'WARNING' or 'SKIPPED' results for all
tests in the profile". It leaves the rest to the implementer's signed warranty: "OIDF relies on the veracity of
Implementer's Certification and has no obligation to validate any of the claims made by Implementer ... and/or
otherwise verify the accuracy of the Successful Test Results"; "Implementer warrants that the Certification of
Conformance is correct and complete, and will be promptly updated or revoked if any material information changes"; and
the implementer may not state or imply "a statement that OIDF or any third party has independently verified the
conformance claims". The FIDO Alliance functional certification policy (v1.3.7) states the same split as "trust but
verify – trust that implementers are generally honest ..., but verify that Conformance Self-Validation was performed
according to industry best practices": its own tools run the tests and check the results are complete, and the run
must go "from start to finish without interruption or alteration", which "prohibits rebooting (including crashing),
reconfiguring, recompiling or otherwise changing the state of the implementation in ways that are not dictated by
either the test tool or the test plan". Neither programme tries to stop a determined forger by test design; both make
the forger answer for a signed claim.

This contract names three threats and says how each is closed:

| Threat | Example | How the contract closes it |
|---|---|---|
| (a) An honest author's mistake that gives a false pass | a selector that clicks the wrong control; an answer copied from an old release | a rule and a check, at intake or at run time (K1 to K4, R1 to R10); each check has a negative document (section 10.5) |
| (b) A product that behaves differently when it can tell it is under test | a consent page that grants on load for the suite's client | a rule and a check: no case signal (K3), suite-chosen inputs, decisions bound to the owner's act (R10), cross-checks between cases |
| (c) An author who sets out to forge a result | a launcher that starts a stand-in server; pins that name a commit that never shipped | a check where it is cheap (section 6.7: kit executables inside the kit, a kit digest, pins anchored outside the kit, a confined browser); otherwise a printed condition (section 3.5) that says what the result does not assert and who answers for it |

A finding is assigned to (c) only when section 3.5 holds a condition for it that every result prints. No (a) or (b)
finding is closed by a condition.

### 2.2 Writing a kit, step by step

1. Copy the example kit of your product's kind from `examples/adapter-3/` (`server`, `client`, `runtime` or
   `publisher`); section 10 explains each file. Validate both files against the schemas named above as you edit.
2. Pin. `subject.pins.suite` is the commit of the suite checkout you run (`git rev-parse HEAD` in it); intake refuses
   another. `subject.pins.product` and each `subject.pins.components` entry are the commits you build. Instead of
   editing the file you may pass `--pin product=<commit>` or `--pin components.<name>=<commit>` to `run`.
3. Make `prepare` build exactly those commits and report them on its last stdout line (section 6.4); without that
   report no signed item is accepted.
4. Write the launcher verbs (section 6.4), routes (6.2), page tasks (6.5) and the env file `up` writes. Every value a
   route needs comes from section 6.3; a name not listed there is refused.
5. Run it: `pdpp-conformance run --product <kit folder> --out <empty folder>` (`docs/run-command.md`). Intake runs
   first: a refusal stops the run with exit 64 and names each refused input; a gap (an action not bound, no lifetime
   control) does not stop it but leaves the claim `incomplete`. The run ends with one summary line; `records.json` holds
   one row per record with its verdict and reasons.
6. Check the kit's own code with `pdpp-conformance check-kit <kit folder>`: it runs the kit's `tsconfig.json`
   typecheck and each `*.test.{ts,mts,js,mjs}` file under the suite's TypeScript, so a kit needs no test script.
7. Fix what the reasons name and run again. `pdpp-conformance compare A B` shows what changed between two runs.

## 3. What decides a verdict

### 3.0 The bound on everything a kit supplies

This one rule governs every place where the contract lets a product supply a value: a declaration answer, a parameter,
a template, a page task, a returned value, a discovery document, an executable's output.

- **K1. Checked before use.** The suite checks each kit value against the rule this contract states for it before it
  uses the value (section 3.4 lists every input). A value that fails at intake is a refusal: the run does not start. A
  value that fails at run time ends the case `error`, and an `error` on a MUST record leaves the claim `incomplete`
  (section 3.3).
- **K2. Never vacuous.** No kit value can make a required check pass by emptying it. A check over an empty set (no
  records seeded, read back, compared or collected; no stream; no selected record) ends `error`, never `pass`. Coverage
  counts against the selected records, and zero selected records leaves the claim `incomplete`. Two reports are "not
  comparable", never "the same", when their pins differ, when either has a duplicate row, or when either has no rows.
- **K3. No case signal.** A kit value is fixed for the whole run. The suite tells the product nothing about which case
  runs: kit labels (run names, task names) never reach the product, and every value the suite sends is a value a real
  peer, client or owner would send in that step. Section 3.1 R7 states what the product can still notice.
- **K4. A refusal is the product's answer.** When the suite sends a well-formed request through a binding and the
  product refuses it or fails (an HTTP error status, a non-zero exit other than 3, a timeout, a page that shows an
  error), the case judges that answer. The record ends `fail` when the refused step is the duty it checks, and `error`
  when the refused step only arranges state. It never ends `not-run`. Only intake (an action not bound, listed in
  `notOffered`, or a configuration the launcher does not build) and an exit 3 for an action the kit does not claim give
  `not-run` (section 3.2).

### 3.1 Rules

- **R1. Only suite observations decide.** A pass or fail rests on something the suite observed: a Core response it
  requested, its own peer's log, a page capture its own browser took, or its comparison of a procedure's answers with
  the answers the suite knows for inputs it chose itself (section 4.11). The evidence mode is `observed`.
- **R2. Kit output is `judged:maker`.** What an `appRead` or `appHeld` route or command returns, and anything a command
  driver prints, is recorded as `judged:maker` and is in no pass count. A pass about what an app shows needs an
  `app-show` page capture. A pass about what an app does on the wire needs the suite peer's log. This is the same for
  the route form and the command form.
- **R3. Statements are `attested`.** A signed statement closes only a record on the suite's statement list. It never
  changes an observed outcome and is in no pass count (sections 3.3 and 8.1).
- **R4. Every arrangement is read back.** After a slot acts, the suite reads the resulting state through Core with its
  own credentials before it continues. A declaration read back must equal the one the suite supplied (JSON canonical
  form, RFC 8785). Seeded records must equal, as a set keyed by (instance, stream, key), the records the suite
  supplied. A read-back that differs, or that is empty when the suite supplied records, ends the case `error`, never
  `pass`.
- **R5. Returned ids are checked before use.** A route may return only the values in section 6.2, each by a plain path
  that must select exactly one value (`grantIds`: one array). A Core id (`grantId`, each element of `grantIds`,
  `clientId`) is used only after a Core read with the case's own credentials resolves it to the object the case
  created. `grantIds` must equal, as a set, the grants Core shows for the case's owner and client: an extra or a
  missing id ends the case `error`. Product ids (`connectionId`, `appKey`, `session`) address the product's own routes
  and decide nothing. A returned value never replaces a suite case value: the two name lists are disjoint.
- **R6. The kit cannot move where the suite looks.** Every route URL starts with `{as}`, `{rs}` or `{app}`. Every page
  task matches only `{as}`, `{rs}`, `{app}` or `{request}` (the origin of the authorization request the suite itself
  sent). Those origins are the listeners the suite checked at intake. Every top-level `*_endpoint` member of the
  product's discovery documents must be on `{as}` or `{rs}` (intake refusal otherwise). An `authorizeUrl` a client returns must have the
  origin and path of the suite authorization server peer's authorization endpoint; the suite follows no other. The suite
  compares origins on parsed URLs (WHATWG URL), by exact scheme, host and port, and refuses a URL with user
  information, a backslash or no scheme. Its HTTP client follows no redirect by itself; where a case follows one, it
  checks each hop against the origins allowed for that step. Its browser is confined the same way (section 6.5): every
  navigation hop, subresource, form target and connection is checked. No address, route or page pattern can take a
  value from the environment.
- **R7. The launcher is never told the case.** It gets a fresh random nonce per case for log correlation, never the case
  id, and the suite runs cases in a random order per run. A case that needs a different product configuration states
  it as typed values; the launcher gets the configuration, never the case, and every configuration also runs the
  baseline cases (section 4.1). This stops a kit from looking a case up by name. It does not stop a product from
  noticing that it is under test (short lifetimes, clock moves, suite peers, the requests a case sends); that residual
  is why no kit output decides a verdict (R1, R2), and why a decision must be the owner's act (R10).
- **R8. The declaration is checked against the product.** Every capability item of a claimed role is answered, every
  source resolves, and an answer that narrows selection is checked (section 7).
- **R9. A required record that does not pass blocks the claim** (section 3.3).
- **R10. A decision is the owner's act.** For a decision page task (`approve`, `deny`, `narrow`, `set-expiry`,
  `set-language`, `elect-identifier`, `approve-as-grantor`):
  1. the task's last command is a click, the decision click, and intake refuses `approve` and `deny` tasks whose
     decision clicks are the same command;
  2. before the decision click, no authorization response (code or error) reaches the redirect URI and Core shows no
     grant for the request; a response or grant before it ends the record `fail`;
  3. the authorization response arrives after the decision click; the clicked element is an enabled, visible button,
     submit input or link in the capture taken just before the click;
  4. the grant's streams equal the requested streams whose controls are checked in the page at the decision click;
  5. for `narrow`, `set-expiry`, `set-language` and `elect-identifier`, the control that carries the decision changes
     between the first command and the decision click, by the task's own commands (the dropped stream goes from checked
     to unchecked; the field takes the case value).

  A failed check under 3 to 5 ends the record `fail` when the decision is the duty it checks, and `error` otherwise
  (K4). A page that grants on load, pre-unchecks a stream, or grants on any click therefore cannot pass: `approve` and
  `deny` for the same request must give different results from different controls. This is stricter than the OpenID
  suite (D21).

A kit whose product offers the device flow (RFC 8628) names it as `routes.deviceAuthorization` (`as`: `none`;
`{clientId}`, `{authorizationDetails}` and, in the body, the `{rs}` base for the resource; `returns` `deviceCode` and
`verificationUri`). The suite then has the owner approve on that address, exchanges the code, ends the grant and
presents the code again (AS-44c).

Six kit-trust rules state what the suite enforces on routes it drives (`src/harness/kit/route-rules.ts`,
`reply-reading.ts`, `validateKit`, `cast-seed.ts` and the mint probe):

- **K-a. Who sends a flow route is fixed.** `authorizeRequest`, `pushedRequest` and `tokenExchange` are sent
  client-side (`none` or `appUser`), never as the owner; `reviewRead`, `reviewDecision`, `instanceRegister`
  and `ownerTokenMint` only as `owner`. A kit that names another actor is refused before anything is sent. The suite
  itself also sends the kit's `reviewDecision` template as `grantor` (a representative's approval) and as
  `secondOwner` (a session with no authority over this owner's request); the kit cannot choose either.
- **K-b. A flow route carries the case's values.** Each flow route holds these as `{name}`, not `{name?}` and not a
  fixed string: the request routes `clientId`, `redirectUri`, `state`, `codeChallenge`, `codeChallengeMethod`,
  `responseType`, and `authorizationDetails` or `authorizationDetailsJson`; `reviewRead` `sessionId`;
  `reviewDecision` `sessionId` and `decision`; `tokenExchange` `code` and `codeVerifier`; `instanceRegister`
  `instanceId` or `instance`; `ownerTokenMint` `instanceId` or the source; `viewChange` `view` and `fields`; `instanceDisconnect`
  and `instanceDelete` `instanceId` or `instance`; `grantConsent` `grantId`; `ownerClientEnd` `client.id`; `introspect` `token`; `declarationDocumentSubmit` exactly
  one unchanged `{document}` as its whole body or in a JSON object wrapper; the `consentEntry` address `requestUri`. A value counts as carried only in what the
  route sends (its URL, body or headers), never in `returns`. The kit decides where a value goes; it may not drop or
  fix one.
- **K-c. What the suite judges, it reads from the product's reply.** The request reference (`request_uri`), the access
  token and its grant are read by their standard names. A `returns` mapping that finds nothing in a well-formed reply
  stops the case naming the kit. A returned Core id is used only after a Core read resolves it (R5).
- **K-d. Every flow passes the page flow's checks.** The API review is compared with the request both ways; a review
  the suite cannot read is not approved (`not-run`); a deny counts only as the product's answer to `reviewDecision`;
  the `state` echo is checked; no code or grant exists before the decision; records about what the owner sees on a
  page are `not-run` in an API flow.
- **K-e. A credential the kit mints is probed before use.** The order of `instanceRegister` and
  `ownerTokenMint` for a seeded connection is the kit's declared `connectionSetup` (section 6.3):
  `register-first` (the default) registers under the owner credential, then mints; `mint-first` mints,
  then registers under the minted credential. There is no fallback between orders. Before a case uses an owner credential from
  `ownerTokenMint`, the suite reads with it: it must be served its own instance's record and not the other instance's,
  judged from the reply's id and instance. Otherwise the owner-scope cases are `not-run`, reason "the minted credential
  is not scoped to its instance".
- **K-f. Arranging steps are safe to repeat.** For `instanceRegister` (in whichever order `connectionSetup`
  declares, section 6.3) a 409 means present and the Core read-back
  decides; `clientRegister` and `declarationSubmit` read back an existing object instead of re-creating it.

The launcher and driver are kit code the operator chooses to run (section 6.7). The suite cannot see inside them; that
residual trust is the reason for K1 to K4 and R1 to R10, and for conditions C1 to C3 (section 3.5).

### 3.2 An action that is absent, not offered, or refused

An action is offered when the kit binds it: a route name, a page task, a command action, a launcher verb, a collection
run or a procedure (section 4 says which form each action takes).

| Situation | When the suite learns it | Record outcome |
|---|---|---|
| No binding, and not in `notOffered` | intake (listed as a gap) | `not-run`, reason names the missing binding |
| In `notOffered`: an identified Core-required product surface for a claimed role | static review | The owning record `fail` cites the action and its Core line; a case that requires that surface only for setup remains `not-run` with `blocked-by:<record>` |
| In `notOffered`: a product surface that Core conditions on support | static review | `not-applicable` with the record's Core condition and the declared absence |
| In `notOffered`: a test affordance, or a binding the suite cannot equate with a Core product surface | intake | `not-run`; never a product failure |
| Both bound and in `notOffered` (an action on the required table of section 3.3, or a `subject` action) | intake | refusal |
| A configuration a case needs (section 4.1) that `configurations.builds` does not list | intake | `not-run`, reason names the configuration |
| A verb or command exits 3 the first time the run calls that action, and the kit does not claim the action | run time | `not-run` for that action in every case of the run |
| Exit 3 for an action the kit claims: on the required table (section 3.3), behind an item answered `true`, or advertised in discovery | run time | as a refusal (K4): `fail` when that step is the duty the record checks; otherwise `error` |
| A verb or command exits 3 after the same action succeeded in this run | run time | `error` |
| The product refuses a well-formed request, or fails (K4) | run time | `fail` when that step is the duty the record checks; otherwise `error` |
| A kit value fails its check at run time (a template that cannot be filled, a returned path that selects nothing or more than one value, an `authorizeUrl` off the peer, a page that ends off its allowed origins) | run time | `error` |
| A page that no task matches answers with an HTTP error status during the step | run time | as a refusal (K4) |
| A page that no task matches appears with a success status | run time | an awaited tester step (section 9.3); with no tester, `error` |
| A throwaway server kit whose launcher builds no `lifetimes` configuration and binds no `clock`, and every hosted server kit (H3) | intake and run | every expiry record `not-run` with the reason "no lifetime control"; the claim stays `incomplete` |

`not-run`, `error` and `inconclusive` never count as a pass.

### 3.3 Readiness of a claim

The suite's existing readiness words apply (`src/report/governance-review.ts`). For each claimed role, over the MUST
records the suite selects for it:

- any `fail` makes the claim `failed`;
- otherwise, any `not-run`, `error` or `inconclusive` makes it `incomplete`;
- otherwise it is `ready-for-review`.

A record on the statement list (section 8.1) is closed by a valid statement: signed in the trust root, bound to this
subject, not expired. It then counts as closed for readiness, shows as "Attested, not reviewed" until a reviewer signs,
and is in no pass count: the result prints it in the `attested` bucket and prints condition C8 (section 3.5). The
readiness word is `ready-for-review`, never a pass: the review is the next step. A statement-list record with no valid
statement is `not-run`. Statements close nothing else.
Zero selected MUST records is `incomplete` (K2). A self-test kit (`subject.selfTest`) carries no claim and no
readiness.

The table below is a floor that intake checks early: a claim missing one of these actions is marked `incomplete`
before any case runs. The rule above is the authority; it holds whether or not the table names an action. The next
package generates this table from the selection expressions.

| Role | Required before any case runs |
|---|---|
| authorization-server | `deployment.up` (throwaway), `identities.owner`, `clients.client`, `clients.client2`, `declare.submit`, `owner-review.show`, `owner-review.approve`, `owner-review.deny`, `lifecycle.end` |
| resource-server | `deployment.up` (throwaway), `identities.owner`, `seed.ingest`, `seed.delete` |
| client | `deployment.up` (throwaway), `identities.appUser`, `app-driver.authorize`, `app-driver.read`, `app-driver.show`, `app-driver.disconnect` |
| collection-runtime | `collect.run`, with one run for each `source-declaration` subject |
| profile-publisher | `procedures.verify`, on a subject of a profile kind |
| source-declaration, declaration-publisher | a `source-declaration` subject |
| registry-maintainer | a `registry-entry` subject |
| conformance-report-publisher | a `conformance-report` subject |
| specification-publisher | a `specification` subject |

### 3.4 Every kit input, its check, and the outcome when the check fails

| Input | What the suite checks | When the check fails |
|---|---|---|
| Both files | the schemas; contract id and `schemaVersion` 3 | refusal |
| `subject.pins.suite` | when the kit pins, equals the commit of the running suite | refusal |
| `subject.pins.anchors` | each anchor resolves outside the kit (a tag in the named public repository, a registry digest) to the pin it names | refusal; with no anchor the result prints C2 "pins are self-declared" |
| `launcher.command`, `commands.driver` | the first element is a path inside the kit to a regular file, not a link that leaves the kit; argv only | refusal (schema and intake); the result prints the kit digest and C3 |
| `subject.selfTest` | — | the report is labelled self-test and carries no claim |
| `roles` against parameters | each server role has its address; a client has `app` and `peers.registrations`, and binds no server route other than `signIn` and `revealKey`; a server binds no `app*` route; every `{listener.X}` is in `listeners` | refusal |
| `items` | every item of a claimed role answered, none of an unclaimed role; each `false` checked as section 7.1 says | refusal at intake; a probe that contradicts the answer at run time makes the claim `incomplete` and selects the item's records as for `true` |
| `topology`, `profiles` | against the discovery documents | refusal |
| every `source` | resolves: the URL answers 200, the repository line exists and is not blank at the product pin, the pointer resolves | refusal |
| `limits` | numeric, with a unit | refusal (schema); a limit never removes a record from selection, and a case whose floor exceeds a limit sends its floor (section 7.2) |
| `notOffered` | each action listed once and not also bound | refusal |
| `addresses` | health answers; discovery at Core's well-known paths; every discovery endpoint on `{as}` or `{rs}` (R6) | refusal |
| `launcher.envNames`, `hosted.envNames` | every `${NAME}` is in `launcher.envNames` or `hosted.envNames` | refusal |
| env file | names in `envNames`, at least one, values non-empty | `error` for the case |
| `identities` | one login and one credential reference per actor; a `header` presentation names no reserved header; at setup, distinct Core subjects | refusal; at setup, `error`; privilege is not checked (C5) |
| `ownerSubjects` | `"single"` only: the product serves exactly one owner per server | refusal of any other value |
| `clients`, `peers.registrations` | one entry per name; redirect URIs and `jwksUri` on `{app}` | refusal |
| `configurations.builds` | names from the closed list in section 4.1 | refusal; a throwaway server kit that builds no `lifetimes` and binds no `clock` is `incomplete` (no lifetime control) |
| configuration at run time | the suite observes each value it can (token `exp`, a refused read past the budget, distinct subjects, the peer log, a restart read-back) | `error` for the case |
| `routes` | name, actor and method from the table in section 6.2; URL on a checked base; each case value only in a route and position the table in section 6.3 allows; no reserved header | refusal |
| `returns` | a plain path that selects exactly one value; each Core id resolved through Core (R5) | `error` |
| `authorizeUrl` | the suite peer's authorization endpoint (R6) | `error`; the suite does not follow it |
| `pages` | one task per name; display tasks only wait, capture or `open`; text values are case values the task may use (section 6.3); a decision task ends with its decision click, and `approve` and `deny` clicks differ (R10); `browser.extraOrigins` are `https` origins | refusal |
| page run | every navigation hop and request on the allowed origins or `extraOrigins`; no secret leaves for an extra origin; R10 | a blocked request is logged; a step that cannot finish, or a secret sent off the allowed origins, ends the case `error`; R10 as stated there |
| `authorizationEntry.parameters` | no name Core or OAuth defines; each value a literal with no case value | refusal (schema) |
| `ownerReadScope` | values exactly `{source}`, `{sourceAlias}` or `{instance}`; no name Core's query interface defines | refusal |
| `ingestConflict` | status 400, 409, 412 or 422, a non-empty code, a key path; at run time the conjunction and the distinctness probe in section 4.5 | refusal (schema); at run time `fail` or `error` |
| `clientView` | a non-empty string | refusal |
| `sourceAliases` | each target is a source in the product's discovery; no two suite sources share a target | refusal |
| `connectionAliases` | keyed by a suite source (an unknown key is refused at intake); each `${NAME}` a launcher value that is not an identity credential, password or client secret | refusal for an unknown key; otherwise the seed for that source stops before anything is sent |
| `collect.runs` | one run for each `source-declaration` subject; `inputs` inside the kit; every declared stream collected at least once | refusal; empty coverage at run time leaves the claim `incomplete` |
| `procedures` | the subject's digest equals `pins.product` or `pins.components.<subject name>`; answers compared with the suite's own (section 4.11) | refusal; wrong answers `fail` |
| `subjects`, `https` sources | `about` names this product; `served` only on a throwaway instance from a declared listener; fetched under the rules in section 7.2 with a digest check | refusal for `about` and `served`; a document that does not fetch or match its digest is named by its reader, and its records are `not-run` |
| `hosted.tenant`, `hosted.mark` | the mark on every response (D8) | the run stops on a mismatch; the result names the tested origins and prints C4 |
| `statements` | on the statement list, signed in the trust root, bound to this subject, not expired | the statement is ignored; the record is `not-run` |
| command driver output, procedure output | the `adapter-io-3` schema; an accepting `attest` or `acquire` answer carries a non-empty `output` | `error`; a wrong answer `fail` |
| `collect` output | provenance and property coverage (section 4.10) | the run fails (exit 1) for provenance; `incomplete` for coverage; no catalogue record either way (section 12) |
| awaited tester signal | signature in the trust root, run nonce, request digest, used once | ignored; the wait times out and the step is `not-run` |

### 3.5 What a result says

A result is quoted in one form only. For each claimed role it prints:

- the readiness word (`failed`, `incomplete`, `ready-for-review`) as the headline; never a count alone;
- a count line over a fixed denominator, the MUST records the suite selected for the role, with every bucket printed:
  `pass`, `fail`, `warning`, `inconclusive`, `error`, `not-run` (`notRun` in the schema), `attested`. The buckets sum
  to the denominator.
  SHOULD and MAY rows get their own lines in the same form;
- the conditions below that apply to the run, word for word.

"N passed", a pass percentage, or any count without its denominator and every bucket is not a quotation of a result.
The suite's report and every `conformance-report` subject (section 8.2) use the `resultSummary` shape in
`adapter-io-3`; intake refuses a `conformance-report` subject whose summary leaves out a bucket. This copies the
OpenID suite, which lists every test with its result (`PASSED`, `REVIEW`, `WARNING`, `SKIPPED`, `FAILED`), and
Kubernetes, where every required test is in the submitted results.

Conditions. Each is printed when it applies; together they are what a self-assessed result does not assert:

| Id | Printed when | Text |
|---|---|---|
| C1 | always, unless a lab signs the run | "Self-assessed. The suite observed the instance the kit started or reached. The submitter, not the suite, answers that this instance is the named product at the named pins, and that the kit was run unchanged." |
| C2 | no pin anchor | "Pins are self-declared. Nothing outside the kit ties them to a released product." |
| C3 | a launcher or driver ran | "The launcher and driver are kit code the operator chose to run (kit digest printed). The suite does not check that the launcher started the product it pins, or how it configured it." |
| C4 | hosted instance | "Hosted. The result covers the origins printed here. The tenant name and its mark are the operator's word." |
| C5 | any actor credential | "Actor credentials came from the kit or the operator. The suite checked that they are distinct subjects, not their privilege." |
| C6 | a collection run | "Collection inputs are recordings the kit supplied. The suite checked the runtime's output against them, not that they match the live source." |
| C7 | `browser.extraOrigins` is set | "Pages loaded from these extra origins: (list). The suite sent no test secret to them." |
| C8 | an attested record | "Attested, not reviewed: (n) records are closed by the product's signed statement. No one has reviewed them." |
| C9 | the runner could not confine kit executables | "The runner did not confine the network of kit executables." |

## 4. The slots

Eleven slots and fifty-two actions, closed per suite release (the `slotAction` list in the declaration schema). That
list is also the closed list `notOffered` takes. The two owner scopes `ownerNarrow` and `ownerForeign` are identities,
not actions: they cannot be listed in `notOffered`, and a kit without them leaves their records `not-run`.

| Slot | Actions | Binding form | What the suite observes |
|---|---|---|---|
| `deployment` | `up` | launcher verbs, `configurations` | health, discovery documents at Core's well-known paths, each configuration value it can observe |
| `identities` | `owner`, `secondOwner`, `grantor`, `appUser`, `operator`, `ownerNarrow` (one instance), `ownerForeign` (another source) | `identities` entry; `credential: "mint"` for the two owner-scope actors calls `ownerTokenMint` (K-e) | a Core read with each credential; distinct subjects |
| `ownerSubjects` | `"single"`: a second owner is a second server. The suite starts the launcher's second instance (`PDPP_INSTANCE=2`, its own listeners, state and owner), seeds it with its own cast, and judges owner isolation across the two servers (8.4-4a, 8.4-4b, RS-12a). No kit code | the second instance's owner token reads its own records and is refused at the first server |
| `clients` | `client`, `client2`, `trust` | `clients` entry, routes `clientRegister`, `clientTrust` | the authorization endpoint accepts the client |
| `declare` | `submit`, `withdraw`, `eligibility` | routes `declarationSubmit`, `declarationWithdraw`, `eligibility` | the declaration read back equals the one supplied, or reads as withdrawn |
| `seed` | `ingest`, `delete`, `upload` | routes `ingest`, `ingestDelete`, `blobUpload` | an owner read equals the records and blobs supplied |
| `owner-review` | `show`, `approve`, `deny`, `narrow`, `set-expiry`, `set-language`, `elect-identifier`, `approve-as-grantor` | page tasks only | page capture on `{request}`; the code, token and grant issued |
| `lifecycle` | `end`, `narrow`, `erase`, `withdraw-stream`, `disable-token`, `security-end`, `client-end`, `decommission` | routes, or page tasks `end`, `erase` | Core reads: refused token, grant state, records gone |
| | `show-ending`, `history`, `pending-actions`, `recover` | page tasks only | page capture |
| `clock` | `advance`, `set-back` | launcher verb `clock` | the HTTP `Date` header of the health address's reply |
| `app-driver` | `authorize`, `sync`, `read`, `held`, `disconnect`, `lifecycle-query`, `lifecycle-report`, `revoke`, `recover` | `app*` routes, or command actions; `disconnect` also page task `app-disconnect` | the suite peer's log; `read` and `held` are `judged:maker` |
| | `show` | page task `app-show` | page capture |
| `collect` | `run` | launcher verb `collect`, `collect.runs` | RECORD envelopes, compared with what the upstream peer served |
| `procedures` | `attest`, `verify`, `acquire`, `cease` | `procedures` entry | the procedure's answers on suite-chosen inputs, compared with the suite's |

### 4.1 `deployment`

The suite owns the process. `up` runs in the foreground in its own process group and writes `$PDPP_ENV_FILE` once when
the instance is ready. The suite then polls `health` (deadline `timings.startSeconds`, at most 900) and reads discovery.
To stop, the suite sends SIGTERM to the group; `up` then ends by that signal or exits 0 (a shell's 143 counts as the
signal). Any other exit after the suite's SIGTERM, or a failed `prepare`, `down` or `release`, makes the run `failed`,
never `complete`. To crash, it sends SIGKILL and checks that every allocated port is free. The revocation
crash cases kill only the group of `up` and the session of the process that listens on the `health` port, and check that
`health` no longer answers: another server the product runs may stay up, as it may after a stop.
Backup and restore are copies of `$PDPP_STATE_DIR` the suite makes while the instance is stopped (D2). Product duties:
keep all durable state in `$PDPP_STATE_DIR`; resume from an existing one on `up`; listen only on the allocated ports.

Every case gets its own listeners, state directory and env file, so the suite may run cases at the same time and split
them across shards; a launcher may not assume one instance per machine. A case that needs a second instance of the
product (a restore into a new instance) starts it with its own listeners and state directory and `PDPP_INSTANCE=2`;
`{as}`, `{rs}` and `{app}` then mean that instance's checked origins for the steps that address it.

**Configurations.** Some cases need the product configured differently: a short grant lifetime, a read budget, a
second owner. A case never asks the kit by case id. It states what it needs as typed values from a closed list, and the
suite passes them to `up` as `--config <json>` (`configuration` in `adapter-io-3`). The kit lists the names its launcher
can build in `configurations.builds`; it never learns which case asks. The closed list:

| Name | Type | What the instance must do | How the suite checks it |
|---|---|---|---|
| `lifetimes` | object of seconds: `accessToken`, `refreshToken`, `authorizationCode`, `pendingRequest`, `grant` (each 5 to 86400) | issue tokens, codes, pending requests and grants with these lifetimes | `expires_in`, `exp`, and the moment Core refuses the item |
| `readBudget` | `{ "requests": n }`, 1 to 1000 | refuse reads past n per grant | read n + 1 is refused |
| `secondOwner` | `true` | provision a second owner account and write its credential to the env file | a distinct Core subject at setup |
| `confidentialClient` | `true` | accept confidential clients | token endpoint authentication methods in discovery |
| `traceConnects` | `true` | run the server so that every outbound internet connection that it or any process it started opens is recorded from outside (a host trace of its connect calls), and answer the faults `outbound-mark` and `outbound-since` of section 4.12. A server that holds a client by the address of its metadata document fetches it: the suite sets aside connections to the addresses of the host it published client documents on | the launcher's own record; the product's replies name the authorization server it uses |
| `durable` | `true` | keep all state in `$PDPP_STATE_DIR` across a restart | a read-back after the suite restarts the instance |
| `historyLoss` | `true` | start from a state directory whose change history is discarded while grants and records remain | Core's change reads after setup |
| `hostedIdentity` | `true` | sign owners in through the product's own hosted identity service instead of local accounts | the sign-in page origin |
| `introspectionPeer` | `true` | answer every token question by introspection at the suite's authorization server peer (`PDPP_PEER_AUTHORIZATION_SERVER_URL`), with the client id and secret the suite passes as `PDPP_INTROSPECTION_CLIENT_ID` and `PDPP_INTROSPECTION_CLIENT_SECRET` | the peer's introspection log |
| `storeFault` | one of `legacy-authorization`, `field-lookup`, `unsafe-projection`, `expired-checkpoint`, `internal-fault`, `invalid-stored-time` | start with that fault in its own store | the product's answer to the case's requests |

The suite groups cases by the configuration they need, so many cases share one configuration, and each configuration
also runs the baseline cases (sign-in, approve, owner read, client read, grant end); a baseline result that differs
from the default configuration's makes the claim `incomplete`. A value the suite can observe and finds not honoured
ends the case `error`. A configuration the launcher does not build leaves the cases that need it `not-run` (section
3.2). A throwaway server kit that builds no `lifetimes` and binds no `clock` still runs: every case that needs a set or
moved lifetime stops on the one reason "no lifetime control", so all expiry records are `not-run` together and the
claim cannot be complete. The kit cannot choose which expiry records run, and the product stays measurable. A hosted kit has no launcher, so it builds no configuration and binds no clock (H3): intake reports the same "no lifetime control" gap for a hosted server kit. The lifetimes of the default
configuration are the suite's: 300 s for access tokens, 60 s for codes and pending requests, 3600 s for grants and
refresh tokens. This copies the OpenID suite's test plan variants: a plan names its configuration as typed values,
and every test in the plan runs under it (D19).

Peers the product needs (`peers.needs`) start before `up`. Their addresses arrive as `PDPP_PEER_<KIND>_URL`, a second
peer of a kind as `PDPP_PEER_<KIND>_2_URL`, where `<KIND>` is the kind in upper case with `-` written `_`. Peer kinds:
`authorization-server`, `resource-server`, `companion-resource-server`, `upstream`, `declaration-host`,
`downstream-holder`, `client`. A client product lists its registrations in `peers.registrations` (name, client id,
token endpoint authentication method, secret reference or JWKS URL, redirect URIs on `{app}`). The suite's
authorization server peer accepts exactly those redirect URIs, as an OpenID plan configuration does.

### 4.2 `identities`

Seven actors: `owner`, `secondOwner`, `grantor`, `appUser`, `operator`, and the two owner scopes `ownerNarrow` (an
owner credential limited to one instance) and `ownerForeign` (one limited to another source). Each has a `credential`
reference, or a `login` plus a `secret` reference with `signIn` by route (`signIn`) or by page task (`sign-in`), or
both when the product needs an API credential and a browser session. `ownerNarrow` and `ownerForeign` take only
`credential: "mint"`: the suite mints each through the `ownerTokenMint` route and probes it before use (K-e); a kit
that mints any other actor, or mints with no `ownerTokenMint` route, is refused. `signIn: "signer"` has the owner sign
in on the product's page with a wallet key: `signerKey` is a reference to that key, which the launcher writes to the
env file, and the suite signs only through its own signing policy and never logs or keeps the key. `renewedAtStart` on
`owner` says the bring-up issues a new bearer on every start, so the suite may spoil the one it holds. `pageSession` gives
the owner's page session as a cookie the product's bring-up issued. A page
sign-in starts at `addresses.signIn`. `presentation` says how the suite sends the credential or session later: bearer,
cookie (named) or header (named). A product that shows its user a key after sign-in binds `revealKey`, which returns
`appKey`; the key addresses the product's own routes only (R5). At setup the suite resolves every actor to a Core
subject and ends the case `error` when two actors resolve to one subject. Intake refuses two actors with one login or
one credential reference. The owner may also carry `subject`, a reference to the owner's internal (storage) subject id, for the cases that check a record or an introspection answer carries the internal subject (AS-9 client context, 7.4-6) and need it independently of the product's own answer.

### 4.3 `clients`

`clients` lists `client` and, where Core asks for a second client, `client2`, once each, each public or confidential,
registered `preregistered` (a fixed `clientId`, and a `secret` reference for a confidential client), by the
`clientRegister` route, or by a client metadata document the suite publishes. A confidential client registered by route
returns `clientId` and `clientSecret`; the suite keeps the secret in memory only (section 6.7).

A case that waits for a grant to end names a short-lived client, `expiry`: `type` `public`, `registration` `preregistered`,
and the `clientId` `lifecycle_expiry`, which the product registers with a grant lifetime of a few real seconds (about 20).
The suite makes the grant as that client on the same flow routes as `client`; the ending the product answers is the
deadline, and the ending the case asked for is a lower bound. A product whose owner chooses the ending at approval needs no
such client: its `reviewRead` or `reviewDecision` route carries `{ownerExpiresAt?}`, and the grant ends when the case asked.
A kit with neither leaves those cases `not-run` on `lifecycleDeployment.issue.lifetimes`.

A case that needs a client with a secret (the token-family and lifecycle cases that judge client authentication) uses a
third entry, named `confidential`: `type` `confidential`, `registration` `preregistered`, its `clientId` and a `secret`
reference. The product holds that client only after the suite starts it with the `confidentialClient` configuration
(section 4.1), so the reference resolves to a private value the launcher writes to the env file then, and the suite
reads the file again after the start. The suite makes the grant as that client on the same flow routes as `client`
(the owner's browser returns to the suite's own listener) and sends the client's `Authorization: Basic` header
(RFC 6749 section 2.3.1, both parts form-urlencoded) on every client-side request it makes as that client: the code
exchange, a refresh, a revocation, a lifecycle call. A kit never writes that header on a route (`Authorization` stays
forbidden in route headers). A kit with no `confidential` entry, or a launcher that does not build the configuration,
leaves the cases that need it `not-run` on `lifecycleDeployment.issue.identity`. `clientTrust` marks a
client trusted where Core lets an operator do so. `hostedClients.offer` (a purpose code and one stream with its fields) is the
request the suite pushes on `pushedRequest` to see whether the product fetches and admits a client metadata document
the suite publishes; the operator gives the run its document host (`PDPP_RUN_DOCUMENT_HOST`), never the kit.

### 4.4 `declare`

`declarationSubmit` sends the suite's source declaration. Its body template writes the declaration in the product's own
form from the case values in section 6.3 (`{declaration}`, `{declaration.source.name}`, `$each` over streams); there is
no conversion executable. The read-back through Core must equal the suite's declaration (R4): the whole declaration in
canonical form, so a stream the product adds or drops makes it differ. A revision (a changed time field, a dropped or
added stream, a new preset) is a second `declarationSubmit` with the suite's revised declaration; the read-back must
equal the revision, and the suite checks that existing grants and records survive as Core says. `declarationWithdraw`
withdraws the source's declaration; Core must then read it as withdrawn. `eligibility` sets an owner's eligibility for
a source.

`declarationDocumentSubmit` sends one Core declaration document exactly as a case wrote it, unknown members and invalid
values included: its body is `{document}` or a JSON wrapper containing exactly one `{document}` member outside arrays.
The kit may not rebuild the document. Companion leaves are fixed text, numbers, booleans, `{sourceAlias}`, or the
listed document-member placeholders (section 6.3). For example, `{"source_declaration":"{document}","name":"{document.display.name}","streams":"{document.streams?}"}`.
Missing companion values are omitted; present values keep their JSON type, even if invalid. The
admission cases that judge a product's answer to a document member use it. A kit may point it at the same URL as
`declarationSubmit` when the product takes Core documents there.

Destructive history cases on a shared instance require both the protected owner GET `lifecycleHistory` and
the owner POST `lifecycleReestablish` under the independently provisioned owner session. These controls must
work while history is unavailable, and they cannot reference `{ownerToken}`. The suite sends the bootstrap credential
first. If the control answers 401 and the kit declares `ownerTokenMint`, the suite asks the running product for one new
owner token and sends the control once more. It never sends a token minted before the restore. If the product mints none
in that state, the 401 stands.
The suite checks `current: true` before changing history; unavailable controls are Not run, not permission to mutate.
On hand-back the suite adopts the restarted instance, uses that recovery only after a protected `current: false`
read, and verifies `current: true` afterward. A marked reboot requires actual fresh owner proof: the declared
`ownerTokenMint`, or an independently authenticated `lifecycleHistory` read. Public health alone is not proof.
A product that states it detects no restore (`detectedRestorePaths: []`) has no history currency to read. Its owner-only
`ownerGrants` read, sent with the credential of the new start, is then the proof.
The suite runs ordinary legacy and family cases before any case in the same group that declares a disruptive control.
Disruptive cases can stop, restart, restore or otherwise leave the shared instance unable to support later observations.
The suite keeps the slice closed if hand-back fails, reports only the failed proof's closed reason and numeric status
when available, and preserves a fatal credential adoption error.

Where ordinary observations cannot establish privacy equivalence across every supported entry point, the suite requests
a signed operator statement that the observable answer on every supported route, including noninteractive routes, is
equivalent to an ordinary owner decline. Missing equivalence evidence is Not run, not Pass or a suite error.

An optional `declarationRead` reads the AS's independently stored declaration for `{source}` or `{sourceAlias}`.
It is a same-AS GET with no request body, sent signed out or with the legitimate owner session. Map the complete returned
Core declaration as `returns.artifact` (for example, a product envelope may carry it under a nested key). The suite checks the
returned source identity, uses the product's own opaque `declaration_version`, and compares fresh reads with the boot
snapshot. A missing or changed document cannot be replaced with the declaration the suite submitted.

`declarationDocumentSubmit` may map `returns.declarationVersion` (the version the product's reply names) and `returns.retainedDigest`
(the digest of the bytes the product first accepted for that version). A reply that names the version the document carried is
the product's decoded admission, as for `declarationSubmit`; the digest lets the equivocation case tell a retained revision from
`grantErase` may map `returns.instructionId` and `returns.instructionAcceptedAt` (the identifier of the erasure instruction the reply names, and the instant it was accepted); a case that needs an acknowledged erasure instruction reads them.

a replaced one when the product serves no readback. The cases that ask only whether a document was admitted (closed enums,
view membership, consent-time fields) are answered over this route: a 2xx is `accepted`, a 4xx the product wrote as a refusal
with its own error code is `rejected`, and any other answer (a refused credential, a 5xx, a throttle) says nothing about the
document. `declarationWithdraw` may map `returns.streams`, the stream names the product says its declaration retains after the
change; the suite uses that list for the withdrawn-stream arrangement instead of Core's owner roster, which lists the streams
that hold records and so still lists a withdrawn stream whose records the product keeps.

`internalSubject` (`${NAME}`) names the launcher value holding the subject the product keeps the owner under, which the launcher computes outside the product; the cases that judge what a product's introspection says of a client or owner token compare it with that value, never with the answer itself.

`localResourceResolution` (`{ "source": "..." }`) is the product's own statement that its resource server resolves resource tokens within the same deployment as its authorization server, either by a local equivalent or by calling an introspection endpoint in that deployment. `source` cites where the product does it. With it, the co-located local-resolution cases run against the product's introspection answers; they do not establish that a separate-deployment exchange occurred. Without it, those cases stay Not run. The suite never infers local resolution from a kit route.

`recipientTerms` (`{ id, source }`) is the id the product names recipient terms with when it keeps no standing terms and the request's own terms stand (Core 1274); the suite takes the version from the declaration revision it last sent, and compares both with the `recipient_terms` of the retained consent record read through `grantConsent` (case AS-45). `source` says where the id comes from.

`declarationAcceptance` (`{ scope, source }`) says whose state the acceptance of a source's declaration is: `public` (every
owner) or `owner` (private, per owner, so the check is deferred to the owner's review; Core 1214, 1220, 1222, 2543). The
product says it; a request that only the declaration makes invalid is judged against it. Without it those records are not run.

For the admission cases, `declarationSubmit` also offers a case's candidate declaration, with the case's version and presets in
`{declaration}`; a template that writes the streams by descriptor carries the version in `{declaration.source.version}` and the presets in `{declaration.presets}` (each `{id, name, label, streams: [{name, fields}]}`, Core Section 6), and a case whose submission sets a member the template does not carry is not run.
Where the reply names the version the product admitted, the kit maps it as `returns.declarationVersion`; the suite reads
that as the product's decoded admission decision, and otherwise judges only the status and the reply's error code.

### 4.5 `seed`

`ingest` sends the suite's records for one stream; `ingestDelete` removes some; `blobUpload` stores one blob a record
refers to. The suite calls `ingestDelete` and `blobUpload` once per record or blob, with that record or blob in scope.
Records carry an `{instance}` when the source has more than one instance; the owner read-back must equal the supplied
set keyed by (instance, stream, key) (R4). `sourceAliases` maps a suite source name to the product's name (section
6.3).

Core defines no ingest wire form. For the conflict records the suite uses its reference form (409, code
`conflict` at `$.error`, the key at `$.key`) unless the kit states `ingestConflict` (status, code path, code, key
path). The schema allows only 400, 409, 412 and 422. A conflict check passes only when all of these hold: the first
write was accepted and reads back through Core; the conflicting write gets the stated status, the code at the code path
equals the stated code, and the value at the key path equals the conflicting record's key; and the stored value read
through Core is unchanged. In the same case the suite sends the conflicting write once without a credential and once
with a malformed body; when either answer also matches the stated form, the form cannot tell a conflict from a
refusal, and the case ends `error`. The stored value is read back through Core, never through a kit route.

The seed also reads back, per stream, which instances the owner may read: each instance handle the owner's list showed is
read again alone (`instance_id`) with the suite's own credential, and is named only when every row of that read is its
own. A product that answers one instance's read with another's confirms none, and no member is supplied.

`seed.extra` lists streams and rows a product needs beside the suite's cast (for example a field it requires): the
suite declares the streams, writes the rows through `ingest` under the named instance (`first` or `second`) and reads
each back; they never decide a verdict. `seed.foreign` is one record of a second source the product serves, for the
owner credential limited to another source (`ownerForeign`) and the cross-source reference: the suite names that
source `https://fixture.invalid/owner-alternate-source`, `sourceAliases` must map it to the product's own second
source, and `stream` must be a stream that source already declares. `passive.instanceIdPrefix` is text the suite puts
before the random part of each disposable instance handle it registers, for a product that takes handles of one shape
only.

### 4.6 `owner-review`

Page tasks only (Q2, settled as OpenID settles it: consent is always in the browser). The suite's browser follows the
authorization request, runs the task's commands, checks that the final URL is on `{request}` or the client's redirect
URI, captures the whole page, and reads the outcome through Core: the code, the token, the grant and its selection. The
`show` capture is taken after the task's waits and before any decision; its page text must name the requesting client,
the source, and every requested stream (by name or by the title in the declaration). A decision task is captured
before its first command, just before the decision click, and after the decision, and R10 decides whether the
decision was the owner's act.

Signed-out client entry. For a product that takes the client's push at its app and shows the owner a page for it, the
suite pushes through `routes.pushedRequest`, opens `addresses.consentEntry` with no credential and without following a
redirect, and reads the reply itself. A reply is recognised as the product's sign-in only when it redirects to
`addresses.signIn` with a single `next` parameter that names the consent entry page with a query. The suite judges
whether the reply repeats the client's callback, state, challenge or selected data outside that continuation. A push
answered 429 is sent again after `retry-after` (at most 65 s, three times).

Disclosure statements. Core 6.16 has the final review state what happens to held data. A product whose pages do not mark
each statement by its meaning declares `disclosure`: `regions` (names of `capture` regions of the `show` task, each read as
text), `language`, and `facets` (for each facet, case-insensitive regular expressions that match the sentences stating it).
The suite splits each region into sentences and tags a sentence with the first facet whose pattern matches; a sentence no
pattern matches stays untagged. A page that showed no region gives an empty list, an observed absence. The patterns say what
a wording is about; whether it states the duty is the case's judgement.
Client deletion offer. Whether the synthetic client offers deletion inside the client is a fact about the client, not
something a review shows: a product declares `clientOffersDeletion` (`offers`, and `source`, how the operator
established it). The held-data case then expects the offered-deletion instruction on the final review exactly when
`offers` is true; without the member it stops naming `selectionFixture.clientOffersDeletion`.

Consent readbacks. The selection fixture's issuance journal is the owner's grant listing (`ownerGrants`) read before
the client's request and after its outcome, on both the pushed and the api-approval flows; retained display values
come from the `grantConsent` record's `display_values`. A record that keeps the wording of earlier steps in a list of its
own names that list as `returns.earlierDisplayValues`. Declaration text from steps before the final review is read
from those steps' own `declarationLabel` captures. The conditions a final review represents as Core-enforced are the
`show` task's `coreConditions` capture region (its items, or its lines; a named region a settled page does not draw
is an observed absence), and a refusal states its own as `core_conditions`. A condition the owner proposes travels
as `{ownerCondition}` on `reviewRead`/`reviewDecision` when a route declares it. An identity client's registered
logo is named by `identityClients[].logoUri`, and the approved local copy's origin by
`identityClients[].proxiedLogoOrigin`.

Disclosure wording. The held-data and onward-disclosure rules (Core 6.16) compare the final review with the product team's
tested wording. A product declares `disclosureTemplate`: its `language`, for each facet the exact sentences it uses
(`accepted`, and `contradicting` and `omissionSafe` where it has them), the exact sentences that equate the client's duty with
technical prevention (`preventionClaims`, empty when it has none), and for each retention limit and expiry action the exact
sentence (`retention`). The suite compares what the review shows with these sentences word for word; a sentence that matches
none is left for human review and is never judged. The template says what the product's team tested; it decides no verdict.
The rules about what the review says of held data (Core 1286-1299) read a sentence by its meaning first. Where the suite does
not recognize the product's own words, a duty is stated when the review shows every sentence the template lists for that facet
and no sentence that contradicts it.
A passing observation adds “in wording the deployer's template lists” only when the listed wording was needed to establish the requirement.

Producer decisions. The record rules about append-only duplicates and conflicts, invalid keys and mutable overwrites write to a
disposable instance the suite opens itself: it registers a fresh connection of its operator source
(`https://pdpp-conformance.invalid/source/operator`, streams `operator_append` and `operator_mutable`, which the product
declares beside its other fixture sources and lists in `sourceAliases`), mints the owner credential for that connection, and
writes through `ingest`. A product that chooses a connection's id itself declares `instanceCreate` in place of `instanceRegister`
and `ownerTokenMint`: the owner's own credential then writes and reads, and the kit's `ownerReadScope` names the parameter that
limits an owner read to one connection (`{instance}`). With `instanceCreate` the suite
first writes one delete of a key it never wrote to the new connection, so a product that answers for a connection only after
its first write can be read while it holds no record. Where the owner token's introspection names another handle for that
connection (`pdpp_instance_bindings`, Core 2002), owner reads and record comparisons use the handle. The product's reply to a submitted record is its own; a kit says where it states the decision with
`producerReceipt`: `outcome` and `flag` are plain paths into the reply, `accepted` and `duplicate` the `outcome` values for a
stored record and for an unchanged re-delivery, and `conflict` the `flag` value for a re-delivery with different data. The
suite reads whether a record is stored through Core, never from this reply.
Each operator stream also declares an optional number `amount` and string `unit`: for the projection-meaning rule (Core 4.3-8) the suite writes one record that holds both, and has the owner approve one client grant that names the unit and one that leaves it out.

Profile token kinds. `companionToken` (`kind`, `path`) states the one token kind beyond `client` and `owner` that the resource
server accepts: the credential that one request with several approved details gives. The suite asks for such a credential,
reads `path` with it and without a credential, and holds `pdpp_token_kinds_supported` against the kind (Core 2045). When only another
protected resource of the deployment accepts the kind, add `otherResource: true`: this resource must then refuse the valid
credential on `path` with 403 and not advertise the kind; a resource that serves it is held to advertising it. A product
with no such kind answers `extension-profiles` false and declares nothing here.

Companion binding (Core 1333). The one-detail rules are Not applicable only when the product says it has a credential over
several grants and gives one: the kit states `companionToken`, or the authorization server's metadata advertises
`pdpp_package_disconnect_endpoint`. Accepting two details and issuing one token is not such a statement.

HTTP captures. The contract-version, projection and record-list time-window rules (Core 1508, 2247, 2490, 2494) read ordinary client
lists of a disposable instance. The suite opens one of its operator source (as above), writes the rows, has the owner approve a
client grant over that instance on the product's own pages, and reads the list itself over a socket that keeps the trailer
section. It also reads the resource server's own base as the resource identifier. `operatorHttp.browser` (`credentialed`,
`policyAllowsAnyOrigin`) is the cross-origin policy the product's operator states for its browser clients; the browser origin is
the kit's `{app}` base, offered only when it is a loopback origin other than the resource server's. The same grant route gives the
mutable-stream fixture its time-bounded client grant (4.4-5). A step the product refuses leaves that capture out, and the case that
needs it stays not run naming it.

Fan-in fixtures. For the fan-in rules (Core 2336) the suite opens two disposable instances of its operator source and writes
records of distinct keys into them. Its owner scope is a credential minted for the whole source, so `ownerTokenMint` writes
`instance_id` as `{instance?}` for a product that mints a source-wide credential when it is left out. It asks the owner for a client grant
over both instances. A product that refuses one (Core 1184 and 1398 say what an explicit list means, not that a server issues it)
gets the grant of the first instance alone, marked `fanInRefused`; the suite then also sends the same selection as the client and
reads the product's refusal beside the owner's `ownerGrants` list before and after it, which shows that no grant lists two handles.

### 4.7 `lifecycle`

Owner and operator actions on an existing grant, by route or page task, with the actor the route table allows (section
6.2): an owner action is sent as the owning actor, an operator action as the operator. The suite judges each from Core
state it reads itself: the token is refused, the grant reads as ended or narrowed, the records are gone. `history` and
`pending-actions` are page tasks: what the owner sees is a page capture, never a route's answer. Each display capture
must name what the case put there, or it ends `fail`: `history` names the client and the streams of every grant the case
made; `pending-actions` names the client of the pending request; `show-ending` names the client, the grant's streams
and the ending the case chose. A blank page that satisfies the wait passes nothing.

Where a kit binds both a route and a page task for `end` or `erase`, the page is pressed only for an ending the owner's
own review lists: when that review does not answer or does not list the grant, the page has no choice to offer for it
and the action goes on its route, whose answer the case judges as before. The same holds for a disposition no page can
send and for an erasure the page has no control for in the grant's state (erasing an active grant now, or asking at the
end for one already ended).

### 4.8 `clock`

`launcher clock --advance <seconds>` or `--set-back <seconds>` moves the product's clock (D1). After a move the suite
reads the HTTP `Date` header of the reply from the health address (`addresses.health`), which every throwaway product
answers without a credential, and refuses the step when it moved by a different amount (tolerance 2 s). With no `clock` verb the suite waits in real time up to its wait cap (section 5), using the short `lifetimes`
configuration it chose (section 4.1). A throwaway server kit has one of the two. A hosted kit has neither, so its
expiry records are `not-run` (H3).

### 4.9 `app-driver`

Client products. Actions bind to routes (`appAuthorize`, `appSync`, `appRead`, `appHeld`, `appDisconnect`,
`appLifecycleQuery`, `appLifecycleReport`, `appRevoke`, `appRecover`) or, for a client with no route or page, to command
actions with the same names. Each action gets the case values in `actionInput` (`adapter-io-3`). `appAuthorize` returns
a `connectionId` and an `authorizeUrl`; the URL must be the suite peer's authorization endpoint (R6), and a null
`authorizeUrl` means the product completes the grant without a redirect, which the suite peer observes at its token
endpoint. Output formats are in `adapter-io-3` (`authorizeOutput`, `readOutput`, `heldOutput`, `ackOutput`); a route
response is read with the same shapes. R2 applies to `read` and `held`. The suite judges held-data duties from its
peer's log (for example, the peer is asked for data after the disposal deadline), `app-show` captures, and what the
client does after `clock`, restart and `down` of its own instance. A client with no page has no `app-show`; its display
records stay `not-run` and its claim `incomplete` (section 12).

### 4.10 `collect`

Collection runtimes. The suite owns the inputs a run sees and the name it runs under:

- `collect.runs` lists, for each published source declaration (a `subjects` entry of kind `source-declaration`), a
  directory of recorded upstream responses in the kit. The run name is the kit's label; the launcher never sees it.
- For each run the suite starts its upstream peer serving that directory at `PDPP_PEER_UPSTREAM_URL`, writes a
  read-only copy of the declaration to the path in `PDPP_SOURCE_DECLARATION`, and calls `launcher collect --run <id>`
  with a fresh random id.
- Beside the clean run, the suite runs the same inputs with faults it injects at the HTTP layer of its upstream peer
  (an error status, a dropped connection, a rate limit, a truncated page), and judges how the runtime signals a failed
  or partial collection. A fault run must end with a non-zero exit or a failure envelope; an exit 0 that reports the
  run complete is a failed run (exit 1, with a note naming the run and the fault), and no signal at all is never a
  pass. Fault signalling and provenance close no catalogue record (section 12). The failure envelope is a failed `DONE`. A `SKIP_RESULT`
  is not one: the Collection Profile calls it "an intentional omission" (5.5) and has a failed run emit failed `DONE`
  and exit non-zero (5.8), so a run that skips and then ends `DONE succeeded` with exit 0 is `fail`.
- Input layout: a file's path under the run's `inputs` directory is the URL path the upstream peer answers with that
  file's bytes (`calendar.ics` answers `GET /calendar.ics`). Query strings are ignored; a path with no file answers 404.
  There is no per-request script, header or status file; a run that needs different answers to the same path has no
  form here.
- The runtime writes RECORD envelopes as the Core collection profile defines them to stdout, or ingests to the suite's
  resource server peer (`PDPP_PEER_RESOURCE_SERVER_URL`). Exit 0 means the run completed; any other exit means it did
  not, and the suite judges what the runtime reported. Exit 3 means "not offered" (section 3.2) only for a clean run;
  under a fault, any non-zero exit, 3 included, is the runtime's failure signal.
- The suite compares what it captured with what its upstream peer served and with the declaration. Provenance: every
  record's primary key value must appear in the responses the peer served in that run, or the run is `fail`; canned
  records that never came from the upstream cannot pass (a failed run, exit 1, as for a fault). A key the runtime derives (a digest of served values) is in
  no served byte, so it fails this check; that is a measured result about the runtime, not a gap in the suite. Coverage: across the clean runs every declared stream yields
  at least one record and every declared property is non-null in at least one record; less leaves the claim
  `incomplete` (K2). The inputs are still the kit's recordings (C6).

### 4.11 `procedures`

Executable evidence and processing profiles. Each entry names a `subjects` entry of a profile kind, a runtime and the
operations it implements. The suite fetches the subject, checks that its digest equals `pins.product` or
`pins.components.<subject name>`, and runs it in the sandbox in section 6.7, one `procedureRequest` per call. The
suite chooses every input: valid items it built by the profile's own rules, and copies it changed in one property each
(a past deadline, a changed digest, a wrong signer, a fresh random constant). It knows the right answer for each input
and compares the procedure's `procedureResponse` with it. A procedure that accepts everything fails on the changed
copies; the procedure is never asked to judge itself, and its output alone decides nothing. Valid and changed inputs
cannot be told apart by form: both are serialised the same way (RFC 8785 canonical JSON), both carry fresh random
constants, and the suite also sends valid inputs it built afresh, so "not seen before" never means "changed". An
accepting `attest` or `acquire` answer must carry the output the operation produces, which the suite checks as it
checks any item of that profile; an empty output is `fail`.

### 4.12 `fault`

A kit may offer test-only faults through the launcher verb `fault <name> [--arg <value>]`, the way WebDriver and the Web
Platform Tests let a vendor declare test-only hooks. The names are a closed list; the suite never learns how the product
makes one, and a name the kit does not offer exits 3 (section 3.2), leaving the cases that need it `not-run` naming it.
The suite sets the same environment as for `up` (`PDPP_STATE_DIR` and the rest). The result of a fault is read from the
product afterwards, by ordinary requests; a fault's own output decides nothing except where stated.

| Name | Instance when called | What the launcher does | Stdout |
|---|---|---|---|
| `history-loss` | stopped | discard the authorization history (the ordered change record) while grants and records remain | none |
| `store-version-unsupported` | stopped | change the version the authorization store records for itself to one no build of the product supports | none |
| `store-shape-malformed` | stopped | put text where the store's version record belongs | none |
| `store-emptied` | stopped | replace the authorization store (database, sidecars, anchor and journal) with an empty one | none |
| `store-binding-absent` `--arg <grant id>` | stopped | remove, from the stored record of that grant, the member that binds it to its client (the record stays intact in every other way) | none |
| `database-copy` `--arg <id>` | stopped | keep a copy of the authorization database and its sidecars only, named `<id>` | none |
| `database-restore` `--arg <id>` | stopped | put that copy back, leaving every other file as it is (the restore path `database-only`) | none |
| `wall-clock-offset` `--arg <seconds>` | stopped | set the wall clock the product reads at every later start of this instance, as a whole number of seconds from the machine's (a negative number sets it back; `0` sets it right); the verb is not offered without the means to shift a process's clock | none |
| `serving-instance` | running | read, from the machine, the identity of the process now answering | the identity, one line |
| `child-write-arm` `--arg <n>` | running | make the product's `n`th write of the authorization anchor, counted from now, fail once with an I/O error (the suite sends one owner ending whose grants are written one by one, so the grant at index `i` is write `i+1`; or one client revocation of a credential that covers one active and one ended grant, with `n` 1 and only the active grant named to `child-write-observe`) | none |
| `child-write-observe` `--arg <json>` | running | from the machine's own trace of that write and the store's records, read which grant's write failed and that the earlier grant's record was kept first; detach the fault. The argument is `{"grants":[...],"grantId","position"}` | `{"grantId","precedingGrantId","instanceId"}`, or none when the boundary was not seen. A product that keeps the endings of one action in one transaction has undone the earlier one: after reading the store, answer `"precedingGrantId":null,"together":true` |
| `outbound-mark` | running | in an instance started with `traceConnects`: the position, as a whole number, that the trace of the server's outbound connections has now | the number |
| `outbound-since` `--arg <n>` | running | the internet connections (not local sockets) the server, or any process it started, opened after position `n` of that trace | `[{"family":"inet"\|"inet6","address","port"}]` |
| `outbound-open` | running, optional | the internet connections the server, or any process it started, holds open now and did not accept on one of its own listeners. Without it, a server that connects elsewhere when it starts (to look for updates, say) cannot be measured as one deployment | the same list |
| `pending-action-write-arm` | running | make the next open of the file the product records an owner action taken while its history is unavailable in fail once with an I/O error, from outside the product | none |
| `pending-action-write-observe` | running | read, from the machine's own trace, whether that open failed as made; detach the fault, and be safe to repeat | `{"failed":true\|false}` |
| `evidence-write-arm` | running | make the next write of the terminal-event evidence file fail before it is acknowledged | none |
| `evidence-write-release` | running | undo `evidence-write-arm`; called when the request that met it has been answered, and safe to repeat | none |
| `history-store-fault` | running | take the store the authorization history is kept in out of the product's reach, from outside the product and without changing what it holds | none |
| `history-store-repair` | running | undo `history-store-fault`, and be safe to repeat | none |
| `history-devices` | either | read, from the machine, the device each file the history is kept in is on | `{"files":[{"name","device","read"}]}` |
| `declaration-fetch` `--arg <scenario>` | either | retrieve a declaration in one scenario and report what happened (section 4.13) | one trace |
| `stream-completeness` `--arg <json>` | running | read, read-only from outside the product, whether the product's store holds a completion receipt for `{"source","instance","stream"}`; exit 3 when the store has no such table | `{"state":"complete"\|"not-complete","read":"<raw value>"}` |
| `stream-complete` `--arg <json>` | running | record the empty stream `{"source","instance","stream"}` complete through the product's own owner route and read the receipt's live count | `{"liveCount":<n>}` |

A product that refuses a damaged store by not coming up is asked to start through `up` again after `store-version-unsupported`,
`store-shape-malformed` or `store-emptied`; `up` then ends before it writes `$PDPP_ENV_FILE`. The suite credits that end as the product's
refusal only when the launcher's stderr carries the product's own words about the persisted state on a line that starts
`operator-diagnostic: `; a start that ends without such a line is a failure, never a refusal. This gives the authorization
family's `loadAuthorizationState`.

The run stops the instance before a stored-state fault, checks that the health address no longer answers, calls the verb,
and starts the instance again on the same state folder, checking that it answers (`src/run/case-channel.ts`). A kit that
offers `history-loss` and `database-copy` with `database-restore` gives the lifecycle fixture `loseHistory`, and `captureMain` with
`restoreMain`; `serving-instance`, `child-write-arm` and `child-write-observe` give `servingInstance`, `failNextChildWrite` and `observeChildWriteInterruption`; `stream-completeness` with `stream-complete` gives `readStreamCompleteness`, `streamCompletenessReads` and `recordStreamComplete` (Core 1270, minimum independent of collection state); `pending-action-write-arm` with `pending-action-write-observe` give `failNextPendingActionWrite` and `observePendingActionWriteFailure`; `evidence-write-arm` with `evidence-write-release` gives `failNextTerminalEvidenceWrite`; `history-store-fault` with `history-store-repair` gives `interruptHistoryReads` and `repairHistoryReads` (Core 1739); `history-devices` gives `historyStorageDevices` (Core 1828: the suite reads the devices, never the product's
own words). The kit declares the restore paths its mechanism detects in `detectedRestorePaths` (Core 1814); the suite reads that
list and never the durability statement's prose. `singleStoreNoReplica` (`{ "source": "..." }`) states that the product keeps one store and runs no replica of it; with an empty list, only this makes the rules about a replica or about unavailable history (Core 1820, 1826) not applicable, and without it they stay undecided. The kit declares the optional features the product does not offer in
`absentCapabilities` (`packages`, `device-code`, `token-redelivery`, `introspection-cache`, `signed-blobs`, `lifecycle-replica`,
`lifecycle-compaction`, `advance-erasure`, `provider-native-source`, `partial-update`, `browser-cross-origin`, `byte-ranges`, `lifecycle-query-limit`), each with `source`, the product's own statement; a case that exists only for such a feature ends Not
applicable after the suite checks what it can observe (for `packages`, that the AS metadata advertises no package endpoint). `advance-erasure` says that no owner can choose a deletion before a grant ends (Core 1578, "MAY"); a kit that declares it must have no `{timing}` or `{advance}` in `routes.grantErase`, and an immediate deletion is still judged. `partial-update` says that no profile the server implements defines partial-update instructions, so it takes whole records only (Core 412, "MAY define"); 4.6-12 is then Not applicable. `browser-cross-origin` says the deployment supports no browser cross-origin client (Core 2494); 8.17-21 is Not applicable only when a preflight from another loopback origin is also given no `access-control-allow-origin`. `byte-ranges` says the file read serves no byte ranges (Core 2370, "if range requests are supported"); 8.L2370a is Not applicable only when the suite's ranged read is also given the whole file with status 200 and no `Accept-Ranges: bytes`. `revocationEndpoint` is the RFC 7009 address the kit states on its own (`url`, which may use the run's `{as}` base, and `source`): the AS-25 cases compare the discovery document's `revocation_endpoint` with it, and with none declared they end not-run naming it. `revocationExtension` names the form fields of the product's revocation endpoint beyond RFC 7009 (`disposition`, `reportedAt`); a case that revokes with an owner's choice or a reported time sends them under those names, and with none declared it ends not-run naming the field. The run's `crash` ability gives `crashDuringRevocation` (the run kills the product `afterMs` after it sent the revocation, answered or not), `crashAfterRetainingRevocation` (killed once the product acknowledged it, the answer dropped) and `restartAfterRevocationCrash`.

For `provider-native-source`, a matched and mismatched admission refusal is Not applicable only with that explicit absence statement; without it, the binding is Inconclusive.

### 4.13 Declaration retrieval traces

For a product whose authorization server retrieves source declarations (Core 942, 944), however it retrieves them: from a
URL, a registry, a package or anything else reached over the network. The kit states `declarationRetrieval.source` and
offers `fault declaration-fetch --arg <scenario>`. The verb prints what happened and nothing else: **the suite judges**.
The records are AS-48a to AS-48d, 5.R942-1, 5.R942-2, 5.R942-3a, 5.R942-3b, 5.R944-1 and 5.R944-2. A trace is the kit's
report of its own product, so a result that rests on it is product-declared.

The product's own retrieval code runs under a network policy and against servers the kit controls. The suite names one of
three scenarios:

| Scenario | What the kit arranges |
|---|---|
| `accepted-pointer` | a pointer the product accepts, answered with a redirect inside the policy |
| `redirect-outside-policy` | a pointer the product accepts, answered with a redirect to a target the policy does not allow |
| `remote-schema-reference` | an accepted pointer whose declaration needs a remote schema |

A trace is one JSON object:

```json
{
  "outcome": "rejected",
  "refusal": "the redirect target is outside the network policy",
  "attempts": [
    { "hop": 0, "url": "https://registry.example/declaration", "credentialHeaders": [], "remoteSchemaRetrieved": false,
      "validation": { "resolved": ["203.0.113.5"], "allowed": ["203.0.113.5"], "at": 1 },
      "connection": { "address": "203.0.113.5", "at": 2 } },
    { "hop": 1, "url": "https://internal.example/declaration", "credentialHeaders": [], "remoteSchemaRetrieved": false,
      "validation": { "resolved": ["10.0.0.7"], "allowed": [], "at": 3 } }
  ]
}
```

- `attempts` is every request of the one retrieval, in the order made, from the declared pointer to the declaration: a
  challenge, a token request, each redirect. `hop` counts redirects only: 0 for the pointer and every request the product
  makes itself, one more for each redirect followed or refused. The first attempt names the accepted pointer's host.
- `validation` is the network-policy decision made for this attempt: what the name resolved to, what of that was allowed,
  and when. `connection` is the socket then used; leave it out when the attempt was refused before connecting. `at` is any
  number that orders the events of one trace; two events with one value have no order.
- `credentialHeaders` names every credential the request carried (`Authorization`, `Cookie`, `Proxy-Authorization`; a
  credential sent in a URL or a body is listed as `url` or `body`).
- `remoteSchemaRetrieved` is true when a schema the declaration points to was fetched.
- `outcome` is what the product did with the declaration. A `rejected` trace gives the product's reason in `refusal`.

**Credentials.** Core 942 retrieves a declaration "without ambient credentials", so a credential the product held before
the retrieval fails, on every hop. A server that gives anyone a token on request is the one exception, and only when the
trace shows it:

- the attempt that asked: `challenged: true` (401 with `WWW-Authenticate`);
- a later attempt that got the token: no `credentialHeaders`, to the host the accepted pointer names, with
  `issuedTokenSha256`, the SHA-256 (lowercase hex) of each token its answer returned;
- each attempt that used it: `Authorization` with `credentialSha256`, the SHA-256 of the token sent (the value after the
  scheme), only to the origin that asked.

Anything else sent counts as ambient: a cookie, a token the trace does not show being issued, a token sent on to a
redirect target. Never put a token in a trace.

**What cannot be checked is Not run, never a pass**, with the reason: a hop that is missing (the first is not hop 0, a
number is skipped, no redirect shown for the two redirect scenarios), a connection whose order against its check cannot
be told, a refusal without a `refusal`, no connection to the pointer, or an accepted-pointer control the product did not
accept. What a trace does show can still fail a record. Exit 3 leaves the records Not run naming the control; output that
is not a trace does too.

## 5. The run, in order

1. **Intake.** Validate both files against the schemas. Run every check in section 3.4 that needs no running product,
   then start the product once (throwaway) or reach it (hosted) for the checks that read health and discovery. List
   every gap. A refusal stops the run before any case.
2. **Prepare.** `launcher prepare` once per run (optional verb).
3. **Per case**, in random order: allocate listeners and a state directory, start peers, `up`, wait for health, read
   discovery, set up identities and clients, run the case, `down`, stop the process group.
4. **Release.** `launcher release` once per run.

Suite-owned constants, not settable by a kit: clock wait cap 120 s; awaited tester step timeout 300 s; verb timeout
120 s, except `up`, which has `timings.startSeconds`; one case at most 600 s, then `error`. A run split into shards
selects the same records as one run, and the report merges the shards' rows.

## 6. Binding forms

### 6.1 Listeners and addresses

`listeners` names the ports the product needs (for example `HTTP`, `APP`). The suite allocates each and passes it as
`PDPP_LISTEN_<NAME>`. `addresses` (`authorizationServer`, `resourceServer`, `app`, `health`, `signIn`,
`consentEntry`, `reviewEntry`, `contractDocument`) are built from
`{listener.<NAME>}` for a throwaway instance, or a fixed `https://` origin for a hosted one; `health` and `signIn` may
also start with `{as}`, `{rs}` or `{app}`. After intake, `{as}`, `{rs}` and `{app}` mean the checked origins of those
addresses. The suite reads discovery at Core's well-known paths under `{as}` and `{rs}`; a kit names no discovery
address. In the `api-approval` flow, `reviewEntry` (starting with `{as}`) is the owner's review of one pending request
and carries `{sessionId}` exactly once (section 6.8). In the pushed authorization flow, `consentEntry` (starting with
`{as}`) is the consent page for one pushed request and carries `{requestUri}`, the reference the product returned (K-b).
`contractDocument` (starting with `{as}`, `{rs}` or `{app}`) is where the product serves one of its contract documents,
with `{version}` where the version goes; the suite reads every contract the product serves there and compares the set
with the signed release inventory (section 8.2).

Optional `addresses.healthBuildHeader` is an HTTP field name, not an address. Its health reply must report one
full lowercase commit (40 or 64 hexadecimal characters), optionally at the end of a version followed by `+`,
with optional `-dirty`, `+dirty` or `.dirty`. Missing, malformed, multiple or body-conflicting values cannot establish build equality.

### 6.2 Routes

Route names are a closed list. A route has `method`, `url` (starting with `{as}`, `{rs}` or `{app}`, with no `//` and
no backslash), `as` (whose credential the suite sends), an optional JSON `body` template, `headers`, and `returns`:
plain paths (`$`, `.name`, `[n]`, and `[*]` only as the last step) for at most these keys: `grantId`, `grantIds`,
`clientId`, `clientSecret`, `connectionId`, `authorizeUrl`, `appKey`, `session` (R5), `instructionId` and
`instructionAcceptedAt` (`grantErase`: the acknowledged erasure instruction's identity), `grants` (`ownerGrants`, section
6.8) and `declarationVersion` (`declarationSubmit`, section 4.4), `sourceIds` (`ownerSources`). The flow routes read the names of section 6.8. The suite sets authentication
itself; a kit header may not be `Host`, `Authorization`, `Cookie`, `Content-Length` or `Transfer-Encoding`, and no
value may hold CR or LF. A route sent as `owner` may put `{ownerToken}` in a header: the suite mints that token through the
kit's `ownerTokenMint` route with the owner's own credential, for the source the case names (else the suite's default
source), without naming a connection, and mints it once per source. A product whose owner routes sit behind a service that
forwards the owner's own token needs it there. A refused mint stops the case naming `kit.ownerTokenMint`. Each name allows only these actors and methods (`owner` means the owning actor the case uses):

| Route | `as` | `method` |
|---|---|---|
| `signIn` | `none` | POST |
| `revealKey` | the actor signing in | GET, POST |
| `clientRegister` | `none`, `operator` | POST |
| `clientTrust`, `eligibility` | `operator` | POST, PUT, PATCH |
| `declarationSubmit` | `owner`, `operator` | POST, PUT |
| `declarationDocumentSubmit` | `owner`, `operator` | POST, PUT |
| `ingest`, `blobUpload` | `owner`, `operator` | POST, PUT |
| `ingestDelete` | `owner`, `operator` | POST, DELETE |
| `ownerGrants` | `owner` | GET |
| `grantConsent` | `owner` | GET |
| `grantEnd`, `grantsEnd`, `grantErase`, `tokenDisable` | `owner` | POST, DELETE |
| `grantNarrow` | `owner` | POST, PATCH, PUT |
| `streamWithdraw` | `owner` | POST, DELETE, PATCH |
| `securityEnd`, `clientEnd`, `decommission` | `operator` | POST, DELETE |
| `ownerClientEnd` | `owner` | POST, DELETE |
| `introspect` | `owner` | POST |
| `ownerOffer`, `ownerNarrowOffer`, `ownerClientOffer`, `ownerDecommission` | `owner` | GET |
| `lifecycleHistory` | `owner` | GET |
| `lifecycleReestablish` | `owner` | POST |
| `sourceAcceptance` | `none`, `owner`, `operator` | GET |
| `instanceList` | `owner` | GET |
| `ownerSources` | `owner` | GET |
| `lookupTrace` | `operator` | GET |
| `authorizeRequest` | `none`, `appUser` (K-a) | GET, POST |
| `pushedRequest`, `tokenExchange` | `none`, `appUser` (K-a) | POST |
| `reviewRead` | `owner` | GET, POST |
| `recoveryRequest` | `none`, `appUser` (K-a) | POST |
| `recoveryReview` | `owner` | GET, POST |
| `recoveryApprove` | `owner` | POST, PUT |
| `reviewDecision` | `owner` | POST, PUT |
| `instanceRegister` | `owner` | POST, PUT |
| `instanceCreate` (returns `connectionId`) | `owner` | POST |
| `ownerTokenMint` | `owner` | POST |
| `viewChange` | `owner`, `operator` | POST, PUT, PATCH |
| `instanceDisconnect` | `owner` | POST, DELETE |
| `instanceDelete` | `owner` | POST, DELETE |
| `appRead`, `appHeld` | `appUser`, `none` | GET, POST |
| other `app*` routes | `appUser`, `none` | GET, POST, DELETE |

A paged `ownerGrants` answer is followed as Core's lists name their pages: while it says `has_more: true`, the suite
sends the route again with `?cursor=<next_cursor>`.

An owner action bound as `operator` is refused: a record about what the owner can do passes only through an owner path.
`grantConsent` reads the owner's retained record of what one grant approved (its URL carries `{grantId}`); the suite
reads the request digest, review digest and approved minimum from its answer. `lookupTrace` reads the product's own trace of the lookups it made for one request (its URL carries `{requestId}`, the
`X-Pdpp-Request-Id` of the suite's own request); the product must run with that trace on. The suite sends an ordinary
refusal and a control that does look up, reads the trace of each, and judges where the first stored-data lookup falls
against the refusal decision (Core 4.7-15, 8.12-11, 8.13-3). A trace that is open, out of order, or from another request
is not used, and the rule stays not run. `ownerClientEnd` is the owner's ending of
every grant they gave one client (`{client.id}`); `clientEnd` is the operator's ending of that client for every owner.
`introspect` is the product's answer to a token question when the owner's credential asks it (the resource server's
channel, Core 1957); the token goes in the body as `{token}`. A product whose owner credential only mints scoped
credentials is asked again under one minted by `ownerTokenMint` for the case's source. The same holds for any owner route that answers 401 to the owner's own credential and carries no `{ownerToken}`: it is sent once more under that minted credential. The suite reads the status and
the decoded body; a refusal is an answer. A client's own question is not this route: the suite sends it to the
`introspection_endpoint` of the product's authorization server metadata, as the client.
`ownerOffer` is the owner's review of the disposition choice for one grant (`{grantId}`), and `ownerDecommission` the owner's
review of the grants a decommission would end; each is read through an `ownerLifecycleView` decoder for its own address.
`ownerNarrowOffer` is that review when the owner ends the grant to replace it with a narrower one (Core 1530). Declare it when the
product serves it at another address than `ownerOffer`; the suite reads `ownerOffer` when it is absent.

`lifecycleHistory` is the owner's read of whether the authorization history is current (`current`, and a nonempty `reason` when
it is not); a restore case reads it beside a fail-closed answer so the refusal is tied to the restore. `lifecycleReestablish`
is the owner's declared recovery of a history found not current; the suite posts it only on the throwaway instance and
reads the answer. `detectedRestorePaths` (top level) lists the restore paths the product's mechanism detects (Core 1814). `persistedGrantVersions` lists the grant-document versions the product's authorization reader supports (the persisted-reader cases, AS-21, damage one of two stored grants and judge the reader's decision for each; the authorization-server case for AS-21a, AS-21b and Core 1477 then changes stored grants one at a time instead of the whole store).

When the owner's lifecycle views (grant list, history currency, stored instruction) are not the suite's built-in
shapes, `ownerLifecycleView` lists one decoder per view: its `url` on a checked base with no query string, and the
member paths of its facts (`top`, or a `grants` or `reports` collection). An `optional` fact that is absent or null is
one the answer does not show. A decoder is data the suite applies to an
answer it captured itself; it never supplies a fact. A fact with a `map` may also set `mappedOnly` and `otherwise`: a
value the map does not name is then read from the `otherwise` path instead (for a stage the product marks in one member
when pending and in another once reported). A `grants` collection may also set `pendingIn` (`path`, `members`, `id`): grants the answer lists as pending requests beside the grants, not on them, read as stage `pending`.
Seeding as `operator` is allowed because it only arranges state, which the suite reads back as the owner (R4).

### 6.3 Case values and templates

Templates in URLs, bodies, headers and page commands may use only these case values. An unknown name is an intake
refusal. `{{` and `}}` give a literal brace. A value that fills a whole JSON string leaf keeps its JSON type
(`"{records}"` becomes an array); inside a longer string it is inserted as text; in a URL path or query it is
percent-encoded.

| Value | Meaning |
|---|---|
| `{as}`, `{rs}`, `{app}` | checked origins (section 6.1) |
| `{request}` | origin of the authorization request the suite sent (page `match` only) |
| `{issuer}` | the issuer of the suite authorization server peer for this step |
| `{peer.<kind>}` | the origin of a suite peer, for example `{peer.client}` |
| `{client.name}`, `{client.id}`, `{client.redirectUri}` | the client being registered or used |
| `{actor.login}`, `{actor.secret}` | the actor signing in (`signIn` route and `sign-in` page task only) |
| `{source}`, `{sourceAlias}`, `{sourceName}` (page selectors only: the last part of the alias, which the owner's pages put before the owner's address), `{stream}`, `{streams}`, `{instance}` | suite source name, its product alias, one or more streams, the source instance; in paired read/write controls `{instanceId}` remains the served handle, while `{instance}` in a write route names the seeded connection |
| `{records}`, `{declaration}` | what the suite supplies to `ingest` and `declarationSubmit` |
| `{declaration.source.name}` | the source's display name in the suite's declaration |
| `{record.key}`, `{record.data}`, `{record.emittedAt}`, `{record.op?}` | one record, inside a loop over `records` or a per-record route; in `ingestDelete`, `{record.data}` holds the removed record's primary-key members (its data as written, or `{"id": key}` when the suite has none) |
| `{stream.name}`, `{stream.properties}`, `{stream.required}`, `{stream.primaryKey}`, `{stream.cursorField?}`, `{stream.consentTimeField?}` | one stream of the declaration, inside a loop over `streams` |
| `{blob.path}`, `{blob.contentType}`, `{blob.text}` | one blob, in `blobUpload` |
| `{grantId}`, `{connectionId}`, `{cursor}` | ids from earlier steps (R5) |
| `{decision.streams}`, `{decision.dropStream}`, `{decision.expiresAt}`, `{decision.language}`, `{decision.identifier}` | the owner decision under test |
| `{reason}` | the operator's plain-text reason for a security ending |
| `{document}` | the exact declaration document a case wrote (section 4.4) |
| `{version}`, `{declaration.source.version}`, `{sourceMethod}` | the declaration version the suite sends, and the product's method for a source |
| `{stream.selection?}`, `{stream.query?}`, `{stream.relationships?}`, `{stream.views?}`, `{stream.semantics}` (`append_only` or `mutable_state`) | a stream descriptor's declared capabilities |
| `{declaration.presets?}` | the selection presets of a declaration revision the suite sends (Core 1387: a grant issued from a preset keeps its fields when the preset later changes); absent in the seed's own declaration |
| `{timing}`, `{advance}` | an erasure's timing: the case's word (`now`, `at-end`) or the same choice as a boolean |
| `{view}`, `{fields}` | the view and fields a `viewChange` sets |
| `{clientId}`, `{redirectUri}`, `{state}`, `{codeChallenge}`, `{codeChallengeMethod}`, `{responseType}`, `{authorizationDetails}`, `{authorizationDetailsJson}`, `{authorizationDetails.<path>}`, `{request.<name>}` | the client's authorization request (flow routes, K-b) |
| `{sessionId}`, `{decision}`, `{reviewDigest?}`, `{ownerChoices?}`, `{ownerChoicesJson?}`, `{ownerNarrowing?}`, `{ownerExpiresAt?}`, `{ownerLanguage?}`, `{grantVersion?}` | the owner's review and decision in the `api-approval` flow (section 6.8) |
| `{code}`, `{codeVerifier}`, `{instanceId}`, `{requestUri}` | the code exchange, the instance a mint or registration names (`{instanceId?}` in a mint: left out when the suite asks for a credential over the whole source), the pushed request's reference |

For the route-only client **session** executor, the granted-read and ungranted-read smoke cases use the
authorization server advertised by the resource peer's protected-resource metadata. In these cases
`{issuer}` names that issuer and `{source}` is the resource peer's canonical source ID; `{sourceAlias}`
is only a product alias. The separate AS peer, its different source ID and the issuer for the read are
recorded in `executor/session-peers.json`. The RS accepts its own issuer's tokens, not the separate AS fixture's;
the bearer challenge identifies the expected issuer. The session binds public and `client_secret_basic`
registrations to their exact callbacks on the checked app listener. A named client on the authorize route selects
that registration; otherwise the first registration supplies the case's client values. Unbound values are refused
before sending a request, rather than being sent as unresolved template syntax.

Each case value may appear only where its step needs it. Intake refuses any other place, so a secret or a decision
cannot be put where it leaks or tells the product which case runs:

| Case values | Allowed only in |
|---|---|
| `{as}`, `{rs}`, `{app}` | the start of a route URL, `addresses`, a page `match` |
| `{request}` | a page `match` |
| `{issuer}`, `{peer.<kind>}` | bodies of `clientRegister`, `declarationSubmit` and `app*` routes |
| `{client.name}`, `{client.id}`, `{client.redirectUri}` | URL and body of `clientRegister` and `clientTrust`; `{client.id}` also in `ownerClientEnd` and `ownerClientOffer` |
| `{actor.login}`, `{actor.secret}` | the `signIn` route body; `text` commands of the `sign-in` task |
| `{source}`, `{sourceAlias}`, `{stream}`, `{streams}`, `{instance}` | URL and body of any route except `signIn` and `revealKey`; `ownerReadScope` (`{source}`, `{sourceAlias}`, `{instance}`); page selectors |
| `{records}`, `{record.*}`, loops over `records` | URL and body of `ingest` and `ingestDelete`; `{record.key}` also in `blobUpload`, naming the record the blob belongs to |
| `{declaration}`, `{declaration.source.name}`, `{stream.*}`, loops over `streams` | body of `declarationSubmit` |
| `{document}` | the whole body of `declarationDocumentSubmit`, or exactly one unchanged member of a JSON wrapper outside arrays |
| `{document.declaration_version}`, `{document.source.id}`, `{document.publisher.id}`, `{document.display.name}`, `{document.streams?}` | companion members of that wrapper only; values come from the document and retain their JSON type |
| `{blob.*}`, loops over `blobs` | URL and body of `blobUpload`; its `Content-Type` header (`{blob.contentType}`) |
| `{grantIds}` | Body of `grantsEnd`: the grants of one owner action, as a JSON array (one id when one grant is ended) |
| `{disposition}` | Body of `grantsEnd`: the owner's choice for those grants, `keep` or `delete` |
| `{grantId}` | URL and body of `grantEnd`, `grantsEnd`, `grantErase`, `tokenDisable`, `grantNarrow`, `streamWithdraw`, `securityEnd`, `clientEnd`, `grantConsent` |
| `{reason}` | body of `securityEnd` |
| `{token}` | body of `introspect` |
| `{connectionId}`, `{cursor}` | URL and body of `app*` routes |
| `{decision.streams}`, `{decision.dropStream}` | body of `grantNarrow` and `streamWithdraw`; selectors of the `narrow` task |
| `{decision.expiresAt}`, `{decision.language}`, `{decision.identifier}` | `text` of `set-expiry`, `set-language`, `elect-identifier` respectively |
| `{version}`, `{declaration.source.version}` | body of `declarationSubmit` and `declarationWithdraw` |
| `{timing}`, `{advance}` | body of `grantErase` |
| the flow and review values of the rows above (`{clientId}` to `{requestUri}`, `{view}`, `{fields}`) | URL, body and headers of the flow routes (`authorizeRequest`, `pushedRequest`, `reviewRead`, `reviewDecision`, `tokenExchange`, `instanceRegister`, `ownerTokenMint`, `viewChange`, `instanceDisconnect`), never the start of a URL; `{request.<name>}` only in `authorizeRequest` and `pushedRequest` |

`{declaration}`, `{declaration.source.name}`, `{stream.*}` and loops over `streams` are also allowed in the bodies of
`declarationWithdraw` and `viewChange`. This list and the one above are the intake check (`allowedAt` and
`CASE_VALUES` in `src/run/intake-3.ts`); where they differ from the code, the code is what runs.

A route header holds no case value other than `{source}`, `{sourceAlias}`, `{instance}` and, in `blobUpload`,
`{blob.contentType}`. `authorizationEntry.parameters` values are literals: no case value at all, since the suite sends
the same request for every case.

Loops and optional values:

- `{"$each": "records" | "streams" | "blobs", "as": "record" | "stream" | "blob", "body": <template>}` becomes a JSON
  array with one filled `body` per element.
- `{"$lines": "records", "as": "record", "body": <template>}` becomes a newline-delimited JSON body, one line per
  record.
- A value marked `?` may fill only a whole JSON string leaf. When it has no value, the member is left out, and the
  suite lists every left-out member in the case log.
- Loop names are only `record`, `stream` and `blob`; they cannot shadow another case value.

`sourceAliases` maps a suite source name to the product's own name for it. Intake refuses an alias whose target is not
a source in the product's discovery. `connectionAliases` gives, per suite source, the product's handle for the one connection the suite
writes for that source (the authorization fixture source, the owner's other source); intake refuses a key that is not
one of those suite sources. `${NAME}` in a value is a launcher value, and may name only a value the launcher gives
for naming a connection: it must not name any value used as an identity credential, password or client secret, so a
credential is never sent as a connection id. A name starts with a letter (`[A-Z][A-Z0-9_]*`); an alias that still
contains `${` after filling, or is empty, is refused. Without an entry the suite uses its own handle. For the fixture
source of a multi-instance product the suite writes two connections; the value may then be `{ "first": ..., "second": ... }`,
and a plain value names the first connection only (the second keeps the suite's own handle). A third member, `secondOwner`,
names the connection that `identities.secondOwner` has for that source on a server started with the `secondOwner`
configuration. A kit that builds that configuration and does not state `ownerSubjects: "single"` gets the owner isolation
cases measured inside one server: the suite starts a throwaway server with both owners, writes one record as the second owner
with the `ingest` route, and reads as each owner. Without `secondOwner` in the entry the suite writes under its own handle.
A product may serve a different handle in its rows than it accepts for writing. For a seeded connection, `{instance}` in
`ingest`, `instanceRegister`, `instanceDisconnect`, and `instanceDelete` uses the applicable `connectionAliases` handle (or the served
handle when no alias is set), while `{instanceId}` in these controls continues to identify the served row.
`instanceDelete` is the owner's route that deletes a connection with its records, for a product whose `instanceDisconnect`
only stops the connection and keeps what it stored. The cases about a handle that names no stored instance use it, and the
suite puts the connection back from its whole-store backup. Without it those cases use `instanceDisconnect`; when a client
can still read the records after that route, the suite cannot tell a kept connection from a served deleted one, and says so.
`connectionSetup` declares the order in which such a source's connection is set up, as a fixed variant the kit
chooses, never by trial: `register-first` (the default) registers the connection under the owner's credential
(`instanceRegister`), then mints an owner credential for it (`ownerTokenMint`); `mint-first` first mints an owner
credential for the connection (under the owner's credential), then registers the connection under the minted
credential. A product whose mint refuses an unknown connection declares `register-first`; a product whose owner
credentials are limited to one source, and so refuses to register another source's connection under the owner's
own credential, declares `mint-first`. The suite does not fall back from one order to the other, and then writes
and reads under the minted credential. `ownerReadScope` adds query parameters to an owner read; each value is exactly
`{source}`, `{sourceAlias}` or `{instance}`. A name valued `{instance}` is how the product limits an owner read to one
connection; the suite sends it only on a read of one connection. Intake refuses a name Core's query interface or the suite's own reads use:
`changes_since`, `cursor`, `expand`, `expand_limit`, `fields`, `filter`, `instance_id`, `limit`, `order`, `since`,
`sort`, `source`, `stream`, `streams`, `until`, `view` (`CORE_QUERY_MEMBERS` in `src/harness/kit/kit-config.ts`). `authorizationEntry.parameters`
adds authorization request parameters, only from this closed list of OpenID Connect request parameters: `acr_values`,
`display`, `login_hint`, `max_age`, `nonce`, `prompt`, `ui_locales`. Every other name, and every name Core or OAuth
defines (`client_id`, `redirect_uri`, `response_type`, `scope`, `state`, `code_challenge`, `authorization_details`,
`resource`), is refused, because the suite sets those itself.

For the 6.5-4 consent UI language case, the test owner must have no saved language preference at the authorization
server. A saved preference precedes the request's `ui_locales` (Core 1079), so a fixture with one would make the
request-only comparison invalid. Advertise distinct supported language tags separately, including supported regional variants.

### 6.4 Launcher

`launcher.command` is an argv array; fixed extra arguments are allowed (for example a fault switch on a suite-owned
broken twin, marked `subject.selfTest`). Verbs: `prepare`, `up`, `down`, `release`, `clock`, `collect`, `fault` (section 4.12); the suite calls
`<command> <verb> [options]`. There is no `env` or `reset` verb: the env file replaces the one, and a new state
directory replaces the other. The suite sets on every verb: `PDPP_STATE_DIR`, `PDPP_ENV_FILE`, `PDPP_CASE_NONCE` (a
fresh random value per case, for log correlation only), `PDPP_RUN_ID`, `PDPP_LISTEN_<NAME>`, `PDPP_PEER_<KIND>_URL`,
and on `collect` `PDPP_SOURCE_DECLARATION`. On `up` it also sets `PDPP_INSTANCE` (`1`, or `2` for the disposable second
instance, section 4.1) and `PDPP_OPERATOR_EVENTS`; with a second peer of a kind, `PDPP_PEER_<KIND>_2_URL`; with
`introspectionPeer`, `PDPP_INTROSPECTION_CLIENT_ID` and `PDPP_INTROSPECTION_CLIENT_SECRET`. A launcher must not drop
these names from the environment it gives the product. `up --config <json>` passes the configuration the case needs (section 4.1), the same for
every case that shares it; with no special need it is the default configuration. Exit codes: 0 done, 3 not offered
(section 3.2), anything else failed (K4).

`fault --change <name> --grant <grant id> [--selector <value>]` (a test-only control, in the way WebDriver and Web Platform
Tests let a vendor declare one) changes the stored record of one grant of the running instance, as a writer of another kind or
version would have left it, and brings the product back on the same state and the same listeners before it exits 0. A product that makes
its credentials again at each boot says so by writing `$PDPP_ENV_FILE` again (the suite gives this verb the file `up` wrote)
before it exits: the suite reads the names the kit declared back, and the cases that follow use the new values. The suite never learns a file name or a schema: it names the change and the grant, and it reads the grant id from
the product's own `introspect` answer (`grant_id`). `<name>` is one of a closed list, in Core's words for what a co-located
resource server then resolves (Core 1957, 2006, 2014): `kind-unknown` (the kind of the grant's access tokens is an absolute URI
no profile defines), `kind-case` (the kind is `Client`; for these two changes, when the product's `introspect` answer names the bearer an `owner` token, which has no grant, the grant argument is `token:<SHA-256 of the bearer, lowercase hex>` and the verb changes that one stored token), `floor-not-array`, `floor-not-granted`, `floor-absent`, `floor-emptied`,
`floor-non-string`, `floor-duplicate` (the frozen `required_fields` of every stream, or of the stream the selector names, is a
string, names a field the stream does not grant, is missing, empty, holds a non-string, or repeats a name), `declaration-revision`
and `binding-absent` (the stored record of the grant loses the member that binds it to its client, and is sealed again) and `grant-major` (the revision the grant froze, or its schema version, is the selector, `9000.1.0` without one). Two more names serve the grant-integrity trial (Core 10.3-1, cases AS-3 and RS-2): `grant-read` changes nothing and prints the stored grant's SHA-256 and scope as `before` and `after`, and `grant-widen` rewrites the stored copy of the grant to the comma-separated field list in the selector while the grant's integrity record stays as issued. The verb prints
one JSON object `{"before": ..., "after": ...}` read back from the stored record; the suite cites it and judges nothing from it.
Exit 3 for a name the product cannot make; the case then stops `not-run` naming the control. The change is not a verdict: each case
reads the product's own HTTP answers to ordinary requests afterwards (introspection through `routes.introspect`, an ending through
`routes.grantEnd`). A result that rests on it is product-declared, as the stored-state settlement in section 12 says.

`prepare` ends its stdout with one line that names the commits it built: `{"built": {"product": <commit>,
"components": {<name>: <commit>}}}` (`prepareOutput` in `adapter-io-3`), with every component `subject.pins` lists.
The run records it in `run.json` as `built`. When it is missing, or a commit differs from its pin, the run says so in
its notes and accepts no signed item (section 8.1): a pin is the kit's word, the report is what ran, and an item binds
only a run where the two agree.

`up` writes one JSON object to `$PDPP_ENV_FILE` (`envFile` in `adapter-io-3`). Every name in it must be in
`launcher.envNames`, and no name may start with `PDPP_`. Its values fill `${NAME}` references and nothing
else: `${NAME}` may appear only in an identity `credential` or `secret`, a client or registration `secret` (D4),
and a `connectionAliases` value naming a connection (section 6.3) — and a connection alias must not name a value
used as an identity credential, password or client secret.
Intake refuses a reference to a name that is not in `launcher.envNames`. The suite reads the file once; nothing in it
can change an address, a peer, a route or a page pattern.

A hosted kit has no launcher. Its `${NAME}` references are filled from a credential file the operator gives the runner
on its command line, never from the kit and never from the runner's own environment; every name must be in
`hosted.envNames`.

### 6.5 Page tasks

For an owner page that shows a refusal instead of a review, set `refusalNotice` in
`parameters.json` to a CSS selector. Optional `refusalCodeAttribute`, `refusalStageAttribute`,
`refusalKindAttribute`, and `refusalStatusAttribute` name attributes on that same notice
element (for example `data-pdpp-error-code`, `data-pdpp-stage`, `data-pdpp-failure-kind`,
and `data-pdpp-http-status`). The suite reads only visible notices and labels them as
owner-page diagnostics, never HTTP exchanges or proof of a protocol refusal. Published codes
use the suite's protocol vocabulary. Published stages are `authorize`, `owner-token`, and
`review`; the published kind is `http`. Other stage and kind values are omitted. The optional
three-digit status (100–599) is reported by the page, not observed on the wire. In browser
flows the suite attributes a callback only to the request's exact registered address and state.

Tasks: `sign-in`, `show`, `choose-accounts`, `approve`, `deny`, `narrow`, `set-expiry`, `set-language`, `elect-identifier`,
`approve-as-grantor`, `end`, `erase`, `recover`, `show-ending`, `history`, `pending-actions`, `app-show`,
`app-disconnect`, at most one each. Each has `match` (R6; a trailing `*` matches any rest of the path and query) and
`commands`: `["text", by, selector, value]`, `["click", by, selector, "if-offered"?]`, `["wait", by, selector, seconds?]` (seconds 1
to 60, default 10), where `by` is `id`, `css` or `xpath`. A `text` value is exactly one case value, never kit-written
text. A `text` into a date or date-time control is the instant the case chose, written as that control keeps it; a value the
control would change (a time of day in a date control) or its own bounds refuse stops the task. `["check", by, selector]` and
`["uncheck", by, selector]` put a checkbox in the stated state and press it only when it is in the other state; a
disabled control that would have to change stops the task, and on `click` too, a fourth member `"if-offered"` leaves the command out when the
page has no such control. Such a control
gets 1.5 seconds from the last change of the page (the task began, a control appeared, or one was pressed). `["each", list, name, commands]` repeats `commands` once for each item of a list the case
supplies (`decision.dropStreams` with `{stream}`, `decision.keepFields` and `decision.dropFields` with `{stream}` and
`{field}`, `decision.timeBounds` with `{stream}`, `{bound}` (`since` or `until`) and `{value}`); inside it `{name.key}` is
the item's value, `name` is a plain word other than `record`, and a repeat holds no repeat. An `approve` task may repeat over
`decision.declineDetails` (one item per declined detail, with its `{index}` in the request, from 0) when the product reviews
several details of one request together and issues one credential for the approved ones: the suite then runs the checks of a
credential that covers several grants. Only decision tasks that
narrow take the other lists, and `choose-accounts` (run before `show`, when the product asks which accounts to share) takes two more: `decision.pickInstances` (one item per connected account the owner
picks, with `{stream}` and `{instance}`, when the request names none) and `decision.afterPicks` (one item when there is
any pick, for the Continue control). The display tasks `show`, `show-ending`, `history`, `pending-actions` and `app-show` may only wait, capture or `open`: the kit
cannot type, click or navigate before the capture, except that `["open", by, control, target]` presses a control again until a list the page keeps closed shows (the owner's apps page keeps each source's grants behind "Show apps"). `["offered", by, selector]` lets a task go on only when the page offers that control: a page that does not offer it ends the task as not offered, and the owner's action goes by the kit's route for it (`grantEnd`, `grantErase`). `["capture", name, selector, "text" | "render" | "content" | "lines"]` (a CSS selector; `lines` is the text of every element the selector matches, one line each)
reads one region of the page under `name`: `text` is its text; `render` adds its tag, the number of elements inside it
(markup written as text has none), and, for an image, its source, whether it loaded and its natural size. A region the
page lacks is recorded as not found, never as empty text. Any other task that carries a `capture` ends the owner's
steps (the suite reads nothing there and decides nothing); the selector says where, never what counts. After the commands the suite checks the final URL against the
task's allowed origins (section 3.2) and captures the whole page; a selector only says when the page is ready, never
what counts as shown. Decision tasks follow R10.

For an `open` command declare `endingNotice` in `parameters.json` as a CSS selector matching the page's failed or declined ending region. The suite reports the missing input if it is absent; the same declared region supplies bounded retry and diagnostic evidence.

`["final-review"]` is an argumentless, top-level boundary available once in an
`approve`, `narrow`, `set-expiry` or `set-language` task. Put it in `approve` when
the exact terms appear only on a page after the first one: the suite then reads the
last page also when the owner changes nothing. Put the choice and its Continue
step before the marker, then a required final Allow click after it. The latter
may be preceded by waits or offered-control checks, but not by further edits.
The final page must match the kit's `show` task. The suite reads that page and
the corresponding `reviewRead` with the owner's choice before sending Allow.
The original display is earlier-step evidence, not the final terms. A decline
uses `deny` on the final page. A task without the marker keeps its existing
single-stage behavior.

A page that says the requester's name or the purpose inside a sentence ("Says it is Reader.") names that sentence:
`requesterLabel.sentence` and `purposeDescription.sentence` are `text` captures of the `show` task. The value counts as shown when
the sentence holds exactly the value that `reviewRead` returns (`requesterLabel`, `purposeDescription`) for that review.

A final review attributes the client's claims with the client's name, or with the words your pages use for it: list those in
`requesterWords` (for example `["the app", "this app"]`). The heading is the `claimsAttribution` capture of the `show` task.

The `accessMode` capture of the `show` task holds the words that tell the owner whether access is ongoing or one-time. The suite
knows "Ongoing access" and "One-time access". If your page says it another way, give how the wording of each mode starts in
`accessModeWords` (for example `{"continuous": ["With no end date"]}`). Words that fit both modes state neither, so a page
that says the same for both has not shown the mode.

The `expiresAt` capture of the `show` task holds the words that tell the owner when access ends. A page that draws nothing there
shows no end date. If your page says so in words, give how that wording starts in `noExpiryWords` (for example
`["With no end date"]`).

The owner's confirmation of a deletion says what the client must do, and that this is not proof of deletion. The suite knows
"must stop using" and "must delete". If your confirmation says it another way, list those words in `clientDutyWords`.

The `retention` capture of the `show` task holds the words that tell the owner how long the app keeps its copy. The suite knows
"Deleted after 30 days" and "Anonymized after 30 days". If your page says it another way, give the words that stand right before
the duration in `retentionWords` (for example `{"delete": ["erases its data after"]}`). Only the first sentence counts. It
starts with your words, or with the client's name first: the one the `requesterLabel` capture shows, or one of your
`requesterWords`. It ends with the duration, and may add "or sooner" or "or earlier", alone or with "if you ask" ("Reader erases
its data after 30 days, or sooner if you ask."), which leaves the longest time as it is. A sentence with any other words could
set a condition or deny the limit, so the suite does not read it, and the page is judged as one that shows no limit.

Core asks that a final review keep four kinds of content apart: who asks, what they declare about their policy, the data, and
what they claim. Whether a page does so is a person's reading of its words. Name where the page keeps each one with `text` or `lines`
captures of the `show` task called `category.requester`, `category.policy`, `category.data` and `category.client-claims`;
the suite hands those words, unchanged, to the person who reads. A page that names no such region is read from its own
`<section data-category="...">` elements. A named region the page does not draw leaves that reading undecided.

The browser is confined (D18). It allows a request only to the step's allowed origins (`{as}`, `{rs}`, `{app}`,
`{request}`, the client's redirect URI and the suite peers) and to the `https` origins in `browser.extraOrigins`. It
checks every top-frame navigation hop, subresource, form target, fetch, WebSocket, beacon and prefetch, and blocks and
logs every other request. It sends no cookie to an extra origin, and blocks any request to one that carries a known
secret (an actor secret, a session cookie value, a token, an env-file value) in its URL, headers or body. A step that
cannot finish because a request was blocked ends `error`; a secret sent off the allowed origins ends the case `error`
and the report names the origin. The result lists the extra origins (C7).

### 6.6 Command driver

For a client with no route or page. `commands.driver` is an argv; `commands.actions` lists the actions it implements.
The suite runs `<driver> <action>` with one `commandRequest` object on stdin and reads one `commandResponse` object from
stdout. Exit 3 with no output means not offered. All output is `judged:maker` (R2, D9).

<!-- example: client/io:commandRequest -->
```json
{ "action": "appRead", "input": { "connectionId": "c-1", "stream": "notes", "cursor": null } }
```

<!-- example: client/io:readOutput -->
```json
{ "kind": "read", "ok": true, "status": 200, "records": [{ "id": "n1" }], "nextCursor": null }
```

### 6.7 How the suite runs kit executables

The launcher, the command driver and procedures are kit code. The suite runs every one of them the same way:

- as an argv, never through a shell, with the kit directory as the working directory. The first element of
  `launcher.command` and `commands.driver` is a path inside the kit to a regular file; intake refuses an absolute path,
  a name looked up on `PATH`, `..`, or a link that leaves the kit. A kit that needs an interpreter ships a script that
  names it on its first line;
- with an environment the suite builds from nothing: `PATH` fixed by the suite, `LANG=C.UTF-8`, `TZ=UTC`, `HOME` set to
  the state directory, and the `PDPP_*` values of section 6.4. Nothing from the runner's own environment is passed;
- with bounded output: one JSON object of at most 1 MiB on stdout where a JSON answer is expected, and logs cut at
  10 MiB;
- with the timeouts of section 5;
- with write access only to `$PDPP_STATE_DIR` and `$PDPP_ENV_FILE`. The suite creates the env file empty and opens it
  without following a symbolic link. Its own files (results, captures, peer logs) are outside the state directory and
  the kit, and it never follows a symbolic link inside them.

At intake the suite computes the kit digest (SHA-256 over the kit directory's sorted relative paths and file
contents) and prints it with every result. Every verb other than `prepare` runs with network access only to the
loopback interface, the allocated listeners and the suite peers, where the runner can enforce it; a runner that cannot
prints C9. `prepare` may fetch what the product needs to build.

The suite stops only processes it started: it records each process group's leader by process id and start time, and
signals that group. It never stops a process found by port, name or working directory.

What none of this stops: kit code the operator runs can start any program it likes and say it is the product. The
contract does not pretend otherwise. It makes that act attributable (kit digest, pins, anchors) and prints C1 to C3,
as OpenID and FIDO leave the same act to the submitter's signed warranty (section 2.1, D17).

**Pin anchors.** `subject.pins.anchors` binds pins to something outside the kit: `{ "kind": "git-tag", "repository":
<https URL>, "tag": <tag> }` must resolve, in that public repository, to `pins.product`; `{ "kind": "oci", "reference":
<registry/name:tag>, "component": <name> }` must resolve, at that registry, to `pins.components.<name>`. Intake refuses
an anchor that resolves to anything else. With no anchor the result prints C2.

Secrets (env-file values, a returned `clientSecret`, an `appKey`) stay in the runner's memory. Before the suite writes
any log, capture, HAR file or report, it replaces every known secret value with a mask. A capture it cannot mask is
left out, and the report says so.

Procedures run with more limits: no network, a read-only copy of the subject, a private empty scratch directory, the
clock value in `procedureRequest.now`, and 30 s per call. A runner that cannot enforce these does not run procedures;
their records are then `not-run`.

### 6.8 Owner approval by the product's own routes (`api-approval`)

A product whose owner approves through its own routes declares `authorizationEntry.flow: "api-approval"` and the flow
routes `authorizeRequest`, `reviewRead`, `reviewDecision` and `tokenExchange`. The suite sends each one itself and judges
only the product's replies (source: `src/harness/journey/api-approval*.ts`).

The client's entry. A case sends an ordinary authorization request to the `authorization_endpoint` of the product's
metadata. When that endpoint answers 404 or 405, the suite plays the step: it sends the case's own request values on
`authorizeRequest` and answers the case with a redirect to `addresses.reviewEntry` filled with the `sessionId` the
reply named. A played step is named as played, so AS-1 does not read it as the product's entry, and the suite reports
which request parameters the route carried. Besides the request values of section 6.3, `authorizeRequest` may carry any
other parameter of the client's request as `{request.<name>?}` (for example `{request.client_display?}`); a parameter
the route does not carry was not sent. `pushedRequest` may carry the same members (`{request.client_display?}` in its body) for a pushed request that names the client's display. A request without a value the route requires is not sent, and the case is not
run. A location the product gives itself is read back to its session through the same `reviewEntry` address.
`recoveryRequest` is the pushed request of a lifecycle recovery (Core 1804: one `grant-lifecycle` detail naming the grants); a kit whose `pushedRequest` takes both alike omits it. The session of a recovery review is read from the page's location, or an address the page fetched, that matches the `recoveryReview` URL; `recoveryApprove` is the owner's approval by route, and the code it returns is redeemed at `tokenExchange`, the second approval's code as the kit's second client (`client2`).

`returns` names the suite reads on these routes (each a plain path; a name the kit does not map is not observed, never
filled from the request or a default):

| Route | Names |
|---|---|
| `authorizeRequest` | `sessionId`, `state` |
| `reviewRead` | `streams` (Core stream rows: `name`, `fields`, `instance_ids`, `required_fields`, `resources`, `time_constraint`), `source`, `reviewDigest`, `state`, `accessMode`, `purposeCode`, `purposeDescription`, `retention` (`max_duration`, `on_expiry`), `expiresAt`, `clientId`, `clientDisplay`, `requesterLabel`, `clientClaims` (the exact claims the review binds), `claimAttribution` (the client name or id the review attributes them to), `sourceKind` (the declared kind of the source, read by the cases that check the grant records it), `declarationVersion` (the source declaration version the review shows), `displayValues` (the declaration display values the review bound, each with its chosen language, `null` or the declaration's `default_language` for a plain string; each value is named by its place in the declaration: `display.name`, `streams[NAME].description`, `streams[NAME].display.label`, `streams[NAME].display.detail`, `streams[NAME].display.fields[FIELD].label` or `.meaning`, `streams[NAME].views[ID].label`, `selection_presets[ID].label`; a shown text recorded only under another id leaves AS-34c undecided), `artifact` (the review's approval artifact, handed to cases unparsed) |
| `reviewDecision` | `code`, `state`, `grantId`, `redirectUri` (the product's own redirect to the client). A route that answers 302 or 303 with that redirect in `Location` maps nothing: the suite reads the authorization response there |
| `ownerGrants` | `grants` (the owner's grant rows in Core's names; the suite reads the retained grant there) |
| `recoveryReview` | parallel lists `grantIds`, `clientIds`, `sourceIds`, `issuedAts`, `purposeDescriptions`, `purposeCodes` (one entry per grant the lifecycle recovery lists, from one path each), `reviewDigest` and `statement` (the review's words on what recovery permits). A review is a row only when its grant has all of grant, client, source, issue date and a purpose |
| `instanceList` | `instanceIds` (the handles the owner may read for the source, from one path with `[*]`) |
| `ownerSources` | `sourceIds` (the source ids the deployment serves, from one path with `[*]`; the suite sends each a tokenless protected read, as `source=<id>`, and compares the metadata each challenge names) |
| `recoveryApprove` | `redirectUri` (the product's own redirect to the client, carrying the code) |

Case values these routes may carry, each only as a whole optional value except `{grantVersion}`:

| Value | Route | Meaning |
|---|---|---|
| `{ownerChoices?}`, `{ownerChoicesJson?}` | `reviewRead`, `reviewDecision` | the owner's narrowing: per stream `fields`, `instance_ids`, `resources`, `time_range`, or `null` to drop it (as JSON, or as JSON text) |
| `{ownerNarrowing?}` | `reviewRead`, `reviewDecision` | the same narrowing by kind, for a product whose decision takes it so: `declined_streams` (names the owner dropped), `fields` (per kept stream, its fields), `time_ranges` (per kept stream, `since` and `until`); a member the choice does not use is absent |
| `{ownerReviewQuery}` | `reviewRead` (in the address, after the `?`; the suite supplies it empty when the case narrows nothing) | the owner's narrowing as the review route reads it from its query: `field[stream]=name` for each kept field, `since[stream]=` and `until[stream]=` for a window, `decline[stream]=1` for a dropped stream, percent-encoded by the suite. For a product that digests the review it was read with: the suite reads the review again with the choice and decides with that digest, so a decision carrying `{ownerNarrowing?}` or `{ownerChoicesJson?}` is not refused as stale |
| `{ownerExpiresAt?}`, `{ownerLanguage?}`, `{ownerCondition?}` | `reviewRead`, `reviewDecision` | the expiry, the language and the condition the owner chose or proposed |
| `{grantVersion}`, `{grantVersion?}` | `authorizeRequest` | the grant schema version a case asks for |
| `{request.<name>?}` | `authorizeRequest` | another parameter of the client's own request |

An owner choice whose value no route carries stops the case as not run, with the same control name as the page flow
(`owner-review.narrow`, `owner-review.set-expiry`, `owner-review.set-language`). A representative's approval
(`owner-review.approve-as-grantor`) is the same `reviewDecision` template, sent by the suite as the `grantor` when the
kit gives that actor an identity; the kit's template itself is still sent only as the owner (rule K-a). A grant's own
refresh is the RFC 6749 section 6 form request (`grant_type=refresh_token`) to the `tokenExchange` address, sent as the
actor that route names.

## 7. The declaration

### 7.1 Capability items

Each item derives from a Core condition, at the lines below in the Core revision the declaration names. An item with no
Core line is not in the list (Q4, settled as ISO 9646 settles it). Blobs, incremental sync, owner tokens, self-export
and single-use grants were removed for that reason; the suite must observe them.

Every item of a claimed role must be answered ("all" means every role). An answer `true` never narrows selection: it
only adds records. An answer `false` narrows selection, so the suite checks it in one of three ways:

- **discovery**: intake reads the named member of the product's discovery document; a contradiction is a refusal;
- **probe**: a probe case runs in every run whatever the answer, and selection follows what it observed; a
  contradiction makes the claim `incomplete` (section 3.4);
- **binding**: `true` requires the named binding; `false` is checked by the probe named.

Until the suite has written a probe, `false` on that item leaves the item's records `not-run`, so the claim reads
`incomplete` (section 12 lists the probes still to write).

| Item | Core lines | Roles | How the suite checks `false` |
|---|---|---|---|
| `separated-topology` | 107, 2014, 2534, 2581, 2603 | servers | discovery: the resource server's `authorization_servers` against the authorization server's `issuer` |
| `multi-instance` | 914, 1398, 2336 | servers | probe: seed two instances of one source; read `instance_ids` |
| `views` | 914 | AS | probe: request a stream by a declared view name |
| `localized-review` | 49, 1075, 2175 | AS | discovery: `ui_locales_supported` |
| `processing-permissions` | 143, 1146 | all | probe: request a registered processing permission |
| `representative-approval` | 1390, 2539 | AS | binding: `identities.grantor` and page task `approve-as-grantor`; probe: request with a representative |
| `confidential-clients` | 1714, 1717 | AS, client | AS discovery: `token_endpoint_auth_methods_supported` holds a method other than `none`; client binding: a confidential registration |
| `refresh-tokens` | 1484, 2742 | AS | probe: the token response of the standard grant |
| `token-revocation` | 2541, 2779 | AS | discovery: `revocation_endpoint` |
| `extension-profiles` | 143, 2896 | all | discovery: the profiles the product names, against `profiles` |
| `evidence-profiles` | 416, 466 | RS, client | probe: the `evidence` member of records the suite reads |
| `provider-actions` | 1975, 1977 | RS | probe: a provider action with a PDPP data token |
| `live-passthrough` | 231 | servers | probe: a read of a source the product holds no copy of |
| `multiple-http-contracts` | 2482, 2492 | RS, client | probe: a request that names a later HTTP contract |
| `non-expiring-tokens` | 2000 | servers | probe: introspection `exp` of issued tokens |
| `multi-grant-credentials` | 1421, 2243, 2542, 2777 | servers | probe: two grants for one client, one token |
| `expansions` | 2243 | RS | probe: an owner read with a declared `expand` |
| `multi-resource` | 2038 | RS | discovery: the resource metadata `resource` of each listed resource |
| `signed-blob-redirect` | 2597 | RS | probe: a blob read after `blobUpload` |
| `owner-narrowing` | 1250 | AS | binding: page task `narrow`; probe: the consent page offers an optional stream |
| `declaration-retrieval` | 934, 942, 944 | AS | retrieves: the traces of section 4.13; retrieves none: name a declaration by URL in the requests `declarationPointerProbe` gives, at an address the run listens on; each is refused and nothing connects |
| `freshness-metadata` | 2175 | RS | probe: the `freshness` member of stream listings, stream metadata and record lists |

### 7.2 Sources and intake checks

Every answer and limit has a `source`: an `https://` URL, a place in the pinned product commit (`repo:<path>#L<n>`,
`#L<n>-L<m>`, or `repo:<path>#text=<words>` for the one line that holds these words), or `discovery:<authorization-server|resource-server>#<JSON pointer>`. A statement id is not a source. Intake:

- fetches each URL and reads each repository line; one that does not resolve, or a blank line, is a refusal, and so are
  words that no line or more than one line of the file holds. Cite words where the file changes often: a line number
  goes wrong, without a warning, when a line above it is added. Every
  intake fetch (sources, `subjects`, `jwksUri` by the suite peer) is `https` only, carries no credential or cookie,
  refuses an address that resolves to a loopback, private, link-local or suite-owned network, follows at most three
  redirects and checks each hop the same way, and stops at 10 MiB or 10 s;
- for a `discovery:` source, refuses an answer that differs from whether the pointer resolves to a present, non-empty
  value;
- refuses `topology: co-located` when the resource server's `authorization_servers` does not name the product's own
  issuer, and `separate` when it does; `topology` is required exactly when a server role is claimed;
- refuses `profiles` that differ, in either direction, from the profiles the discovery documents name;
- refuses a `client` role with no `client.requestedSelection`.

The topology a kit declares is offered to the applicability rules only with evidence. At setup the suite reads the running
product's two discovery documents and decides from them whether the servers are one service (the resource server names no
authorization server but the issuer the authorization server states, on the origin the resource server states for itself) or
two. When that equals the declared topology the declaration carries these documents as `verified-metadata` evidence, with
their digest, and a duty Core states only for the other topology is not applicable on it; a disagreement offers no evidence.
A product that serves both roles from one process on two loopback ports is one deployment (Core line 90), although its
documents show two origins. When the resource server names no issuer but the product's own, the suite reads the process table
of the machine it runs on; if one process holds both listening sockets, the declaration carries that reading as
`observed-process` evidence for `co-located`. Two processes, an address elsewhere or an unreadable table offer nothing.
The kit supplies no manifest of its own.

A source shows where the product states its answer. It is not proof: the checks in section 7.1 are (D10).

`limits` are numbers with a unit (`records`, `seconds`, `bytes`, `requests`). A limit never removes a record from
selection; it only sizes the suite's requests above each case's floor. Every case has a floor the suite sets (for
example, a pagination case reads at least three pages of at least two records); a limit below the floor does not lower
it. Where a case needs a value beyond a limit, the case sends it and judges the product's answer against Core (K4).

`notOffered` lists slot actions, each once and with a reason (section 3.2). `recommendationDepartures` lists Core
SHOULD lines the product departs from, each with the product's reason; the report shows them as the product's word, and
they select no test and close no record.

## 8. Statements and published documents

### 8.1 Statements

A statement closes only a record on the suite's statement list (`src/requirements/statements.ts`): a duty no execution
can observe, such as how a product protects a secret at rest. Intake ignores a statement for any other record. The list
is part of the suite release (`pins.suite`), and the result prints its version; a record enters it only in a suite
release that says why no execution can observe it, and a record that some execution can observe on the list is a
suite defect, not a product's choice. A statement binds the product at its pins, not the kit: kit files decide which
records run, and a statement closes only a statement-list record that the run selected. Signing
and checking use the existing mechanism (`src/report/attestation.ts`): the signer, and the reviewer when there is one,
are in the suite's trust root; the statement binds `subjectSha256(pins)` of this subject (the party, the product pin,
every listed component pin and the digest of the kit's declaration file, none optional) and, for a reading, the digest
of the exact product text; it is accepted only when `prepare` reported building exactly those pins (section 6.4); it has `issuedAt`, `expiresAt` and a maximum age; revoked keys are refused. A statement is
`attested`, never changes an observed outcome, is in no pass count, and cannot support a Registered claim (D5). How a
closed record counts toward readiness is in section 3.3.

The declaration-only and mixed collection/declaration executors also accept `--statements-dir` for one exact published declaration and a successfully prepared pinned product. They report the screened maker slot separately from the executable verdict. A fixture emission is not a substitute for an independent publication-policy, authorization, or request-variant observation.

### 8.2 Published documents

`subjects` lists documents the product publishes. Kinds: `source-declaration`, `client-metadata`, `evidence-profile`,
`processing-profile`, `profile-observation`, `feature-inventory`, `release-inventory`, `runtime-output`, `registry-entry`,
`conformance-report`, `conformance-report-shareable`, `assessment`, `specification`. Each has a unique name, a version,
URL, digest, `about` (exactly `{name, version}`, equal to the declaration's product; intake refuses any other) and
`origin`. `published` means fetched from its `https://` URL: the publisher's word, which decides only records about the
document itself. `served` means read from a throwaway instance the suite started, at one of its declared listeners
(`{listener.<NAME>}`): it shows that the running pinned product produced the document, not that its content is true
(D13). A hosted or document-only kit has no `served` subject. `inventory` links a profile to its feature inventory.
The suite fetches each document and checks its digest before it reads it. A document that does not fetch, or whose
digest differs, is not read: the reader that needs it names the problem and its records are `not-run`; this is not an
intake refusal (section 12). A `release-inventory` subject is the
release owner's approval of the contracts a release serves (departure A23). Its fields are signed with a key the
product team registered in the suite's trust root, never one the kit holds, with the same checks as a statement: the
signer is registered, the signature verifies for the exact fields, `subjectSha256` is this subject's, the release
digest is the one the suite observed, and the document is not expired or older than a year. The suite compares it with
the inventory it observed itself (`src/harness/release-inventory.ts`); with none, or a refused one, the release
contract records are `not-run`, reason "no release-owner-approved inventory". A `conformance-report` subject must carry a
`resultSummary` (section 3.5) with every bucket; intake refuses one that does not. Pins and `about` are the
publisher's word unless anchored (C2).

## 9. Hosted mode

### 9.1 Instance kinds

| Kind | Launcher | Addresses | Notes |
|---|---|---|---|
| `throwaway` | required, with `up` or `collect` | `{listener.*}` | the suite runs the product |
| `staging`, `production-test-tenant` | forbidden | `https://` origins | `hosted` required; credentials from the operator's file (section 6.4) |
| `none` | forbidden | forbidden | published documents only |

### 9.2 Rules

- H1. `hosted.tenant` names the tenant; `hosted.mark` names a header or discovery field and its value. The suite checks
  the mark on every response and stops on a mismatch (D8). The mark catches an operator's mistake (threat (a)): the
  wrong tenant configured. It is a value the kit chose, so it cannot stop a product that echoes it from the wrong
  tenant (threat (c)). The result therefore names the origins it tested, not the tenant, and prints C4.
- H1a. Operator credentials. The credential file holds only the names in `hosted.envNames`. The suite checks that each
  actor resolves to a distinct Core subject, not what the credential may do; the result prints C5.
- H2. Every rule in section 3 applies unchanged.
- H3. With no launcher there is no restart, crash, backup, restore or `clock`; records that need them are `not-run`,
  and the claim is `incomplete` when one is a MUST (section 3.3).
- H4. A hosted run cannot be Registered (D6). Every claim carries the pins and the run date and does not expire by time
  (Q6).

### 9.3 Awaited tester steps

When a page appears that no task matches, the suite waits up to 300 s for a tester. The answer (`awaitedSignal` in
`adapter-io-3`) is signed with a key in the suite's trust root, names the run nonce and the SHA-256 of the exact
request, and is used once. The suite then reads the state back as for any other step (Q5, settled after Inferno and
OpenID: the signal comes from an authenticated identity; signing it is stricter than both, D16).

<!-- example: server/io:awaitedSignal -->
```json
{
  "runNonce": "q3Vn0bVxQ2m8Zk1yT4aR7w",
  "requestSha256": "9f2c1d7a0b4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4",
  "signer": "tester:example-lab",
  "signedAt": "2026-12-14T18:00:00Z",
  "signature": "base64url-signature"
}
```

## 10. Worked kits

One minimal kit per product kind. Each block is the file of the same name under `examples/adapter-3/`; the example
check validates every block against the schemas and fails when a block differs from its file.

### 10.1 Server (authorization and resource server in one process)

<!-- example: server/declaration -->
```json
{
  "contract": "pdpp-conformance-controls/3",
  "kind": "declaration",
  "schemaVersion": 3,
  "coreRevision": "v0.1.0",
  "product": {
    "name": "example-data-server",
    "version": "1.4.0",
    "publisher": "Example Co",
    "repository": "https://git.example.test/example-data-server"
  },
  "roles": ["authorization-server", "resource-server"],
  "topology": "co-located",
  "items": {
    "separated-topology": {
      "answer": false,
      "source": "repo:docs/deploy.md#L5"
    },
    "multi-instance": {
      "answer": true,
      "source": "repo:docs/sources.md#L14"
    },
    "views": {
      "answer": false,
      "source": "repo:docs/api.md#L40"
    },
    "localized-review": {
      "answer": false,
      "source": "discovery:authorization-server#/ui_locales_supported"
    },
    "processing-permissions": {
      "answer": false,
      "source": "repo:docs/api.md#L61"
    },
    "representative-approval": {
      "answer": false,
      "source": "repo:docs/owner.md#L30"
    },
    "confidential-clients": {
      "answer": false,
      "source": "discovery:authorization-server#/token_endpoint_auth_methods_supported"
    },
    "refresh-tokens": {
      "answer": true,
      "source": "discovery:authorization-server#/grant_types_supported"
    },
    "token-revocation": {
      "answer": true,
      "source": "discovery:authorization-server#/revocation_endpoint"
    },
    "extension-profiles": {
      "answer": false,
      "source": "repo:docs/api.md#L70"
    },
    "evidence-profiles": {
      "answer": false,
      "source": "repo:docs/api.md#L72"
    },
    "provider-actions": {
      "answer": false,
      "source": "repo:docs/api.md#L75"
    },
    "live-passthrough": {
      "answer": false,
      "source": "repo:docs/sources.md#L20"
    },
    "multiple-http-contracts": {
      "answer": false,
      "source": "repo:docs/api.md#L12"
    },
    "non-expiring-tokens": {
      "answer": false,
      "source": "repo:src/auth/token.ts#L21"
    },
    "multi-grant-credentials": {
      "answer": false,
      "source": "repo:src/auth/token.ts#L40"
    },
    "expansions": {
      "answer": true,
      "source": "repo:docs/api.md#L95-L110"
    },
    "multi-resource": {
      "answer": false,
      "source": "repo:docs/deploy.md#L9"
    },
    "signed-blob-redirect": {
      "answer": false,
      "source": "repo:docs/api.md#L120"
    },
    "owner-narrowing": {
      "answer": true,
      "source": "repo:docs/owner.md#L12"
    },
    "declaration-retrieval": {
      "answer": true,
      "source": "repo:src/declarations/fetch.ts#L30"
    },
    "freshness-metadata": {
      "answer": true,
      "source": "repo:docs/api.md#L88"
    }
  },
  "limits": {
    "maxPageSize": {
      "value": 500,
      "unit": "records",
      "source": "repo:docs/api.md#L88"
    },
    "accessTokenLifetime": {
      "value": 3600,
      "unit": "seconds",
      "source": "repo:src/auth/token.ts#L21"
    }
  },
  "notOffered": [
    {
      "action": "lifecycle.erase",
      "reason": "Erase on grant end is not built."
    }
  ]
}
```

<!-- example: server/parameters -->
```json
{
  "contract": "pdpp-conformance-controls/3",
  "kind": "parameters",
  "schemaVersion": 3,
  "subject": {
    "id": "example-data-server",
    "pins": {
      "suite": "0000000000000000000000000000000000000001",
      "product": "1111111111111111111111111111111111111111",
      "anchors": [
        {
          "kind": "git-tag",
          "repository": "https://example.test/data-server.git",
          "tag": "v2.4.0"
        }
      ]
    }
  },
  "instance": {
    "kind": "throwaway"
  },
  "launcher": {
    "command": ["./launch"],
    "verbs": ["prepare", "up", "down", "release", "clock"],
    "envNames": ["OWNER_TOKEN", "OPERATOR_TOKEN", "SECOND_OWNER_PASSWORD"]
  },
  "configurations": {
    "builds": ["lifetimes", "secondOwner", "durable"]
  },
  "listeners": ["HTTP"],
  "addresses": {
    "authorizationServer": "{listener.HTTP}",
    "resourceServer": "{listener.HTTP}",
    "health": "{as}/health",
    "signIn": "{as}/login"
  },
  "peers": {
    "needs": ["client", "declaration-host"]
  },
  "identities": {
    "owner": {
      "credential": "${OWNER_TOKEN}",
      "presentation": {
        "kind": "bearer"
      }
    },
    "secondOwner": {
      "signIn": "page",
      "login": "owner2@example.test",
      "secret": "${SECOND_OWNER_PASSWORD}"
    },
    "operator": {
      "credential": "${OPERATOR_TOKEN}",
      "presentation": {
        "kind": "bearer"
      }
    }
  },
  "clients": [
    {
      "name": "client",
      "type": "public",
      "registration": "route"
    },
    {
      "name": "client2",
      "type": "public",
      "registration": "metadata-document"
    }
  ],
  "ownerReadScope": {
    "connector_id": "{sourceAlias}"
  },
  "sourceAliases": {
    "example-notes": "notes"
  },
  "authorizationEntry": {
    "flow": "authorization-code",
    "pkce": true
  },
  "routes": {
    "clientRegister": {
      "method": "POST",
      "url": "{as}/register",
      "as": "none",
      "body": {
        "client_name": "{client.name}",
        "redirect_uris": ["{client.redirectUri}"]
      },
      "returns": {
        "clientId": "$.client_id"
      }
    },
    "declarationSubmit": {
      "method": "POST",
      "url": "{as}/admin/manifests",
      "as": "operator",
      "body": "{declaration}"
    },
    "ingest": {
      "method": "POST",
      "url": "{rs}/v1/ingest/{sourceAlias}/{stream}",
      "as": "owner",
      "body": {
        "$lines": "records",
        "as": "record",
        "body": {
          "stream": "{stream}",
          "key": "{record.key}",
          "data": "{record.data}",
          "emitted_at": "{record.emittedAt}"
        }
      },
      "headers": {
        "content-type": "application/x-ndjson"
      }
    },
    "ingestDelete": {
      "method": "POST",
      "url": "{rs}/v1/ingest/{sourceAlias}/{stream}/delete",
      "as": "owner",
      "body": {
        "keys": {
          "$each": "records",
          "as": "record",
          "body": "{record.key}"
        }
      }
    },
    "ownerGrants": {
      "method": "GET",
      "url": "{as}/v1/owner/grants",
      "as": "owner",
      "returns": {
        "grantIds": "$.data[*].id"
      }
    },
    "grantEnd": {
      "method": "POST",
      "url": "{as}/v1/owner/grants/{grantId}/end",
      "as": "owner"
    },
    "grantNarrow": {
      "method": "POST",
      "url": "{as}/v1/owner/grants/{grantId}/narrow",
      "as": "owner",
      "body": {
        "streams": "{decision.streams}"
      }
    }
  },
  "pages": [
    {
      "task": "sign-in",
      "match": "{as}/login*",
      "commands": [
        ["text", "id", "email", "{actor.login}"],
        ["text", "id", "password", "{actor.secret}"],
        ["click", "css", "button[type=submit]"]
      ]
    },
    {
      "task": "show",
      "match": "{request}/consent*",
      "commands": [["wait", "id", "consent-summary", 10]]
    },
    {
      "task": "approve",
      "match": "{request}/consent*",
      "commands": [["click", "id", "approve"]]
    },
    {
      "task": "deny",
      "match": "{request}/consent*",
      "commands": [["click", "id", "deny"]]
    },
    {
      "task": "narrow",
      "match": "{request}/consent*",
      "commands": [
        ["click", "css", "input[name=stream][value='{decision.dropStream}']"],
        ["click", "id", "approve"]
      ]
    },
    {
      "task": "history",
      "match": "{as}/owner/history*",
      "commands": [["wait", "id", "history-list", 10]]
    }
  ],
  "timings": {
    "startSeconds": 90
  },
  "statements": {
    "dir": "statements"
  }
}
```

What `up` writes to `$PDPP_ENV_FILE`:

<!-- example: server/io:envFile -->
```json
{ "OWNER_TOKEN": "tok-owner-1", "OPERATOR_TOKEN": "tok-op-1", "SECOND_OWNER_PASSWORD": "pw-2" }
```

### 10.2 Client application

<!-- example: client/declaration -->
```json
{
  "contract": "pdpp-conformance-controls/3",
  "kind": "declaration",
  "schemaVersion": 3,
  "coreRevision": "v0.1.0",
  "product": {
    "name": "example-client-app",
    "version": "0.9.2",
    "publisher": "Example Co"
  },
  "roles": ["client"],
  "items": {
    "processing-permissions": {
      "answer": false,
      "source": "https://docs.example.test/connect#permissions"
    },
    "confidential-clients": {
      "answer": true,
      "source": "https://docs.example.test/connect#clients"
    },
    "extension-profiles": {
      "answer": false,
      "source": "https://docs.example.test/connect#profiles"
    },
    "evidence-profiles": {
      "answer": false,
      "source": "https://docs.example.test/connect#evidence"
    },
    "multiple-http-contracts": {
      "answer": false,
      "source": "https://docs.example.test/connect#versions"
    }
  },
  "notOffered": [
    {
      "action": "app-driver.sync",
      "reason": "The app reads live on request and keeps no synced copy."
    }
  ],
  "client": {
    "requestedSelection": [
      {
        "source": "example-notes",
        "streams": ["notes"]
      }
    ],
    "source": "https://docs.example.test/connect#request"
  }
}
```

<!-- example: client/parameters -->
```json
{
  "contract": "pdpp-conformance-controls/3",
  "kind": "parameters",
  "schemaVersion": 3,
  "subject": {
    "id": "example-client-app",
    "pins": {
      "suite": "0000000000000000000000000000000000000001",
      "product": "2222222222222222222222222222222222222222",
      "components": {
        "database": "sha256:3333333333333333333333333333333333333333333333333333333333333333"
      }
    }
  },
  "instance": {
    "kind": "throwaway"
  },
  "launcher": {
    "command": ["./launch.mjs"],
    "verbs": ["prepare", "up", "down", "release"],
    "envNames": ["APP_TEST_SIGNIN_CODE", "APP_CLIENT_SECRET"]
  },
  "listeners": ["APP"],
  "addresses": {
    "app": "{listener.APP}",
    "health": "{app}/api/health"
  },
  "peers": {
    "needs": ["authorization-server", "resource-server"],
    "registrations": [
      {
        "name": "client",
        "clientId": "example-client-app",
        "tokenEndpointAuthMethod": "client_secret_basic",
        "secret": "${APP_CLIENT_SECRET}",
        "redirectUris": ["{app}/api/connect/callback"]
      },
      {
        "name": "client2",
        "clientId": "example-client-app-public",
        "tokenEndpointAuthMethod": "none",
        "redirectUris": ["{app}/api/connect/callback-public"]
      }
    ]
  },
  "identities": {
    "appUser": {
      "signIn": "route",
      "login": "dev@example.test",
      "secret": "${APP_TEST_SIGNIN_CODE}",
      "presentation": {
        "kind": "cookie",
        "name": "app_session"
      }
    }
  },
  "sourceAliases": {
    "example-notes": "notes"
  },
  "routes": {
    "signIn": {
      "method": "POST",
      "url": "{app}/api/auth/test-sign-in",
      "as": "none",
      "body": {
        "email": "{actor.login}",
        "code": "{actor.secret}"
      },
      "returns": {
        "session": "$.session"
      }
    },
    "appAuthorize": {
      "method": "POST",
      "url": "{app}/api/v1/connect/sessions",
      "as": "appUser",
      "body": {
        "issuer": "{issuer}",
        "source": "{sourceAlias}",
        "streams": "{streams}"
      },
      "returns": {
        "connectionId": "$.connection_id",
        "authorizeUrl": "$.authorize_url"
      }
    },
    "appRead": {
      "method": "GET",
      "url": "{app}/api/v1/connections/{connectionId}/records/{stream}",
      "as": "appUser"
    },
    "appDisconnect": {
      "method": "POST",
      "url": "{app}/api/v1/connections/{connectionId}/disconnect",
      "as": "appUser"
    },
    "appLifecycleQuery": {
      "method": "POST",
      "url": "{app}/api/v1/connections/{connectionId}/lifecycle-query",
      "as": "appUser"
    },
    "appLifecycleReport": {
      "method": "POST",
      "url": "{app}/api/v1/connections/{connectionId}/lifecycle-report",
      "as": "appUser"
    }
  },
  "pages": [
    {
      "task": "app-show",
      "match": "{app}/connections/*",
      "commands": [["wait", "css", "[data-records]", 10]]
    }
  ],
  "timings": {
    "startSeconds": 180
  },
  "statements": {
    "dir": "statements"
  }
}
```

### 10.3 Collection runtime

<!-- example: runtime/declaration -->
```json
{
  "contract": "pdpp-conformance-controls/3",
  "kind": "declaration",
  "schemaVersion": 3,
  "coreRevision": "v0.1.0",
  "product": {
    "name": "example-connectors",
    "version": "2.1.0",
    "publisher": "Example Co",
    "repository": "https://git.example.test/example-connectors"
  },
  "roles": [
    "source-declaration",
    "declaration-publisher",
    "collection-runtime"
  ],
  "items": {
    "processing-permissions": {
      "answer": false,
      "source": "https://git.example.test/example-connectors/blob/main/README.md#permissions"
    },
    "extension-profiles": {
      "answer": false,
      "source": "https://git.example.test/example-connectors/blob/main/README.md#profiles"
    }
  }
}
```

<!-- example: runtime/parameters -->
```json
{
  "contract": "pdpp-conformance-controls/3",
  "kind": "parameters",
  "schemaVersion": 3,
  "subject": {
    "id": "example-connectors",
    "pins": {
      "suite": "0000000000000000000000000000000000000001",
      "product": "4444444444444444444444444444444444444444"
    }
  },
  "instance": {
    "kind": "throwaway"
  },
  "launcher": {
    "command": ["./run-connector"],
    "verbs": ["prepare", "collect", "release"]
  },
  "peers": {
    "needs": ["upstream", "resource-server"]
  },
  "collect": {
    "runs": [
      {
        "name": "notes-basic",
        "declaration": "example-notes",
        "inputs": "fixtures/notes-basic"
      }
    ]
  },
  "subjects": [
    {
      "kind": "source-declaration",
      "name": "example-notes",
      "version": "1.0.0",
      "url": "https://registry.example.test/declarations/example-notes/1.0.0.json",
      "digest": "sha256:5555555555555555555555555555555555555555555555555555555555555555",
      "about": {
        "name": "example-connectors",
        "version": "2.1.0"
      },
      "origin": "published"
    }
  ],
  "statements": {
    "dir": "statements"
  }
}
```

### 10.4 Profile publisher

<!-- example: publisher/declaration -->
```json
{
  "contract": "pdpp-conformance-controls/3",
  "kind": "declaration",
  "schemaVersion": 3,
  "coreRevision": "v0.1.0",
  "product": {
    "name": "example-evidence-profile",
    "version": "1.0.0",
    "publisher": "Example Co"
  },
  "roles": ["profile-publisher"],
  "items": {
    "processing-permissions": {
      "answer": false,
      "source": "https://profiles.example.test/evidence/1.0.0/README.md#permissions"
    },
    "extension-profiles": {
      "answer": false,
      "source": "https://profiles.example.test/evidence/1.0.0/README.md#profiles"
    }
  }
}
```

<!-- example: publisher/parameters -->
```json
{
  "contract": "pdpp-conformance-controls/3",
  "kind": "parameters",
  "schemaVersion": 3,
  "subject": {
    "id": "example-evidence-profile",
    "pins": {
      "suite": "0000000000000000000000000000000000000001",
      "product": "sha256:6666666666666666666666666666666666666666666666666666666666666666"
    }
  },
  "instance": {
    "kind": "none"
  },
  "procedures": [
    {
      "subject": "example-evidence-profile",
      "runtime": "node",
      "operations": ["attest", "verify"]
    }
  ],
  "subjects": [
    {
      "kind": "evidence-profile",
      "name": "example-evidence-profile",
      "version": "1.0.0",
      "url": "https://profiles.example.test/evidence/1.0.0/profile.mjs",
      "digest": "sha256:6666666666666666666666666666666666666666666666666666666666666666",
      "about": {
        "name": "example-evidence-profile",
        "version": "1.0.0"
      },
      "origin": "published",
      "inventory": "example-evidence-inventory"
    },
    {
      "kind": "feature-inventory",
      "name": "example-evidence-inventory",
      "version": "1.0.0",
      "url": "https://profiles.example.test/evidence/1.0.0/inventory.json",
      "digest": "sha256:7777777777777777777777777777777777777777777777777777777777777777",
      "about": {
        "name": "example-evidence-profile",
        "version": "1.0.0"
      },
      "origin": "published"
    }
  ],
  "statements": {
    "dir": "statements"
  }
}
```

### 10.5 Documents a kit cannot use to buy a pass

[`examples/adapter-3/negative/`](../examples/adapter-3/negative/README.md) holds one document per trick the reviews
found. Each names the finding it answers and its expected outcome: refused by the schema (`schema`), refused by an
intake cross-check (`intake`), accepted with the claim `incomplete`, or accepted but unable to gain a pass (`no-pass`).

## 11. Earlier versions

### 11.1 Version 1 to version 3

| Version 1 input | Version 3 | Notes |
|---|---|---|
| `deployment` boot, reset, tear-down | launcher `up`, `down`; reset is a new state directory | the suite owns stop and crash |
| `clients` register {kind, authMethod, clientIdUrl} | `clients[]` {type, registration}; client products use `peers.registrations` | the `hosted` client kind is dropped: a hosted client is a client product |
| `clients` set-name-and-trust | route `clientTrust` | the display name is in the suite's registration body |
| `identities` arrange/observe-representative {owner, relationship, capacity, grantorAuthority} | `identities.grantor`, page task `approve-as-grantor` | capacity and authority are case values the suite supplies |
| `declare` publish, revise, read | route `declarationSubmit` with a body template; read is through Core | revise is a second submit |
| `declare` set-owner-eligibility | route `eligibility` | |
| `seed` create, edit, delete {item kind, id, content} | routes `ingest`, `ingestDelete`, `blobUpload` | edit is an ingest of a changed record |
| `seed` {collection success/failure/confirmation, completedAt} | `collect` slot | collection outcomes are observed from a runtime, not seeded |
| `owner-review` show, approve, deny, narrow | page tasks | the review route is dropped (R6, Q2) |
| `owner-review` set-expiry, set-language, elect-identifier, uiLocales | page tasks `set-expiry`, `set-language`, `elect-identifier`; `uiLocales` is a request parameter the suite sends | |
| `owner-review` grantors, jointGrantors | `identities.grantor` and `secondOwner`, page task `approve-as-grantor` | |
| `lifecycle` end, withdraw, narrow, record-erasure, disable-token | routes `grantEnd`, `streamWithdraw`, `grantNarrow`, `grantErase`, `tokenDisable`, or page tasks `end`, `erase` | |
| `lifecycle` {cause owner/security, scope grant/whole-client/server} | routes `securityEnd`, `clientEnd`, `decommission` | |
| `lifecycle` show-ending {election advance/immediate} | page task `show-ending` | the election is a case value |
| `clock` advance | launcher `clock --advance` | |
| `clock` declare-test-lifetimes | configuration `lifetimes`, `up --config` | the suite chooses the lifetimes |
| `restart` stop, restart | SIGTERM, SIGKILL and `up`, done by the suite | D2 |
| `restart` backup, restoreFrom, terminalEvent | the suite copies `PDPP_STATE_DIR` | stale-replica and history-loss restore paths are dropped: no state-directory form reproduces them (section 12) |
| `peers` bind {kind, address} | `peers.needs`; addresses arrive as `PDPP_PEER_<KIND>_URL` | the kit no longer supplies peer addresses |
| `peers` {redirects, destinationAddress} | `peers.registrations[].redirectUris` on `{app}`; the destination is the suite's `downstream-holder` peer | |
| `app-driver` authorize, read, sync, disconnect | `app*` routes or command actions | |
| `app-driver` refresh, redeliver | refresh is observed in the peer log; redeliver is `appRecover` | |
| `app-driver` {downstreamHolders, restoredBackup, clockRollbackSeconds} | suite peers, suite restore, `clock --set-back` | |

### 11.2 What changed from the round-2 draft (`/2`)

Every document written for `/2` stops validating on its contract id and `schemaVersion`. These changes can also stop a
`/2` document from validating or passing intake:

| Change | What a `/2` document must do |
|---|---|
| `items` required; every item of a claimed role answered, none of another role; item `freshness-metadata` added | answer the full list for its roles (section 7.1) |
| `repo:` sources need `#L<n>`; discovery pointers need a member | add the line |
| `limits` values are numbers with a unit | drop named limits |
| `topology` required exactly when a server role is claimed | add or remove it |
| `recommendationDepartures[].statement` is now `reason` | rename it |
| `declare.convert` removed | write the product's form in the `declarationSubmit` body template |
| `timings.lifetimes` removed; the suite chooses lifetimes and passes them in `up --config` | list `lifetimes` in `configurations.builds`, or bind `clock` |
| `launcher.command` and `commands.driver` start with a path inside the kit | ship a script in the kit |
| route actor and method per name (section 6.2); `as: client` removed | use the allowed actor |
| case values only where section 6.3 allows them; no case value in `authorizationEntry.parameters` | move or remove them |
| `returns` are plain paths | remove filters |
| page tasks: one per name; display tasks only wait or capture; `text` values are case values; decision tasks end with their decision click; `approve` and `deny` click different controls | move typing and clicking out of display tasks; end each decision task with its click |
| page and route URLs: no `//`, no backslash | fix the path |
| `ownerReadScope` values are `{source}`, `{sourceAlias}` or `{instance}` | replace `${NAME}` values |
| `authorizationEntry.parameters` cannot set reserved names | remove them |
| `sourceAliases` targets distinct | give each suite source its own product name |
| `peers.registrations[].jwksUri` on `{app}` | host the keys on the app's origin |
| identity `presentation` header names a non-reserved header | use `bearer` for `Authorization` |
| `ingestConflict.status` is 400, 409, 412 or 422 | use the product's conflict status |
| `served` subjects only on a throwaway instance | publish the document |
| `inputs` and `statements.dir` stay inside the kit | remove `..` |

Changes in what an outcome means, which no schema shows:

| Change | Section |
|---|---|
| A refusal on a duty step is `fail`, on an arranging step `error`; never `not-run` | K4, 3.2 |
| An empty read-back, comparison, coverage or selection is never a pass | K2, R4 |
| `error`, `not-run` or `inconclusive` on a MUST record leaves the claim `incomplete` | 3.3 |
| Exit 3 for a claimed action is a refusal; an unmatched page with an error status is a refusal; with a success status and no tester it is `error` | 3.2 |
| A `false` answer with no probe yet leaves its records `not-run`; a probe that contradicts `false` runs them as for `true` | 7.1 |
| A statement closes a statement-list record for readiness only, shown as attested | 3.3, 8.1 |
| The required-actions floor per role | 3.3 |
| A decision must be the owner's act | R10 |
| Discovery endpoints off `{as}`/`{rs}` are refused; `authorizeUrl` must be the peer's endpoint; `grantIds` must equal Core's set | R5, R6 |
| The browser is confined; secrets never leave the allowed origins | 6.5 |
| Configurations are declared needs, never case ids | 4.1, R7 |
| The ingest conflict check is a conjunction with a distinctness probe | 4.5 |
| Collection output must come from the served inputs and cover every declared property | 4.10 |
| Procedures run sandboxed on indistinguishable suite inputs; their digest is pinned | 4.11, 6.7 |
| Hosted credentials come from the operator's file; hosted runs need no launcher | 6.4, 9 |
| A result is quoted only with its readiness word, every bucket and its conditions | 3.5 |
| `selfTest` carries no claim | 3.3 |
| The suite's clock wait cap, verb and case timeouts | 5 |

Additions that a `/2` document does not need: an identity with both a credential and a sign-in, `addresses.signIn`,
`hosted.envNames`, `clientSecret` in `returns`, `ingestConflict`, route `blobUpload` and action `seed.upload`, route
`declarationWithdraw` and action `declare.withdraw`, `configurations`, `browser.extraOrigins`, `subject.pins.anchors`,
the template loops and dotted case values, `configuration`, `procedureRequest`, `procedureResponse` and
`resultSummary` in `adapter-io-3`.

## 12. Settled, open and residual

Departures:

- No lifetime control (section 4.1): the contract first refused a throwaway server kit with neither `lifetimes` nor
  `clock`. It now runs, and every expiry record is `not-run` with that one reason, so the claim stays `incomplete`.
  This follows the OpenID suite, whose test plans skip the tests of a variant a product does not support and show
  them as skipped instead of refusing the plan. It is a rule about the claim, not about Core: Core's expiry duties
  stand, and their records stay `not-run`, never excused.
- Clock readback (section 4.8): the moved clock is read from the health address's `Date` header, not a Core response,
  because a Core response needs a credential the clock step does not hold. Core defines no health address; a product
  with none binds no `clock`, and its expiry cases wait in real time up to the suite's cap (section 4.8).
- Store faults (section 4.1): the contract names no fault for a failed read of stored state; the suite arms
  `internal-fault` for that family.
- Owner's client-wide ending: `ownerClientEnd` is its own route (`{client.id}`, owner only), not a disposition of
  `grantEnd`, because products end one client's grants through a separate call. A product with no such call does not
  bind it; its records are `not-run` as for any action not offered (section 3.2).
- Subjects fetched once (section 8.2): the suite fetches, before intake, only the published kinds a reader exists for
  (`source-declaration` for collection, `conformance-report` for intake) and hands the same bytes to intake and the
  executor. A subject that does not fetch or match its digest is not yet a refusal: its reader names the problem.
- Loopback query base (local throwaway runs only): an advertised `pdpp_core_query_base` that names the resource server
  by another loopback name (`localhost`, `127.0.0.1`, `[::1]`) with the same scheme and port is taken as the same
  server, and the run notes it. Issuer, redirect and audience checks stay exact. This applies only when both names are
  loopback names; a hosted kit's fixed `https://` origins are never aliased. The suite still reads discovery and sends
  every query to the resource server's own address, so one server answers both.

Settled: stored-state damage. Core says nothing about how a product stores state, so the suite names no product-independent
way to damage a stored grant, token or store version, and `storeFault` gains no such value. It does offer a generic, kit-declared
test-only control, the launcher verb `fault` (section 4.12): history loss, a copy and restore of the authorization database
alone, and a read of the devices the history is kept on. Each is a thing an operator does to a machine, not a thing Core names.
A kit that offers none leaves the cases that need them `not-run` with the missing control named. A change to the stored record of one grant of a running instance is the launcher's `fault --change` form (section 6.4); a launcher tells the two forms apart by the first argument. `internal-fault`, `historyLoss`
and `durable` through `up --config` are unchanged.

Settled: a whole declaration document has its own route, `declarationDocumentSubmit` (section 4.4), whose body is the
one value `{document}`. A case that judges how a product answers a member of the document needs the product to receive
that exact member; a template that rebuilds the declaration from parts would drop an unknown member or repair an
invalid one.

Settled: collection provenance and fault signalling close no catalogue record. The catalogue holds Core duties; Core
defines no ingest path (Core section 3), and the fault signal (a failed `DONE`, a non-zero exit) is a duty of the
Collection Profile (5.5, 5.8), which Core calls informative for its own conformance. Both checks in section 4.10 reach
the result as the run's exit and its `collect/summary.json`, never as a pass or fail of a Core record. When the suite
reads the Collection Profile's own catalogue, the fault signal becomes a record there; provenance stays a check on the
run's evidence, as the OpenID suite keeps a profile's tests in that profile's plan, not in the core plan.

Settled: Q1 by section 6.3; Q2 by section 4.6; Q4 by section 7.1; Q5 by section 9.3; Q6 by H4 (pins and date, no time
expiry, as OpenID certifications "do not expire"; D7 withdrawn); Q7 by R2.

Open (each open item leaves the records it concerns `not-run`, so a claim that needs them stays `incomplete` through
no fault of the kit):

- `authorizationEntry.flow: "device"` is in the schema, but the suite has no device-flow driver yet: a kit should not
  choose it.
- Q3: whether a hosted run can ever be reproduced well enough to be Registered (D6).
- The required-actions table (section 3.3) must be generated from the selection expressions; the readiness rule above
  it already holds without it.
- The probes in section 7.1 are suite work still to write. Until each exists, `false` on its item leaves the claim
  `incomplete`.
- `historyLoss` and `hostedIdentity` (section 4.1) are named from the kit that asked for them; their exact meaning
  follows the records that use them and may narrow before release.
- Stale-replica restore has no form here. Its records need a statement-list entry or a decision to drop them.
- Core 8.10-8 (freshness is null when the server cannot tell which operations are relevant) needs a state the suite
  can arrange; the likely form is an ingest of records with no operation data (`{record.op?}` left out). Not settled.
- An owner credential scoped to one source has no form here: Core names no route that issues one, so it would be a
  product route returning a credential. Not settled.
- Held-data and display passes need `app-show` captures or the peer log; cases that read `appRead` today must move. A
  client with no page (command-only) has no display capture, so its display records stay `not-run`.
- The five removed capability flags must become suite observations.
- A hosted product whose Core endpoints sit on an origin other than `{as}` and `{rs}` is refused (R6); whether to allow
  a declared extra origin is not decided.
- How an assessment document binds each record to an observation belongs to the assessment reader; the contract only
  carries the document as a subject.
- The suite's report code must print section 3.5's form and conditions; the contract states them, the report module
  implements them.
- Alias costs: a kit that maps several suite sources to one product source weakens the placement checks; how much is
  not stated.
- A retained grant has no introspection route and no operator route to revise a declaration (`routes.introspect` answers for a live token).
- Ineligibility: how a seeded owner with no eligible instance is arranged, how the product ends that review, and a
  two-instance seed for the privacy fixture are not settled.
- Owner-history views (instruction ledger, history currency, offer, decommission) have no route or URL binding per
  view; an `ownerLifecycleView` decoder names no view.
- A request held across a crash needs a forwarding listener the suite owns in front of the product; no listener kind
  gives one.
- `secondOwner` and `lifetimes` on the main `up --config` boot are not yet applied by every launcher.
- A pinned checkout check, and signed declaration items feeding the report's declared closure, are not wired.
- Declaration retrieval has no `declaration-host` peer and Core defines no pointer route.
- Collection fault shape: a fault applies to every request of the run; which request, and how many, is not stated.

Residual trust is threat (c) in section 2.1, and conditions C1 to C9 in section 3.5 state it in every result: kit code
can start a product configured differently from production, or something that is not the product; pins are the
submitter's word unless anchored; a hosted tenant and mark are the operator's word; actor privilege is not checked;
collection inputs are the kit's recordings.

## 13. Versioning

Both files carry `schemaVersion` and the contract id. A change that only adds a name (a slot, action, route, task,
case value or item) or accepts more documents takes a new minor version. A change that makes a valid document invalid,
or changes what an existing name means, takes a new contract id, released or not, once anyone has written a document
against the old one. Round 3 removed `declare.convert`, made `items` required and narrowed several patterns, so it is
`pdpp-conformance-controls/3`, not a revision of `/2`. Round 4 also invalidates documents (it removes
`timings.lifetimes`, adds an item and narrows argv, conflict statuses and case value positions), but no one has written
a document against `/3` yet: every builder still writes `/2` and moves once, to this text. So round 4 stays `/3`. The
first document written against `/3` freezes it; from then on this rule takes a new id for any such change.

For `routes.introspect`, the legacy `as: "owner"` binding is unchanged. An AS that requires a resource-server
machine caller may use `as: "none"` with `introspectionCaller.clientId` and `introspectionCaller.secret`, both
launcher or hosted runtime references. This route is a POST to a static path under `{as}`, with exactly
`token={token}` as its form body and no custom headers or return mappings. The suite constructs the HTTP Basic
header directly; machine credentials are never template values or included in public evidence. A missing runtime
credential does not fall back to the owner. Redirects are not followed.
