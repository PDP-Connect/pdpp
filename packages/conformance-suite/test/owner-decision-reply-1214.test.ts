// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import {
  reviewFrom as authorizationFamilyReview,
  concludeRefusedReview,
  exchangeEvidence,
  keepOwnerDecisionReply,
} from "../src/tests/authorization-family-support.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const ACCOUNT_APPROVE = "Account owner approval (POST /api/pdpp-consent/{session}/approve)";
const DECISION = "Authenticated owner decision response";

/** A deployment whose owner decides on a page: the adapter hands the case a redirect, and the page's request got a JSON reply. */
const PAGE_NAVIGATION = "Account page: the owner's browser sent to the app (request at the callback)";

function pageDecided(
  replyLocation?: (handoff: string) => string,
  member = "redirect_uri",
  navigated?: (handoff: string) => string
): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  return {
    ...standIn,
    review: async (location, choice) => {
      const reviewed = await review(location, choice);
      if (!reviewed) return reviewed;
      return {
        ...reviewed,
        finish: async (decision, revision) => {
          const handoff = await reviewed.finish(decision, revision);
          const handed = handoff.headers.get("location");
          if (handed === null) return handoff;
          if (navigated) {
            return keepOwnerDecisionReply(handoff, { source: PAGE_NAVIGATION, status: 0, body: "", location: navigated(handed), navigation: true });
          }
          return keepOwnerDecisionReply(handoff, {
            source: ACCOUNT_APPROVE,
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ [member]: replyLocation?.(handed) ?? handed, grant_id: "grant-1" }),
            ...(member === "redirect_uri" ? {} : { redirectMember: member }),
          });
        },
      };
    },
  };
}

async function oneSelectionForm(authorization: AuthorizationFamily) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-one-selection-form"));
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  const result = results.find(({ caseId }) => caseId.endsWith("@AS-5a"));
  assert.ok(result, JSON.stringify(results.map(({ caseId, outcome }) => [caseId, outcome])));
  return result;
}

test("an owner's decision on the product's page is cited by the product's reply, not by the redirect handed to the case", async () => {
  const result = await oneSelectionForm(pageDecided());
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  const decisions = result.evidence.filter(({ source }) => source === ACCOUNT_APPROVE);
  assert.ok(decisions.length >= 1, JSON.stringify(result.evidence));
  for (const { observation } of decisions) {
    assert.ok(observation.startsWith("HTTP 200;"), observation);
    assert.ok(observation.includes("redirect_uri member present"), observation);
    assert.ok(observation.includes("registered callback"), observation);
    assert.ok(observation.includes("callback code present"), observation);
  }
  assert.deepEqual(
    result.evidence.filter(({ source }) => source === DECISION),
    []
  );
});

test("a reply that names the app's redirect in another member is read by the member the adapter names", async () => {
  const result = await oneSelectionForm(pageDecided(undefined, "redirect_to"));
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  const decisions = result.evidence.filter(({ source }) => source === ACCOUNT_APPROVE);
  assert.ok(decisions.length >= 1, JSON.stringify(result.evidence));
  assert.ok(decisions.every(({ observation }) => observation.includes("redirect_to member present") && observation.includes("callback code present")), JSON.stringify(decisions));
});

test("a reply that names a different redirect than the case was handed decides nothing", async () => {
  const result = await oneSelectionForm(pageDecided((handed) => `${handed}&elsewhere=1`));
  // The handed redirect is not the product's, so no verdict rests on it: the record is not verified.
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("with no reply kept for the decision, the redirect the adapter handed on is cited as before", async () => {
  const result = await oneSelectionForm(createAuthorizationStandIn());
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  const decisions = result.evidence.filter(({ source }) => source === DECISION);
  assert.ok(decisions.length >= 1, JSON.stringify(result.evidence));
  assert.ok(decisions.every(({ observation }) => observation.startsWith("HTTP 302;")), JSON.stringify(decisions));
});

test("a browser sent to the app by the product's page is cited as that, with no HTTP status", async () => {
  const result = await oneSelectionForm(pageDecided(undefined, "redirect_uri", (handed) => handed));
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  const rows = result.evidence.filter(({ source }) => source === PAGE_NAVIGATION);
  assert.ok(rows.length >= 1, JSON.stringify(result.evidence));
  for (const { observation } of rows) {
    assert.ok(observation.startsWith("the owner's browser requested the app's callback"), observation);
    assert.ok(observation.includes("registered callback") && observation.includes("callback code present"), observation);
    assert.ok(!/HTTP \d/u.test(observation), observation);
  }
  assert.deepEqual(result.evidence.filter(({ source }) => source === DECISION), []);
});

test("an address the browser requested that is not the one handed to the case decides nothing", async () => {
  const result = await oneSelectionForm(pageDecided(undefined, "redirect_uri", (handed) => `${handed}&elsewhere=1`));
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("a refused review ended by the page's way back is cited as the browser's request, whatever route followed it", async () => {
  const callback = `${createAuthorizationStandIn().client.redirectUri}?error=access_denied&state=synthetic-authorization-state`;
  const refusal = new ProductAnswer("authorization.review", { status: 400 });
  const family = {
    ...createAuthorizationStandIn(),
    review: async () => {
      throw refusal;
    },
    observeReviewEntry: async () =>
      keepOwnerDecisionReply(new Response(null, { status: 302, headers: { location: callback } }), {
        source: PAGE_NAVIGATION,
        status: 0,
        body: "",
        location: callback,
        navigation: true,
      }),
  };
  await assert.rejects(authorizationFamilyReview(family, new Response(null, { status: 302, headers: { location: "https://as.example/review/1" } })));
  const concluded = await concludeRefusedReview(family, refusal);
  assert.ok(concluded);
  const [evidence] = await exchangeEvidence(concluded);
  assert.equal(evidence?.source, PAGE_NAVIGATION);
  assert.ok(evidence.observation.includes("callback error present"), evidence.observation);
  assert.equal(evidence.decisive, true);
});
