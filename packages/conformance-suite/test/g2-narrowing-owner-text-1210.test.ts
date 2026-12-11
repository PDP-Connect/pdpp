// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: 7.12-2 and 7.12-3 stopped at "independent review not available" although the owner's own narrowing
// view, the exchange the case opens, carries the text Core 1530 requires. Without a reviewer input the case judges
// that text itself (as AS-46 does), and a view that omits the option's consequence fails.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

describe("7.12-2 and 7.12-3 need an independent reading of the owner's disclosure", () => {
  for (const [id, suffix, fault] of [
    ["7.12-2", "narrowing-explains-delete", "AS-46a"],
    ["7.12-3", "narrowing-explains-keep", "P3-1"],
  ] as const) {
    it(`${id} leaves unread text unverified and judges independently reviewed text`, async () => {
      const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId === `${id}/authorization-family-${suffix}`);
      assert.ok(probe);
      const authorization = createAuthorizationStandIn();
      const { reviewNarrowingDisclosure: _reviewer, ...withoutReviewer } = authorization;
      assert.equal((await runFamilyCase(probe, { families: { authorization: withoutReviewer } })).outcome, "not-run");
      assert.equal((await runFamilyCase(probe, { families: { authorization } })).outcome, "pass");
      authorization.fault(fault);
      assert.equal((await runFamilyCase(probe, { families: { authorization } })).outcome, "fail");
    });
  }
});
