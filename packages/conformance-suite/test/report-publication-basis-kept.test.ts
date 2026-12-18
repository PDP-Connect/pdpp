// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseResult } from "../src/report/result.ts";
import { buildReport } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { reason } from "../src/report/verdict.ts";
import { ALL_CASES, SUITE } from "../src/suite.ts";

const SECRET = "private-target-text-7731";
const publishedTarget = { id: "t", version: "1", baseUrl: "https://t.invalid", roles: ["resource-server" as const] };
const publishedRun = { startedAt: "2026-12-01T00:00:00Z", finishedAt: "2026-12-01T00:00:01Z", timestampsFixed: true };
const withSuite = (suite: { dirty: boolean | null; revision: string | null }, cases: readonly CaseResult[] = []) =>
  buildReport({ suite: { ...SUITE, ...suite }, target: publishedTarget, run: publishedRun, cases });

test("a published case keeps the Core condition and who must act, never the target's own text", () => {
  const [registeredCase, second] = ALL_CASES.filter((entry) => entry.requirementId?.startsWith("RS-"));
  assert.ok(registeredCase?.requirementId && second?.requirementId);
  const results: CaseResult[] = [
    {
      caseId: registeredCase.caseId,
      requirementId: registeredCase.requirementId,
      assertion: "asserts",
      outcome: "not-applicable",
      detail: SECRET,
      applicability: {
        condition: { condition: "the AS supports PAR", coreLine: 99 },
        evidence: [{ source: "metadata", observation: SECRET }],
      },
    },
    {
      caseId: second.caseId,
      requirementId: second.requirementId,
      assertion: "asserts",
      outcome: "not-run",
      detail: SECRET,
      reason: reason.blockedBy("AS-1/version", "The target has not answered the version check."),
    },
  ];
  const shared = shareableReport({
    ...withSuite({ revision: "a".repeat(40), dirty: false }, results),
  });
  const published = shared.requirements.flatMap(({ cases }) => cases);
  const na = published.find(({ outcome }) => outcome === "not-applicable");
  const nv = published.find(({ outcome }) => outcome === "not-run");
  assert.deepEqual(na?.applicability, { condition: { condition: "the AS supports PAR", coreLine: 99 } });
  assert.equal(nv?.reason?.code, "blocked-by:AS-1/version");
  assert.equal(JSON.stringify(shared).includes(SECRET), false);
});
