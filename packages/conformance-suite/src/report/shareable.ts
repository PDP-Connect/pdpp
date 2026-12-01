// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { CaseResult, ConformanceReport } from "./result.ts";
import type { ReviewEvidence } from "./review-evidence.ts";
import { SECTION_9_SCENARIOS } from "./section9-scenarios.ts";

interface ReviewReceipt extends Pick<ReviewEvidence, "clauseId" | "role" | "outcome" | "specSha256"> {
  readonly artifactSha256: readonly string[];
}

interface ShareableReport extends Omit<ConformanceReport, "reviewEvidence"> {
  readonly disclosure: "shareable";
  readonly reviewEvidence: readonly ReviewReceipt[];
}

export type ReportView = ConformanceReport | ShareableReport;

function digest(value: string): string {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

function shareableCase(result: CaseResult): CaseResult {
  const statuses = [...new Set(result.evidence?.map(({ response }) => response.status)
    .filter((status) => Number.isInteger(status) && status >= 100 && status <= 599))];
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

const PROCEDURES = new Map<string, string>(
  SECTION_9_SCENARIOS.flatMap((scenario) =>
    scenario.procedures.map(([suffix, , steps]) => [`${scenario.id}.${suffix}`, steps] as const))
);

/**
 * CLI publication boundary. Keep suite-authored statements, bounded HTTP
 * statuses, verdicts, and digests. Only private diagnostics carry text
 * observed from the target, supplied by the adapter, or written by a reviewer.
 */
export function shareableReport(report: ConformanceReport): ShareableReport {
  return {
    disclosure: "shareable",
    reportVersion: report.reportVersion,
    suite: report.suite,
    spec: report.spec,
    specVersion: report.specVersion,
    clauseCoverage: report.clauseCoverage,
    unmappedMustClauses: report.unmappedMustClauses,
    target: {
      id: digest(report.target.id),
      version: digest(report.target.version),
      baseUrl: digest(report.target.baseUrl),
      roles: report.target.roles,
    },
    run: report.run,
    coverage: report.coverage,
    requirements: report.requirements.map(({ requirement, outcome, cases, clauseIds, uncoveredMustClauses }) => ({
      requirement, outcome, ...(requirement.retired ? { reason: requirement.statement } : {}), cases: cases.map(shareableCase), clauseIds, uncoveredMustClauses,
    })),
    clauseCases: report.clauseCases.map(shareableCase),
    section9Scenarios: report.section9Scenarios.map(({ id, title, assertions }) => ({
      id, title,
      assertions: assertions.map(({ id: assertionId, kind, verdict }) => {
        const detail = PROCEDURES.get(assertionId);
        return { id: assertionId, kind, verdict, ...(detail ? { detail } : {}) };
      }),
    })),
    reviewEvidence: report.reviewEvidence.map(({ clauseId, role, specSha256, outcome, evidenceFiles }) => ({
      clauseId, role, specSha256, outcome, artifactSha256: evidenceFiles.map(({ sha256 }) => sha256),
    })),
    evidenceReadiness: report.evidenceReadiness,
    summary: report.summary,
  };
}
