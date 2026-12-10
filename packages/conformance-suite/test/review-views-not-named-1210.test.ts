// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-52a and 6.12-29 have no view in their duty. Core 916 makes a declared view advisory, so an owner review that declines a
// suggested view must not stop them: their requests select fields directly, in both arms of each comparison.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const caseNamed = (suffix: string) => {
  const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith(suffix));
  assert.ok(found, suffix);
  return found;
};

/** Declines every request that names a view, and counts how many requests named one. */
function decliningViews(base: AuthorizationFamily) {
  const viewHandles = new Set<string>();
  let named = 0;
  const family: AuthorizationFamily = {
    ...base,
    request: async (request) => {
      const text = `${request.url} ${await request.clone().text()}`;
      const response = await base.request(request);
      if (/view/u.test(decodeURIComponent(text))) {
        named += 1;
        const handle = URL.parse(response.headers.get("location") ?? "", "https://as.invalid")?.searchParams.get(
          "request"
        );
        if (handle) {
          viewHandles.add(handle);
        }
      }
      return response;
    },
    review: async (location, choice) => {
      const handle = URL.parse(location, "https://as.invalid")?.searchParams.get("request");
      if (handle && viewHandles.has(handle)) {
        throw new ProductAnswer("authorization.review", { status: 400, body: { error: "access_denied" } });
      }
      return base.review ? base.review(location, choice) : null;
    },
  };
  return { family, viewsNamed: () => named };
}

const outcomesOf = async (suffix: string, family: AuthorizationFamily) =>
  Object.fromEntries(
    (await runLegacyFamilyAssertions(caseNamed(suffix), { families: { authorization: family } })).map((result) => [
      result.caseId.split("@").at(-1),
      result.outcome,
    ])
  );

test("AS-52a decides on a product whose review declines suggested views, and names no view", async () => {
  const { family, viewsNamed } = decliningViews(createAuthorizationStandIn());
  const found = await outcomesOf("/authorization-family-owner-independent-entry-points", family);
  assert.deepEqual(found, { "AS-52a": "pass", "AS-52b": "pass", "AS-52c": "pass" });
  assert.equal(viewsNamed(), 0);
});

test("AS-52a still fails the privacy fault when views are declined", async () => {
  const standIn = createAuthorizationStandIn();
  standIn.fault("AS-52a");
  const { family } = decliningViews(standIn);
  const found = await outcomesOf("/authorization-family-owner-independent-entry-points", family);
  assert.equal(found["AS-52a"], "fail");
});

test("6.12-29 decides on a product whose review declines suggested views, and names no view", async () => {
  const { family, viewsNamed } = decliningViews(createAuthorizationStandIn());
  const found = await outcomesOf("/authorization-family-equivalent-refusal-transcripts", family);
  assert.deepEqual(found, { "6.12-29": "pass", "6.12-31": "pass" });
  assert.equal(viewsNamed(), 0);
});

test("6.12-29 still fails the distinguishable-ineligibility fault when views are declined", async () => {
  const standIn = createAuthorizationStandIn();
  standIn.fault("6.12-29");
  const { family } = decliningViews(standIn);
  const found = await outcomesOf("/authorization-family-equivalent-refusal-transcripts", family);
  assert.equal(found["6.12-29"], "fail");
});
