# Adapter contract: what a product team supplies

Contract id: `pdpp-conformance-controls/2`. Status: draft for PDPP Core v0.1.0. It replaces the TypeScript adapter
interface (`TargetAdapter` and its families) as the thing a product team writes. Version 1 (`src/controls/v1.ts`) stays
readable until the suite moves to this version; section 11 maps every version 1 input to its place here.

A product team supplies two small files, optional signed statements, and at most two executables. The suite owns
everything else: cases, requests, captures, stand-in peers, the browser, verdicts and the report. Nothing a kit supplies
decides a verdict. A kit only puts the product into a state that the suite then observes for itself (section 3).

## 1. Leaders this contract copies

Each row copies one element from one leader. Where we do not copy a leader, a page under
[`adapter-contract-departures/`](./adapter-contract-departures/README.md) names the leader, what we do and why. The
programme owner approves each departure.

| Element | Leader | What we copy |
|---|---|---|
| A closed list of duties, versioned with the suite | Jakarta CDI TCK porting package (a fixed SPI the vendor implements, released with the TCK) | The form only: the slot and action lists are closed per suite release (section 4). We do not copy its size: CDI has about 14 methods; this contract has 11 slots and 50 actions, because PDPP Core has owner, lifecycle and client duties CDI has no equivalent for. |
| How to start, stop and reach the product | Matrix Complement image contract (ports, health, own storage, environment injection, start may repeat) | Suite-allocated listeners, the health address, suite-injected peer addresses, all durable state in one directory. |
| State built through the product's own interface | Complement blueprints | `identities`, `clients`, `declare` and `seed` use the product's ordinary routes. |
| One configuration file, with two clients and browser tasks; consent is always in the browser | OpenID Foundation conformance suite plan configuration (`client`, `client2`, `browser` tasks of text, click and wait) | `parameters.json`, the `clients` list, page tasks. Owner review is a page task only; no route stands in for it. |
| Product declaration and run parameters, reviewed before testing | ISO/IEC 9646 PICS and PIXIT, static conformance review; every PICS item derives from the standard | `declaration.json` (PICS) and `parameters.json` (PIXIT). Every capability item cites a Core line (section 7.1). Intake reviews both files before any case runs. The declaration names no test. |
| Typed inputs; a wait state for a tester, 300 s | Inferno test kit | Every input is named and typed. Awaited tester steps time out after 300 s. |
| Named commands for actions with no standard interface | WPT testdriver (closed command list; a vendor file implements it) | The command form for clients with no page or route (section 6.6). Unlike WPT, command output never decides a verdict (D9). |
| A claim cannot skip a required test | Kubernetes conformance (a certified run reports every test, none skipped) | A required action not offered leaves the claim `incomplete` (section 3.3). |

Departures, one page each: D1 clock, D2 suite-performed restart, D3 product routes, D4 credentials from the launcher,
D5 signed statements, D6 hosted runs cannot be Registered, D8 hosted environment mark, D9 driver output never decides.
D7 (hosted report expiry) is withdrawn.

## 2. What a product team supplies

| Item | Required | What it is | Schema |
|---|---|---|---|
| `declaration.json` | yes | Roles, capability answers with a source for each, limits, actions not offered, the client's requested selection. | [`adapter-declaration-2`](../schema/adapter-declaration-2.schema.json) |
| `parameters.json` | yes | Pins, instance kind, launcher, listeners, addresses, peers, identities, clients, routes, page tasks, collection runs, procedures, published documents. | [`adapter-parameters-2`](../schema/adapter-parameters-2.schema.json) |
| launcher | when the suite runs the product | One executable with the verbs in section 6.4. | [`adapter-io-2`](../schema/adapter-io-2.schema.json) `envFile` |
| command driver | only for a client with no page or route | One executable for the app-driver actions (section 6.6). | `adapter-io-2` `commandRequest`, `commandResponse` |
| `statements/` | no | Signed answers for records on the suite's statement list only (section 8.1). | `src/report/attestation.ts` |

A kit carries no case code, capture code, browser driver or verdict logic. Section 10 has one complete kit per product
kind.

## 3. What decides a verdict

### 3.1 Rules

- **R1. Only suite observations decide.** A pass or fail rests on something the suite observed: a Core response it
  requested, its own peer's log, a page capture its own browser took, or the output of code it ran from a pinned digest.
  The evidence mode is `observed`.
- **R2. Kit output is `judged:maker`.** What an `appRead` or `appHeld` route or command returns, and anything a command
  driver prints, is recorded as `judged:maker` and is in no pass count. A pass about what an app shows needs an
  `app-show` page capture. A pass about what an app does on the wire needs the suite peer's log. This is the same for
  the route form and the command form.
- **R3. Statements are `attested`.** A signed statement closes only a record on the suite's statement list. It never
  changes an observed outcome and is in no pass count (section 8.1).
- **R4. Every arrangement is read back.** After a slot acts, the suite reads the resulting state through Core with its
  own credentials before it continues. Read-back that differs from what the suite asked for is an adapter error: the
  case ends `error`, never `pass`. A declaration read back must equal the one the suite supplied (JSON canonical form,
  RFC 8785); seeded records must equal, as a set, the records the suite supplied.
