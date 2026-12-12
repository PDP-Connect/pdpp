// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One authorization case that decides from what the product shows the owner and issues:
//   - AS-31a no longer lets an adapter-supplied "retained evidence" read decide; with no product route that shows
//     the consent evidence, a clean run is Not verified and a changed term seen by the owner or in the grant fails.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

function reviewing(change: (review: AuthorizationReview) => AuthorizationReview): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  const { review } = base;
  assert.ok(review);
  return {
    ...base,
    review: async (location: string, choice?: Parameters<NonNullable<AuthorizationFamily["review"]>>[1]) => {
      const observed = await review(location, choice);
      return observed && change(observed);
    },
  };
}

async function outcome(prefix: string, family: AuthorizationFamily, recordId: string) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(prefix));
  assert.ok(testCase, prefix);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.length === 1 ? results[0] : results.find(({ caseId }) => caseId.endsWith(`@${recordId}`));
  assert.ok(own, recordId);
  return own.outcome;
}

const AS31A = "AS-31a/authorization-family-request-commitments";

test("AS-31a: a conforming review, grant and retained consent record leave only the terms-identity statement open", async () => {
  // Core 2547: which terms the retained id names (the request's own or the recipient's standing terms) is shown by no
  // route, so a clean run keeps its observed pass and asks for the implementer's statement of that part.
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(AS31A));
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: reviewing((review) => review) } });
  const own = results.length === 1 ? results[0] : results.find(({ caseId }) => caseId.endsWith("@AS-31a"));
  assert.ok(own);
  assert.equal(own.outcome, "not-verified");
  assert.match(JSON.stringify(own), /which terms the retained recipient-terms id and version name/u);
});

test("AS-31a: a retained record that cannot be read leaves the clause Not verified, never failed", async () => {
  const unread = reviewing((review) => ({ ...review, retained: () => Promise.resolve(null) }));
  assert.equal(await outcome(AS31A, unread, "AS-31a"), "not-verified");
});

test("AS-31a: a retained record that binds other terms, or names no terms, fails", async () => {
  const other = reviewing((review) => ({
    ...review,
    retained: async () => ({ ...((await review.retained()) as object), purposeCode: "other", retention: undefined }) as never,
  }));
  assert.equal(await outcome(AS31A, other, "AS-31a"), "fail");
  const unnamed = reviewing((review) => ({
    ...review,
    retained: async () => ({ ...((await review.retained()) as object), recipientTerms: undefined }) as never,
  }));
  assert.equal(await outcome(AS31A, unnamed, "AS-31a"), "fail");
});

test("AS-31a: retention changed in the owner's review fails", async () => {
  const changed = reviewing((review) => ({
    ...review,
    shown: review.shown && { ...review.shown, retention: { max_duration: "P1D" } as never },
  }));
  assert.equal(await outcome(AS31A, changed, "AS-31a"), "fail");
});
