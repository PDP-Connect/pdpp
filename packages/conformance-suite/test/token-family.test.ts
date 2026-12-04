// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import { TOKEN_LIFECYCLE_FAULTS, TOKEN_LIFECYCLE_MEMORY_LIMIT } from "../src/harness/families/tokens.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { familyPlanItems, runFamilyCase } from "../src/harness/runner.ts";
import type { AssertionResult, SignedStatement } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const UNKNOWN_OUTCOME = /Unknown assertion outcome/u;
const WRONG_CONDITION = /planned Core condition/u;
const now = Date.parse("2026-12-01T00:00:00Z");
const subject = { id: "Core client peer", version: "0.1", limits: [TOKEN_LIFECYCLE_MEMORY_LIMIT] };
const plan = TOKEN_LIFECYCLE_CASES.flatMap(familyPlanItems);

async function run(testCase: FamilyCase<"tokens">, fault?: TokenLifecycleFault) {
  const registration =
    testCase.requirements[0].id === "AS-25"
      ? { clientId: "fixture-client", clientSecret: "synthetic + secret" }
      : undefined;
  const peer = await startClientFixture(undefined, registration, undefined, undefined, { clock: () => now });
  try {
    peer.tokenLifecycle.fault(fault);
    return await runFamilyCase(testCase, { families: { tokens: peer.tokenLifecycle } });
  } finally {
    await peer.close();
  }
}

test("each token and lifecycle case passes clean and contributes to a complete scoped assessment", async () => {
  assert.deepEqual(new Set(plan.map(({ requirement }) => requirement.id)), new Set(TOKEN_LIFECYCLE_FAULTS));
  const clean = await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase)));
  for (const result of clean) {
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  }
  const report = buildAssessmentReport({ subject, plan, results: clean });
  assert.equal(report.exitCode, 0);
  assert.equal(report.required.length + report.should.length, plan.length);
  assert.equal(report.should[0]?.requirement.id, "AS-35");
  assert.deepEqual(report.subject.limits, [TOKEN_LIFECYCLE_MEMORY_LIMIT]);
});

for (const fault of TOKEN_LIFECYCLE_FAULTS) {
  test(`the ${fault} fault fails only its own token or lifecycle cases`, async () => {
    const results = await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase, fault)));
    const report = buildAssessmentReport({ subject, plan, results });
    const failures = [...report.required, ...report.should].filter(({ outcome }) => outcome === "fail");
    assert.deepEqual(
      failures.map(({ caseId }) => caseId),
      plan.filter(({ requirement }) => requirement.id === fault).map(({ caseId }) => caseId),
      JSON.stringify(results)
    );
    for (const result of results) {
      assert.ok(result.outcome === "pass" || result.outcome === "fail", JSON.stringify(result));
    }
    assert.equal(report.exitCode, fault === "AS-35" ? 0 : 1);
  });
}

test("an omitted family adapter yields a named unverified assertion", async () => {
  const [testCase] = TOKEN_LIFECYCLE_CASES;
  assert.ok(testCase);
  const result = await runFamilyCase(testCase, {});
  assert.deepEqual(result, {
    caseId: testCase.caseId,
    outcome: "not-verified",
    missingInput: "Family adapter: tokens",
  });
});

test("the report keeps evidenced inapplicability, empty slots and statements visible", async () => {
  const first = plan.find(({ requirement }) => requirement.id === "AS-8");
  const second = plan.find(({ requirement }) => requirement.id === "AS-25");
  assert.ok(first && second);
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === first.caseId);
  assert.ok(testCase);
  const passed = await run(testCase);
  assert.equal(passed.outcome, "pass");

  const { trigger } = second.requirement;
  assert.ok(trigger.kind !== "unconditional");
  const absent: AssertionResult = {
    caseId: second.caseId,
    outcome: "not-applicable",
    condition: trigger,
    evidence: [{ source: "Synthetic AS metadata", observation: "The metadata advertises no revocation_endpoint." }],
  };
  const signedStatements: SignedStatement[] = [
    {
      kind: "self-signed",
      signer: "Operator",
      requirementIds: ["AS-25"],
      statement: "Revocation is not offered.",
      signature: "test-signature",
    },
    {
      kind: "reviewed",
      signer: "Operator",
      reviewer: "Reviewer",
      requirementIds: ["AS-8"],
      statement: "All endings observed.",
      signature: "test-signature",
    },
  ];
  const complete = buildAssessmentReport({
    subject,
    plan: [first, second],
    results: [passed, absent],
    signedStatements,
  });
  assert.equal(complete.exitCode, 0);
  assert.deepEqual(complete.required[1], { ...absent, ...second });
  assert.deepEqual(complete.signedStatements, signedStatements);

  const incomplete = buildAssessmentReport({ subject, plan: [first, second], results: [passed], signedStatements });
  assert.equal(incomplete.exitCode, 2);
  assert.deepEqual(incomplete.required[1], {
    ...second,
    outcome: "not-verified",
    missingInput: `Result for ${second.caseId}`,
  });
});

test("the report rejects a legacy skip and an inapplicability claim about the wrong Core condition", () => {
  const item = plan.find(({ requirement }) => requirement.id === "AS-25");
  assert.ok(item && item.requirement.trigger.kind !== "unconditional");
  const legacy = { caseId: item.caseId, outcome: "skip" };
  assert.throws(
    () => buildAssessmentReport({ subject, plan: [item], results: [legacy as unknown as AssertionResult] }),
    UNKNOWN_OUTCOME
  );

  const wrongCondition: AssertionResult = {
    caseId: item.caseId,
    outcome: "not-applicable",
    condition: { coreLine: 1483, condition: "The AS issues a single_use grant." },
    evidence: [{ source: "Synthetic issuance inventory", observation: "No single-use grants were issued." }],
  };
  assert.throws(() => buildAssessmentReport({ subject, plan: [item], results: [wrongCondition] }), WRONG_CONDITION);
});

test("revocation reaches introspection on every authorization server, whoever starts the revocation", () => {
  const revocation = plan.find(({ requirement }) => requirement.id === "AS-8");
  assert.equal(revocation?.requirement.trigger.kind, "unconditional");
});

test("every authorization server is assessed on single-use grants", () => {
  const singleUse = plan.find(({ requirement }) => requirement.id === "AS-10");
  assert.equal(singleUse?.requirement.trigger.kind, "unconditional");
});