- **R5. Returned ids are checked before use.** A route may return only the values in section 6.2. A Core id (`grantId`,
  `grantIds`, `clientId`) is used only after a Core read with the case's own credentials resolves it to the object the
  case created. Product ids (`connectionId`, `appKey`, `session`) address the product's own routes and decide nothing.
- **R6. The kit cannot move where the suite looks.** Every route URL starts with `{as}`, `{rs}` or `{app}`. Every page
  task matches only `{as}`, `{rs}`, `{app}` or `{request}` (the origin of the authorization request the suite itself
  sent). Those origins are the listeners the suite checked at intake (health and discovery). No address, route or page
  pattern can take a value from the environment.
- **R7. The launcher learns nothing about the case.** It gets a fresh random nonce per case, never the case id. The suite
  runs cases in a random order per run. Environment values fill credential references only (section 6.4).
- **R8. The declaration is checked against the product.** Intake resolves every source, refuses statement ids as
  sources, and refuses a declaration that contradicts the product's discovery documents (section 7.2).
- **R9. A required action not offered leaves the claim incomplete** (section 3.3).

The launcher and driver are part of the pinned subject. The suite cannot see inside them; that residual trust is the
reason for R1 to R7.

### 3.2 An action that is absent, not offered, or refused

An action is offered when the kit binds it: a route name, a page task, a command action, a launcher verb, a collection
run or a procedure (section 4 says which form each action takes).

| Situation | When the suite learns it | Record outcome |
|---|---|---|
| No binding, and not in `notOffered` | intake (listed as a gap) | `not-run`, reason names the missing binding |
| In `notOffered` with a reason | intake | `not-run`, reason quotes the declaration |
| A verb or command exits 3 | run time | `not-run`, reason names the action |
| A page appears that no task matches | run time | an awaited tester step (section 9.3); with no tester, `not-run` |
| A lifetime is longer than the clock wait cap and `clock` is not offered | intake | `not-run` |
| A binding fails (non-zero exit other than 3, HTTP error, timeout) | run time | `error` |

`not-run` never counts as a pass.

### 3.3 Required actions per role

A role is complete only when every MUST record selected for it has run. Any MUST record of a claimed role that ends
`not-run` makes the role's governance readiness `incomplete` (`src/report/governance-review.ts`); it can never read as
`ready-for-review`. This is the suite's existing word; the contract adds no verdict.

The draft table below lists the actions without which a role's MUST records cannot run. Intake marks the claim
`incomplete` at once when one of them is absent or not offered. The suite's selection expressions are the authority; the
next package generates this table from them and replaces the draft.

| Role | Required actions |
|---|---|
| authorization-server | `identities.owner`, `clients.client`, `owner-review.show`, `owner-review.approve`, `owner-review.deny`, `lifecycle.end` |
| resource-server | `identities.owner`, `seed.ingest` |
| client | `identities.appUser`, `app-driver.authorize`, `app-driver.show`, `app-driver.disconnect` |
| collection-runtime | `collect.run` |
| profile-publisher | `procedures.verify` |
| other external roles | none; their records read published documents (section 8.2) |

## 4. The slots

Eleven slots and fifty actions, closed per suite release (the `slotAction` list in the declaration schema).

| Slot | Actions | Binding form | What the suite observes |
|---|---|---|---|
| `deployment` | `up` | launcher verbs | health, discovery documents at the addresses |
| `identities` | `owner`, `secondOwner`, `grantor`, `appUser`, `operator` | `identities` entry | a Core read with each credential; distinct subjects |
| `clients` | `client`, `client2`, `trust` | `clients` entry, routes `clientRegister`, `clientTrust` | the authorization endpoint accepts the client |
| `declare` | `submit`, `eligibility` | routes `declarationSubmit`, `eligibility`; `declare.convert` | the declaration read back equals the one supplied |
| `seed` | `ingest`, `delete` | routes `ingest`, `ingestDelete` | an owner read equals the records supplied |
| `owner-review` | `show`, `approve`, `deny`, `narrow`, `set-expiry`, `set-language`, `elect-identifier`, `approve-as-grantor` | page tasks only | page capture on `{request}`; the token and grant issued |
| `lifecycle` | `end`, `narrow`, `erase`, `withdraw-stream`, `disable-token`, `security-end`, `client-end`, `decommission` | routes, or page tasks `end`, `erase` | Core reads: refused token, grant state, records gone |
| | `show-ending`, `history`, `pending-actions`, `recover` | page tasks only | page capture |
| `clock` | `advance`, `set-back` | launcher verb `clock` | the HTTP `Date` header of a Core response |
| `app-driver` | `authorize`, `sync`, `read`, `held`, `disconnect`, `lifecycle-query`, `lifecycle-report`, `revoke`, `recover` | `app*` routes, or command actions; `disconnect` also page task `app-disconnect` | the suite peer's log; `read` and `held` are `judged:maker` |
| | `show` | page task `app-show` | page capture |
| `collect` | `run` | launcher verb `collect`, `collect.runs` | RECORD envelopes, compared with what the upstream peer served |
| `procedures` | `attest`, `verify`, `acquire`, `cease` | `procedures` entry | the output of the pinned code, which the suite runs |

### 4.1 `deployment`

