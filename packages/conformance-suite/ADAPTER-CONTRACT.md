# PDPP conformance adapter contract (thin kit)

Status: superseded. The contract is [docs/adapter-contract.md](docs/adapter-contract.md)
(`pdpp-conformance-controls/3`); this page is kept for the provenance rule's history, which code still cites. It was the
proposal for `pdpp-conformance-controls/2`. It completes [controls v1](src/controls/v1.ts) and its
[member mapping](src/controls/adapter-mapping-v1.ts). It changes no case yet. The provenance refusal in section 5 is
code (`kitSuppliedPassRefusal` in [src/report/result.ts](src/report/result.ts),
[test](test/kit-supplied-pass-refused-1212.test.ts)); the rest is the target the migration in
[ADAPTER-MIGRATION.md](ADAPTER-MIGRATION.md) moves to.

## 1. The rule in one paragraph

A product's kit holds only what the product's team must supply: answers, config, the launcher for a throwaway
instance, the on-screen script, signed statements and the expected-results file. The suite does everything else: it
sends every request, drives every browser page, captures every response, normalises, compares and decides. A value
that reaches the suite from kit code never decides a pass.

Leaders copied. The OpenID Foundation conformance suite takes one configuration JSON (`server.discoveryUrl`, `client`,
`resource`) and a `browser` task script of `text`/`click`/`wait` commands that drive the implementer's login and
consent pages; any page the script does not match is queued for the tester. Inferno (ONC) declares typed inputs per
suite version, skips a test whose input is nil ("Input 'X' is nil, skipping test"), and records manual attestations
as tests. Kubernetes conformance takes a kubeconfig and `PRODUCT.yaml`, and a certified run may not skip a test.
Matrix Complement takes an image with a nine-item contract (ports, health, storage, a registration secret) and builds
each test's users and rooms through the product's ordinary client API. Source: divan entry
`pdpp-conformance/conformance-suites-give-implementers-a-closed-driver-interface-and-flat-per-test.md`.

## 2. What a kit may contain

Six categories, each one file or one directory. Nothing else is read by the suite. A kit has no TypeScript.

| Category | File | Shape | Leader |
| --- | --- | --- | --- |
| Answers | `answers.json` | One object keyed by suite item id (`capability:*`, `limit:*`, `detected-restore-paths`, `security-ending`, `http-facts`, `installed-profiles`, `features-not-offered`, `lifetimes`). Each value is typed by the suite's published schema for that suite version. | Inferno typed inputs; OpenID plan variants |
| Config | `target.json` | `discoveryUrl` per role (AS, RS); `clients[]` registered at boot; credential references as env names only (`{"env": "OWNER_TOKEN"}`); `routes{}`: one request template per non-Core owner or operator action the suite must perform (section 3.2); `entry`: the URL where an owner starts consent. | OpenID config JSON |
| Launcher | `launch` (any executable) + `README.md` | Verbs `up`, `down`, `reset`, `restart`, `backup`, `restore`, `env`. Each prints one JSON object on stdout (section 3.1). | Complement image contract; Kubernetes kubeconfig |
| On-screen script | `owner-review.browser.json` (and `app.browser.json` for a client) | OpenID `browser` shape: a list of `{ "match": <URL pattern>, "tasks": [{ "task": <name>, "commands": [[<text|click|select|wait>, <id|name|css|xpath>, <selector>, <value?>]] }] }`. Named tasks: `show`, `approve`, `deny`, `narrow`, `set-expiry`, `set-language`, `elect-identifier`, `end`, `erase`, `recover`. | OpenID BrowserControl |
| Signed statements | `statements/*.json` | One statement per file, each naming the rule ids it answers, signed (Ed25519) by the party; screened by the suite (`src/report/attestation.ts`, `admissions.ts`). | Jakarta TCK attestation; OpenID signed certification PDF |
| Expected results | `expected.json` | Per rule id: expected verdict and reason code. The run diff is unexpected results only. | OpenID `expected-failures` file; WPT `.ini` expectations |

The suite publishes one JSON Schema per category file and validates each before a run. An invalid file is Not run
naming the file, never an adapter error inside a case.

## 3. Controls a kit may bind

Controls v1 lists eleven operations. Version 2 keeps the operations, their request inputs and their named optional
inputs (README "Named optional inputs") unchanged. It changes how an operation is bound: a binding no longer is a
function that returns an observation (`ControlBindingV1.kind: "binding"`). It is one of four declarative forms the
suite executes and captures itself.

