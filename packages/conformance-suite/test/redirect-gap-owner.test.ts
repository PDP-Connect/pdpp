// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { Sent } from "../src/tests/authorization-family-support.ts";
import { deferralOutcome, observeDeferral } from "../src/tests/authorization-family-support.ts";
import { legacyStop } from "./legacy-outcome-kit.ts";

for (const owner of ["suite", "target"] as const) {
  test(`a missing non-callback redirect observation remains ${owner}-owned`, async () => {
    const missing = "The synthetic review observation is unavailable";
    const redirect = new Response(null, { status: 302, headers: { location: "/sign-in" } });
    const input: Pick<AuthorizationFamily, "client" | "observeReviewEntry"> = {
      client: { id: "inert-fixture", redirectUri: "https://fixture.invalid/callback" },
      observeReviewEntry: (location) => {
        assert.equal(location, "/sign-in");
        return Promise.reject(owner === "suite" ? stop.suiteError(missing) : stop.control("review", missing));
      },
    };
    const sent: Sent = {
      entry: { name: "authorization request", viaPar: false },
      open: async () => redirect,
      response: redirect,
      state: "inert-fixture",
    };
    const { deferral, responses } = await observeDeferral(input as AuthorizationFamily, [sent], [], "fixture");
    assert.deepEqual(responses, [redirect]);
    assert.equal(deferral.outcome, "undecided");
    if (deferral.outcome !== "undecided") {
      assert.fail("The redirect did not supply an authorization decision");
    }
    assert.equal(deferral.undecided.length, 1);
    assert.equal(deferral.undecided[0]?.owner, owner === "suite" ? "suite" : "developer");
    const outcome = legacyStop(deferralOutcome([deferral], "fixture", { scope: "owner", source: "inert fixture" }));
    assert.equal(outcome.outcome, "not-verified");
    if (outcome.outcome !== "not-verified") {
      assert.fail("The record must not acquire a terminal verdict from the redirect");
    }
    assert.equal(outcome.cause, owner);
    assert.ok(outcome.missingInput.includes(missing));
  });
}
