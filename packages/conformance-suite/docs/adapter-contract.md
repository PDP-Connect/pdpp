# Adapter contract: what a product team supplies

Contract id: `pdpp-conformance-controls/2`. Status: draft for PDPP Core v0.1.0. It replaces the TypeScript adapter
interface (`TargetAdapter` and its families) as the thing a product team writes. Version 1 (`src/controls/v1.ts`)
stays readable until the suite moves to this version.

A product team supplies a short list of duties, called slots, and two small files that describe the product. The suite
owns everything else: the cases, the requests, the captures, the stand-in peers, the browser, the verdicts and the
report. A slot never decides a verdict. It only puts the product into a state the suite then observes for itself.

## 1. Leaders this contract copies

| Element | Leader | What we copy |
|---|---|---|
| A closed, versioned list of duties the implementer fills | Jakarta CDI TCK porting package (5 SPI interfaces, about 14 methods, registered in one properties file, versioned with the TCK) | The slot list is closed per suite release. `parameters.json` names the executables that fill them. |
| How to start, stop and reach the product | Matrix Complement image contract (ports, health, own storage, env injection, start may run many times) | The launcher verbs, the health address, suite-allocated ports, suite-injected peer addresses. |
| State built through the product's own interface | Complement blueprints (users and rooms made through the ordinary client API) | `seed`, `declare`, `identities` and `clients` use the product's ordinary routes where Core defines one. |
| One configuration file per run, with clients, aliases and browser tasks | OpenID Foundation conformance suite test-plan configuration (`server`, `client`, `client2`, `resource`, `alias`, `browser`) | `parameters.json`, the `clients` list and the page-task shape. Pages no task matches go to the tester. |
| Product declaration and per-test information, reviewed before testing | ISO/IEC 9646 PICS and PIXIT, static conformance review; "the ICS shall never refer to the ATS" | `declaration.json` (PICS) and `parameters.json` (PIXIT). Intake reviews both before any case runs. The suite holds the selection expressions; the declaration names no test. |
| Typed inputs, closed per suite version; a missing input skips | Inferno test kit (`optional`, `locked`, `default`; nil input skips; wait state, 300 s default) | Every slot input is named and typed. A missing one gives Not run. Awaited tester steps time out after 300 s by default. |
| Named commands; an unimplemented one names itself | WPT testdriver (closed command list; a vendor file implements them; a missing one throws naming the command) | The command form for products with no page or route (command-line and agent-tool clients). Absent commands are reported by name. |
| A certified run reports every skipped test | Kubernetes conformance (a certified run may not skip any test) | Every Not run stays in the report with the missing slot named. Not run never counts as a pass. |

Where this contract does not copy a leader there is one page under
[`adapter-contract-departures/`](./adapter-contract-departures/README.md): the leader, what we do and why. There are
seven: the `clock` slot (D1), the `restart` slot (D2), product routes for arrangement and owner actions (D3),
credentials from the launcher (D4), signed statements as attested evidence (D5), no Registered hosted claim yet (D6)
and hosted report expiry (D7).

## 2. What a product team supplies

| File | Required | What it is | Leader |
|---|---|---|---|
| `declaration.json` | yes | The product declaration (PICS): roles, capability answers with a source for each, limits, actions not offered. Schema: [`schema/adapter-declaration-2.schema.json`](../schema/adapter-declaration-2.schema.json). | ISO 9646 PICS |
| `parameters.json` | yes | The run parameters (PIXIT): pins, instance kind, addresses, credentials by reference, timings, clients, routes, page tasks, the launcher and driver. Schema: [`schema/adapter-parameters-2.schema.json`](../schema/adapter-parameters-2.schema.json). | ISO 9646 PIXIT, OpenID plan configuration |
| launcher executable | for a running product | Fills the `deployment`, `restart` and `clock` slots through verbs (section 4.1). | Complement image contract |
| command driver executable | only for a client with no page or route | Fills `app-driver` actions as named commands (section 4.12). | WPT testdriver vendor file |
| `statements/` | no | Signed answers for tester steps the suite cannot observe (section 4.5). | OpenID manual review uploads |

