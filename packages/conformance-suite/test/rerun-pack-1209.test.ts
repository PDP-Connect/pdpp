// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { RESULTS_FORMAT, readPackResults, receiptsForRun, unitsToRun } from "../src/report/rerun-pack.ts";
import { selectCasesForRerun } from "../src/report/rerun-plan.ts";
import type { SuiteObservations } from "../src/suite.ts";

const at = "2026-12-09T00:00:00Z";
const blocked = (id: string) => ({ code: "blocked-by:" + id, text: "A synthetic prerequisite." });
const root = { caseId: "AS-28a/root", requirementId: "AS-28a", assertion: "fixture", outcome: "fail" };
const passing = { caseId: "AS-28b/pass", requirementId: "AS-28b", assertion: "fixture", outcome: "pass" };
const wait = {
  caseId: "fixture/group",
  results: [{ caseId: "fixture/group@AS-28c", outcome: "not-run", reason: blocked("AS-28a") }],
};
const waitTwice = {
  caseId: "fixture/further",
  results: [{ caseId: "fixture/further@AS-28d", outcome: "not-run", reason: blocked("AS-28c") }],
};
const waitForPass = {
  caseId: "fixture/irrelevant",
  results: [{ caseId: "fixture/irrelevant@unrelated", outcome: "not-run", reason: blocked("AS-28b") }],
};
const notRunWithWrongRow = {
  caseId: "AS-51a/not-run",
  requirementId: "AS-51a",
  assertion: "fixture",
  outcome: "not-run",
  byRecord: { unrelated: { outcome: "pass", reason: blocked("AS-28a") } },
};
const legacy = [root, passing, notRunWithWrongRow];
const family = [wait, waitTwice, waitForPass];
const fixture = {
  legacy,
  family,
  startedAt: at,
  finishedAt: at,
  timestampsFixed: true,
  ran: { legacy: new Set(legacy.map((row) => row.caseId)), family: new Set(family.map((row) => row.caseId)) },
} as unknown as SuiteObservations;

function pack() {
  return {
    legacy,
    family,
    format: RESULTS_FORMAT,
    identity: {
      suiteSha256: "a".repeat(64),
      specSha256: "b".repeat(64),
      configurationSha256: "c".repeat(64),
      targetId: "fixture",
      targetVersion: "1",
      roles: ["authorization-server"],
    },
    receipts: receiptsForRun(fixture, "fixture-run"),
    runs: [{ startedAt: at, finishedAt: at, timestampsFixed: true, runId: "fixture-run" }],
    reviewEvidence: false,
  };
}

test("rerun plan reaches only Not run cases connected to failing or undecided seeds", () => {
  const receipts = pack().receipts;
  assert.deepEqual(receipts.find((row) => row.caseId === "family:fixture/group")?.blockedByCaseIds, [
    "legacy:AS-28a/root",
  ]);
  assert.equal(receipts.find((row) => row.caseId === "legacy:AS-51a/not-run")?.blocked, undefined);
  assert.deepEqual(selectCasesForRerun(receipts), [
    "legacy:AS-28a/root",
    "family:fixture/group",
    "family:fixture/further",
  ]);
});

test("checked pack rejects malformed identities, prefixed keys and false or missing receipts", () => {
  const valid = pack();
  assert.equal(readPackResults(valid), valid);
  const [first, ...other] = valid.receipts;
  for (const invalid of [
    { ...valid, identity: {} },
    { ...valid, receipts: [null, ...other] },
    { ...valid, receipts: [{ ...first, caseId: "fixture-root" }, ...other] },
    { ...valid, receipts: [{ ...first, kind: "family" }, ...other] },
    { ...valid, receipts: [{ ...first, outcome: "pass" }, ...other] },
    { ...valid, receipts: other },
  ]) {
    assert.throws(() => readPackResults(invalid), /do not match/u);
  }
  assert.throws(() => unitsToRun(["prefixless"]), /do not match/u);
});
