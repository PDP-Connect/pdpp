// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-15a / 7.2-6 (Core 1411): omitted instance_ids are resolved to exact eligible handles, or the owner is asked to
// choose, before the final approval surface is shown. An owner review that answers 400 unsupported_instance_fan_in to
// a request that omits them refused that required step: it fails both records, and decides nothing else.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { answeredError } from "../src/tests/authorization-family-grants.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";

const EXACT = "AS-15a/authorization-family-exact-review-and-stale-approval";

function standIn() {
  return createAuthorizationStandIn(undefined, { policyExpiry: true, offersOwnerExpiry: false });
}

function refusingReview(status: number, error: string): AuthorizationFamily {
  const base = standIn();
  return {
    ...base,
    review: async () => {
      throw new ProductAnswer("authorization.review", { status, body: { error } });
    },
  };
}

async function judged(family: AuthorizationFamily): Promise<Record<string, LegacyAssertionResult>> {
  const testCase = AUTHORIZATION_CASES.find((candidate) => candidate.caseId === EXACT);
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: family } });
  return Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1) ?? result.caseId, result]));
}

test("AS-15a: a 400 unsupported_instance_fan_in at owner review fails AS-15a and 7.2-6 and nothing else", async () => {
  const found = await judged(refusingReview(400, "unsupported_instance_fan_in"));
  assert.equal(found["AS-15a"]?.outcome, "fail");
  assert.equal(found["7.2-6"]?.outcome, "fail");
  for (const id of ["AS-15b", "AS-15c", "6.16-11", "7.2-8", "7.2-15", "7.2-17"]) {
    assert.equal(found[id]?.outcome, "not-verified", id);
  }
});

test("AS-15a: another 400 at owner review, or the code with another status, does not fail 7.2-6", async () => {
  for (const [status, error] of [
    [400, "access_denied"],
    [400, "invalid_request"],
    [403, "unsupported_instance_fan_in"],
  ] as const) {
    const found = await judged(refusingReview(status, error));
    assert.notEqual(found["7.2-6"]?.outcome, "fail", `${status} ${error}`);
    assert.notEqual(found["AS-15a"]?.outcome, "fail", `${status} ${error}`);
  }
});

test("AS-15a: a product that resolves its single eligible instance still passes AS-15a and 7.2-6", async () => {
  const found = await judged(standIn());
  assert.equal(found["AS-15a"]?.outcome, "pass");
  assert.equal(found["7.2-6"]?.outcome, "pass");
});

/** A product that gives each client its own handle for a connection, which is never the owner's name for it. */
function pairwiseHandles(readByClient: readonly string[], later: { readonly ownHandleEachGrant: boolean; readonly reads?: readonly string[] } = { ownHandleEachGrant: false }): AuthorizationFamily {
  const base = standIn();
  let grants = 0;
  let reads = 0;
  const list = (ids: readonly string[]) =>
    new Response(JSON.stringify({ data: ids.map((id) => ({ id, instance_id: "any" })), has_more: false }), { status: 200, headers: { "content-type": "application/json" } });
  return {
    ...base,
    instanceRecords: { client: async () => list(reads++ > 0 && later.reads ? later.reads : readByClient), owner: async () => list(["r1", "r2"]) },
    request: async (request) => {
      const response = await base.request(request);
      if (!(request.method === "POST" && new URL(request.url).pathname === "/token" && response.status === 200)) return response;
      const body = (await response.clone().json()) as { authorization_details?: { grant?: { streams?: { instance_ids?: string[] }[] } }[] };
      grants += later.ownHandleEachGrant ? 1 : 0;
      for (const row of body.authorization_details?.flatMap((each) => each.grant?.streams ?? []) ?? []) {
        if (row.instance_ids) row.instance_ids = row.instance_ids.map((_id, index) => `client_handle_${grants}_${index}`);
      }
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
}

test("AS-15a: a client's own handle for the chosen connection is judged by what it reads", async () => {
  const same = await judged(pairwiseHandles(["r1", "r2"]));
  assert.equal(same["AS-15a"]?.outcome, "pass", JSON.stringify(same["AS-15a"]));
  assert.equal(same["7.2-6"]?.outcome, "pass");
  const other = await judged(pairwiseHandles(["r9"]));
  assert.equal(other["AS-15a"]?.outcome, "fail");
});

test("AS-15a: with a handle for each grant, the chosen connection is judged by a later read", async () => {
  const kept = await judged(pairwiseHandles(["r1", "r2"], { ownHandleEachGrant: true }));
  assert.equal(kept["AS-15a"]?.outcome, "pass", JSON.stringify(kept["AS-15a"]));
  const lost = await judged(pairwiseHandles(["r1", "r2"], { ownHandleEachGrant: true, reads: ["r9"] }));
  assert.equal(lost["AS-15a"]?.outcome, "fail");
});

test("AS-15a: a product that asks for a choice among several instances is not failed (it shows no terms yet, so the case is Not verified, as before)", async () => {
  const family = standIn();
  await family.controls?.setSecondInstance?.();
  const found = await judged(family);
  for (const id of ["AS-15a", "7.2-6"]) {
    assert.notEqual(found[id]?.outcome, "fail", id);
  }
});

test("the code of a refused owner approval is read as a string or from an error object", async () => {
  const code = (status: number, body: unknown) => answeredError(new Response(JSON.stringify(body), { status }));
  assert.equal(await code(409, { error: "stale_review" }), "stale_review");
  assert.equal(await code(409, { error: { code: "stale_review", message: "The review changed." } }), "stale_review");
  assert.equal(await code(409, { error: { message: "The review changed." } }), undefined);
  assert.equal(await code(200, { error: { code: "stale_review" } }), undefined);
});
