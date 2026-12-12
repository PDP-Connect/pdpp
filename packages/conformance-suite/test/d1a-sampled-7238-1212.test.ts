// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 7.23-8 (Core 1819): the D1a cases observe the duty on a disposable instance (an isolated control), one sampled
// instance per discontinuity. A pass with recorded exchanges reads as a sampled pass, never as a suite error.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { legacyRecord, selectedRow } from "./legacy-record-kit.ts";

const subject = { id: "fake adapter", version: "0", limits: [] };
const exchange = {
  request: { method: "GET", url: "<target-origin>/v1/streams/s/records", headers: {} },
  response: { status: 401, headers: {}, body: "{}" },
};

test("7.23-8: the D1a cases passing with recorded exchanges read as a sampled pass, not as an error", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const entry = plan.entries.find(({ record }) => record.id === "7.23-8");
  assert.ok(entry?.kind === "cases");
  const results = legacyAssertionResults(
    plan,
    entry.cases.map(({ legacy }) => {
      assert.equal(legacy?.partial?.scope, "sample");
      return {
        caseId: legacy.caseId,
        requirementId: "RS-3",
        assertion: "The replayed read after the cache window was refused.",
        outcome: "pass" as const,
        evidence: [exchange],
      };
    })
  );
  const report = assessPlan({ subject, plan, results });
  const record = report.records.find(({ record: saved }) => saved.id === "7.23-8");
  assert.equal(legacyRecord(record).outcome, "pass");
  assert.ok(selectedRow(record).testedOn?.length);
});
