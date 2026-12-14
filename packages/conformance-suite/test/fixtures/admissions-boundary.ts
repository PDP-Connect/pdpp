// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "../../src/report/plan.ts";
import type { CaseResult, Evidence } from "../../src/report/result.ts";
import { reason } from "../../src/report/verdict.ts";
import { CORE_RECORDS } from "../../src/requirements/records/index.ts";

// Inert case results: a broader case verdict is not evidence of the separately named record.
const evidence = [
  {
    request: { url: "https://fixture.invalid", method: "GET", headers: {} },
    response: { status: 200, headers: {}, body: "" },
  },
] as const satisfies readonly Evidence[];

export function admissionsBoundaryFixture() {
  const records = CORE_RECORDS.filter(({ id }) => ["7.15-4", "8.15-7", "8.15-8", "8.15-9"].includes(id));
  const plan = buildAssessmentPlan({ roles: ["authorization-server", "resource-server"], cases: [], records });
  const base = { assertion: "An inert outcome from the broader case", outcome: "pass", evidence } as const;
  const direct = records.find(({ id }) => id === "8.15-7")?.trigger;
  assert.ok(direct && direct.kind !== "unconditional");
  const saved = [
    {
      ...base,
      caseId: "AS-46/P7-ending-not-asked-for-shows-reason-and-offers-disposition",
      requirementId: "AS-46",
      byRecord: {
        "7.15-4": {
          outcome: "not-run",
          reason: reason.input("owner-ending", "No captured owner reason and continuing offer."),
        },
      },
    },
    {
      ...base,
      caseId: "RS-18/loopback-signed-url-expires-by-cache-deadline",
      requirementId: "RS-18",
      byRecord: {
        "8.15-7": {
          outcome: "not-applicable",
          applicability: {
            condition: { coreLine: direct.coreLine, condition: direct.condition },
            evidence: [
              { source: "Inert saved exchange", observation: "Known bytes delivered directly without a redirect." },
            ],
          },
        },
      },
    },
    {
      ...base,
      caseId: "RS-18/loopback-signed-url-expires-by-introspection-deadline",
      requirementId: "RS-18",
      byRecord: { "8.15-8": { outcome: "not-run", reason: reason.input("deadline", "No independent send time.") } },
    },
    ...(["token", "grant"] as const).map((bound) => ({
      ...base,
      caseId: `RS-18/loopback-signed-url-expires-by-${bound}-deadline`,
      requirementId: "RS-18",
      byRecord: { "8.15-9": { outcome: "pass" as const, evidence } },
    })),
  ] satisfies readonly CaseResult[];
  const report = assessPlan({
    subject: { id: "app", version: "1", limits: [] },
    plan,
    results: legacyAssertionResults(plan, saved),
    suite: { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) },
  });
  return { plan, report };
}
