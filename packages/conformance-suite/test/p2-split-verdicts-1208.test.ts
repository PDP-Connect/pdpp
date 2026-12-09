// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A record is judged only by the check that decides its duty. Each case below cited many records under one verdict, so
// one defect failed records it never touched. Each fault now turns exactly the records its check decides, the honest
// stand-in passes all of them, and a retained or shown copy the target does not return is a missing input, not a Fail.

import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  AuthorizationFamily,
  AuthorizationFault,
  AuthorizationReview,
  AuthorizationReviewTerms,
} from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";

function standIn(fault?: AuthorizationFault) {
  // The grant's expiry is the AS's own policy (Core: the AS chooses it), so the records that compare it need one.
  const stand = createAuthorizationStandIn(undefined, { policyExpiry: true, offersOwnerExpiry: false });
  stand.fault(fault);
  return stand;
}

/** A target whose owner review observation passes through `change`. */
function reviewing(
  change: (review: AuthorizationReview) => AuthorizationReview,
  base: AuthorizationFamily = standIn()
): AuthorizationFamily {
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

/** Every record of the case with its outcome. */
async function judged(caseId: string, family: AuthorizationFamily): Promise<Record<string, LegacyAssertionResult>> {
  const testCase = AUTHORIZATION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: family } });
  return Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1) ?? result.caseId, result]));
}

const byCode = (left: string, right: string) => left.localeCompare(right);
const RETAINED_EVIDENCE = /retained consent evidence/u;
const withOutcome = (found: Record<string, LegacyAssertionResult>, outcome: LegacyAssertionResult["outcome"]) =>
  Object.entries(found)
    .filter(([, result]) => result.outcome === outcome)
    .map(([id]) => id);

// ---------------------------------------------------------------- AS-15a ---

const EXACT = "AS-15a/authorization-family-exact-review-and-stale-approval";
// 6.16-21 moved to its own case (EXPIRY below), which compares the expiry the owner saw with the one issued.
const EXACT_RECORDS = ["AS-15a", "AS-15b", "AS-15c", "6.16-11", "7.2-6", "7.2-8", "7.2-15", "7.2-17"];
const EXPIRY = "6.16-21/authorization-family-review-and-issued-expiry";

/** The review, its approval artifact and the retained copy change together, so only the changed term is wrong. */
const sameEverywhere =
  (edit: (terms: AuthorizationReviewTerms) => AuthorizationReviewTerms) => (review: AuthorizationReview) => ({
    ...review,
    shown: review.shown && edit(review.shown),
    artifact: review.artifact && edit(review.artifact),
    retained: async () => {
      const kept = await review.retained();
      return kept && edit(kept);
    },
  });

test("AS-15a: the honest stand-in passes every record the case cites", async () => {
  const found = await judged(EXACT, standIn());
  assert.deepEqual(withOutcome(found, "pass").sort(byCode), [...EXACT_RECORDS].sort(byCode));
});

test("a review that omits the grant expiry fails 6.16-21", async () => {
  const found = await judged(
    EXPIRY,
    reviewing(sameEverywhere((terms) => ({ ...terms, expiresAt: null }) as unknown as AuthorizationReviewTerms))
  );
  assert.deepEqual(withOutcome(found, "fail"), ["6.16-21"]);
});

test("AS-15a: a review that omits the retention fails 6.16-11 and no other record", async () => {
  const found = await judged(
    EXACT,
    reviewing(sameEverywhere(({ retention: _retention, ...terms }) => terms as AuthorizationReviewTerms))
  );
  assert.deepEqual(withOutcome(found, "fail"), ["6.16-11"]);
});

test("AS-15a: a review that drops the purpose description fails 7.2-8 and no other record", async () => {
  const found = await judged(EXACT, reviewing(sameEverywhere((terms) => ({ ...terms, purposeDescription: "other" }))));
  assert.deepEqual(withOutcome(found, "fail"), ["7.2-8"]);
});

test("AS-15a: an approval accepted on a stale revision fails the binding and stale-approval records only", async () => {
  const found = await judged(EXACT, standIn("AS-15a"));
  assert.deepEqual(withOutcome(found, "fail").sort(byCode), ["7.2-15", "7.2-17", "AS-15b", "AS-15c"].sort(byCode));
});

