// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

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

/** The extension-purpose case states each cited record apart, so the bound code is read on the record that displays it. */
async function purposeRecords(authorization: AuthorizationFamily) {
  assert.ok(extensionPurpose);
  const results = await runLegacyFamilyAssertions(extensionPurpose, { families: { authorization } });
  return Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1), result.outcome]));
}

test("the extension purpose is judged on the purpose_code the owner review binds, not only its description", async () => {
  const swapped = await purposeRecords(withReviewedPurpose("https://pdpp.dev/purpose/analytics"));
  assert.equal(swapped["AS-6b"], "fail", JSON.stringify(swapped));
  assert.equal(swapped["AS-6a"], "pass", JSON.stringify(swapped));
});

test("the extension purpose is not verified when the owner review shows no purpose_code at all", async () => {
  const hidden = await purposeRecords(withReviewedPurpose(undefined));
  assert.equal(hidden["AS-6b"], "not-verified", JSON.stringify(hidden));
  assert.equal(hidden["AS-6a"], "pass", JSON.stringify(hidden));
});
