// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFault } from "../src/harness/families/authorization.ts";
import { AUTHORIZATION_FAULTS, AUTHORIZATION_MEMORY_LIMIT } from "../src/harness/families/authorization.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { assertionId, familyPlanItems, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { AUTHORIZATION_CASES, AUTHORIZATION_EVIDENCE_GAPS } from "../src/tests/authorization-family.ts";

const subject = { id: "In-process Authorization Server", version: "0.1", limits: [AUTHORIZATION_MEMORY_LIMIT] };
const plan = AUTHORIZATION_CASES.flatMap(familyPlanItems);
const cites = (testCase: FamilyCase<"authorization">, fault: string) =>
  testCase.requirements.some(({ id }) => id === fault);

function run(testCase: FamilyCase<"authorization">, fault?: AuthorizationFault) {
  const authorization = createAuthorizationStandIn();
  authorization.fault(fault);
  return runFamilyCase(testCase, { families: { authorization } });
}

test("every authorization case passes clean and contributes to the scoped report", async () => {
  for (const fault of AUTHORIZATION_FAULTS) {
    assert.ok(
      AUTHORIZATION_CASES.some((testCase) => cites(testCase, fault)),
      fault
    );
  }
  for (const testCase of AUTHORIZATION_CASES) {
    assert.ok(
      testCase.requirements.some(({ id }) => (AUTHORIZATION_FAULTS as readonly string[]).includes(id)),
      testCase.caseId
    );
  }
  const results = (
    await Promise.all(
      AUTHORIZATION_CASES.map((testCase) =>
        runFamilyAssertions(testCase, { families: { authorization: createAuthorizationStandIn() } })
      )
    )
  ).flat();
  // A record a case declares it does not observe is Not verified in that case, never a pass.
  const unobserved = new Set(
    AUTHORIZATION_CASES.flatMap((testCase) =>
      testCase.requirements
        .filter(({ id }) => testCase.unjudged?.[id] !== undefined)
        .map((record) => assertionId(testCase, record))
    )
  );
  for (const result of results) {
    if (unobserved.has(result.caseId)) {
      assert.ok(result.outcome === "not-verified" && result.cause === "suite", JSON.stringify(result));
    } else {
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  }
  const judgedPlan = plan.filter(({ caseId }) => !unobserved.has(caseId));
  const report = buildAssessmentReport({
    subject,
    plan: judgedPlan,
    results: results.filter(({ caseId }) => !unobserved.has(caseId)),
  });
  assert.equal(report.exitCode, 0);
  assert.equal(report.required.length + report.should.length + report.may.length, judgedPlan.length);
});

for (const fault of AUTHORIZATION_FAULTS) {
  test(`the ${fault} fault fails exactly the authorization cases that cite it`, async () => {
    const results = await Promise.all(AUTHORIZATION_CASES.map((testCase) => run(testCase, fault)));
    for (const [index, result] of results.entries()) {
      const testCase = AUTHORIZATION_CASES[index];
      assert.ok(testCase);
      assert.equal(result.outcome, cites(testCase, fault) ? "fail" : "pass", JSON.stringify(result));
    }
  });
}

test("an absent Authorization Server adapter yields a named unverified result", async () => {
  const [first] = AUTHORIZATION_CASES;
  assert.ok(first);
  assert.deepEqual(await runFamilyCase(first, {}), {
    caseId: first.caseId,
    outcome: "not-verified",
    missingInput: "Family adapter: authorization",
  });
});

test("a broader assessment keeps the missing deployment and profile inputs visible", () => {
  const report = buildAssessmentReport({
    subject,
    plan: AUTHORIZATION_EVIDENCE_GAPS,
    results: AUTHORIZATION_EVIDENCE_GAPS,
  });
  assert.equal(report.exitCode, 2);
  assert.equal(report.required.length, AUTHORIZATION_EVIDENCE_GAPS.length);
  for (const row of report.required) {
    assert.equal(row.outcome, "not-verified");
    assert.ok(row.missingInput.trim());
  }
});

for (const failing of ["redeem", "refresh", "both"] as const) {
  test(`AS-16: a 500 ${failing} response that looks like a success is not verified, never a pass`, async () => {
    const stand = createAuthorizationStandIn();
    const authorization = {
      ...stand,
      request: async (request: Request) => {
        const grantType = request.method === "POST" && new URL(request.url).pathname === "/token";
        const form = grantType ? await request.clone().formData() : undefined;
        const response = await stand.request(request);
        if (!form) {
          return response;
        }
        const kind = form.get("grant_type") === "refresh_token" ? "refresh" : "redeem";
        return failing === "both" || failing === kind
          ? new Response(await response.text(), { status: 500, headers: response.headers })
          : response;
      },
    };
    const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.includes("retained-declaration-through-issuance"));
    assert.ok(testCase);
    const result = await runFamilyCase(testCase, { families: { authorization } });
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  });
}