The suite owns the process. `up` runs in the foreground in its own process group and writes `$PDPP_ENV_FILE` once when
the instance is ready. The suite then polls `health` (deadline `timings.startSeconds`, at most 600) and reads discovery.
To stop, the suite sends SIGTERM to the group. To crash, it sends SIGKILL and checks that every allocated port is free.
Backup and restore are copies of `$PDPP_STATE_DIR` the suite makes while the instance is stopped (D2). Product duties:
keep all durable state in `$PDPP_STATE_DIR`; resume from an existing one on `up`; listen only on the allocated ports.

Peers the product needs (`peers.needs`) start before `up`. Their addresses arrive as `PDPP_PEER_<KIND>_URL`, a second
peer of a kind as `PDPP_PEER_<KIND>_2_URL`, where `<KIND>` is the kind in upper case with `-` written `_`. Peer kinds:
`authorization-server`, `resource-server`, `companion-resource-server`, `upstream`, `declaration-host`,
`downstream-holder`, `client`. A client product lists its registrations in `peers.registrations` (name, client id,
token endpoint authentication method, secret reference or JWKS URL, redirect URIs on `{app}`). The suite's
authorization server peer accepts exactly those redirect URIs, as an OpenID plan configuration does.

### 4.2 `identities`

Five actors. Each is either a `credential` reference, or a `login` plus a `secret` reference with `signIn` by route
(`signIn`) or by page task (`sign-in`). `presentation` says how the suite sends the credential or session later: bearer,
cookie (named) or header (named). A product that shows its user a key after sign-in binds `revealKey`, which returns
`appKey`; the key addresses the product's own routes only (R5). At setup the suite resolves every actor to a Core subject and refuses the run when two
actors resolve to one subject. Intake refuses two actors with one login or one credential reference.

### 4.3 `clients`

`clients` lists `client` and, where Core asks for a second client, `client2`, each public or confidential, registered
`preregistered` (a fixed `clientId`, and a `secret` reference for a confidential client), by the `clientRegister`
route, or by a client metadata document the suite publishes. `clientTrust` marks a client trusted where Core lets an operator do so.

### 4.4 `declare`

`declarationSubmit` sends the suite's source declaration, optionally through `declare.convert` (Core form on stdin, the
product's form on stdout). The read-back through Core must equal the suite's declaration (R4). `eligibility` sets an
owner's eligibility for a source.

### 4.5 `seed`

`ingest` sends the suite's records for one stream; `ingestDelete` removes some. The owner read-back must equal the
supplied set (R4). `sourceAliases` maps a suite source name to the product's name (section 6.3).

### 4.6 `owner-review`

Page tasks only (Q2, settled as OpenID settles it: consent is always in the browser). The suite's browser follows the
authorization request, runs the task's commands, captures the page, and reads the outcome through Core: the code, the
token, the grant and its selection.

### 4.7 `lifecycle`

Owner and operator actions on an existing grant, by route or page task. The suite judges each from Core state it reads
itself: the token is refused, the grant reads as ended or narrowed, the records are gone. `history` and
`pending-actions` are page tasks: what the owner sees is a page capture, never a route's answer.

### 4.8 `clock`

`launcher clock --advance <seconds>` or `--set-back <seconds>` moves the product's clock (D1). After a move the suite
reads the HTTP `Date` header of a Core response and refuses the step when it moved by a different amount (tolerance
2 s). With no `clock` verb the suite waits in real time up to its wait cap (section 5); a declared lifetime longer than
the cap leaves the records that need it `not-run`.

### 4.9 `app-driver`

Client products. Actions bind to routes (`appAuthorize`, `appSync`, `appRead`, `appHeld`, `appDisconnect`,
`appLifecycleQuery`, `appLifecycleReport`, `appRevoke`, `appRecover`) or, for a client with no route or page, to command
actions with the same names. `appAuthorize` returns a `connectionId` and an `authorizeUrl`; a null `authorizeUrl` means
the product completes the grant without a redirect, and the suite peer issues it at its token endpoint. Output formats
are in `adapter-io-2` (`authorizeOutput`, `readOutput`, `heldOutput`, `ackOutput`). R2 applies to `read` and `held`.
The suite judges held-data duties from its peer's log, `app-show` captures, and what the client does after `clock`,
restart and `down` of its own instance.

### 4.10 `collect`

Collection runtimes. For each `collect.runs` entry the suite starts its upstream peer serving the run's `inputs`, then
runs `launcher collect --run <name>` with the published source declaration (a `subjects` entry of kind
`source-declaration`). The runtime writes RECORD envelopes to stdout, or ingests to the suite's resource server peer
(`PDPP_PEER_RESOURCE_SERVER_URL`). The suite compares what it captured with what the upstream peer served and with the
declaration. Intake refuses a product that claims `collection-runtime` and lists no run.

### 4.11 `procedures`

Executable evidence and processing profiles. Each entry names a `subjects` entry of a profile kind, a runtime and the
operations it implements. The suite fetches the subject, checks its digest, and runs it itself in a sandbox for each
operation. The kit supplies no code beyond the pinned subject.

## 5. The run, in order

1. **Intake.** Validate both files against the schemas. Resolve every declaration source and compare the declaration
   with the product's discovery documents (section 7.2). Check credential references against `launcher.envNames`,
   aliases against discovery, subjects against the product (section 8.2), and required actions (section 3.3). List every
   gap. A refusal stops the run before any case.
