// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A review played on the product's own pages carries no revision, and its finish sends none back. The suite then cannot
// send a stale revision, so the stale-approval records (AS-15b and the rows bound to it) are left unmeasured, never
// failed: an ordinary approval says nothing about whether the product refuses a stale one.
//
// Protected risk: a product whose review runs on its own pages is reported as approving stale reviews.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

test("a page-played review without a revision leaves the stale-approval records unmeasured", async () => {
  const picked = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-15a/"));
  assert.ok(picked);
  const standIn = createAuthorizationStandIn();
  const family: AuthorizationFamily = {
    ...standIn,
    async review(location, choice) {
      assert.ok(standIn.review);
      const real = await standIn.review(location, choice);
      if (real === null) return null;
      // The product's pages: no revision to read, and the approval sends the one the page holds, whatever the suite asks.
      return { ...real, revision: "", finish: (decision: "approve" | "decline") => real.finish(decision, real.revision) };
    },
  };
  const result = await runLegacyFamilyAssertions(picked, { families: { ["authorization"]: family } });
  const failed = result.filter(({ outcome }) => outcome === "fail");
  assert.deepEqual(failed.map(({ caseId }) => caseId), []);
});
