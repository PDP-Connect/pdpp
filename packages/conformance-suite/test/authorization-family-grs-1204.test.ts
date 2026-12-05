// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const extensionPurpose = AUTHORIZATION_CASES.find(({ caseId }) =>
  caseId.endsWith("/authorization-family-extension-purpose")
);

function withReviewedPurpose(purposeCode: string | undefined): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  return {
    ...standIn,
    async review(location, choice) {
      const observed = await review(location, choice);
      if (!observed?.shown) {
        return observed;
      }
      const { purposeCode: _bound, ...rest } = observed.shown;
      const shown = purposeCode === undefined ? rest : { ...rest, purposeCode };
      return { ...observed, shown } satisfies AuthorizationReview;
    },
  };
}

test("the extension purpose is judged on the purpose_code the owner review binds, not only its description", async () => {
  assert.ok(extensionPurpose);
  const swapped = await runFamilyCase(extensionPurpose, {
    families: { authorization: withReviewedPurpose("https://pdpp.dev/purpose/analytics") },
  });
  assert.equal(swapped.outcome, "fail", JSON.stringify(swapped));
});

test("the extension purpose is not verified when the owner review shows no purpose_code at all", async () => {
  assert.ok(extensionPurpose);
  const hidden = await runFamilyCase(extensionPurpose, { families: { authorization: withReviewedPurpose(undefined) } });
  assert.equal(hidden.outcome, "not-verified", JSON.stringify(hidden));
});
