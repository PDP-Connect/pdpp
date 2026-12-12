// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { assertCaseScope } from "./report/result.ts";
import { SECTION_9_SCENARIOS } from "./report/section9-scenarios.ts";
import type { Role } from "./requirements/catalog.ts";
import { REQUIREMENTS, SPEC_SOURCE } from "./requirements/catalog.ts";
import { EVIDENCE_DECISIONS, EVIDENCE_PROCEDURES, evidenceProcedureFor } from "./requirements/evidence-plans.ts";
import { CLAUSE_MATRIX, isPartialFor } from "./requirements/matrix.ts";
import { ALL_CASES, SUITE } from "./suite.ts";
import { SUITE_SHA256 } from "./suite-identity.ts";

/** Enumerate a complete role plan without loading an adapter or exercising a target. */
export function rolePlan(role: Role) {
  const cases = ALL_CASES.filter((testCase) => assertCaseScope(testCase) === role);
  const ids = new Set(cases.map(({ caseId }) => caseId));
  const clauses = CLAUSE_MATRIX.filter((clause) => clause.role.includes(role)).map((clause) => ({
    id: clause.clauseId,
    text: clause.text,
    specAnchor: clause.specAnchor,
    level: clause.level,
    applicability: clause.applicability,
    partial: isPartialFor(clause, role),
    ...(clause.partial?.[role] && { partialCoverage: clause.partial[role] }),
    cases: clause.caseIds.filter((caseId) => ids.has(caseId)),
    procedure: evidenceProcedureFor(clause)?.id,
  }));
  const procedures = new Set(clauses.map((clause) => clause.procedure));
  return {
    kind: "test-plan",
    suite: { ...SUITE, sha256: SUITE_SHA256 },
    spec: SPEC_SOURCE,
    role,
    items: REQUIREMENTS.filter((requirement) => requirement.role === role),
    cases: cases.map(({ caseId, assertion, observation }) => ({
      id: caseId,
      assertion,
      kind: observation?.kind ?? "protocol-visible",
    })),
    clauses,
    evidenceProcedures: EVIDENCE_PROCEDURES.filter(({ id }) => procedures.has(id)),
    evidenceDecisions: EVIDENCE_DECISIONS,
    scenarios: SECTION_9_SCENARIOS.filter(({ roles }) => roles.some((r) => r === role)).map((scenario) => ({
      id: scenario.id,
      title: scenario.title,
      procedures: scenario.procedures
        .filter(([, , , scope = scenario.roles]) => scope.some((r) => r === role))
        .map(([name, kind, steps, , applicableWhen]) => ({
          id: `${scenario.id}.${name}`,
          kind,
          steps,
          applicableWhen,
        })),
    })),
  };
}
