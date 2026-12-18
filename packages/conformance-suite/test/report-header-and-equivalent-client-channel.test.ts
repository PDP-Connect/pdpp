// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderAssessmentText } from "../src/report/assessment-text.ts";
import type { AssertionPlanItem, AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const HEADER = /^Record fails: 2; warnings: 1 recommended \(SHOULD;/mu;

test("the existing client-channel observation is registered for both equivalent Core records", () => {
  const cases = TOKEN_LIFECYCLE_CASES.filter((entry) => entry.requirements.some(({ id }) => id === "AS-18b"));
  assert.equal(cases.length, 1);
  const equivalent = cases[0]?.requirements.find(({ id }) => id === "8.3-18");
  assert.equal(equivalent?.coreLine, 2014);
  assert.equal(equivalent?.role, "authorization-server");
});

test("the rendered header counts required and recommended record fails separately", () => {
  const item = (id: string, level: AssertionPlanItem["requirement"]["level"]): AssertionPlanItem => ({
    caseId: `${id}/fixture`,
    requirement: {
      id,
      level,
      role: "client",
      coreLine: 123,
      evidenceMethod: "exchange",
      text: "Synthetic conformance requirement",
      trigger: { kind: "unconditional" },
    },
  });
  const plan = [item("required-one", "must"), item("required-two", "must-not"), item("recommended-one", "should")];
  const results = plan.map(
    ({ caseId }): AssertionResult => ({
      caseId,
      outcome: "fail",
      detail: "Synthetic finding",
      evidence: [{ source: "fixture", observation: "Synthetic observation" }],
    })
  );
  const report = buildAssessmentReport({
    subject: { id: "synthetic-header", version: "1", limits: [] },
    plan,
    results,
  });
  assert.match(renderAssessmentText(report), HEADER);
});
