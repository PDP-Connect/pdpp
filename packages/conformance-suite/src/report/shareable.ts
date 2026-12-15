// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { CLAUSE_MATRIX } from "../requirements/matrix.ts";
import type { AssessmentSubject, CaseResult, ConformanceReport } from "./result.ts";
import { observationProvenance, validateTargetRoles } from "./result.ts";
import type { ReviewEvidence, ReviewScope } from "./review-evidence.ts";
import { readTargetReviewIdentity } from "./review-evidence.ts";
import { section9ProcedureById } from "./section9-scenarios.ts";
import type { SubjectPins } from "./subject.ts";
import { recordedExample } from "./tested-example.ts";
import type { Worklist } from "./worklist.ts";
import { publicHttpStatuses, worklistForReport } from "./worklist.ts";

export type ReviewReceipt = ReviewScope &
  Pick<ReviewEvidence, "role" | "outcome" | "specSha256" | "suiteSha256"> & {
    /** Present when the run pins a subject. */
    readonly deploymentScope?: ReviewEvidence["deploymentScope"];
    readonly artifactSha256: readonly string[];
    readonly target: ReviewEvidence["target"];
  };

export interface ShareableReport extends Omit<ConformanceReport, "reviewEvidence"> {
  readonly disclosure: "shareable";
  readonly reviewEvidence: readonly ReviewReceipt[];
  readonly worklist?: Worklist;
}

export type ReportView = ConformanceReport | ShareableReport;

/** How a published report names a target: identities stay private, equal identities stay equal. */
export function digest(value: string): string {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

/** Publish readable scope limits with the digested subject identity. */
export function shareableAssessmentSubject({ id, version, limits }: AssessmentSubject): AssessmentSubject {
  return { id: digest(id), version: digest(version), limits };
}

function shareableTarget({ id, version, baseUrl }: ReviewEvidence["target"] | ConformanceReport["target"]) {
  return { id: digest(id), version: digest(version), baseUrl: digest(baseUrl) };
}

/** Publish the subject as digests: identities stay private, artifact and configuration pins stay checkable. */
function shareableSubject({ party, artifactSha256, configSha256 }: SubjectPins) {
  return {
    party: {
      id: digest(party.id),
      ...(party.clientId === undefined ? {} : { clientId: digest(party.clientId) }),
      ...(party.issuer === undefined ? {} : { issuer: digest(party.issuer) }),
    },
    artifactSha256,
    configSha256,
  };
}

const SHA256 = /^[a-f0-9]{64}$/u;
const SHAREABLE_DIGEST = /^sha256:[a-f0-9]{64}$/u;

function rerunObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new SuitePublicationIdentityError("Choose a valid shareable Core report for the rerun.");
  }
  return value as Record<string, unknown>;
}

/** Bind a local rerun to its original shareable report without revealing target settings. */
export function assertRerunTarget(
  report: unknown,
  expected: { suiteSha256: string; specSha256: string; target: ConformanceReport["target"] }
): { fixturePinned: boolean } {
  const original = rerunObject(report);
  if (original.disclosure !== "shareable" || original.reportVersion !== "3") {
    throw new SuitePublicationIdentityError("Choose a supported shareable Core report for the rerun.");
  }
  if (
    !(SHA256.test(expected.suiteSha256) && SHA256.test(expected.specSha256)) ||
    rerunObject(original.suite).sha256 !== expected.suiteSha256 ||
    rerunObject(original.spec).sha256 !== expected.specSha256
  ) {
    throw new SuitePublicationIdentityError("The report uses a different suite or Core revision.");
  }

  const target = rerunObject(original.target);
  // The runtime validator checks membership and rejects repeats before the cast is used.
  const originalRoles = validateTargetRoles(target.roles as ConformanceReport["target"]["roles"]);
  const roles = validateTargetRoles(expected.target.roles);
  if (originalRoles.length !== roles.length || originalRoles.some((role) => !roles.includes(role))) {
    throw new SuitePublicationIdentityError("The rerun and report do not identify the same complete role scope.");
  }

  const { id, version, baseUrl } = expected.target;
  if (![id, version, baseUrl].every((value) => typeof value === "string" && value.trim())) {
    throw new SuitePublicationIdentityError("The rerun target identity is incomplete.");
  }
  const local = shareableTarget(expected.target);
  const clientOnly = roles.length === 1 && roles[0] === "client";
  if (
    target.id !== local.id ||
    target.version !== local.version ||
    typeof target.baseUrl !== "string" ||
    !SHAREABLE_DIGEST.test(target.baseUrl) ||
    (!clientOnly && target.baseUrl !== local.baseUrl)
  ) {
    throw new SuitePublicationIdentityError("The rerun and report do not identify the same target.");
  }

  const originalIdentity = readTargetReviewIdentity(target.reviewIdentity);
  if (!originalIdentity) {
    return { fixturePinned: false };
  }
  const localIdentity = readTargetReviewIdentity(expected.target.reviewIdentity);
  if (
    !localIdentity ||
    originalIdentity.deploymentSha256 !== localIdentity.deploymentSha256 ||
    originalIdentity.adapterFixtureSha256 !== localIdentity.adapterFixtureSha256
  ) {
    throw new SuitePublicationIdentityError("The rerun does not match the report's deployment and adapter fixture pins.");
  }
  return { fixturePinned: true };
}

const sampledCaseIds = new Set(
  CLAUSE_MATRIX.flatMap(({ caseIds, partial }) =>
    Object.values(partial ?? {}).some(({ scope }) => scope === "sample") ? caseIds : []
  )
);

