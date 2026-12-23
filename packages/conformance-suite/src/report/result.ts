// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The result model and the machine-readable report.
//
// The central design constraint: a partial pass must never read as "conformant".
// Three separate mechanisms enforce that, because any one alone can be defeated
// by a reader skimming a summary line.
//
//  1. Six verdicts (`verdict.ts`). `pass` and `fail` are the judgments. `warning` is a SHOULD departure and never
//     blocks. `inconclusive`, `not-run` and `error` record that nothing was decided, and each carries a typed reason
//     that says who acts. Not applicable is an absent trigger, shown by evidence. None of them is folded into a numerator.
//  2. The denominator is the requirement catalogue, not the executed tests. A
//     requirement with no case at all appears as `uncovered`. Coverage is
//     stated as tested/applicable, so a suite that exercises six of sixteen RS
//     requirements reports 37.5% coverage rather than "all tests passed".
//  3. No `certified` field exists, at any level. The report states what was
//     observed. Conferring status is the technical committee's act under
//     GOVERNANCE.md Section 5, and no output of this suite substitutes for it.

import type { BuildComparison } from "../harness/answering-build.ts";
import type { TargetReviewIdentity } from "../harness/adapter.ts";
import type { OrdinaryPushedConsentVerdict } from "../harness/ordinary-pushed-consent-receipt.ts";
import { redactCredentials } from "../harness/adapter.ts";
import type { ControlCall } from "../harness/control-calls.ts";
import type { RestoreStageRow } from "../harness/restore-timeline.ts";
import type { CoreCondition, Requirement, RequirementRecord, Role } from "../requirements/catalog.ts";
import { isCoreRole, REQUIREMENTS, requirementById, SPEC_SOURCE } from "../requirements/catalog.ts";
import type { EvidenceProcedure } from "../requirements/evidence-plans.ts";
import { evidenceGapNote, evidenceProcedureFor } from "../requirements/evidence-plans.ts";
import type { PartialCoverage, SpecVersion } from "../requirements/matrix.ts";
import {
  CLAUSE_MATRIX,
  clauseById,
  clausesForRequirement,
  DEFAULT_SPEC_VERSION,
  hasClauseCheck,
} from "../requirements/matrix.ts";
import type { OtherPartyDuty } from "../requirements/other-party.ts";
import { CLIENT_RECORD_COMPONENTS } from "../requirements/other-party.ts";
import { pendingErratumFor } from "../requirements/pending-errata.ts";
import { SUMMARY_RECORD_COMPONENTS } from "../requirements/summary-components.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import type { StatementAnswer, StatementAnswers } from "../requirements/statements.ts";
import { isStatementRecommendation, statementInapplicability } from "../requirements/statements.ts";
import { sourceDeclarationSlotReason } from "../source/family-statements.ts";
import { SUITE_SHA256 } from "../suite-identity.ts";
import type { capabilityConsistencyReport } from "../tests/capability-consistency.ts";
import { privateFailureAssertion, withoutFailureExchanges } from "./failure-exchange.ts";
import type { GovernanceReview } from "./governance-review.ts";
import { assessGovernanceReview } from "./governance-review.ts";
import type { AssessmentPlan, PlannedRecord } from "./plan.ts";
import { profileClaimReceipt } from "./profile-scope.ts";
import type {
  AbsentPathEvidence,
  AssessmentCounts,
  AssessmentReport,
  CapabilityBasis,
  NotApplicableRecord,
  RecordResult,
  RecordSummary,
  RecordViolation,
  RoleBasis,
  SelectedRecord,
  UncoveredRecord,
  UncoveredWhy,
} from "./record-result.ts";
import { summarizeRecord, UNCOVERED_WHY } from "./record-result.ts";
import type { ReadingToSign } from "./readings.ts";
import type { ClauseResult } from "./requirements.ts";
import { assessClause, caseRole } from "./requirements.ts";
import type { ReviewEvidence, ReviewEvidenceInput } from "./review-evidence.ts";
import { readTargetReviewIdentity, validateReviewEvidence } from "./review-evidence.ts";
import type { Outcome, RollUp } from "./roll-up.ts";
import { isOutcome, isUndecidedRollUp, reasonOfCase, sortedReasons, worstRollUp } from "./roll-up.ts";
import type {
  PlannedSection9Assertion,
  ProcessingSupportEvidence,
  Section9ScenarioEvidence,
} from "./section9-scenarios.ts";
import { buildSection9ScenarioEvidence, section9ScenarioId } from "./section9-scenarios.ts";
import type { ProductionRelease, SubjectPins } from "./subject.ts";
import type { SampledPass, TestedExample } from "./tested-example.ts";
import { sampledPass } from "./tested-example.ts";
import type {
  BlockedByCode,
  ErrorCode,
  EvidenceMode,
  NeedCode,
  Reason,
  RerunCode,
  UndecidedVerdict,
  Verdict,
} from "./verdict.ts";
import {
  blocksClaim,
  EVIDENCE_MODES,
  foldFailForLevel,
  INPUT,
  isUndecidedOutcome,
  keyOf,
  kindOf,
  reason,
  VERDICTS,
  verdictOf,
  worstVerdict,
} from "./verdict.ts";

export type { Outcome, RollUp } from "./roll-up.ts";

/**
 * A captured HTTP exchange backing a result where the case observed a wire response.
 */
export interface Evidence {
  /**
   * True on a row the harness added after the verdict was decided (a request the case's setup made, such as a token
   * exchange). Absent on a row the verdict cited itself. Counting rules must read only the unmarked rows.
   */
  readonly appended?: true;
  readonly request: {
    readonly method: string;
    readonly url: string;
    /** Authorization values are redacted before capture. */
    readonly headers: Readonly<Record<string, string>>;
  };
  readonly response: {
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    /** Truncated to keep reports reviewable; see EVIDENCE_BODY_LIMIT. */
    readonly body: string;
  };
  /** The full exchange the per-case recorder kept, secrets removed. Private pack only; never shown publicly. */
  readonly wire?: RecordedWire;
}

/** One exchange as sent and received, with only credentials removed and bodies cut at `WIRE_BODY_LIMIT`. */
export interface RecordedWire {
  readonly request: {
    readonly body?: string;
    readonly bodyTruncated?: true;
    readonly headers: Readonly<Record<string, string>>;
    /** Path and query as sent. */
    readonly target: string;
  };
  readonly response: {
    readonly body: string;
    /**
     * SHA-256 (hex) of the whole response body as received, before redaction or truncation. A case that needs a body
     * longer than the kept text compares a copy the adapter hands it with this digest, so the copy is the one the
     * recorder saw. Absent when the body was not read.
     */
    readonly bodySha256?: string;
    readonly bodyTruncated?: true;
    readonly headers: Readonly<Record<string, string>>;
  };
  /** Set when the case asked the recorder to keep the authorization code, PKCE verifier and session id (private pack only). */
  readonly variant?: string;
}

/** Largest request or response body kept per recorded exchange, in characters. */
export const WIRE_BODY_LIMIT = 8192;

/**
 * Where an evidence row came from (docs/adapter-contract.md, "Provenance"). `product-capture`: the suite captured it from
 * the product's own response. `kit-supplied`: a kit control, adapter member or binding returned it to the suite.
 */
export const EVIDENCE_ORIGINS = ["product-capture", "kit-supplied"] as const;
export type EvidenceOrigin = (typeof EVIDENCE_ORIGINS)[number];

/** A sourced observation safe to include in the report. */
export interface AssertionEvidence {
  /** True on an observation the harness added after the verdict was decided; absent on the verdict's own. */
  readonly appended?: true;
  readonly observation: string;
  /** Absent on a row recorded before the tag existed. A promoted test needs it on every deciding row. */
  readonly origin?: EvidenceOrigin;
  readonly source: string;
}

export type EvidenceOfCondition = readonly [AssertionEvidence, ...AssertionEvidence[]];

/**
 * An issuance or enforcement path the deployment declares absent and the run measured absent: the AS's own discovery
 * document does not offer it, and the AS refused a request made on it. Only a case that observed both may carry this.
 */
export interface DeclaredAbsentPath {
  readonly discovery: AssertionEvidence;
  readonly path: string;
  readonly refusal: AssertionEvidence;
}

/** A precondition duty another record owns, observed violated while this case set up. */
export interface BlockingViolation {
  readonly detail: string;
  readonly evidence: EvidenceOfCondition;
  readonly recordId: string;
}

/** The outcomes a case reaches when it decides: it passed, failed, or its duty does not apply. */
export type DecidedAssertionOutcome = ObservationProvenance &
  (
    | ({
        readonly outcome: "pass";
        readonly evidence: EvidenceOfCondition;
        /** Exchanges the case made, private pack only; never part of an assessment view. */
        readonly exchanges?: readonly Evidence[];
      } & Partial<SampledPass>)
    | {
        readonly outcome: "fail";
        readonly detail: string;
        readonly evidence: EvidenceOfCondition;
        /** Existing wire evidence, private pack only; never part of an assessment view. */
        readonly exchanges?: readonly Evidence[];
      }
    | {
        readonly outcome: "not-applicable";
        readonly condition: CoreCondition;
        readonly evidence: EvidenceOfCondition;
        /**
         * Set when the condition is not this record's trigger but the case measured an absent path (see
         * {@link DeclaredAbsentPath}). It decides nothing for the record: the record's other cases decide it, and with
         * none the record is Not run. `gap` names what the record still needs.
         */
        readonly absentPath?: DeclaredAbsentPath & { readonly gap: string };
        /** The exchanges the absence of the condition rests on, private pack only; never part of an assessment view. */
        readonly exchanges?: readonly Evidence[];
      }
  );

/** The outcomes a case reaches when it stops without a verdict on the product. Each carries a typed reason. */
export type StopAssertionOutcome = ObservationProvenance &
  (
    | {
        readonly outcome: "inconclusive";
        readonly reason: Reason<RerunCode>;
        readonly evidence?: readonly AssertionEvidence[];
      }
    | {
        readonly outcome: "not-run";
        readonly reason: Reason<BlockedByCode>;
        readonly violation: BlockingViolation;
        /** Every exchange the case made before it stopped, private pack only, so the reason can be audited. */
        readonly exchanges?: readonly Evidence[];
      }
    | {
        readonly outcome: "not-run";
        readonly reason: Reason<NeedCode>;
        readonly evidence?: readonly AssertionEvidence[];
        /**
         * Set when the case observed and passed the part of the clause it can see, and what is left is the
         * statement-scoped part only the implementer can state. `evidence` is then the observed pass. The pass
         * is not a verdict for the whole record, and a statement never replaces it.
         */
        readonly observedPass?: true;
        /**
         * The exact product text the case captured and could not judge (a reading). A signed statement closes the
         * slot only when it names every digest here; text that changed between runs has a new digest and closes nothing.
         */
        readonly readings?: readonly ReadingToSign[];
        /** Every exchange the case made before it stopped, private pack only, so the reason can be audited. */
        readonly exchanges?: readonly Evidence[];
      }
    | { readonly outcome: "error"; readonly reason: Reason<ErrorCode> }
  );

/** The assertion contract for family cases. The v2 runner's Outcome is a legacy contract. */
export type AssertionOutcome = DecidedAssertionOutcome | StopAssertionOutcome;

export interface AssertionPlanItem {
  /** The observed part of a shared requirement. */
  readonly assessedPart?: string;
  readonly caseId: string;
  /**
   * An observation made alongside the record's own cases (LEGACY_RECORD_ALONGSIDE_FAMILY). It can fail the record. A pass, a
   * not-applicable, an inconclusive or a not-run result of it changes nothing: the record stands on its own cases.
   * A full-plan run must report the row: assessPlan turns a planned row with no result into an error result (below), which counts
   * here because an error is a failure of the observation; readCases therefore leaves it out of its own missing list. A report
   * that is edited after assessment to drop the row is refused at admission (admissions.ts scopeBlockers). A run restricted to
   * selected tests leaves the item out of its plan (suite.ts restrictToGroup), so nothing is required then.
   */
  readonly failsOnly?: true;
  /** Selected only by a hosted deployment that assesses this part of a Core duty. */
  readonly hostedClientOnly?: true;
  /**
   * Set when this item is a legacy case the clause matrix links to the record
   * (`caseId` is then `<legacy caseId>@<record id>`). A sampled case can
   * pass with evidence of its examples. A case filed under another role
   * earns no credit. See `legacyPlanItems` in plan.ts.
   */
  readonly legacy?: {
    readonly caseId: string;
    readonly gapNote?: string;
    readonly otherRole?: string;
    readonly partial?: PartialCoverage;
    readonly perRecord?: true;
  };
  readonly requirement: RequirementRecord;
}

