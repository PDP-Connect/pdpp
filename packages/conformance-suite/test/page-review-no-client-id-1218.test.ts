// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A review read from the owner's page shows the client's name, not the identifier the client registered under. Core 1411
// binds the exact client, but a page that states no identifier says nothing about which client it names, so the records
// that compare the review with the request are left unmeasured, never failed.
//
// Protected risk: a product whose page shows a client name is reported as showing the wrong client.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

test("a page review that states no client identifier leaves the exact-review records unmeasured", async () => {
  const picked = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-15a/"));
  assert.ok(picked);
  const standIn = createAuthorizationStandIn();
  const family: AuthorizationFamily = {
    ...standIn,
    async review(location, choice) {
      assert.ok(standIn.review);
      const real = await standIn.review(location, choice);
      if (real === null || real.shown === null) return real;
      const { clientId: _stated, ...named } = real.shown;
      return { ...real, shown: named };
    },
  };
  const result = await runLegacyFamilyAssertions(picked, { families: { ["authorization"]: family } });
  const failed = result.filter(({ outcome }) => outcome === "fail");
  assert.deepEqual(failed.map(({ caseId }) => caseId), []);
});
