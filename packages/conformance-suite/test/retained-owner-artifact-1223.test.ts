// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationReviewTerms } from "../src/harness/families/authorization.ts";
import { retainedTermsOf } from "../src/harness/families/retained-terms.ts";

test("the approved artifact alone cannot supply retained claims or links", () => {
  const artifact = { streams: [], clientClaims: ["shown only"], clientDisplay: { policy_uri: "https://fixture.invalid/shown" } } as unknown as AuthorizationReviewTerms;
  const record = { review_digest: "review-a", displayed: { client: { display: { tos_uri: "https://fixture.invalid/kept" } } } };
  assert.equal(retainedTermsOf(record, "review-b", artifact), null);
  assert.equal(retainedTermsOf({ review_digest: "review-a" }, "review-a", artifact)?.clientDisplay, undefined);
  const observed = retainedTermsOf(record, "review-a", artifact);
  assert.deepEqual(observed?.clientDisplay, { tos_uri: "https://fixture.invalid/kept" });
  assert.equal(observed?.clientClaims, undefined);
});
