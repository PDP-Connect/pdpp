# PDPP conformance suite: result model and refusal attribution (design for programme norms v3, steps 1 and 2)

Status: design, 2026-12-08. Code read at `PDP-Connect/pdpp` commit `62ea9f1bb7`, package `packages/conformance-suite`
(paths below are relative to it). Product adapters read: the Vana Personal Server and Data Connect conformance
adapters, a hosted app's adapter, and the vana-website `/pdpp` page.

Rules implemented: the conformance programme norms (version 3), Rule 4 (three fields) and Rule 5 (refusal
attribution), Part 6 steps 1 and 2. Inputs used: the norms text, an inventory of the Not verified reasons that real
reports showed (`classified.json`, 572 distinct texts) and a table of what each record needs from a target
(`record-needs.tsv`).

---

## 0. Decisions in one page

1. **One vocabulary, two levels.** `src/report/verdict.ts` defines `Verdict`, `ReasonCode`, `Reason` and
   `EvidenceMode`. A _case outcome_ (what one case observed) uses `Verdict` minus `warning`, plus `not-applicable`.
   A _record result_ (what the report says about one Core record) is one of three selection states: `selected`
   (verdict + reasons + evidence mode), `not-applicable` (capability or role basis), or `uncovered` (no eligible case
   in this suite release). The strings `not-verified`, `advisory`, `other-party`, `not-tested`, `optional`,
   `out-of-scope`, `UNVERIFIED`, the `cause` field, the `missingInput(s)` fields and the free-text `blockedBy` are all
   removed. Nothing old is kept beside the new model once the series lands.
2. **A reason is a typed code plus suite-authored text:** `{ code: ReasonCode; text: string }`, where `ReasonCode` is
   a TypeScript template-literal union (`control:${string}`, `blocked-by:${string}`, ...). The same object is the
   in-memory and the JSON form, so there is one representation.
3. **The verdict follows from the reason code** through one table (`REASON_KINDS`). A constructor cannot pair a
   verdict with a reason of the wrong kind.
4. **A record carries `reasons` (a list), not one reason.** A record decided by several cases can need several
   actions; the worklist (step 8) lists the record under each. The headline verdict is the worst one.
5. **Blocked-by always points at a Fail.** A case that stops because a precondition duty was violated throws the
   violation with its evidence. The record builder folds that violation into the blocking record as a Fail
   observation, so "blocked by RS-11" can never sit beside an RS-11 Pass.
6. **Refusals are attributed by one pure function** (`attributeAnswer`) driven by a registry of acceptance duties
   (`src/requirements/acceptance-duties.ts`). Each entry names the catalog record whose text makes acceptance a duty
   (the catalog gives the Core line), or the Core lines that permit refusal and the fixture that removes the
   ambiguity. A refusal with no registry entry is never a Fail.
7. **Adapters pass answers through.** Adapters throw `ProductAnswer` (status, registered error code, bounded body)
   or use the suite's `adapterStep()` helper; they never turn an answer into a missing input. An adapter that
   translates a suite-built request reports the parameters it sent, so the suite can tell a product refusal from a
   translation fault.
8. **Build order is expand, migrate, contract.** Commit A1 adds the new types and an interim projection, so every
   later commit stays green while call sites move in parallel. The compiler, not a grep, proves the migration is
   complete: commit A7 deletes the old variants and `tsc` must pass.

---

## 1. What the code does today

### 1.1 Two result paths

| Path   | Case contract                             | Case outcome type                                                                                                                | Record/roll-up                                                                                                                                     | Output file                                               |
| ------ | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Family | `FamilyCase` (`src/harness/runner.ts:52`) | `AssertionOutcome` (`src/report/result.ts:106`): pass, fail, not-applicable, not-verified{missingInput, blockedBy?, cause?}      | `RecordAssessment` via `assessRecords` (`result.ts:470`)                                                                                           | `assessment.json` (`AssessmentReport`, no version field)  |
| Legacy | `ConformanceCase` (`runner.ts`)           | `CaseVerdict` (`runner.ts:464`) / `CaseResult` (`result.ts:815`), `Outcome` = pass, fail, advisory, not-applicable, not-verified | `RequirementResult`, `ClauseResult` (`requirements.ts:46`), Section 9 scenarios (`section9-scenarios.ts:201`, PASS/FAIL/UNVERIFIED/NOT APPLICABLE) | `report.json` (`reportVersion: "2"`), `requirements.json` |

Legacy results also decide records: `legacyPlanItems` (`src/report/plan.ts:138`) links legacy cases to records with no
family case, and `legacyAssertionResults` (`plan.ts:483`) converts them. In the 2026-12-08 reports, records decided
only by legacy cases are 329 of PS's 929 Not verified records and 338 of DC's 1082.

### 1.2 Outcome constructors and call sites (the likeliest-wrong assumption)

The starting assumption was that every outcome goes through the helpers. **It does not.** Counts
over `src/` at `62ea9f1bb7`:

| Construction                                                                                                                                              |              Sites |                 Files | Notes                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | -----------------: | --------------------: | ------------------------------------------------------------------------------------------------ |
| Legacy `unverified(detail, evidence?, {blockedBy?, cause?})` (`runner.ts:541`)                                                                            |              1,871 |                    78 | 1,710 with a literal first argument; 161 pass a constant or expression                           |
| Legacy `fail(` / `pass(`                                                                                                                                  |        1,046 / 528 |               75 / 73 | Unchanged semantics                                                                              |
| Legacy `advisory(` / `notApplicable(` / `topologyGate(`                                                                                                   |         7 / 11 / 4 |             4 / 4 / 3 |                                                                                                  |
| Held-data wrappers `unverified` (`held-data.ts:160`), `notVerified` alias (`held-data-pass-through.ts:30`)                                                |     8 defs/aliases |                     3 | Wrap legacy `unverified`                                                                         |
| **Literal** `outcome: "not-verified"` objects                                                                                                             |                199 |                    49 | 149 in `src/tests`, 25 `src/harness`, 19 `src/report`, 4 `src/source`, 2 `src/requirements`      |
| Literal `outcome: "fail" / "pass" / "not-applicable" / "advisory"`                                                                                        |   32 / 32 / 26 / 2 |      20 / 22 / 19 / 1 |                                                                                                  |
| `new MissingFamilyInput(` (`runner.ts:420`)                                                                                                               |                 63 |                    18 | 62 in `src/tests`                                                                                |
| `input(value, name)` / `need(value, name)` (throw `MissingFamilyInput`)                                                                                   |                214 |                    40 | `authorization-family-support.ts:370`, `resource-family-kit.ts:218`, `owner-lifecycle-kit.ts:47` |
| `new PreconditionFailed(` (`adapter.ts:92`)                                                                                                               |                  9 |                     3 | Plus `IncompleteExchange`, `CoreContractUnavailable` subclasses                                  |
| `observed(source, matches, ok, bad)` (`authorization-family-support.ts:54`)                                                                               |                297 |                    17 | Pass/fail only; body unchanged                                                                   |
| `worst` / `joinOutcomes` / `combineOutcomes`                                                                                                              |                 74 |                    18 | Bodies change, call sites do not                                                                 |
| `refusalOutcome` / `judgeRefusals` / `deferralOutcome`                                                                                                    |                 22 |                     5 | Step 2 rewires these                                                                             |
| `unresolved` (`token-family.ts:102`), `missing` (`resource-family-separated.ts:54`, `client-disconnect.ts:14`), `unavailableMember` (`harness/family.ts`) |  1+2 defs; 9 calls |                       |                                                                                                  |
| `targetInputs` / `unjudged` declarations on `FamilyCase`                                                                                                  |                  7 |                     4 |                                                                                                  |
| Report-layer constructors (`result.ts`, `plan.ts`)                                                                                                        |       18 functions |                     2 | Table 4.1                                                                                        |
| Runner-internal constructors (`runner.ts`)                                                                                                                |       9 code paths |                     1 | Table 4.2                                                                                        |
| Unsafe casts (`as AssertionOutcome`, `"not-verified" as const`)                                                                                           |                 19 |                     9 | All become compile errors once the variant is removed                                            |
| Tests asserting old vocabulary                                                                                                                            | ~1,737 occurrences | 228 of 382 test files | 395 in `test/fixtures/legacy-as-rs-baseline.json`, which is importer input and stays             |

Only 3 test-source files mix legacy `ConformanceCase` with family constructs, so the call-site migration partitions
cleanly by file.

**Consequence for the design.** The migration cannot change a few helpers and stop there. It removes the old
variants from the unions. Then every literal, every throw and every cast fails to type-check until it is migrated.
`tsc --noEmit` is the completeness proof. Two boundaries escape the compiler: target modules loaded at run time
(product adapters) and JSON read back from disk. Section 8.4 and section 10 cover them.

### 1.3 How today's Not verified reasons map

`classified.json` classifies all 572 distinct (product, text) pairs in the reports of the Personal Server, Data Connect and a hosted app. Each class maps to
exactly one new code (Table 4.5). A prototype matcher turns each
legacy `unverified` literal into a regex and runs it against those texts. Only 94 of 1,710 literal sites match a text
that appeared in a report. Those 94 sites produce the legacy-decided records above. The other ~1,600 sites never
fired against any of those products, so no inventory evidence exists to type them. Section 4.4 sets their rule.

---

## 2. Types and where they live

### 2.1 `src/report/verdict.ts` (new; the vocabulary, about 150 lines)

