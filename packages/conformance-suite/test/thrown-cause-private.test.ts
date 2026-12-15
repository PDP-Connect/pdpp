// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A case that throws an error that is not a stop is a harness error with a fixed public text. The error's class,
// message and first stack lines are kept in the private results so the cause can be read; the shareable report does not
// carry them.
//
// Protected risk: the fixed text hid the cause completely, so an error that appeared only under load could not be named.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { runCase } from "../src/harness/runner.ts";
import { makeContext } from "../src/harness/runner.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { runSuite } from "../src/suite.ts";

const MESSAGE = "the owner page did not show the row in time (synthetic cause 7f3a)";
const FIXED = "Harness error: the suite could not decode or complete this probe.";

const throwing: ConformanceCase = {
  caseId: "AS-1/thrown-cause-synthetic",
  requirementId: "AS-1",
  assertion: "Throw a plain error.",
  run: () => Promise.reject(new TypeError(MESSAGE)),
};

const adapter = {
  targetId: "synthetic-thrown-cause",
  targetVersion: "1",
  baseUrl: "http://127.0.0.1:9",
  roles: ["authorization-server"],
  capabilities: {
    incrementalSync: false,
    ownerTokens: false,
    separatedDeployment: false,
    selfExport: false,
    singleUseGrants: false,
    views: false,
  },
  setup: () => Promise.resolve({ streams: [] }),
  teardown: () => Promise.resolve(),
  issueGrant: () => Promise.reject(new Error("No grant issuance in this fixture.")),
  revokeGrant: () => Promise.reject(new Error("No grant revocation in this fixture.")),
  ownerToken: () => Promise.reject(new Error("No owner token in this fixture.")),
} satisfies TargetAdapter;

test("an error a case throws keeps the fixed public text and its cause in the private result", async () => {
  const result = await runCase(throwing, makeContext(adapter, []));
  assert.equal(result.outcome, "error");
  assert.equal(result.reason?.text, FIXED);
  assert.equal(result.thrown?.name, "TypeError");
  assert.equal(result.thrown?.message, MESSAGE);
  assert.match(result.thrown?.stack ?? "", /thrown-cause-private\.test/u);
});

test("the shareable report carries the fixed text and none of the cause", async () => {
  const report = await runSuite(adapter, [throwing]);
  const privateText = JSON.stringify(report);
  assert.ok(privateText.includes(MESSAGE), "the private report keeps the message");
  const published = shareableReport({ ...report, suite: { ...report.suite, revision: "0".repeat(40), dirty: false } });
  const publicText = JSON.stringify(published);
  assert.ok(publicText.includes(FIXED), "the public report keeps the fixed text");
  assert.ok(!publicText.includes(MESSAGE), "the public report does not carry the message");
  assert.ok(!publicText.includes("TypeError"), "the public report does not carry the class name");
});
