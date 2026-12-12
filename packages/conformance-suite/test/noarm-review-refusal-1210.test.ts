// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The no-instance arm of a protected-owner-state comparison: when the owner's review answers an error for the owner with
// no eligible instance, while the sibling arm reviews the same request on the same source, that answer is the product's
// answer to the owner state. It is compared (Core 1235), not set aside as unattributable input.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions, runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const caseNamed = (suffix: string) => {
  const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith(suffix));
  assert.ok(found, suffix);
  return found;
};
const TRANSCRIPTS = caseNamed("/authorization-family-equivalent-refusal-transcripts");
const ENTRIES = caseNamed("/authorization-family-owner-independent-entry-points");

/** A stand-in whose owner review answers HTTP 400 for an owner with no eligible instance, like Vana's dead end. */
function deadEndForNoInstance(): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  let eligibility = "eligible";
  return {
    ...standIn,
    controls: {
      ...standIn.controls,
      async setEligibility(next) {
        eligibility = next;
        await standIn.controls.setEligibility(next);
      },
    },
    review: async (location: string, choice?: Parameters<typeof review>[1]) => {
      if (eligibility === "no-instance") {
        throw new ProductAnswer("authorization.review", { status: 400, body: { error: "access_denied" } });
      }
      return review(location, choice);
    },
  };
}

test("6.12-29 passes the clean stand-in", async () => {
  const result = await runLegacyFamilyCase(TRANSCRIPTS, { families: { authorization: createAuthorizationStandIn() } });
  assert.equal(result.outcome, "pass");
});

test("6.12-29 fails, not not-run, when the review dead-ends only for the owner with no eligible instance", async () => {
  const results = await runLegacyFamilyAssertions(TRANSCRIPTS, { families: { authorization: deadEndForNoInstance() } });
  const record = results.find(({ caseId }) => caseId.endsWith("@6.12-29")) ?? results[0];
  assert.ok(record);
  assert.equal(record.outcome, "fail");
});

test("AS-52a is decided, not not-run, when the no-instance review dead-ends after an equal pre-review exchange", async () => {
  const results = await runLegacyFamilyAssertions(ENTRIES, { families: { authorization: deadEndForNoInstance() } });
  const record = results.find(({ caseId }) => caseId.endsWith("@AS-52a"));
  assert.ok(record);
  assert.notEqual(record.outcome, "not-run");
});

/** The stand-in, except that the authorization endpoint names its own interaction page by a relative Location. */
function relativeInteraction(): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  return {
    ...standIn,
    request: async (request: Request) => {
      const response = await standIn.request(request);
      const location = response.headers.get("location");
      const url = new URL(request.url);
      if (!(location && url.pathname === "/authorize")) {
        return response;
      }
      const target = new URL(location, url);
      if (target.origin !== url.origin) {
        return response;
      }
      const headers = new Headers(response.headers);
      headers.set("location", `${target.pathname}${target.search}`);
      return new Response(response.body, { status: response.status, headers });
    },
  };
}

test("6.12-29 and 6.12-31 read a relative interaction Location (RFC 9110 10.2.2) and still pass the clean stand-in", async () => {
  const results = await runLegacyFamilyAssertions(TRANSCRIPTS, { families: { authorization: relativeInteraction() } });
  assert.equal(results.length, 2);
  for (const record of results) {
    assert.equal(record.outcome, "pass", JSON.stringify(record));
  }
});
