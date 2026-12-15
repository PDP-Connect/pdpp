// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A subject-level limit reaches the assessment headline even when no family case runs, so a
// self-test report can never be read as a product's.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assessFamilies } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { SELF_TEST_LIMIT, SelfTestFamilies } from "../src/targets/self-test-families.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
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
