// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import { TOKEN_LIFECYCLE_FAULTS } from "../src/harness/families/tokens.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

// Authorization-server Core records that the lifecycle exchanges now judge (A12 slice of the r3 round).
const CLOSED_RECORDS = [
  "7-1714-3",
  "D5-2",
  "7-1808-11",
  "7-1739-0",
  "7-1739-1",
  "D3-1",
  "7-1717-0",
  "D3-2",
  "D3-3",
  "7-1720-0",
  "7-1720-1",
  "7-1731-0",
  "7-1731-3",
  "7-1748-6",
] as const;

// Each seeded stand-in fault that the new judgements depend on, and the record it is named for.
const NEW_FAULTS = [
  "7-1714-3",
  "7-1720-0",
  "7-1720-1",
  "7-1731-0",
  "7-1739-0",
  "7-1739-1",
  "D3-1",
  "7-1717-0",
  "D3-2",
  "D3-3",
  "7-1748-6",
] as const;

const now = Date.parse("2026-12-01T00:00:00Z");
const CONFIDENTIAL = new Set(["AS-25", "AS-44i", "7-1739-0", "D3-2", "7-1720-0"]);

async function run(testCase: FamilyCase<"tokens">, fault?: TokenLifecycleFault) {
  const registration = CONFIDENTIAL.has(testCase.requirements[0].id)
    ? { clientId: "fixture-client", clientSecret: "synthetic + secret" }
    : undefined;
  // The first-ending fault moves an ended grant's ending only on a clock that reads later; the case moves no clock,
  // so that fault runs against a ticking one and every other run holds the clock still.
  let ticks = 0;
  const clock =
    fault === "7-1731-0"
      ? () => {
          ticks += 1;
          return now + 50 * ticks;
        }
      : () => now;
  const peer = await startClientFixture(undefined, registration, undefined, undefined, { clock });
  try {
    peer.tokenLifecycle.fault(fault);
    return await runFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } });
  } finally {
    await peer.close();
  }
}

const citing = (record: string) =>
  TOKEN_LIFECYCLE_CASES.filter((testCase) => testCase.requirements.some(({ id }) => id === record));

test("each closed authorization-server record is off the suite-gap list", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const gaps = new Set(plan.entries.filter((entry) => entry.kind === "gap").map(({ record }) => record.id));
  for (const record of CLOSED_RECORDS) {
    assert.equal(gaps.has(record), false, `${record} is still a suite gap`);
  }
});

test("each closed record is cited by a lifecycle case that judges it", () => {
  for (const record of CLOSED_RECORDS) {
    assert.ok(citing(record).length > 0, `${record} is not cited by any token-family case`);
  }
});

test("each new seeded fault is registered and flips its named record's case to Fail", async () => {
  for (const fault of NEW_FAULTS) {
    assert.ok((TOKEN_LIFECYCLE_FAULTS as readonly string[]).includes(fault), `${fault} is not a seeded fault`);
    const [testCase] = citing(fault);
    assert.ok(testCase, `${fault} has no citing case`);
    // biome-ignore lint/performance/noAwaitInLoops: each iteration starts and closes its own loopback fixture server; run one at a time so only one server is open and the first failure is deterministic
    const clean = await run(testCase);
    assert.equal(
      clean.some((result) => result.outcome === "fail"),
      false,
      `${fault} fails its case with the fault off`
    );
    const faulted = await run(testCase, fault);
    assert.ok(
      faulted.some(
        (result) =>
          result.outcome === "fail" && (result.caseId.endsWith(`@${fault}`) || result.caseId.startsWith(`${fault}/`))
      ),
      `${fault} does not flip its named record to Fail: ${JSON.stringify(faulted)}`
    );
  }
});

test("7-1717-0 is Not run, not a pass, when the disable control leaves the old token working", async () => {
  const [testCase] = citing("7-1717-0");
  assert.ok(testCase);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  try {
    const family = peer.tokenLifecycle;
    const inert = {
      ...family,
      controls: { ...family.controls, disableLifecycleToken: async () => undefined },
    } as typeof family;
    const results = await runFamilyAssertions(testCase, { families: { tokens: inert } });
    const decided = results.filter((result) => result.caseId.startsWith("7-1717-0"));
    assert.ok(decided.length > 0, JSON.stringify(results));
    assert.ok(
      decided.every((result) => result.outcome === "not-run"),
      JSON.stringify(decided)
    );
  } finally {
    await peer.close();
  }
});
