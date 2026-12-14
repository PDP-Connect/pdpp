// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { writeEvidencePack } from "../src/report/evidence-pack.ts";
import { renderMarkdown } from "../src/report/markdown.ts";
import { publicAssessmentReport } from "../src/report/publish.ts";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import { exchangesByRecord, failureExchanges, privateFamilyResults, receiptsForRun } from "../src/report/rerun-pack.ts";
import type { AssertionResult, Evidence } from "../src/report/result.ts";
import { buildAssessmentReport, buildReport, withAssessedRecords } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { CORE_RECORDS, requirementRecords } from "../src/requirements/records/index.ts";
import type { SuiteObservations } from "../src/suite.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const run = { startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:00:00.000Z", timestampsFixed: true };

/**
 * Take one Fail through the same path a real run takes: the assessment, the private pack and the public files.
 * Returns the saved exchange for the Fail and every public file's text.
 */
function throughPack(failing: AssertionResult, recordId: string, caseId: string) {
  const requirement = CORE_RECORDS.find(({ id }) => id === recordId);
  assert.ok(requirement, recordId);
  const subject = { id: "fixture", version: "0.0.0", limits: [] };
  const assessment = buildAssessmentReport({
    subject,
    plan: [{ caseId: failing.caseId, requirement }],
    results: [failing],
  });
  const family = [{ caseId, results: [failing] }];
  const observations: SuiteObservations = {
    ...run,
    family,
    legacy: [],
    ran: { family: new Set([caseId]), legacy: new Set() },
  };
  const exchanges = failureExchanges({ family, legacy: [], receipts: receiptsForRun(observations, "fixture-run") });
  const diagnostics = buildReport({
    suite: { name: "fixture", version: "0.0.0", revision: "fixture-revision", dirty: false },
    target: {
      id: subject.id,
      version: subject.version,
      roles: [requirement.role as "authorization-server" | "client" | "resource-server"],
      baseUrl: "https://fixture.invalid",
    },
    cases: [],
    run,
  });
  const publicAssessment = publicAssessmentReport(assessment);
  const report = shareableReport(withAssessedRecords(diagnostics, assessment));
  const dir = mkdtempSync(join(tmpdir(), "pdpp-family-exchange-wiring-"));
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
      { results: { family: privateFamilyResults(family) }, assessment, exchanges }
    );
    const publicFiles = readdirSync(join(pack, "public")).map((name) =>
      readFileSync(join(pack, "public", name), "utf8")
    );
    const saved = JSON.parse(readFileSync(join(pack, "private", "exchanges.json"), "utf8")) as Record<
      string,
      { failures: { exchanges?: Evidence[] }[] }
    >;
    return { saved: saved[`family:${caseId}`]?.failures[0]?.exchanges, publicFiles };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("authorization family: a product answer that proves a Fail keeps its exchange in the private pack only", async () => {
  const URL_MARKER = "wiring-probe-marker";
  const caseId = "AS-1/fixture-product-answer";
  const refusal: FamilyCase<"authorization"> = {
    caseId,
    family: "authorization",
    requirements: requirementRecords(["AS-1"]),
    run: () => {
      throw new ProductAnswer("authorization.submit", {
        status: 400,
        body: { error: "invalid_request" },
        request: { method: "GET", url: `https://as.fixture.invalid/authorize?state=${URL_MARKER}` },
        attribution: {
          request: { kind: "valid" },
          translation: { kind: "direct" },
          interaction: "before",
          hasLocation: false,
          errorCode: "invalid_request",
        },
      });
    },
  };
  const [result] = await runFamilyAssertions(refusal, {
    families: { authorization: { kind: "authorization", limits: [] } as never },
  });
  assert.equal(result?.outcome, "fail");
  assert.ok(result.outcome === "fail" && result.exchanges?.length === 1);
  assert.equal(result.exchanges[0]?.response.status, 400);
  const { saved, publicFiles } = throughPack(result, "AS-1", caseId);
  assert.equal(saved?.[0]?.response.status, 400);
  assert.ok(publicFiles.every((text) => !(text.includes(URL_MARKER) || text.includes('"exchanges"'))));
});

test("resource family: a Fail on a defective server keeps the failing exchange in the private pack only", async () => {
  const peer = await startResourceStandIn();
  try {
    peer.fault("RS-1");
    const results = (
      await Promise.all(
        RESOURCE_CASES.map((testCase) => runFamilyAssertions(testCase, { families: { resources: peer } }))
      )
    ).flat();
    const failing = results.find(
      (result): result is Extract<AssertionResult, { outcome: "fail" }> =>
        result.outcome === "fail" && (result.exchanges?.length ?? 0) > 0
    );
    assert.ok(failing, "a Fail that already held its failing response passes it on");
    assert.ok(failing.exchanges?.every(({ response }) => Number.isInteger(response.status)));
    const [caseId, recordId] = failing.caseId.split("@");
    const owner = RESOURCE_CASES.find((testCase) => testCase.caseId === caseId);
    assert.ok(owner);
    const record = recordId ?? owner.requirements[0]?.id;
    assert.ok(record);
    const { saved, publicFiles } = throughPack(failing, record, caseId ?? failing.caseId);
    assert.ok(saved && saved.length > 0, "the private pack keeps the exchange");
    const url = failing.exchanges?.[0]?.request.url ?? "";
    assert.ok(url.length > 0);
    assert.ok(publicFiles.every((text) => !(text.includes(url) || text.includes('"exchanges"'))));
  } finally {
    await peer.close();
  }
});
