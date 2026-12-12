// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-2d (Core 2515 item 2): a required stream refused for owner-dependent ineligibility ends in the same access_denied as
// an ordinary refusal, without client-visible private diagnostics. A refusal that adds a reason the owner's ordinary
// decline does not carry tells the client about private eligibility.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId === "AS-2a/authorization-family-public-capabilities");
assert.ok(found);
const publicCapabilities = found;

/** A server whose approve-ended refusals say why: only the ineligible refusal ends an approve with access_denied. */
function leaking(): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  return {
    ...standIn,
    async review(location, choice) {
      const observed = await review(location, choice);
      if (!observed) return observed;
      return {
        ...observed,
        async finish(decision, revision) {
          const answer = await observed.finish(decision, revision);
          const target = answer.headers.get("location");
          if (decision !== "approve" || !target) return answer;
          const url = new URL(target);
          if (url.searchParams.get("error") !== "access_denied") return answer;
          url.searchParams.set("error_description", "stream fixture has no eligible instance for this owner");
          const headers = new Headers(answer.headers);
          headers.set("location", url.toString());
          return new Response(null, { status: answer.status, headers });
        },
      };
    },
  };
}

const as2d = async (authorization: AuthorizationFamily) => {
  const results = await runLegacyFamilyAssertions(publicCapabilities, { families: { authorization } });
  const result = results.find(({ caseId }) => caseId.endsWith("@AS-2d"));
  assert.ok(result, JSON.stringify(results.map(({ caseId }) => caseId)));
  return result;
};

test("AS-2d passes a refusal that carries what an ordinary decline carries", async () => {
  const result = await as2d(createAuthorizationStandIn());
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("AS-2d fails an access_denied refusal that adds a private eligibility reason", async () => {
  const result = await as2d(leaking());
  assert.equal(result.outcome, "fail", JSON.stringify(result));
  assert.match(JSON.stringify(result), /differed from an ordinary deny/u);
});
