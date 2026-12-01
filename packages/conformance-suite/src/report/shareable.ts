// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { CaseResult, ConformanceReport } from "./result.ts";
import type { ReviewEvidence, ReviewScope } from "./review-evidence.ts";
import { readTargetReviewIdentity } from "./review-evidence.ts";
import { section9ProcedureById } from "./section9-scenarios.ts";

export type ReviewReceipt = ReviewScope &
  Pick<ReviewEvidence, "role" | "outcome" | "specSha256" | "suiteSha256"> & {
    readonly artifactSha256: readonly string[];
    readonly target: ReviewEvidence["target"];
  };

export interface ShareableReport extends Omit<ConformanceReport, "reviewEvidence"> {
  readonly disclosure: "shareable";
  readonly reviewEvidence: readonly ReviewReceipt[];
}

export type ReportView = ConformanceReport | ShareableReport;

function digest(value: string): string {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

function shareableTarget({ id, version, baseUrl }: ReviewEvidence["target"] | ConformanceReport["target"]) {
  return { id: digest(id), version: digest(version), baseUrl: digest(baseUrl) };
}

function shareableCase(result: CaseResult): CaseResult {
  const statuses = [
    ...new Set(
      result.evidence
        ?.map(({ response }) => response.status)
        .filter((status) => Number.isInteger(status) && status >= 100 && status <= 599)
    ),
  ];
  const kind = result.observation?.kind;
  return {
    caseId: result.caseId,
    ...(result.requirementId === undefined ? { clauseId: result.clauseId } : { requirementId: result.requirementId }),
    assertion: result.assertion,
    outcome: result.outcome,
    ...(statuses.length > 0 ? { httpStatuses: statuses } : {}),
    ...(kind === "adapter-observed" || kind === "protocol-visible" ? { observation: { kind } } : {}),
  };
}

/**
 * Publication boundary. Keep suite-authored statements, bounded HTTP
 * statuses, verdicts, and digests. Only private diagnostics carry text
 * observed from the target, supplied by the adapter, or written by a reviewer.
 */
export function shareableReport(report: ConformanceReport): ShareableReport {
  const reviewIdentity = readTargetReviewIdentity(report.target.reviewIdentity);
  return {
    disclosure: "shareable",
    reportVersion: report.reportVersion,
    suite: report.suite,
    processingProfileClaim: report.processingProfileClaim,
    spec: report.spec,
    specVersion: report.specVersion,
    clauseCoverage: report.clauseCoverage,
    unmappedMustClauses: report.unmappedMustClauses,
    target: {
      ...shareableTarget(report.target),
      ...(reviewIdentity && { reviewIdentity }),
      roles: report.target.roles,
    },
    run: report.run,
    coverage: report.coverage,
    requirements: report.requirements.map(
      ({ requirement, outcome, caseOutcome, missingCaseIds, cases, clauseIds, uncoveredMustClauses }) => ({
        requirement,
        outcome,
        caseOutcome,
        missingCaseIds,
        ...(requirement.retired ? { reason: requirement.statement } : {}),
        cases: cases.map(shareableCase),
        clauseIds,
        uncoveredMustClauses,
      })
    ),
    clauseCases: report.clauseCases.map(shareableCase),
    section9Scenarios: report.section9Scenarios.map(({ id, title, assertions }) => ({
      id,
      title,
      assertions: assertions.map(({ id: assertionId, kind, verdict, evidenceByRole }) => {
        const procedure = section9ProcedureById(assertionId);
        return {
          id: assertionId,
          kind,
          verdict,
          evidenceByRole,
          ...(procedure ? { detail: procedure.steps } : {}),
          ...(procedure?.condition ? { applicableWhen: procedure.condition } : {}),
        };
      }),
    })),
    reviewEvidence: report.reviewEvidence.map(
      ({ clauseId, procedureId, role, specSha256, suiteSha256, outcome, evidenceFiles, target }) => ({
        ...(clauseId === undefined ? { procedureId } : { clauseId }),
        role,
        specSha256,
        suiteSha256,
        outcome,
        target: {
          ...shareableTarget(target),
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
    summary: report.summary,
  };
}
