// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The result model and the machine-readable report.
//
// The central design constraint: a partial pass must never read as "conformant".
// Three separate mechanisms enforce that, because any one alone can be defeated
// by a reader skimming a summary line.
//
//  1. Four outcomes plus `advisory`. `pass`/`fail` are the only judgments; Not verified
//     records an ABSENCE of evidence and Not applicable an absent trigger, shown by
//     evidence. Neither is ever folded into a numerator.
//  2. The denominator is the requirement catalogue, not the executed tests. A
//     requirement with no case at all appears as `not-verified`. Coverage is
//     stated as tested/applicable, so a suite that exercises six of sixteen RS
//     requirements reports 37.5% coverage rather than "all tests passed".
//  3. No `certified` field exists, at any level. The report states what was
//     observed. Conferring status is the technical committee's act under
//     GOVERNANCE.md Section 5, and no output of this suite substitutes for it.

import type { TargetReviewIdentity } from "../harness/adapter.ts";
import { redactCredentials } from "../harness/adapter.ts";
import type { CoreCondition, Requirement, RequirementRecord, Role } from "../requirements/catalog.ts";
import { isCoreRole, REQUIREMENTS, requirementById, SPEC_SOURCE } from "../requirements/catalog.ts";
import type { ImplementationStatement } from "../requirements/declared-outcomes.ts";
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
import { sourceDeclarationSlotReason } from "../source/family-statements.ts";
import { SUITE_SHA256 } from "../suite-identity.ts";
import type { RefusedStatement, SlotAttestation } from "./attestation.ts";
import type { GovernanceReview } from "./governance-review.ts";
import { assessGovernanceReview } from "./governance-review.ts";
import { interimLegacyOutcome } from "./interim-legacy.ts";
import type { AssessmentPlan, PlannedRecord } from "./plan.ts";
import { profileClaimReceipt } from "./profile-scope.ts";
import type { ClauseResult } from "./requirements.ts";
import { assessClause, caseRole } from "./requirements.ts";
import type { ReviewEvidence, ReviewEvidenceInput } from "./review-evidence.ts";
import { readTargetReviewIdentity, validateReviewEvidence } from "./review-evidence.ts";
import type {
  PlannedSection9Assertion,
  ProcessingSupportEvidence,
  Section9ScenarioEvidence,
} from "./section9-scenarios.ts";
import { buildSection9ScenarioEvidence, section9ScenarioId } from "./section9-scenarios.ts";
import type { ProductionRelease, SubjectPins } from "./subject.ts";
import type { SampledPass, TestedExample } from "./tested-example.ts";
import { sampledPass } from "./tested-example.ts";
import type { BlockedByCode, ErrorCode, NeedCode, Reason, RerunCode } from "./verdict.ts";

/**
 * The outcome of a single conformance case.
 *
 * - `pass`: the target demonstrated the required behaviour.
 * - `fail`: the case observed a violation. The report records its normative level and detail.
 * - `advisory`: the target met every MUST the case checks, but did not follow a
 *   SHOULD-level recommendation the case also observed. NOT a conformance
 *   failure and never counted as one. It exists because collapsing a SHOULD into
 *   `fail` overstates the finding — a reader acting on it would report a
 *   conforming implementation as non-conformant — while collapsing it into
 *   `pass` discards a real observation. RFC 2119 separates the two levels, and
 *   so does this report.
 * - `not-applicable`: the Core condition that triggers the duty is absent, shown by
 *   evidence (a role manifest or verified metadata). A flag or a missing capability
 *   declaration never produces it.
 * - `not-verified`: the case could not be judged. It names the missing input and
 *   whether the suite or the target must supply it. This also covers a requirement
 *   no case asserts yet, which is a suite gap.
 */
export type Outcome = "pass" | "fail" | "advisory" | "not-applicable" | "not-verified";

/**
 * A captured HTTP exchange backing a result where the case observed a wire response.
 */
export interface Evidence {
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
}

/** A sourced observation safe to include in the report. */
export interface AssertionEvidence {
  readonly observation: string;
  readonly source: string;
}

export type EvidenceOfCondition = readonly [AssertionEvidence, ...AssertionEvidence[]];

/** A precondition duty another record owns, observed violated while this case set up. */
export interface BlockingViolation {
  readonly detail: string;
  readonly evidence: EvidenceOfCondition;
  readonly recordId: string;
}

/**
 * Today's family-case outcomes. `not-verified` stays until the call sites move to the typed outcomes (NORMS v3 Rule 4)
 * and `interimLegacyOutcome` is deleted.
 */
