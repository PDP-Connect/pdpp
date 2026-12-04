// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssertionPlanItem, AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import type { CoreCondition } from "../src/requirements/catalog.ts";

test("an unconditional Core duty cannot be assessed as not applicable", () => {
  const item: AssertionPlanItem = {
    caseId: "AS-47/recovery-required",
    requirement: {
      id: "AS-47",
      role: "authorization-server",
      coreLine: 1804,
      level: "must",
      evidenceMethod: "exchange",
      trigger: { kind: "unconditional" },
    },
  };
  const result: AssertionResult = {
    caseId: item.caseId,
    outcome: "not-applicable",
    condition: item.requirement.trigger as CoreCondition,
    evidence: [{ source: "Adapter declaration", observation: "The deployment has no lifecycle recovery." }],
  };
  assert.throws(
    () =>
      buildAssessmentReport({ subject: { id: "test AS", version: "1", limits: [] }, plan: [item], results: [result] }),
    { message: "An unconditional requirement cannot be not applicable: AS-47/recovery-required" }
  );
});