Nothing else. In particular a kit carries no case code, no capture code, no browser driver, no scoreboard, no admission
gate and no report join. The [hook map](#11-what-moves-into-the-suite) shows where each of those goes.

Worked examples: [`examples/adapter-2/server/`](../examples/adapter-2/server/) and
[`examples/adapter-2/client/`](../examples/adapter-2/client/).

## 3. Binding forms

A slot action is filled in one of six forms. Each slot lists the forms it accepts.

| Form | Who acts | Who captures | Declared in |
|---|---|---|---|
| `verb` | the launcher, called by the suite | the suite (exit code; then its own read-back) | `parameters.launcher` |
| `route` | the suite sends an HTTP request built from a template | the suite | `parameters.routes` |
| `page` | the suite drives a browser with a page task | the suite | `parameters.pages` |
| `command` | the command driver, called by the suite | the suite (stdout JSON; then its own read-back) | `parameters.commands` |
| `parameter` | nobody: a static value | the suite reads it | `parameters.*` |
| `tester` | a person, after the suite asks | the suite (signed statement or awaited signal; section 7.4) | `statements/` |

### 3.1 The provenance rule

A value a kit supplies never decides a result. A binding's own return is not observed evidence. The suite relies on a
state a slot produced only after it reads that state back through Core's own interface (the `read-back` column in
section 4). If the read-back is not possible, the dependent records are Not run, never Pass.

### 3.2 Absent slots and actions

A slot action is absent when `parameters.json` names no binding for it, or when `declaration.notOffered` lists it, or
when the launcher or driver exits with code 3 for it. Absent gives Not run on each record that needs it, with the
reason `not-run` and the missing action named (for example `restart.backup`). It never gives Fail. The exceptions are
the three intake slots: with no `declaration`, no `parameters`, or no way to reach the product (`deployment` absent and
no static address), intake refuses the run, because nothing can be selected or measured.

A `no` on a capability item narrows which cases run. It does not excuse a Core MUST: the suite holds the selection
expressions, and a record whose condition the declaration answers `no` is reported as not applicable only where Core
makes the duty conditional on that capability.

### 3.3 Who sends a flow route, and what it must carry

The suite, not the kit, decides who sends the routes that drive a flow and which values of the case they carry. A kit
that declares otherwise is refused before anything is sent (a stop naming the kit). The table is `ROUTE_RULES` in
`src/harness/kit/route-rules.ts`. A value is carried when the template holds it as `{name}` (not `{name?}`); the kit may
place it, not drop or hardcode it. Client-side actors are `none`, `client` and `appUser`: never `owner`.

| Route | Sent as | The template must carry |
|---|---|---|
| `authorizeRequest` (flow `api-approval`), `pushedRequest` (flow `pushed-authorization-request`) | client-side | `clientId`, `redirectUri`, `state`, `codeChallenge`, `codeChallengeMethod`, `responseType`, `authorizationDetails` or `authorizationDetailsJson` |
| `reviewRead` | `owner` | `sessionId` |
| `reviewDecision` | `owner` | `sessionId`, `decision` |
| `tokenExchange` | client-side | `code`, `codeVerifier` |
| `instanceRegister`, `ownerTokenMint` | `owner` | `instanceId` |
| address `consentEntry` (pushed flow) | n/a | `{requestUri}` |

`authorizationEntry.parameters` have no browser address in the `api-approval` and pushed flows and are refused there.
What the suite judges is read from the product's own reply: a request reference (`request_uri`), a token (`access_token`)
and its grant (`grant_id`) are read from the reply by their standard names; a `returns` mapping that finds nothing in a
well-formed reply is a kit fault. A review the suite cannot read (no `reviewRead`, no streams and source in its reply) is
not approved: the case stops as Not run with that reason.

## 4. The slots

Fourteen slots. Names are kept from version 1 where version 1 had one.

| Slot | One line |
|---|---|
| `declaration` | The PICS file: roles, capability answers with sources, limits, actions not offered. |
| `parameters` | The PIXIT file: pins, instance kind, addresses, credential references, timings, routes, pages. |
| `statements` | Signed answers for tester steps the suite cannot observe through the product's interface. |
| `deployment` | Prepare, start, report, reset, stop and release a product instance. |
| `peers` | Accept the addresses of the suite's stand-in peers the product must talk to. |
| `identities` | Give the suite a credential or a sign-in for each actor: owner, second owner, app user, operator. |
| `clients` | Register (or name pre-registered) client apps the suite acts as. |
| `declare` | Submit a source declaration the suite supplies, and read it back. |
| `seed` | Put suite-supplied records into the product. |
| `owner-review` | Carry out the owner's decision on an authorization request: show, approve, deny, narrow and so on. |
| `lifecycle` | Carry out an owner's or operator's action on an existing grant: end, narrow, erase, list. |
| `clock` | Move the product's time forward, or run with short declared lifetimes. |
| `restart` | Restart, crash, back up and restore the product instance. |
| `app-driver` | Make a client product act: authorize, sync, read, disconnect. |

