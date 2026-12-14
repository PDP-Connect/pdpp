// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A deployment that gives no app a grant lifetime as shipped leaves an ordinary app's grant no expiry. The records that compare
// the expiry the owner reviewed with the one issued (6.16-21, 6.16-13) are decided by a second configuration: the same
// exchange as a client the operator gave a lifetime (`lifetimeClient`). The result must come from that client only.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const EXPIRY = "6.16-21/authorization-family-review-and-issued-expiry";
// The stand-in knows two clients; its second one plays the app an operator gave a lifetime.
const LIFETIME_CLIENT = "other-fixture-client";

/** A target that assigns a grant expiry to one client only, as an operator gives a lifetime to one app. */
function target(offerLifetimeClient: boolean): AuthorizationFamily {
  const stand = createAuthorizationStandIn(undefined, {
    policyExpiry: true,
    policyExpiryClient: LIFETIME_CLIENT,
    offersOwnerExpiry: false,
  });
  const { otherClient } = stand;
  assert.ok(otherClient);
  return offerLifetimeClient ? { ...stand, lifetimeClient: otherClient } : stand;
}

async function outcomes(family: AuthorizationFamily) {
  const testCase = AUTHORIZATION_CASES.find((candidate) => candidate.caseId === EXPIRY);
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: family } });
  return Object.fromEntries(
    results.map((result) => [result.caseId.split("@").at(-1) ?? result.caseId, result.outcome])
  );
}

test("with a lifetime client, 6.16-21 and 6.16-13 are decided by it when the ordinary client's grant has no expiry", async () => {
  assert.deepEqual(await outcomes(target(true)), { "6.16-21": "pass", "6.16-13": "pass" });
});

test("without a lifetime client, an app without a lifetime has no expiry to compare: not applicable", async () => {
  assert.deepEqual(await outcomes(target(false)), { "6.16-21": "not-applicable", "6.16-13": "not-applicable" });
});

test("a review page that shows no expiry line at all (unobserved) is also decided by the lifetime client", async () => {
  const base = target(true);
  const { review } = base;
  assert.ok(review);
  const family: AuthorizationFamily = {
    ...base,
    review: async (location, choice) => {
      const observed = await review(location, choice);
      // Only the ordinary client's page lacks the line; the lifetime client's page shows its expiry.
      return (
        observed &&
        (observed.shown?.expiresAt
          ? observed
          : { ...observed, shown: observed.shown && { ...observed.shown, expiresAt: undefined as never } })
      );
    },
  };
  assert.deepEqual(await outcomes(family), { "6.16-21": "pass", "6.16-13": "pass" });
  const { lifetimeClient: _offered, ...ordinaryOnly } = family;
  assert.deepEqual(await outcomes(ordinaryOnly), { "6.16-21": "not-verified", "6.16-13": "not-verified" });
});
