// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { markdownFromText, renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { renderAssessmentText } from "../src/report/assessment-text.ts";
import { assessmentView } from "../src/report/assessment-view.ts";
import { renderMarkdown } from "../src/report/markdown.ts";
import type { AssertionPlanItem, AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport, buildReport } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";

const cliPath = fileURLToPath(new URL("../src/cli/assess-report.ts", import.meta.url));
const packageRoot = fileURLToPath(new URL("..", import.meta.url));

const present = <T>(value: T | undefined): T => {
  if (value === undefined) {
    throw new Error("Expected a fixture entry that is not there.");
  }
  return value;
};
const BAD_ESCAPED = /bad\\\|\\`&lt;script&gt;/u;
const SUBJECT = /subject/u;
const FAILED_VERDICT = /failed/u;
const ALL_PASSED_VERDICT = /every selected record passed or carries only a warning/u;
const EXIT_ZERO_DISAGREES = /exit code 0 disagrees/u;
const INCOMPLETE_VERDICT = /incomplete/u;
const DISAGREES = /disagrees/u;
const hostile = "bad|`<script>\u001b";
const RAW_BLOCK_SYNTAX = /<script>|^---$|^- item$|^> quote$|^1\. numbered$/mu;
const ESCAPED_SCRIPT = /&lt;script&gt;&amp;/u;

test("plain assessment text cannot introduce HTML or Markdown block syntax", () => {
  const rendered = markdownFromText("title\n<script>&\n---\n- item\n> quote\n1. numbered");
  assert.doesNotMatch(rendered, RAW_BLOCK_SYNTAX);
  assert.match(rendered, ESCAPED_SCRIPT);
});
const item = (id: string, level: AssertionPlanItem["requirement"]["level"] = "must"): AssertionPlanItem => ({
  caseId: `${id}/case`,
  requirement: {
    id,
    role: "client",
    level,
    coreLine: 123,
    text: `Core sentence for ${id} ${hostile}`,
    evidenceMethod: "exchange",
    trigger: { kind: "core-condition", condition: "when enabled", coreLine: 124 },
  },
});
const plan = [item("one"), item("two"), item("three"), item("four"), item("advice", "should"), item("choice", "may")];
const results: AssertionResult[] = [
  { caseId: "one/case", outcome: "pass", evidence: [{ source: hostile, observation: "observed" }] },
  { caseId: "two/case", outcome: "fail", detail: "wrong", evidence: [{ source: "wire", observation: "refused" }] },
  {
    caseId: "three/case",
    outcome: "not-applicable",
    condition: { condition: "when enabled", coreLine: 124 },
    evidence: [{ source: "inventory", observation: "absent" }],
  },
  { caseId: "four/case", outcome: "not-run", reason: reason.fixture("fixture", "fixture") },
];
const report = buildAssessmentReport({
  subject: { id: hostile, version: "1", limits: ["test only"] },
  plan,
  results,
  signedStatements: [
    { kind: "self-signed", signer: "operator", statement: "claim", signature: "sig", requirementIds: ["one"] },
    {
      kind: "reviewed",
      signer: "operator",
      reviewer: "reviewer",
      statement: "reviewed claim",
      signature: "sig",
      requirementIds: ["two"],
    },
  ],
});
test("a split record shows measured evidence and the separately screened statement", () => {
  const split = {
    ...report,
    required: report.required.map((row) => row.caseId === "four/case" && row.outcome === "not-run"
      ? { ...row, observedPass: true as const,
          evidence: [{ source: "fixture", observation: "measured sub-condition" }] }
      : row),
    slots: [{ caseId: "four/case", requirementId: "four", label: "Attested, not reviewed" as const }],
  };
  for (const rendered of [renderAssessmentText(split), renderAssessmentMarkdown(split)]) {
    assert.match(rendered, /Measured part: PASS/u);
    assert.match(rendered, /measured sub-condition/u);
    assert.match(rendered, /Statement part: Attested, not reviewed/u);
  }
});


test("renders all findings and counts, and shows unscreened statements without crediting them", () => {
  for (const output of [
    renderAssessmentText(report),
    renderAssessmentMarkdown(report),
    JSON.stringify(assessmentView(report)),
  ]) {
    for (const value of [
      "one",
      "123",
      "Core sentence for one",
      "observed",
      "wrong",
      "refused",
      "when enabled",
      "absent",
      "fixture",
      "Unverified (not screened, not counted)",
      "reviewer",
    ]) {
      assert.ok(output.includes(value), value);
    }
    assert.ok(!output.includes("<script>"));
    assert.ok(!output.includes("\u001b"));
  }
  assert.equal(assessmentView(report).roles[0]?.counts.pass, 1);
  // These statements were never screened, so none counts as attested.
  assert.equal(assessmentView(report).roles[0]?.counts.attested, 0);
  assert.match(renderAssessmentMarkdown(report), BAD_ESCAPED);
});

