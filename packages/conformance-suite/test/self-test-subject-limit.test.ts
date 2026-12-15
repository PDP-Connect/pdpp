// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A subject-level limit reaches the assessment headline even when no family case runs, so a
// self-test report can never be read as a product's.

import assert from "node:assert/strict";
import { test } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { assessFamilies } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { SELF_TEST_LIMIT, SelfTestFamilies } from "../src/targets/self-test-families.ts";
import { LIFECYCLE_CACHE_CASES } from "../src/tests/lifecycle-cache.ts";
import { OWNER_INSTRUCTION_CASES } from "../src/tests/owner-lifecycle-instructions.ts";
import { TOKEN_LIFECYCLE_CASES as WINDOW_CASES } from "../src/tests/token-lifecycle.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { CONFIDENTIAL } from "./token-family-expectations.ts";

test("the self-test states its limit on the whole subject", () => {
  assert.deepEqual(new SelfTestAdapter().limits, [SELF_TEST_LIMIT]);
});

test("the assessment subject carries a target's own limits with no family supplied", async () => {
  const report = await assessFamilies(
    { targetId: "limit-probe", targetVersion: "1", limits: ["Subject limit."], families: {} },
    ["resource-server"]
  );
  assert.deepEqual(report.subject.limits, ["Subject limit."]);
});

// The token stand-in's clock is held at one instant, which a grant that has to end by the clock never reaches. The
// fixture refuses to move its clock back, so asking it for the held instant tells the two clocks apart.
const HELD_INSTANT = Date.parse("2026-12-01T00:00:00Z");

async function tokenClockIsHeld(options?: { readonly realTime?: boolean }): Promise<boolean> {
  const families = new SelfTestFamilies();
  try {
    await families.begin("tokens", options);
    await families.families.tokens?.controls?.advanceTo?.(HELD_INSTANT);
    return true;
  } catch {
    return false;
  } finally {
    await families.close();
  }
}

test("the token stand-in holds its clock, except for a case that waits for a grant to end by the clock", async () => {
  assert.equal(await tokenClockIsHeld(), true);
  assert.equal(await tokenClockIsHeld({ realTime: true }), false);
});

test("the case that waits for a grant to expire asks for the running clock", () => {
  const waiting = TOKEN_LIFECYCLE_CASES.filter((testCase) => testCase.realTime).map(({ caseId }) => caseId);
  assert.deepEqual(waiting, ["AS-44c/token-family-expiry-yields-no-token"]);
});

test("the token cases that need a client with a secret are the ones the calibration registers one for", () => {
  const asking = new Set(
    TOKEN_LIFECYCLE_CASES.filter((testCase) => testCase.confidentialClient).map(({ requirements }) => requirements[0].id)
  );
  assert.deepEqual(asking, CONFIDENTIAL);
});

test("the authorization stand-in accepts the declaration for the owner only for the case that judges that", async () => {
  const kinds: Record<string, string | undefined> = {};
  const families = new SelfTestFamilies();
  try {
    for (const [name, options] of [["default", undefined], ["owner", { ownerAcceptsDeclaration: true }]] as const) {
      await families.begin("authorization", options);
      kinds[name] = families.families.authorization?.declarationAcceptance?.scope;
    }
  } finally {
    await families.close();
  }
  assert.deepEqual(kinds, { default: "public", owner: "owner" });
});

test("the token stand-in is public unless the case needs a client with a secret", async () => {
  const kinds: Record<string, string | undefined> = {};
  const families = new SelfTestFamilies();
  try {
    for (const [name, options] of [["default", undefined], ["secret", { confidentialClient: true }]] as const) {
      await families.begin("tokens", options);
      kinds[name] = families.families.tokens?.client.authentication;
    }
  } finally {
    await families.close();
  }
  assert.deepEqual(kinds, { default: "public", secret: "confidential" });
});

test("the advance-erasure case, which waits for three short grants to end, asks for the running clock", () => {
  const waiting = OWNER_INSTRUCTION_CASES.filter((testCase) => testCase.realTime).map(({ caseId }) => caseId);
  assert.deepEqual(waiting, ["AS-42c/advance-erasure-applies-at-expiry-or-explicit-ending"]);
});

test("the owner-lifecycle fixture runs on the running clock only for a real-time case", async () => {
  const ahead = async (options?: { readonly realTime?: boolean }) => {
    const families = new SelfTestFamilies();
    try {
      await families.begin("tokens", options);
      const fixture = await families.families.tokens?.openOwnerLifecycle?.();
      try {
        return Math.abs((fixture?.now() ?? 0) - Date.now()) < 60_000;
      } finally {
        await fixture?.close();
      }
    } finally {
      await families.close();
    }
  };
  assert.equal(await ahead(), false);
  assert.equal(await ahead({ realTime: true }), true);
});

test("the lifecycle stand-in starts on short real lifetimes for the three cases that wait one out, and for no other", async () => {
  const deployment = new SelfTestAdapter(undefined, undefined, { families: true }).lifecycleDeployment;
  assert.ok(deployment?.realTimeFor);
  const ids = [
    "AS-10/first-single-use-read-window-closes-at-expiry",
    "RS-3/D1a-positive-cache-expires-by-sixty-seconds",
    "RS-3/D1a-positive-cache-never-outlives-token-exp",
  ];
  for (const id of ids) {
    assert.ok(deployment.realTimeFor(id), id);
  }
  assert.equal(deployment.realTimeFor("AS-10/first-single-use-token-has-bounded-expiry"), undefined);
  const ordinary = await deployment.open(Date.parse("2026-12-01T00:00:00Z"));
  const short = await deployment.open(Date.parse("2026-12-01T00:00:00Z"), deployment.realTimeFor(ids[0] as string));
  try {
    assert.equal(ordinary?.lifetimes, undefined);
    assert.equal(short?.lifetimes?.accessTokenSeconds, 4);
  } finally {
    await ordinary?.close();
    await short?.close();
  }
});

test("the cases that wait a real lifetime out are decided on the self-test, each on its own short lifetime", async () => {
  const wanted = [
    ...WINDOW_CASES.filter(({ caseId }) => caseId === "AS-10/first-single-use-read-window-closes-at-expiry"),
    ...LIFECYCLE_CACHE_CASES.filter(({ caseId }) => caseId.startsWith("RS-3/D1a-positive-cache-")),
  ];
  assert.equal(wanted.length, 3);
  const adapter = new SelfTestAdapter(undefined, undefined, { families: true });
  for (const testCase of wanted) {
    // biome-ignore lint/performance/noAwaitInLoops: each case waits its own few seconds on the real clock.
    const verdict = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(verdict.outcome), "pass", `${testCase.caseId}: ${legacyDetail(verdict)}`);
  }
});