```ts
export const VERDICTS = ["pass", "warning", "fail", "inconclusive", "not-run", "error"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** How the verdict is reached, or for an undecided record, the route that will decide it. */
export type EvidenceMode = "observed" | "judged:maker" | "judged:programme" | "attested";

/** Keys are lowercase tokens: [a-z0-9][a-z0-9._:/-]*. `assertKey` enforces it at construction. */
export type ViolationCode = "violation";
export type WarningCode = "should-departure" | `pending-errata:${string}`;
export type RerunCode = "rerun";
export type BlockedByCode = `blocked-by:${string}`;           // key = a catalog record id
export type NeedCode = `control:${string}` | `input:${string}` | `fixture:${string}`;
export type NotRunCode = BlockedByCode | NeedCode;
export type ErrorCode = "adapter-error" | "suite-error";
export type ReasonCode = ViolationCode | WarningCode | RerunCode | NotRunCode | ErrorCode;

/** `text` is suite-authored. It may quote a status and a registered OAuth/PDPP error code, never product prose. */
export interface Reason<C extends ReasonCode = ReasonCode> {
  readonly code: C;
  readonly text: string;
}

/** The single pairing and ownership table. Every derived fact (verdict of a reason, who acts) reads it. */
export const REASON_KINDS = {
  violation:          { verdict: "fail",         owner: "developer" },
  "should-departure": { verdict: "warning",      owner: "developer" },
  "pending-errata":   { verdict: "warning",      owner: "programme" },
  rerun:              { verdict: "inconclusive", owner: "developer" },
  "blocked-by":       { verdict: "not-run",      owner: "developer" },
  control:            { verdict: "not-run",      owner: "developer" },
  input:              { verdict: "not-run",      owner: "developer" },
  fixture:            { verdict: "not-run",      owner: "developer" },
  "adapter-error":    { verdict: "error",        owner: "developer" },
  "suite-error":      { verdict: "error",        owner: "suite" },
} as const satisfies Record<string, { verdict: Exclude<Verdict, "pass">; owner: "developer" | "suite" | "programme" }>;

export type ReasonKind = keyof typeof REASON_KINDS;
export function kindOf(code: ReasonCode): ReasonKind;            // text before the first ':'
export function keyOf(code: ReasonCode): string | undefined;     // text after the first ':'
export function verdictOf(code: ReasonCode): Exclude<Verdict, "pass">;
export function ownerOf(code: ReasonCode): "developer" | "suite" | "programme";
export function parseReasonCode(value: unknown): ReasonCode | undefined; // JSON readers, schema test

/** fail > error > not-run > inconclusive > warning > pass. A needed control outranks a rerun: a rerun alone cannot decide. */
export const VERDICT_SEVERITY: Readonly<Record<Verdict, number>>;
export function worstVerdict(verdicts: readonly Verdict[]): Verdict;
/** Rule 4: Fail, Inconclusive, Not run and Error block the claim. */
export const blocksClaim = (verdict: Verdict): boolean => verdict !== "pass" && verdict !== "warning";

/** The only way to build a reason. Each returns a code of the right kind. */
export const reason = {
  violation: (text: string): Reason<"violation">,
  shouldDeparture: (text: string): Reason<"should-departure">,
  pendingErrata: (issue: string, text: string): Reason<`pending-errata:${string}`>,
  rerun: (text: string): Reason<"rerun">,
  blockedBy: (recordId: string, text: string): Reason<BlockedByCode>,
  control: (op: string, text: string): Reason<`control:${string}`>,
  input: (name: string, text: string): Reason<`input:${string}`>,
  fixture: (name: string, text: string): Reason<`fixture:${string}`>,
  adapterError: (text: string): Reason<"adapter-error">,
  suiteError: (text: string): Reason<"suite-error">,
};

/** Input names the suite itself uses. Other input names come from the control list (step 5). */
export const INPUT = {
  statementList: "statement-list",            // a line of the signed statement list (Rule 8)
  statementTrustRoot: "statement-trust-root", // the programme trust root that screens a reviewed statement
  implementationStatement: "implementation-statement",
  deployedAccount: "deployed-account",        // run against the deployed Account, not the suite's model of it
  httpTarget: "http-target",
  roleManifest: "role-manifest",
  capability: (item: string) => `capability:${item}`,   // a capability answer (Rule 3); step 4 turns it into a deselection
  review: (item: string) => `review:${item}`,           // a screen judgement (Rule 7)
  artifact: (role: string) => `artifact:${role}`,
} as const;
```

`verdict.ts` imports nothing from the suite, so product pages could copy it. It is the deep module here: its
interface is small and every pairing rule sits behind it.

### 2.2 Case outcomes (`src/report/result.ts`, replacing `AssertionOutcome` at line 106 and `NotVerifiedCause`)

```ts
/** A precondition duty another record owns, observed violated while this case set up. */
export interface BlockingViolation {
  readonly recordId: string;
  readonly detail: string;
  readonly evidence: EvidenceOfCondition;
}

export type AssertionOutcome = ObservationProvenance &
  (
    | ({ readonly outcome: "pass"; readonly evidence: EvidenceOfCondition } & Partial<SampledPass>)
    | { readonly outcome: "fail"; readonly detail: string; readonly evidence: EvidenceOfCondition }
    | { readonly outcome: "not-applicable"; readonly condition: CoreCondition; readonly evidence: EvidenceOfCondition }
    | {
        readonly outcome: "inconclusive";
        readonly reason: Reason<RerunCode>;
        readonly evidence?: readonly AssertionEvidence[];
      }
    | { readonly outcome: "not-run"; readonly reason: Reason<BlockedByCode>; readonly violation: BlockingViolation }
    | { readonly outcome: "not-run"; readonly reason: Reason<NeedCode> }
    | { readonly outcome: "error"; readonly reason: Reason<ErrorCode> }
  );
```

At case level there is no `warning`. Rule 3's SHOULD departure is decided from the record's level (section 3.3), not
by cases. `detail` stays on `fail`, because the record builder turns it into `reason.violation(detail)`.

The legacy `CaseVerdict` (`runner.ts`) and `CaseResult` (`result.ts:815`) take the same variants with their own
`Evidence[]` (HTTP exchanges). `advisory` becomes
`{ outcome: "warning"; reason: Reason<"should-departure">; evidence? }`. Legacy cases are the only producers of a
case-level warning. `Outcome` (`result.ts:77`) becomes `CaseVerdict["outcome"]` = `Verdict | "not-applicable"`.
`CaseResult` loses `cause` and the string `blockedBy`. It gains `reason?: Reason` and `violation?: BlockingViolation`.

The `FamilyCase` fields become typed:

```ts
/** Records this case cites but cannot judge until the target supplies something; each says what. (was targetInputs) */
readonly recordNeeds?: Readonly<Record<string, Reason<NeedCode>>>;
/** Records this case cites and does not judge although the suite could: suite-error until the release gate fixes them. */
readonly unjudged?: Readonly<Record<string, string>>;
```

### 2.3 Stopping a case (`src/harness/case-stop.ts`, new; replaces `MissingFamilyInput`, `PreconditionFailed`, `IncompleteExchange`, `describeRefusedStep`)

```ts
export type StopOutcome = Extract<AssertionOutcome, { outcome: "not-run" | "inconclusive" | "error" }>;

/** Thrown by a case, a kit helper or an adapter when the case cannot reach a verdict. Carries its typed outcome. */
export class CaseStop extends Error {
  constructor(readonly outcome: StopOutcome, options?: ErrorOptions);
}
export const stop = {
  control: (op: string, text: string) => new CaseStop(...),   // throw stop.control("owner-review.approve", "...")
  input: (name: string, text: string) => ...,
  fixture: (name: string, text: string) => ...,
  rerun: (text: string, evidence?: readonly AssertionEvidence[]) => ...,
  blockedBy: (violation: BlockingViolation, text: string) => ...,
  adapterError: (text: string, cause?: unknown) => ...,
  suiteError: (text: string, cause?: unknown) => ...,
};

/** A value the case needs; absent means the adapter has not bound the operation, or the run lacks the input. */
export function needed<T>(value: T | null | undefined | false, need: Reason<NeedCode>): T;

/** A product answer an adapter passes through unchanged. The suite, not the adapter, decides what it means. */
export class ProductAnswer extends Error {
  readonly member: string;            // adapter member that made the call, e.g. "authorization.review"
  readonly status: number;            // 0 when no response arrived
  readonly errorCode?: string;        // only a registered-shape code (reportableCode); never prose
  readonly exchange: Evidence;        // request summary + response (body bounded to EVIDENCE_BODY_LIMIT, redacted)
  readonly sent?: SentParameters;     // decoded parameters the product received, for translated requests
}
/** Adapters call the product through this; a non-2xx (or a 3xx with no defined meaning) throws ProductAnswer. */
export async function adapterStep(member: string, call: () => Promise<Response>, options?: { readonly sent?: SentParameters }): Promise<Response>;
export type SentParameters = Readonly<Record<string, unknown>>;
```

`CoreContractUnavailable` (`http.ts:494`) becomes a factory:
`stop.blockedBy({ recordId: VERSION_ASSERTION_RECORD_ID, detail, evidence }, text)`. `IncompleteExchange` becomes
`stop.rerun(text, evidence)`. `ObservedConformanceFailure` stays, because it is the typed observed failure that
`docs/verdict-model.md` names.

### 2.4 Record results (`src/report/result.ts`, replacing `RecordAssessment`, `RecordOutcome`, `AssessmentCounts`)

```ts
interface RecordResultBase {
  readonly record: RequirementRecord;
  readonly caseIds: readonly string[];
}

/** A record in the selected set: a verdict, why, and how it was (or will be) decided. */
export type SelectedRecord = RecordResultBase &
  Partial<SampledPass> & {
    readonly state: "selected";
    readonly verdict: Verdict;
    /** Empty only for pass. Every non-pass verdict has at least one; worst first. */
    readonly reasons: readonly Reason[];
    readonly evidenceMode: EvidenceMode;
    /** A pass that covers the service's part only; the rest is another party's (was assessedPart + otherParty). */
    readonly scope?: { readonly assessedPart: string; readonly remainder: RoleBasis };
    /** Fail evidence, including violations folded in from other cases (section 5). */
    readonly violations?: readonly {
      readonly caseId: string;
      readonly detail: string;
      readonly evidence: EvidenceOfCondition;
    }[];
    readonly accountModel?: AccountModel;
  };

export interface CapabilityBasis {
  readonly code: `capability:${string}`;
  readonly item: string; // trigger.capability, or `core-${coreLine}` until step 4 names PICS items
  readonly condition: CoreCondition;
  readonly shownBy: "observation" | "declaration";
  readonly evidence: EvidenceOfCondition;
}
export interface RoleBasis {
  readonly code: `role:${string}`; // role:<core role> for an unclaimed role; role:data-holder for a duty on the app
  readonly role: string;
  readonly duty?: OtherPartyDuty; // holder, Core lines, basis, declaration source (unchanged type)
}
export type NotApplicableRecord = RecordResultBase & {
  readonly state: "not-applicable";
  readonly basis: CapabilityBasis | RoleBasis;
};

/** No eligible case in this suite release (programme norms Part 3, Rule 4: "Uncovered becomes a coverage fact"). */
export type UncoveredRecord = RecordResultBase & {
  readonly state: "uncovered";
  readonly why: "no-case" | "no-duty" | "permission";
  readonly text: string;
};

export type RecordResult = SelectedRecord | NotApplicableRecord | UncoveredRecord;

export interface AssessmentCounts {
  readonly records: number;
  readonly selected: Readonly<Record<Verdict, number>>;
  readonly scopedPass: number;
  readonly notApplicable: { readonly capability: number; readonly role: number };
  readonly uncovered: { readonly "no-case": number; readonly "no-duty": number; readonly permission: number };
  /** Selected records by evidence mode, whatever their verdict. */
  readonly byEvidenceMode: Readonly<Record<EvidenceMode, number>>;
}

export interface AssessmentReport {
  readonly assessmentVersion: "3";
  readonly records: readonly RecordResult[]; // every record of the catalogue; unclaimed roles are role:<role>
  readonly counts: AssessmentCounts;
  readonly exitCode: 0 | 1 | 2;
  readonly required: readonly AssessedAssertion[]; // case-level, new outcome vocabulary
  readonly should: readonly AssessedAssertion[];
  readonly may: readonly AssessedAssertion[];
  // unchanged: subject, suite, spec, implementationStatement, statementMismatch, signedStatements, slots, refused,
  //            attestationScreenedAt
}
```

