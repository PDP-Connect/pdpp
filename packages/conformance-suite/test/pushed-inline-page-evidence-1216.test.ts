// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1218 lets an authorization endpoint answer with its sign-in or review page inline (HTTP 200). A deployment that
// requires pushed requests answers the owner's GET with the push's request URI that way, and the owner's session follows
// that page to the review. The page is a step on the way, as a non-callback redirect is: it decides nothing itself, so the
// case still reads the push, the review and the callback as the decision and passes AS-1.
//
// Protected risk: a product that shows its review inline on a pushed request gets a suite error on AS-1 instead of a verdict.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

test("a pushed request answered with an inline review page is judged on the push, the review and the callback", async () => {
  const picked = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));
  assert.ok(picked);
  const standIn = createAuthorizationStandIn();
  // The page the owner's GET was answered with stands for the review the stand-in would have redirected to.
  const reviewOf = new Map<string, string>();
  const family: AuthorizationFamily = {
    ...standIn,
    async request(request) {
      const url = new URL(request.url);
      if (request.url === standIn.metadataUrl) {
        const metadata = (await (await standIn.request(request)).json()) as Record<string, unknown>;
        return Response.json({ ...metadata, require_pushed_authorization_requests: true });
      }
      const response = await standIn.request(request);
      const location = response.headers.get("location");
      if (request.method === "GET" && url.searchParams.has("request_uri") && response.status === 302 && location) {
        reviewOf.set(request.url, new URL(location, request.url).href);
        return new Response("<main>Review the request</main>", { status: 200, headers: { "content-type": "text/html" } });
      }
      return response;
    },
    review(location, choice) {
      assert.ok(standIn.review);
      return standIn.review(reviewOf.get(location) ?? location, choice);
    },
  };
  const result = await runLegacyFamilyAssertions(picked, { families: { ["authorization"]: family } });
  const as1 = result.find(({ caseId }) => caseId.endsWith("@AS-1"));
  assert.ok(reviewOf.size > 0, "the owner's GET was answered inline");
  assert.equal(as1?.outcome, "pass", JSON.stringify(as1));
});