2. **Prepare.** `launcher prepare` once per run (optional verb).
3. **Per case**, in random order: allocate listeners and a state directory, start peers, `up`, wait for health, read
   discovery, set up identities and clients, run the case, `down`, stop the process group.
4. **Release.** `launcher release` once per run.

Suite-owned constants, not settable by a kit: clock wait cap 120 s; awaited tester step timeout 300 s; verb timeout
120 s, except `up`, which has `timings.startSeconds`.

## 6. Binding forms

### 6.1 Listeners and addresses

`listeners` names the ports the product needs (for example `HTTP`, `APP`). The suite allocates each and passes it as
`PDPP_LISTEN_<NAME>`. `addresses` (`authorizationServer`, `resourceServer`, `app`, `health`) are built from
`{listener.<NAME>}` for a throwaway instance, or a fixed `https://` origin for a hosted one; `health` may also start with
`{as}`, `{rs}` or `{app}`. After intake, `{as}`, `{rs}` and `{app}` mean the checked origins of those addresses.

### 6.2 Routes

Route names are a closed list: `signIn`, `revealKey`, `clientRegister`, `clientTrust`, `declarationSubmit`,
`eligibility`, `ingest`, `ingestDelete`, `ownerGrants`, `grantEnd`, `grantNarrow`, `grantErase`, `streamWithdraw`,
`tokenDisable`, `securityEnd`, `clientEnd`, `decommission`, and the nine `app*` routes. A route has `method`, `url`
(starting with `{as}`, `{rs}` or `{app}`), `as` (whose credential the suite sends: `none`, an actor, or `client`), an
optional JSON `body` template, `headers`, and `returns`: JSONPath expressions for at most these keys: `grantId`,
`grantIds`, `clientId`, `connectionId`, `authorizeUrl`, `appKey`, `session` (R5).

### 6.3 Case values and source aliases

Templates in URLs, bodies, headers and page commands may use only these case values. An unknown name is an intake
refusal. `{{` and `}}` give a literal brace. A value that fills a whole JSON string leaf keeps its JSON type
(`"{records}"` becomes an array); inside a longer string it is inserted as text; in a URL path it is percent-encoded.

| Value | Meaning |
|---|---|
| `{as}`, `{rs}`, `{app}` | checked origins (section 6.1) |
| `{request}` | origin of the authorization request the suite sent (page `match` only) |
| `{issuer}` | the issuer of the suite authorization server peer for this step |
| `{client.name}`, `{client.id}`, `{client.redirectUri}` | the client being registered or used |
| `{actor.login}`, `{actor.secret}` | the actor signing in (`signIn` route and `sign-in` page task only) |
| `{source}`, `{sourceAlias}`, `{stream}`, `{streams}` | suite source name, its product alias, one or more streams |
| `{records}`, `{declaration}` | what the suite supplies to `ingest` and `declarationSubmit` |
| `{grantId}`, `{connectionId}`, `{cursor}` | ids from earlier steps (R5) |
| `{decision.streams}`, `{decision.dropStream}`, `{decision.expiresAt}`, `{decision.language}`, `{decision.identifier}` | the owner decision under test |

`sourceAliases` maps a suite source name to the product's own name for it. Intake refuses an alias whose target is not
a source in the product's discovery.

### 6.4 Launcher

`launcher.command` is an argv array; fixed extra arguments are allowed (for example a fault switch on a suite-owned
broken twin, marked `subject.selfTest`). Verbs: `prepare`, `up`, `down`, `release`, `clock`, `collect`; the suite calls
`<command> <verb> [options]`. The suite sets on every verb: `PDPP_STATE_DIR`, `PDPP_ENV_FILE`, `PDPP_CASE_NONCE` (a
fresh random value per case, for log correlation only), `PDPP_LISTEN_<NAME>`, `PDPP_PEER_<KIND>_URL`.
`up --lifetimes <json>` passes `timings.lifetimes`.

`up` writes one JSON object to `$PDPP_ENV_FILE` (`envFile` in `adapter-io-2`). Every name in it must be in
`launcher.envNames`, and no name may start with `PDPP_`. Its values fill `${NAME}` credential references and nothing
else: `${NAME}` may appear only in an identity `credential` or `secret` and a client or registration `secret` (D4). Intake refuses
a reference to a name that is not in `launcher.envNames`. The suite reads the file once; nothing in it can change an
address, a peer, a route or a page pattern.

### 6.5 Page tasks

Tasks: `sign-in`, `show`, `approve`, `deny`, `narrow`, `set-expiry`, `set-language`, `elect-identifier`,
`approve-as-grantor`, `end`, `erase`, `recover`, `show-ending`, `history`, `pending-actions`, `app-show`,
`app-disconnect`. Each has `match` (R6) and `commands`: `["text", by, selector, value]`, `["click", by, selector]`,
`["wait", by, selector, seconds]`, where `by` is `id`, `css` or `xpath`. The suite captures the page before and after
the commands.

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

## 7. The declaration

### 7.1 Capability items

Each item derives from a Core condition, at the lines below in the Core revision the declaration names. An item with no
Core line is not in the list (Q4, settled as ISO 9646 settles it). Blobs, incremental sync, owner tokens, self-export
and single-use grants were removed for that reason; the suite must observe them.

