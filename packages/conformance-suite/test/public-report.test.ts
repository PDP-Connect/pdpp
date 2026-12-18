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

// The website's pdpp:refresh scan (the website's scripts/pdpp-refresh.mjs, SOURCE_CITATION), copied exactly. The suite's
// definition must stay equal to it, or a report the suite calls public is refused by the site.
const SITE_SOURCE_CITATION = /(?:\bsrc\/[\w./[\]-]+(?::\d+(?:[,-]\d+)*)?|\b[\w./[\]-]+\.[a-z][\w-]*:\d+(?:[,-]\d+)*)/iu;

function* strings(value: unknown, path: string): Generator<readonly [string, string]> {
  if (typeof value === "string") yield [path, value];
  else if (Array.isArray(value)) for (const [i, item] of value.entries()) yield* strings(item, `${path}[${i}]`);
  else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) yield* strings(item, `${path}.${key}`);
  }
}

const citations = (value: unknown) => [...strings(value, "$")].filter(([, text]) => SITE_SOURCE_CITATION.test(text));

test("the suite's source citation definition is the website's", () => {
  assert.equal(publish.SOURCE_CITATION.source, SITE_SOURCE_CITATION.source);
  assert.equal(publish.SOURCE_CITATION.flags, SITE_SOURCE_CITATION.flags);
});

test("the public view carries no source citation in observations, reasons, or signed and refused statements", () => {
  const base = assessment(REVIEWER);
  const cited = "The adapter declares packages absent (packages/core/src/pdpp-http/pdpp-auth.ts:1098: one grant each).";
  const statementText =
    "A session expires below the floor (packages/core/src/localdb/query.ts:529–571,744–767). Test at packages/server/src/localdb/replace-public.test.ts:156–169 and src/routes/pdpp-records.ts.";
  const statement = {
    kind: "self-signed",
    requirementIds: ["CL-1"],
    signer: "Synthetic signer",
    statement: statementText,
    issuedAt: "2026-12-11T00:00:00Z",
    expiresAt: "2027-03-11T00:00:00Z",
    subjectSha256: "a".repeat(64),
    signature: "c2lnbmF0dXJl",
  };
  const full = {
    ...base,
    required: base.required.map((item) => ({
      ...item,
      evidence: [{ source: DIRECT_SOURCE, observation: "Only fetch is apps/account/src/lib/owner.ts:296 here." }],
      reason: { code: "input:capability:packages", text: cited },
    })),
    records: base.records.map((row) =>
      row.state === "not-applicable" && "evidence" in row.basis
        ? {
            ...row,
            basis: {
              ...row.basis,
              evidence: [
                { source: DIRECT_SOURCE, observation: "answers from stored instances (src/routes/pdpp-records.ts)" },
              ],
            },
          }
        : row.state === "selected"
          ? { ...row, reasons: [{ code: "input:capability:packages", text: cited }] }
          : row
    ),
    signedStatements: [statement],
    refused: [{ statement, refusals: [{ reason: "executable-observation-required", detail: `see ${statementText}` }] }],
  } as unknown as AssessmentReport;
  assert.ok(citations(full).length >= 5, "the fixture must carry citations in every channel");
  const baseline = JSON.stringify(full);
  const projected = publish.publicAssessmentReport(full);
  assert.deepEqual(citations(projected), []);
  assert.deepEqual(citations(JSON.parse(JSON.stringify(projected))), []);
  assert.equal(JSON.stringify(full), baseline);
  assert.ok(citations(full).length > 0, "the private view keeps its citations");
  const shown = projected as unknown as { signedStatements: { statement: string; signature: string }[] };
  assert.match(
    shown.signedStatements[0]?.statement ?? "",
    /^A session expires below the floor \(\[code reference withheld\]\)\. Test at \[code reference withheld\] and \[code reference withheld\]\.$/u
  );
  assert.equal(shown.signedStatements[0]?.signature, "c2lnbmF0dXJl");
});