| Form | Executed by | What the suite records | Provenance of the record |
| --- | --- | --- | --- |
| Launcher verb | suite runs `launch <verb> <flags>` | the JSON the launcher printed | `kit-supplied` |
| Route template | suite sends the HTTP request from `target.json.routes` | the full exchange | `product-capture` |
| Browser task | suite's headless browser runs the named task of the script | HTML, image, every request the page made | `product-capture` |
| Tester step | a person, prompted with the operation's `testerStep` text | what the person attests, as a statement row | statement (never a pass, section 6) |

Reason for the change (copies OpenID and Complement): in both, the implementer supplies where to go and what to
click, and the suite makes the requests. A function binding lets the kit compute the observation, which is exactly the
fault the 12-11 audit found (section 5.3).

Exact signatures. Requests and observations keep the v1 types (`ControlRequestsV1[K]`, `ControlObservationsV1[K]` in
`src/controls/v1.ts`); only the binding changes. The suite builds each observation from what it captured:

```ts
type LauncherVerb = "up" | "down" | "reset" | "restart" | "backup" | "restore" | "env";
type RouteName = "ownerToken" | "connections" | "ingest" | "completion" | "declarationSubmit" | "declarationRead"
  | "ownerGrants" | "grantsAffected" | "grantEnd" | "grantNarrow" | "grantErase" | "decommission" | "history"
  | "pendingActions" | "clientRegister" | "clientTrust" | "eligibility";
type BrowserTask = "show" | "approve" | "deny" | "narrow" | "set-expiry" | "set-language" | "elect-identifier"
  | "end" | "erase" | "recover";

export type ControlBindingV2 = {
  readonly [K in ControlNameV1]?: readonly (
    | { readonly kind: "launcher"; readonly verb: LauncherVerb }
    | { readonly kind: "route"; readonly route: RouteName }
    | { readonly kind: "browser"; readonly task: BrowserTask }
    | { readonly kind: "tester-step"; readonly instructions: string }
  )[];
};
```

A kit never writes this object: the suite derives it from the six files (a verb the launcher answers, a route present in
`target.json.routes`, a task present in the script). `missingControlsV1` keeps its meaning: an operation with no form
is Not run naming it.

### 3.1 Launcher verbs

| Operation (v1) | Verb | Flags | Prints |
| --- | --- | --- | --- |
| `deployment` boot | `up` | `--state <dir>` `--fixtures <dir>` (suite-built synthetic records, declarations, owners) `--owner <primary\|second>` `--lifetimes <file>` `--peer <kind>=<url>` | `ControlObservationsV1.deployment` plus `env` (base URLs, the credential env names the routes use), `servingInstance` |
| `deployment` reset / tear-down | `reset`, `down` | `--state <dir>` | `{ "state": "reset" \| "stopped" }` |
| `restart` | `restart` | `--state <dir>` `--hard` (SIGKILL, no shutdown) | `ControlObservationsV1.restart` |
| `restart` with `restoreFrom` | `backup`, then `restore` | `restore --from backup\|stale-replica\|history-loss\|database-only --backup <ref>` | `{ "restored": <ref>, "path": <name> }` |
| `clock` `declare-test-lifetimes` | (none) | the lifetimes go to `answers.json.lifetimes` and to `up --lifetimes` | |
| `peers` `bind` | `up --peer` | suite-run peers' addresses | `{ "bound": true }` |

Seeding, owner identities and declarations reach a throwaway instance at boot through `--fixtures`: the suite builds
the synthetic data (as Inferno ships simulated systems with synthetic data, and Complement builds blueprints), the
launcher loads it through the product's ordinary producer path, and the suite reads the result back through the
product's own routes. Mid-case changes use route templates (3.2).

`clock` `advance` stays in the contract for arrangement only (a case may need an expired token to test refusal). It
never decides a timing duty: PROMOTION-CHECKS P7. No leader moves the product's clock; this is a departure (section 9).

### 3.2 Route templates

Core names the resource server's routes (`/v1/streams...`, Core 2067-2341) and fixes discovery (RFC 8414 AS metadata;
RFC 9728 `/.well-known/oauth-protected-resource`, Core 2034). The suite reaches every Core route itself, and reads
every AS endpoint (`authorization_endpoint`, `token_endpoint`, `introspection_endpoint`, `revocation_endpoint`,
`pushed_authorization_request_endpoint`, `pdpp_grant_lifecycle_endpoint`) from metadata. A kit never names a Core
route.