export type AssertionResult = Pick<AssertionPlanItem, "caseId"> & AssertionOutcome & ControlCallTrail;

/** The control bindings a case called (src/harness/control-calls.ts). Present only when one was called. */
export interface ControlCallTrail {
  readonly controlCalls?: readonly ControlCall[];
  /** Private infrastructure diagnostics only; never a deciding product observation. */
  readonly restoreTimeline?: readonly RestoreStageRow[];
}
/** A case's outcome joined to its plan item: what the report lists under required, should and may. */
export type AssessedAssertion = AssertionPlanItem & AssertionOutcome;

/**
 * Whether a case result is an observation. Not run counts when the case observed and passed the part it can see
 * (`observedPass`) or witnessed a blocking violation before it stopped: both are what the run saw, not a gap.
 */
export const observedSomething = (row: AssessedAssertion): boolean =>
  row.outcome === "not-run"
    ? ("observedPass" in row && row.observedPass === true) || ("violation" in row && row.violation !== undefined)
    : row.outcome !== "not-applicable";

export type SignedStatement = {
  readonly requirementIds: readonly string[];
  readonly signer: string;
  readonly statement: string;
  readonly signature: string;
} & ({ readonly kind: "self-signed" } | { readonly kind: "reviewed"; readonly reviewer: string });

export interface AssessmentSubject {
  readonly id: string;
  readonly limits: readonly string[];
  readonly version: string;
}

/** The suite that produced an assessment, apart from the Core text it assessed (`spec`). */
export interface AssessmentSuite {
  /** True when suite code differed from `revision` at run time. Null when unknown (no Git checkout). */
  readonly dirty: boolean | null;
  readonly name: string;
  /** Full commit of the suite checkout that ran, or null when it did not run from a Git checkout. */
  readonly revision: string | null;
  readonly version: string;
}

export interface ImplementationStatementMismatch {
  readonly assessedRevision: string;
  readonly reviewedRevision: string;
}

export function statementMismatchText({ reviewedRevision, assessedRevision }: ImplementationStatementMismatch): string {
  return `Implementation statement reviewed for ${reviewedRevision}, not for ${assessedRevision}`;
}

/**
 * What one case says about its record: its verdict and, unless it passed, the reason. A case outside its trigger
 * (`not-applicable`) decides nothing when other cases of the record ran, so it contributes nothing.
 */
interface Contribution {
  readonly reason?: Reason;
  readonly verdict: Verdict;
}

const PASS: Contribution = { verdict: "pass" };

function contributionOf(result: AssessedAssertion): Contribution | undefined {
  switch (result.outcome) {
    case "pass":
      return PASS;
    case "fail":
      return { verdict: "fail", reason: reason.violation(result.detail) };
    case "not-applicable":
      return;
    case "inconclusive":
    case "not-run":
    case "error":
      return { verdict: result.outcome, reason: result.reason };
    default:
      throw new Error("Unknown assertion outcome.");
  }
}

const suiteFault = (text: string): Contribution => ({ verdict: "error", reason: reason.suiteError(text) });

const REASON_KEY_SEPARATORS = /[^a-z0-9._:/-]+/gu;
const EDGE_DASHES = /^-+|-+$/gu;

/**
 * The capability item that removes a record from the claim. Until the PICS items are named (step 4) it is the trigger's
 * capability, written as one token, or `core-<line>` for a condition Core states in prose.
 */
export function capabilityItemOf({ trigger, coreLine }: Pick<RequirementRecord, "coreLine" | "trigger">): string {
  const named =
    trigger.kind === "optional-capability"
      ? trigger.capability.trim().toLowerCase().replace(REASON_KEY_SEPARATORS, "-").replace(EDGE_DASHES, "")
      : "";
  return named || `core-${trigger.kind === "unconditional" ? coreLine : trigger.coreLine}`;
}

/** The route that decides the record, read from what it still needs (Rule 8): a statement is attested, a review judged. */
function evidenceModeOf(reasons: readonly Reason[], fallback: EvidenceMode): EvidenceMode {
  for (const { code } of reasons) {
    if (kindOf(code) !== "input") {
      continue;
    }
    const key = keyOf(code) ?? "";
    if (key.startsWith("review:")) {
      return "judged:maker";
    }
    if (key === INPUT.statementList || key === INPUT.statementTrustRoot) {
      return "attested";
    }
  }
  return fallback;
}

/** The MUST record a plain statement or a MAY record rests on, when its lead-in names one. */
const governingMust = ({ leadInLine }: RequirementRecord): string | undefined =>
  CORE_RECORDS.find(({ coreLine, level }) => coreLine === leadInLine && (level === "must" || level === "must-not"))?.id;

/**
 * The level fold, in one place. A SHOULD departure and a pending erratum are Warnings and never block the claim. A MAY
 * record cannot Fail: the observed behaviour is the suite's to re-file under the governing MUST. A MUST or a normative
 * statement keeps its Fail.
 */
function foldLevel(
  record: RequirementRecord,
  verdict: Verdict,
  reasons: readonly Reason[]
): { readonly reasons: readonly Reason[]; readonly verdict: Verdict } {
  if (verdict !== "fail") {
    return { verdict, reasons };
  }
  const violation = reasons
    .filter(({ code }) => code === "violation")
    .map(({ text }) => text)
    .join("; ");
  const erratum = pendingErratumFor(record.id);
  if (erratum) {
    return { verdict: "warning", reasons: [reason.pendingErrata(erratum.issue, violation)] };
  }
  const folded = foldFailForLevel(record.level, violation, governingMust(record));
  return folded.verdict === "fail" ? { verdict, reasons } : { verdict: folded.verdict, reasons: [folded.reason] };
}

interface SelectedExtras {
  readonly brokerModel?: BrokerModel | undefined;
  readonly evidenceMode?: EvidenceMode;
  readonly examples?: readonly TestedExample[];
  readonly violations?: readonly RecordViolation[];
  readonly absentPaths?: readonly AbsentPathEvidence[];
}

function selectedRecord(
  record: RequirementRecord,
  caseIds: readonly string[],
  contributions: readonly [Contribution, ...Contribution[]],
  { brokerModel, evidenceMode = "observed", examples = [], violations = [], absentPaths = [] }: SelectedExtras = {}
): SelectedRecord {
  const decided = worstVerdict(contributions.map((contribution) => contribution.verdict) as [Verdict, ...Verdict[]]);
  const { verdict, reasons } = foldLevel(
    record,
    decided,
    sortedReasons(contributions.flatMap((contribution) => contribution.reason ?? []))
  );
  return {
    state: "selected",
    record,
    caseIds,
    verdict,
    reasons,
    evidenceMode: evidenceModeOf(reasons, evidenceMode),
    ...(verdict === "pass" && sampledPass(examples)),
    ...(violations.length > 0 && { violations }),
    ...(absentPaths.length > 0 && { absentPaths }),
    ...(brokerModel && { brokerModel }),
  };
}

const uncoveredRecord = (record: RequirementRecord, why: UncoveredWhy, text: string): UncoveredRecord => ({
  state: "uncovered",
  record,
  caseIds: [],
  why,
  text,
});

const dataHolderBasis = (duty: OtherPartyDuty): RoleBasis => ({ code: "role:data-holder", role: "data-holder", duty });

const AGGREGATE_GAP = "The required Section 8 resource-server records this aggregate is decided from.";
const PERMISSION_TEXT = "A permission (MAY): no target can fail it, so this suite release asks for no case.";
const HOSTED_DUTIES_UNDECLARED =
  "A deployment declaration identifying the service's part and the cases that observe it.";

function statementSlot(
  record: RequirementRecord,
  signedStatements: readonly SignedStatement[],
  required?: string
): SelectedRecord {
  const covering = signedStatements.filter(({ requirementIds }) => requirementIds.includes(record.id));
  // A statement-only source-declaration duty says why no exchange can settle it; a signed statement still counts as usual.
  const note = record.role === "source-declaration" ? sourceDeclarationSlotReason(record.id) : undefined;
  const reviewed = covering.some(({ kind }) => kind === "reviewed");
  const base = reviewed
    ? "Verification of the reviewed statement's signature, scope and subject"
    : `${covering.length > 0 ? "Review of the signed statement" : "Signed statement"} for ${record.id}`;
  const text = `${base}${required ? `. Statement to sign: ${required}` : ""}${note ? `. ${note}` : ""}`;
  const needed = reason.input(reviewed ? INPUT.statementTrustRoot : INPUT.statementList, text);
  return selectedRecord(record, [], [{ verdict: "not-run", reason: needed }], { evidenceMode: "attested" });
}

function capabilityRecord(
  record: RequirementRecord,
  caseIds: readonly string[],
  condition: CoreCondition,
  evidence: EvidenceOfCondition,
  shownBy: CapabilityBasis["shownBy"]
): NotApplicableRecord {
  const item = capabilityItemOf(record);
  return {
    state: "not-applicable",
    record,
    caseIds,
    basis: { code: `capability:${item}`, condition, evidence, item, shownBy },
  };
}

/** The result of each planned case of one record, and the verdicts they contribute. */
interface CaseReading {
  /** Every planned case of the record only observes it alongside (`failsOnly`): the case that decides it is not in this run. */
  readonly alongsideOnly: boolean;
  readonly brokerModel: BrokerModel | undefined;
  readonly caseIds: readonly string[];
  readonly contributions: readonly Contribution[];
  readonly results: readonly AssessedAssertion[];
}

function readCases(cases: readonly AssertionPlanItem[], assessed: ReadonlyMap<string, AssessedAssertion>): CaseReading {
  // A planned case with no assessed result is a suite fault, whatever it would have said. An alongside case that did not fail
  // decides nothing: the record keeps the verdict of its own cases. An alongside row with no result never reaches here without
  // one: assessPlan gives every planned row, alongside or not, an error result when the run reported none, so only the plan decides
  // whether a row is required (a restricted run drops it from its plan).
  const counts = ({ failsOnly }: AssertionPlanItem, result: AssessedAssertion) =>
    !failsOnly || result.outcome === "fail" || result.outcome === "error";
  const results = cases.flatMap((item) => {
    const result = assessed.get(item.caseId);
    return result && counts(item, result) ? result : [];
  });
  const missing = cases.filter(({ caseId, failsOnly }) => !(failsOnly || assessed.has(caseId)));
  return {
    alongsideOnly: cases.length > 0 && cases.every(({ failsOnly }) => failsOnly === true),
    caseIds: cases.map(({ caseId }) => caseId),
    results,
    brokerModel: results.find((result) => result.brokerModel !== undefined)?.brokerModel,
    contributions: [
      ...results.flatMap((result) => contributionOf(result) ?? []),
      ...missing.map(({ caseId }) => suiteFault(`No result for ${caseId}`)),
    ],
  };
}

/**
 * The record view of `ClauseEntry.triggerAbsentCaseIds`, as `assessClause` reads it: a Not applicable from a case that
 * measures the record's own trigger decides the record does not apply, whatever its other cases did, unless one failed.
 */
export function triggerMeasuredAbsent(record: Pick<RequirementRecord, "id">, results: readonly AssessedAssertion[]) {
  const named = clauseById(record.id)?.triggerAbsentCaseIds;
  if (!named || results.some(({ outcome }) => outcome === "fail")) {
    return;
  }
  for (const result of results) {
    if (result.outcome === "not-applicable" && !result.absentPath && named.includes(result.legacy?.caseId ?? result.caseId)) {
      return result;
    }
  }
  return;
}

