// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectShareableReportStructure } from "../src/report/classification.ts";
import type { CaseResult } from "../src/report/result.ts";
import { buildReport } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { SUITE } from "../src/suite.ts";

const UNPUBLISHABLE = /uncommitted|clean|dirty/iu;
const NOT_CLEAN = /clean|revision|dirty/iu;
const publishedTarget = { id: "t", version: "1", baseUrl: "https://t.invalid", roles: ["resource-server" as const] };
const publishedRun = { startedAt: "2026-12-01T00:00:00Z", finishedAt: "2026-12-01T00:00:01Z", timestampsFixed: true };
const withSuite = (suite: { dirty: boolean | null; revision: string | null }, cases: readonly CaseResult[] = []) =>
  buildReport({ suite: { ...SUITE, ...suite }, target: publishedTarget, run: publishedRun, cases });

test("a report from a modified or unidentified suite checkout cannot be published as the pristine build", () => {
  const revision = "a".repeat(40);
  assert.equal(shareableReport(withSuite({ revision, dirty: false })).suite.dirty, false);
  for (const dirty of [true, null]) {
    assert.throws(() => shareableReport(withSuite({ revision, dirty })), UNPUBLISHABLE, String(dirty));
  }
});

test("the shareable taxonomy diagnostic rejects a published report that names a modified suite checkout", () => {
  const revision = "a".repeat(40);
  const published = JSON.parse(JSON.stringify(shareableReport(withSuite({ revision, dirty: false }))));
  const inspect = (suite: object) =>
    inspectShareableReportStructure(
      Buffer.from(JSON.stringify({ ...published, suite: { ...published.suite, ...suite } }))
    );
  const { checks } = inspect({});
  assert.equal(checks.length, 2, "the clean report is inspected");
  assert.ok(checks.every(({ basis }) => basis === "taxonomy-structure-only"));
  for (const suite of [{ dirty: true }, { dirty: null }, { revision: null }, { revision: "HEAD" }]) {
    assert.throws(() => inspect(suite), NOT_CLEAN, JSON.stringify(suite));
  }
});
