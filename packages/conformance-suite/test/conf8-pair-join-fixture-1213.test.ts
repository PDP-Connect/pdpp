// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/performance/useTopLevelRegex: Each literal sits beside its assertion and runs once.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PackResults, PackRun } from "../src/report/rerun-pack.ts";
import { RESULTS_FORMAT, readPackResults, unitKey } from "../src/report/rerun-pack.ts";
import type { RecordedRerunIdentity } from "../src/report/rerun-plan.ts";
import { mergeRerunCaseReceipts, rerunIdentityMismatches } from "../src/report/rerun-plan.ts";

// All values are invented. Equality of these local records authenticates no product or evidence source.
const caseId = "unit-q9";
const scope: RecordedRerunIdentity = {
  configurationSha256: "a".repeat(64),
  roles: ["resource-server"],
  specSha256: "b".repeat(64),
  suiteSha256: "c".repeat(64),
  targetId: "fixture-w7",
  targetVersion: "v3",
};
const firstRun: PackRun = {
  finishedAt: "2026-01-01T00:00:01Z",
  runId: "run-x4",
  startedAt: "2026-01-01T00:00:00Z",
  timestampsFixed: true,
};
const nextRun: PackRun = {
  finishedAt: "2026-01-01T00:00:03Z",
  runId: "run-y5",
  startedAt: "2026-01-01T00:00:02Z",
  timestampsFixed: true,
};

function pack(outcome: "fail" | "pass", run: PackRun, identity = scope): PackResults {
  return {
    family: [],
    format: RESULTS_FORMAT,
    identity,
    legacy: [{ assertion: "Neutral fixture", caseId, outcome, requirementId: "record-m2" }],
    receipts: [
      { caseId: unitKey("legacy", caseId), finishedAt: run.finishedAt, kind: "legacy", outcome, runId: run.runId },
    ],
    reviewEvidence: false,
    runs: [run],
  };
}

test("matching synthetic case, run, and scope lineage joins exactly", () => {
  const previous = readPackResults(pack("fail", firstRun));
  const current = readPackResults(pack("pass", nextRun, { ...scope }));
  assert.deepEqual(rerunIdentityMismatches(previous.identity, current.identity), []);
  assert.deepEqual(
    mergeRerunCaseReceipts(previous.receipts, current.receipts, previous.identity, current.identity),
    current.receipts
  );
  assert.equal(previous.receipts[0]?.outcome, "fail");
});

test("missing or foreign synthetic scope lineage cannot replace a previous FAIL", () => {
  const previous = readPackResults(pack("fail", firstRun));
  const { configurationSha256: _unused, ...incomplete } = scope;
  for (const identity of [incomplete, { ...scope, configurationSha256: "d".repeat(64) }]) {
    const current = readPackResults(pack("pass", nextRun, identity));
    assert.deepEqual(rerunIdentityMismatches(previous.identity, current.identity), ["recorded configuration"]);
    assert.throws(
      () => mergeRerunCaseReceipts(previous.receipts, current.receipts, previous.identity, current.identity),
      /recorded configuration/u
    );
    assert.equal(previous.receipts[0]?.outcome, "fail");
  }
});

test("a synthetic PASS with another run's finish stamp cannot replace a previous FAIL", () => {
  const previous = readPackResults(pack("fail", firstRun));
  const current = pack("pass", nextRun);
  const mismatched = {
    ...current,
    receipts: current.receipts.map((receipt) => ({ ...receipt, finishedAt: firstRun.finishedAt })),
    runs: [firstRun, nextRun],
  };
  assert.throws(() => readPackResults(mismatched), /private results do not match/u);
  assert.equal(previous.receipts[0]?.outcome, "fail");
});

test("repeated synthetic run identities leave the case receipt unverified", () => {
  const current = pack("pass", nextRun);
  assert.throws(() => readPackResults({ ...current, runs: [nextRun, nextRun] }), /private results do not match/u);
});