/** Section 3.1: the worst verdict of the cases, folded by level. `needs` adds what the record still waits for. */
function recordFromReading(
  record: RequirementRecord,
  { alongsideOnly, brokerModel, caseIds, contributions: read, results }: CaseReading,
  needs: readonly Contribution[] = []
): RecordResult {
  const contributions = [...read, ...needs];
  if (brokerModel && !results.some((result) => result.outcome === "fail" && !result.brokerModel)) {
    // A model of the broker is not the deployed broker: whatever the model showed, the deployed duty stays open.
    const undecided = contributions.filter(({ verdict }) => verdict !== "pass" && verdict !== "fail");
    const needed = reason.input(
      INPUT.deployedBroker,
      `Evidence from the deployed broker, observed through an authorizationBroker with no model. This run used the suite's model of the broker (${BROKER_MODEL_LABELS[brokerModel]}), and a model is not the deployed broker.`
    );
    return selectedRecord(record, caseIds, [{ verdict: "not-run", reason: needed }, ...undecided], { brokerModel });
  }
  const measuredAbsent = triggerMeasuredAbsent(record, results);
  if (measuredAbsent) {
    return capabilityRecord(record, caseIds, measuredAbsent.condition, measuredAbsent.evidence, "observation");
  }
  const [head, ...tail] = contributions;
  if (!head && alongsideOnly) {
    // A restricted run kept only a case that observes this record beside the case that decides it, and nothing failed. That
    // is a run that did not select the deciding case, not a suite fault.
    return selectedRecord(record, caseIds, [
      {
        verdict: "not-run",
        reason: reason.rerun(
          `The case that decides ${record.id} was not selected in this run; the selected case (${caseIds.join(", ")}) only observes it beside that case and did not fail it. Select the deciding case and run it again.`
        ),
      },
    ]);
  }
  if (!head) {
    // Every case stood outside its trigger, or no case ran. An empty set is never Pass.
    const stood = results.flatMap((result) => (result.outcome === "not-applicable" ? [result] : []));
    const [first] = stood.filter((result) => !result.absentPath);
    if (first) {
      return capabilityRecord(record, caseIds, first.condition, first.evidence, "observation");
    }
    // Every case that stood outside its trigger measured an absent path, which decides nothing for this record.
    const [absent] = stood;
    return absent?.absentPath
      ? selectedRecord(
          record,
          caseIds,
          [{ verdict: "not-run", reason: reason.fixture("deciding-observation", absent.absentPath.gap) }],
          { absentPaths: absentPathsOf(results) }
        )
      : selectedRecord(record, caseIds, [suiteFault(`No case decided ${record.id}`)]);
  }
  const violations = results.flatMap((result) =>
    result.outcome === "fail" ? [{ caseId: result.caseId, detail: result.detail, evidence: result.evidence }] : []
  );
  const examples = results.flatMap((result) => (result.outcome === "pass" ? (result.testedOn ?? []) : []));
  return selectedRecord(record, caseIds, [head, ...tail], { examples, violations, absentPaths: absentPathsOf(results) });
}

/** The paths a record's cases measured absent, with the discovery and the refusal that showed it. */
function absentPathsOf(results: readonly AssessedAssertion[]): readonly AbsentPathEvidence[] {
  return results.flatMap((result) =>
    result.outcome === "not-applicable" && result.absentPath
      ? [
          {
            caseId: result.caseId,
            path: result.absentPath.path,
            evidence: [result.absentPath.discovery, result.absentPath.refusal] as const,
          },
        ]
      : []
  );
}

interface AssessContext {
  readonly assessed: ReadonlyMap<string, AssessedAssertion>;
  readonly signedStatements: readonly SignedStatement[];
}

/** An observed departure stands over a declaration, even when the level fold filed it as the suite's error. */
const isDecidedAgainst = (row: RecordResult): boolean =>
  row.state === "selected" &&
  (row.verdict === "fail" || row.verdict === "warning" || (row.violations?.length ?? 0) > 0);

const isPass = (row: RecordResult): boolean => row.state === "selected" && row.verdict === "pass";

const isBrokerModelRow = (row: RecordResult): boolean =>
  row.state === "selected" &&
  row.brokerModel !== undefined &&
  row.reasons.some(({ code }) => code === `input:${INPUT.deployedBroker}`);

function scopedRecord(entry: Extract<PlannedRecord, { readonly kind: "scoped" }>, ctx: AssessContext): RecordResult {
  const needs = entry.owes ?? (entry.cases.length === 0 ? "An assertion observing the service's part" : undefined);
  if (entry.cases.length === 0 && (entry.uncoveredCause ?? "suite") === "suite") {
    // With no assertion planned for the service's part, the suite owes one.
    return uncoveredRecord(entry.record, "no-case", `${needs}; the rest of this duty is ${entry.appDuty.dataHolder}'s`);
  }
  const reading = readCases(entry.cases, ctx.assessed);
  const owed: Contribution[] =
    needs && !reading.contributions.some(({ verdict }) => verdict === "fail")
      ? [{ verdict: "not-run", reason: reason.input(INPUT.hostedClientDuties, needs) }]
      : [];
  const row = recordFromReading(entry.record, reading, owed);
  return row.state === "selected"
    ? { ...row, scope: { assessedPart: entry.serviceDuty, remainder: dataHolderBasis(entry.appDuty) } }
    : row;
}

/** A declaration fills in an unobserved outcome or identifies the scope of an observed pass. */
function declaredRecord(
  entry: Extract<PlannedRecord, { readonly kind: "declared" }>,
  ctx: AssessContext
): RecordResult {
  const observed = assessEntry(entry.underlying, ctx);
  const { declaration, record, statementMismatch } = entry;
  if (observed.state === "not-applicable" || isDecidedAgainst(observed) || isBrokerModelRow(observed)) {
    return observed;
  }
  if (isPass(observed) && declaration.kind !== "other-party") {
    return observed;
  }
  const { caseIds } = observed;
  if (statementMismatch) {
    const needed = reason.input(INPUT.implementationStatement, statementMismatchText(statementMismatch));
    return selectedRecord(record, caseIds, [{ verdict: "not-run", reason: needed }], { evidenceMode: "attested" });
  }
  switch (declaration.kind) {
    case "other-party":
      return isPass(observed)
        ? selectedRecord(record, caseIds, [
            { verdict: "not-run", reason: reason.input(INPUT.hostedClientDuties, HOSTED_DUTIES_UNDECLARED) },
          ])
        : { state: "not-applicable", record, caseIds, basis: dataHolderBasis(declaration.duty) };
    case "absent-mandatory":
      return selectedRecord(record, caseIds, [{
        verdict: "fail",
        reason: reason.violation(`The deployment declares ${declaration.action} not offered (declaration.json / notOffered). Core line ${declaration.coreLine} requires this surface.`),
      }]);
    case "absent-prerequisite":
      return selectedRecord(record, caseIds, [{
        verdict: "not-run",
        reason: reason.blockedBy(declaration.recordId, `The case depends on ${declaration.action}, which the deployment declares not offered.`),
      }]);
    case "not-applicable":
      return capabilityRecord(record, caseIds, declaration.condition, declaration.evidence, "declaration");
    case "statement":
      return { ...statementSlot(record, ctx.signedStatements, declaration.statement), caseIds };
    default:
      throw new Error("Unknown declared outcome.");
  }
}

function assessEntry(entry: PlannedRecord, ctx: AssessContext): RecordResult {
  switch (entry.kind) {
    case "gap":
      return entry.cause === "suite"
        ? uncoveredRecord(entry.record, "no-case", entry.text)
        : selectedRecord(
            entry.record,
            [],
            [{ verdict: "not-run", reason: reason.input(INPUT.artifact(entry.record.role), entry.text) }]
          );
    case "aggregate":
      return uncoveredRecord(entry.record, "no-case", AGGREGATE_GAP);
    case "statement-slot":
      return statementSlot(entry.record, ctx.signedStatements);
    case "not-tested":
      return uncoveredRecord(entry.record, "no-duty", entry.reason);
    case "optional":
      return uncoveredRecord(entry.record, "permission", PERMISSION_TEXT);
    case "cases":
      return recordFromReading(entry.record, readCases(entry.cases, ctx.assessed));
    case "scoped":
      return scopedRecord(entry, ctx);
    case "declared":
      return declaredRecord(entry, ctx);
    default:
      throw new Error("Unknown planned record.");
  }
}

/** The part of a record the service observes, and who holds the rest, as the plan states them. */
function shareOf(entry: PlannedRecord): { readonly dataHolder?: string; readonly part?: string } {
  if (entry.kind === "scoped") {
    return { part: entry.serviceDuty, dataHolder: entry.appDuty.dataHolder };
  }
  return entry.kind === "declared" && entry.declaration.kind === "other-party"
    ? { dataHolder: entry.declaration.duty.dataHolder }
    : {};
}

const isUnresolved = (row: RecordResult): boolean =>
  row.state === "selected"
    ? blocksClaim(row.verdict) && row.verdict !== "fail"
    : row.state === "uncovered" && row.why === "no-case";

/** A client record passes only with its components. One that is not decided leaves the record waiting on it. */
function checkRecordComponents(
  rows: readonly RecordResult[],
  entries: readonly PlannedRecord[]
): readonly RecordResult[] {
  const byId = new Map(rows.map((row) => [row.record.id, row]));
  const shares = new Map(entries.map((entry) => [entry.record.id, shareOf(entry)]));
  const sameShare = (a: string, b: string) =>
    shares.get(a)?.part === shares.get(b)?.part && shares.get(a)?.dataHolder === shares.get(b)?.dataHolder;
  return rows.map((row) => {
    const summary = SUMMARY_RECORD_COMPONENTS[row.record.id];
    const componentIds = CLIENT_RECORD_COMPONENTS[row.record.id] ?? summary;
    if (!(row.state === "selected" && row.verdict === "pass" && componentIds)) {
      return row;
    }
    // A summary that restates a failing component fails with it.
    const failing = (summary ?? []).filter((id) => {
      const component = byId.get(id);
      return component?.state === "selected" && component.verdict === "fail";
    });
    if (failing.length > 0) {
      const { testedOn: _testedOn, sampleNote: _sampleNote, ...judgment } = row;
      return {
        ...judgment,
        verdict: "fail",
        reasons: failing.map((id) => reason.violation(`${row.record.id} restates ${id}, which fails`)),
      };
    }
    const unresolved = componentIds.flatMap((id) => {
      const component = byId.get(id);
      return component && isUnresolved(component) && sameShare(id, row.record.id) ? [component] : [];
    });
    // A summary's component that is not in this report (a run of selected cases) is not decided either.
    const absent = (summary ?? []).filter((id) => !byId.has(id));
    if (unresolved.length === 0 && absent.length === 0) {
      return row;
    }
    const { testedOn: _testedOn, sampleNote: _sampleNote, ...judgment } = row;
    return {
      ...judgment,
      verdict: "not-run",
      reasons: [
        ...unresolved.map(({ record }) =>
          reason.blockedBy(
            record.id,
            `${row.record.id} passes only with its component ${record.id}, which is not decided`
          )
        ),
        ...absent.map((id) =>
          reason.fixture("summary-component", `${row.record.id} passes only with its component ${id}, which this report does not include`)
        ),
      ],
    };
  });
}

/**
 * The members of the Section 8 aggregate (Core 1951, "A conformant resource server MUST implement this interface"): every
 * required Section 8 resource-server record the plan judges. A record the suite lists as stating no duty, a permission and
 * the aggregate itself are not members.
 */
export function isAggregateMember(entry: PlannedRecord): boolean {
  const { record } = entry;
  return (
    record.id.startsWith("8.") &&
    record.role === "resource-server" &&
    !(record.level === "should" || record.level === "should-not" || record.level === "may") &&
    entry.kind !== "aggregate" &&
    entry.kind !== "not-tested" &&
    entry.kind !== "optional"
  );
}

/** What an undecided member still waits for, in words. */
function undecidedState(row: RecordResult): string {
  if (row.state === "uncovered") {
    return "has no case in this suite release";
  }
  if (row.state !== "selected") {
    return "is not decided";
  }
  if (row.evidenceMode === "attested" && row.verdict === "not-run") {
    return "waits for a signed statement";
  }
  return `reads ${row.verdict === "not-run" ? "Not run" : row.verdict}`;
}

/**
 * Core 1951 is the conjunction of the required Section 8 duties. The aggregate fails when any required member fails, and
 * passes only when every member in the same report passes or is Not applicable. Otherwise it is Not run, with one reason
 * per undecided member. A member closed by a statement counts only where admission's signing step counts it.
 */
