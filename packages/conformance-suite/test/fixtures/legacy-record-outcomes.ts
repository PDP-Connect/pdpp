// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { buildAssessmentPlan, legacyAssertionResults } from "../../src/report/plan.ts";
import type { CaseResult } from "../../src/report/result.ts";
import { legacyOutcome } from "../legacy-view.ts";

const plan = buildAssessmentPlan({ roles: ["authorization-server", "resource-server"] });

export function outcomeForRecord(result: CaseResult, id: string) {
  // The plan types its stops; this fixture asserts the label `legacy-view.ts` gives it.
  const typed = legacyAssertionResults(plan, [result]).find(({ caseId }) => caseId === `${result.caseId}@${id}`);
  return typed && legacyOutcome(typed);
}
