// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Role } from "../requirements/catalog.ts";
import { caseRole } from "./requirements.ts";
import type { CaseResult, RequirementResult, RoleEvidenceReadiness } from "./result.ts";
import type { Section9ScenarioEvidence } from "./section9-scenarios.ts";

type ReviewReadiness = "ready-for-review" | "incomplete" | "failed";

function reviewReadiness(failed: boolean, incomplete: boolean): ReviewReadiness {
  if (failed) {
    return "failed";
  }
  return incomplete ? "incomplete" : "ready-for-review";
}

export interface GovernanceReview {
  readonly byRole: readonly {
    readonly role: Role;
    readonly status: ReviewReadiness;
    /** null when the caller did not supply the suite inventory. */
    readonly missingRegisteredCases: number | null;
    readonly reviewedNumberedMusts: readonly string[];
    readonly pendingNumberedMusts: readonly string[];
    readonly pendingAssertions: number;
    readonly failedAssertions: number;
  }[];
  readonly status: ReviewReadiness;
  readonly targetIdentity: "pinned" | "unpinned";
  /** Pins come from the operator's configuration. No adapter observes an immutable build identity, so none is "observed". */
  readonly targetIdentityBasis: "declared";
}

/** Combine the three evidence inventories after their role-specific findings have been assessed. */
export function assessGovernanceReview(
  evidenceReadiness: readonly RoleEvidenceReadiness[],
  requirements: readonly RequirementResult[],
  section9Scenarios: readonly Section9ScenarioEvidence[],
  registeredCases: readonly { readonly caseId: string }[] | undefined,
  casesById: ReadonlyMap<string, CaseResult>,
  targetPinned: boolean,
  reviewedClauses: ReadonlySet<string> = new Set()
): GovernanceReview {
  const governanceByRole = evidenceReadiness.map(({ role, failed: failedClauses, pending: pendingClauses }) => {
    const assertions = section9Scenarios.flatMap((scenario) =>
      scenario.assertions.flatMap((row) => row.evidenceByRole.filter((entry) => entry.role === role))
    );
    const pendingAssertions = assertions.filter(({ outcome }) => outcome === "pending").length;
    const failedAssertions = assertions.filter(({ outcome }) => outcome === "failed").length;
    const numberedMusts = requirements.filter(
      ({ requirement }) => requirement.role === role && requirement.level === "must" && !requirement.retired
    );
    const reviewedNumberedMusts = numberedMusts
      .filter(
        ({ requirement, clauseIds, cases }) =>
          requirement.reviewClauseId !== undefined &&
          clauseIds.includes(requirement.reviewClauseId) &&
          cases.length === 0 &&
          reviewedClauses.has(`${requirement.reviewClauseId}/${role}`)
      )
      .map(({ requirement }) => requirement.id);
    const pendingNumberedMusts = numberedMusts
      .filter(
        ({ outcome, caseOutcome }) =>
          outcome !== "fail" && caseOutcome !== "pass" && caseOutcome !== "advisory" && caseOutcome !== "not-applicable"
      )
      .map(({ requirement }) => requirement.id)
      .filter((id) => !reviewedNumberedMusts.includes(id));
    const missingRegisteredCases =
      registeredCases?.filter(({ caseId }) => caseRole(caseId) === role && !casesById.has(caseId)).length ?? null;
    const status = reviewReadiness(
      failedClauses > 0 || failedAssertions > 0 || numberedMusts.some(({ outcome }) => outcome === "fail"),
      !targetPinned ||
        missingRegisteredCases !== 0 ||
        pendingClauses > 0 ||
        pendingAssertions > 0 ||
        pendingNumberedMusts.length > 0
    );
    return {
      role,
      status,
      missingRegisteredCases,
      reviewedNumberedMusts,
      pendingNumberedMusts,
      pendingAssertions,
      failedAssertions,
    };
  });
  return {
    byRole: governanceByRole,
    targetIdentity: targetPinned ? "pinned" : "unpinned",
    targetIdentityBasis: "declared",
    status: reviewReadiness(
      governanceByRole.some(({ status }) => status === "failed"),
      governanceByRole.length === 0 || governanceByRole.some(({ status }) => status === "incomplete")
    ),
  };
}
