// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { writeEvidencePack } from "../src/report/evidence-pack.ts";
import { renderMarkdown } from "../src/report/markdown.ts";
import { publicAssessmentReport } from "../src/report/publish.ts";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import { exchangesByRecord, failureExchanges, privateFamilyResults, receiptsForRun } from "../src/report/rerun-pack.ts";
import type { AssertionResult, Evidence, EvidenceOfCondition } from "../src/report/result.ts";
import { buildAssessmentReport, buildReport, withAssessedRecords } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import type { SuiteObservations } from "../src/suite.ts";

const MARKER = "harmless-private-projection-probe";
const HIDDEN_URL = "<target-origin>/token/%3Credacted%3E?cursor=%3Credacted%3E";
const observed: Evidence = {
  request: {
    method: "POST",
    url: `https://${MARKER}.invalid/token/${MARKER}?cursor=${MARKER}#${MARKER}`,
    headers: { Authorization: MARKER, [MARKER]: MARKER },
  },
  response: {
    status: 400,
    headers: { "content-type": `application/json; variant=${MARKER}`, "set-cookie": MARKER },
    body: JSON.stringify({
      error: { code: "invalid_request", message: MARKER },
      access_token: MARKER,
      has_more: false,
      [MARKER]: 42,
    }),
  },
};

test("only private pack files keep a case's already observed Fail exchange", () => {
  const requirement = CORE_RECORDS.find(({ id }) => id === "8.17-12");
  assert.ok(requirement);
  const evidence: EvidenceOfCondition = [{ source: "synthetic fixture", observation: "The result disagreed." }];
  const failing: AssertionResult = {
    caseId: "fixture-failure",
    outcome: "fail",
    detail: "Disagreement.",
    evidence,
    exchanges: [observed],
  };
  // At external boundaries tolerate an unchecked extra property, but never preserve it on Pass.
  const passing = { caseId: "fixture-pass", outcome: "pass" as const, evidence, exchanges: [observed] };
  const results = [failing, passing];
  const subject = { id: "fixture", version: "0.0.0", limits: [] };
  const assessment = buildAssessmentReport({
    subject,
    plan: results.map(({ caseId }) => ({ caseId, requirement })),
    results,
  });
  assert.deepEqual(
    assessment.required.map(({ caseId, outcome }) => [caseId, outcome]),
    [
      [failing.caseId, "fail"],
      [passing.caseId, "pass"],
    ]
  );
  assert.ok(assessment.required.every((assertion) => !Object.hasOwn(assertion, "exchanges")));
  const unchecked = {
    ...assessment,
    required: assessment.required.map((assertion) => ({ ...assertion, exchanges: [observed] })),
  };
  const publicAssessment = publicAssessmentReport(unchecked);
  assert.ok(publicAssessment.required.every((assertion) => !Object.hasOwn(assertion, "exchanges")));

  const run = {
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:00.000Z",
    timestampsFixed: true,
  };
  const family = results.map((assertion) => ({ caseId: assertion.caseId, results: [assertion] }));
  const observations: SuiteObservations = {
    ...run,
    family,
    legacy: [],
    ran: { family: new Set(results.map(({ caseId }) => caseId)), legacy: new Set() },
  };
  const receipts = receiptsForRun(observations, "fixture-run");
  const exchanges = failureExchanges({ family, legacy: [], receipts });
  assert.deepEqual(Object.keys(exchanges), ["family:fixture-failure"]);
  const kept = privateFamilyResults(family);
  assert.ok(kept[1]?.results.every((assertion) => !Object.hasOwn(assertion, "exchanges")));
  assert.deepEqual(privateFamilyResults(kept), kept, "redaction is stable when the next pack carries the result");

  const diagnostics = buildReport({
    suite: { name: "fixture", version: "0.0.0", revision: "fixture-revision", dirty: false },
    target: {
      id: subject.id,
      version: subject.version,
      roles: ["resource-server"],
      baseUrl: "https://fixture.invalid",
    },
    cases: [],
    run,
  });
  const report = shareableReport(withAssessedRecords(diagnostics, assessment));
  const dir = mkdtempSync(join(tmpdir(), "pdpp-private-family-exchange-"));
  try {
    const pack = join(dir, "pack");
    writeEvidencePack(
      pack,
      {
        configurationSha256: "0".repeat(64),
        mode: "full-suite",
        run,
        spec: { sha256: report.spec.sha256, version: report.specVersion },
        suite: report.suite,
        target: report.target,
      },
      {
        report,
        markdown: renderMarkdown(report, { privateExchanges: exchangesByRecord(report.records, exchanges) }),
        assessment: publicAssessment,
        requirements: buildRequirementsReport(report, readSpecText(), undefined, assessment.records),
      },
      { results: { family: kept }, assessment, exchanges }
    );

    const files = readdirSync(join(pack, "public")).sort();
    assert.deepEqual(files, ["assessment.json", "report.json", "report.md", "requirements.json"]);
    for (const name of files) {
      const output = readFileSync(join(pack, "public", name), "utf8");
      assert.ok(!(output.includes(MARKER) || output.includes(HIDDEN_URL)), `${name} exposes capture content`);
    }
    const savedExchanges = readFileSync(join(pack, "private", "exchanges.json"), "utf8");
    assert.ok(!savedExchanges.includes(MARKER));
    const saved = JSON.parse(savedExchanges)["family:fixture-failure"].failures[0];
    assert.equal(saved.assertion, failing.caseId);
    assert.equal(saved.exchanges[0].request.url, HIDDEN_URL);
    assert.equal(saved.exchanges[0].request.headers.authorization, "[redacted]");
    assert.equal(saved.exchanges[0].response.status, 400);
    const body = JSON.parse(saved.exchanges[0].response.body);
    // A protocol error word under error.code is the answer under test, so the pack writer keeps it.
    assert.equal(body.error.code, "invalid_request");
    assert.equal(body.has_more, false);
    const savedResults = readFileSync(join(pack, "private", "results.json"), "utf8");
    assert.ok(!savedResults.includes(MARKER));
    assert.ok(savedResults.includes(HIDDEN_URL));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
