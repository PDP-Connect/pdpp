// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { inspectShareableReportStructure } from "../src/report/classification.ts";
import { buildReport } from "../src/report/result.ts";
import { digest, shareableReport } from "../src/report/shareable.ts";
import { assessFamilies, runSuite, SUITE } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { FIXTURE_AUDITED_REVISION, hostedClientFixtureDeclarations } from "./fixtures/hosted-client-target.ts";

const FULL_COMMIT = /^[0-9a-f]{40}$/u;
const UNKNOWN_REVISION = /revision/iu;
const target = { id: "t", version: "1", baseUrl: "https://t.invalid", roles: ["client" as const] };
const run = { startedAt: "2026-12-01T00:00:00Z", finishedAt: "2026-12-01T00:00:01Z", timestampsFixed: true };

test("the legacy run path names the suite revision that produced the report", async () => {
  const report = await runSuite(new SelfTestAdapter(), []);
  assert.match(report.suite.revision ?? "", FULL_COMMIT);
  assert.equal(typeof report.suite.dirty, "boolean");
});

test("a report built without a known revision says so, and cannot be published", () => {
  const unknown = buildReport({ suite: { ...SUITE, revision: null, dirty: null }, target, run, cases: [] });
  assert.equal(unknown.suite.revision, null);
  assert.equal(unknown.suite.dirty, null);
  assert.throws(() => shareableReport(unknown), UNKNOWN_REVISION);
  const known = buildReport({ suite: { ...SUITE, revision: "a".repeat(40), dirty: false }, target, run, cases: [] });
  assert.equal(shareableReport(known).suite.revision, "a".repeat(40));
});

const LIMIT = "Validated only with synthetic data and loopback peers.";

test("assessment publication hashes identities and keeps the limits readable", async () => {
  const adapter = {
    targetId: "private-fixture",
    targetVersion: "a".repeat(40),
    families: { sourceArtifacts: { kind: "sourceArtifacts" as const, limits: [LIMIT], declaration: { streams: [] } } },
  };
  const published = await assessFamilies(adapter, ["resource-server"]);
  assert.deepEqual(published.subject, {
    id: digest(adapter.targetId),
    version: digest(adapter.targetVersion),
    limits: [LIMIT],
  });
  assert.ok(renderAssessmentMarkdown(published).includes(LIMIT));
});

test("the internal assessment header names the assessed revision", async () => {
  const assessment = await assessFamilies(
    {
      targetId: "service",
      targetVersion: FIXTURE_AUDITED_REVISION,
      declarations: hostedClientFixtureDeclarations(FIXTURE_AUDITED_REVISION),
    },
    ["client"]
  );
  const header = renderAssessmentMarkdown(assessment).split("\n").slice(0, 10);
  assert.ok(header.some((line) => line.includes(`Subject revision: ${FIXTURE_AUDITED_REVISION}`)));
});

const UNCOMMITTED = /uncommitted|dirty/iu;
const SHAREABLE_REPORT = /shareable report/u;

test("a report from a tree with uncommitted suite changes cannot be published as the locked build", () => {
  const dirty = buildReport({ suite: { ...SUITE, revision: "a".repeat(40), dirty: true }, target, run, cases: [] });
  assert.throws(() => shareableReport(dirty), UNCOMMITTED);
  const unknown = buildReport({ suite: { ...SUITE, revision: "a".repeat(40), dirty: null }, target, run, cases: [] });
  assert.throws(() => shareableReport(unknown), UNCOMMITTED);
});

test("the shareable taxonomy diagnostic refuses a shareable report that names a dirty or unknown tree", () => {
  const clean = shareableReport(
    buildReport({ suite: { ...SUITE, revision: "a".repeat(40), dirty: false }, target, run, cases: [] })
  );
  const inspect = (suite: object) =>
    inspectShareableReportStructure(Buffer.from(JSON.stringify({ ...clean, suite: { ...clean.suite, ...suite } })));
  assert.doesNotThrow(() => inspect({}));
  for (const suite of [{ dirty: true }, { dirty: null }, { revision: null }, { dirty: undefined }]) {
    assert.throws(() => inspect(suite), SHAREABLE_REPORT, JSON.stringify(suite));
  }
});
