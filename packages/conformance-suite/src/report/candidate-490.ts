// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { CaseResult, Evidence } from "./result.ts";

const CANDIDATE_SOURCE = "spec/candidates/490-optional-capabilities.md#exact-edit-and-suite-crosswalk";

const OWNER_VIEW_CASE = "RS-14/owner-metadata-full-current-document";
const ownerViews = new WeakSet<object>();

/** Ephemeral wire-proof tag. Do not change locked verdicts or serialize raw view data. */
export function noteCandidate490OwnerViews(evidence: Evidence, declared: unknown, decoded: unknown): void {
  if (
    Array.isArray(declared) &&
    declared.length > 0 &&
    Array.isArray(decoded) &&
    isDeepStrictEqual(declared, decoded)
  ) {
    ownerViews.add(evidence);
  }
}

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
    subcase: "RS-14/owner-stream-metadata-views",
    label: "Consent views (RS-14 owner stream metadata)",
    evidenceCase: OWNER_VIEW_CASE,
    evidenceSource: "A nonempty decoded owner-token view list matched the retained declaration.",
  },
  {
    subcase: "AS-7/software-statement-display-precedence",
    label: "Display software statements (6.1-5 / AS-7 only)",
    evidenceCase: "AS-7a/authorization-family-attributed-claims-and-requester-display@AS-7a",
    evidenceSource: "Controlled software-statement name and independently observed owner-facing requester label.",
  },
] as const;

/** A case result from either report. Only pass and fail decide the preview, so the outcome is any string. */
type OutcomeEvidence = Pick<CaseResult, "caseId"> & { readonly evidence?: readonly object[]; readonly outcome: string };

/** Read-only applicability preview, never a modification of a locked Core verdict. */
export function candidate490Report(observed: readonly OutcomeEvidence[]) {
  const applicability = triggers.flatMap(({ subcase, label, evidenceCase, evidenceSource }) => {
    const matching = observed.filter(({ caseId }) => caseId === evidenceCase);
    const hasSupport = matching.some(
      ({ outcome, evidence }) =>
        outcome === "pass" && (evidenceCase !== OWNER_VIEW_CASE || evidence?.some((item) => ownerViews.has(item)))
    );
    if (!hasSupport || matching.some(({ outcome }) => outcome === "fail")) {
      return [];
    }
    return [
      { subcase, applicability: "supported-observed" as const, candidateRow: label, evidenceCase, evidenceSource },
    ];
  });
  return {
    id: "490" as const,
    status: "candidate-not-adopted" as const,
    source: CANDIDATE_SOURCE,
    applicability,
    clientDisconnect: { state: "manual-evidence-only" as const, signedStatement: null },
  };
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
    "- Client disconnect: signed statement not supplied; not scored.",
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
