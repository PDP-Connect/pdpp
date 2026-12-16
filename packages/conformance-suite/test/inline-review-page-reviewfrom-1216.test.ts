// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1218 lets an authorization endpoint answer with its sign-in or review page inline (HTTP 200). A case that reads the
// owner's review of a request (AS-11a) opens that same page in the owner's session, as it follows a redirect's Location.
//
// Protected risk: a product that shows its review inline reads as "no owner interaction location" on every review case.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

test("a review case opens an inline review page in the owner's session", async () => {
  const picked = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-11a/"));
  assert.ok(picked);
  const standIn = createAuthorizationStandIn();
  const reviewOf = new Map<string, string>();
  const family: AuthorizationFamily = {
    ...standIn,
    async request(request) {
      const response = await standIn.request(request);
      const location = response.headers.get("location");
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname.endsWith("/authorize") && response.status === 302 && location) {
        const review = new URL(location, request.url);
        if (!review.searchParams.has("code") && !review.searchParams.has("error")) {
          reviewOf.set(request.url, review.href);
          return new Response("<main>Review the request</main>", { status: 200, headers: { "content-type": "text/html" } });
        }
      }
      return response;
    },
    review(location, choice) {
      assert.ok(standIn.review);
      return standIn.review(reviewOf.get(location) ?? location, choice);
    },
  };
  const result = await runLegacyFamilyAssertions(picked, { families: { ["authorization"]: family } });
  assert.ok(reviewOf.size > 0, "the owner's GET was answered inline");
  const stopped = result.filter((each) => JSON.stringify(each).includes("Owner interaction location"));
  assert.deepEqual(stopped, [], JSON.stringify(stopped));
  assert.ok(result.some(({ outcome }) => outcome === "pass"), JSON.stringify(result.map(({ caseId, outcome }) => [caseId, outcome])));
});