test("CLI prints a report and returns its assessment exit code", () => {
  const dir = mkdtempSync(join(tmpdir(), "assessment-render-"));
  try {
    for (const code of [0, 1, 2] as const) {
      const file = join(dir, `${code}.json`);
      const selected = code === 2 ? [] : [present(results[code === 1 ? 1 : 0])];
      writeFileSync(
        file,
        JSON.stringify(
          buildAssessmentReport({
            subject: { id: "subject", version: "1", limits: [] },
            plan: [present(plan[code === 1 ? 1 : 0])],
            results: selected,
          })
        )
      );
      const run = spawnSync(process.execPath, ["--import", "tsx", cliPath, file, "--markdown"], {
        cwd: packageRoot,
        encoding: "utf8",
      });
      assert.equal(run.status, code, run.stderr);
      assert.match(run.stdout, SUBJECT);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("legacy review table escapes untrusted values without code spans", () => {
  const base = buildReport({
    suite: { name: "test", version: "1" },
    target: { id: "t", version: "1", baseUrl: "http://localhost:1", roles: ["client"] },
    run: { startedAt: "", finishedAt: "", timestampsFixed: true },
    cases: [],
  });
  const packet = {
    clauseId: hostile,
    role: hostile,
    outcome: "pass",
    claim: hostile,
    reviewedBy: hostile,
    reviewedOn: hostile,
    evidenceFiles: [{ path: hostile, sha256: hostile, description: hostile }],
  };
  const output = renderMarkdown({ ...base, reviewEvidence: [packet] } as unknown as Parameters<
    typeof renderMarkdown
  >[0]);
  const row = output.split("\n").find((line) => line.includes("&lt;script&gt;"));
  assert.ok(row);
  assert.ok(row.includes("bad\\|\\`&lt;script&gt;"));
  assert.equal((row.match(/(?<!\\)\|/gu) ?? []).length, 8);
});

test("the headline verdict follows the required outcomes, and names an exit code that disagrees", () => {
  const failing = { ...report, exitCode: 0 as const };
  const failView = assessmentView(failing);
  assert.match(failView.verdict, FAILED_VERDICT);
  assert.doesNotMatch(failView.verdict, ALL_PASSED_VERDICT);
  assert.equal(failView.exitCodeDisagrees, true);
  assert.match(renderAssessmentText(failing), EXIT_ZERO_DISAGREES);

  // A failure beats incomplete evidence, so exit code 2 with a failed required record is still a failure.
  const hidden = { ...report, exitCode: 2 as const };
  assert.match(assessmentView(hidden).verdict, FAILED_VERDICT);
  assert.equal(assessmentView(hidden).exitCodeDisagrees, true);

  // A report whose exit code agrees is not flagged.
  assert.equal(assessmentView(report).exitCodeDisagrees, false);
  const incomplete = buildAssessmentReport({
    subject: { id: "subject", version: "1", limits: [] },
    plan: [present(plan[3])],
    results: [],
  });
  assert.equal(assessmentView(incomplete).exitCodeDisagrees, false);
  assert.match(assessmentView({ ...incomplete, exitCode: 0 }).verdict, INCOMPLETE_VERDICT);
  const passing = buildAssessmentReport({
    subject: { id: "subject", version: "1", limits: [] },
    plan: [present(plan[0])],
    results: [present(results[0])],
  });
  assert.equal(assessmentView(passing).exitCodeDisagrees, false);
  assert.match(assessmentView({ ...passing, exitCode: 1 }).verdict, ALL_PASSED_VERDICT);
  assert.equal(assessmentView({ ...passing, exitCode: 1 }).exitCodeDisagrees, true);
});

test("CLI exits by the records when the stored exit code says the report passed", () => {
  const dir = mkdtempSync(join(tmpdir(), "assessment-render-"));
  try {
    const file = join(dir, "tampered.json");
    writeFileSync(file, JSON.stringify({ ...report, exitCode: 0 }));
    const run = spawnSync(process.execPath, ["--import", "tsx", cliPath, file], {
      cwd: packageRoot,
      encoding: "utf8",
    });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, DISAGREES);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("not-verified family observations provide authored next steps without changing the verdict", () => {
  const missing: AssertionResult = {
    caseId: "one/case",
    outcome: "not-run",
    reason: reason.control("families.resources", "Family adapter: resources"),
  };
  const familyReport = buildAssessmentReport({
    subject: { id: "fixture", version: "1", limits: [] },
    plan: [present(plan[0])],
    results: [missing],
  });
  const view = assessmentView(familyReport);
  assert.equal(view.roles[0]?.counts.notRun, 1);
  assert.equal(view.roles[0]?.assertions[0]?.outcome, "not-run");
  for (const rendered of [renderAssessmentText(familyReport), renderAssessmentMarkdown(familyReport)]) {
    assert.ok(rendered.includes("Family adapter: resources"));
    assert.ok(rendered.includes("Next step:"));
    assert.ok(rendered.includes("Record operator adapters"));
  }
});

test("reference and advisory duties without cases are visible in the assessment view and text", () => {
  const gapsReport = buildAssessmentReport({
    subject: { id: "fixture", version: "1", limits: [] },
    plan: [],
    results: [],
    inventory: {
      entries: [present(plan[4]).requirement, present(plan[5]).requirement].map((record) => ({
        kind: "gap",
        record,
        cause: "suite",
        text: "Suite case",
      })),
      outOfScope: [],
    },
  });
  const view = assessmentView(gapsReport);
  assert.equal(view.shouldGaps[0]?.requirementId, "advice");
  assert.equal(view.mayGaps[0]?.requirementId, "choice");
  for (const rendered of [renderAssessmentText(gapsReport), renderAssessmentMarkdown(gapsReport)]) {
    assert.ok(rendered.includes("UNCOVERED · advice"));
    assert.ok(rendered.includes("UNCOVERED · choice"));
    assert.ok(rendered.includes("Next step:"));
  }
});

test("incomplete or inconsistent required coverage does not render as a pass", () => {
  const subject = { id: "fixture", version: "1", limits: [] };
  const passing = buildAssessmentReport({ subject, plan: [present(plan[0])], results: [present(results[0])] });
  for (const incomplete of [
    { ...passing, records: [], required: [] },
    { ...passing, records: [] },
    { ...passing, required: [] },
    { ...passing, subject: { ...subject, id: "  " } },
    { ...passing, subject: { ...subject, version: " " } },
    { ...passing, records: passing.records.map((record) => ({ ...record, caseIds: ["other"] })) },
  ]) {
    const view = assessmentView(incomplete);
    assert.equal(view.impliedExitCode, 2, view.verdict);
    assert.match(view.verdict, INCOMPLETE_VERDICT);
  }
});

test("CLI returns failure when a required assertion contradicts a passing record", () => {
  const passing = buildAssessmentReport({
    subject: { id: "fixture", version: "1", limits: [] },
    plan: [present(plan[0])],
    results: [present(results[0])],
  });
  const assertion = present(passing.required[0]);
  const contradicted = {
    ...passing,
    required: [
      {
        ...assertion,
        outcome: "fail" as const,
        detail: "wrong",
        evidence: [{ source: "fixture", observation: "wrong" }] as const,
      },
    ],
  };
  const dir = mkdtempSync(join(tmpdir(), "assessment-render-"));
  try {
    const file = join(dir, "contradicted.json");
    writeFileSync(file, JSON.stringify(contradicted));
    const run = spawnSync(process.execPath, ["--import", "tsx", cliPath, file], {
      cwd: packageRoot,
      encoding: "utf8",
    });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, FAILED_VERDICT);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("report construction removes credential-shaped data from sourced verdicts", () => {
  const marker = "syntheticCredentialForReportTest";
  const value = `Authorization: Bearer ${marker}`;
  const evidence = [{ source: value, observation: value }] as const;
  const built = buildAssessmentReport({
    subject: { id: "fixture", version: "1", limits: [] },
    plan: plan.slice(0, 3),
    results: [
      { caseId: "one/case", outcome: "pass", evidence },
      { caseId: "two/case", outcome: "fail", detail: value, evidence },
      {
        caseId: "three/case",
        outcome: "not-applicable",
        condition: { condition: "when enabled", coreLine: 124 },
        evidence,
      },
    ],
  });
  assert.deepEqual(
    built.required.map(({ outcome }) => outcome),
    ["pass", "fail", "not-applicable"]
  );
  assert.ok(!JSON.stringify(built).includes(marker));
  assert.ok(JSON.stringify(built).includes("[redacted]"));
});

test("role attestation counts distinct screened requirements rather than slots", () => {
  const view = assessmentView({
    ...report,
    slots: [
      { caseId: "one/declaration", label: "Attested, not reviewed", requirementId: "one" },
      { caseId: "one/other", label: "Attested, not reviewed", requirementId: "one" },
    ],
  });
  assert.equal(present(view.roles[0]).counts.attested, 1);
});