Owner and operator actions Core does not name are route templates in `target.json.routes`:

```json
{
  "ownerToken": { "method": "POST", "path": "/pdpp/v1/owner/token", "auth": { "env": "OWNER_KEY" },
                  "body": { "source_id": "{source}", "instance_id": "{instance}" }, "returns": { "token": "$.access_token" } },
  "connections": { "method": "PUT", "path": "/pdpp/connections/{connection}", "auth": { "env": "OWNER_KEY" } },
  "declarationSubmit": { "method": "POST", "path": "/pdpp/declarations", "auth": { "env": "OPERATOR_TOKEN" }, "body": "{declaration}" }
}
```

Placeholders (`{source}`) are filled by the suite from its own fixture. `returns` is a JSONPath into the captured
response; the suite extracts, the kit never does. Route names the suite understands: `ownerToken`, `connections`,
`ingest`, `completion`, `declarationSubmit`, `declarationRead`, `ownerGrants`, `grantsAffected`, `grantEnd`,
`grantNarrow`, `grantErase`, `decommission`, `history`, `pendingActions`, `clientRegister`, `clientTrust`,
`eligibility`. A route the product lacks is omitted; every case that needs it is Not run naming `route:<name>`.

### 3.3 Operation by operation

| Operation | v2 binding forms | Change from v1 and reason |
| --- | --- | --- |
| `deployment` | launcher `up`/`reset`/`down` | Function binding removed (Complement: the harness owns the container lifecycle). |
| `clients` | route `clientRegister`/`clientTrust`; or `target.json.clients` registered at `up` | Same inputs; OpenID asks for manually registered clients in config. |
| `identities` | launcher `up --owner`; route `ownerToken` | `observe-representative` reads the subject from the captured introspection or token response. |
| `declare` | launcher `up --fixtures`; route `declarationSubmit`/`declarationRead`/`eligibility` | The suite builds every declaration (it already does: `src/harness/selection-fixture.ts`). |
| `seed` | launcher `up --fixtures`; route `ingest`/`completion` | Complement: per-test state through the product's ordinary API. |
| `owner-review` | browser tasks; route templates for a product review API | OpenID BrowserControl. The suite captures HTML and image; the kit captures nothing. |
| `lifecycle` | route `grantEnd`/`grantNarrow`/`grantErase`/`decommission`; browser tasks `end`/`erase`/`recover` | Ending views are captured pages or responses, never kit projections. |
| `clock` | `answers.json.lifetimes`; launcher `up --lifetimes`; `advance` arrangement-only | Departure, see section 9. |
| `restart` | launcher `restart`/`backup`/`restore` | Same named inputs (`restoreFrom`, `terminalEvent`). |
| `peers` | launcher `up --peer`; the peers are the suite's | OpenID RP testing: the suite runs the other party and exports its address. |
| `app-driver` (client) | `app.browser.json` tasks | OpenID; WPT testdriver's closed command list. |

Removed from v1: `ControlBindingV1` `kind: "binding"` for deciding observations, and `LEGACY_CONTROL_INVOKERS_V1`
(`src/controls/perform.ts`). During migration both stay, and every value they return is tagged `kit-supplied`
(section 5.2). Added: no new operation.

### 3.4 Controls v1 today: which observations could decide, and what each becomes

`performControl` returns whatever the binding's code returned (`src/controls/perform.ts`, the `declared` and case
binding branches): no product response has to be captured. From this change every `observed` outcome carries
`origin: "kit-supplied"` (code, same file), and any evidence row built from it must carry that tag, which the result
builder refuses as deciding evidence. The rule at this point: a binding may make the product act (start, restart,
restore, seed through the producer path, drive the app); a value that decides a result comes from an exchange the
suite captured with the product; a binding's returned observation is a go signal at most.

Seven call sites use `performControl` at `9d66d51a43`, and each uses the observation only as a go signal; the deciding
evidence is a later product read:

