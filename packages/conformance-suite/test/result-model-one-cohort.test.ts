// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// report.json, requirements.json, report.md and assessment.json state one result per record, in one vocabulary
// (docs/verdict-model.md). This test runs the production writer, the CLI, on the self-test and compares the three JSON
// files record by record: the same record set, verdict, typed reasons and applicability. A second test proves a private
// detail never reaches the two files that stay shareable in shape.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { renderMarkdown } from "../src/report/markdown.ts";
import type { RecordSummary } from "../src/report/record-result.ts";
import { summarizeRecord } from "../src/report/record-result.ts";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import type { CaseResult } from "../src/report/result.ts";
import { buildReport } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { VERDICTS } from "../src/report/verdict.ts";
import { ALL_CASES, SUITE } from "../src/suite.ts";

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));

/** Words the result model retired. They may stay only where an old report is read, never in what the suite writes. */
const RETIRED_WORDS = /"(?:not-verified|advisory|out-of-scope|UNVERIFIED)"/u;

interface Written {
  readonly assessment: { readonly records: readonly Parameters<typeof summarizeRecord>[0][] };
  readonly markdown: string;
  readonly report: { readonly records?: readonly RecordSummary[]; readonly reportVersion: string };
  readonly requirements: {
    readonly header: { readonly reportVersion?: string };
    readonly records?: readonly RecordSummary[];
  };
  readonly texts: readonly string[];
}

async function runSelfTest(scratch: string): Promise<Written> {
  const files = {
    report: path.join(scratch, "report.json"),
    requirements: path.join(scratch, "requirements.json"),
    assessment: path.join(scratch, "assessment.json"),
    markdown: path.join(scratch, "report.md"),
  };
  const cli = path.join(here, "..", "src", "cli.ts");
  await execFileAsync(
    process.execPath,
    [
      "--import",
      "tsx",
      cli,
      "--target",
      "self-test",
      "--quiet",
      "--json",
      files.report,
      "--requirements-json",
      files.requirements,
      "--assessment-json",
      files.assessment,
      "--markdown",
      files.markdown,
    ],
    { env: { ...process.env, SOURCE_DATE_EPOCH: "1758153600" }, maxBuffer: 256 * 1024 * 1024 }
  ).catch((error: { code?: number; stderr?: string }) => {
    // Exit 1 (an observed failure) and 2 (incomplete evidence) both write every file. Exit 70 or 0 with no files does not.
    assert.ok(error.code === 1 || error.code === 2, `the CLI failed to write its files: ${error.stderr ?? error.code}`);
  });
  const texts = Object.values(files).map((file) => readFileSync(file, "utf8"));
  return {
    report: JSON.parse(texts[0] as string),
    requirements: JSON.parse(texts[1] as string),
    assessment: JSON.parse(texts[2] as string),
    markdown: texts[3] as string,
    texts,
  };
}

describe("one result per record, in one vocabulary, in every file the suite writes", () => {
  it("states the same record set, verdicts, reasons and applicability in report.json, requirements.json and assessment.json", async (t) => {
    const scratch = mkdtempSync(path.join(tmpdir(), "pdpp-one-cohort-"));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const written = await runSelfTest(scratch);

    const assessed = written.assessment.records.map(summarizeRecord);
    assert.ok(assessed.length > 1000, "the self-test assesses every selected, not-applicable and uncovered record");
    assert.equal(written.report.reportVersion, "3");
    assert.equal(written.requirements.header.reportVersion, "3");
    assert.deepEqual(written.report.records, assessed, "report.json must carry assessment.json's records");
    assert.deepEqual(written.requirements.records, assessed, "requirements.json must carry assessment.json's records");

    const verdicts = new Set(assessed.flatMap((row) => (row.state === "selected" ? [row.verdict] : [])));
    assert.ok([...verdicts].every((verdict) => (VERDICTS as readonly string[]).includes(verdict)));
    for (const row of assessed) {
      if (row.state === "selected" && row.verdict !== "pass") {
        assert.ok(row.reasons.length > 0, `${row.id} is ${row.verdict} and must say why`);
      }
    }
    for (const text of written.texts) {
      assert.doesNotMatch(text, RETIRED_WORDS);
    }
  });

  it("keeps a private detail out of report.json, requirements.json and report.md", () => {
    const marker = "INERT-REDACTION-MARKER-0f3a";
    const registered = ALL_CASES.find(({ requirementId }) => requirementId === "AS-12");
    assert.ok(registered);
    const result: CaseResult = {
      caseId: registered.caseId,
      requirementId: "AS-12",
      outcome: "fail",
      assertion: "Observed.",
      detail: `The target said ${marker}.`,
      evidence: [
        {
          request: { method: "GET", url: "http://127.0.0.1:1/x", headers: {} },
          response: { status: 500, headers: {}, body: marker },
        },
      ],
    };
    const diagnostics = buildReport({
      suite: { ...SUITE, revision: "a".repeat(40), dirty: false },
      target: { id: "t", version: "0", baseUrl: "http://127.0.0.1:1", roles: ["authorization-server"] },
      run: { startedAt: "", finishedAt: "", timestampsFixed: true },
      cases: [result],
      registeredCases: ALL_CASES,
    });
    const report = shareableReport(diagnostics);
    const requirements = buildRequirementsReport(report, readSpecText());
    assert.ok(JSON.stringify(diagnostics).includes(marker), "the private diagnostics keep the detail");
    assert.ok(!JSON.stringify(report).includes(marker));
    assert.ok(!JSON.stringify(requirements).includes(marker));
    assert.ok(!renderMarkdown(report).includes(marker));
  });
});
