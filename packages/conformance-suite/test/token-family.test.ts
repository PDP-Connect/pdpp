// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import { TOKEN_LIFECYCLE_FAULTS, TOKEN_LIFECYCLE_MEMORY_LIMIT } from "../src/harness/families/tokens.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { familyPlanItems, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import type { AssertionResult, SignedStatement } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const UNKNOWN_OUTCOME = /Unknown assertion outcome/u;
const UNEXPECTED_503 = /HTTP 503/u;
const GRANT_EXPIRY = /grant expiry/u;
const WRONG_CONDITION = /planned Core condition/u;
const now = Date.parse("2026-12-01T00:00:00Z");
const subject = { id: "Core client peer", version: "0.1", limits: [TOKEN_LIFECYCLE_MEMORY_LIMIT] };
const plan = TOKEN_LIFECYCLE_CASES.flatMap(familyPlanItems);

const CONFIDENTIAL = new Set(["AS-25", "AS-44i"]);

async function run(testCase: FamilyCase<"tokens">, fault?: TokenLifecycleFault) {
  const registration = CONFIDENTIAL.has(testCase.requirements[0].id)
    ? { clientId: "fixture-client", clientSecret: "synthetic + secret" }
    : undefined;
  const peer = await startClientFixture(undefined, registration, undefined, undefined, { clock: () => now });
  try {
    peer.tokenLifecycle.fault(fault);
    return await runFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } });
  } finally {
    await peer.close();
  }
}

const cites = (testCase: FamilyCase<"tokens">, fault: string) => testCase.requirements.some(({ id }) => id === fault);

test("each token and lifecycle case passes clean and contributes to a complete scoped assessment", async () => {
  const planned = new Set(plan.map(({ requirement }) => requirement.id));
  for (const fault of TOKEN_LIFECYCLE_FAULTS) {
    assert.ok(planned.has(fault), fault);
  }
  for (const testCase of TOKEN_LIFECYCLE_CASES) {
    assert.ok(
      testCase.requirements.some(({ id }) => (TOKEN_LIFECYCLE_FAULTS as readonly string[]).includes(id)),
      testCase.caseId
    );
  }
  const clean = (await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase)))).flat();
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
    const results = (await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase, fault)))).flat();
    const report = buildAssessmentReport({ subject, plan, results });
    const failures = [...report.required, ...report.should].filter(({ outcome }) => outcome === "fail");
    assert.deepEqual(
      failures.map(({ caseId }) => caseId).sort((a, b) => a.localeCompare(b)),
      TOKEN_LIFECYCLE_CASES.filter((testCase) => cites(testCase, fault))
        .flatMap(familyPlanItems)
        .map(({ caseId }) => caseId)
        .sort((a, b) => a.localeCompare(b)),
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
  const [passed] = await run(testCase);
  assert.ok(passed);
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

test("a target that supplies no owner approval control reads Not verified where the owner must choose", async () => {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === "AS-44c/token-family-expiry-yields-no-token");
  assert.ok(testCase);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  try {
    const { approve: _approve, ...withoutApproval } = peer.tokenLifecycle;
    const result = await runFamilyCase(testCase, { families: { tokens: { ...withoutApproval } } });
    assert.equal(result.outcome, "not-verified");
    assert.equal(
      result.outcome === "not-verified" && result.missingInput,
      "Owner approval control that sets a grant expiry"
    );
  } finally {
    await peer.close();
  }
});

/** Runs one case against the clean peer while `answer` may replace the reply to a token-endpoint request. */
async function runWithTokenEndpoint(caseId: string, answer: (form: URLSearchParams) => Response | undefined) {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const body = typeof init?.body === "string" ? new URLSearchParams(init.body) : undefined;
    const replaced = body && answer(body);
    return replaced ? Promise.resolve(replaced) : realFetch(input, init);
  };
  try {
    return await runFamilyCase(testCase, {
      families: { tokens: peer.tokenLifecycle },
    });
  } finally {
    globalThis.fetch = realFetch;
    await peer.close();
  }
}

const refreshRefusal = (status: number, body: unknown) => (form: URLSearchParams) =>
  form.get("grant_type") === "refresh_token"
    ? new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
    : undefined;