| Item | Core lines | Roles |
|---|---|---|
| `separated-topology` | 107, 2581 | servers |
| `multi-instance` | 914, 1398, 2336 | servers |
| `views` | 914 | AS |
| `localized-review` | 49, 1075, 2175 | AS |
| `processing-permissions` | 143, 1146 | all |
| `representative-approval` | 1390, 2539 | AS |
| `confidential-clients` | 1714, 1717 | AS, client |
| `refresh-tokens` | 1484, 2742 | AS |
| `token-revocation` | 2541, 2779 | AS |
| `extension-profiles` | 143, 2896 | all |
| `evidence-profiles` | 416, 466 | RS, client |
| `provider-actions` | 1975, 1977 | RS |
| `live-passthrough` | 231 | servers |
| `multiple-http-contracts` | 2482, 2492 | RS, client |
| `non-expiring-tokens` | 2000 | servers |
| `multi-grant-credentials` | 1232, 2243, 2542, 2751 | servers |
| `expansions` | 2243 | RS |
| `multi-resource` | 2038 | RS |
| `signed-blob-redirect` | 2597 | RS |
| `owner-narrowing` | 1250 | AS |
| `declaration-retrieval` | 934, 942 | AS |

### 7.2 Sources and intake checks

Every answer and limit has a `source`: an `https://` URL, `repo:<path>#L<n>` in the pinned product commit, or
`discovery:<authorization-server|resource-server>#<JSON pointer>`. A statement id is not a source. Intake:

- fetches each URL and reads each repository line; one that does not resolve is a refusal;
- for a `discovery:` source, refuses an answer that differs from whether the pointer resolves to a present, non-empty
  value;
- refuses `topology: co-located` when the resource server's `authorization_servers` does not name the product's own
  issuer, and `separate` when it does;
- refuses a `client` role with no `client.requestedSelection`.

`notOffered` lists slot actions, each with a reason (section 3.2). `recommendationDepartures` lists Core SHOULD lines the
product departs from, each with a statement; the report shows them, and they select no test.

## 8. Statements and published documents

### 8.1 Statements

A statement closes only a record on the suite's statement list (`src/requirements/statements.ts`): a duty no execution
can observe, such as how a product protects a secret at rest. Intake refuses a statement for any other record. Signing
and checking use the existing mechanism (`src/report/attestation.ts`): the signer, and the reviewer when there is one,
are in the suite's trust root; the statement binds `subjectSha256(pins)` of this subject and, for a reading, the digest
of the exact product text; it has `issuedAt`, `expiresAt` and a maximum age; revoked keys are refused. A statement is
`attested`, never changes an observed outcome, is in no pass count, and cannot support a Registered claim (D5).

### 8.2 Published documents

`subjects` lists documents the product publishes. Kinds: `source-declaration`, `client-metadata`, `evidence-profile`,
`processing-profile`, `profile-observation`, `feature-inventory`, `runtime-output`, `registry-entry`,
`conformance-report`, `conformance-report-shareable`, `assessment`, `specification`. Each has a name, version, URL,
digest, `about` (the product name and version it is about; intake refuses one that is not this product) and `origin`:
`published` (fetched from its `https://` URL) or `served` (read from a running instance at `{listener.<NAME>}`, which is
the deployment provenance some profile records need). `inventory` links a profile to its feature inventory. The suite
fetches each document and checks its digest before it reads it.

## 9. Hosted mode

### 9.1 Instance kinds

| Kind | Launcher | Addresses | Notes |
|---|---|---|---|
| `throwaway` | required, with `up` or `collect` | `{listener.*}` | the suite runs the product |
| `staging`, `production-test-tenant` | forbidden | `https://` origins | `hosted` required |
| `none` | forbidden | forbidden | published documents only |

### 9.2 Rules

- H1. `hosted.tenant` names the tenant; `hosted.mark` names a header or discovery field and its value. The suite checks
  the mark on every response and stops on a mismatch (D8). The mark guards against testing the wrong tenant; it is not
  evidence.
- H2. Every rule in section 3 applies unchanged.
- H3. With no launcher there is no restart, crash, backup, restore or `clock`; records that need them are `not-run`,
  and the claim is `incomplete` when one is a MUST (section 3.3).
- H4. A hosted run cannot be Registered (D6). Every claim carries the pins and the run date and does not expire by time
  (Q6).

### 9.3 Awaited tester steps

When a page appears that no task matches, the suite waits up to 300 s for a tester. The answer (`awaitedSignal` in
`adapter-io-2`) is signed with a key in the suite's trust root, names the run nonce and the SHA-256 of the exact
request, and is used once. The suite then reads the state back as for any other step (Q5, settled after Inferno and
OpenID: the signal comes from an authenticated identity, not a bearer link).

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

One minimal kit per product kind. Each block is the file of the same name under `examples/adapter-2/`; the example
check validates every block against the schemas and fails when a block differs from its file.

### 10.1 Server (authorization and resource server in one process)