function decideAggregates(rows: readonly RecordResult[], entries: readonly PlannedRecord[]): readonly RecordResult[] {
  if (!entries.some(({ kind }) => kind === "aggregate")) {
    return rows;
  }
  const members = rows.filter((_, at) => {
    const entry = entries[at];
    return entry !== undefined && isAggregateMember(entry);
  });
  // A required duty observed failing contradicts the aggregate, whether the level fold files it as a Fail or as the
  // suite's error for a statement the governing MUST should carry.
  const failingRows = members.filter((row) => row.state === "selected" && (row.verdict === "fail" || (row.violations?.length ?? 0) > 0));
  const failing = failingRows.map(({ record }) => record.id);
  // The aggregate is decided by the cases that decided its members, so it names them: a decided row with no case is
  // something a reader (and the run command's check of a child's assessment) cannot trace to an observation.
  const casesOf = (decidedBy: readonly RecordResult[]) => [...new Set(decidedBy.flatMap((row) => (row.state === "selected" ? row.caseIds : [])))].sort();
  const undecided = members.filter(
    (row) =>
      !failing.includes(row.record.id) &&
      row.state !== "not-applicable" &&
      !(row.state === "selected" && row.verdict === "pass")
  );
  const decide = (row: RecordResult): RecordResult => {
    if (failing.length > 0) {
      return selectedRecord(row.record, casesOf(failingRows), [
        {
          verdict: "fail",
          reason: reason.violation(`Contradicted by observed required Section 8 records: ${failing.join(", ")}.`),
        },
      ]);
    }
    if (undecided.length > 0) {
      const [first, ...rest] = undecided.map(
        (member): Contribution => ({
          verdict: "not-run",
          reason: reason.input(
            INPUT.aggregateMember(member.record.id),
            `Core 1951 holds only when every required Section 8 record holds; ${member.record.id} ${undecidedState(member)}`
          ),
        })
      );
      return selectedRecord(row.record, [], [first as Contribution, ...rest]);
    }
    return members.length > 0
      ? selectedRecord(row.record, casesOf(members), [{ verdict: "pass" }])
      : uncoveredRecord(row.record, "no-case", AGGREGATE_GAP);
  };
  return rows.map((row, at) => (entries[at]?.kind === "aggregate" ? decide(row) : row));
}

/**
 * Section 5.2: after folding evidence, T failed: keep. T undecided: follow its reasons.
 * A case slice can omit a real Core prerequisite. This is missing suite coverage, not a
 * product error. Keep the canonical dependency available for the join to resolve.
 */
function resolveBlockedBy(
  rows: readonly RecordResult[],
  /** Records the run does not select (a role it does not claim), so a blocker among them reads as not selected. */
  unselected: readonly RecordResult[]
): readonly RecordResult[] {
  const byId = new Map([...unselected, ...rows].map((row) => [row.record.id, row]));
  const prerequisite = "suite-prerequisite:";
  const blocker = (code: Reason["code"]): string | undefined => {
    const key = keyOf(code);
    if (kindOf(code) === "blocked-by") return key;
    if (kindOf(code) === "input" && key?.startsWith(prerequisite)) return key.slice(prerequisite.length);
    return undefined;
  };
  const follow = (blocked: Reason, visited: ReadonlySet<string>): readonly Reason[] => {
    const target = blocker(blocked.code) ?? "";
    const row = byId.get(target);
    if (!row) {
      return CORE_RECORDS.some(({ id }) => id === target)
        ? [reason.input(`${prerequisite}${target}`, `The suite prerequisite ${target} is outside this case slice; run or join its case before judging this duty.`)]
        : [reason.suiteError(`Blocks on ${target}, which is not in the catalogue`)];
    }
    if (visited.has(target)) {
      return [reason.suiteError(`Blocks on ${target} through a cycle`)];
    }
    if (row.state !== "selected") {
      return kindOf(blocked.code) === "input"
        ? [blocked]
        : [reason.suiteError(`Blocks on ${target}, which this run does not select`)];
    }
    if (row.verdict === "fail") {
      return kindOf(blocked.code) === "blocked-by"
        ? [blocked]
        : [reason.blockedBy(target, `The observed failure of ${target} blocks this duty.`)];
    }
    if (!blocksClaim(row.verdict)) {
      return [reason.suiteError(`Blocks on ${target}, but no violation made that record fail`)];
    }
    return row.reasons.flatMap((inner) =>
      blocker(inner.code) !== undefined
        ? follow(inner, new Set([...visited, target]))
        : [{ code: inner.code, text: `needs ${target} first: ${inner.text}` }]
    );
  };
  return rows.map((row) => {
    if (!(row.state === "selected" && row.reasons.some(({ code }) => blocker(code) !== undefined))) {
      return row;
    }
    const reasons = sortedReasons(
      row.reasons.flatMap((each) =>
        blocker(each.code) !== undefined ? follow(each, new Set([row.record.id])) : [each]
      )
    );
    const [first, ...rest] = reasons.map(({ code }) => verdictOf(code));
    return first
      ? {
          ...row,
          reasons,
          verdict: worstVerdict([first, ...rest]),
          evidenceMode: evidenceModeOf(reasons, row.evidenceMode),
        }
      : row;
  });
}