`outOfScope` is removed. Its records appear in `records` as `not-applicable` with `role:<role>` (Rule 4: "a record
outside the selected set shows Not applicable with its capability item or role"; Rule 11: "nothing is filtered out").

### 2.5 Acceptance duties and attribution (step 2)

- `src/requirements/acceptance-duties.ts`: the registry (section 6).
- `src/harness/adapter-members.ts`: maps each adapter member to `{ kind: "control"; op }` or
  `{ kind: "core"; requestClass }`. It replaces the `ARRANGEMENT_HOOKS` set (`runner.ts:598`) as the one list of
  arrangement members.
- `src/harness/answer-attribution.ts`: `decodeAnswer` and `attributeAnswer`, built on `decodeWireDecision`
  (`verdict-policy.ts:34`) and the authorization decoders (`publicRefusal`, `nonDecision`, `classifyPublicRefusalAnswer`).
- `src/requirements/pending-errata.ts`: `PENDING_ERRATA: Readonly<Record<recordId, { issue: string }>>`, empty at first.

---

## 3. Record assembly

### 3.1 From case outcomes to one record

`assessRecords` keeps its shape: one entry per planned record (`PlannedRecord`, `plan.ts:40`). For an entry decided
by cases (`caseRecord`, `result.ts:367`):

1. Take the vetted outcome of each planned case. A planned case with no result is
   `error` + `suite-error` ("no result for <caseId>").
2. If every outcome is `not-applicable` and each matches the record's trigger, the record is `not-applicable` with a
   `CapabilityBasis` shown by observation. The existing match rule (`recordOutcome`, `runner.ts:350`) stays.
3. Otherwise drop the `not-applicable` outcomes. They decide nothing when other cases ran, as `worstOutcome`
   (`result.ts:307`) treats them today. Each remaining outcome contributes a verdict, and a reason when it is not a
   pass. A `fail` contributes `reason.violation(detail)`.
4. `verdict = worstVerdict(contributions)`. `reasons` = every non-pass reason, de-duplicated by `code` + `text`,
   sorted by the severity of its kind. A Fail record that also needs a control keeps both.
5. Level fold (one place, after step 4). If the record's level is `should` or `should-not` and the verdict is
   `fail`, it becomes `warning` with `reason.shouldDeparture(<violation text>)`. If the record is in `PENDING_ERRATA`
   and the verdict is `fail`, it becomes `warning` with `reason.pendingErrata(issue, <violation text>)`.
6. `evidenceMode` comes from the route (section 7).

`worstOutcome`, `causeOf`, `unverifiedRecord` and `countRecords` are replaced by `worstVerdict` and a
`countRecords(records)` that reads only `state`, `verdict` and `evidenceMode`.

### 3.2 Exit code

```
1  any selected record has verdict fail
0  subject id and version set, ≥ 1 selected record, every selected verdict ∈ {pass, warning}, no statementMismatch
2  otherwise
```

Two behaviour changes follow from Rule 1 ("every selected test ... ends Pass or Warning"). A selected SHOULD or MAY
record that is not run now blocks exit 0; today only required levels count. A Fail observed against a MAY record or a
plain statement does not give exit 1 (rule 1 of §3.4); it is an Error and keeps exit 2. Error keeps exit 2, so product scripts that use exit 3 for an expectation diff (`data-connect/conformance/run.sh:93`) keep
working.

### 3.3 Planned-record kinds

| `PlannedRecord.kind` (`plan.ts:40`)                                         | New record result                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cases`                                                                     | §3.1                                                                                                                                                                                                                                                                          |
| `statement-slot`                                                            | selected, `not-run`, `input:statement-list`, evidenceMode `attested`. A covering statement of kind `reviewed` gives `input:statement-trust-root` instead (the screen needs the programme trust root). Step 7 turns a screened statement into `pass` + `attested` (section 7). |
| `not-tested` (record states no duty)                                        | `uncovered`, `why: "no-duty"`, text = the existing reason                                                                                                                                                                                                                     |
| `optional` (MAY, no case)                                                   | `uncovered`, `why: "permission"`                                                                                                                                                                                                                                              |
| `gap`, cause suite ("no case asserts this record yet")                      | `uncovered`, `why: "no-case"`                                                                                                                                                                                                                                                 |
| `gap`, cause target ("Artifact from the <role>")                            | selected, `not-run`, `input:artifact:<role>`                                                                                                                                                                                                                                  |
| `declared` → other-party, nothing observed                                  | `not-applicable`, `role:data-holder`, `duty` = the declaration's `OtherPartyDuty`                                                                                                                                                                                             |
| `declared` → other-party, observed pass                                     | selected `pass`, `scope: { assessedPart: UNDECLARED_SERVICE_PART, remainder: role:data-holder }`                                                                                                                                                                              |
| `declared` → not-applicable                                                 | `not-applicable`, `CapabilityBasis` shown by declaration                                                                                                                                                                                                                      |
| `declared` → statement                                                      | as `statement-slot`, plus the required statement text                                                                                                                                                                                                                         |
| `declared` with `statementMismatch`                                         | selected, `not-run`, `input:implementation-statement`                                                                                                                                                                                                                         |
| `declared`, underlying result missing                                       | `error`, `suite-error`                                                                                                                                                                                                                                                        |
| `scoped`, service part observed                                             | §3.1 over the service cases, plus `scope: { assessedPart: serviceDuty, remainder: role:data-holder }`                                                                                                                                                                         |
| `scoped`, `missingInput` from the allocation, or `uncoveredCause: "target"` | selected, `not-run`, `input:hosted-client-duties`                                                                                                                                                                                                                             |
| `scoped`, no service case and `uncoveredCause: "suite"`                     | `uncovered`, `why: "no-case"`, with the remainder named in `text`                                                                                                                                                                                                             |
| Record of a role the subject does not claim (was `outOfScope`)              | `not-applicable`, `role:<role>`                                                                                                                                                                                                                                               |
| Retired Section 9 item (legacy report only)                                 | `not-applicable`, `role:<role>`, text "retired"                                                                                                                                                                                                                               |

### 3.4 Decided rules for the written report (step A8)

Two rules decide what a failing case contributes to a record by the record's level. `foldFailForLevel`
(`src/report/verdict.ts`) is the only place that applies them. The legacy report (`report.json`, `requirements.json`,
`report.md`) and the assessment use the same function, so they cannot disagree.

1. **A Fail on a MAY record or a plain-statement record is a suite error that names the governing MUST.** A permission
   or a normative statement cannot itself be broken. When a case observes product behaviour against one, the
   behaviour is real, but this record cannot judge it. The record is `error` with reason `suite-error`. Its text says
   to file the observation under the governing MUST record, and names that record when it is known. The release gate
   treats this as work for the suite, never as a failure of the product, and exit code 2 follows. Applied for
   `must` and `must-not` it gives `fail` + `violation`.
   **Decided exception.** A Section 9 conformance item (level `normative-statement`, for example AS-1, "A conformant
   authorization server: 1. Accepts selection requests…", Core 2512-2514) defines conformance itself, so it can be
   broken. A Fail on such a record stands when, and only when, the acceptance-duty table names that record as
   `mustAccept` and `attributeAnswer` proved the duty. The runner marks that Fail `registeredDuty`
   (`src/harness/runner.ts`, `attributedProductOutcome`), and `foldLevel` (`src/report/result.ts`) then folds the record
   as a `must`. Any other Fail on a normative statement stays a suite error under this rule.
2. **A SHOULD departure is a Warning and never blocks.** A Fail on a `should` or `should-not` record becomes
   `warning` with reason `should-departure`. A Warning does not block a claim (`blocksClaim`), so a run with only
   Warnings still exits 0. The same fold applies in the numbered view, the clause view and a scenario assertion.
   A case that returns a Warning on a MUST-level duty is not a departure that the duty allows. That is `error`
   with `suite-error`: the case should have failed or passed.

The words the written report uses beside the verdicts, in one table:

| Where                                  | Value                                                                                                          |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Item, clause and scenario assertion    | `pass`, `warning`, `fail`, `inconclusive`, `not-run`, `error`; `not-applicable`; `uncovered`                      |
| A clause of a role the target omits    | `not-applicable` with basis `role:<role>` (was `out-of-scope`)                                                  |
| A clause no case decides               | `uncovered`                                                                                                    |
| A clause whose case left no result     | `error` + `suite-error` ("The report holds no result for case X")                                              |
| A review-only clause, review missing   | `not-run` + `input:review:<clauseId>`                                                                          |
| A statement-scoped partial pass        | `not-run` + `input:statement-list`                                                                             |
| Any other partial or unsampled pass    | `error` + `suite-error` (the suite owes another case)                                                           |
| `againstDeployedAccount`               | `not-run` + `input:deployed-account`                                                                           |
| `RoleCoverage`                         | `{ applicable, notApplicable, role, total, uncovered, verdicts }` with one count for each verdict                |
| `summary`                              | one list for each of fail, warning, inconclusive, not-run, error and uncovered requirements, plus the MUST gate |
| Roll-up severity                       | not-applicable < pass < warning < uncovered < inconclusive < not-run < error < fail (`src/report/roll-up.ts`)  |

`allApplicableMustsTestedAndPassed` is true only when every applicable MUST clause is `pass`, `warning` or
`not-applicable`. `uncovered` blocks it.

Every file carries one result per record. `report.json` and `requirements.json` hold a `records` summary taken from the
assessment (`summarizeRecord`), so the three files cannot differ on a record's verdict, reasons or applicability. Their
clause and item views may legitimately differ from a record, because a clause can be wider than one record or carry a
gap note. `test/result-model-one-cohort.test.ts` runs the production writer and compares the three files record by
record.

A published case carries its typed `reason` (code and suite text, with credentials redacted). Its private `detail`,
`evidence` and the old `cause`/`blockedBy` fields are not published. The importer of old reports
(`src/report/legacy-import.ts`) is the one place that still reads the old words, as input. Its output is typed:
`pass`, `fail`, `warning` (from `advisory`, reason `should-departure`) and `error` (every other old outcome, with a
reason that says the old report carried no typed reason).

---

## 4. Complete mapping: every outcome constructor to the new triple

Notation: `NR` = not-run, `INC` = inconclusive, `ERR` = error, `N/A` = not-applicable state, `UNC` = uncovered state.

### 4.1 Report layer (`src/report/result.ts`, `src/report/plan.ts`)

| Constructor (location)                                                                                          | Today                                                        | New                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unverifiedRecord` (`result.ts:322`)                                                                            | NV + basis + cause + missingInput                            | Deleted. Each caller picks its row in §3.3                                                                                                                                                                         |
| `notTestedRecord` (`:331`)                                                                                      | not-tested                                                   | UNC no-duty                                                                                                                                                                                                        |
| `optionalRecord` (`:335`)                                                                                       | optional                                                     | UNC permission                                                                                                                                                                                                     |
| `otherPartyRecord` (`:339`)                                                                                     | other-party                                                  | N/A `role:data-holder`                                                                                                                                                                                             |
| `statementSlot` (`:347`)                                                                                        | NV target "Signed statement"; NV suite when reviewed         | NR `input:statement-list` / `input:statement-trust-root`, evidenceMode attested                                                                                                                                    |
| `caseRecord` (`:367`) worst-of                                                                                  | worst outcome, missingInputs, cause                          | §3.1                                                                                                                                                                                                               |
| `caseRecord` account-model branch (`:384`)                                                                      | NV target "Evidence from the deployed Account…"              | NR `input:deployed-account`; the model observation is kept under `accountModel`                                                                                                                                    |
| `caseRecord` missing case results (`:407`)                                                                      | NV suite "Assessed result for X"                             | ERR `suite-error`                                                                                                                                                                                                  |
| `declaredRecord` (`:421`)                                                                                       | per §3.3                                                     | per §3.3                                                                                                                                                                                                           |
| `assessRecords` gap / scoped (`:479`, `:494`)                                                                   | NV suite/target                                              | per §3.3                                                                                                                                                                                                           |
| `vetPlannedOutcome` problem (`:566`)                                                                            | NV suite + problem text                                      | ERR `suite-error` + problem text                                                                                                                                                                                   |
| `vetPlannedOutcome`, pass/fail/N/A with no sourced evidence (`:604`)                                            | NV "Sourced evidence … for X"                                | ERR `suite-error`                                                                                                                                                                                                  |
| `buildAssessmentReport`, omitted result (`:720`)                                                                | NV "Result for X"                                            | ERR `suite-error`                                                                                                                                                                                                  |
| `againstDeployedAccount` (`:1367`, legacy)                                                                      | fail → NV target                                             | fail → NR `input:deployed-account`                                                                                                                                                                                 |
| `legacyOutcome`, `otherRole` (`plan.ts:349`)                                                                    | NV suite "filed under another role"                          | Removed at plan time. `legacyPlanItems` (`plan.ts:177-178`) stops falling back to another role's cases; such a record plans as UNC no-case, and its `text` names the other-role case                               |
| `legacyOutcome`, partial `statement` scope on a pass (`plan.ts:356`)                                            | NV target gapNote                                            | NR `input:statement-list`, evidenceMode attested                                                                                                                                                                   |
| `legacyOutcome`, partial `distinct` scope on a pass                                                             | NV suite gapNote                                             | ERR `suite-error` (inventory class `split-record`: release gate)                                                                                                                                                   |
| `withoutExchange` (`plan.ts:384`) answersInProcess                                                              | NV target                                                    | NR `input:http-target`                                                                                                                                                                                             |
| `withoutExchange` otherwise                                                                                     | NV suite                                                     | ERR `suite-error`                                                                                                                                                                                                  |
| `missingRecordVerdict` (`plan.ts:431`)                                                                          | aggregate's NV, or NV suite                                  | the aggregate's outcome, or ERR `suite-error`                                                                                                                                                                      |
| `legacyRecordVerdict`, no aggregate (`plan.ts:465`)                                                             | NV suite                                                     | ERR `suite-error`                                                                                                                                                                                                  |
| `legacyAssertionResults` fail / pass                                                                            | fail / pass                                                  | unchanged                                                                                                                                                                                                          |
| `legacyAssertionResults` N/A without the planned condition                                                      | NV suite                                                     | ERR `suite-error`                                                                                                                                                                                                  |
| `legacyAssertionResults` advisory on a record                                                                   | NV suite "only an advisory"                                  | ERR `suite-error` (one legacy warning cannot decide a MUST record; release gate splits it)                                                                                                                         |
| `legacyAssertionResults` default (NV passthrough)                                                               | NV with the case's detail, cause and blockedBy               | the case's typed outcome, unchanged                                                                                                                                                                                |
| `rollUpOutcome` / `OUTCOME_SEVERITY` (`result.ts:1012-1031`)                                                    | fail > NV > advisory > pass > N/A                            | `VERDICT_SEVERITY`; N/A only when all are N/A; no cases → UNC                                                                                                                                                      |
| `requirementOutcome` (`:1425`)                                                                                  | fail / NV / case outcome                                     | worst verdict; retired → N/A role                                                                                                                                                                                  |
| `assessClause` / `ClauseResult` (`requirements.ts:46, 260`)                                                     | NV, out-of-scope, and "not-run" for an unclaimed role's case | `ClauseResult = Verdict                                                                                                                                                                                            | "not-applicable"                                                        | "uncovered"`. **The old clause value "not-run" (a case of an unclaimed role) becomes "not-applicable"**, because the new verdict `not-run`means something else. A clause with no case and a gapNote →`uncovered` |
| Section 9 scenarios (`section9-scenarios.ts:201`)                                                               | PASS/FAIL/UNVERIFIED/NOT APPLICABLE                          | `Verdict                                                                                                                                                                                                           | "not-applicable"`; UNVERIFIED → worst undecided verdict of its evidence |
| `clauseEvidenceOutcome`, `RoleCoverage.notVerified`, `summary.notVerifiedRequirements`, `incompleteMustClauses` | NV counts                                                    | One count and one list for each verdict (§3.4). As built in A8; there is no `undecided*` field                                                                                                                                   |
| `legacy-import.ts` / `classification.ts`                                                                        | old files → NV                                               | Still reads old vocabulary as input (that is its job). Output: pass/fail as is, advisory → warning + `should-departure`, every other old outcome → ERR `suite-error` "imported from a report with no typed reason" (as built in A8; counts are `pass`, `fail`, `warning`, `notApplicable: 0`, `error`) |

### 4.2 Runner (`src/harness/runner.ts`)

| Path                                                                            | Today                                           | New                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runFamilyCase` / `runFamilyAssertions`: family adapter absent (`:162`, `:232`) | NV "Family adapter: X"                          | NR `control:families.<kind>`                                                                                                                                                                            |
| Multi-record case with no per-record verdict (`:176`, `:299`)                   | NV suite                                        | ERR `suite-error`                                                                                                                                                                                       |
| `leftUnobserved`, `targetInputs` (`:110`)                                       | NV target, free text                            | NR with the case's typed `recordNeeds[recordId]`                                                                                                                                                        |
| `leftUnobserved`, `unjudged`                                                    | NV suite                                        | ERR `suite-error`                                                                                                                                                                                       |
| `perRecordAssertion`: no own outcome, or a fail without an observation (`:319`) | NV suite                                        | ERR `suite-error`                                                                                                                                                                                       |
| `checkPassEvidence` (`:344`)                                                    | NV suite                                        | ERR `suite-error`                                                                                                                                                                                       |
| `recordOutcome`: N/A condition mismatch (`:350`)                                | NV suite                                        | ERR `suite-error`                                                                                                                                                                                       |
| `unjudged(error)` (`:374`): `CaseStop`                                          | (new)                                           | its `outcome` as thrown                                                                                                                                                                                 |
| `unjudged`: `ProductAnswer`                                                     | (new)                                           | `attributeAnswer` via the member registry (§6)                                                                                                                                                          |
| `unjudged`: `CoreContractUnavailable`                                           | NV target + blockedBy case id                   | NR `blocked-by:<VERSION_ASSERTION_RECORD_ID>` + violation (§5)                                                                                                                                          |
| `unjudged`: `IncompleteExchange`                                                | NV target                                       | INC `rerun` with the partial exchange                                                                                                                                                                   |
| `unjudged`: other error thrown inside a guarded adapter member                  | NV target ("Precondition not arranged")         | ERR `adapter-error` "<member> threw: <message>"                                                                                                                                                         |
| `unjudged`: any other error                                                     | NV suite "harness could not decode"             | ERR `suite-error`                                                                                                                                                                                       |
| `ObservedConformanceFailure`                                                    | fail                                            | fail (unchanged)                                                                                                                                                                                        |
| `runCase` (legacy, `:690`): `appliesWhen` false                                 | NV target "role manifest or verified metadata…" | NR `input:capability:<item>` from the record's trigger (`capability`, or `core-<line>`). An unconditional trigger → ERR `suite-error` "appliesWhen on an unconditional duty" (Rule 3: never deselected) |
| `topologyGate` not-verified (`verdictFor`, `:579`)                              | NV target "Missing input: …"                    | NR `input:role-manifest`                                                                                                                                                                                |

Error origin. Today `guardArrangement` (`runner.ts:656`) wraps only the `TargetAdapter` hooks. Add `guardFamily`,
which wraps each top-level function member of `adapter.families.*` the same way. An error thrown inside a wrapped
member is tagged as the adapter's. Members reached through returned objects are not wrapped. An error from one of
them reads as `suite-error`, which is wrong but conservative (section 11, item 11).

### 4.3 Family helpers (`src/tests/*`)

| Helper                                                                                                                                     | New                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `observed(source, ok, success, failure)` (`authorization-family-support.ts:54`)                                                            | unchanged (pass/fail)                                                                                                                                                                                                                                                                                                                                                   |
| `input(value, name)` (`authorization-family-support.ts:370`), `input` (`resource-family-kit.ts:218`), `need` (`owner-lifecycle-kit.ts:47`) | All three are deleted and replaced by `needed(value, reason)` from `case-stop.ts`. Each of the 214 call sites passes a typed need: a name that is an adapter member or operation becomes `reason.control(<member path>)`, a value that is not an operation becomes `reason.input(<name>)`, and seeded data becomes `reason.fixture(<name>)`                             |
| `new MissingFamilyInput(msg, {owner})` (63 sites)                                                                                          | `throw stop.control                                                                                                                                                                                                                                                                                                                                                     | stop.input | stop.fixture`. An owner of `"suite"`becomes`stop.suiteError` |
| `interactionGap` (`authorization-family-support.ts:385`)                                                                                   | **Deleted.** `reviewFrom` (`:402`) attributes a Location-less answer through `attributeAnswer` (§6, row A2 or B1)                                                                                                                                                                                                                                                       |
| `refusalOutcome` (`:806`)                                                                                                                  | Its `acceptance` boolean becomes the `AcceptanceDuty` the controls were sent under. A refused valid control gives `fail` on the duty record when that record is the one under judgement; every other record gets NR `blocked-by:<duty record>` with the violation. "The target's decision on the valid control…" becomes INC `rerun`. An undecided probe is INC `rerun` |
| `deferralOutcome` (`:1377`)                                                                                                                | Fail stays fail. The "never a Pass" not-verified becomes NR `fixture:owner-eligibility-states` (target-undecided pairs) or ERR `suite-error` (privacy equivalence the suite cannot yet observe)                                                                                                                                                                         |
| `judgeRefusals` (`:1435`)                                                                                                                  | `ACCEPTANCE_INPUT` → NR `input:declaration-acceptance`; `NO_PUBLIC_PROBE` → ERR `suite-error`                                                                                                                                                                                                                                                                           |
| `combineOutcomes` / `joinOutcomes` / `worst`                                                                                               | Body: fail wins; otherwise the worst undecided outcome by `VERDICT_SEVERITY`, keeping its reason (`joinOutcomes` keeps the first and notes the count); otherwise pass. The empty-parts case → ERR `suite-error`                                                                                                                                                         |
| `unresolved(source, text)` (`token-family.ts:102`)                                                                                         | Deleted. Each call site picks a typed reason                                                                                                                                                                                                                                                                                                                            |
| `missing(text)` (`resource-family-separated.ts:54`, `client-disconnect.ts:14`)                                                             | Deleted. Each call site picks a typed reason                                                                                                                                                                                                                                                                                                                            |
| `unavailableMember(family, member, generic)` (`harness/family.ts`)                                                                         | Returns `reason.control(member, text)`; the target's own statement stays in the text                                                                                                                                                                                                                                                                                    |
| `capabilityAbsent` (`lifecycle-case.ts:37`)                                                                                                | NR `input:capability:<name>`                                                                                                                                                                                                                                                                                                                                            |
| `deploymentCase` / `lifecycleCase` with no deployment (`lifecycle-case.ts:140`, `:63`)                                                     | NR `control:lifecycle-deployment`                                                                                                                                                                                                                                                                                                                                       |
| `noProcessing` / `absentProcessingArm` (`owner-processing-kit.ts:45`, `:63`)                                                               | `not-applicable` stays; its not-verified arm → NR `input:capability:processing-permission`                                                                                                                                                                                                                                                                              |
| Held-data `unverified` (`held-data.ts:160`), `notVerified` alias (`held-data-pass-through.ts:30`)                                          | Deleted. Call sites use the typed constructors; the "UNVERIFIED:" prefix disappears (the codemod strips it)                                                                                                                                                                                                                                                             |
| Non-decision branches (`isNonDecision`, `cannotDecideFromWire`, `nonDecision`)                                                             | INC `rerun` with the exchange                                                                                                                                                                                                                                                                                                                                           |

### 4.4 Legacy call sites (`unverified(` × 1,871)

A one-off codemod (`scripts/codemod-unverified.ts`, deleted in A8) rewrites each call site. It applies the
rules below in order. The first rule that matches wins. It prints the count for each rule, and those counts go into
the commit message for review.

| #   | Rule (source pattern)                                                                                                                                                             | Rewrite                                                                         |                              Expected sites (prototype count) |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------: |
| L1  | Enclosing `if` tests `isNonDecision(`, `cannotDecideFromWire(` or `nonDecision(`, or the text matches `/did not decide\|non-decision status/`                                     | `inconclusive(text, evidence)`                                                  |                                                          ~107 |
| L2  | First argument is a hook constant (`NO_*_HOOK`, `NO_HOOK*`, `unavailableHook`), or the enclosing `if` is `!adapter.<m>` / `!context.client` / `typeof adapter.<m> !== "function"` | `notRun(reason.control(<m>, text))`                                             |                                              ~60 + part of L3 |
| L3  | Text is `Requires (a\|an\|the)? <name>` and `<name>` is a member of `TargetAdapter`, `ClientUnderTest` or a family adapter                                                        | `notRun(reason.control(<name>, text))`                                          |                                                 ~256 incl. L2 |
| L4  | Enclosing `if` tests the result of `streamWith(` / `streams.length` / a seeded-stream lookup, or the text starts "The adapter seeded no streams" / "No seeded stream"             | `notRun(reason.fixture("seeded-streams" or "seeded-stream:<semantics>", text))` |                                                          ~134 |
| L5  | The literal (with `${…}` as `.*`) matches a text in `classified.json`                                                                                                             | the code from Table 4.5 for that text's class                                   | 94 sites; these produce all ~670 legacy-decided PS/DC records |
| L6  | Anything else                                                                                                                                                                     | `suiteError(text)`                                                              |                                                       ~1,000+ |

L6 is a deliberate decision. Those sites never fired against any product, so no evidence says whose action they
need. Today a legacy `unverified()` without a cause reads as `target` downstream (`causeOf`, `result.ts:317`; `missingRecordVerdict`, `plan.ts:439`), which blames the product by default. Under Rule 9, a
reason the suite has not typed is the suite's work, and Error is the verdict that says so honestly. The release gate
(step 0) types them. For a developer, the effect is that an L6 record reads "suite work" instead of naming an action.
They could not act on the old text either.

Applying the codemod showed two things the design had not counted. First, the call sites are not the only code that
reads a legacy outcome. About ten places combine or forward case verdicts by testing `outcome === "not-verified"`
(`worst`-style helpers such as `faultsResult`, `combine`, and the loops in `query-surface.ts` and
`consent-language-evidence.ts`). Once a call site returns a typed stop, such a test misses it and the case reads as a
pass. `tsc` does not catch this, because the union holds both forms. A-phase code therefore asks `isUndecided()` and
`undecidedText()` (in `runner.ts`, deleted with `not-verified` in A7). Second, 21 call sites passed `cause: "target"`
explicitly, and the codemod does not carry it into `suiteError`, so those records now read `suite` until a person types
the site. `scripts/codemod-l6-sites.json` records the prior cause beside each L6 site.

### 4.5 Inventory classes (`classified.json` kinds) to new codes

| Inventory kind / key                                                                                                 | New result                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fail` / refusal, required-op-absent, must-member-absent                                                             | `fail` (`violation`) on the duty record; its dependents NR `blocked-by:<duty>`                                                                                                                                                                                                |
| `fail` / adapter-refusal (PS `client_display`)                                                                       | ERR `adapter-error` (§6, row X1)                                                                                                                                                                                                                                              |
| `blocked` / `RS-11/http-contract-confirmation-on-read`, `AS-32/token-response-carries-granted-authorization-details` | NR `blocked-by:<record id of that case>`                                                                                                                                                                                                                                      |
| `control` / [ops]                                                                                                    | NR `control:<group>.<op>` per op (the first op if the call site needs one; one reason per op if it names several). Group names as in `classified.json` `controls`: deployment, clients, identities, declare, seed, owner-review, lifecycle, clock, restart, peers, app-driver |
| `pics` / item                                                                                                        | NR `input:capability:<item>` (step 4 turns the answer into N/A `capability:<item>`)                                                                                                                                                                                           |
| `optional-op` / owner-narrowing                                                                                      | NR `input:capability:owner-narrowing` where Core makes it optional (Core 1250); ERR `suite-error` where the record's trigger is unconditional (inventory `optional-op-unconditional`, release gate)                                                                           |
| `rerun`                                                                                                              | INC `rerun`                                                                                                                                                                                                                                                                   |
| `review` / key                                                                                                       | NR `input:review:<key>`, evidenceMode `judged:maker` (route)                                                                                                                                                                                                                  |
| `statement` / key                                                                                                    | NR `input:statement-list`, evidenceMode `attested`. The single `statement / should-departure` text becomes `warning` + `should-departure`                                                                                                                                     |
| `judge` / refusal-at-review                                                                                          | decided by `attributeAnswer` once step 2 lands; until then ERR `suite-error`                                                                                                                                                                                                  |
| `suite` / case-design, bookkeeping                                                                                   | ERR `suite-error`                                                                                                                                                                                                                                                             |
| `suite` / missing-case, interface-gap                                                                                | UNC `no-case`                                                                                                                                                                                                                                                                 |
| `deselect` (record-needs.tsv)                                                                                        | NR `input:capability:<item>` in step 1; N/A `capability:<item>` after step 4                                                                                                                                                                                                  |

### 4.6 Source runner (`src/source/runner.ts`)

`Status` changes from `pass | fail | not-tested` to `Verdict` with a reason for each not-tested code:

| Code                                                                                                                                   | New                            |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `owner-read-not-configured`                                                                                                            | NR `control:source.owner-read` |
| `owner-read-unavailable`, `declaration-unavailable`, `declaration-unavailable-for-record-check`, `public-endpoint-response-unverified` | INC `rerun`                    |
| `owner-record-scope-unconfirmed`                                                                                                       | NR `input:owner-record-scope`  |
| `endpoint-inventory-incomplete`                                                                                                        | NR `input:endpoint-inventory`  |
| `no-served-records`                                                                                                                    | NR `fixture:served-records`    |
| `unsupported-protocol-version`                                                                                                         | NR `input:core-version`        |
| `record-page-limit`, `cursor-size-limit`, `record-validator-error`, `repeated-record-identity`, `unsupported-stream-path`              | ERR `suite-error`              |

---

## 5. How blocked-by is computed

### 5.1 Producers

A case produces `blocked-by` in only one way: `stop.blockedBy(violation, text)`. The violation names the blocking
record and carries the observed evidence (the exchange that breaks the precondition duty). There are six producers
today, all keyed by case id, and each gets a record-id constant next to its case-id constant:

| Producer                                                             | Blocking record constant                                                                      |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `CoreContractUnavailable` (`http.ts:494`, `resource-metadata.ts:74`) | `VERSION_ASSERTION_RECORD_ID` (the record `RS-11/http-contract-confirmation-on-read` decides) |
| `TOKEN_GRANT_SHAPE_CASE` (`authorization-server.ts:379`)             | `TOKEN_GRANT_SHAPE_RECORD_ID` (AS-32)                                                         |
| `AUTHORIZATION_ENTRY_CASE` (`authorization-family-support.ts:199`)   | `AS-1` (Core 2514)                                                                            |
| `token-family.ts:1229`, `:3067` (`S10-revocation-10/...`)            | the record that case decides                                                                  |
| Step 2: every refused valid control (§6)                             | the acceptance-duty record from the registry                                                  |

A unit test asserts that, for each constant, the plan maps the named case to exactly that record id.

### 5.2 Resolution (in `assessRecords`, after every record has its first-pass verdict)

```
fold:     for each case outcome with a violation v:
            add v (with its caseId) to the violations of record v.recordId; that record contributes a fail
          recompute the verdicts of the records that received violations
resolve:  for each selected record R, for each reason blocked-by:T on R:
            T is selected and fail            → keep
            T is selected, verdict in {not-run, error, inconclusive}
                                              → replace the reason with T's reasons, text prefixed "needs <T> first: ";
                                                follow chains with a visited set
            T is not-applicable or uncovered  → reason.suiteError("blocks on <T>, which this run does not select")
            T is not in the catalogue, or a cycle is found
                                              → reason.suiteError(...)
            T is pass/warning                 → impossible after fold (the violation made T fail); assert, suite-error
          recompute R's verdict from its reasons
```

Folding is how the suite follows X.290: a Fail needs an observed violation of the requirement, and any case may
observe it. It also means a dependent can never say "blocked by RS-11" while RS-11 shows Pass. One consequence is
intended and should be visible to reviewers: a record whose own case passed becomes Fail when another case
observes it violated (for example, a read without `PDPP-Version` after RS-11's own case passed).

The fold ships in B2, not A7. A-phase commits stay free of semantic change, and in A7 resolution only checks and
redirects.

---

## 6. Refusal attribution (step 2)

### 6.1 How a case records the duty to accept

A case never writes a Core line by hand. When it sends a request it expects to succeed, it names a **request class**,
and the registry gives the duty:

```ts
// src/requirements/acceptance-duties.ts
export type RequestClass =
  | "authorization-request"      // direct or PAR, suite-built, publicly valid (Core 1222)
  | "owner-review"               // opening the review page for an accepted request
  | "owner-approval"             // the owner approves; code issuance follows
  | "token-exchange"             // approved code → token
  | "grant-issuance"             // TargetAdapter.issueGrant and siblings
  | "resource-read"              // a read inside the grant
  | "as-metadata" | "rs-metadata"
  | "lifecycle-recovery";        // Core 1717

export interface AcceptanceDuty {
  readonly requestClass: RequestClass;
  readonly stage: "public" | "authenticated" | "after-approval";
  /** The record whose text makes acceptance a duty at this stage. The catalog gives its Core line and text. */
  readonly mustAccept?: { readonly recordId: string };
  /** Core text that lets the product refuse here, and the fixture that makes the request unambiguously acceptable. */
  readonly mayRefuse?: readonly {
    readonly citation: CoreCondition;          // verbatim span + line; checked against spec-core.md by a unit test
    readonly when: "owner-dependent" | "local-policy";
    readonly fixture: string;                  // fixture:<name> the developer supplies
  }[];
}
export const ACCEPTANCE_DUTIES: readonly AcceptanceDuty[];
export function dutyFor(requestClass: RequestClass, stage: AcceptanceDuty["stage"]): AcceptanceDuty | undefined;
```

Entries this design verified against the code and Core:

| Request class / stage                 | mustAccept                                                                                       | mayRefuse                                                                                                                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| authorization-request / public        | `AS-1` (Core 2514, "Accepts selection requests…"). Validity is public (Core 1222; `AS-2a`, 2515) | none at this stage                                                                                                                                                                                           |
| authorization-request / authenticated | none                                                                                             | Core 1228 (owner-dependent eligibility released only after interaction, `access_denied`; `AS-2c`/`AS-2d`) → `fixture:owner-eligible-state`; Core 1023 (local-policy denial) → `fixture:admitted-test-client` |
| lifecycle-recovery / public           | `AS-47` (Core 1717, "MUST be able to recover lifecycle access", per the inventory)               | none                                                                                                                                                                                                         |

The builder fills the remaining classes (token-exchange, grant-issuance, resource-read, metadata, owner-approval)
with one rule. An entry gets `mustAccept` only when a catalog record's text states that duty for that request at
that stage. No such record means no `mustAccept`, and a refusal then falls to row A5 (suite-error, release gate),
never to Fail. A unit test checks every `mustAccept.recordId` exists and every `mayRefuse.citation` is verbatim in
`spec-core.md` (reuse `missingVerbatimCitations`, `spec-scan.ts:410`).

### 6.2 Inputs to the decision

- **Sent kind** (the suite knows): `valid` (publicly valid, suite-built), `owner-dependent` (publicly valid;
  acceptance depends on owner state or local policy), `invalid` (a deliberate probe; a refusal duty applies).
- **Translation** (§6.4): `direct` (the suite's own `Request`, through `family.request` or `requestCore`),
  `verified` (an adapter translated it and reported `sent`, which matches what the suite asked), `mismatch`,
  `unreported`.
- **Suite self-check**: where a Core grammar check exists for the request (selection or grant schema), the suite
  checks its own `valid` request before sending. Failure: `suite-built-invalid`.
- **Answer**, from `decodeAnswer`: `accepted` (a correlated success: code, `request_uri`, token, or decoded 2xx
  body), `refused-public` (a decided refusal before any owner interaction), `refused-in-review` (a refusal after
  interaction), `non-decision` (0, 408, 429, 5xx, a 3xx with no defined meaning), `malformed` (204, or 302 with no
  Location, where an authorization response is required; an undecodable 2xx).
- **Duty**: `dutyFor(class, stage)`.

### 6.3 State table

D = duty record (`mustAccept`), P = the probe's refusal-duty record, Dep = records that need the request to succeed.

| Row | Sent                                          | Translation      | Answer                                                      | Duty at that stage            | D / P                                                                                                              | Dep                                                                                |
| --- | --------------------------------------------- | ---------------- | ----------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| A1  | valid                                         | direct, verified | accepted                                                    | any                           | D: pass contribution                                                                                               | proceed                                                                            |
| A2  | valid                                         | direct, verified | refused-public                                              | mustAccept D                  | D: **fail** (violation: request + answer)                                                                          | NR `blocked-by:D` + violation                                                      |
| A3  | valid                                         | direct, verified | refused-in-review                                           | mustAccept D (after-approval) | D: **fail**                                                                                                        | NR `blocked-by:D`                                                                  |
| A4  | valid                                         | direct, verified | malformed                                                   | mustAccept D                  | D: **fail** ("not an authorization response", RFC 6749 §3.1, §4.1.2)                                               | NR `blocked-by:D`                                                                  |
| A5  | valid                                         | direct, verified | refused-*                                                   | no entry, or no mustAccept    | none                                                                                                               | ERR `suite-error` "no acceptance duty recorded for <class>/<stage>" (release gate) |
| B1  | owner-dependent                               | direct, verified | refused-in-review with the permitted form                   | mayRefuse (Core 1228 / 1023)  | none, **not a Fail**                                                                                               | NR `fixture:<entry.fixture>`                                                       |
| B2  | owner-dependent                               | direct, verified | refused-public with `invalid_authorization_details`         | Core 1222 public validity     | `AS-2c` (eligibility "only within authenticated review"): **fail**                                                 | NR `blocked-by:AS-2c`                                                              |
| B3  | owner-dependent                               | direct, verified | accepted                                                    | —                             | —                                                                                                                  | proceed                                                                            |
| C1  | any                                           | any              | non-decision                                                | any                           | —                                                                                                                  | INC `rerun` (request and answer in evidence)                                       |
| P1  | invalid                                       | direct           | accepted                                                    | P (refusal duty)              | P: **fail**                                                                                                        | n/a                                                                                |
| P2  | invalid                                       | direct           | refused with the required form; valid control accepted (A1) | P                             | P: pass                                                                                                            | n/a                                                                                |
| P3  | invalid                                       | direct           | refused with the wrong form; control accepted               | P                             | P: **fail**                                                                                                        | n/a                                                                                |
| P4  | invalid                                       | direct           | refused; valid control refused (A2)                         | P                             | P: NR `blocked-by:D`                                                                                               | n/a                                                                                |
| P5  | invalid                                       | direct           | refused; control non-decision                               | P                             | P: INC `rerun`                                                                                                     | n/a                                                                                |
| X1  | any                                           | mismatch         | any                                                         | any                           | ERR `adapter-error` "<member> sent <param> as <found>; the suite asked for <asked>"                                | same reason                                                                        |
| X2  | valid / owner-dependent                       | unreported       | refused-* or malformed                                      | any                           | ERR `adapter-error` "<member> translates this request; report the parameters it sent (PlayedEntry.sentParameters)" | same reason                                                                        |
| X3  | any                                           | unreported       | accepted                                                    | —                             | —                                                                                                                  | proceed (an acceptance shows no fault)                                             |
| S1  | valid                                         | any              | any                                                         | any                           | ERR `suite-error` "the suite built an invalid request: <grammar finding>"                                          | same reason                                                                        |
| K1  | a control op (member registry kind `control`) | n/a              | refused / failed                                            | none (not a Core exchange)    | —                                                                                                                  | NR `control:<op>` "the product answered HTTP <status> <code>"                      |
| K2  | a control op                                  | n/a              | non-decision                                                | none                          | —                                                                                                                  | INC `rerun`                                                                        |

These rows are the Rule 5 branches: A2–A4 and B2 are "a refusal is a Fail only when Core requires acceptance", B1
is "a refusal Core permits is not-run with a fixture reason", and X1, X2 and S1 are "a request the suite or adapter
built invalid is error". A5 and X2 apply Rule 5's limit: a Fail needs proven validity and a recorded duty (the
review panel's condition, Part 3 Rule 5). They report Error, never Fail.

`attributeAnswer` is pure: `(input) => Attribution`, where
`Attribution = proceed | { fail: BlockingViolation } | StopOutcome`. Each row has one table-driven unit test, and
each test names its row id. `docs/verdict-model.md` gets the table under "Decode before judging".

### 6.4 Adapter pass-through contract

1. **Every product call in an adapter goes through `adapterStep(member, call)`** or throws `ProductAnswer` itself.
   The adapter never maps a status to a missing input. The convenient path is the correct one.
2. **An unbound operation** is `throw stop.control(op, text)`. **A missing run value** is `stop.input(name, text)`.
   **A missing fixture** is `stop.fixture(name, text)`. These are the only "can't" signals.
3. **A translating entry reports what it sent.** `AuthorizationFamily.playedEntry` (`harness/families/authorization.ts:220`)
   gains `sentParameters(response): SentParameters | undefined`. `selectionFixture.submit` returns `sent` beside its
   `outcome`. The suite decodes the parameters it built (`authorization_details` and `client_display` are JSON
   strings in the form encoding, `authorization-family-support.ts:244-253`) and compares them structurally with
   `sent`. Equal → `verified`. Different → `mismatch`. Absent → `unreported`.
4. **Text.** The reason `text` names the member, the status and the registered error code (`reportableCode`) only.
   The product's `error_description` and body go into the `exchange` evidence, which the shareable projection already
   strips. This keeps the existing rule that only suite-owned text is published
   (`legacy-import.ts` header, `shareable.ts`). Note: `interactionGap` breaks that rule today; it quotes up to 240
   characters of `error_description`.

The three named places:

| Place                                                                                                                                                                      | Today                                                                                                                                                   | New                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `interactionGap` (`authorization-family-support.ts:385`) + `reviewFrom` (`:402`)                                                                                           | refusal → `MissingFamilyInput` text "Owner review of this request: … refused it before owner interaction (HTTP 400 …) and said …"                       | `interactionGap` deleted. `reviewFrom(family, sent: SentRequest, response, choice?)` calls `attributeAnswer` and throws its stop or blocking violation (A2/B2/C1/X2)                 |
| DC `refused()` / `step()` (`data-connect/conformance/src/data-connect-families.ts:342-359`); `describeRefusedStep` (`data-connect-adapter.ts:103`, suite `adapter.ts:201`) | `PreconditionFailed("<name> answered <status>; response body omitted.")`; the suite helper cancels the body                                             | `step` becomes `adapterStep(name, call)`; `refused()` and `lastArrangementError` deleted; `describeRefusedStep` deleted from the suite                                               |
| PS `ownerReview` (`personal-server-ts/conformance/src/vana-ps-families.ts:244-285`)                                                                                        | `!reviewed.ok` → `MissingFamilyInput("An owner review of the pending request (review answered N)")`                                                     | `throw new ProductAnswer("authorization.review", reviewed)` via `adapterStep`. The member registry maps `authorization.review` to `owner-review`, whose duty gives A2/A3 or C1       |
| PS `client_display` (`vana-ps-families.ts:675-703`, and the played entry)                                                                                                  | forwards `options.clientDisplay`, a JSON string from the suite's form encoding, into a JSON body; PS answers 400 "client_display must be…" (27 records) | The adapter `JSON.parse`s form-encoded JSON members before it builds its JSON body, and reports `sent`. Until it does, those records are X1 or X2 (`adapter-error`), never a PS Fail |

Done check for step 2 (Part 6): `rg 'stop\.(control|input|fixture)' conformance/src` in each product repo shows no
call inside a branch on `response.ok` or `status`. A product-side test in each repo stubs a 400 from the product and
asserts that the suite result is `fail` or `error`, never `not-run`.

---

## 7. Evidence mode

| Route that decides the record                                        | `evidenceMode`                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A family or legacy case observed it (protocol-visible)               | `observed`                                                                                                                                                                                                                                         |
| An `adapter-observed` case (`CaseObservation.kind`)                  | `observed`. Step 7 removes white-box hooks (Rule 8); until then the `observation.kind` stays visible on the case row                                                                                                                               |
| Statement slot, declared statement, legacy partial `statement` scope | `attested`, set at planning and kept while the record is not run                                                                                                                                                                                   |
| A screen Review item (step 6) judged by the maker                    | `judged:maker`, with judge name, capture digest and date recorded                                                                                                                                                                                  |
| A screen Review item judged by the programme owner                   | `judged:programme`. Rule: the judgement is signed by a trust-root key with role `reviewer` (`SignatureVerifier.identify`, `attestation.ts`) that is independent of the maker; the existing `reviewer-not-independent` refusal decides independence |
| An unjudged Review item                                              | `judged:maker` (the self-run route), verdict NR `input:review:<item>`                                                                                                                                                                              |

Step 1 produces `observed` and `attested` only. `judged:*` has no producer until step 6, which builds the capture
and checklist.

A screened statement does not yet turn its record into `pass` + `attested`. That needs `screenAssessment` to change
record verdicts, and `attestation.ts`'s header says today that "a statement never changes an observed outcome, a
role score or the exit code". Rule 8 and Rule 1 overrule that. The change belongs to step 7, where the statement list
format is defined. Step 1 sets the route, so the ledger already shows "Not run · needs statement-list line ·
attested".

---

## 8. Report schema, versions and consumers

### 8.1 Versions

- `assessment.json`: add `assessmentVersion: "3"`. It had no version field. The first versioned form is 3, to match
  the report.
- `report.json` / `requirements.json`: `reportVersion` changes from `"2"` to `"3"` in A8, when the legacy layer moves
  to the new vocabulary.
- `schema/assessment-3.schema.json` (new, hand-written, about 200 lines, validated with ajv, which is already a
  dependency). A unit test validates the self-test's `assessment.json` against it. A second test checks that every
  `ReasonCode` kind and every `Verdict` appear in the schema's enums. It is the contract for readers that do not
  import the suite.

### 8.2 JSON shape of one record

```json
{ "record": { "id": "AS-2a", "role": "authorization-server", "level": "normative-statement", "coreLine": 2515, "text": "…" },
  "state": "selected", "verdict": "not-run", "evidenceMode": "observed",
  "reasons": [ { "code": "blocked-by:AS-1", "text": "Needs AS-1 to pass: the AS refused a publicly valid request before owner review (HTTP 400 invalid_request)." } ],
  "caseIds": ["AS-2a/authorization-family-…"] }
{ "record": { … }, "state": "not-applicable", "caseIds": [],
  "basis": { "code": "role:data-holder", "role": "data-holder", "duty": { "dataHolder": "the app", "coreLines": ["2622-2624"], "basis": "…", "declarationSource": "…", "groupId": "A1", "groupTitle": "…" } } }
{ "record": { … }, "state": "uncovered", "why": "no-case", "text": "No case in this suite release decides this record for this role.", "caseIds": [] }
```

### 8.3 Product adapters (suite pin bump in each product repo)

Each product pins the suite by commit (`conformance/suite.env`, `PDPP_SUITE_COMMIT`) and import from
`@pdpp/conformance-suite`, linked by a script. Nothing breaks until a product bumps its pin. At the bump:

| Old adapter API                                                                                                                                                                                                                                                                                                                  | New                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `throw new MissingFamilyInput(msg)` (PS ~35 sites in `vana-ps-families.ts`, `vana-ps-resources.ts`, `vana-ps-selection.ts`; DC ~13 in `data-connect-families.ts`, `data-connect-introspection.ts`)                                                                                                                               | an unbound operation → `stop.control(op, …)`; a refused product call → `adapterStep` / `ProductAnswer` |
| `new PreconditionFailed(await describeRefusedStep(name, response))` (DC `data-connect-adapter.ts:103`)                                                                                                                                                                                                                           | `adapterStep(name, call)`                                                                              |
| DC `step()` / `refused()` / `lastArrangementError`                                                                                                                                                                                                                                                                               | `adapterStep`                                                                                          |
| Product tests asserting `result.outcome === "not-verified"` and `missingInput` (PS `test/vana-personal-server.test.ts:226-227, 407-412`, `test/vana-ps-resources.test.ts:342-377`; DC `test/data-connect-preconditions.test.ts:163-181`, `data-connect-families.test.ts:406, 881-906`, `data-connect-token-results.test.ts:180`) | assert `outcome` ∈ new verdicts and `reason.code`                                                      |
| DC `reports/data-connect.expected.json` (same checker as the self-test)                                                                                                                                                                                                                                                          | regenerate with `scripts/migrate-expectations.ts` (§9)                                                 |
| A hosted app's adapter                                                                                                                                                                                                                                                                                                           | no `MissingFamilyInput`; only the pin bump and the report regeneration                                 |

### 8.4 Pages (vana-website `/pdpp` and a hosted app's `/pdpp` page)

Both pages copy the product's `assessment.json` by product commit and redeclare the types locally:
vana-website `src/lib/pdpp-conformance.ts:22-139` and `scripts/pdpp-refresh.mjs:170-193`, and the hosted app's
report view and loader. Neither imports the suite. Each migrates in the same
PR that refreshes its report from a v3 product report:

| Page reads today                                                 | Reads instead                                                                                                    |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `records[].outcome` ∈ 7 strings; `addOutcome` throws on unknown  | `state`; for selected, `verdict`                                                                                 |
| `missingInputs[]`, assertion `missingInput` fallback             | `reasons[].text`                                                                                                 |
| `cause` (`suite` / `target`)                                     | owner of `reasons[0].code` (copy the 10-line `REASON_KINDS` table or vendor `verdict.ts`)                        |
| `otherParty`, `basis: "other-party"`                             | `basis.code === "role:data-holder"` and `basis.duty`; `scope.remainder` for scoped passes                        |
| `reason` (not-tested)                                            | `uncovered.text`                                                                                                 |
| `basis: "signed-statement"`, `signedStatements[].requirementIds` | `evidenceMode === "attested"` (badge), statements list unchanged                                                 |
| `counts.notVerified.{suite,target}`, `counts.attested`           | `counts.selected`, `counts.byEvidenceMode.attested`                                                              |
| Labels "Not verified", "Optional", "Not tested", "Other party"   | "Pass", "Warning", "Fail", "Inconclusive", "Not run", "Error"; "Not applicable (capability / role)"; "Uncovered" |

The refresh scripts validate the copied report against the vendored `assessment-3.schema.json` and refuse any
`assessmentVersion` other than `"3"`.

---

## 9. Self-test expectations migration

Today `targets/self-test.expected.json` pins only the legacy report: `numbered`, `numberedCaseEvidence`,
`governanceByRole`, `cases`, `must`, `should`, `scenarios`, `byRole` (`scripts/check-expectations.ts:84-110`). It
pins no record of `assessment.json`, so record-level regressions go unseen today.

1. **A7 adds a `records` section.** Its value is `recordId → "<verdict>|<first reason code>"`, or `"n/a|<basis code>"`,
   or `"uncovered|<why>"`. Pinning the code catches a reason that changes its class.
2. **`scripts/migrate-expectations.ts <old-expected> <old-run-dir> <new-run-dir> [--allow <file>]`** (new,
   deleted after B2) compares every key old→new against a permitted-transition table. It also reads each old case's
   cause and blocker from the old run directory, and checks they equal the owner and blocker of the new typed reason. It prints a count per
   transition and fails on any transition outside the table that has no allowlist entry. Only then does it write the
   new expected file.

   | Old                                             | Permitted new (A-phase, no semantic change)                                                                         |
   | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
   | pass                                            | pass                                                                                                                |
   | fail                                            | fail; warning only for `should`/`should-not` keys                                                                   |
   | advisory                                        | warning                                                                                                             |
   | not-applicable                                  | not-applicable                                                                                                      |
   | not-verified, UNVERIFIED                        | not-run, inconclusive, error, uncovered; not-applicable only where the old row was other-party or an unclaimed role |
   | out-of-scope, clause "not-run" (unclaimed role) | not-applicable                                                                                                      |
   | PASS / FAIL / NOT APPLICABLE                    | pass / fail / not-applicable                                                                                        |
   | identity.reportVersion "2"                      | "3"                                                                                                                 |

   Not permitted without an allowlist entry: anything → pass, and not-verified → fail. The `records` and
   `governanceByRole` sections may not change at all, and the old and new `assessment.json` must hold equal records, so a
   record-level verdict cannot flip silently either. The two legacy files must carry one record summary for every
   assessed record.
3. **B2 is the only commit that changes outcomes on purpose** (refusal → fail, violation folds). It ships an
   allowlist file. Each entry has the key, from → to, and the state-table row (A2, B2, P4, ...) or "fold:<caseId>"
   that justifies it. Review reads the allowlist, not the diff of the expected file.
4. Product baselines (`data-connect.expected.json`) use the same script at their pin bump.

---

## 10. Build plan

Every commit runs green: `pnpm typecheck`, `pnpm check`, `pnpm test` in the package, and
`bash scripts/assess-self-test.sh --out <dir outside the checkout>` + `check-expectations.ts`. A-phase commits also show that
`assessment.json` record outcome strings are byte-identical to the previous commit's run. Only the `cause` value may
change, because the interim projection derives it from the reason owner.

| Commit                                                      | Content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Done when                                                                                                                                                                        | Depends on             |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| **A1** foundation                                           | `verdict.ts` + tests (pairing, codes, round-trip, severity). `case-stop.ts` (`CaseStop`, `stop`, `needed`, `ProductAnswer`, `adapterStep`) + tests. **Expand** the `AssertionOutcome` / `CaseVerdict` unions with the new variants beside `not-verified` / `advisory`. Runner maps `CaseStop` and `ProductAnswer` (as K1/C1 only: no duty registry yet). One temporary `interimLegacyOutcome()` in `result.ts` projects new variants back to `not-verified` + `missingInput = reason.text` + `cause = owner` for both report builders. `guardFamily` proxy. New exports in `index.ts` (old exports kept). The codemod script.                                                                              | reports unchanged; new unit tests pass                                                                                                                                           | —                      |
| **A2** authorization                                        | `authorization-family*.ts`, `authorization-*.ts`, `selection-*.ts`, `consent-*.ts`, `declaration-*.ts`, `client-identity.ts` and their tests: typed reasons by hand; legacy calls in these files through the codemod                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | no `not-verified` / `MissingFamilyInput` / `unverified(` / `input(` left in the owned files                                                                                      | A1                     |
| **A3** resources and tokens                                 | `resource-*.ts`, `token-*.ts`, `query-surface.ts`, `record-*.ts`, `views.ts`, `operator-http.ts`, `passive-operator-evidence.ts`, `separated-introspection.ts`, `cross-stream-lookup.ts`, `multi-instance.ts` + tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | same                                                                                                                                                                             | A1                     |
| **A4** lifecycle and held data                              | `lifecycle-*.ts`, `owner-*.ts`, `held-data*.ts`, `hosted-client-*.ts`, `processing-*.ts`, `grant-*.ts`, `independent-recipient.ts` + tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | same                                                                                                                                                                             | A1                     |
| **A5** clients and v1                                       | `client*.ts`, `v1-*.ts`, and every remaining `src/tests` file not owned above (computed by `scripts/codemods/partition.mjs`, which prints the owner of each file and fails on overlap) + tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | same                                                                                                                                                                             | A1                     |
| **A6** harness, source, report helpers                      | `src/harness/**` except runner/case-stop (families, `lifecycle-wire-trace.ts`, `passive-findings.ts`, `owner-view-sync-evidence.ts`, `http.ts` CoreContractUnavailable → stop), `src/source/**` (§4.6), `src/report/plan.ts` legacy conversions (§4.1), `src/targets/**` + tests                                                                                                                                                                                                                                                                                                                                                                                                                           | same                                                                                                                                                                             | A1                     |
| **B1** attribution core                                     | `acceptance-duties.ts`, `adapter-members.ts` (absorbs `ARRANGEMENT_HOOKS`), `answer-attribution.ts`, `pending-errata.ts` + one test per state-table row + the citation test. No callers yet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | all row tests pass                                                                                                                                                               | A1                     |
| **A7** contract: record layer                               | Delete `not-verified`, `advisory`, `missingInput`, `cause`, string `blockedBy`, `NotVerifiedCause`, `MissingFamilyInput`, `PreconditionFailed`, `IncompleteExchange`, `describeRefusedStep`, `unverified`, the old `index.ts` exports. `RecordResult`, `AssessmentCounts`, exit code (§3.2), `assessmentVersion: "3"`, `outOfScope` folded into records, blocked-by resolution without fold (§5.2), `assessment-view.ts` / `assessment-text.ts` / `assessment-markdown.ts` / `admissions.ts` / `shareable.ts` rewritten, `schema/assessment-3.schema.json` + test. Expectations: add the `records` section through `migrate-expectations.ts`. The legacy report still goes through `interimLegacyOutcome`. | `tsc` passes with no old variant (completeness proof); `rg '"not-verified"\|missingInput\|NotVerifiedCause\|MissingFamilyInput' src` shows only `legacy-import.ts` input parsing | A2–A6 merged           |
| **A8** contract: legacy report                              | `Outcome`, `ClauseResult`, scenario verdicts, `RoleCoverage`, `summary.*`, `exitCodeFor`, `markdown.ts`, `requirements.ts` to the new vocabulary; `reportVersion: "3"`; delete `interimLegacyOutcome` and the codemod scripts; rewrite `docs/verdict-model.md` and the README/OPERATORS vocabulary; migrate every pinned section of the expectations                                                                                                                                                                                                                                                                                                                                                       | migrate script passes with no allowlist; grep shows no old vocabulary outside `legacy-import.ts`. **Built.** Left for B2: the assessment record of a legacy case that decided nothing still carries the generic `fixture:completed-observation` reason (the case's own typed reason reaches the clause and item views, not the record, so that A8 moves no record verdict or reason code); the tests keep a test-only reading of typed results in the oldest words (`test/legacy-view.ts`); the source runner keeps its own `not-tested` status                                                                                 | A7                     |
| **B2** refusal wiring                                       | runner: `ProductAnswer` → member registry → `attributeAnswer`. Authorization support: `interactionGap` deleted, `reviewFrom(sent)`, `refusalOutcome`/`judgeRefusals` take the duty. `PlayedEntry.sentParameters` + translation check. Blocked-by producers carry violations; fold enabled (§5.2). Self-test stand-ins (`src/targets/self-test-families.ts`) report `sent`. Expectations via the allowlist (§9.3).                                                                                                                                                                                                                                                                                          | allowlist reviewed; each entry cites a row; self-test passes                                                                                                                     | A8, B1                 |
| **B3-PS / B3-DC / B3-app** (product repos, one change each) | pin bump; adapter API migration (§8.3); PS `client_display` fix; product tests; regenerate reports; DC baseline via migrate script                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | product tests pass; no `stop.*` inside a non-2xx branch; the PS run shows no `adapter-error` for `client_display`                                                                | B2 on the suite branch |
| **B4-site / B4-app-page**                                   | page view migration (§8.4) with the refreshed v3 report                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | page tests pass; refresh validates against the schema                                                                                                                            | the matching B3        |

**Parallelism.** A1 first. Then **A2, A3, A4, A5, A6 and B1 run in parallel**. File ownership is disjoint: A2–A5
own disjoint `src/tests` file sets (only 3 files mix legacy and family code, and the partition script assigns each),
A6 owns `src/harness` (minus `runner.ts` / `case-stop.ts`), `src/source`, `src/targets` and `plan.ts`, and B1 creates
only new files. Shared files are touched only in A1, A7, A8 and B2: `result.ts`, `runner.ts`, `index.ts` and the
expectations. A7 → A8 → B2 run in sequence, because each edits `result.ts`. The B3 changes then run in parallel, one
per repo, and the B4 changes in parallel, one per page.

Suite commits land on an integration branch. Product and page changes follow each repo's own review rules.

---

## 11. Where the code makes a rule hard to apply as written

1. **A Fail needs a typed reason, and the decided list has none.** Part 6's done criterion asks for "a typed reason"
   on "every non-Pass", but the reason list has no code for a violation. Added `violation` (text = the fail detail).
   This is the only new code.
2. **Statements and screen judgements have no code.** Rule 11 groups worklist items as "the statement list" and "a
   screen to judge", but the decided list has no `statement` or `review` code. Used well-known input names instead
   (`input:statement-list`, `input:statement-trust-root`, `input:review:<item>`). The worklist (step 8) groups by
   those names. No new kinds.
3. **`other-role` has no honest producer.** A duty on another party is Not applicable by role (Rule 4 Part 3). A
   record whose only case belongs to another role has no eligible case, which is Uncovered (Rule 1 coverage). A
   `not-run other-role` would block the claim with no action a developer can take. **Dropped from the union.**
4. **One reason per record is too narrow.** A record decided by several cases can need several actions. Records
   carry `reasons[]`; a case carries one `reason`.
5. **Uncovered is a third selection state.** Rule 4's text names only selected and not-applicable. Part 3 and Rule 1
   make uncovered a coverage fact that does not block, so it is modelled as a state, not a verdict. Effect: 51 PS records
   and a few records of a hosted app stop blocking (inventory "Uncovered").
6. **Rule 5 "the request as sent was not valid" is not observable through a translating adapter.** The suite sees
   what it asked for, not what PS's JSON entry received. Fixed with `sentParameters`. Without it, a refusal through a
   translated entry is Error (X2), not Fail. PS plays its authorization entry (`vana-ps-families.ts:492`) and its selection fixture builds its own JSON request, so PS
   needs the adapter change before refusals on those paths can be judged.
7. **Attested pass contradicts `attestation.ts` today** ("a statement never changes an observed outcome"). Deferred
   to step 7 (§7).
8. **About 1,000 legacy call sites have no evidence for their reason.** L6 types them as `suite-error`. They are
   release-gate work (Rule 9), and that is honest but large.
9. **The name `not-run` collides** with the legacy clause outcome "not-run" (`requirements.ts:49`), which means an
   unclaimed role's case. It maps to not-applicable (§4.1).
10. **Rule 1 read literally widens the claim set** to selected SHOULD and MAY records (§3.2). PS and DC have many
    undecided SHOULD records, so exit 0 moves further away. That is correct under Rule 1, but it should be stated
    when the change ships.
11. **Error origin is approximate.** `guardFamily` tags throws from top-level adapter members as `adapter-error`. A
    throw from an object an adapter member returned (for example `review(...).finish`) reads as `suite-error`.
12. **Capability item names do not exist before step 4.** Interim item = `trigger.capability` (some are prose, e.g.
    "it supports a processing permission") or `core-<line>`. Step 4 replaces both with named PICS items, and the
    schema keeps `item` as a free token until then.
13. **Folding external violations can turn a record that passed its own case into a Fail** (§5.2). X.290 requires
    this, but reviewers should expect it in the B2 allowlist (RS-11 is the likely case on DC).
14. **The `unavailableMember` text is the target's own statement**, and §6.4 point 4 lets product prose into a
    reason. Kept, because it is the adapter author's text about their own deployment, not a protocol answer. Flagged
    for the step-8 publishing check.

---

## 12. Expect it to work because

- **The model is a closed table, not prose.** Every reason code has one verdict and one owner (`REASON_KINDS`), and
  every pairing is enforced by constructor types. The record builder has one fold order: worst-of, then level, then
  blocked-by. Nothing outside `verdict.ts` decides how a reason reads.
- **The completeness proof is mechanical.** The likeliest-wrong assumption was false (§1.2: 199 literal objects, 63
  throws, 214 `input/need`, 1,871 legacy calls, 19 casts). So the plan does not trust the helpers. A7 removes the old
  variants, and `tsc` cannot pass while any site still builds one. The remaining runtime boundaries are covered:
  product adapters by the pin bump (B3) and its tests, JSON by the schema (§8.1).
- **Every live Not verified text already has a class** (`classified.json`, 572 items), and each class maps to one
  code (§4.5). The 94 legacy sites that produced the live legacy records are typed from that evidence (L5). The rest
  are typed by high-precision rules or honestly marked suite work.
- **Outcome changes are caught, not trusted.** A-phase commits keep record outcome strings identical. A7 and A8
  migrate the pins through a transition table that allows no move to pass and no move to fail. B2, the only commit
  that changes verdicts on purpose, must justify each changed key with a state-table row.
- **The refusal table is cheap to prove.** `attributeAnswer` is pure, and each row has a test. It reuses decoders
  that exist (`decodeWireDecision`, `publicRefusal`, `classifyPublicRefusalAnswer`, `nonDecision`). Its two Core
  anchors were read in the catalog: AS-1 at 2514, and AS-2a, AS-2c and AS-2d at 2515. The Core lines in the programme
  norms (1222, 1023, 1228, 1717) come from Part 3 and the inventory. The citation test checks them against `spec-core.md`
  before any entry ships.

Check made before applying the codemod: a dry run over the tree, compared with §4.4. It found 1,906 sites in 78 files:
L1 139, L2 71, L3 5, L4 71, L5 72, L6 1,548. L3 and L4 are far below the prototype counts because they match only a
member or name the code states; a later step types the rest by hand rather than widening the rules to read prose.
