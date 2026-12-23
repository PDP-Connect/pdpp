// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const envelope = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));

for (const error of ["temporarily_unavailable", "server_error"]) {
  test(`AS-1: a pushed ${error} is not acceptance even beside a receipt-shaped body`, async () => {
    assert.ok(envelope);
    const standIn = createAuthorizationStandIn();
    let temporaryAnswers = 0;
    const authorization = {
      ...standIn,
      async request(request: Request) {
        const response = await standIn.request(request);
        if (request.method !== "POST" || response.status !== 201) {
          return response;
        }
        const receipt = (await response.clone().json()) as Record<string, unknown>;
        if (typeof receipt.request_uri !== "string") {
          return response;
        }
        temporaryAnswers += 1;
        return Response.json({ ...receipt, error }, { status: 201 });
      },
    };
    const outcomes = await runLegacyFamilyAssertions(envelope, { families: { authorization } });
    const ordinaryAcceptance = outcomes.find(({ caseId }) => caseId.endsWith("@AS-1"));
    assert.ok(temporaryAnswers > 0, "the claimed positive leg must actually receive the temporary answer");
    assert.equal(ordinaryAcceptance?.outcome, "not-verified");
  });
}

test("AS-1 still accepts the correlated ordinary envelope in the unmodified fixture", async () => {
  assert.ok(envelope);
  const outcomes = await runLegacyFamilyAssertions(envelope, {
    families: { authorization: createAuthorizationStandIn() },
  });
  assert.equal(outcomes.find(({ caseId }) => caseId.endsWith("@AS-1"))?.outcome, "pass");
});
