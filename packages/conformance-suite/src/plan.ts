// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { assertCaseScope } from "./report/result.ts";
import { SECTION_9_SCENARIOS } from "./report/section9-scenarios.ts";
import type { Role } from "./requirements/catalog.ts";
import { REQUIREMENTS, SPEC_SOURCE } from "./requirements/catalog.ts";
import { evidenceProcedureFor } from "./requirements/evidence-plans.ts";
import { CLAUSE_MATRIX } from "./requirements/matrix.ts";
import { ALL_CASES, SUITE } from "./suite.ts";
import { SUITE_SHA256 } from "./suite-identity.ts";

/** Enumerate a complete role plan without loading an adapter or exercising a target. */
export function rolePlan(role: Role) {
  const cases = ALL_CASES.filter((testCase) => assertCaseScope(testCase) === role);
  const ids = new Set(cases.map(({ caseId }) => caseId));
  const clauses = CLAUSE_MATRIX.filter((clause) => clause.role.includes(role)).map((clause) => ({
    id: clause.clauseId,
    text: clause.text,
    level: clause.level,
    applicability: clause.applicability,
    cases: clause.caseIds.filter((caseId) => ids.has(caseId)),
    procedure: evidenceProcedureFor(clause)?.id,
  }));
  return {
    kind: "test-plan",
    suite: { ...SUITE, sha256: SUITE_SHA256 },
    spec: SPEC_SOURCE,
    role,
    items: REQUIREMENTS.filter((requirement) => requirement.role === role),
    cases: cases.map(({ caseId, assertion }) => ({ id: caseId, assertion })),
    clauses,
    scenarios: SECTION_9_SCENARIOS.filter(({ roles }) => roles.some((r) => r === role)).map((scenario) => ({
      id: scenario.id,
      title: scenario.title,
      procedures: scenario.procedures
        .filter(([, , , scope = scenario.roles]) => scope.some((r) => r === role))
        .map(([name, kind, steps]) => ({ id: `${scenario.id}.${name}`, kind, steps })),
    })),
  };
}
