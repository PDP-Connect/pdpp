// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import * as publish from "../src/report/publish.ts";
import type { AssertionPlanItem, AssessmentReport, RecordResult } from "../src/report/result.ts";
import { buildAssessmentReport, countRecords } from "../src/report/result.ts";

const REVISION = "1234567890abcdef1234567890abcdef12345678";
const REVIEWER = "Synthetic review team";
const CLAIM = "The relay returns records without retaining them.";
const PRIVATE_SOURCE = "src/server/private/relay.ts:26,41; package.json:2,3";
const DIRECT_SOURCE = "Observed public endpoint";
const RULE_REQUIREMENT: AssertionPlanItem["requirement"] = {
  id: "CL-1",
  role: "client",
  coreLine: 200,
  text: "The client MUST report the observation.",
  level: "must",
  evidenceMethod: "exchange",
  trigger: { kind: "unconditional" },
};
const RULES: readonly AssertionPlanItem[] = [{ caseId: "client/case", requirement: RULE_REQUIREMENT }];
const EVIDENCE = [{ source: PRIVATE_SOURCE, observation: CLAIM }] as const;

function assessment(reviewer?: string): AssessmentReport {
  const ordinary = buildAssessmentReport({
    subject: { id: "Synthetic hosted client", version: "1", limits: [] },
    plan: RULES,
    results: [
      {
        caseId: "client/case",
        outcome: "pass",
        evidence: [{ source: DIRECT_SOURCE, observation: "The endpoint returned the observation." }],
      },
    ],
  });
  const condition = { coreLine: 211, condition: "The target retains a copy." };
  const records: RecordResult[] = [
    ...ordinary.records,
    {
      state: "not-applicable",
      caseIds: [],
      basis: {
        code: "capability:core-212",
        condition,
        evidence: EVIDENCE,
        item: "core-212",
        shownBy: "declaration",
      },
      record: {
        ...RULE_REQUIREMENT,
        id: "CL-2",
        coreLine: 212,
        trigger: { kind: "core-condition", ...condition },
      },
    },
    {
      state: "not-applicable",
      caseIds: [],
      basis: {
        code: "role:data-holder",
        role: "data-holder",
        duty: {
          basis: "The app owns the retained copy.",
          coreLines: ["214"],
          dataHolder: "The app",
          declarationSource: "src/app/[id]/route.ts:15",
          groupId: "retained",
          groupTitle: "Retained data",
        },
      },
      record: { ...RULE_REQUIREMENT, id: "CL-3", coreLine: 213 },
    },
  ];
  return {
    ...ordinary,
    counts: countRecords(records),
    records,
    implementationStatement: {
      facts: { custody: EVIDENCE },
      implementation: "Synthetic hosted client",
      revision: REVISION,
      schemaVersion: 1,
      ...(reviewer ? { reviewer } : {}),
    },
  };
}

const PRIVATE_LOCATIONS = /src\/|(?:relay\.ts|route\.ts|package\.json):\d/u;
const rows = (report: AssessmentReport) =>
  report.records.map((row) => ({
    id: row.record.id,
    coreLine: row.record.coreLine,
    state: row.state,
    verdict: row.state === "selected" ? row.verdict : undefined,
    basis: row.state === "not-applicable" ? row.basis.code : undefined,
  }));

test("public assessment Markdown removes source citations while preserving claims, reviewer, revision and Core lines", () => {
  const full = assessment(REVIEWER);
  const markdown = renderAssessmentMarkdown(full, { public: true });
  assert.doesNotMatch(markdown, PRIVATE_LOCATIONS);
  assert.ok(markdown.includes(`reviewed against ${REVISION} by ${REVIEWER}`));
  assert.ok(markdown.includes("code-level evidence held by the reviewer"));
  assert.ok(markdown.includes(CLAIM));
  assert.ok(markdown.includes(DIRECT_SOURCE));
  for (const { coreLine } of rows(full)) {
    assert.ok(markdown.includes(`Core line ${coreLine}`));
  }
  assert.match(renderAssessmentMarkdown(full), PRIVATE_LOCATIONS);
});

test("public assessment JSON projects all citation channels without mutating outcomes or the full report", () => {
  const full = assessment(REVIEWER);
  const baseline = JSON.stringify(full);
  const projected = publish.publicAssessmentReport(full);
  const published = JSON.stringify(projected);
  assert.doesNotMatch(published, PRIVATE_LOCATIONS);
  assert.deepEqual(rows(projected), rows(full));
  assert.deepEqual(projected.counts, full.counts);
  assert.equal(projected.exitCode, full.exitCode);
  assert.deepEqual(projected.required, full.required);
  assert.equal(projected.implementationStatement?.revision, REVISION);
  assert.equal(projected.implementationStatement?.reviewer, REVIEWER);
  assert.ok(published.includes(CLAIM));
  assert.ok(published.includes("code-level evidence held by the reviewer"));
  assert.equal(JSON.stringify(full), baseline);
  assert.match(baseline, PRIVATE_LOCATIONS);
});

test("a source statement with no recorded reviewer does not acquire an attribution", () => {
  const report = assessment();
  const publicJson = publish.publicAssessmentReport(report);
  assert.equal(publicJson.implementationStatement?.reviewer, undefined);
  const markdown = renderAssessmentMarkdown(report, { public: true });
  assert.ok(markdown.includes(`reviewed against ${REVISION} (reviewer not recorded)`));
  assert.ok(markdown.includes("code-level evidence withheld"));
  assert.doesNotMatch(markdown, PRIVATE_LOCATIONS);
});