| Call site | Operation | What the observation gates | What decides |
| --- | --- | --- | --- |
| `src/tests/lifecycle-case.ts:157` | `restart` | `state === "ready"`; the case's own fallback binding returns `{ state: "ready", persistedState: true }` after `restoreMain` | later history reads through `LifecycleFixture` members (kit-supplied today; section 5.3, B11) |
| `src/tests/owner-lifecycle-durability.ts:79`, `owner-lifecycle-restore.ts:169`, `:495` | `restart` | `state === "ready"` | same |
| `src/tests/field-refusal.ts:381` | `declare` revise | the binding returned | the product's stream metadata, read by the case (`readCurrentSchema`) |
| `src/tests/authorization-family-admission.ts:1085` | `declare` set-owner-eligibility | the binding returned | the product's answers to the requests the case sent |
| `src/tests/peer-as-reads.ts:40` | `peers` bind | `bound` | requests arriving at the suite's peer and the RS answers |

The other operations are reached today through legacy `TargetAdapter` and fixture members, not through
`performControl`. Their v1 observation fields are shaped like deciding evidence, and in v2 the suite produces each from
its own capture; the kit's value is never read for it:

| v1 observation field | Could decide today if a case read it | v2: produced by the suite from |
| --- | --- | --- |
| `deployment` `identity`, `roles`, `topology`, `components` | role and topology conditions | the product's discovery documents (RFC 8414, RFC 9728) and the role manifest; launcher output is context only |
| `deployment` `state`, `restart` `state`, `persistedState` | "back in service", "state kept" | a suite read of discovery and of a record or grant created before the restart |
| `clients` `registered`, `method` | client registration duties | the captured registration response or the AS's answer to the client's first request |
| `identities` `assignedSubject` | subject and pairwise duties | the captured token or introspection response |
| `declare` `observedDeclaration`, `eligibility` | declaration and eligibility duties | the captured `declarationRead` response or Core stream metadata; eligibility from the product's answer to a request |
| `seed` `state`, `receipt` | record presence, collection receipts | the captured ingest or completion response and a Core read-back |
| `owner-review` `html`, `image`, `receipt` | every owner-facing wording duty | the suite's page driver capture of the page (HTML, image, requests) |
| `lifecycle` `changed`, `endingView`, `receipt` | ending, erasure and receipt duties | the captured route response or page; then a Core read-back of the token or grant |
| `clock` `effectiveTime`, `lifetimes` | timing duties | nothing: lifetimes are answers and real time is measured by the suite (P7) |
| `peers` `bound` | peer reachability | requests the suite's peer received |
| `app-driver` `displayed`, `stored` | client display and custody duties | the suite's browser capture of the app and the client's requests to the suite's fixture AS and RS |

## 4. What the suite owns

Everything not in section 2: the request builders (OAuth, PKCE, PAR, introspection, revocation), the Core route reads,
the recording proxy and its holds, the page driver and the reading of captured pages, the peers (declaration host,
document host, logo host, issuer), fixture construction, every comparison and normalisation, the result builder, the
statement screen, the run CLI (fetch pin, slots, compare), subject pins, and the review records keyed by captured-text
digest (independent readings are the programme's input, not the kit's).

`adapter-mapping-v1.ts` maps only `TargetAdapter`'s top-level members. The nested members are where most kit logic
lives and the v1 table does not reach them: `LifecycleFixture` has 67 members; the authorization, resources and tokens family
contexts have about 51, 62 and 28 (counted as member declarations). Mapping them is block B11 of the migration. Their dispositions, by the
rule of section 3:

| `LifecycleFixture` members | Becomes |
| --- | --- |
| `close`, `restartAfterCrash`, `restartFromDurableHistory`, `captureMain`, `restoreMain`, `wholeStore`, `servingInstance`, `readRestoreHistory`, `restoreAuthoritativeHistory`, `reestablishHistory` | launcher verbs (`down`, `restart --hard`, `backup`/`restore`) |
| `lifetimes`, `detectedRestorePaths`, `processingProfile`, `metadataUrl`, `healthUrl`, `registeredRedirectUri` | answers or config |
| `advanceTo`, `rsClock`, `systemClock` | clock: arrangement only (P7) |
| `issue`, `issueAttempt`, `issuePackage`, `packageRequestReply`, `authorizeDetails`, `exchangeRefresh`, `exchanges`, `introspect`, `introspectionProbe`, `read`, `readAsRecipient`, `readObservation`, `readPackageChild`, `revokeToken`, `revocationUrl`, `recover`, `ordinaryDetail`, `stageIssuance`, `stageSingleUseCode`, `stageAuthorizationCode`, `wireTrace` | suite: Core exchanges from metadata, plus browser tasks for consent |
| `ownerEnd`, `ownerErase`, `ownerNarrow`, `ownerReview`, `securityRevoke`, `disableToken`, `compactLifecycleHistory`, `erasureEvidence`, `recoveryProbe`, `narrowingFixture` | lifecycle / owner-review: route templates or browser tasks, captured by the suite |
| `holdIntrospectionDecision`, `holdLifecycleRequest` | suite recording proxy (`hold`, `release`); black-box |
| `crashAfterRetainingRevocation`, `restartAfterRevocationCrash`, `failNextChildWrite`, `observeChildWriteInterruption`, `failNextPendingActionWrite`, `observePendingActionWriteFailure`, `failNextTerminalEvidenceWrite`, `freezeLifecycleReplica`, `loseHistory`, `historyStorageDevices`, `openPersistedAuthorization`, `upgradeFamilies`, `issueLegacyFamily` | dropped: white-box. The duty becomes a signed statement or Not run (P5). `loseHistory` survives only as `restore --from history-loss` when the product documents that operator action. |
| `proseReadings` | programme review input |
| `controls` | this contract |

