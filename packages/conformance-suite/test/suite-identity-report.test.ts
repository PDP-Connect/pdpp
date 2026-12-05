// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReport } from "../src/report/result.ts";
import { inspectReportClassification } from "../src/report/classification.ts";
import { digest, shareableReport } from "../src/report/shareable.ts";
import { assessFamilies, runSuite, SUITE } from "../src/suite.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";

const FULL_COMMIT = /^[0-9a-f]{40}$/u;
const UNKNOWN_REVISION = /revision/iu;
const target = { id: "t", version: "1", baseUrl: "https://t.invalid", roles: ["client" as const] };
const run = { startedAt: "2026-12-01T00:00:00Z", finishedAt: "2026-12-01T00:00:01Z", timestampsFixed: true };

test("the legacy run path names the suite revision that produced the report", async () => {
  const report = await runSuite(new ReferenceTargetAdapter(), []);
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

const NAMES_DEPLOYMENT = /acme/u;
const LIMIT = "validated only on deployment acme-prod version 7.3";
const SHA256_LIMIT = /^sha256:[0-9a-f]{64}$/u;

test("the published subject carries adapter-authored limits as digests unless the publisher names the subject", async () => {
  const adapter = {
    targetId: "acme-prod",
    targetVersion: "7.3",
    families: { sourceArtifacts: { kind: "sourceArtifacts" as const, limits: [LIMIT], declaration: { streams: [] } } },
  };
  const published = await assessFamilies(adapter, ["resource-server"]);
  assert.doesNotMatch(JSON.stringify(published.subject), NAMES_DEPLOYMENT);
  assert.deepEqual(published.subject.limits, [digest(LIMIT)]);
  assert.match(published.subject.limits[0] ?? "", SHA256_LIMIT);
  const named = await assessFamilies(adapter, ["resource-server"], { nameSubject: true });
  assert.deepEqual(named.subject.limits, [LIMIT]);
});

const UNCOMMITTED = /uncommitted|dirty/iu;
const SHAREABLE_REPORT = /shareable report/u;

test("a report from a tree with uncommitted suite changes cannot be published as the locked build", () => {
  const dirty = buildReport({ suite: { ...SUITE, revision: "a".repeat(40), dirty: true }, target, run, cases: [] });
  assert.throws(() => shareableReport(dirty), UNCOMMITTED);
  const unknown = buildReport({ suite: { ...SUITE, revision: "a".repeat(40), dirty: null }, target, run, cases: [] });
  assert.throws(() => shareableReport(unknown), UNCOMMITTED);
});

test("the publisher check refuses a shareable report that names a dirty or unknown tree", () => {
  const clean = shareableReport(
    buildReport({ suite: { ...SUITE, revision: "a".repeat(40), dirty: false }, target, run, cases: [] })
  );
  const inspect = (suite: object) =>
    inspectReportClassification(Buffer.from(JSON.stringify({ ...clean, suite: { ...clean.suite, ...suite } })));
  assert.doesNotThrow(() => inspect({}));
  for (const suite of [{ dirty: true }, { dirty: null }, { revision: null }, { dirty: undefined }]) {
    assert.throws(() => inspect(suite), SHAREABLE_REPORT, JSON.stringify(suite));
  }
});
