// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// 7-1398-4 (Core 1398) beyond the ordinary grant's one handle: a grant over two owner-picked instances is judged on its
// handles, and an AS that refuses the two-instance pick but issues each instance alone has the uniqueness part recorded
// as not applicable on that measured refusal, with the handle checks observed. Pattern: pdpp-suite-r2-grant-issuance-shape.

import { OneAccountPerRequest, OwnerPageRefusal } from "../src/harness/owner-page-notice.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

type Detail = Record<string, unknown>;

/** A stand-in whose second-instance control answers both eligible handles; optionally its review refuses a pair. */
function twoInstances(
  refusePair = false,
  refusal: Error = new ProductAnswer("authorization.review", { status: 400, body: { error: "invalid_request" } })
): AuthorizationFamily {
  const base = createAuthorizationStandIn(undefined, { listsSecondInstance: true });
  return refusePair
    ? {
        ...base,
        review: async (location: string, choice?: Parameters<NonNullable<AuthorizationFamily["review"]>>[1]) => {
          const picks = Object.values(choice?.streams ?? {}).flatMap((wanted) => wanted?.instanceIds ?? []);
          if (picks.length > 1) {
            throw refusal;
          }
          return (await base.review?.(location, choice)) ?? null;
        },
      }
    : base;
}

async function handleOutcome(family: AuthorizationFamily) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-3a/"));
  assert.ok(testCase);
  const results = await runFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.find(({ caseId }) => caseId.endsWith("@7-1398-4"));
  assert.ok(own);
  return own as unknown as Detail;
}

test("7-1398-4: without two instances the record stays not run", async () => {
  assert.equal((await handleOutcome(createAuthorizationStandIn())).outcome, "not-run");
});

test("7-1398-4: the stand-in's own refusal of a two-instance pick is the measured not-applicable part", async () => {
  const own = await handleOutcome(twoInstances());
  assert.equal(own.outcome, "pass", JSON.stringify(own));
  assert.match(JSON.stringify(own.evidence), /refused the two-instance pick \(the approval returned error=access_denied instead of a code\)/u);
});

test("7-1398-4: a repeated handle in an issued grant still fails, before any two-instance pick", async () => {
  const base = createAuthorizationStandIn(undefined, { listsSecondInstance: true });
  const family: AuthorizationFamily = {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      if (!(request.method === "POST" && new URL(request.url).pathname === "/token" && response.status === 200)) {
        return response;
      }
      const body = (await response.clone().json()) as { authorization_details?: { grant?: { streams?: Detail[] } }[] };
      const row = body.authorization_details?.[0]?.grant?.streams?.[0];
      if (row && Array.isArray(row.instance_ids)) row.instance_ids = [row.instance_ids[0], row.instance_ids[0]];
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
  assert.equal((await handleOutcome(family)).outcome, "fail");
});

test("7-1398-4: a refused two-instance pick, with each instance issued alone, names both parts of the pass", async () => {
  const own = await handleOutcome(twoInstances(true));
  assert.equal(own.outcome, "pass", JSON.stringify(own));
  const said = JSON.stringify(own.evidence);
  assert.match(said, /Observed: every issued stream lists non-empty instance handles/u);
  assert.match(said, /Not applicable, measured: the AS refused the two-instance pick \(authorization\.review answered HTTP 400 invalid_request\)/u);
});

test("7-1398-4: a two-instance pick refused on the owner's page is the same measured refusal", async () => {
  const own = await handleOutcome(twoInstances(true, new OwnerPageRefusal("authorization.review", { code: "invalid_request" })));
  assert.equal(own.outcome, "pass", JSON.stringify(own));
  assert.match(JSON.stringify(own.evidence), /refused the two-instance pick \(Refusal shown on the owner's page \(code invalid_request\)\)/u);
});

test("7-1398-4: an owner's page that takes one account only is measured as such, not as a wrong grant", async () => {
  const own = await handleOutcome(twoInstances(true, new OneAccountPerRequest()));
  assert.equal(own.outcome, "pass", JSON.stringify(own));
  assert.match(JSON.stringify(own.evidence), /refused the two-instance pick \(the owner's page takes one account for one request\)/u);
});

test("7-1398-4: an owner's page notice with no code is not a measured refusal", async () => {
  const own = await handleOutcome(twoInstances(true, new OwnerPageRefusal("authorization.review", {})));
  assert.equal(own.outcome, "not-run", JSON.stringify(own));
});