export type LegacyAssertionOutcome = ObservationProvenance &
  (
    | ({ readonly outcome: "pass"; readonly evidence: EvidenceOfCondition } & Partial<SampledPass>)
    | { readonly outcome: "fail"; readonly detail: string; readonly evidence: EvidenceOfCondition }
    | { readonly outcome: "not-applicable"; readonly condition: CoreCondition; readonly evidence: EvidenceOfCondition }
    | {
        readonly outcome: "not-verified";
        readonly missingInput: string;
        /** The assertion whose failure or absence prevents this one from being judged. */
        readonly blockedBy?: string;
        /**
         * Who must act. `target`: the subject did not supply an input. `suite`: this suite
         * lacks a case, or its harness failed. Absent means `target`.
         */
        readonly cause?: NotVerifiedCause;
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
    | { readonly outcome: "not-run"; readonly reason: Reason<BlockedByCode>; readonly violation: BlockingViolation }
    | { readonly outcome: "not-run"; readonly reason: Reason<NeedCode> }
    | { readonly outcome: "error"; readonly reason: Reason<ErrorCode> }
  );

/** The assertion contract for family cases. The v2 runner's Outcome is a legacy contract. */
export type AssertionOutcome = LegacyAssertionOutcome | StopAssertionOutcome;

export type NotVerifiedCause = "suite" | "target";

export interface AssertionPlanItem {
  /** The observed part of a shared requirement. */
  readonly assessedPart?: string;
  readonly caseId: string;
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

export type AssertionResult = Pick<AssertionPlanItem, "caseId"> & AssertionOutcome;
/** A vetted result: the report builder projects the typed stop outcomes through `interimLegacyOutcome` first. */
export type LegacyAssertionResult = Pick<AssertionPlanItem, "caseId"> & LegacyAssertionOutcome;
export type AssessedAssertion = AssertionPlanItem & LegacyAssertionOutcome;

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

/**
 * `not-tested` is a Core record that states no duty of its own. It is never Pass or Fail, and it is not a
 * suite gap. It still blocks a complete verdict, as Not verified does.
 *
 * `optional` is a MAY record with no case: a permission no target can fail. It is never Pass or Fail, never a suite
 * gap, and never blocks a verdict. The report counts and lists it, so the permission is shown, not hidden.
 *
 * `other-party` is a duty that falls on another party in this deployment: the target declares that it holds no record
 * payload and names who does, and Core places the duty on whoever holds the data. It is never Pass or Fail and it is
 * not Not applicable, which needs a Core condition shown false. It is counted on its own, outside the subject's
 * verdict, and cites the Core lines and the declaration. An observed pass of the service part keeps the app duty.
 */
export type RecordOutcome =
  | "pass"
  | "fail"
  | "not-applicable"
  | "not-verified"
  | "not-tested"
  | "optional"
  | "other-party";

/** The one honest outcome of one in-scope Core record. */
export interface RecordAssessment extends Partial<SampledPass> {
  /** Account model used by the deciding case; the deployed duty stays open until the Account change ships. */
  readonly accountModel?: AccountModel;
  /** The part judged in this assessment, when the app's part remains outside it. */
  readonly assessedPart?: string;
  /** How the outcome arose. `no-case` and `external-artifact` are Not verified before any case ran. */
  readonly basis:
    | "cases"
    | "account-model"
    | "stale-declaration"
    | "no-case"
    | "signed-statement"
    | "aggregate"
    | "external-artifact"
    | "not-tested"
    | "optional"
    | "other-party"
    | "declared-inapplicable";
  /** For Not verified: assertions that block the judgment, such as a failed version assertion. */
  readonly blockedBy?: readonly string[];
  readonly caseIds: readonly string[];
  /** For Not verified: whose action is missing. */
  readonly cause?: NotVerifiedCause;
  /** For Not applicable from a target declaration: the Core condition and the evidence it is false. */
  readonly declaredInapplicability?: {
    readonly condition: CoreCondition;
    readonly evidence: readonly [AssertionEvidence, ...AssertionEvidence[]];
  };
  /** For Not verified: the inputs that are missing. */
  readonly missingInputs: readonly string[];
  /** For Other party: whose duty it is, the Core lines that place it there, and the declaration it rests on. */
  readonly otherParty?: OtherPartyDuty;
  readonly outcome: RecordOutcome;
  /** Why a record is not tested directly or can be settled only by a statement. */
  readonly reason?: string;
  readonly record: RequirementRecord;
  /** For a signed-statement slot: the statement text the maker must sign. */
  readonly requiredStatement?: string;
}

export interface AssessmentCounts {
  /** In-scope records covered by at least one signed statement. Shown beside the outcomes, never scored. */
  readonly attested: number;
  readonly fail: number;
  readonly inScope: number;
  readonly notApplicable: number;
  /** In-scope records that state no duty and have a stated reason. Never a suite gap. */
  readonly notTested: number;
  readonly notVerified: { readonly suite: number; readonly target: number };
  /** In-scope MAY records with no case. Shown beside the outcomes; a permission is neither Pass nor a suite gap. */
  readonly optional: number;
  /** In-scope records whose duty falls on another party in this deployment. Counted apart, never a Pass. */
  readonly otherParty: number;
  readonly outOfScope: number;
  readonly pass: number;
  /** Scoped passes among required records, which qualify the subject verdict. */
  readonly requiredScopedPass: number;
  readonly scopedPass: number;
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

export interface AssessmentReport {
  readonly attestationScreenedAt?: string;
  readonly counts: AssessmentCounts;
  readonly exitCode: 0 | 1 | 2;
  readonly implementationStatement?: ImplementationStatement;
  readonly may: readonly AssessedAssertion[];
  /** Records of roles the subject does not claim. Listed, never Not applicable. */
  readonly outOfScope: readonly RequirementRecord[];
  /** One entry per in-scope record. */
  readonly records: readonly RecordAssessment[];
  /** Statements the screen refused, with each reason. Present only after `screenAssessment`. */
  readonly refused?: readonly RefusedStatement[];
  readonly required: readonly AssessedAssertion[];
  readonly should: readonly AssessedAssertion[];
  readonly signedStatements: readonly SignedStatement[];
  /** The slots that accepted statements closed. Present only after `screenAssessment`; absent means unscreened. */
  readonly slots?: readonly SlotAttestation[];
  readonly spec: typeof SPEC_SOURCE;
  readonly statementMismatch?: ImplementationStatementMismatch;
  readonly subject: AssessmentSubject;
  /** The suite checkout that ran. Present on every assessment the run path builds. */
  readonly suite?: AssessmentSuite;
}

const isRequiredLevel = (level: RequirementRecord["level"]) =>
  !(level === "should" || level === "should-not" || level === "may");

/**
 * Another party's duty is outside the subject's verdict: it neither fails the subject nor completes it. A report whose
 * every required record is another party's is never complete.
 */
function assessmentExitCode(subject: AssessmentSubject, records: readonly RecordAssessment[]): 0 | 1 | 2 {
  const required = records.filter(({ outcome }) => outcome !== "other-party");
  if (required.some(({ outcome }) => outcome === "fail")) {
    return 1;
  }
  const identified = subject.id.trim() && subject.version.trim();
  const complete =
    required.length > 0 && required.every(({ outcome }) => outcome === "pass" || outcome === "not-applicable");
  return identified && complete ? 0 : 2;
}

/** A valid failure outranks an unresolved child, which outranks a pass. All-inapplicable is inapplicable. */
function worstOutcome(outcomes: readonly AssertionOutcome["outcome"][]): RecordOutcome {
  if (outcomes.includes("fail")) {
    return "fail";
  }
  if (outcomes.length === 0 || outcomes.includes("not-verified")) {
    return "not-verified";
  }
  return outcomes.every((outcome) => outcome === "not-applicable") ? "not-applicable" : "pass";
}

const causeOf = (assertion: AssessedAssertion, omitted: ReadonlySet<string>): NotVerifiedCause =>
  omitted.has(assertion.caseId) || (assertion.outcome === "not-verified" && assertion.cause === "suite")
    ? "suite"
    : "target";

function unverifiedRecord(
  record: RequirementRecord,
  basis: RecordAssessment["basis"],
  cause: NotVerifiedCause,
  missingInput: string
): RecordAssessment {
  return { record, basis, caseIds: [], outcome: "not-verified", cause, missingInputs: [missingInput] };
}

function notTestedRecord(record: RequirementRecord, reason: string): RecordAssessment {
  return { record, basis: "not-tested", caseIds: [], outcome: "not-tested", missingInputs: [], reason };
}

function optionalRecord(record: RequirementRecord): RecordAssessment {
  return { record, basis: "optional", caseIds: [], outcome: "optional", missingInputs: [] };
}

function otherPartyRecord(
  record: RequirementRecord,
  duty: OtherPartyDuty,
  caseIds: readonly string[]
): RecordAssessment {
  return { record, basis: "other-party", caseIds, outcome: "other-party", missingInputs: [], otherParty: duty };
}

function statementSlot(record: RequirementRecord, signedStatements: readonly SignedStatement[]): RecordAssessment {
  const covering = signedStatements.filter(({ requirementIds }) => requirementIds.includes(record.id));
  // A statement-only source-declaration duty says why no exchange can settle it; a signed statement still counts as usual.
  const reason = record.role === "source-declaration" ? sourceDeclarationSlotReason(record.id) : undefined;
  const withReason = (assessment: RecordAssessment): RecordAssessment =>
    reason === undefined ? assessment : { ...assessment, reason };
  if (covering.some(({ kind }) => kind === "reviewed")) {
    return withReason(
      unverifiedRecord(
        record,
        "signed-statement",
        "suite",
        "Verification of the reviewed statement's signature, scope and subject"
      )
    );
  }
  const input = covering.length > 0 ? "Review of the signed statement" : "Signed statement";
  return withReason(unverifiedRecord(record, "signed-statement", "target", `${input} for ${record.id}`));
}

function caseRecord(
  record: RequirementRecord,
  cases: readonly AssertionPlanItem[],
  assessed: ReadonlyMap<string, AssessedAssertion>,
  omitted: ReadonlySet<string>
): RecordAssessment {
  // A planned case with no assessed result is a suite fault, whatever it would have said.
  const missing = cases.filter(({ caseId }) => !assessed.has(caseId));
  const results = cases.flatMap(({ caseId }) => assessed.get(caseId) ?? []);
  // Missing cases are a suite fault, but an observed failure still wins.
  const outcome = worstOutcome([
    ...results.map((result) => result.outcome),
    ...missing.map(() => "not-verified" as const),
  ]);
  const base = { record, basis: "cases" as const, caseIds: cases.map(({ caseId }) => caseId), outcome };
  const unresolved = results.flatMap((result) => (result.outcome === "not-verified" ? [result] : []));
  const accountModel = results.find((result) => result.accountModel !== undefined)?.accountModel;
  if (accountModel && !results.some((result) => result.outcome === "fail" && !result.accountModel)) {
    return {
      ...base,
      basis: "account-model",
      outcome: "not-verified",
      cause: "target",
      accountModel,
      missingInputs: [
        `Evidence from the deployed Account, observed through an authorizationBroker with no model. This run used the suite's model of Account (${ACCOUNT_MODEL_LABELS[accountModel]}), and a model is not the deployed Account.`,
        ...unresolved.map(({ missingInput }) => missingInput),
      ],
    };
  }
  if (outcome !== "not-verified") {
    const examples =
      outcome === "pass" ? results.flatMap((result) => (result.outcome === "pass" ? (result.testedOn ?? []) : [])) : [];
    return { ...base, missingInputs: [], ...sampledPass(examples) };
  }
  const blockers = [...new Set(unresolved.flatMap(({ blockedBy }) => blockedBy ?? []))];
  return {
    ...base,
    missingInputs: [
      ...unresolved.map(({ missingInput }) => missingInput),
      ...missing.map(({ caseId }) => `Assessed result for ${caseId}`),
    ],
    ...(blockers.length > 0 && { blockedBy: blockers }),
    cause: missing.length > 0 || unresolved.some((result) => causeOf(result, omitted) === "suite") ? "suite" : "target",
  };
}

/**
 * A declaration fills in an unobserved outcome or identifies the scope of an observed pass.
 */
function declaredRecord(
  entry: Extract<PlannedRecord, { readonly kind: "declared" }>,
  assessed: ReadonlyMap<string, AssessedAssertion>,
  omitted: ReadonlySet<string>,
  signedStatements: readonly SignedStatement[]
): RecordAssessment {
  const [observed] = assessRecords([entry.underlying], assessed, omitted, signedStatements);
  const { declaration, record, statementMismatch } = entry;
  if (!observed) {
    return unverifiedRecord(record, "no-case", "suite", `Assessed result for ${record.id}`);
  }
  if (observed.outcome === "fail" || observed.outcome === "not-applicable" || observed.basis === "account-model") {
    return observed;
  }
  if (observed.outcome === "pass" && declaration.kind !== "other-party") {
    return observed;
  }
  if (statementMismatch) {
    return {
      ...unverifiedRecord(record, "stale-declaration", "target", statementMismatchText(statementMismatch)),
      caseIds: observed.caseIds,
    };
  }
  switch (declaration.kind) {
    case "other-party":
      return observed.outcome === "pass"
        ? {
            ...unverifiedRecord(
              record,
              "cases",
              "target",
              "A deployment declaration identifying the service's part and the cases that observe it."
            ),
            caseIds: observed.caseIds,
            otherParty: declaration.duty,
          }
        : otherPartyRecord(record, declaration.duty, observed.caseIds);
    case "not-applicable":
      return {
        record,
        basis: "declared-inapplicable",
        caseIds: observed.caseIds,
        outcome: "not-applicable",
        missingInputs: [],
        declaredInapplicability: { condition: declaration.condition, evidence: declaration.evidence },
      };
    case "statement":
      return {
        ...statementSlot(record, signedStatements),
        caseIds: observed.caseIds,
        requiredStatement: declaration.statement,
      };
    default:
      throw new Error("Unknown declared outcome.");
  }
}

function checkRecordComponents(rows: readonly RecordAssessment[]): readonly RecordAssessment[] {
  const byId = new Map(rows.map((row) => [row.record.id, row]));
  return rows.map((row) => {
    const componentIds = CLIENT_RECORD_COMPONENTS[row.record.id];
    if (!(row.outcome === "pass" && componentIds)) {
      return row;
    }
    const unresolved = componentIds.flatMap((id) => {
      const component = byId.get(id);
      if (
        component?.outcome === "not-verified" &&
        component.assessedPart === row.assessedPart &&
        component.otherParty?.dataHolder === row.otherParty?.dataHolder
      ) {
        return [component];
      }
      return [];
    });
    if (unresolved.length === 0) {
      return row;
    }
    const { testedOn: _testedOn, sampleNote: _sampleNote, ...judgment } = row;
    return {
      ...judgment,
      outcome: "not-verified",
      cause: unresolved.some(({ cause }) => cause === "suite") ? "suite" : "target",
      blockedBy: [...new Set([...(row.blockedBy ?? []), ...unresolved.flatMap(({ caseIds }) => caseIds)])],
      missingInputs: unresolved.flatMap((component) =>
        component.missingInputs.map((input) => `${component.record.id}: ${input}`)
      ),
    };
  });
}

/** Join planned records to the assessed cases. A record takes the worst outcome of its cases. */
export function assessRecords(
  entries: readonly PlannedRecord[],
  assessed: ReadonlyMap<string, AssessedAssertion>,
  /** Cases the runner produced no result for: a suite fault, whatever the case would have said. */
  omitted: ReadonlySet<string>,
  signedStatements: readonly SignedStatement[]
): readonly RecordAssessment[] {
  const rows = entries.map((entry): RecordAssessment => {
    switch (entry.kind) {
      case "gap":
        return unverifiedRecord(
          entry.record,
          entry.cause === "suite" ? "no-case" : "external-artifact",
          entry.cause,
          entry.missingInput
        );
      case "aggregate":
        return unverifiedRecord(
          entry.record,
          "aggregate",
          "suite",
          "Complete independent cross-deployment Resource Server operation coverage; sampled atomic checks cannot establish the whole interface."
        );
      case "statement-slot":
        return statementSlot(entry.record, signedStatements);
      case "not-tested":
        return notTestedRecord(entry.record, entry.reason);
      case "optional":
        return optionalRecord(entry.record);
      case "cases":
        return caseRecord(entry.record, entry.cases, assessed, omitted);
      case "scoped": {
        const observed = caseRecord(entry.record, entry.cases, assessed, omitted);
        const needs =
          entry.missingInput ?? (entry.cases.length === 0 ? "An assertion observing the service's part" : undefined);
        // With no assertion planned for the service's part, the suite owes one unless it has one the statement omits.
        const cause = entry.cases.length === 0 ? (entry.uncoveredCause ?? "suite") : (observed.cause ?? "target");
        return {
          ...observed,
          ...(needs &&
            observed.outcome !== "fail" && {
              outcome: "not-verified" as const,
              cause,
              missingInputs: [...observed.missingInputs, needs],
            }),
          assessedPart: entry.serviceDuty,
          otherParty: entry.appDuty,
        };
      }
      case "declared":
        return declaredRecord(entry, assessed, omitted, signedStatements);
      default:
        throw new Error("Unknown planned record.");
    }
  });
  const checked = checkRecordComponents(rows);
  // A demonstrated required Section 8 failure contradicts the lead-in. No finite set of sampled
  // positive responses here establishes complete implementation of the cross-deployment interface.
  const rsFailures = rows.filter(
    ({ record, outcome, basis }) =>
      record.id.startsWith("8.") &&
      record.role === "resource-server" &&
      isRequiredLevel(record.level) &&
      outcome === "fail" &&
      basis === "cases"
  );
  return checked.map((row) => {
    if (row.basis !== "aggregate" || rsFailures.length === 0) {
      return row;
    }
    return {
      record: row.record,
      basis: "aggregate",
      caseIds: [],
      outcome: "fail",
      missingInputs: [],
      reason: `Contradicted by observed required Section 8 records: ${rsFailures.map(({ record }) => record.id).join(", ")}.`,
    };
  });
}

export const isScopedPass = (record: RecordAssessment): boolean =>
  record.outcome === "pass" && record.assessedPart !== undefined && record.otherParty !== undefined;

export function countRecords(
  records: readonly RecordAssessment[],
  outOfScope: readonly RequirementRecord[],
  signedStatements: readonly SignedStatement[]
): AssessmentCounts {
  const count = (outcome: RecordOutcome) => records.filter((r) => r.outcome === outcome).length;
  const unverified = records.filter((r) => r.outcome === "not-verified");
  const scopedPass = records.filter(isScopedPass).length;
  return {
    inScope: records.length,
    outOfScope: outOfScope.length,
    pass: count("pass") - scopedPass,
    scopedPass,
    requiredScopedPass: records.filter((entry) => isRequiredLevel(entry.record.level) && isScopedPass(entry)).length,
    fail: count("fail"),
    notApplicable: count("not-applicable"),
    notTested: count("not-tested"),
    optional: count("optional"),
    otherParty: count("other-party"),
    notVerified: {
      suite: unverified.filter((r) => r.cause === "suite").length,
      target: unverified.filter((r) => r.cause !== "suite").length,
    },
    attested: records.filter((r) => signedStatements.some(({ requirementIds }) => requirementIds.includes(r.record.id)))
      .length,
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

/** A malformed assertion is evidence missing for this case, not a failure to produce the report. */
function vetPlannedOutcome(item: AssertionPlanItem, reported: AssertionResult): LegacyAssertionResult {
  const result = interimLegacyOutcome(reported);
  const problem = plannedOutcomeProblem(item, result);
  if (problem) {
    return {
      ...observationProvenance(result),
      caseId: result.caseId,
      outcome: "not-verified",
      missingInput: problem,
      cause: "suite",
    };
  }
  if (result.outcome === "not-verified") {
    return {
      ...result,
      missingInput: redactCredentials(result.missingInput),
      ...(result.blockedBy && { blockedBy: redactCredentials(result.blockedBy) }),
    };
  }
  const [first, ...rest] = (result.evidence ?? [])
    .filter(({ source, observation }) => nonblankText(source) && nonblankText(observation))
    .map(({ source, observation }) => ({
      source: redactCredentials(source),
      observation: redactCredentials(observation),
    }));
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
    outcome: "not-verified",
    missingInput: `Sourced evidence ${missing} for ${item.caseId}`,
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
      if (trigger.kind === "unconditional") {
        return `A verdict for the unconditional duty ${item.caseId}; no absence condition applies.`;
      }
      return samePlannedCondition(result.condition, trigger)
        ? undefined
        : `Evidence for the planned Core condition of ${item.caseId}`;
    case "not-verified":
      return nonblankText(result.missingInput) ? undefined : `Named missing input for ${item.caseId}`;
    default:
      return `Recognized assertion outcome for ${item.caseId}`;
  }
}

/** Project case outcomes in the scope the record establishes. */
function publishedAssertions(records: readonly RecordAssessment[]) {
  const byCase = new Map(records.flatMap((row) => row.caseIds.map((id) => [id, row] as const)));
  return (list: readonly AssessedAssertion[]) =>
    list.flatMap((assertion) => {
      const row = byCase.get(assertion.caseId);
      // The record carries the reason when a declaration settles the duty or needs review.
      if (
        assertion.outcome === "not-verified" &&
        (row?.basis === "other-party" ||
          row?.basis === "declared-inapplicable" ||
          row?.basis === "stale-declaration" ||
          row?.requiredStatement !== undefined)
      ) {
        return [];
      }
      return row?.assessedPart === undefined ? [assertion] : [{ ...assertion, assessedPart: row.assessedPart }];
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

/** Assemble one scoped plan. Omitted results remain visible and block completion. */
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
  const omitted = new Set<string>();
  for (const item of plan) {
    const reported = byId.get(item.caseId);
    const { level } = item.requirement;
    const result = reported && vetPlannedOutcome(item, reported);
    const assertion: AssessedAssertion = {
      ...(result ?? { outcome: "not-verified", missingInput: `Result for ${item.caseId}` }),
      ...item,
    };
    if (!result) {
      omitted.add(item.caseId);
    }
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
  const outOfScope = inventory?.outOfScope ?? [];
  const records = assessRecords(entries, assessed, omitted, signedStatements);
  const reportAssertions = publishedAssertions(records);
  return {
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
    outOfScope,
    counts: countRecords(records, outOfScope, signedStatements),
    exitCode: assessmentExitCode(
      subject,
      records.filter(({ record }) => isRequiredLevel(record.level))
    ),
  };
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

export type AccountModel = "current-account" | "account-data-access-check";

/** What each suite model of Account does, as a report reader sees it. A model is never the deployed Account. */
export const ACCOUNT_MODEL_LABELS: Readonly<Record<AccountModel, string>> = {
  "current-account": "current Account behaviour (metadata HEAD only)",
  "account-data-access-check": "Account with data-access check (an Account change not yet released)",
};

interface ObservationProvenance {
  readonly accountModel?: AccountModel;
  readonly configurationDigest?: string;
  readonly provenanceNote?: string;
  readonly wireTraceSource?: "live" | "seeded";
}

export function observationProvenance(observation: ObservationProvenance | undefined): ObservationProvenance {
  const { accountModel, wireTraceSource, configurationDigest, provenanceNote } = observation ?? {};
  return {
    ...(accountModel && { accountModel }),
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
}

/**
 * What a legacy case body can return beside today's verdicts: the typed outcomes of NORMS v3 Rule 4. A Warning is the
 * case-level SHOULD departure (the old advisory). `interimLegacyCaseVerdict` projects them until the legacy report moves.
 */
export type TypedCaseVerdict = { readonly evidence?: readonly Evidence[] } & (
  | { readonly outcome: "warning"; readonly reason: Reason<"should-departure"> }
  | { readonly outcome: "inconclusive"; readonly reason: Reason<RerunCode> }
  | { readonly outcome: "not-run"; readonly reason: Reason<BlockedByCode>; readonly violation: BlockingViolation }
  | { readonly outcome: "not-run"; readonly reason: Reason<NeedCode> }
  | { readonly outcome: "error"; readonly reason: Reason<ErrorCode> }
);

/** A private legacy result for a single duty, apart from the case's aggregate verdict. */
export interface CaseVerdictForRecord {
  readonly applicability?: CaseApplicability;
  readonly blockedBy?: string;
  readonly cause?: NotVerifiedCause;
  readonly detail?: string;
  readonly evidence?: readonly Evidence[];
  readonly outcome: Outcome;
}

export type CaseResult = CaseScope & {
  /** Present when the case's applicability was decided from a Core condition. */
  readonly applicability?: CaseApplicability;
  /** For a result that could not be judged: the assertion that blocks it, such as a wrong HTTP version. */
  readonly blockedBy?: string;
  /** For a result that could not be judged: whether the suite or the target must supply what is missing. */
  readonly cause?: NotVerifiedCause;
  /** Stable case identifier, e.g. "RS-2/stream-not-in-grant". */
  readonly caseId: string;
  readonly outcome: Outcome;
  /** What the case asserted, in one line. */
  readonly assertion: string;
  /** Why the outcome is what it is. Required for everything but a pass. */
  readonly detail?: string;
  readonly evidence?: readonly Evidence[];
  /** The shareable projection retains HTTP statuses without retaining any HTTP text. */
  readonly httpStatuses?: readonly number[];
  readonly durationMs?: number;
  readonly observation?: CaseObservation;
  readonly byRecord?: Readonly<Record<string, CaseVerdictForRecord>>;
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
  readonly caseOutcome: Outcome;
  readonly cases: readonly CaseResult[];
  /** Every clause mapped to this requirement, in matrix order. */
  readonly clauseIds: readonly string[];
  readonly missingCaseIds: readonly string[];
  /** Combined result from the registered cases and the role's mapped MUST clauses. */
  readonly outcome: Outcome;
  readonly reason?: string;
  readonly requirement: Requirement;
  /** The subset of `clauseIds` that are MUST-level with no case. */
  readonly uncoveredMustClauses: readonly UncoveredClause[];
}

export interface RoleCoverage {
  /** Requirements whose MUSTs passed but that carry a SHOULD-level observation. */
  readonly advisory: number;
  /** Requirements that apply to this target (total minus `notApplicable`). */
  readonly applicable: number;
  readonly failed: number;
  /** Requirements whose Core condition is absent, with evidence. */
  readonly notApplicable: number;
  /** Requirements no case could judge: a missing input or a missing case. */
  readonly notVerified: number;
  readonly passed: number;
  readonly role: Role;
  /** Applicable requirements rolled up to pass, advisory, or fail. */
  readonly tested: number;
  /** Requirements defined for the role in the catalogue. */
  readonly total: number;
}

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
  /** Cases for clauses with no Section 9 item. */
  readonly clauseCases: readonly CaseResult[];
  /** Clause-level counts at `specVersion`. */
  readonly clauseCoverage: ClauseCoverage;
  readonly coverage: readonly RoleCoverage[];
  /** Combined clause evidence by claimed role. Human findings never change executable coverage. */
  readonly evidenceReadiness: readonly RoleEvidenceReadiness[];
  readonly governanceReview: GovernanceReview;
  readonly processingProfileClaim: ReturnType<typeof profileClaimReceipt>;
  readonly reportVersion: "2";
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
    readonly failedRequirements: readonly string[];
    readonly failedShouldRequirements: readonly string[];
    /** Requirements conformant on every MUST but carrying a SHOULD observation. */
    readonly advisoryRequirements: readonly string[];
    /** Requirement IDs no case could judge. */
    readonly notVerifiedRequirements: readonly string[];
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

/** A failure dominates incomplete evidence. Absent evidence dominates a pass. All-N/A rolls up to N/A. */
const OUTCOME_SEVERITY: Record<Outcome, number> = {
  fail: 6,
  "not-verified": 5,
  advisory: 3,
  pass: 2,
  "not-applicable": 1,
};

export function rollUpOutcome(cases: readonly CaseResult[], hasMissingCases = false): Outcome {
  if (cases.length === 0) {
    return "not-verified";
  }
  let worst: Outcome = hasMissingCases ? "not-verified" : "not-applicable";
  for (const c of cases) {
    if (OUTCOME_SEVERITY[c.outcome] > OUTCOME_SEVERITY[worst]) {
      worst = c.outcome;
    }
  }
  return worst;
}

function coverageForRole(role: Role, results: readonly RequirementResult[]): RoleCoverage {
  const forRole = results.filter((r) => r.requirement.role === role);
  const count = (o: Outcome) => forRole.filter((r) => r.outcome === o).length;
  const notApplicable = count("not-applicable");
  const notVerified = count("not-verified");
  const applicable = forRole.length - notApplicable;
  return {
    role,
    total: forRole.length,
    applicable,
    tested: applicable - notVerified,
    // An advisory requirement met its MUSTs, so it counts as passed for
    // conformance purposes and is additionally surfaced under `advisory`.
    passed: count("pass") + count("advisory"),
    failed: count("fail"),
    advisory: count("advisory"),
    notApplicable,
    notVerified,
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
 * Requirements absent from `cases` are materialised as `not-verified` here rather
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
    const c = againstDeployedAccount(observed);
    const role = assertCaseScope(c);
    if (!scopedRoles.has(role)) {
      continue;
    }
    if (casesById.has(c.caseId)) {
      throw new Error(`Duplicate case ID "${c.caseId}".`);
    }
    if (!Object.hasOwn(OUTCOME_SEVERITY, c.outcome)) {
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
      return assessed ? [assessed.result] : [];
    });
    return {
      requirement,
      outcome: requirementOutcome(requirement, caseOutcome, mustResults),
      caseOutcome,
      missingCaseIds,
      ...(requirement.retired ? { reason: requirement.statement } : {}),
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

  const failed = requirements.filter((r) => r.outcome === "fail");
  const notVerified = requirements.filter((r) => r.outcome === "not-verified");
  const applicableMusts = requirements.filter((r) => r.requirement.level === "must" && r.outcome !== "not-applicable");
  const attributed = new Set(requirements.flatMap((r) => r.missingCaseIds));
  const unattributedMissingCaseIds = missingRegistered
    .filter(({ caseId }) => {
      const role = caseRole(caseId);
      return !attributed.has(caseId) && (role === undefined || scopedRoles.has(role));
    })
    .map(({ caseId }) => caseId);
  // Keep an advisory visible when the numbered item also has an incomplete case or MUST clause.
  const advisoryCases = [...casesById.values()].filter((c) => c.outcome === "advisory");

  // Counted over the whole revision, not over the roles in scope: the question
  // "how much of the spec does this suite reach" is about the suite, and
  // scoping it to the target's roles would let a single-role run report a
  // flattering clause number that says nothing about the suite's reach.
  const mustWithCase = mustClauses.filter((clause) => clause.caseIds.length > 0).length;
  const mustWithSourceCheck = mustClauses.filter((clause) => (clause.externalCheckIds?.length ?? 0) > 0).length;

  const mustClausesPassed = assessments.filter(({ result }) => result === "pass").length;
  const failedMustClauses = assessments.filter(({ result }) => result === "fail").map(({ clause }) => clause.clauseId);
  const incompleteMustClauses = assessments
    .filter(({ result }) => result === "not-verified")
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
    reportVersion: "2",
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
      failedRequirements: failed.filter((r) => r.requirement.level === "must").map((r) => r.requirement.id),
      failedShouldRequirements: failed.filter((r) => r.requirement.level === "should").map((r) => r.requirement.id),
      advisoryRequirements: [...new Set(advisoryCases.flatMap((c) => c.requirementId ?? []))],
      notVerifiedRequirements: notVerified.map((r) => r.requirement.id),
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
    parts.applicableMusts.every((r) => r.outcome === "pass" || r.outcome === "advisory") &&
    parts.incompleteMustClauses.length === 0 &&
    parts.failedMustClauses.length === 0 &&
    parts.unattributedMissingCaseIds.length === 0 &&
    parts.section9Scenarios.every((scenario) =>
      scenario.assertions.every(({ verdict }) => verdict === "PASS" || verdict === "NOT APPLICABLE")
    )
  );
}

/**
 * A case that ran against the suite's model of Account observed the model, not the deployed Account. Its failure is
 * Not verified, as the assessment record for it is, so the diagnostic report and its exit code agree with the record.
 */
function againstDeployedAccount(result: CaseResult): CaseResult {
  const model = result.observation?.accountModel;
  if (!(model && result.outcome === "fail")) {
    return result;
  }
  return {
    ...result,
    outcome: "not-verified",
    cause: "target",
    detail: `Against the suite's model of Account (${ACCOUNT_MODEL_LABELS[model]}), not the deployed Account: ${result.detail ?? result.assertion}`,
  };
}

/** The CLI exit code for a report: 1 failures, 0 complete pass, 2 no failures but incomplete. */
export function exitCodeFor(
  report: Pick<ConformanceReport, "summary" | "target"> &
    Partial<Pick<ConformanceReport, "run">> & {
      readonly reviewEvidence: readonly Pick<ReviewEvidence, "outcome">[];
    }
): 0 | 1 | 2 {
  if (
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

function requirementOutcome(
  requirement: Requirement,
  caseOutcome: Outcome,
  mustResults: readonly ClauseResult[]
): Outcome {
  if (requirement.retired) {
    return "not-applicable";
  }
  if (caseOutcome === "fail" || mustResults.includes("fail")) {
    return "fail";
  }
  if (caseOutcome === "not-verified" || mustResults.includes("not-verified")) {
    return "not-verified";
  }
  return caseOutcome;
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