/** Fold a witnessed violation into its governing record, without making other rows fail for it. */
function foldBlockedViolations(
  rows: readonly RecordResult[],
  assessed: Iterable<AssessedAssertion>
): readonly RecordResult[] {
  const byRecord = new Map<string, RecordViolation[]>();
  for (const row of assessed) {
    if (row.outcome !== "not-run" || !("violation" in row) || !row.violation) {
      continue;
    }
    const { recordId, detail, evidence } = row.violation;
    if (row.reason.code !== `blocked-by:${recordId}`) {
      continue;
    }
    const violations = byRecord.get(recordId) ?? [];
    violations.push({ caseId: row.caseId, detail, evidence });
    byRecord.set(recordId, violations);
  }
  return rows.map((row) => {
    if (row.state !== "selected") {
      return row;
    }
    const observed = byRecord.get(row.record.id);
    if (!observed?.length) {
      return row;
    }
    const previous = row.violations ?? [];
    const seen = new Set(previous.map((item) => JSON.stringify(item)));
    const fresh = observed.filter((item) => {
      const key = JSON.stringify(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!fresh.length) return row;
    const reasons = sortedReasons([...row.reasons, ...fresh.map(({ detail }) => reason.violation(detail))]);
    const folded = foldLevel(row.record, "fail", reasons);
    const { testedOn: _testedOn, scope: _scope, ...rest } = row;
    return {
      ...rest,
      ...folded,
      violations: [...previous, ...fresh],
      evidenceMode: evidenceModeOf(folded.reasons, row.evidenceMode),
    };
  });
}

/** Settle cross-slice dependencies only from the joined plan and its witnessed violations. */
export function settleJoinedPrerequisites(
  records: readonly RecordResult[],
  assertions: Iterable<AssessedAssertion>
): readonly RecordResult[] {
  // A record with no deciding case in any slice cannot be converted to a standalone Fail.
  const observed = [...assertions];
  const candidate = records.filter((row) => row.state === "selected" && row.caseIds.length > 0);
  const folded = new Map(foldBlockedViolations(candidate, observed).map((row) => [row.record.id, row]));
  const joined = records.map((row) => folded.get(row.record.id) ?? row);
  const summaries = joined.map((row): RecordResult => {
    const components = SUMMARY_RECORD_COMPONENTS[row.record.id];
    if (!components || row.state !== "selected" || row.verdict !== "not-run" || row.scope || row.declaredAnswer ||
      row.caseIds.length === 0 || row.reasons.length === 0 ||
      !row.reasons.every(({ code }) => code === "fixture:summary-component" ||
        components.some((id) => code === `blocked-by:${id}`))) return row;
    // A placeholder is not evidence. Rebuild only from the exact vetted, unscoped deciding assertions.
    const own: AssessedAssertion[] = [];
    for (const caseId of row.caseIds) {
      const matches = observed.filter((assertion) => assertion.caseId === caseId &&
        assertion.requirement.id === row.record.id && assertion.requirement.role === row.record.role);
      if (!matches.length || matches.some((assertion) => assertion.failsOnly || assertion.brokerModel || assertion.outcome !== "pass")) return row;
      const [first] = matches;
      if (first) own.push(first);
    }
    const rebuilt = recordFromReading(row.record, readCases(own, new Map(own.map((assertion) => [assertion.caseId, assertion]))));
    if (rebuilt.state !== "selected" || rebuilt.verdict !== "pass") return row;
    const matching = joined.filter((component) => component.record.role === row.record.role && components.includes(component.record.id));
    // Unknown or scoped parties are not interchangeable with wholly observed component rows.
    if (matching.length !== components.length || matching.some((component) =>
      component.state !== "selected" || component.scope || (component.verdict !== "pass" && component.verdict !== "fail"))) return row;
    return checkRecordComponents([rebuilt, ...matching], [])[0] ?? row;
  });
  return resolveBlockedBy(summaries, []);
}

/** Join planned records to the assessed cases. A record takes the worst verdict of its cases. */
export function assessRecords(
  entries: readonly PlannedRecord[],
  assessed: ReadonlyMap<string, AssessedAssertion>,
  signedStatements: readonly SignedStatement[],
  unselected: readonly RecordResult[] = []
): readonly RecordResult[] {
  const ctx = { assessed, signedStatements };
  const rows = foldBlockedViolations(
    entries.map((entry) => assessEntry(entry, ctx)),
    assessed.values()
  );
  return resolveBlockedBy(decideAggregates(checkRecordComponents(rows, entries), entries), unselected);
}

export const isScopedPass = (record: RecordResult): boolean =>
  record.state === "selected" && record.verdict === "pass" && record.scope !== undefined;

export function countRecords(records: readonly RecordResult[]): AssessmentCounts {
  const selected = Object.fromEntries(VERDICTS.map((verdict) => [verdict, 0])) as Record<Verdict, number>;
  const uncovered = Object.fromEntries(UNCOVERED_WHY.map((why) => [why, 0])) as Record<UncoveredWhy, number>;
  const byEvidenceMode = Object.fromEntries(EVIDENCE_MODES.map((mode) => [mode, 0])) as Record<EvidenceMode, number>;
  const notApplicable = { capability: 0, role: 0 };
  for (const row of records) {
    switch (row.state) {
      case "selected":
        selected[row.verdict] += 1;
        byEvidenceMode[row.evidenceMode] += 1;
        break;
      case "not-applicable":
        notApplicable[row.basis.code.startsWith("capability:") ? "capability" : "role"] += 1;
        break;
      case "uncovered":
        uncovered[row.why] += 1;
        break;
      default:
        throw new Error("Unknown record state.");
    }
  }
  return {
    records: records.length,
    selected,
    scopedPass: records.filter(isScopedPass).length,
    notApplicable,
    uncovered,
    byEvidenceMode,
  };
}

/**
 * Section 3.2. One selected Fail is exit 1. Exit 0 needs an identified subject, at least one selected record, every
 * selected verdict a Pass or a Warning, and no stale implementation statement. Anything else is exit 2.
 */
export function assessmentExitCode(
  subject: AssessmentSubject,
  records: readonly RecordResult[],
  statementMismatch: ImplementationStatementMismatch | undefined
): 0 | 1 | 2 {
  const selected = records.flatMap((row) => (row.state === "selected" ? [row] : []));
  if (selected.some(({ verdict }) => verdict === "fail")) {
    return 1;
  }
  const identified = subject.id.trim() && subject.version.trim();
  const complete = selected.length > 0 && selected.every(({ verdict }) => !blocksClaim(verdict));
  return identified && complete && !statementMismatch ? 0 : 2;
}

/** Keep observations (including observed failures that another record's case discovered) above product declarations. */
function hasStatementSlot(row: RecordResult, observedCases: ReadonlySet<string>): row is SelectedRecord {
  return (
    row.state === "selected" &&
    row.record.evidenceMethod === "signed-statement" &&
    row.evidenceMode === "attested" &&
    row.verdict === "not-run" &&
    !row.brokerModel &&
    !row.scope &&
    !row.violations?.length &&
    !row.caseIds.some((id) => observedCases.has(id)) &&
    row.reasons.some(({ code }) => code === `input:${INPUT.statementList}`)
  );
}

function declaredStatementRecord(row: SelectedRecord, answer: StatementAnswer): RecordResult {
  if (answer.status === "not-applicable") {
    const { condition, evidence } = statementInapplicability(row.record, answer);
    return { ...capabilityRecord(row.record, row.caseIds, condition, evidence, "declaration"), declaredAnswer: answer };
  }
  if (answer.status === "meets") {
    // Attested is a product declaration, not a Pass and not an observed verdict.
    return { ...row, declaredAnswer: answer };
  }
  const text = "The product declares that this revision does not meet the Core duty.";
  const recommendation = isStatementRecommendation(row.record);
  return {
    ...row,
    declaredAnswer: answer,
    reasons: [recommendation ? reason.shouldDeparture(text) : reason.violation(text)],
    verdict: recommendation ? "warning" : "fail",
  };
}

/** Merge a validated answer file after the observed record and aggregate folds. No answer creates a Pass. */
export function withStatementAnswers(report: AssessmentReport, file: StatementAnswers): AssessmentReport {
  const byRecord = new Map(file.answers.map((answer) => [answer.recordId, answer]));
  const observedCases = new Set(
    [...report.required, ...report.should, ...report.may].flatMap((entry) =>
      entry.outcome === "pass" ||
      entry.outcome === "fail" ||
      entry.outcome === "not-applicable" ||
      ("evidence" in entry && entry.evidence?.length) ||
      "violation" in entry
        ? [entry.caseId]
        : []
    )
  );
  const records = report.records.map((row) => {
    const answer = byRecord.get(row.record.id);
    return answer && hasStatementSlot(row, observedCases) ? declaredStatementRecord(row, answer) : row;
  });
  return {
    ...report,
    records,
    counts: countRecords(records),
    // Unsigned answers can report a failure, but cannot elevate an incomplete run into a successful assessment.
    exitCode:
      report.exitCode === 2 && records.some((row) => row.state === "selected" && row.verdict === "fail")
        ? 1
        : report.exitCode,
  };
}

function nonblankText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

// The case/adapter must independently establish that this condition is absent.
// This layer checks the exact citation and sourced evidence, not the semantics of its prose.
function samePlannedCondition(value: unknown, scheduled: CoreCondition): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const supplied = value as Partial<CoreCondition>;
  return supplied.coreLine === scheduled.coreLine && supplied.condition === scheduled.condition;
}

const redactedEvidence = (evidence: readonly AssertionEvidence[] | undefined): readonly AssertionEvidence[] =>
  (evidence ?? [])
    .filter(({ source, observation }) => nonblankText(source) && nonblankText(observation))
    .map(({ source, observation, origin }) => ({
      source: redactCredentials(source),
      observation: redactCredentials(observation),
      ...(origin && { origin }),
    }));

/**
 * The provenance rule (docs/adapter-contract.md, "Provenance"): a pass decided on a value the kit supplied is refused. The
 * deciding rows are the ones the harness did not append after the verdict. A kit-supplied row may stand beside the
 * verdict only as an appended row. A fail is not refused: a kit gains nothing by making its own product fail.
 */
export function kitSuppliedPassRefusal(caseId: string, outcome: AssertionOutcome): string | undefined {
  if (outcome.outcome !== "pass") {
    return;
  }
  // A pass reported without evidence is malformed; `vetPlannedOutcome` turns it into a suite error after this check.
  const supplied = (outcome.evidence ?? []).filter((row) => !row.appended && row.origin === "kit-supplied");
  if (supplied.length === 0) {
    return;
  }
  const sources = [...new Set(supplied.map(({ source }) => redactCredentials(source)))].join("; ");
  return `Pass refused for ${caseId}: its deciding evidence was supplied by the kit (${sources}), not captured from the product's response. The case must decide on a captured product response.`;
}

/** A stopped case, with every credential it could carry redacted from its reason and the evidence it quotes. */
function redactedStop(result: AssertionResult & { readonly outcome: UndecidedVerdict }): AssertionResult {
  const redacted = { ...result.reason, text: redactCredentials(result.reason.text) };
  switch (result.outcome) {
    case "inconclusive":
      return {
        ...result,
        reason: redacted as Reason<RerunCode>,
        ...(result.evidence && { evidence: redactedEvidence(result.evidence) }),
      };
    case "not-run":
      return "violation" in result
        ? {
            ...result,
            reason: redacted as Reason<BlockedByCode>,
            violation: {
              ...result.violation,
              detail: redactCredentials(result.violation.detail),
              evidence: redactedViolationEvidence(result.violation.evidence),
            },
          }
        : {
            ...result,
            reason: redacted as Reason<NeedCode>,
            ...(result.evidence && { evidence: redactedEvidence(result.evidence) }),
          };
    default:
      return { ...result, reason: redacted as Reason<ErrorCode> };
  }
}

function redactedViolationEvidence(evidence: EvidenceOfCondition): EvidenceOfCondition {
  const [first, ...rest] = redactedEvidence(evidence);
  return first ? [first, ...rest] : evidence;
}

/** A malformed assertion is a suite fault for this case, not a failure to produce the report. */
function vetPlannedOutcome(item: AssertionPlanItem, reported: AssertionResult): AssertionResult {
  const problem = plannedOutcomeProblem(item, reported);
  if (problem) {
    return {
      ...observationProvenance(reported),
      caseId: reported.caseId,
      outcome: "error",
      reason: reason.suiteError(problem),
    };
  }
  const refused = kitSuppliedPassRefusal(item.caseId, reported);
  if (refused) {
    return {
      ...observationProvenance(reported),
      caseId: reported.caseId,
      outcome: "error",
      reason: reason.suiteError(refused),
    };
  }
  const result = privateFailureAssertion(reported);
  if (isUndecidedOutcome(result)) {
    return redactedStop(result);
  }
  const [first, ...rest] = redactedEvidence(result.evidence);
  if (first) {
    const evidence: EvidenceOfCondition = [first, ...rest];
    return result.outcome === "fail"
      ? {
          ...result,
          detail: nonblankText(result.detail) ? redactCredentials(result.detail) : "Case reported a failure.",
          evidence,
        }
      : { ...result, evidence };
  }
  if (result.outcome === "fail" && nonblankText(result.detail)) {
    const detail = redactCredentials(result.detail.trim());
    return { ...result, detail, evidence: [{ source: item.caseId, observation: detail }] };
  }
  const missing = result.outcome === "not-applicable" ? "that the condition does not hold" : "of the observation";
  return {
    caseId: result.caseId,
    outcome: "error",
    reason: reason.suiteError(`Sourced evidence ${missing} for ${item.caseId}`),
  };
}

function plannedOutcomeProblem(item: AssertionPlanItem, result: AssertionOutcome): string | undefined {
  const { evidenceMethod, trigger } = item.requirement;
  const { legacy } = item;
  if (
    result.outcome === "pass" &&
    legacy?.partial?.scope === "sample" &&
    !(
      result.testedOn?.length &&
      result.testedOn.every(
        (example) => example.caseId === legacy.caseId && nonblankText(example.assertion) && example.exchanges.length > 0
      )
    )
  ) {
    return `Recorded examples for ${legacy.caseId} deciding ${item.requirement.id}`;
  }
  switch (result.outcome) {
    case "pass":
    case "fail":
      return evidenceMethod === "signed-statement" && !(item.hostedClientOnly && item.assessedPart)
        ? `A screened statement for ${item.caseId}`
        : undefined;
    case "not-applicable":
      if (result.absentPath) {
        // Measured absent path: outside this record's trigger on purpose; it decides nothing for the record.
        return undefined;
      }
      if (trigger.kind === "unconditional") {
        return `A verdict for the unconditional duty ${item.caseId}; no absence condition applies.`;
      }
      return samePlannedCondition(result.condition, trigger)
        ? undefined
        : `Evidence for the planned Core condition of ${item.caseId}`;
    case "inconclusive":
    case "not-run":
    case "error":
      return nonblankText(result.reason.text) ? undefined : `Named reason for ${item.caseId}`;
    default:
      return `Recognized assertion outcome for ${item.caseId}`;
  }
}

/**
 * Project case outcomes in the scope the record establishes. A declaration that settles a record carries the reason on
 * the record, so the undecided cases under it are not listed again.
 */
function publishedAssertions(
  entries: readonly PlannedRecord[],
  records: readonly RecordResult[],
  unreported: ReadonlySet<string>
) {
  const byCase = new Map(records.flatMap((row) => row.caseIds.map((id) => [id, row] as const)));
  const declared = new Set(entries.flatMap((entry) => (entry.kind === "declared" ? [entry.record.id] : [])));
  const settled = (row: RecordResult): boolean =>
    declared.has(row.record.id) &&
    (row.state === "not-applicable" ||
      (row.state === "selected" &&
        row.reasons.some(
          ({ code }) => code === `input:${INPUT.statementList}` || code === `input:${INPUT.implementationStatement}`
        )));
  return (list: readonly AssessedAssertion[]) =>
    list.flatMap((assertion) => {
      const row = byCase.get(assertion.caseId);
      // Under a settling declaration, only a case that did not run and observed nothing, or that the run reported nothing
      // for, is left out. An error, an inconclusive stop, an observed Not applicable, an observed partial pass or a
      // witnessed violation stays, so admissions judges the record on what the run saw.
      const unobservedNotRun = assertion.outcome === "not-run" && !observedSomething(assertion);
      if (row && settled(row) && (unobservedNotRun || unreported.has(assertion.caseId))) {
        return [];
      }
      const assessedPart = row?.state === "selected" ? row.scope?.assessedPart : undefined;
      const outward = withoutFailureExchanges(assertion);
      return assessedPart === undefined ? [outward] : [{ ...outward, assessedPart }];
    });
}

function caseRecordsFromPlan(plan: readonly AssertionPlanItem[]): readonly PlannedRecord[] {
  return [...Map.groupBy(plan, ({ requirement }) => requirement.id).values()].map((cases) => {
    const [first] = cases;
    if (!first) {
      throw new Error("Unreachable: an empty case group.");
    }
    return { kind: "cases", record: first.requirement, cases };
  });
}

function resultsByCaseId(plan: readonly AssertionPlanItem[], results: readonly AssertionResult[]) {
  const planned = new Set(plan.map(({ caseId }) => caseId));
  if (planned.size !== plan.length) {
    throw new Error("The assertion plan contains a repeated case ID.");
  }
  const byId = new Map<string, AssertionResult>();
  for (const result of results) {
    if (!planned.has(result.caseId) || byId.has(result.caseId)) {
      throw new Error(`Unexpected or repeated assertion result: ${result.caseId}`);
    }
    byId.set(result.caseId, result);
  }
  return byId;
}

/** A record of a role the subject does not claim: Not applicable by role, listed with every other record (Rule 11). */
const unclaimedRoleRecord = (record: RequirementRecord): NotApplicableRecord => ({
  state: "not-applicable",
  record,
  caseIds: [],
  basis: { code: `role:${record.role}`, role: record.role },
});

/** Assemble one scoped plan. A case with no result is an Error, so an omission is visible and blocks completion. */
export function buildAssessmentReport({
  subject,
  plan,
  results,
  signedStatements = [],
  inventory,
  suite,
}: {
  readonly suite?: AssessmentSuite;
  readonly subject: AssessmentSubject;
  readonly plan: readonly AssertionPlanItem[];
  readonly results: readonly AssertionResult[];
  readonly signedStatements?: readonly SignedStatement[];
  /** The record-level plan. Without it, each distinct requirement in `plan` is one record. */
  readonly inventory?: Pick<AssessmentPlan, "entries" | "outOfScope" | "implementationStatement" | "statementMismatch">;
}): AssessmentReport {
  const byId = resultsByCaseId(plan, results);
  const required: AssessedAssertion[] = [];
  const should: AssessedAssertion[] = [];
  const may: AssessedAssertion[] = [];
  const assessed = new Map<string, AssessedAssertion>();
  const unreported = new Set<string>();
  for (const item of plan) {
    const reported = byId.get(item.caseId);
    if (!reported) {
      unreported.add(item.caseId);
    }
    const { level } = item.requirement;
    const result: AssertionResult = reported
      ? vetPlannedOutcome(item, reported)
      : { caseId: item.caseId, outcome: "error", reason: reason.suiteError(`Result for ${item.caseId}`) };
    const assertion: AssessedAssertion = { ...result, ...item };
    assessed.set(item.caseId, assertion);
    if (level === "should" || level === "should-not") {
      should.push(assertion);
    } else if (level === "may") {
      may.push(assertion);
    } else {
      required.push(assertion);
    }
  }
  const entries = inventory?.entries ?? caseRecordsFromPlan(plan);
  const unclaimed = (inventory?.outOfScope ?? []).map(unclaimedRoleRecord);
  const decided = assessRecords(entries, assessed, signedStatements, unclaimed);
  const records = catalogueOrder([...decided, ...unclaimed]);
  const reportAssertions = publishedAssertions(entries, decided, unreported);
  return {
    assessmentVersion: "3",
    subject,
    ...(suite && { suite }),
    spec: SPEC_SOURCE,
    ...(inventory?.implementationStatement && { implementationStatement: inventory.implementationStatement }),
    ...(inventory?.statementMismatch && { statementMismatch: inventory.statementMismatch }),
    required: reportAssertions(required),
    should: reportAssertions(should),
    may: reportAssertions(may),
    signedStatements,
    records,
    counts: countRecords(records),
    exitCode: assessmentExitCode(subject, records, inventory?.statementMismatch),
  };
}

/** Records in Core order, the order the plan lists them. A record outside the catalogue keeps its place at the end. */
function catalogueOrder(records: readonly RecordResult[]): readonly RecordResult[] {
  const position = new Map(CORE_RECORDS.map(({ id }, index) => [id, index] as const));
  const placeOf = (row: RecordResult) => position.get(row.record.id) ?? CORE_RECORDS.length;
  return [...records].sort((a, b) => placeOf(a) - placeOf(b));
}

/** Declared probe coverage. Reports carry labels only, never target captures. */
export interface DeploymentObservation {
  readonly adapterId: string;
  readonly configurationDigest?: string;
  readonly failureDomains: readonly string[];
  readonly operationSurfaces: readonly string[];
  readonly storageSurfaces: readonly string[];
  readonly unverified?: readonly string[];
}

export type BrokerModel = "broker-metadata-only" | "broker-data-access-check";

/** What each suite model of the broker does, as a report reader sees it. A model is never the deployed broker. */
export const BROKER_MODEL_LABELS: Readonly<Record<BrokerModel, string>> = {
  "broker-metadata-only": "the broker's metadata check only (metadata HEAD)",
  "broker-data-access-check": "broker with a data-access check (a broker change not yet released)",
};

interface ObservationProvenance {
  readonly brokerModel?: BrokerModel;
  readonly configurationDigest?: string;
  readonly provenanceNote?: string;
  readonly wireTraceSource?: "live" | "seeded";
}

export function observationProvenance(observation: ObservationProvenance | undefined): ObservationProvenance {
  const { brokerModel, wireTraceSource, configurationDigest, provenanceNote } = observation ?? {};
  return {
    ...(brokerModel && { brokerModel }),
    ...(wireTraceSource && { wireTraceSource }),
    ...(configurationDigest && { configurationDigest }),
    ...(provenanceNote && { provenanceNote }),
  };
}

export interface CaseObservation extends ObservationProvenance {
  readonly deployment?: DeploymentObservation;
  readonly kind: "protocol-visible" | "adapter-observed";
}

export type CaseScope =
  | { readonly requirementId: string; readonly clauseId?: never }
  | { readonly requirementId?: never; readonly clauseId: string };

/** Why a case did or did not apply: the Core condition and the evidence for it, or a declaration the run disproved. */
export interface CaseApplicability {
  readonly condition?: CoreCondition;
  readonly contradiction?: string;
  readonly evidence?: readonly AssertionEvidence[];
  /** A narrower case was inapplicable; name the independent observation still needed for the wider record. */
  readonly recordEvidenceGap?: string;
  /** The case measured the path it covers absent: discovery does not offer it and a request on it was refused. */
  readonly declaredAbsentPath?: DeclaredAbsentPath;
}

/**
 * What a case body returns beside Pass, Fail and Not applicable: the typed outcomes of NORMS v3 Rule 4. A Warning is the
 * case-level SHOULD departure.
 */
export type TypedCaseVerdict = { readonly evidence?: readonly Evidence[] } & (
  | { readonly outcome: "warning"; readonly reason: Reason<"should-departure"> }
  | { readonly outcome: "inconclusive"; readonly reason: Reason<RerunCode> }
  | { readonly outcome: "not-run"; readonly reason: Reason<BlockedByCode>; readonly violation: BlockingViolation }
  | {
      readonly outcome: "not-run";
      readonly reason: Reason<NeedCode>;
      readonly observedPass?: true;
      /** The product text the case captured and could not judge; carried to the record's assertion (`readings` there). */
      readonly readings?: readonly ReadingToSign[];
    }
  | { readonly outcome: "error"; readonly reason: Reason<ErrorCode> }
);

/** A private result for a single duty, apart from the case's aggregate verdict. */
export interface CaseVerdictForRecord {
  /** Ordered saved observation, consumed only by the ordinary PAR case's 6.12-23 link. Not wire evidence. */
  readonly savedOrdinaryPushedConsent?: OrdinaryPushedConsentVerdict;
  readonly applicability?: CaseApplicability;
  readonly detail?: string;
  readonly evidence?: readonly Evidence[];
  /** The record's own provenance, when it differs from the case's (a pass bound to the build that answered). */
  readonly observation?: ObservationProvenance;
  readonly observedPass?: true;
  readonly outcome: Outcome;
  readonly readings?: readonly ReadingToSign[];
  /** The typed reason of a Warning, Inconclusive, Not run or Error outcome. Absent for the others. */
  readonly reason?: Reason;
  /** The violated precondition duty of a Not run that is blocked by another record. */
  readonly violation?: BlockingViolation;
}

export type CaseResult = CaseScope & {
  /** Present when the case's applicability was decided from a Core condition. */
  readonly applicability?: CaseApplicability;
  /** Stable case identifier, e.g. "RS-2/stream-not-in-grant". */
  readonly caseId: string;
  readonly outcome: Outcome;
  /** What the case asserted, in one line. */
  readonly assertion: string;
  /** Why the outcome is what it is, for Pass, Fail and Not applicable. The typed outcomes carry `reason` instead. */
  readonly detail?: string;
  /** Why a Warning, Inconclusive, Not run or Error case decided as it did: a code that says who acts, and suite text. */
  readonly reason?: Reason;
  /** The violated precondition duty of a Not run that is blocked by another record's Fail. */
  readonly violation?: BlockingViolation;
  readonly evidence?: readonly Evidence[];
  /** The class, message and first stack lines of an error the case threw that was not a stop. Private results only. */
  readonly thrown?: { readonly message: string; readonly name: string; readonly stack: string };
  /** The shareable projection retains HTTP statuses without retaining any HTTP text. */
  readonly httpStatuses?: readonly number[];
  readonly durationMs?: number;
  readonly observation?: CaseObservation;
  readonly byRecord?: Readonly<Record<string, CaseVerdictForRecord>>;
  /** The control bindings the case called: which operation, through which binding, when, and how it ended. */
  readonly controlCalls?: ControlCallTrail["controlCalls"];
  readonly restoreTimeline?: ControlCallTrail["restoreTimeline"];
  /** Shareable receipt for a passing case linked to a sampled duty. */
  readonly testedExample?: TestedExample;
};

/**
 * A MUST-level clause under a requirement that no case exercises.
 *
 * Listing the clause and its gap ties each incomplete numbered requirement
 * back to the missing executable evidence.
 */
export interface UncoveredClause {
  readonly clauseId: string;
  /** The missing hook, fixture, or capability. Never empty for a MUST. */
  readonly gapNote: string;
}

/** A Section 9 item and the executable evidence supporting its result. */
export interface RequirementResult {
  /** Result from this item's cases, including registered cases missing from the run. */
  readonly caseOutcome: RollUp;
  readonly cases: readonly CaseResult[];
  /** Every clause mapped to this requirement, in matrix order. */
  readonly clauseIds: readonly string[];
  readonly missingCaseIds: readonly string[];
  /** Combined result from the registered cases and the role's mapped MUST clauses. */
  readonly outcome: RollUp;
  /** Why the outcome is not a Pass: the deciding cases' reasons, worst first. Empty for Pass, Not applicable and Uncovered. */
  readonly reasons: readonly Reason[];
  readonly requirement: Requirement;
  /** The subset of `clauseIds` that are MUST-level with no case. */
  readonly uncoveredMustClauses: readonly UncoveredClause[];
}

export interface RoleCoverage {
  /** Requirements that apply to this target (total minus `notApplicable`). */
  readonly applicable: number;
  /** Requirements whose Core condition is absent, with evidence. */
  readonly notApplicable: number;
  readonly role: Role;
  /** Requirements defined for the role in the catalogue. */
  readonly total: number;
  /** Requirements no case in this suite release decides. They never read as tested. */
  readonly uncovered: number;
  /** Applicable requirements by verdict. Only Pass, Warning and Fail count as tested. */
  readonly verdicts: Readonly<Record<Verdict, number>>;
}

/** The requirements a role's coverage counts as tested: those a case decided, whatever the verdict. */
export const testedCount = ({ verdicts }: Pick<RoleCoverage, "verdicts">): number =>
  verdicts.pass + verdicts.warning + verdicts.fail;

/**
 * Clause counts at the revision the run reported against.
 *
 * Separate from `RoleCoverage` because the two answer different questions and
 * conflating them is the overclaim this suite exists to prevent. Role coverage
 * counts Section 9 ITEMS, which are one-line precis; this counts the normative
 * CLAUSES behind them. A run can test every applicable item and still have
 * reached a minority of the clauses those items summarize, and only this number
 * says so.
 *
 * It is stated with the report because a coverage count is meaningful only when its
 * spec revision is named.
 */
export interface ClauseCoverage {
  /** MUST-level clauses whose roll-up is `pass` across all in-scope roles they bind. */
  readonly mustClausesPassed: number;
  readonly mustTotal: number;
  /**
   * MUST-level clauses with at least one registered case. A "has a case"
   * count: it says the suite reaches the clause, NOT that the clause passed
   * (a partial or skipped clause counts here).
   */
  readonly mustWithCase: number;
  /** MUST-level clauses with no registered Core case, including Source-only checks. */
  readonly mustWithoutCase: number;
  /** MUST-level clauses linked to the separate Source declaration runner. This is suite reach. */
  readonly mustWithSourceCheck: number;
  readonly specVersion: SpecVersion;
  /** Clauses in force at this revision, after supersession. */
  readonly total: number;
}

export interface ConformanceReport {
  /**
   * Once per run: the build the server under test reported in its health reply, against the build the run declares it
   * measured. Holds for every record of the report. Absent when the target names neither.
   */
  readonly answeringBuild?: BuildComparison;
  /** An optional worksheet consistency diagnostic, outside every Core coverage count. */
  readonly capabilityConsistency?: ReturnType<typeof capabilityConsistencyReport>;
  /** Cases for clauses with no Section 9 item. */
  readonly clauseCases: readonly CaseResult[];
  /** Clause-level counts at `specVersion`. */
  readonly clauseCoverage: ClauseCoverage;
  readonly coverage: readonly RoleCoverage[];
  /** Combined clause evidence by claimed role. Human findings never change executable coverage. */
  readonly evidenceReadiness: readonly RoleEvidenceReadiness[];
  readonly governanceReview: GovernanceReview;
  readonly processingProfileClaim: ReturnType<typeof profileClaimReceipt>;
  /** Present when the run assessed its records: the same result per record as `assessment.json` carries. */
  readonly records?: readonly RecordSummary[];
  readonly reportVersion: "3";
  readonly requirements: readonly RequirementResult[];
  /** Human-review evidence, kept separate from executable case results. */
  readonly reviewEvidence: readonly ReviewEvidence[];
  readonly run: {
    readonly startedAt: string;
    readonly selectedCaseId?: string;
    readonly finishedAt: string;
    /** Whether SOURCE_DATE_EPOCH fixed the run timestamps. */
    readonly timestampsFixed: boolean;
  };
  readonly sampledPasses?: readonly (SampledPass & { readonly clauseId: string; readonly role: Role })[];
  readonly section9Scenarios: readonly Section9ScenarioEvidence[];
  readonly spec: typeof SPEC_SOURCE;
  /**
   * The spec revision this report’s clause inventory was selected at.
   */
  readonly specVersion: SpecVersion;
  /** The suite that ran. `revision` and `dirty` are null when the run was not from a Git checkout. */
  readonly suite: {
    readonly dirty: boolean | null;
    readonly name: string;
    readonly revision: string | null;
    readonly sha256: string;
    readonly version: string;
  };
  /**
   * The one-line honest summary. Deliberately NOT a boolean: a caller asking
   * "did it pass" must confront coverage, because a run with zero failures and
   * 30% coverage is not the same claim as a complete run.
   */
  readonly summary: {
    /** MUST-level Section 9 items that failed. A failed SHOULD item is a Warning. */
    readonly failedRequirements: readonly string[];
    /** Items with a SHOULD departure: they never block a claim. */
    readonly warningRequirements: readonly string[];
    /** Items whose cases ran and could not decide. Run them again. */
    readonly inconclusiveRequirements: readonly string[];
    /** Items that need a control, an input or a fixture, or another record's duty. */
    readonly notRunRequirements: readonly string[];
    /** Items the suite, an adapter or a case broke on. */
    readonly errorRequirements: readonly string[];
    /** Items no case in this suite release decides. */
    readonly uncoveredRequirements: readonly string[];
    /** True only when every applicable Section 9 MUST and MUST clause passed executable cases. */
    readonly allApplicableMustsTestedAndPassed: boolean;
    /** MUST clauses with observed failures, including those absent from Section 9. */
    readonly failedMustClauses: readonly string[];
    /** Known gaps in executable proof. Review evidence is reported separately. */
    readonly incompleteMustClauses: readonly { readonly clauseId: string; readonly result: ClauseResult }[];
    /**
     * Registered cases the run did not report that no requirement result lists, such as cases
     * under a standalone clause. A listed id is never dropped for lack of a matching requirement.
     */
    readonly unattributedMissingCaseIds: readonly string[];
  };
  readonly target: {
    readonly id: string;
    readonly version: string;
    readonly baseUrl: string;
    /** The release that serves production, as the deployer records it. */
    readonly production?: ProductionRelease;
    readonly reviewIdentity?: TargetReviewIdentity;
    readonly roles: readonly Role[];
    /** The exact subject the run assesses. Review evidence binds to it. */
    readonly subject?: SubjectPins;
  };
  /**
   * MUST-level clauses with no case that ALSO roll up to no Section 9 item, so
   * no `RequirementResult` lists them.
   *
   * Without this field those clauses count in `clauseCoverage.mustUncovered`
   * and then appear nowhere: the reader sees the denominator grow and cannot
   * find out which obligations moved it, and the `gapNote` naming the missing
   * hook is unreachable. The report lists them so the clause denominator always has an auditable source.
   */
  readonly unmappedMustClauses: readonly UncoveredClause[];
}

export interface RoleEvidenceReadiness {
  readonly failed: number;
  readonly notApplicable: number;
  readonly pending: number;
  readonly reviewed: number;
  readonly role: Role;
  readonly tested: number;
}

export const EVIDENCE_BODY_LIMIT = 4096;

/**
 * What a numbered item's cases roll up to. A failure dominates everything; an outcome that decided nothing dominates a
 * pass; all Not applicable is Not applicable. An item with no case is Uncovered, and a registered case the run did not
 * report keeps the item at Inconclusive at best: run it again.
 */
export function rollUpOutcome(cases: readonly CaseResult[], hasMissingCases = false): RollUp {
  if (cases.length === 0) {
    return hasMissingCases ? "inconclusive" : "uncovered";
  }
  return worstRollUp(
    cases.map(({ outcome }) => outcome),
    hasMissingCases ? "inconclusive" : "not-applicable"
  );
}

/** The reasons an item's deciding cases give, worst first: only suite text, never the target's own. */
function reasonsOfOutcome(
  outcome: RollUp,
  cases: readonly CaseResult[],
  missingCaseIds: readonly string[] = []
): readonly Reason[] {
  if (outcome === "pass" || outcome === "not-applicable" || outcome === "uncovered") {
    return [];
  }
  const found = cases.filter((c) => c.outcome === outcome).flatMap((c) => reasonOfCase(c) ?? []);
  const missing =
    outcome === "inconclusive" && missingCaseIds.length > 0
      ? [reason.rerun(`Registered cases not reported in this run: ${missingCaseIds.join(", ")}.`)]
      : [];
  return sortedReasons([...found, ...missing]);
}

function coverageForRole(role: Role, results: readonly RequirementResult[]): RoleCoverage {
  const forRole = results.filter((r) => r.requirement.role === role);
  const notApplicable = forRole.filter((r) => r.outcome === "not-applicable").length;
  const uncovered = forRole.filter((r) => r.outcome === "uncovered").length;
  const verdicts = Object.fromEntries(
    VERDICTS.map((verdict) => [verdict, forRole.filter((r) => r.outcome === verdict).length])
  ) as Record<Verdict, number>;
  return {
    role,
    total: forRole.length,
    applicable: forRole.length - notApplicable,
    notApplicable,
    uncovered,
    verdicts,
  };
}

function clauseEvidenceOutcome(
  result: ClauseResult,
  review: ReviewEvidence["outcome"] | undefined,
  method: EvidenceProcedure["method"] | undefined
): keyof Omit<RoleEvidenceReadiness, "role"> {
  if (result === "fail" || review === "fail") {
    return "failed";
  }
  if (result === "pass") {
    return "tested";
  }
  const reviewOnly = method === "deployment-review" || method === "specification-review";
  if (review === "pass" && reviewOnly) {
    return "reviewed";
  }
  if (result === "not-applicable" || (review === "not-applicable" && reviewOnly)) {
    return "notApplicable";
  }
  return "pending";
}

/** An omitted revision is recorded as unknown (null), never as a clean build. */
function reportSuite(suite: Parameters<typeof buildReport>[0]["suite"]): ConformanceReport["suite"] {
  return { ...suite, revision: suite.revision ?? null, dirty: suite.dirty ?? null, sha256: SUITE_SHA256 };
}

/**
 * Build the report from the cases a run produced.
 *
 * Requirements absent from `cases` are materialised as Uncovered here rather
 * than omitted: that is mechanism (2) above, and it is why the denominator
 * cannot drift when someone deletes a test.
 */
export function buildReport(input: {
  readonly suite: {
    readonly dirty?: boolean | null;
    readonly name: string;
    readonly revision?: string | null;
    readonly version: string;
  };
  readonly target: ConformanceReport["target"];
  readonly run: ConformanceReport["run"];
  readonly cases: readonly CaseResult[];
  readonly reviewEvidence?: ReviewEvidenceInput;
  readonly processingSupport?: ProcessingSupportEvidence;
  readonly plannedSection9Assertions?: readonly PlannedSection9Assertion[];
  /** The complete registered case catalogue, independent of the cases selected for execution. */
  readonly registeredCases?: readonly { readonly caseId: string; readonly observation?: CaseObservation }[];
  /** Defaults to the adopted revision, so an existing caller is unaffected. */
  readonly specVersion?: SpecVersion;
}): ConformanceReport {
  const specVersion = input.specVersion ?? DEFAULT_SPEC_VERSION;
  const scopedRoles = new Set(validateTargetRoles(input.target.roles));
  validateTargetIdentity(input.target);
  const { id, version, baseUrl } = input.target;
  const reviewIdentity = readTargetReviewIdentity(input.target.reviewIdentity);
  const { subject, production } = input.target;
  const target = {
    id,
    version,
    baseUrl,
    roles: [...scopedRoles],
    ...(reviewIdentity && { reviewIdentity }),
    ...(subject && { subject }),
    ...(production && { production }),
  };
  const reviewEvidence = input.reviewEvidence
    ? validateReviewEvidence(input.reviewEvidence, target, SPEC_SOURCE.sha256)
    : [];
  const byRequirement = new Map<string, CaseResult[]>();
  const casesById = new Map<string, CaseResult>();
  const clauseCases: CaseResult[] = [];
  const registeredIds = input.registeredCases && new Set(input.registeredCases.map(registeredCaseId));
  for (const observed of input.cases) {
    const c = againstDeployedBroker(observed);
    const role = assertCaseScope(c);
    if (!scopedRoles.has(role)) {
      continue;
    }
    if (casesById.has(c.caseId)) {
      throw new Error(`Duplicate case ID "${c.caseId}".`);
    }
    if (!isOutcome(c.outcome)) {
      throw new Error(`Case "${c.caseId}" has an unrecognized outcome.`);
    }
    casesById.set(c.caseId, c);
    if (c.requirementId === undefined) {
      clauseCases.push(c);
      continue;
    }
    const list = byRequirement.get(c.requirementId) ?? [];
    list.push(c);
    byRequirement.set(c.requirementId, list);
  }

  const clausesInForce = CLAUSE_MATRIX;
  const mustClauses = clausesInForce.filter((c) => c.level === "must");
  const reviewByScope = new Map(
    reviewEvidence
      .filter((packet) => packet.clauseId !== undefined)
      .map((packet) => [`${packet.clauseId}/${packet.role}`, packet.outcome])
  );
  const assessedClauses = clausesInForce
    .filter((clause) => clause.level === "must" || clause.partial)
    .map((clause) => ({
      clause,
      ...assessClause(clause, casesById, scopedRoles, reviewByScope),
    }));
  const assessments = assessedClauses.filter(({ clause }) => clause.level === "must");
  const sampledPasses = assessedClauses.flatMap(({ clause, applicableByRole }) =>
    applicableByRole.flatMap(({ role, testedOn }) => {
      const sample = sampledPass(testedOn ?? []);
      return sample ? [{ clauseId: clause.clauseId, role, ...sample }] : [];
    })
  );
  const mustById = new Map(assessments.map((assessment) => [assessment.clause.clauseId, assessment]));
  const missingRegistered = (input.registeredCases ?? []).filter(({ caseId }) => !casesById.has(caseId));
  const requirements: RequirementResult[] = REQUIREMENTS.filter((r) => scopedRoles.has(r.role)).map((requirement) => {
    const cases = byRequirement.get(requirement.id) ?? [];
    const clauses = clausesForRequirement(requirement.id);
    const missingCaseIds = missingRegistered
      .filter(({ caseId }) => registeredScope(caseId) === requirement.id)
      .map(({ caseId }) => caseId);
    const caseOutcome = rollUpOutcome(cases, missingCaseIds.length > 0);
    const mustResults = clauses.flatMap(({ clauseId }) => {
      const assessed = mustById.get(clauseId)?.applicableByRole.find(({ role }) => role === requirement.role);
      return assessed ? [assessed] : [];
    });
    const outcome = requirementOutcome(
      requirement,
      caseOutcome,
      mustResults.map(({ result }) => result)
    );
    return {
      requirement,
      outcome,
      caseOutcome,
      missingCaseIds,
      reasons: requirementReasons(requirement, outcome, cases, missingCaseIds, mustResults),
      cases,
      clauseIds: clauses.map((c) => c.clauseId),
      uncoveredMustClauses: clauses
        .filter((c) => c.level === "must" && !hasClauseCheck(c))
        .map((c) => ({ clauseId: c.clauseId, gapNote: evidenceGapNote(c) ?? "" })),
    };
  });

  const plannedAssertions =
    input.registeredCases?.flatMap(({ caseId, observation }) =>
      section9ScenarioId(caseId) ? [{ caseId, kind: observation?.kind ?? ("protocol-visible" as const) }] : []
    ) ?? input.plannedSection9Assertions;
  const section9Scenarios = buildSection9ScenarioEvidence(
    [...casesById.values()],
    scopedRoles,
    input.processingSupport,
    plannedAssertions,
    reviewEvidence
  );
  const coverage = [...scopedRoles].map((role) => coverageForRole(role, requirements));

  const byOutcome = (wanted: RollUp) => requirements.filter((r) => r.outcome === wanted).map((r) => r.requirement.id);
  const applicableMusts = requirements.filter((r) => r.requirement.level === "must" && r.outcome !== "not-applicable");
  const attributed = new Set(requirements.flatMap((r) => r.missingCaseIds));
  const unattributedMissingCaseIds = missingRegistered
    .filter(({ caseId }) => {
      const role = caseRole(caseId);
      return !attributed.has(caseId) && (role === undefined || scopedRoles.has(role));
    })
    .map(({ caseId }) => caseId);
  // Keep a Warning visible when the numbered item also has an incomplete case or MUST clause.
  const warningCases = [...casesById.values()].filter((c) => c.outcome === "warning");

  // Counted over the whole revision, not over the roles in scope: the question
  // "how much of the spec does this suite reach" is about the suite, and
  // scoping it to the target's roles would let a single-role run report a
  // flattering clause number that says nothing about the suite's reach.
  const mustWithCase = mustClauses.filter((clause) => clause.caseIds.length > 0).length;
  const mustWithSourceCheck = mustClauses.filter((clause) => (clause.externalCheckIds?.length ?? 0) > 0).length;

  const mustClausesPassed = assessments.filter(({ result }) => result === "pass").length;
  const failedMustClauses = assessments.filter(({ result }) => result === "fail").map(({ clause }) => clause.clauseId);
  const incompleteMustClauses = assessments
    .filter(({ result }) => isUndecidedRollUp(result))
    .map(({ clause, result }) => ({ clauseId: clause.clauseId, result }));
  const reviewedClauses = new Set<string>();
  const evidenceReadiness = [...scopedRoles].map((role) => {
    const counts = { role, tested: 0, reviewed: 0, notApplicable: 0, pending: 0, failed: 0 };
    for (const { clause, applicableByRole } of assessments) {
      const assessed = applicableByRole.find((entry) => entry.role === role);
      if (!assessed) {
        continue;
      }
      const review = reviewByScope.get(`${clause.clauseId}/${role}`);
      const method = evidenceProcedureFor(clause)?.method;
      const outcome = clauseEvidenceOutcome(assessed.result, review, method);
      counts[outcome] += 1;
      if (outcome === "reviewed" && method === "deployment-review") {
        reviewedClauses.add(`${clause.clauseId}/${role}`);
      }
    }
    return counts;
  });

  const governanceReview = assessGovernanceReview(
    evidenceReadiness,
    requirements,
    section9Scenarios,
    input.registeredCases,
    casesById,
    reviewIdentity !== undefined,
    reviewedClauses
  );

  // Uncovered MUSTs that no requirement roll-up will list, because they
  // summarize to no Section 9 item. Reported here so a growing denominator is
  // always traceable to named clauses carrying their own gap notes.
  const unmappedMustClauses = mustClauses
    .filter((c) => !hasClauseCheck(c) && c.requirementIds.length === 0)
    .map((c) => ({ clauseId: c.clauseId, gapNote: evidenceGapNote(c) ?? "" }));

  return {
    reportVersion: "3",
    suite: reportSuite(input.suite),
    processingProfileClaim: profileClaimReceipt(input.processingSupport),
    spec: SPEC_SOURCE,
    specVersion,
    clauseCoverage: {
      specVersion,
      total: clausesInForce.length,
      mustTotal: mustClauses.length,
      mustWithCase,
      mustWithoutCase: mustClauses.length - mustWithCase,
      mustWithSourceCheck,
      mustClausesPassed,
    },
    unmappedMustClauses,
    target,
    run: input.run,
    coverage,
    requirements,
    clauseCases,
    section9Scenarios,
    ...(sampledPasses.length > 0 && { sampledPasses }),
    reviewEvidence,
    evidenceReadiness,
    governanceReview,
    summary: {
      failedRequirements: requirements
        .filter((r) => r.outcome === "fail" && r.requirement.level === "must")
        .map((r) => r.requirement.id),
      warningRequirements: [
        ...new Set([...byOutcome("warning"), ...warningCases.flatMap((c) => c.requirementId ?? [])]),
      ],
      inconclusiveRequirements: byOutcome("inconclusive"),
      notRunRequirements: byOutcome("not-run"),
      errorRequirements: byOutcome("error"),
      uncoveredRequirements: byOutcome("uncovered"),
      allApplicableMustsTestedAndPassed: allApplicableMustsTestedAndPassed({
        wholeRun: !input.run.selectedCaseId,
        registeredIds,
        resultIds: [...casesById.keys()],
        attributedMissingCaseIds: [...attributed],
        inScope: (caseId) => {
          const role = caseRole(caseId);
          return role === undefined || scopedRoles.has(role);
        },
        applicableMusts,
        incompleteMustClauses,
        failedMustClauses,
        section9Scenarios,
        unattributedMissingCaseIds,
      }),
      failedMustClauses,
      incompleteMustClauses,
      unattributedMissingCaseIds,
    },
  };
}

/**
 * The report with the records the run assessed, as `assessment.json` states them. `report.json` and `requirements.json`
 * both read this one record set, so a record has one verdict, one set of reasons and one basis in every file.
 */
export function withAssessedRecords(
  report: ConformanceReport,
  assessment: Pick<AssessmentReport, "records"> | undefined
): ConformanceReport {
  return assessment ? { ...report, records: assessment.records.map(summarizeRecord) } : report;
}

/**
 * The report's complete-pass gate. Every registered case must have a result and no omission may be
 * left unaccounted for: a registered case that no numbered requirement or clause slot claims still
 * counts as missing evidence.
 */
export function allApplicableMustsTestedAndPassed(parts: {
  readonly wholeRun: boolean;
  /** Registered cases that a numbered requirement claims. That requirement's outcome carries their absence. */
  readonly attributedMissingCaseIds?: readonly string[];
  /** Whether a registered case belongs to a role this run claims. Defaults to every case. */
  readonly inScope?: (caseId: string) => boolean;
  readonly registeredIds: ReadonlySet<string> | undefined;
  readonly resultIds: readonly string[];
  readonly applicableMusts: readonly { readonly outcome: string }[];
  readonly incompleteMustClauses: readonly unknown[];
  readonly failedMustClauses: readonly unknown[];
  readonly section9Scenarios: readonly { readonly assertions: readonly { readonly verdict: string }[] }[];
  readonly unattributedMissingCaseIds: readonly string[];
}): boolean {
  const { registeredIds } = parts;
  const resulted = new Set(parts.resultIds);
  const dispositioned = new Set(parts.attributedMissingCaseIds ?? []);
  const inScope = parts.inScope ?? (() => true);
  return (
    parts.wholeRun &&
    registeredIds !== undefined &&
    parts.resultIds.every((caseId) => registeredIds.has(caseId)) &&
    // Coverage is checked here, not left to the caller's classification of what is missing.
    [...registeredIds].every((caseId) => resulted.has(caseId) || !inScope(caseId) || dispositioned.has(caseId)) &&
    parts.applicableMusts.length > 0 &&
    parts.applicableMusts.every((r) => r.outcome === "pass" || r.outcome === "warning") &&
    parts.incompleteMustClauses.length === 0 &&
    parts.failedMustClauses.length === 0 &&
    parts.unattributedMissingCaseIds.length === 0 &&
    parts.section9Scenarios.every((scenario) =>
      scenario.assertions.every(({ verdict }) => verdict === "pass" || verdict === "not-applicable")
    )
  );
}

/**
 * A case that ran against the suite's model of the broker observed the model, not the deployed broker. Its failure is
 * Not run for want of the deployed broker, as the assessment record for it is, so the diagnostic report and its exit
 * code agree with the record.
 */
function againstDeployedBroker(result: CaseResult): CaseResult {
  const model = result.observation?.brokerModel;
  if (!(model && result.outcome === "fail")) {
    return result;
  }
  return {
    ...result,
    outcome: "not-run",
    reason: reason.input(
      INPUT.deployedBroker,
      `Against the suite's model of the broker (${BROKER_MODEL_LABELS[model]}), not the deployed broker: ${result.assertion}`
    ),
  };
}

/** The CLI exit code for a report: 1 failures, 0 complete pass, 2 no failures but incomplete. */
export function exitCodeFor(
  report: Pick<ConformanceReport, "summary" | "target"> &
    Partial<Pick<ConformanceReport, "run" | "capabilityConsistency">> & {
      readonly reviewEvidence: readonly Pick<ReviewEvidence, "outcome">[];
    }
): 0 | 1 | 2 {
  if (
    report.capabilityConsistency?.outcome === "fail" ||
    report.summary.failedRequirements.length > 0 ||
    report.summary.failedMustClauses.length > 0 ||
    report.reviewEvidence.some((packet) => packet.outcome === "fail")
  ) {
    return 1;
  }
  return report.run &&
    report.run.selectedCaseId === undefined &&
    report.target.reviewIdentity &&
    report.summary.allApplicableMustsTestedAndPassed
    ? 0
    : 2;
}

/**
 * The command line's exit from the diagnostic report's exit and the assessment's: a failure in either fails the run (1);
 * otherwise anything short of a clean pass in either leaves it incomplete (2).
 */
export function combineExitCodes(legacy: number, assessed: number): 0 | 1 | 2 {
  if (legacy === 1 || assessed === 1) {
    return 1;
  }
  return legacy === 0 && assessed === 0 ? 0 : 2;
}

/** Validate untyped JSON and JavaScript adapters before selecting or running any cases. */
export function validateTargetRoles(roles: readonly Role[]): readonly Role[] {
  if (!Array.isArray(roles) || roles.length === 0 || roles.some((role) => !isCoreRole(role))) {
    throw new Error("Target roles must contain at least one known PDPP Core role.");
  }
  if (new Set(roles).size !== roles.length) {
    throw new Error("Target roles must not repeat a role.");
  }
  return roles;
}

function validateTargetIdentity(target: ConformanceReport["target"]): void {
  if (
    !(typeof target.id === "string" && target.id.trim() && typeof target.version === "string" && target.version.trim())
  ) {
    throw new Error("A report requires the target ID and deployed version.");
  }
  const url = URL.parse(target.baseUrl);
  if (!(url && ["http:", "https:"].includes(url.protocol)) || url.username || url.password || url.search || url.hash) {
    throw new Error("Target base URL must be an HTTP URL without credentials, a query, or a fragment.");
  }
}

/**
 * A numbered item's result. A failure stands, except that a Fail on a SHOULD item is a Warning (a SHOULD departure never
 * blocks a claim). Otherwise any case or MUST clause that decided nothing keeps the item undecided, at the most severe
 * of them; an item whose cases and clauses all decided keeps its cases' result.
 */
function requirementOutcome(requirement: Requirement, caseOutcome: RollUp, mustResults: readonly RollUp[]): RollUp {
  if (requirement.retired) {
    return "not-applicable";
  }
  const parts = [caseOutcome, ...mustResults];
  if (parts.includes("fail")) {
    return requirement.level === "should" ? "warning" : "fail";
  }
  const unresolved = parts.filter(isUndecidedRollUp);
  return unresolved.length > 0 ? worstRollUp(unresolved) : caseOutcome;
}

/** Why an item reads as it does: its deciding cases' reasons, and those of the MUST clauses that decided it. */
function requirementReasons(
  requirement: Requirement,
  outcome: RollUp,
  cases: readonly CaseResult[],
  missingCaseIds: readonly string[],
  mustResults: readonly { readonly reasons: readonly Reason[]; readonly result: RollUp }[]
): readonly Reason[] {
  const failed = cases.some((c) => c.outcome === "fail") || mustResults.some(({ result }) => result === "fail");
  if (outcome === "warning" && requirement.level === "should" && failed) {
    const departure = reasonsOfOutcome("fail", cases).map(({ text }) => text);
    return sortedReasons([
      foldFailForLevel(requirement.level, departure.join("; ") || `${requirement.id} observed a departure.`).reason,
      ...reasonsOfOutcome("warning", cases),
    ]);
  }
  return sortedReasons([
    ...reasonsOfOutcome(outcome, cases, missingCaseIds),
    ...mustResults.filter(({ result }) => result === outcome).flatMap(({ reasons }) => reasons),
  ]);
}

/** The numbered item or standalone clause a registered case id is filed under. */
const registeredScope = (caseId: string): string => caseId.split("/", 1)[0] ?? "";

/** Look up the requirement a case names, failing loudly on a typo'd ID. */
function assertRequirementExists(requirementId: string): Requirement {
  const requirement = requirementById(requirementId);
  if (!requirement) {
    throw new Error(
      `Case references unknown requirement "${requirementId}". Requirement IDs must exist in the Core Section 9 catalogue.`
    );
  }
  return requirement;
}

function registeredCaseId({ caseId }: { readonly caseId: string }): string {
  const scope = caseId.split("/", 1)[0] ?? "";
  assertCaseScope(requirementById(scope) ? { caseId, requirementId: scope } : { caseId, clauseId: scope });
  return caseId;
}

/** Run a case within its numbered item or its standalone clause's wire role. */
export function assertCaseScope(candidate: CaseScope & { readonly caseId: string }): Role {
  const scope = candidate.requirementId ?? candidate.clauseId;
  if (!candidate.caseId.startsWith(`${scope}/`)) {
    throw new Error(`Case "${candidate.caseId}" must be named under "${scope}".`);
  }
  if (candidate.requirementId !== undefined) {
    const requirement = assertRequirementExists(candidate.requirementId);
    if (requirement.retired) {
      throw new Error(`Case "${candidate.caseId}" belongs to a retired Section 9 item.`);
    }
    return requirement.role;
  }
  const clause = clauseById(candidate.clauseId);
  const roles = clause?.role.filter(isCoreRole);
  const role = roles?.[0];
  if (
    !(
      role &&
      roles?.length === 1 &&
      clause &&
      clause.requirementIds.length === 0 &&
      clause.caseIds.includes(candidate.caseId)
    )
  ) {
    throw new Error(`Case "${candidate.caseId}" must be registered under a standalone clause with one wire role.`);
  }
  return role;
}

export type { AssessmentCounts, AssessmentReport, RecordResult } from "./record-result.ts";
