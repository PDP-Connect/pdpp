// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseResult } from "../src/report/result.ts";
import { buildReport } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { reason } from "../src/report/verdict.ts";
import { REQUIREMENTS } from "../src/requirements/catalog.ts";
import { ALL_CASES, SUITE } from "../src/suite.ts";

const SECRET = "target-secret-token-9d41";
const target = { id: "t", version: "1", baseUrl: "https://t.invalid", roles: ["resource-server" as const] };
const run = { startedAt: "", finishedAt: "", timestampsFixed: true };

test("a published Not applicable keeps its Core condition and a Not verified keeps its cause and blocker, without target text", () => {
  const [first, second] = ALL_CASES.filter(
    (entry) => entry.requirementId && REQUIREMENTS.some(({ id }) => id === entry.requirementId)
  );
  assert.ok(first?.requirementId && second?.requirementId);
  const base = (entry: typeof first) => ({
    caseId: entry.caseId,
    requirementId: entry.requirementId as string,
    assertion: entry.assertion,
  });
  const cases: CaseResult[] = [
    {
      ...base(first),
      outcome: "not-applicable",
      detail: `Core line 2534: The AS and RS are separated. ${SECRET}`,
      applicability: {
        condition: { coreLine: 2534, condition: "The AS and RS are separated" },
        evidence: [{ observation: SECRET, source: "role manifest" }],
      },
    },
    {
      ...base(second),
      outcome: "not-run",
      detail: `Missing input: ${SECRET}`,
      reason: reason.blockedBy("RS-1/version-assertion", "The target has not answered the version check."),
    },
  ];
  const report = shareableReport(
    buildReport({
      suite: { ...SUITE, revision: "a".repeat(40), dirty: false },
      target,
      run,
      cases,
      registeredCases: ALL_CASES,
    })
  );
  const published = report.requirements.flatMap((row) => row.cases);
  const na = published.find(({ caseId }) => caseId === first.caseId);
  const nv = published.find(({ caseId }) => caseId === second.caseId);
  assert.deepEqual(na?.applicability?.condition, { coreLine: 2534, condition: "The AS and RS are separated" });
  assert.equal(nv?.reason?.code, "blocked-by:RS-1/version-assertion");
  assert.ok(!JSON.stringify(report).includes(SECRET));
});
