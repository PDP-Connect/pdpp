// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReport } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { runSuite, SUITE } from "../src/suite.ts";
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