## 5. Provenance

### 5.1 The rule

Every evidence row the suite records carries `origin`:

- `product-capture`: the suite sent the request (or drove the page) and recorded the product's answer.
- `kit-supplied`: kit code returned it: a launcher's stdout, a legacy function binding, a `TargetAdapter` member, a
  family or lifecycle fixture member.

A pass whose deciding evidence includes a `kit-supplied` row is refused. Deciding rows are the rows not marked
`appended`. A kit row may stand beside a pass only as an appended row (context such as "the launcher reported the
deployment ready"). The result builder enforces this: `vetPlannedOutcome` calls `kitSuppliedPassRefusal` and turns the
pass into Error `suite-error` with the text "Pass refused for <case>: its deciding evidence was supplied by the kit
(<sources>), not captured from the product's response." It is a suite error because the case, not the product,
chose the wrong evidence; the error blocks the claim.

A fail is not refused: a kit gains nothing by making its own product fail, and a false fail is visible to the team
that owns the kit. An untagged row is not refused by the builder (every row is untagged until 5.2 lands); promotion
check P1 refuses a promoted test with an untagged deciding row.

### 5.2 Who sets the tag

Done in this change: `performControl` tags every `observed` outcome `kit-supplied` (section 3.4), and the result
builder refuses a pass with a `kit-supplied` deciding row (5.1). The rest is specification.

The tag must be set where a value crosses the boundary, never by the case author. Two constructors in the harness,
and no other way to build a row:

1. The per-case exchange recorder (`src/harness/case-exchanges.ts`) and the page driver create `product-capture`
   rows; each row carries the recorded exchange's `bodySha256` so P1 can join it to the wire record.
2. `performControl` (`src/controls/perform.ts`) for `binding` and `legacy` outcomes, the launcher runner, and the
   `TargetAdapter` proxy that wraps every adapter and fixture member create `kit-supplied` rows: the proxy records each
   member call (name, arguments digest, returned value digest) in the control-call trail
   (`src/harness/control-calls.ts`) and any evidence row built from a returned value is `kit-supplied`.

The remaining work touches the recorder, `control-calls.ts`, `plan.ts` (`capturedEvidence`) and every family's
evidence builder, so it is written here as a specification, not done in this change.

### 5.3 The audited cases

The 12-11 audit (`lead/target-supplied-21.tsv`, 29 rows by 12-12) listed passes resting on target-supplied data. 19
rest on a value a kit member returned and are refused by 5.1 once 5.2 tags that member; the unit test feeds each as a
pass with that member's row tagged `kit-supplied` and expects the refusal. 10 rest on product captures with an arm or
a sample missing; the provenance rule does not refuse them, and the audit's "target-supplied" label for them is
overturned; P2 or P3 refuses them.

| Rule | Case | Control it leaned on | Refused by | What the suite must capture instead |
| --- | --- | --- | --- | --- |
| AS-46b | AS-46/P9-decommission-shows-undelivered-erasure | `lifecycleDeployment.open.ownerReview` rows (stages, choices, `deliveryWarning`) | 5.1 | The decommission page via browser task `end` (HTML, image) and the `decommission` route response; the suite reads offered and recorded stages and the warning text from the capture. |
| AS-56c | AS-56a/authorization-family-independent-recipient-disclosure | adapter-labelled independent-recipient restriction rows | 5.1 | The final review page capture; the suite extracts the restriction text and keys the independent reading by its digest. |
| D4-4 | AS-44g/token-family-history-unavailable-owner-requests | `ownerReview` stages | 5.1 | The product's `pendingActions` route response (or the owner page capture) listing each grant as pending. |
| S10-revocation-17 | (record case) | `lifecycleDeployment.observationFor` snapshot, `declaredBuild` | 5.1 | The product's own history read (`history` route) before and after the retry; if order inside the product is not observable, the duty is a statement (P5). |
| S12-extensions-2 | (record case) | target-supplied core-only inventory | 5.1 | A suite probe of each optional capability on the wire (one request per optional route or parameter) against what metadata omits. |
| 4.3-5 | 4.3-5/owner-review-explains-envelope-identity-outside-fields | `disclosure.identifiesRecord` / `explainsIdentifierRemainsWhenFieldWithheld` booleans | 5.1 | The pre-approval page capture; the suite finds the record identifier and the explanation in the captured text, with an independent reading for the explanation. |
| AS-41a | 7.15-9b/owner-ending-requires-per-grant-choices | `ownerHistory.endingSurfaces` inventory | 5.1 | A probe of every ending route in `target.json.routes` and every ending task in the browser script; completeness of that list is a signed statement bound to AS-41a (P4). |
| P1-2 | 7.15-9b/owner-ending-requires-per-grant-choices | adapter-declared programmatic ending surfaces | 5.1 | Same probe, each surface on fresh grants the suite arranged for it. |
| P3-1 | P3-1/authorization-family-prefinal-narrowing-disposition-effects | `family.narrowing` text, `reviewNarrowingDisclosure` boolean | 5.1 | The narrowing page capture; the suite's own `narrowingEffectStated` check over captured text. |
| D4-7 | AS-44a/token-family-restored-history-fails-closed | `failNextTerminalEvidenceWrite` + `ownerErase` `acknowledged` | 5.1 | Not capturable without a fault hook: statement (P5), or Not run naming the fault. The refusal status of the erase request, if any, is a capture. |
| 7.18-24 | AS-43/owner-delete-displays-scope-delivery-and-outage-terms | `lifecycleDeployment.open.erasureEvidence` normalised fields | 5.1 | The owner delete page capture and an independent reading of its wording keyed by digest. |
| 7.18-25 | same | same | 5.1 | Same capture; delivery and attempt terms read from it. |
| 7.18-26 | same | same | 5.1 | Same capture; the bound rendered in it, not a projected absence. |
| 7.22-6 | AS-47/recovery-review-shows-each-grants-facts | `lifecycleDeployment.open.recoveryProbe` rows | 5.1 | The recovery review page via browser task `recover`. |
| 7.23-29 | AS-44/D4-history-loss-pends-owner-action-and-fails-closed | owner review projection | 5.1 | The owner page or `pendingActions` response after `restore --from history-loss`. |
| 7-1379-5 | AS-3a/authorization-family-complete-grant-and-protected-delivery | `family.client` display members | 5.1 | The rendered requester display on the review page, each retained member. |
| S10-revocation-15 | P4-3/token-family-receipt-time-view | `family.observeOwnerReceiptView` | 5.1 | The owner receipt view response or page, plus the reported-time positive control (P2). |
| S10-token-security-5 | S10-token-security-5/separated-delayed-answers-expire-before-use | target-captured local-validation fields | 5.1 | The RS response to a read made by the suite after the deadline, through the recording proxy's hold. |
| S11-data-minimization-2 | S11-data-minimization-2/authorization-family-requested-streams-and-fields-displayed | `review.shown` projection | 5.1 | The captured review HTML; the suite finds each stream and field in it. |
| 8.L2236a | (record case) | `family.fixture.ownerQuery`; second-subject leg waived | P2 | A second real subject (`up --owner second`) and the product's refusal of a cross-subject read. |
| RS-11b | RS-11b/both-contracts-bind-continuations-and-enforce-grant-and-profile | `openContractChange` absent changes the path | P2 | The suite's own 0.2 request on Core routes and the `invalid_cursor` answer; without it the arm is Not run, not skipped. |
| AS-57a | AS-57a/authorization-family-matched-private-selection-variants | suite mask derived from control repeats | P2 | Raw captured bodies compared with a mask the suite fixes per field, not one derived from the run. |
| D2-3 | AS-39/D2-expired-token-and-indistinguishable-grant-errors | lifecycle fixtures; bodies only | P2 | Headers compared with the bodies. |
| AS-29d | AS-29a/authorization-family-pairwise-identifiers | `family.controls` (no election control) | P2 | The owner's election via browser task `elect-identifier` and the approval artifact binding identifier and client. |
| 8.12-27 | RS-21b/session-order-expansion-and-opaque-tokens | `family.fixture.cast` (one client fixture) | P3 | One refusal per token kind the rule names. |
| 6.11-9 | AS-30a/authorization-family-field-and-time-minima | (none named) | P3 | Each alternative minimum source varied. |
| 7.15-5 | AS-46/P9-decommission-distinguishes-four-disposition-stages | fixture's known grants | P3 | Every grant the owner holds, enumerated from the product's grant list. |
| RS-33a | RS-33a/list-order-follows-the-frozen-sort-field | (none named) | P3 | A fixture whose date order and key order differ (the `withContrast` guard). |
| RS-32a | RS-32a/existing-and-invented-names-refused-alike | (none named) | P2 | The same request before and after the name leaves the schema. |

### 5.4 Why it cannot recur

1. A kit has no code that returns values (section 2), so after migration the only `kit-supplied` rows are launcher
   output and statements, which never decide a pass.
2. During migration, every legacy member is wrapped by the tagging proxy (5.2), and the result builder refuses a pass
   on its value (5.1, enforced in code now).
3. Promotion refuses a test whose deciding rows are untagged or lack a product capture (P1), so an untagged legacy path
   cannot be promoted.

## 6. A product with no throwaway instance (hosted products)

This contract adopts `HOSTED-PRODUCT-PATH.md` (branch `after/hosted-path-1212`, `f0834681`) as the path for a product
that cannot give the suite a throwaway instance: its two instance kinds (`staging`, `production-test-tenant`), its
no-real-data rule and synthetic-namespace statement, its per-control routes, its proposed marks and its tiers. Where
that document and this section disagree, this section governs; the five amendments below fix the P1 findings of its
review (`after-vana/results/av-review-hosted-muse-1212.md`). One contract then governs both paths: the kit's six
categories and the provenance rule are the same, and only the launcher verbs a product can offer differ.

What the leaders do. OpenID tests a running deployment: it has no reset, restart or clock control, the implementer
registers clients by hand and uses a unique alias per plan, and pages the script cannot drive are queued for the tester
(the "blue box" instructions). Kubernetes tests the real cluster: disruptive tests are skipped outside
`certified-conformance` mode, and a certified run may not skip any test. Inferno has the tester act by hand (revoke a
token) and then checks the result automatically, behind a wait modal with a 300 s default.

### 6.1 Amendments to HOSTED-PRODUCT-PATH.md

**H1. A binding is not observed evidence** (replaces its section 4 "Binding ... is observed evidence. It works
today"). A binding's return is `kit-supplied` (section 3.4, code). A binding or a tester step may make the hosted
product act; the pass rests on what the suite then captures. "Works today" is true only for `restart`, `declare` and
`peers`, the three operations wired through `performControl` (section 3.4); every other row works today, if at all,
through legacy `TargetAdapter` members, which are `kit-supplied` too.

**H2. Every control has a mandatory suite read-back** (fixes the rows where a pass could rest on applicant-supplied
material). After the binding or the awaited tester step, the suite reads the product itself, and only that read can
decide:

| Control | Mandatory read-back by the suite | Without it |
| --- | --- | --- |
| `deployment` | discovery documents (RFC 8414, RFC 9728) of the named endpoint, captured raw; the role manifest is reviewed, not trusted | role and topology conditions Not run |
| `clients` | the AS's answer to the client's first authorization request | Not run naming `clients` |
| `identities` | the token or introspection response naming the subject | Not run naming `identities` |
| `declare` | `declarationRead` route or Core stream metadata | Not run naming `declare` |
| `seed` | Core record read of the seeded ids | Not run naming `seed` |
| `owner-review` | the suite's own page capture (page driver or the tester's browser proxied through the suite's recording proxy); a screenshot the applicant uploads is a review row (P6), never a pass | Not run naming `owner-review` |
| `lifecycle` | the captured route response, then a Core read of the token or grant | Not run naming `lifecycle` |
| `restart` | discovery, then a read of a record or grant created before the restart | Not run naming `restart` |
| `clock` | none: real time measured by the suite | see H3 |
| `peers` | requests arriving at the suite's peer | Not run naming `peers` |
| `app-driver` | the client's requests to the suite's fixture AS and RS, and the suite's capture of the app | Not run naming `app-driver` |

**H3. A lifetime too long to wait for is Not run, not attested** (replaces its clock row). A statement "never covers a
required executable observation" (`src/report/attestation.ts`, lines 5-8), and a real-lifetime case returns Not run
when the lifetime is not short enough. Such a record is Not run naming `lifetimes.<name>` (`src/tests/real-lifetime.ts`, line 48), and blocks Registered (admissions
item 6a), unless the catalogue already gives that rule a statement slot.

**H4. Environment marks are enforced, so Tier 1 is not "no change"** (replaces its section 5 Tier 1 claim). The
environment kind, tenant id and build are required report fields, and admissions checks them: present; consistent with
the captured discovery documents (the endpoint tested is the endpoint named); `staging` never registered under a
production label. This is a report and admissions change even if the Governance text is untouched; it is not built.
The per-control mode (`binding`, `awaited-tester-step`, `not-run`) needs tester steps logged in the control-call trail,
which they are not today (`src/harness/control-calls.ts` logs bindings only).

**H5. Awaited tester step, specified** (fixes the underspecified step the review flagged with H2). The suite pauses
with the step's text, a single-use go signal bound to case id and pending request id, and a timeout (Inferno's
300 s default); on the signal it performs H2's read-back. A timeout is Not run naming the operation. The person's
confirmation is never evidence.

Also adopted from the review: the departures D1, D2, D4, D5 and D7 of that document follow a leader and depart only
from a current PDPP rule, and are relabelled so; D3 (restart in an applicant-run suite) stays a departure, with
Kubernetes' disruptive tests as the nearest leader. Its pre-run tenant check must cover grants, clients and
declarations as well as records.

### 6.2 What changes for the kit

1. Answers, config, script, statements and expected results are the same files. The launcher offers fewer verbs; each
   missing verb is a tester step under H5 or Not run.
2. `reset` is a fresh tenant per run where the product can create one; otherwise every case that needs a clean store
   is Not run naming `reset`.
3. Fault and internal-state duties are signed statements bound to their rule ids (P4, P5), shown as attested.
4. A hosted report with any required record Not run gets no register status (admissions item 6a; Kubernetes: no skips
   in a certified run). It can be published as a report with those records Not run.

### 6.3 Open item: reproduction of a hosted run

Not solved here. Admissions checks that a submission is consistent, not that a run happened:
`reproducedReportSha256` is digest equality of submitted bytes and `reproductionVerified` an intake flag
(`src/report/admissions.ts`, lines 549-557), and subject pins are supplied values compared with other supplied values
(`src/report/subject.ts`, lines 141-168), so `matches-supplied-production` can be produced by supplying the same digests
twice, and a fabricated evidence pack from a conformance-only build passes every named check. Candidate mitigations,
none decided: a maintainer-issued run nonce bound into the evidence; the suite capturing the endpoint's discovery and
version responses raw, binding endpoint and build to the run; a freshness window and re-registration on material
change. Until one lands, Registered for a hosted run rests on the applicant's honesty, and the register should say so.

## 7. Versioning

The contract id becomes `pdpp-conformance-controls/2` when 5.2 lands. The suite publishes the six schemas with each
release; a kit names the suite commit it targets (`suite.env`), as OpenID plans name the suite version and Kubernetes
runs name the release.

## 8. Not decided here

- The exact JSON Schemas of the six files (block B1 of the migration writes them).
- Whether a product review API (non-browser) may be scripted by route templates only, or must also pass the browser
  path when a browser path exists.

## 9. Departures (no leader does this)

| Choice | Why PDPP needs it |
| --- | --- |
| `clock` `advance` kept for arrangement | Some refusals need an expired token within a run. No leader moves the product clock; PDPP forbids it from deciding (P7). |
| `restart` with `restoreFrom` paths | Core 1814-1828 binds restore duties to declared detected paths. No leader restores product state. |
| Provenance tag and refusal on every evidence row | Leaders keep the product side to config and never receive values from it, so they need no tag. PDPP has a legacy adapter that returns values, so it needs the tag until the adapter is gone. |
| Route templates for non-Core owner actions | OpenID and Complement need no owner surface; PDPP's Core duties sit on owner actions Core leaves to the product. Closest precedent: Complement's registration secret for creating users. |
| Signed statements for white-box duties | Jakarta TCK's porting package taps into the implementation instead; PDPP refuses kit-supplied deciding values, so the statement is the only route for internal-state duties. |