test("a server error on the refresh path of an ended grant is not a refusal", async () => {
  for (const caseId of [
    "AS-44c/token-family-owner-ending-yields-no-token",
    "AS-44c/token-family-expiry-yields-no-token",
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each run swaps the shared fetch and must finish first.
    const result = await runWithTokenEndpoint(caseId, refreshRefusal(503, { error: "temporarily_unavailable" }));
    assert.equal(result.outcome, "not-verified", `${caseId}: ${JSON.stringify(result)}`);
    assert.match(result.outcome === "not-verified" ? result.missingInput : "", UNEXPECTED_503, caseId);
  }
});

test("a 400 invalid_grant on the refresh path of an ended grant is the refusal Core specifies", async () => {
  const result = await runWithTokenEndpoint(
    "AS-44c/token-family-owner-ending-yields-no-token",
    refreshRefusal(400, { error: "invalid_grant" })
  );
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

interface Body {
  authorization_details?: { grant?: Record<string, unknown> }[];
}

test("a single-use token whose grant shows no expiry is Not verified, not a pass", async () => {
  const caseId = "AS-10/token-family-first-single-use-window";
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const response = await realFetch(input, init);
    const body: Body | undefined = response.headers.get("content-type")?.includes("json")
      ? ((await response.clone().json()) as Body)
      : undefined;
    const details = body?.authorization_details;
    if (!Array.isArray(details)) {
      return response;
    }
    for (const detail of details) {
      if (detail.grant) {
        // biome-ignore lint/performance/noDelete: The record must lack the member, not carry an undefined one.
        delete detail.grant.expires_at;
      }
    }
    return new Response(JSON.stringify(body), { status: response.status, headers: response.headers });
  };
  try {
    const result = await runFamilyCase(testCase, { families: { tokens: peer.tokenLifecycle } });
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
    assert.match(result.outcome === "not-verified" ? result.missingInput : "", GRANT_EXPIRY);
  } finally {
    globalThis.fetch = realFetch;
    await peer.close();
  }
});

test("an introspection expiry that is not later than issuance does not show a finite expiry", async () => {
  const caseId = "AS-35/token-family-continuous-token-finite-expiration";
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const response = await realFetch(input, init);
    const body = response.headers.get("content-type")?.includes("json")
      ? ((await response.clone().json()) as Record<string, unknown>)
      : undefined;
    if (!(body && "expires_in" in body)) {
      return response;
    }
    // biome-ignore lint/performance/noDelete: The response must lack the member, not carry an undefined one.
    delete body.expires_in;
    return new Response(JSON.stringify(body), { status: response.status, headers: response.headers });
  };
  try {
    const { introspect } = peer.tokenLifecycle;
    const past = {
      ...peer.tokenLifecycle,
      introspect: async (token: string) => ({ ...((await introspect(token)) as object), exp: 1 }),
    };
    const result = await runFamilyCase(testCase, { families: { tokens: past } });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  } finally {
    globalThis.fetch = realFetch;
    await peer.close();
  }
});

// AS-10: after the one read window, the AS rejects access-token issuance against the consumed grant.
// The case redeems the same authorization code a second time and judges what the AS decides.
const SINGLE_USE_CASE = "AS-10/token-family-first-single-use-window";

async function runSingleUseWithRedemptions(onRepeat: (first: Response) => Response) {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === SINGLE_USE_CASE);
  assert.ok(testCase, SINGLE_USE_CASE);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  const realFetch = globalThis.fetch;
  const first = new Map<string, Response>();
  globalThis.fetch = async (input, init) => {
    const body = typeof init?.body === "string" || init?.body instanceof URLSearchParams ? String(init.body) : "";
    const form = new URLSearchParams(body);
    const code = form.get("grant_type") === "authorization_code" ? form.get("code") : null;
    if (code === null) {
      return realFetch(input, init);
    }
    const earlier = first.get(code);
    if (earlier) {
      return onRepeat(earlier.clone());
    }
    const response = await realFetch(input, init);
    first.set(code, response.clone());
    return response;
  };
  try {
    return await runFamilyCase(testCase, { families: { tokens: peer.tokenLifecycle } });
  } finally {
    globalThis.fetch = realFetch;
    await peer.close();
  }
}

test("AS-10 fails an AS that issues a second access token against the consumed single-use grant", async () => {
  const result = await runSingleUseWithRedemptions((earlier) => earlier);
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("AS-10 is Not verified, not failed, when the second issuance attempt gets no decision", async () => {
  const result = await runSingleUseWithRedemptions(() => new Response("unavailable", { status: 503 }));
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("AS-10 does not fail a server when the post-expiry read is a 503", async () => {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === SINGLE_USE_CASE);
  assert.ok(testCase);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  try {
    const originalRead = peer.tokenLifecycle.read;
    let reads = 0;
    const uncertainRead = {
      ...peer.tokenLifecycle,
      read: async (token: string) => {
        reads += 1;
        return reads === 1 ? await originalRead(token) : new Response("unavailable", { status: 503 });
      },
    };
    const result = await runFamilyCase(testCase, { families: { tokens: uncertainRead } });
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  } finally {
    await peer.close();
  }
});