test("AS-15a: an artifact whose client claims differ from the shown claims fails AS-15b and 7.2-15", async () => {
  const found = await judged(
    EXACT,
    reviewing((review) => ({
      ...review,
      shown: review.shown && { ...review.shown, clientClaims: ["Only used for reading"] },
      artifact: review.artifact && { ...review.artifact, clientClaims: ["Sold to third parties"] },
    }))
  );
  assert.deepEqual(withOutcome(found, "fail").sort(byCode), ["7.2-15", "AS-15b"].sort(byCode));
});

test("AS-15a: client claims in the artifact but not captured on the review leave the binding records Not verified", async () => {
  const found = await judged(
    EXACT,
    reviewing((review) => ({
      ...review,
      shown: review.shown && (({ clientClaims: _claims, ...terms }) => terms)(review.shown),
      artifact: review.artifact && { ...review.artifact, clientClaims: ["Only used for reading"] },
    }))
  );
  assert.deepEqual(withOutcome(found, "fail"), []);
  assert.deepEqual(withOutcome(found, "not-verified").sort(byCode), ["7.2-15", "AS-15b"].sort(byCode));
});

test("AS-15a: a target that retains no artifact leaves the binding records Not verified, never failed", async () => {
  const found = await judged(
    EXACT,
    reviewing((review) => ({ ...review, retained: () => Promise.resolve(null) }))
  );
  assert.deepEqual(withOutcome(found, "fail"), []);
  assert.deepEqual(withOutcome(found, "not-verified").sort(byCode), ["7.2-15", "AS-15b"].sort(byCode));
  for (const id of ["AS-15b", "7.2-15"]) {
    const result = found[id];
    assert.equal(result?.outcome === "not-verified" ? result.cause : undefined, "target", id);
    assert.match(result?.outcome === "not-verified" ? result.missingInput : "", RETAINED_EVIDENCE, id);
  }
});

test("AS-15a: a target with no eligibility control leaves only the records that need it Not verified", async () => {
  const base = standIn();
  const { setEligibility: _removed, ...controls } = base.controls;
  const found = await judged(EXACT, { ...base, controls } as unknown as AuthorizationFamily);
  assert.deepEqual(withOutcome(found, "fail"), []);
  assert.deepEqual(
    withOutcome(found, "not-verified").sort(byCode),
    ["7.2-17", "7.2-6", "AS-15a", "AS-15c"].sort(byCode)
  );
});

// ---------------------------------------------------------------- AS-50a ---

const HOSTED = "AS-50a/authorization-family-hosted-identity-and-policy";

test("AS-50a: the honest stand-in passes AS-50a, AS-50b and 6.R1023-1", async () => {
  const found = await judged(HOSTED, standIn());
  assert.deepEqual(withOutcome(found, "pass").sort(byCode), ["6.R1023-1", "AS-50a", "AS-50b"]);
});

test("AS-50a: rejecting the valid hosted identity fails AS-50a and 6.R1023-1, not AS-50b", async () => {
  const base = standIn();
  const validId = base.hostedClients?.valid.id;
  assert.ok(validId);
  const family: AuthorizationFamily = {
    ...base,
    request: async (request) =>
      `${request.url}${await request.clone().text()}`.includes(encodeURIComponent(validId)) &&
      new URL(request.url).pathname !== "/.well-known/oauth-authorization-server"
        ? Response.json({ error: "invalid_client" }, { status: 401 })
        : base.request(request),
  };
  const found = await judged(HOSTED, family);
  assert.deepEqual(withOutcome(found, "fail").sort(byCode), ["6.R1023-1", "AS-50a"]);
  assert.deepEqual(withOutcome(found, "pass"), ["AS-50b"]);
});

test("AS-50a: a terminal identity refusal stays distinct with HTTP 400 or 401", async () => {
  const base = standIn();
  const invalidId = base.hostedClients?.invalid.id;
  assert.ok(invalidId);
  const family: AuthorizationFamily = {
    ...base,
    request: async (request) => {
      const names = (await request.clone().text()).includes(encodeURIComponent(invalidId));
      const response = await base.request(request);
      return names && response.status === 401
        ? new Response(response.body, { status: 400, headers: response.headers })
        : response;
    },
  };
  const found = await judged(HOSTED, family);
  assert.deepEqual(withOutcome(found, "fail"), []);
  assert.deepEqual(withOutcome(found, "pass").sort(byCode), ["6.R1023-1", "AS-50a", "AS-50b"]);
});
