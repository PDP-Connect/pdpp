// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

// A product may answer the authorization request with a relative Location (RFC 9110 section 10.2.2), as a Next.js
// redirect() does. The owner review is opened at that address resolved against the authorization request's URL.
test("AS-1 opens the owner review at a relative Location resolved against the authorization request", async () => {
  const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));
  assert.ok(probe);
  const standIn = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const origin = new URL(standIn.metadataUrl).origin;
  const reviewed: string[] = [];
  const review = standIn.review;
  assert.ok(review);
  const family: AuthorizationFamily = {
    ...standIn,
    async request(request) {
      const response = await standIn.request(request);
      const location = response.headers.get("location");
      if (request.method !== "GET" || location === null || !location.startsWith(`${origin}/owner/review`)) {
        return response;
      }
      const headers = new Headers(response.headers);
      headers.set("location", location.slice(origin.length));
      return new Response(response.body, { status: response.status, headers });
    },
    async review(location, choice) {
      reviewed.push(location);
      return review(location, choice);
    },
  };
  const result = await runLegacyFamilyAssertions(probe, { families: { ["authorization"]: family } });
  assert.ok(reviewed.length > 0, "the owner review was opened");
  for (const location of reviewed) {
    assert.ok(location.startsWith(`${origin}/owner/review?`), `review opened at ${location}`);
  }
  assert.equal(result.find(({ caseId }) => caseId.endsWith("@AS-1"))?.outcome, "pass");
});