<!-- example: server/declaration -->
```json
{
  "contract": "pdpp-conformance-controls/2",
  "kind": "declaration",
  "schemaVersion": 2,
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
    "separated-topology": { "answer": false, "source": "repo:docs/deploy.md#L5" },
    "views": { "answer": false, "source": "repo:docs/api.md#L40" },
    "refresh-tokens": { "answer": true, "source": "discovery:authorization-server#/grant_types_supported" },
    "token-revocation": { "answer": true, "source": "discovery:authorization-server#/revocation_endpoint" },
    "confidential-clients": { "answer": false, "source": "discovery:authorization-server#/token_endpoint_auth_methods_supported" },
    "owner-narrowing": { "answer": true, "source": "repo:docs/owner.md#L12" },
    "declaration-retrieval": { "answer": true, "source": "repo:src/declarations/fetch.ts#L30" }
  },
  "limits": {
    "maxPageSize": { "value": 500, "unit": "records", "source": "repo:docs/api.md#L88" },
    "accessTokenLifetime": { "value": 3600, "unit": "seconds", "source": "repo:src/auth/token.ts#L21" }
  },
  "notOffered": [
    { "action": "lifecycle.erase", "reason": "Erase on grant end is not built." }
  ]
}
```

<!-- example: server/parameters -->
```json
{
  "contract": "pdpp-conformance-controls/2",
  "kind": "parameters",
  "schemaVersion": 2,
  "subject": {
    "id": "example-data-server",
    "pins": {
      "suite": "0000000000000000000000000000000000000001",
      "product": "1111111111111111111111111111111111111111"
    }
  },
  "instance": { "kind": "throwaway" },
  "launcher": {
    "command": ["./launch"],
    "verbs": ["prepare", "up", "down", "release", "clock"],
    "envNames": ["OWNER_TOKEN", "OPERATOR_TOKEN", "SECOND_OWNER_PASSWORD"]
  },
  "listeners": ["HTTP"],
  "addresses": {
    "authorizationServer": "{listener.HTTP}",
    "resourceServer": "{listener.HTTP}",
    "health": "{as}/health"
  },
  "peers": { "needs": ["client", "declaration-host"] },
  "identities": {
    "owner": { "credential": "${OWNER_TOKEN}", "presentation": { "kind": "bearer" } },
    "secondOwner": { "signIn": "page", "login": "owner2@example.test", "secret": "${SECOND_OWNER_PASSWORD}" },
    "operator": { "credential": "${OPERATOR_TOKEN}", "presentation": { "kind": "bearer" } }
  },
  "clients": [
    { "name": "client", "type": "public", "registration": "route" },
    { "name": "client2", "type": "public", "registration": "metadata-document" }
  ],
  "ownerReadScope": { "connector_id": "{sourceAlias}" },
  "sourceAliases": { "example-notes": "notes" },
  "declare": { "convert": ["./to-manifest"] },
  "authorizationEntry": { "flow": "authorization-code", "pkce": true },
  "routes": {
    "clientRegister": {
      "method": "POST",
      "url": "{as}/register",
      "as": "none",
      "body": { "client_name": "{client.name}", "redirect_uris": ["{client.redirectUri}"] },
      "returns": { "clientId": "$.client_id" }
    },
    "declarationSubmit": { "method": "POST", "url": "{as}/admin/manifests", "as": "operator", "body": "{declaration}" },
    "ingest": { "method": "POST", "url": "{rs}/v1/ingest/{sourceAlias}/{stream}", "as": "owner", "body": "{records}" },
    "ownerGrants": { "method": "GET", "url": "{as}/v1/owner/grants", "as": "owner", "returns": { "grantIds": "$.data[*].id" } },
    "grantEnd": { "method": "POST", "url": "{as}/v1/owner/grants/{grantId}/end", "as": "owner" },
    "grantNarrow": {
      "method": "POST",
      "url": "{as}/v1/owner/grants/{grantId}/narrow",
      "as": "owner",
      "body": { "streams": "{decision.streams}" }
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
    { "task": "show", "match": "{request}/consent*", "commands": [["wait", "id", "consent-summary", 10]] },
    { "task": "approve", "match": "{request}/consent*", "commands": [["click", "id", "approve"]] },
    { "task": "deny", "match": "{request}/consent*", "commands": [["click", "id", "deny"]] },
    {
      "task": "narrow",
      "match": "{request}/consent*",
      "commands": [["click", "css", "input[name=stream][value='{decision.dropStream}']"], ["click", "id", "approve"]]
    },
    { "task": "history", "match": "{as}/owner/history*", "commands": [["wait", "id", "history-list", 10]] }
  ],
  "timings": {
    "startSeconds": 90,
    "lifetimes": { "accessToken": 30, "authorizationCode": 10, "pendingRequest": 20 }
  },
  "statements": { "dir": "statements" }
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
  "contract": "pdpp-conformance-controls/2",
  "kind": "declaration",
  "schemaVersion": 2,
  "coreRevision": "v0.1.0",
  "product": { "name": "example-client-app", "version": "0.9.2", "publisher": "Example Co" },
  "roles": ["client"],
  "items": {
    "confidential-clients": { "answer": true, "source": "https://docs.example.test/connect#clients" },
    "multi-grant-credentials": { "answer": false, "source": "https://docs.example.test/connect#one-grant" },
    "live-passthrough": { "answer": true, "source": "https://docs.example.test/connect#reads" }
  },
  "notOffered": [
    { "action": "app-driver.sync", "reason": "The app reads live on request and keeps no synced copy." }
  ],
  "client": {
    "requestedSelection": [{ "source": "example-notes", "streams": ["notes"] }],
    "source": "https://docs.example.test/connect#request"
  }
}
```

