// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the report says about one Core record (NORMS v3 Rule 4), in the new vocabulary. A record is in one of three
// states. `selected` is in the claim and has a verdict, the reasons for it and the way it was decided. `not-applicable`
// is outside the claim by a capability or a role. `uncovered` is a record this suite release has no eligible case for;
// that is a fact about the suite release, so it is a state and not a verdict. Nothing here carries the old report
// vocabulary.
//
// `result.ts` builds these from the case outcomes. `report.json` and `requirements.json` carry the same records as
// `assessment.json`, through `summarizeRecord`, so a reader of any one of the three files sees the same verdict, the same
// reasons and the same basis for a record.

import type { AbsenceProbeReport } from "../harness/absence-probes.ts";
import type { ClauseRole, CoreCondition, RequirementRecord, Role, SPEC_SOURCE } from "../requirements/catalog.ts";
import type { ImplementationStatement } from "../requirements/declared-outcomes.ts";
import type { OtherPartyDuty } from "../requirements/other-party.ts";
import type { StatementAnswer, StatementAnswerStatus } from "../requirements/statements.ts";
import type { RefusedStatement, SlotAttestation } from "./attestation.ts";
import type { ProcessingSupportEvidence, profileClaimReceipt } from "./profile-scope.ts";
import type {
  AccountModel,
  AssessedAssertion,
  AssessmentSubject,
  AssessmentSuite,
  EvidenceOfCondition,
  ImplementationStatementMismatch,
  SignedStatement,
} from "./result.ts";
import type { Section9ProcedureEvidence } from "./section9-scenarios.ts";
import type { SampledPass } from "./tested-example.ts";
import type { EvidenceMode, Reason, Verdict } from "./verdict.ts";

interface RecordResultBase {
  readonly caseIds: readonly string[];
  readonly declaredAnswer?: StatementAnswer;
  readonly record: RequirementRecord;
}

/** A path the record's cases measured absent: the discovery that does not offer it and the refusal of a request on it. */
export interface AbsentPathEvidence {
  readonly caseId: string;
  readonly evidence: EvidenceOfCondition;
  readonly path: string;
}

/** A violation of this record's duty, observed by `caseId`. It may come from another record's case (a blocked-by fold). */
export interface RecordViolation {
  readonly caseId: string;
  readonly detail: string;
  readonly evidence: EvidenceOfCondition;
}

/** A record in the selected set: a verdict, why, and how it was (or will be) decided. */
export type SelectedRecord = RecordResultBase &
  Partial<SampledPass> & {
    /** Paths the record's cases measured absent. They decided nothing; the cases beside them did. */
    readonly absentPaths?: readonly AbsentPathEvidence[];
    readonly accountModel?: AccountModel;
    readonly evidenceMode: EvidenceMode;
    /** Empty only for pass. Every other verdict has at least one, worst first. */
    readonly reasons: readonly Reason[];
    /** A pass that covers the service's part only; the rest is another party's. */
    readonly scope?: { readonly assessedPart: string; readonly remainder: RoleBasis };
    readonly state: "selected";
    readonly verdict: Verdict;
    /** Fail evidence, including violations folded in from other records' cases. */
    readonly violations?: readonly RecordViolation[];
  };

export interface CapabilityBasis {
  readonly code: `capability:${string}`;
  readonly condition: CoreCondition;
  readonly evidence: EvidenceOfCondition;
  /** The capability item. Until the PICS items are named it is the trigger's capability, or `core-<line>`. */
  readonly item: string;
  readonly shownBy: "observation" | "declaration";
}

export interface RoleBasis {
  /** `role:data-holder` for a duty on the app, `role:<core role>` for a role the subject does not claim. */
  readonly code: `role:${string}`;
  readonly duty?: OtherPartyDuty;
  readonly role: string;
}

/** The tested configuration's role scope, before any report is read. */
export interface ClaimedRoleScope {
  readonly roles: readonly Role[];
  readonly targetId: string;
  readonly targetVersion: string;
}

export const roleBasis = (role: ClauseRole): RoleBasis => ({ code: `role:${role}`, role });

export type NotApplicableRecord = RecordResultBase & {
  readonly basis: CapabilityBasis | RoleBasis;
  readonly state: "not-applicable";
};

export const UNCOVERED_WHY = ["no-case", "no-duty", "permission"] as const;
export type UncoveredWhy = (typeof UNCOVERED_WHY)[number];

