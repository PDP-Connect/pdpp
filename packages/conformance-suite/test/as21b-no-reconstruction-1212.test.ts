// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: AS-21b (Core 2537) passed on the fail-closed loads and a fresh grant alone, while its first half (no
// fact rebuilt from current configuration) was judged only for 7-1477-1. An AS that rebuilt a missing binding fact from
// configuration still passed AS-21b. The missing-binding probe now decides AS-21b too.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

async function outcomes(patch: (base: AuthorizationFamily) => Partial<AuthorizationFamily>) {
  const base = createAuthorizationStandIn();
  const family: AuthorizationFamily = { ...base, ...patch(base) };
  const scenario = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-21a/"));
  assert.ok(scenario);
  const results = await runFamilyAssertions(scenario, { families: { authorization: family } });
  const of = (id: string) => results.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
  return { as21b: of("AS-21b"), rebuilt: of("7-1477-1"), as21a: of("AS-21a") };
}

test("an AS that refuses the grant whose stored binding fact is gone passes AS-21b", async () => {
  const { as21a, as21b, rebuilt } = await outcomes(() => ({}));
  assert.deepEqual([as21a, rebuilt, as21b], ["pass", "pass", "pass"]);
});

test("an AS that keeps honouring a grant whose stored binding fact is gone fails AS-21b", async () => {
  const { as21a, as21b } = await outcomes((base) => ({
    controls: { ...base.controls, loadStateMissingBindingFact: async () => true },
  }));
  assert.equal(as21a, "pass");
  assert.equal(as21b, "fail");
});

test("with no missing-binding control, AS-21b is not passed on the fail-closed loads alone", async () => {
  const { as21a, as21b } = await outcomes((base) => {
    const { loadStateMissingBindingFact: _absent, ...controls } = base.controls ?? {};
    return { controls };
  });
  assert.equal(as21a, "pass");
  assert.notEqual(as21b, "pass");
});