<!-- example: client/parameters -->
```json
{
  "contract": "pdpp-conformance-controls/2",
  "kind": "parameters",
  "schemaVersion": 2,
  "subject": {
    "id": "example-client-app",
    "pins": {
      "suite": "0000000000000000000000000000000000000001",
      "product": "2222222222222222222222222222222222222222",
      "components": { "database": "sha256:3333333333333333333333333333333333333333333333333333333333333333" }
    }
  },
  "instance": { "kind": "throwaway" },
  "launcher": {
    "command": ["node", "launch.mjs"],
    "verbs": ["prepare", "up", "down", "release"],
    "envNames": ["APP_TEST_SIGNIN_CODE", "APP_CLIENT_SECRET"]
  },
  "listeners": ["APP"],
  "addresses": { "app": "{listener.APP}", "health": "{app}/api/health" },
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
      "presentation": { "kind": "cookie", "name": "app_session" }
    }
  },
  "sourceAliases": { "example-notes": "notes" },
  "routes": {
    "signIn": {
      "method": "POST",
      "url": "{app}/api/auth/test-sign-in",
      "as": "none",
      "body": { "email": "{actor.login}", "code": "{actor.secret}" },
      "returns": { "session": "$.session" }
    },
    "appAuthorize": {
      "method": "POST",
      "url": "{app}/api/v1/connect/sessions",
      "as": "appUser",
      "body": { "issuer": "{issuer}", "source": "{sourceAlias}", "streams": "{streams}" },
      "returns": { "connectionId": "$.connection_id", "authorizeUrl": "$.authorize_url" }
    },
    "appRead": { "method": "GET", "url": "{app}/api/v1/connections/{connectionId}/records/{stream}", "as": "appUser" },
    "appDisconnect": { "method": "POST", "url": "{app}/api/v1/connections/{connectionId}/disconnect", "as": "appUser" },
    "appLifecycleQuery": { "method": "POST", "url": "{app}/api/v1/connections/{connectionId}/lifecycle-query", "as": "appUser" },
    "appLifecycleReport": { "method": "POST", "url": "{app}/api/v1/connections/{connectionId}/lifecycle-report", "as": "appUser" }
  },
  "pages": [
    { "task": "app-show", "match": "{app}/connections/*", "commands": [["wait", "css", "[data-records]", 10]] }
  ],
  "timings": { "startSeconds": 180 },
  "statements": { "dir": "statements" }
}
```

### 10.3 Collection runtime

<!-- example: runtime/declaration -->
```json
{
  "contract": "pdpp-conformance-controls/2",
  "kind": "declaration",
  "schemaVersion": 2,
  "coreRevision": "v0.1.0",
  "product": {
    "name": "example-connectors",
    "version": "2.1.0",
    "publisher": "Example Co",
    "repository": "https://git.example.test/example-connectors"
  },
  "roles": ["source-declaration", "declaration-publisher", "collection-runtime"],
  "notOffered": []
}
```

<!-- example: runtime/parameters -->
```json
{
  "contract": "pdpp-conformance-controls/2",
  "kind": "parameters",
  "schemaVersion": 2,
  "subject": {
    "id": "example-connectors",
    "pins": {
      "suite": "0000000000000000000000000000000000000001",
      "product": "4444444444444444444444444444444444444444"
    }
  },
  "instance": { "kind": "throwaway" },
  "launcher": { "command": ["./run-connector"], "verbs": ["prepare", "collect", "release"] },
  "peers": { "needs": ["upstream", "resource-server"] },
  "collect": {
    "runs": [
      { "name": "notes-basic", "declaration": "example-notes", "inputs": "fixtures/notes-basic" }
    ]
  },
  "subjects": [
    {
      "kind": "source-declaration",
      "name": "example-notes",
      "version": "1.0.0",
      "url": "https://registry.example.test/declarations/example-notes/1.0.0.json",
      "digest": "sha256:5555555555555555555555555555555555555555555555555555555555555555",
      "about": { "name": "example-connectors", "version": "2.1.0" },
      "origin": "published"
    }
  ],
  "statements": { "dir": "statements" }
}
```

### 10.4 Profile publisher

<!-- example: publisher/declaration -->
```json
{
  "contract": "pdpp-conformance-controls/2",
  "kind": "declaration",
  "schemaVersion": 2,
  "coreRevision": "v0.1.0",
  "product": { "name": "example-evidence-profile", "version": "1.0.0", "publisher": "Example Co" },
  "roles": ["profile-publisher"]
}
```

<!-- example: publisher/parameters -->
```json
{
  "contract": "pdpp-conformance-controls/2",
  "kind": "parameters",
  "schemaVersion": 2,
  "subject": {
    "id": "example-evidence-profile",
    "pins": {
      "suite": "0000000000000000000000000000000000000001",
      "product": "sha256:6666666666666666666666666666666666666666666666666666666666666666"
    }
  },
  "instance": { "kind": "none" },
  "procedures": [
    { "subject": "example-evidence-profile", "runtime": "node", "operations": ["attest", "verify"] }
  ],
  "subjects": [
    {
      "kind": "evidence-profile",
      "name": "example-evidence-profile",
      "version": "1.0.0",
      "url": "https://profiles.example.test/evidence/1.0.0/profile.mjs",
      "digest": "sha256:6666666666666666666666666666666666666666666666666666666666666666",
      "about": { "name": "example-evidence-profile", "version": "1.0.0" },
      "origin": "published",
      "inventory": "example-evidence-inventory"
    },
    {
      "kind": "feature-inventory",
      "name": "example-evidence-inventory",
      "version": "1.0.0",
      "url": "https://profiles.example.test/evidence/1.0.0/inventory.json",
      "digest": "sha256:7777777777777777777777777777777777777777777777777777777777777777",
      "about": { "name": "example-evidence-profile", "version": "1.0.0" },
      "origin": "published"
    }
  ],
  "statements": { "dir": "statements" }
}
```

