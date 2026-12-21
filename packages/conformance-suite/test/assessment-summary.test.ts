// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { assessmentSummary } from "../src/report/assessment-summary.ts";
import { collapseEvidence } from "../src/report/assessment-text.ts";
import type { AssessmentReport } from "../src/report/result.ts";

test("ranks the primary reasons by distinct selected record and shows the failed exchange", () => {
  const reasons = [
    [184, "control:families.tokens", "The adapter does not provide this control."],
    [197, "product-answered:authorization.declare", "The server answered HTTP 400."],
    [239, "input:decision:declarationSubmit", "The server answered HTTP 500."],
  ] as const;
  const gaps = reasons.flatMap(([count, code, text], group) =>
    Array.from({ length: count }, (_, i) => ({
      state: "selected", verdict: "not-run", record: { role: "authorization-server", id: `A.${group}.${i}` },
      reasons: [{ code, text }, { code: "rerun", text: "Secondary reason, not counted." }],
    })));
  const report = {
    subject: { id: "example", version: "measurement" }, suite: { revision: "a".repeat(40) },
    records: [...gaps, {
      state: "selected", verdict: "pass", record: { role: "resource-server", id: "8.1" }, reasons: [],
    }, {
      state: "selected", verdict: "fail", record: { role: "resource-server", id: "8.2", coreLine: 2056, text: "The required | rule." },
      violations: [{ evidence: [{ observation: "Observed <a> instead." }, { observation: "Not the deciding line." }] }], reasons: [],
    }, { state: "not-applicable", record: { role: "client", id: "7.1" } }],
  } as unknown as AssessmentReport;
  const text = assessmentSummary(report, "at least one selected record failed").join("\n");
  assert.match(text, /Verdict: at least one selected record failed\./u);
  assert.match(text, /\| authorization-server \| 0 \| 0 \| 620 \(620 not run, 0 inconclusive, 0 error\) \|/u);
  assert.match(text, /\| 8\.2 \| 2056 \| The required \\\| rule\. \| Observed &lt;a&gt; instead\./u);
  assert.doesNotMatch(text, /Not the deciding line|Secondary reason/u);
  assert.deepEqual(text.split("\n").filter((line) => /^\| \d+ \| Your/u.test(line)).map((line) => line.split("|")[1]?.trim()), ["239", "197", "184"]);
  assert.match(text, /adapter-contract\.md#62-routes/u);
});

test("identical detail evidence is shown once with its count without collapsing different sources", () => {
  const same = "  Evidence: One exchange (source: first)";
  const other = "  Evidence: One exchange (source: second)";
  assert.deepEqual(collapseEvidence([same, other, ...new Array<string>(17).fill(same), "  Core: keep"]),
    [same + " (×18)", other, "  Core: keep"]);
});

test("the assessed revision and a mismatched maker statement appear before the totals", () => {
  const report = {
    subject: { id: "example", version: "measurement" },
    statementMismatch: { assessedRevision: "current-revision", reviewedRevision: "prior-revision" },
    records: [],
  } as unknown as AssessmentReport;
  const summary = assessmentSummary(report, "evidence incomplete");
  const table = summary.findIndex((entry) => entry.startsWith("| Role"));
  assert.ok(table > 0);
  assert.ok(summary.slice(0, table).includes("Subject revision: current-revision"));
  assert.ok(summary.slice(0, table).includes("Implementation statement reviewed for prior-revision, not for current-revision"));
});
