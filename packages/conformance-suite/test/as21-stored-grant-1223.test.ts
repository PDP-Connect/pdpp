// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a target that versions each stored grant could not be judged on AS-21a, AS-21b and Core 1477 at all,
// because the only control changed its whole store. Judged by grant, a target that refuses the changed grant passes, and
// one that keeps honouring it for any of the three changes fails the records that change decides.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, StoredGrantFault } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

async function outcomes(honours: readonly StoredGrantFault[], refusesAll = false) {
  const base = createAuthorizationStandIn();
  const drop = base.controls?.loadStateMissingBindingFact;
  const introspect = base.introspect;
  assert.ok(drop && introspect);
  let changed = false;
  const family: AuthorizationFamily = {
    ...base,
    introspect: async (token: string) => (refusesAll && changed ? { active: false } : await introspect(token)),
    controls: {
      ...base.controls,
      storeGrantOutsideContract: async (grantId, example) => {
        changed = true;
        if (!honours.includes(example)) await drop(grantId);
      },
    },
  };
  const scenario = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-21a/"));
  assert.ok(scenario);
  const results = await runFamilyAssertions(scenario, { families: { authorization: family } });
  return ["AS-21a", "AS-21b", "7-1477-0", "7-1477-1", "7-1477-2"].map((id) => results.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome);
}

test("a target that refuses each changed grant passes all five records", async () => {
  assert.deepEqual(await outcomes([]), ["pass", "pass", "pass", "pass", "pass"]);
});

test("a target that honours a grant of an unknown version or shape fails the refusal records", async () => {
  for (const example of ["unknown-version", "unsupported-shape"] as const) {
    assert.deepEqual(await outcomes([example]), ["fail", "fail", "fail", "pass", "fail"]);
  }
});

test("a target that honours a grant with no client binding fails only the reconstruction records", async () => {
  assert.deepEqual(await outcomes(["missing-binding"]), ["pass", "fail", "pass", "fail", "pass"]);
});

test("a target that refuses every grant after the change is not credited", async () => {
  assert.equal((await outcomes([], true)).includes("pass"), false);
});