### 10.5 Documents a kit cannot use to buy a pass

[`examples/adapter-2/negative/`](../examples/adapter-2/negative/README.md) holds one document per trick the review
found. Each names the finding it answers and its expected outcome: refused by the schema (`schema`), refused by an
intake cross-check (`intake`), accepted with the claim `incomplete`, or accepted but unable to gain a pass (`no-pass`).

## 11. Version 1 to version 2

| Version 1 input | Version 2 | Notes |
|---|---|---|
| `deployment` boot, reset, tear-down | launcher `up`, `down`; reset is a new state directory | the suite owns stop and crash |
| `clients` register {kind, authMethod, clientIdUrl} | `clients[]` {type, registration}; client products use `peers.registrations` | the `hosted` client kind is dropped: a hosted client is a client product |
| `clients` set-name-and-trust | route `clientTrust` | the display name is in the suite's registration body |
| `identities` arrange/observe-representative {owner, relationship, capacity, grantorAuthority} | `identities.grantor`, page task `approve-as-grantor` | capacity and authority are case values the suite supplies |
| `declare` publish, revise, read | route `declarationSubmit`, `declare.convert`; read is through Core | revise is a second submit |
| `declare` set-owner-eligibility | route `eligibility` | |
| `seed` create, edit, delete {item kind, id, content} | routes `ingest`, `ingestDelete` | edit is an ingest of a changed record |
| `seed` {collection success/failure/confirmation, completedAt} | `collect` slot | collection outcomes are observed from a runtime, not seeded |
| `owner-review` show, approve, deny, narrow | page tasks | the review route is dropped (R6, Q2) |
| `owner-review` set-expiry, set-language, elect-identifier, uiLocales | page tasks `set-expiry`, `set-language`, `elect-identifier`; `uiLocales` is a request parameter the suite sends | |
| `owner-review` grantors, jointGrantors | `identities.grantor` and `secondOwner`, page task `approve-as-grantor` | |
| `lifecycle` end, withdraw, narrow, record-erasure, disable-token | routes `grantEnd`, `streamWithdraw`, `grantNarrow`, `grantErase`, `tokenDisable`, or page tasks `end`, `erase` | |
| `lifecycle` {cause owner/security, scope grant/whole-client/server} | routes `securityEnd`, `clientEnd`, `decommission` | |
| `lifecycle` show-ending {election advance/immediate} | page task `show-ending` | the election is a case value |
| `clock` advance | launcher `clock --advance` | |
| `clock` declare-test-lifetimes | `timings.lifetimes`, `up --lifetimes` | |
| `restart` stop, restart | SIGTERM, SIGKILL and `up`, done by the suite | D2 |
| `restart` backup, restoreFrom, terminalEvent | the suite copies `PDPP_STATE_DIR` | stale-replica and history-loss restore paths are dropped: no state-directory form reproduces them (section 12) |
| `peers` bind {kind, address} | `peers.needs`; addresses arrive as `PDPP_PEER_<KIND>_URL` | the kit no longer supplies peer addresses |
| `peers` {redirects, destinationAddress} | `peers.registrations[].redirectUris` on `{app}`; the destination is the suite's `downstream-holder` peer | |
| `app-driver` authorize, read, sync, disconnect | `app*` routes or command actions | |
| `app-driver` refresh, redeliver | refresh is observed in the peer log; redeliver is `appRecover` | |
| `app-driver` {downstreamHolders, restoredBackup, clockRollbackSeconds} | suite peers, suite restore, `clock --set-back` | |

## 12. Settled, open and residual

Settled: Q1 by section 6.3; Q2 by section 4.6; Q4 by section 7.1; Q5 by section 9.3; Q6 by H4 (pins and date, no time
expiry; D7 withdrawn); Q7 by R2.

Open:

- Q3: whether a hosted run can ever be reproduced well enough to be Registered (D6).
- The required-actions table (section 3.3) is a draft; it must be generated from the selection expressions.
- Stale-replica and history-loss restore paths have no form here. Their records need a statement-list entry or a decision
  to drop them.
- Held-data and display passes now need `app-show` captures or the peer log; cases that read `appRead` today must move.
- The five removed capability flags must become suite observations.
- The suite's reference client has an `env` verb and an `up` that returns; it must move to a foreground `up` and
  `$PDPP_ENV_FILE`.
- How an assessment document binds each record to an observation belongs to the assessment reader (next package); the
  contract only carries the document as a subject.

Residual trust: the launcher and driver are kit code inside the pinned subject. Section 3 makes their output decide
nothing, but a launcher can still start a product configured differently from production. The pins make that
attributable; they do not prevent it.

## 13. Versioning

Both files carry `schemaVersion: 2` and the contract id. A suite release may add a slot, action, route, task, case value
or item only with a new contract minor version; it never changes the meaning of an existing name.