Trust column values: `static` (checked at intake; narrows selection only), `arranges` (puts state in place; the suite
reads it back before relying on it), `attested` (a person's signed answer; evidence mode `attested`).

### 4.1 `deployment`

| | |
|---|---|
| Forms | `verb`; or `parameter` alone (static addresses of an instance the team runs; section 7) |
| Actions | `prepare` (once per run: build, databases), `up` (start one instance), `env` (print what the instance exposes), `reset` (back to the empty state), `down` (stop one instance), `release` (once per run: undo `prepare`) |
| Inputs | Environment the suite sets for every verb: `PDPP_RUN_ID`, `PDPP_CASE_ID`, `PDPP_STATE_DIR` (an empty directory the instance must use for all its storage), `PDPP_PORT_<LISTENER>` (one per name in `parameters.listeners`; the suite allocates), `PDPP_PEER_<ROLE>_URL` (section 4.2). Flags: `--fixtures <dir>` (suite fixtures the instance boots with), `--lifetimes <file>` (section 4.10). |
| Outputs | Exit code: 0 done, 3 not offered, other = adapter error. `env` prints one JSON object of string values on stdout; its names fill `${NAME}` in `parameters.json`. |
| Read-back | `arranges`. The suite polls `parameters.addresses.health` until it answers 2xx, then reads the Core discovery documents itself. |
| Absent | `up` absent and no static address: intake refuses. `reset` absent: the suite runs `down` then `up`. `prepare`/`release` absent: skipped. |
| Duty | `up` may be called many times in one run, each time with a new state directory and ports (Complement: "CMD may run repeatedly"). |

### 4.2 `peers`

| | |
|---|---|
| Forms | `parameter` (which peers the product needs); the product side is its launcher mapping suite env to its own settings |
| Inputs | `parameters.peers.roles`: the suite peers to start (`authorization-server`, `resource-server`, `client`). For a client product, `parameters.peers.client` gives the client id and redirect templates the suite peer must accept; `{app}` in a template is the product's own address, known before start because the suite allocated the port. |
| Outputs | None from the product. The suite passes `PDPP_PEER_<ROLE>_URL` to every launcher verb. |
| Read-back | The suite peer logs every exchange; cases judge those logs. |
| Absent | A client product that needs a peer and names none: its client records are Not run. |

### 4.3 `identities`

| | |
|---|---|
| Forms | `parameter` (a credential reference `${NAME}`), `route` (sign-in), `page` (task `sign-in`) |
| Actors | `owner`, `secondOwner`, `appUser` (a developer or user of a client product), `operator` |
| Inputs | `parameters.identities.<actor>`: `credential` or `signIn`. A credential is always a `${NAME}` reference; the value comes from the launcher's `env` output or from the runner's environment, never from the file. |
| Scoped owner credentials | `routes.ownerTokenMint` (as `owner`; values `source`, `sourceAlias`, `instanceId`; returns `token`) mints an owner credential limited to one instance. With two instances the suite mints one per instance, reads a record each should reach, and supplies them to the owner-scope cases; a credential that cannot read its own record is left out and those cases are Not run. |
| Outputs | A credential the suite holds for the case. |
| Read-back | `arranges`. The suite calls a Core owner read (or the client's own read for `appUser`) with the credential before any case relies on it. |
| Absent | Records that need that actor: Not run (`identities.<actor>`). |

### 4.4 `clients`

| | |
|---|---|
| Forms | `parameter` (pre-registered: client id, secret reference, redirect URIs, metadata document URL); `route` (`clientRegister`) |
| Inputs | `parameters.clients`: a list, at least `client`; `client2` for cases that need a second app (OpenID's `client` and `client2`). |
| Read-back | `arranges`. The suite starts an authorization request with each client and checks the product recognises it. |
| Absent | Records that need a client the product can recognise: Not run (`clients.<name>`). |

### 4.5 `statements`

| | |
|---|---|
| Forms | `tester` |
| Inputs | A request the suite writes: the record, the exact question, the subject pins. |
| Outputs | A signed answer in `statements/`, or, in a live run, an awaited signal (section 7.4). |
| Read-back | `attested`. Shown as attested evidence, never as observed. |
| Absent | Records that need it: Not run (`statements.<record>`). |

A statement covers what Core asks of the product but its interface cannot show: storage behaviour after a crash,
what a person reads on a page, what the product's own published documents say. It never covers a state a slot could
arrange and the suite could read back.

### 4.6 `declare`

| | |
|---|---|
| Forms | `route` (`declarationSubmit`, `declarationRead`), `verb` (`up --fixtures`) |
| Inputs | A source declaration the suite supplies, in Core's format. A product that takes its own format names a converter command in `parameters.declare.convert`; the suite runs it and keeps both documents. |
| Read-back | `arranges`. The suite reads the declaration back through Core discovery and the authorization request; the Core read decides. |
| Absent | Records that need a declaration the suite chose: Not run (`declare.submit`). |

### 4.7 `seed`

| | |
|---|---|
| Forms | `route` (`ingest`, and `instanceRegister` for a product that must be told of a second instance before it takes records for it; the suite sends `instanceId`), `verb` (`up --fixtures`) |
| Inputs | Records the suite supplies, per source and stream. `parameters.sourceAliases` maps the suite's source ids to the product's own names. |
| Read-back | `arranges`. The suite reads the records back through the Core record read with the owner credential. |
| Absent | Records that need data present: Not run (`seed.ingest`). |

### 4.8 `owner-review`

| | |
|---|---|
| Forms | `page` (tasks `show`, `approve`, `deny`, `narrow`, `set-expiry`, `set-language`, `elect-identifier`), `route` (`reviewDecision`) |
| API approval | With `authorizationEntry.flow: "api-approval"` the owner decides through routes, with no page: `authorizeRequest` (returns `sessionId`), `reviewRead` (returns `streams`, `source` and optionally `reviewDigest`; without it the case is Not run), `reviewDecision` (takes `decision`; returns `code`, `grantId` or `error`) and `tokenExchange` (takes `code`, `codeVerifier`). The suite supplies `clientId`, `redirectUri`, `codeChallenge`, `authorizationDetails`. A review that differs from the request (stream set both ways, source, fields) is not approved. A deny is judged from the product's reply: a success status and its own `error`. |
| Pushed request | With `authorizationEntry.flow: "pushed-authorization-request"` the suite first sends the request to `routes.pushedRequest` (values `clientId`, `redirectUri`, `state`, `codeChallenge`, `codeChallengeMethod`, `authorizationDetails`, `authorizationDetailsJson`; returns `requestUri`), then opens the owner at the authorization endpoint with `client_id` and `request_uri`, or at `addresses.consentEntry` (`{requestUri}`, `{clientId}`) when the consent entry is not the authorization endpoint. The owner decides on pages as in the code flow; the code is redeemed with PKCE. |
| Inputs | An authorization request the suite started. Page tasks use the OpenID browser shape: a URL `match`, and `commands` of `text`, `click` and `wait`. |
| Outputs | None the suite trusts. The suite captures the page it saw and the protocol exchange that followed. |
| Read-back | `arranges` for the decision (the suite reads the result through the token and grant reads); what the page showed is judged from the suite's own capture. |
| Absent | A page the suite reaches that no task matches is queued for the tester, as in OpenID; in an unattended run that case is Not run (`owner-review.<task>`). |

### 4.9 `lifecycle`

| | |
|---|---|
| Forms | `route` (`ownerGrants`, `grantEnd`, `grantNarrow`, `grantErase`, `decommission`, `history`, `pendingActions`), `page` (tasks `end`, `erase`, `recover`) |
| Inputs | A grant the suite created in this case. |
| Read-back | `arranges`. The suite checks the result through Core: token introspection, record reads, the owner's grant list. The grant-entry check asks no more than Core asks. |
| Absent | Not run (`lifecycle.<action>`). |

### 4.10 `clock`

| | |
|---|---|
| Forms | `verb` (`clock --advance <seconds>`), `parameter` (`timings.lifetimes`) |
| Inputs | A duration. Or, with lifetimes declared short, the suite waits real time (up to `timings.waitSeconds`). |
| Read-back | `arranges`. Expiry is judged from Core responses, never from the launcher's exit. |
| Absent | Time-dependent records: Not run (`clock.advance`). A declared lifetime longer than `timings.waitSeconds` is Not run, not attested. |

See [departure D1](./adapter-contract-departures/D1-clock.md).

### 4.11 `restart`

| | |
|---|---|
| Forms | `verb` (`restart`, `restart --hard` for a crash, `backup <dir>`, `restore <dir>`) |
| Read-back | `arranges`. The suite reads the Core state before and after and compares. |
| Absent | Durability records: Not run (`restart.<action>`). |

See [departure D2](./adapter-contract-departures/D2-restart.md).

### 4.12 `app-driver`

| | |
|---|---|
| Forms | `route` (`appAuthorize`, `appSync`, `appRead`, `appDisconnect`), `page` (tasks `app-authorize`, `app-disconnect`), `command` (same action names) |
| Inputs | The `appUser` credential; the source and streams the suite asks for; the suite peer addresses. |
| Outputs | For `appRead`: the data the product shows its user, as returned by its route or command. The suite compares it with what the suite peer served. |
| Read-back | `arranges` for every action except `appRead`, whose output is the thing under test. The suite peer's own log of the exchange decides what the client did on the wire. |
| Absent | Not run (`app-driver.<action>`). |

A command driver is called as `driver <action> <json-input>` with the same environment as the launcher. It prints one
JSON object on stdout. Exit 3 means not offered.

## 5. The run, in order

1. **Intake.** Validate both files against the schemas. Then the static review (ISO 9646): every role has the slots
   its required records need, or the gap is listed now as Not run; every route and task name is in the closed list;
   every credential is a reference; the pins name a clean commit or a digest. Refuse on a schema error.
2. **Prepare.** `prepare`, once.
3. **Per case.** Allocate ports; start the suite peers; `up`; `env`; poll health; set up identities and clients;
   `declare`; `seed`; run the case (the case calls `owner-review`, `lifecycle`, `clock`, `restart`, `app-driver` as it
   needs); `reset` or `down`.
4. **Release.** `release`, once.
5. **Report.** Every record with its verdict, reasons and evidence mode. Every Not run names its missing slot action.

## 6. The declaration and the parameters

`declaration.json` says what the product is. `parameters.json` says how to reach and drive it. A fact goes in exactly
one of them. ISO 9646 draws the same line between the PICS and the PIXIT.

- Declaration items are a closed list per suite release (the `items` property names in the schema). Each answer has a
  `source`: a document address, a file and line, or a statement id. Unknown items fail intake.
- `notOffered` lists slot actions the product does not provide, with a reason. These become Not run with that reason.
- Parameters hold no secret. Credentials, keys and test codes are `${NAME}` references.
- Placeholders: `${NAME}` (from the launcher's `env` output, then the runner's environment), `{app}`, `{as}`, `{rs}`
  (the product's own listeners and discovery bases), `{peer.<role>}`, and case values the suite fills: `{grantId}`,
  `{source}`, `{sourceAlias}`, `{stream}`, `{streams}`, `{connectionId}`, `{client.name}`, `{declaration}`,
  `{records}`, `{actor.login}`, `{actor.secret}` (the actor a `sign-in` task signs in), `{decision.<field>}`. A route's
  `returns` values (for example `connectionId`) become case values for later routes. The grammar is open question Q1.

## 7. Hosted-product mode

A hosted product is a running service the team cannot throw away and restart. OpenID tests deployed services the same
way. This section changes the slots as follows.

### 7.1 Instance kinds

`parameters.instance.kind` is one of:

| Kind | Meaning | Slots that change |
|---|---|---|
| `throwaway` | The suite starts and stops it | none |
| `staging` | A service the team runs for testing | `deployment` is `parameter` only; `reset`, `restart`, `clock` absent unless the team offers a tenant-scoped verb |
| `production-test-tenant` | The live service, with a tenant kept for testing | as `staging`; also no `seed` route that writes outside the tenant |
| `none` | No running instance: published documents only (for example a source declaration publisher) | only `declaration`, `parameters`, `statements`; `parameters.subjects` lists each published document with its address and digest |

### 7.2 Rules

- H1. Every request the suite sends to a hosted instance carries the tenant's credential and the run id. The suite
  never sends an owner credential that is not in `parameters.identities`.
- H2. Every slot keeps its read-back. A hosted binding's return is not evidence.
- H3. The instance must show the environment mark named in `parameters.hosted.mark` (a response header or a discovery
  field). Intake reads it. A run without the mark is refused, and admission refuses a report whose captures lack it.
- H4. Records that need `reset`, `restart`, `clock.advance` or a fresh owner are Not run unless the team supplies a
  tenant-scoped verb for them. A declared lifetime longer than `timings.waitSeconds` is Not run.
- H5. An awaited tester step (section 7.4) has a timeout, a single-use signal bound to the case and the request, and a
  suite read-back after the signal.

### 7.3 Claims

A hosted run can be reported. It cannot be a Registered claim until the programme decides how a hosted run is
reproduced (open question Q3). See [departure D6](./adapter-contract-departures/D6-hosted-registered.md). A hosted
report states its capture window. It expires 90 days after the last capture
([departure D7](./adapter-contract-departures/D7-claim-expiry.md)).

### 7.4 Awaited tester steps

When a case needs a person mid-run (a page no task matches, an operator action), the suite enters a wait state, as
Inferno does. It shows the request and a single-use signal address bound to the case and request. Default timeout is
300 seconds (`timings.waitSeconds`). On the signal the suite reads back the state it asked for. On timeout the case is
Not run. A signal used twice, or for another case, is refused.

## 8. Client products

A client product fits the same slots. The differences are in the inputs only:

- `peers` starts a suite authorization server and resource server. The product's launcher maps `PDPP_PEER_*_URL` to its
  own settings.
- `identities.appUser` signs in the product's own user (a route or a page task) and may reveal an app key.
- `app-driver` carries the client's actions. A product with an HTTP interface uses `route`; one with only a page uses
  `page`; a command-line or agent-tool product uses `command`.
- `declaration.client.requestedSelection` states what the product asks for; the suite compares it with what it asked.
- `prepare` and `release` carry run-scoped setup (a database, a build).

## 9. Versioning

The contract id is `pdpp-conformance-controls/2`. It changes only with a suite release, as the CDI TCK porting package
changes only with the TCK. Adding a slot action, route name or page task is a minor change: old kits stay valid and the
new action is absent for them. Removing or renaming one is a new contract id. Both schemas carry `schemaVersion: 2`.

## 10. Open questions prior art did not settle

- Q1. Placeholder grammar. OpenID uses fixed keys; Complement uses env. We need route templates with case values
  (`{grantId}`); no leader has those. The grammar in section 6 is a proposal.
- Q2. Whether a review route (`reviewDecision`) may stand in for the browser path for records about what the owner is
  shown. OpenID always uses the browser for consent. Proposal: a route may arrange the decision; records about the page
  need the page.
- Q3. How a hosted run is reproduced for a Registered claim. OpenID certifies hosted services on the submitter's logs;
  no leader re-runs a hosted service independently.
- Q4. Capability items with no Core line behind them (`blobs`, `self-export`, `incremental-sync`). ISO 9646 PICS items
  come from the standard; ours partly come from the suite's scheduling. They should get a Core citation or leave the
  declaration.
- Q5. How an awaited tester signal is authenticated beyond single use (a person at the product team, or the programme).
- Q6. The claim expiry window: 90 days follows the programme's signing pins; no leader in this list expires a
  certification by time.
- Q7. Whether `appRead` output may come from a command driver at all, since the driver is kit code. It is the thing
  under test, so the suite cannot read it back; a page capture is stronger. Proposal: allowed, marked `judged:maker`.

## 11. What moves into the suite

The hook map (kept outside the repository, in the builder's scratch) puts each of the 345 members of the version-1
interfaces and each file of four existing kits into one slot or into "test logic the suite must own". No duty is left
without a slot. The first product kit's 40,318 non-test lines split as about 36,800 lines of test logic that must move
(case families, captures, page reading, browser driving, admission gate, report joins, signing tools) and about 3,500
lines that become slot fills, most of them `statements` and launcher code. The client kit moves about 220 lines
(provenance, capture, peer setup, HTTP executor, run script) and keeps its launcher.

### Signed-out client entry (`addresses.ownerSignIn`)

For a product that takes the client's push at its app and shows the owner a page for it, the suite pushes through `routes.pushedRequest`, opens `addresses.consentEntry` with no credential and without following a redirect, and reads the reply itself. A reply is recognised as the product's sign-in only when it redirects to `addresses.ownerSignIn` with a single `next` parameter that names the consent entry page with a query. The suite judges whether the reply repeats the client's callback, state, challenge or selected data outside that continuation. A push answered 429 is sent again after `retry-after` (at most 65 s, three times).
