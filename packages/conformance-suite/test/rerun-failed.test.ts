// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/performance/useTopLevelRegex: Each literal sits beside its assertion and runs once.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecordedRerunIdentity, RerunOutcome } from "../src/report/rerun-plan.ts";
import { mergeRerunCaseReceipts, rerunIdentityMismatches, selectCasesForRerun } from "../src/report/rerun-plan.ts";

const identity: RecordedRerunIdentity = {
  suiteSha256: "a".repeat(64),
  specSha256: "b".repeat(64),
  targetId: "inert fixture",
  targetVersion: "3",
  roles: ["client", "resource-server"],
  capabilityAnswers: { deletion: false, names: null },
  configurationSha256: "c".repeat(64),
};

function receipt(caseId: string, outcome: RerunOutcome, runId = "first", finishedAt = "2026-01-01T00:00:00Z") {
  return { caseId, outcome, runId, finishedAt };
}

const previous = [
  receipt("fixture-pass", "pass"),
  receipt("fixture-fail", "fail"),
  receipt("fixture-open", "inconclusive"),
  receipt("fixture-error", "error"),
  receipt("fixture-waiting", "not-run"),
  receipt("fixture-warning", "warning"),
  receipt("fixture-other-scope", "not-applicable"),
];

test("identity mismatches name each differing input and reject unrecorded configuration", () => {
  assert.deepEqual(
    rerunIdentityMismatches(identity, {
      ...identity,
      roles: [...identity.roles].reverse(),
      capabilityAnswers: { names: null, deletion: false },
    }),
    []
  );
  assert.deepEqual(
    rerunIdentityMismatches(identity, {
      ...identity,
      suiteSha256: "d".repeat(64),
      targetVersion: "4",
      roles: ["client", "client"],
      capabilityAnswers: { deletion: true, names: null },
    }),
    ["suite release", "product version", "roles", "capability answers"]
  );
  const { configurationSha256: _configPin, ...unknownConfiguration } = identity;
  assert.deepEqual(rerunIdentityMismatches(unknownConfiguration, unknownConfiguration), ["recorded configuration"]);
  const { capabilityAnswers: _answers, ...noAnswers } = identity;
  assert.deepEqual(rerunIdentityMismatches(identity, noAnswers), ["capability answers"]);
});

test("only failed, inconclusive or errored cases are selected, and untouched receipts keep their timestamps", () => {
  assert.deepEqual(selectCasesForRerun(previous), ["fixture-fail", "fixture-open", "fixture-error"]);
  const updated = [
    receipt("fixture-error", "not-run", "second", "2026-01-02T00:00:00Z"),
    receipt("fixture-open", "inconclusive", "second", "2026-01-02T00:00:00Z"),
    receipt("fixture-fail", "pass", "second", "2026-01-02T00:00:00Z"),
  ];
  const merged = mergeRerunCaseReceipts(previous, updated, identity, identity);
  assert.throws(
    () => mergeRerunCaseReceipts(previous, updated, identity, { ...identity, targetVersion: "4" }),
    /product version/u
  );
  assert.deepEqual(merged, [previous[0], updated[2], updated[1], updated[0], previous[4], previous[5], previous[6]]);
  assert.strictEqual(merged[0], previous[0]);
  assert.strictEqual(merged[4], previous[4]);
  assert.equal(merged[0]?.finishedAt, "2026-01-01T00:00:00Z");
  assert.equal(merged[2]?.outcome, "inconclusive");
  assert.equal(merged[4]?.outcome, "not-run");
});

test("missing, unrelated, repeated, mixed-run and stale receipts cannot promote an undecided result", () => {
  const first = receipt("fixture-fail", "fail", "second");
  const third = receipt("fixture-error", "fail", "second");
  const legitimate = [first, receipt("fixture-open", "fail", "second"), third];
  const unrelated = receipt("fixture-waiting", "pass", "second");
  const stale = receipt("fixture-open", "pass", "second", "2025-12-30T00:00:00Z");
  assert.throws(
    () => mergeRerunCaseReceipts(previous, legitimate.slice(1), identity, identity),
    /exactly the selected cases/u
  );
  assert.throws(
    () => mergeRerunCaseReceipts(previous, [...legitimate.slice(1), unrelated], identity, identity),
    /exactly the selected cases/u
  );
  assert.throws(() => mergeRerunCaseReceipts(previous, [...legitimate, first], identity, identity), /repeated case/u);
  assert.throws(() => mergeRerunCaseReceipts(previous, [first, stale, third], identity, identity), /current receipts/u);
  assert.throws(
    () =>
      mergeRerunCaseReceipts(previous, [first, receipt("fixture-open", "pass", "other"), third], identity, identity),
    /current receipts/u
  );
  assert.equal(previous[4]?.outcome, "not-run");
});

test("a Not run that waits on another record's failure is rerun with it; one that waits on an input is not", () => {
  const rows = [
    receipt("fixture-root", "fail"),
    { ...receipt("fixture-behind-root", "not-run"), blocked: true, blockedByCaseIds: ["fixture-root"] },
    receipt("fixture-needs-input", "not-run"),
    { ...receipt("fixture-blocked-but-passing", "pass"), blocked: true },
  ];
  assert.deepEqual(selectCasesForRerun(rows), ["fixture-root", "fixture-behind-root"]);
  const updated = [
    receipt("fixture-root", "pass", "second", "2026-01-02T00:00:00Z"),
    receipt("fixture-behind-root", "pass", "second", "2026-01-02T00:00:00Z"),
  ];
  const merged = mergeRerunCaseReceipts(rows, updated, identity, identity);
  assert.deepEqual(
    merged.map(({ outcome }) => outcome),
    ["pass", "pass", "not-run", "pass"]
  );
  assert.throws(
    () => mergeRerunCaseReceipts(rows, updated.slice(0, 1), identity, identity),
    /exactly the selected cases/u
  );
});