/** No eligible case in this suite release. It is a coverage fact and does not block the claim. */
export type UncoveredRecord = RecordResultBase & {
  readonly state: "uncovered";
  readonly text: string;
  readonly why: UncoveredWhy;
};

export type RecordResult = SelectedRecord | NotApplicableRecord | UncoveredRecord;

export interface AssessmentCounts {
  /** Selected records by evidence mode, whatever their verdict. */
  readonly byEvidenceMode: Readonly<Record<EvidenceMode, number>>;
  readonly notApplicable: { readonly capability: number; readonly role: number };
  readonly records: number;
  /** Scoped passes among selected records. They count in `selected.pass` too. */
  readonly scopedPass: number;
  readonly selected: Readonly<Record<Verdict, number>>;
  readonly uncovered: Readonly<Record<UncoveredWhy, number>>;
}

export interface AssessmentReport {
  /** What the target's absence probes showed beside the declared Not applicable records. See `report/absence-probes.ts`. */
  readonly absenceProbes?: AbsenceProbeReport;
  readonly assessmentVersion: "3";
  readonly attestationScreenedAt?: string;
  readonly counts: AssessmentCounts;
  readonly exitCode: 0 | 1 | 2;
  readonly implementationStatement?: ImplementationStatement;
  readonly may: readonly AssessedAssertion[];
  readonly processingProfileClaim?: ReturnType<typeof profileClaimReceipt> &
    Pick<ProcessingSupportEvidence, "procedureObservations" | "procedureScopes">;
  /** One entry per record of the catalogue. A role the subject does not claim is Not applicable `role:<role>`. */
  readonly records: readonly RecordResult[];
  readonly refused?: readonly RefusedStatement[];
  readonly required: readonly AssessedAssertion[];
  /** Review procedures and their evidence in the claimed roles. Older version 3 files can omit these. */
  readonly section9Procedures?: readonly Section9ProcedureEvidence[];
  readonly should: readonly AssessedAssertion[];
  readonly signedStatements: readonly SignedStatement[];
  readonly slots?: readonly SlotAttestation[];
  readonly spec: typeof SPEC_SOURCE;
  readonly statementMismatch?: ImplementationStatementMismatch;
  readonly subject: AssessmentSubject;
  /** Digest of deployment and configuration pins taken from this run's validated target. */
  readonly subjectPinDigest?: string;
  readonly suite?: AssessmentSuite;
}

/**
 * What `report.json` and `requirements.json` say about one record: its verdict or state and why, as `assessment.json`
 * says it, without the evidence. The evidence stays in the assessment, where the publication step screens it.
 */
export type RecordSummary = { readonly statementStatus?: StatementAnswerStatus } & (
  | (Pick<SelectedRecord, "caseIds" | "evidenceMode" | "reasons" | "state" | "verdict"> & {
      readonly id: string;
      /** Present for a pass that covers the service's part only: what was assessed, and whose the remainder is. */
      readonly scope?: { readonly assessedPart: string; readonly remainder: string };
    })
  | (Pick<NotApplicableRecord, "caseIds" | "state"> & {
      readonly id: string;
      readonly basis:
        | { readonly code: `capability:${string}`; readonly item: string; readonly shownBy: CapabilityBasis["shownBy"] }
        | { readonly code: `role:${string}`; readonly role: string };
    })
  | (Pick<UncoveredRecord, "caseIds" | "state" | "text" | "why"> & { readonly id: string })
);

export function summarizeRecord(row: RecordResult): RecordSummary {
  const { caseIds } = row;
  const statement = row.declaredAnswer ? { statementStatus: row.declaredAnswer.status } : {};
  const { id } = row.record;
  switch (row.state) {
    case "selected":
      return {
        id,
        caseIds,
        state: "selected",
        verdict: row.verdict,
        reasons: row.reasons,
        evidenceMode: row.evidenceMode,
        ...statement,
        ...(row.scope && { scope: { assessedPart: row.scope.assessedPart, remainder: row.scope.remainder.code } }),
      };
    case "not-applicable":
      return {
        id,
        caseIds,
        state: "not-applicable",
        ...statement,
        basis: row.basis.code.startsWith("role:")
          ? { code: row.basis.code as `role:${string}`, role: (row.basis as RoleBasis).role }
          : {
              code: row.basis.code as `capability:${string}`,
              item: (row.basis as CapabilityBasis).item,
              shownBy: (row.basis as CapabilityBasis).shownBy,
            },
      };
    case "uncovered":
      return { id, caseIds, state: "uncovered", why: row.why, text: row.text };
    default:
      throw new Error("Unknown record state.");
  }
}