function shareableCase(result: CaseResult): CaseResult {
  const testedExample =
    result.outcome === "pass" && sampledCaseIds.has(result.caseId) ? recordedExample(result) : undefined;
  const statuses = publicHttpStatuses(result);
  const kind = result.observation?.kind;
  // Suite-authored basis for a verdict that is not a plain pass or fail: the Core condition that did not
  // hold, and the typed reason (a code that says who acts, and the suite's text). The applicability evidence,
  // detail, violation evidence and reviewer text stay private.
  const condition = result.applicability?.condition;
  return {
    caseId: result.caseId,
    ...(result.requirementId === undefined ? { clauseId: result.clauseId } : { requirementId: result.requirementId }),
    assertion: result.assertion,
    outcome: result.outcome,
    // Suite-authored basis only: the Core condition and the typed reason. `detail` and the applicability and
    // violation evidence can carry text observed from the target, so they stay private.
    ...(result.applicability?.condition ? { applicability: { condition: result.applicability.condition } } : {}),
    ...(result.reason ? { reason: result.reason } : {}),
    ...(statuses.length > 0 ? { httpStatuses: statuses } : {}),
    ...(testedExample && { testedExample }),
    ...(kind === "adapter-observed" || kind === "protocol-visible"
      ? { observation: { kind, ...observationProvenance(result.observation) } }
      : {}),
    ...(condition === undefined
      ? {}
      : { applicability: { condition: { condition: condition.condition, coreLine: condition.coreLine } } }),
  };
}

export class SuitePublicationIdentityError extends Error {}

/**
 * Publication boundary. Keep suite-authored statements, bounded HTTP
 * statuses, verdicts, and digests. Only private diagnostics carry text
 * observed from the target, supplied by the adapter, or written by a reviewer.
 */
export function shareableReport(report: ConformanceReport): ShareableReport {
  if (report.suite.revision === null) {
    throw new SuitePublicationIdentityError(
      "Cannot publish a report whose suite revision is unknown: run the suite from a Git checkout."
    );
  }
  if (report.suite.dirty !== false) {
    throw new SuitePublicationIdentityError(
      "Cannot publish a report from a suite checkout with uncommitted changes, or whose cleanliness is unknown: the report would name a revision that is not what ran."
    );
  }
  const reviewIdentity = readTargetReviewIdentity(report.target.reviewIdentity);
  const worklist = worklistForReport(report);
  return {
    disclosure: "shareable",
    ...(report.answeringBuild && { answeringBuild: report.answeringBuild }),
    reportVersion: report.reportVersion,
    suite: report.suite,
    processingProfileClaim: report.processingProfileClaim,
    ...(report.capabilityConsistency && { capabilityConsistency: report.capabilityConsistency }),
    spec: report.spec,
    specVersion: report.specVersion,
    clauseCoverage: report.clauseCoverage,
    ...(report.sampledPasses && { sampledPasses: report.sampledPasses }),
    unmappedMustClauses: report.unmappedMustClauses,
    target: {
      ...shareableTarget(report.target),
      ...(reviewIdentity && { reviewIdentity }),
      roles: report.target.roles,
    },
    run: report.run,
    coverage: report.coverage,
    requirements: report.requirements.map(
      ({ requirement, outcome, caseOutcome, missingCaseIds, reasons, cases, clauseIds, uncoveredMustClauses }) => ({
        requirement,
        outcome,
        caseOutcome,
        missingCaseIds,
        reasons,
        cases: cases.map(shareableCase),
        clauseIds,
        uncoveredMustClauses,
      })
    ),
    clauseCases: report.clauseCases.map(shareableCase),
    section9Scenarios: report.section9Scenarios.map(({ id, title, assertions }) => ({
      id,
      title,
      assertions: assertions.map(({ id: assertionId, kind, verdict, reasons, evidenceByRole, sourcedAbsence }) => {
        const procedure = section9ProcedureById(assertionId);
        return {
          id: assertionId,
          kind,
          verdict,
          reasons,
          evidenceByRole,
          ...(sourcedAbsence && "source" in sourcedAbsence
            ? { sourcedAbsence: { sourceSha256: digest(sourcedAbsence.source).slice("sha256:".length) } }
            : {}),
          ...(procedure ? { detail: procedure.steps } : {}),
          ...(procedure?.condition ? { applicableWhen: procedure.condition } : {}),
        };
      }),
    })),
    reviewEvidence: report.reviewEvidence.map(
      ({ clauseId, procedureId, role, specSha256, suiteSha256, outcome, evidenceFiles, target, deploymentScope }) => ({
        ...(clauseId === undefined ? { procedureId } : { clauseId }),
        role,
        specSha256,
        suiteSha256,
        outcome,
        ...(target.subject && { deploymentScope }),
        target: {
          ...shareableTarget(target),
          ...(target.subject && { subject: shareableSubject(target.subject) }),
          reviewIdentity: {
            deploymentSha256: target.reviewIdentity.deploymentSha256,
            adapterFixtureSha256: target.reviewIdentity.adapterFixtureSha256,
          },
        },
        artifactSha256: evidenceFiles.map(({ sha256 }) => sha256),
      })
    ),
    governanceReview: report.governanceReview,
    evidenceReadiness: report.evidenceReadiness,
    ...(report.records && { records: report.records }),
    ...(worklist && { worklist }),
    summary: report.summary,
  };
}
