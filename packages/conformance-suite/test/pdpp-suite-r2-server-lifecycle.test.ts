// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Group 10 (server lifecycle): the ended-grant scenario judges the lifecycle duties a later owner action and a
// late read must keep. Each record is cited by the one case whose observation decides it, and each seeded fault
// flips its record to Fail while the clean stand-in passes.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const CASE_ID = "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed";
const NOW = Date.parse("2026-12-01T00:00:00Z");

/** Each record this row closes, with the seeded fault that must fail it. */
const CLOSED: readonly (readonly [record: string, fault: TokenLifecycleFault])[] = [
  ["7-1731-0", "7-1731-3"],
  ["7-1731-3", "7-1731-3"],
  ["7-1720-0", "7-1720-0"],
  ["7-1748-6", "7-1748-6"],
];

async function runCase(fault?: TokenLifecycleFault) {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === CASE_ID);
  assert.ok(testCase, `${CASE_ID} is registered`);
  const registration = { clientId: "fixture-client", clientSecret: "synthetic + secret" };
  const peer = await startClientFixture(undefined, registration, undefined, undefined, {
    clock: () => NOW,
    pushedRequests: false,
  });
  try {
    peer.tokenLifecycle.fault(fault);
    return await runFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } });
  } finally {
    await peer.close();
  }
}

test("each record this row closes is cited by the ended-grant case that judges it", () => {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === CASE_ID);
  assert.ok(testCase);
  assert.equal(testCase.verdict, "per-record");
  const cited = new Set(testCase.requirements.map(({ id }) => id));
  for (const [record] of CLOSED) {
    assert.ok(cited.has(record), `${CASE_ID} cites ${record}`);
  }
});

test("the assessment plan no longer reports the closed records as suite gaps", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  for (const [record] of CLOSED) {
    const entry = plan.entries.find((planned) => planned.record.id === record);
    assert.ok(entry, `${record} is planned`);
    assert.notEqual(entry.kind === "gap" && entry.cause === "suite", true, `${record} is not a suite gap`);
  }
});

test("the clean stand-in passes every closed record on the ended-grant case", async () => {
  const results = await runCase();
  for (const [record] of CLOSED) {
    const result = results.find(({ caseId }) => caseId.startsWith(`${record}/`) || caseId.includes(record));
    assert.ok(result, `${record} has a result`);
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  }
});

for (const [record, fault] of CLOSED) {
  test(`the ${fault} fault fails ${record} on the ended-grant case`, async () => {
    const results = await runCase(fault);
    const result = results.find((item) => item.caseId.includes(record));
    assert.ok(result, `${record} has a result`);
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });
}
