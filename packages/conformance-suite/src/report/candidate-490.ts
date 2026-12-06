// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { CaseResult } from "./result.ts";

const CANDIDATE_SOURCE = "spec/candidates/490-optional-capabilities.md#exact-edit-and-suite-crosswalk";

const triggers = [
  {
    subcase: "AS-12/view-in-schema",
    label: "Consent views (AS-12)",
    evidenceCase: "AS-12/authorization-family-declared-view-field-membership",
    evidenceSource: "Accepted declaration and independent readback of the configured view.",
  },
  {
    subcase: "AS-13a/view-resolution",
    label: "Consent views (AS-13a only)",
    evidenceCase: "AS-13a/authorization-family-resolved-views-and-frozen-sort@AS-13a",
    evidenceSource: "Issued grant readback for a selected view, with its resolved fields.",
  },
  {
    subcase: "AS-7/software-statement-display-precedence",
    label: "Display software statements (6.1-5 / AS-7 only)",
    evidenceCase: "AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7a",
    evidenceSource: "Controlled software-statement name and independently observed owner-facing requester label.",
  },
] as const;

type OutcomeEvidence = Pick<CaseResult, "caseId" | "outcome">;

/** Read-only applicability preview, never a modification of a locked Core verdict. */
export function candidate490Report(observed: readonly OutcomeEvidence[]) {
  const applicability = triggers.flatMap(({ subcase, label, evidenceCase, evidenceSource }) => {
    const matching = observed.filter(({ caseId }) => caseId === evidenceCase);
    if (!(matching.some(({ outcome }) => outcome === "pass") && matching.every(({ outcome }) => outcome !== "fail"))) {
      return [];
    }
    return [
      { subcase, applicability: "supported-observed" as const, candidateRow: label, evidenceCase, evidenceSource },
    ];
  });
  return { id: "490" as const, status: "candidate-not-adopted" as const, source: CANDIDATE_SOURCE, applicability };
}

export function candidate490Heading(preview: ReturnType<typeof candidate490Report>): string {
  const lines = preview.applicability.map(
    ({ candidateRow, evidenceCase, evidenceSource }) => `- ${candidateRow}: ${evidenceSource} (${evidenceCase})`
  );
  return [
    "# Core candidate #490 preview (not adopted)",
    "",
    `Candidate conditions: ${preview.source}.`,
    "Locked Core results, exit code and coverage are unchanged. Unknown support is not evidence of absence.",
    "",
    ...lines,
    "",
    "",
  ].join("\n");
}

export function attachCandidate490<T extends object>(
  report: T,
  candidate: ReturnType<typeof candidate490Report> | undefined
) {
  return candidate === undefined ? report : { ...report, coreCandidate: candidate };
}
