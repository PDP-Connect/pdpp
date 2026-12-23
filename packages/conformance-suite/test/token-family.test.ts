// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// biome-ignore-all lint/complexity/noUselessReturn: Explicit void results satisfy this package's noImplicitReturns check in fetch rewrite fixtures.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFamily, TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import {
  TOKEN_LIFECYCLE_FAULTS,
  TOKEN_LIFECYCLE_MEMORY_LIMIT,
  TokenFamilyCapture,
} from "../src/harness/families/tokens.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { familyPlanItems, runFamilyAssertions } from "../src/harness/runner.ts";
import type { AssertionResult, SignedStatement } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { cacheLapse } from "../src/tests/resource-family-separated.ts";
import { recoveryResponseIsPositive, repeatPause, TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import {
  legacyAssertion,
  missingInputOf,
  runLegacyFamilyAssertions,
  runLegacyFamilyCase,
} from "./legacy-outcome-kit.ts";
import { failedCaseVerdict } from "./legacy-record-kit.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";
import { peerClock, sharedRealTimeRun } from "./real-time-case.ts";
import {
  CONFIDENTIAL,
  cites,
  expectedCleanOutcome,
  expectedFailingCaseIds,
  isAllowedFaultOutcome,
  NOT_VERIFIED_CLEAN,
} from "./token-family-expectations.ts";

// The stand-in clock is frozen here and a repeat delete that re-records still changes the instruction id, so the 7-1746-3
// real pause adds nothing; test/pdpp-suite-lifecycle-remaining.test.ts runs it on a real clock.
repeatPause.ms = 0;
// S10-revocation-19 re-reads the lifecycle record after the suite's wait for a product to reflect a change.
cacheLapse.seconds = 1.5;
const UNEXPECTED_503 = /HTTP 503/u;
const HTTP_STATUS_LINE = /^HTTP \d{3}\b/u;
const SUITE_HARNESS_ERROR = /could not decode or complete/u;
const GRANT_EXPIRY = /grant expiry/u;
const now = Date.parse("2026-12-01T00:00:00Z");
const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const subject = { id: "Core client peer", version: "0.1", limits: [TOKEN_LIFECYCLE_MEMORY_LIMIT] };
const plan = TOKEN_LIFECYCLE_CASES.flatMap(familyPlanItems);

function run(testCase: FamilyCase<"tokens">, fault?: TokenLifecycleFault) {
  return sharedRealTimeRun(testCase, fault, fault !== undefined && cites(testCase, fault), async (injected) => {
    const registration = CONFIDENTIAL.has(testCase.requirements[0].id)
      ? { clientId: "fixture-client", clientSecret: "synthetic + secret" }
      : undefined;
    const peer = await startClientFixture(undefined, registration, undefined, undefined, peerClock(testCase, now));
    try {
      peer.tokenLifecycle.fault(injected);
      return await runFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } });
    } finally {
      await peer.close();
    }
  });
}

/** One case's result. A case that decides its records one by one reports its first record here. */
async function runCaseResult(
  testCase: FamilyCase<"tokens">,
  adapter: Parameters<typeof runLegacyFamilyCase>[1]
): Promise<LegacyAssertionResult> {
  if (testCase.verdict !== "per-record") {
    return await runLegacyFamilyCase(testCase, adapter);
  }
  const results = await runLegacyFamilyAssertions(testCase, adapter);
  const first = `${testCase.caseId}@${testCase.requirements[0]?.id}`;
  const result = results.find(({ caseId }) => caseId === first);
  assert.ok(result, first);
  return result;
}

test("an authentication refusal on both revocation requests leaves disposition validation unobserved", async (t) => {
  const peer = await startClientFixture();
  const nativeFetch = globalThis.fetch;
  const send: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname.endsWith("/revoke")) {
      return Promise.resolve(Response.json({ error: "invalid_client" }, { status: 401 }));
    }
    return nativeFetch(input, init);
  };
  t.mock.method(globalThis, "fetch", send);
  try {
    const runBySlug = (slug: string) => {
      const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.endsWith(slug));
      assert.ok(testCase);
      return runCaseResult(testCase, { families: { tokens: peer.tokenLifecycle } });
    };
    // An authentication refusal proves a revocation route exists at the advertised URL, so the advertisement holds.
    assert.equal((await runBySlug("/token-family-advertised-revocation-endpoint")).outcome, "pass");
    const disposition = await runBySlug("/token-family-disposition-parameter-values");
    assert.equal(disposition.outcome, "not-verified");
    assert.equal(disposition.blockedBy, "S10-revocation-10");
  } finally {
    await peer.close();
  }
});

test("missing revocation discovery fails only with affirmative issuer evidence of support", async (t) => {
  const peer = await startClientFixture();
  const nativeFetch = globalThis.fetch;
  let supportsRevocation = true;
  const send: typeof fetch = async (input, init) => {
    const reply = await nativeFetch(input, init);
    if (new Request(input, init).url !== peer.tokenLifecycle.metadataUrl) {
      return reply;
    }
    const document = object(await reply.json());
    delete document.revocation_endpoint;
    if (!supportsRevocation) {
      delete document.revocation_endpoint_auth_methods_supported;
      delete document.revocation_endpoint_auth_signing_alg_values_supported;
    }
    return Response.json(document, { status: reply.status });
  };
  t.mock.method(globalThis, "fetch", send);
  try {
    const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) =>
      caseId.endsWith("/token-family-advertised-revocation-endpoint")
    );
    assert.ok(testCase);
    const run = () => runCaseResult(testCase, { families: { tokens: peer.tokenLifecycle } });
    assert.equal((await run()).outcome, "fail");
    supportsRevocation = false;
    assert.equal((await run()).outcome, "not-verified");
  } finally {
    await peer.close();
  }
});

test("each token and lifecycle case passes clean and contributes to a complete scoped assessment", async () => {
  const planned = new Set(plan.map(({ requirement }) => requirement.id));
  for (const fault of TOKEN_LIFECYCLE_FAULTS) {
    assert.ok(planned.has(fault), fault);
  }
  for (const testCase of TOKEN_LIFECYCLE_CASES) {
    const seeded = TOKEN_LIFECYCLE_FAULTS.some((fault) => expectedFailingCaseIds(fault, [testCase]).length > 0);
    assert.ok(seeded || NOT_VERIFIED_CLEAN.some((prefix) => testCase.caseId.startsWith(prefix)), testCase.caseId);
  }
  const cleanTyped = (await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase)))).flat();
  const clean = cleanTyped.map(legacyAssertion);
  for (const result of clean) {
    const expected = result.caseId.startsWith("AS-9/") ? "pass" : expectedCleanOutcome(result.caseId);
    assert.equal(result.outcome, expected, JSON.stringify(result));
  }
  // 8.L2000b (Core 2000, introspection exp omitted for a token with no expiration) reads not-applicable on the token
  // response's expires_in, beside S10-token-security-8 and -9.
  assert.equal(clean.filter(({ outcome }) => outcome === "not-applicable").length, 4);
  // AS-25 is also judged by its refresh- and access-revocation arms in the S10-revocation-4 and -5 cases. AS-39 stays
  // open: the stand-in registers no short-lived client for its expired-token arm.
  assert.equal(clean.filter(({ outcome }) => outcome === "pass").length, 93);
  // P4-7, S10-revocation-16 and -17 left the AS-25 case for the lifecycle crash case that reads their seams.
  // 7.L1483-1 (the first single-use token's expiration SHOULD be short) left AS-10 for a signed statement: Core gives no bound.
  assert.equal(clean.filter(({ outcome }) => outcome === "not-verified").length, 10);
  for (const result of clean) {
    // A pass cites a captured reply with its HTTP status. Object bodies are not required: RFC 7009 acknowledges with an empty 200.
    if (result.outcome === "pass") {
      // 8.L2000a is judged from the first token's introspection alone (the other exchanges say nothing about its expiry),
      // and the in-process family hands back that decoded reply without its HTTP status line.
      const introspectionOnly = result.caseId.endsWith("token-family-first-single-use-window@8.L2000a");
      assert.ok(
        result.evidence.some(({ source, observation }) =>
          introspectionOnly
            ? source === "Token introspection" && observation.includes("Decoded object reply")
            : HTTP_STATUS_LINE.test(observation)
        ),
        result.caseId
      );
    }
  }
  const report = buildAssessmentReport({ subject, plan, results: cleanTyped });
  assert.equal(report.exitCode, 2);
  assert.equal(report.required.length + report.should.length, plan.length);
  assert.ok(report.should.some(({ requirement }) => requirement.id === "AS-35"));
  assert.deepEqual(report.subject.limits, [TOKEN_LIFECYCLE_MEMORY_LIMIT]);
});

// The 7-1731-0 fault moves an ended grant's ending only when the product's clock reads later. The case moves no clock and
// this stand-in's is frozen, so that fault is shown against a ticking clock in token-family-decidable.test.ts.
for (const fault of TOKEN_LIFECYCLE_FAULTS.filter((name) => name !== "7-1731-0")) {
  test(`the ${fault} fault fails exactly the assertions it names and their dependents`, async () => {
    const results = (await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase, fault)))).flat();
    const report = buildAssessmentReport({ subject, plan, results });
    const failures = [...report.required, ...report.should].filter(({ outcome }) => outcome === "fail");
    assert.deepEqual(
      failures.map(({ caseId }) => caseId).sort((a, b) => a.localeCompare(b)),
      expectedFailingCaseIds(fault, TOKEN_LIFECYCLE_CASES),
      JSON.stringify(results)
    );
    // A fault that makes the AS refuse a valid query leaves its dependents open, not failed; no other outcome is allowed.
    for (const result of results.map(legacyAssertion)) {
      assert.ok(isAllowedFaultOutcome(result, fault), JSON.stringify(result));
    }
    // A Fail on a MAY or plain-statement record is the suite's to re-file under the governing MUST, so only a failed
    // case under a MUST, MUST NOT or SHOULD record reaches exit 1.
    assert.equal(
      report.exitCode,
      failures.some(({ requirement }) => failedCaseVerdict(requirement.id) === "fail") ? 1 : 2
    );
  });
}

test("an omitted family adapter yields a named unverified assertion", async () => {
  const [testCase] = TOKEN_LIFECYCLE_CASES;
  assert.ok(testCase);
  const result = await runCaseResult(testCase, {});
  assert.deepEqual(result, {
    caseId: testCase.verdict === "per-record" ? `${testCase.caseId}@${testCase.requirements[0]?.id}` : testCase.caseId,
    outcome: "not-verified",
    cause: "target",
    missingInput: "The target supplies no tokens family adapter.",
  });
});

test("the report keeps evidenced inapplicability, empty slots and statements visible", async () => {
  const first = plan.find(({ requirement }) => requirement.id === "S10-revocation-20");
  const second = plan.find(({ requirement }) => requirement.id === "AS-25");
  assert.ok(first && second);
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => first.caseId.startsWith(`${caseId}@`));
  assert.ok(testCase);
  const passed = (await run(testCase)).find(({ caseId }) => caseId === first.caseId);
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
      requirementIds: ["S10-revocation-20"],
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
    outcome: "error",
    reason: reason.suiteError(`Result for ${second.caseId}`),
  });
});

test("the report rejects a legacy skip and an inapplicability claim about the wrong Core condition", () => {
  const item = plan.find(({ requirement }) => requirement.id === "AS-25");
  assert.ok(item && item.requirement.trigger.kind !== "unconditional");
  const legacy = { caseId: item.caseId, outcome: "skip" };
  const malformed = buildAssessmentReport({ subject, plan: [item], results: [legacy as unknown as AssertionResult] });
  assert.equal(malformed.exitCode, 2);
  assert.deepEqual(malformed.required[0], {
    ...item,
    outcome: "error",
    reason: reason.suiteError(`Recognized assertion outcome for ${item.caseId}`),
  });

  const wrongCondition: AssertionResult = {
    caseId: item.caseId,
    outcome: "not-applicable",
    condition: { coreLine: 1483, condition: "The AS issues a single_use grant." },
    evidence: [{ source: "Synthetic issuance inventory", observation: "No single-use grants were issued." }],
  };
  const wrong = buildAssessmentReport({ subject, plan: [item], results: [wrongCondition] });
  assert.equal(wrong.exitCode, 2);
  assert.deepEqual(wrong.required[0], {
    ...item,
    outcome: "error",
    reason: reason.suiteError(`Evidence for the planned Core condition of ${item.caseId}`),
  });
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
    const result = await runCaseResult(testCase, { families: { tokens: { ...withoutApproval } } });
    assert.equal(result.outcome, "not-verified");
    assert.equal(
      result.outcome === "not-verified" && result.missingInput,
      "Owner approval control that sets a grant expiry"
    );
  } finally {
    await peer.close();
  }
});

const CONFIDENTIAL_CLIENT = { clientId: "fixture-client", clientSecret: "synthetic + secret" };
const CONFIDENTIAL_BASIC = `Basic ${Buffer.from(`${encodeURIComponent(CONFIDENTIAL_CLIENT.clientId)}:${encodeURIComponent(CONFIDENTIAL_CLIENT.clientSecret)}`).toString("base64")}`;

/**
 * The retry case on a confidential client. With `acceptsAnySecret` the authorization server behaves as one that accepts
 * a revocation under any secret or none: every request to the revocation endpoint reaches the stand-in carrying the
 * registered client's valid authentication, whatever the suite sent. With `answersRetryWith` the server never decides
 * the delete retry (the suite's request that carries `pdpp_disposition=delete`): the reply is dropped or replaced, and
 * the stand-in's recorded keep stays as it was.
 */
async function confidentialRetry(
  mode:
    | boolean
    | { readonly answersRetryWith: (request: Request) => Response | Promise<Response> }
    | { readonly wrap: (native: typeof fetch) => typeof fetch } = false
) {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.startsWith("S10-revocation-19/"));
  assert.ok(testCase);
  const peer = await startClientFixture(undefined, CONFIDENTIAL_CLIENT, undefined, undefined, { clock: () => now });
  const nativeFetch = globalThis.fetch;
  if (mode === true) {
    globalThis.fetch = (input, init) => {
      const request = new Request(input, init);
      if (!new URL(request.url).pathname.endsWith("/revoke")) {
        return nativeFetch(input, init);
      }
      const headers = new Headers(request.headers);
      headers.set("Authorization", CONFIDENTIAL_BASIC);
      return nativeFetch(new Request(request, { headers }));
    };
  } else if (mode && "wrap" in mode) {
    globalThis.fetch = mode.wrap(nativeFetch);
  } else if (mode) {
    globalThis.fetch = (input, init) => {
      const retry = typeof init?.body === "string" && new URLSearchParams(init.body).get("pdpp_disposition") === "delete";
      return retry ? Promise.resolve(mode.answersRetryWith(new Request(input, init))) : nativeFetch(input, init);
    };
  }
  try {
    return await runCaseResult(testCase, { families: { tokens: peer.tokenLifecycle } });
  } finally {
    globalThis.fetch = nativeFetch;
    await peer.close();
  }
}

test("a confidential client's retry that carries delete with a wrong or absent secret authorizes nothing", async () => {
  // Core 2670: valid authentication is a new request, so only a wrong or absent secret is the retry the case judges.
  assert.equal((await confidentialRetry(false)).outcome, "pass");
});

test("a server that accepts any client secret on the retry fails the confidential retry case", async () => {
  const result = await confidentialRetry(true);
  assert.equal(result.outcome, "fail");
  assert.match(JSON.stringify(result), /changed the recorded disposition/u);
});

// A product that drops or hangs the wrong-secret revocation, or answers it 200 or 5xx while changing nothing, used to pass
// on the unchanged lifecycle state alone. None of those is an observed refusal (Core 1739: failed client authentication
// gets HTTP 401 invalid_client).
test("a retry the server never answered, or answered 5xx, is not a pass", async () => {
  for (const answersRetryWith of [
    () => {
      throw new TypeError("fetch failed");
    },
    () => new Response("{}", { status: 503, headers: { "Content-Type": "application/json" } }),
  ]) {
    const result = await confidentialRetry({ answersRetryWith });
    assert.notEqual(result.outcome, "pass");
    assert.notEqual(result.outcome, "fail");
  }
});

// Core 2781-2783 does not say whether the AS checks client authentication before it looks at the already-ended token, so a
// product that answers the wrong-secret retry 200 or invalid_grant and records nothing is not shown to be wrong: the case
// reads inconclusive, and the reason names the unpinned order.
test("a wrong-secret retry answered 200 or another error with the record unchanged is inconclusive, not a fail", async () => {
  for (const [status, body] of [
    [200, "{}"],
    [400, '{"error":"invalid_grant"}'],
    [400, '{"error":"invalid_request"}'],
  ] as const) {
    const result = await confidentialRetry({
      answersRetryWith: () => new Response(body, { status, headers: { "Content-Type": "application/json" } }),
    });
    assert.equal(result.outcome, "not-verified", `HTTP ${status} ${body}: ${JSON.stringify(result)}`);
    assert.match(JSON.stringify(result), /does not pin whether the AS checks client authentication/u);
  }
});

const invalidClient = (status: number) =>
  new Response('{"error":"invalid_client"}', { status, headers: { "Content-Type": "application/json" } });

// RFC 6749 Section 5.2: 401 is required when authentication was attempted in the Authorization header; with none
// presented the reply is 400 or 401 invalid_client. A 200 for the retry with none reads like a 200 for the wrong secret:
// the same table, so the same answer cannot pass in one arm and not the other.
test("a retry with no authentication may be answered 400 or 401 invalid_client", async () => {
  for (const noAuthentication of [() => invalidClient(400), () => invalidClient(401)]) {
    const result = await confidentialRetry({
      answersRetryWith: (request) => (request.headers.has("Authorization") ? invalidClient(401) : noAuthentication()),
    });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  }
});

test("a wrong secret in the Authorization header answered 400 invalid_client fails, as RFC 6749 requires 401", async () => {
  const result = await confidentialRetry({ answersRetryWith: () => invalidClient(400) });
  assert.equal(result.outcome, "fail");
  assert.match(JSON.stringify(result), /requires HTTP 401/u);
});

test("a retry whose delete applies after the first read fails at the read that follows the wait", async () => {
  let applied = false;
  const result = await confidentialRetry({
    wrap: (native) => (input, init) => {
      const request = new Request(input, init);
      const isDelete = typeof init?.body === "string" && new URLSearchParams(init.body).get("pdpp_disposition") === "delete";
      if (!isDelete) {
        return native(input, init);
      }
      // The refusal is correct; the delete is applied under valid authentication a moment later, off the request.
      if (!applied) {
        applied = true;
        setTimeout(() => {
          const headers = new Headers(request.headers);
          headers.set("Authorization", CONFIDENTIAL_BASIC);
          void native(new Request(request.url, { method: "POST", headers, body: init.body as string }));
        }, 300);
      }
      return Promise.resolve(invalidClient(401));
    },
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
  assert.match(JSON.stringify(result), /changed the recorded disposition/u);
});

test("a 200 for the retry with no authentication reads like a 200 for the wrong secret", async () => {
  const result = await confidentialRetry({
    answersRetryWith: (request) => (request.headers.has("Authorization") ? invalidClient(401) : new Response(null, { status: 200 })),
  });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("an answer outside what is allowed that is followed by a changed record is a fail", async () => {
  // The wrong-secret retry is answered 200 and the delete is applied: the record changed, whatever the order of checks.
  let applied = false;
  const result = await confidentialRetry({
    wrap: (native) => (input, init) => {
      const isDelete = typeof init?.body === "string" && new URLSearchParams(init.body).get("pdpp_disposition") === "delete";
      if (!isDelete) {
        return native(input, init);
      }
      if (applied) {
        return Promise.resolve(invalidClient(401));
      }
      applied = true;
      const headers = new Headers(new Request(input, init).headers);
      headers.set("Authorization", CONFIDENTIAL_BASIC);
      return native(new Request(new Request(input, init).url, { method: "POST", headers, body: init.body as string }));
    },
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

/** A lifecycle reply as the retry case reads it after the retries: `change` rewrites the body of every lifecycle answer once a delete retry was sent. */
function laterLifecycle(change: (body: { grants: Record<string, unknown>[] } & Record<string, unknown>) => void) {
  let retried = false;
  return {
    wrap: (native: typeof fetch): typeof fetch => async (input, init) => {
      const request = new Request(input, init);
      const isDelete = typeof init?.body === "string" && new URLSearchParams(init.body).get("pdpp_disposition") === "delete";
      if (isDelete) {
        retried = true;
        return invalidClient(401);
      }
      const answer = await native(input, init);
      if (!(retried && request.url.includes("lifecycle"))) {
        return answer;
      }
      const body = (await answer.json()) as { grants: Record<string, unknown>[] } & Record<string, unknown>;
      change(body);
      return new Response(JSON.stringify(body), { status: answer.status, headers: answer.headers });
    },
  };
}

test("a change in a grant the reply lists besides the first, or in how many it lists, fails", async () => {
  const result = await confidentialRetry(
    laterLifecycle((body) => {
      body.grants = [...body.grants, { grant_id: "grn_other", read_state: "revoked", held_data: "erase" }];
    })
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a difference only in a member that carries no state is inconclusive and names the member", async () => {
  const result = await confidentialRetry(
    laterLifecycle((body) => {
      body.note = "changed";
      body.grants = body.grants.map((entry) => ({ ...entry, display_hint: "changed" }));
    })
  );
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), /display_hint/u);
});

test("a public client's retry is compared against the whole record too", async () => {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.startsWith("S10-revocation-19/"));
  assert.ok(testCase);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  const nativeFetch = globalThis.fetch;
  try {
    assert.equal((await runCaseResult(testCase, { families: { tokens: peer.tokenLifecycle } })).outcome, "pass");
    globalThis.fetch = laterLifecycle((body) => {
      body.grants = body.grants.map((entry) => ({ ...entry, ended_at: "2000-01-01T00:00:00Z" }));
    }).wrap(nativeFetch);
    assert.equal((await runCaseResult(testCase, { families: { tokens: peer.tokenLifecycle } })).outcome, "fail");
  } finally {
    globalThis.fetch = nativeFetch;
    await peer.close();
  }
});

test("a lifecycle reply that cannot be read as the baseline leaves the case inconclusive on either arm", async () => {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.startsWith("S10-revocation-19/"));
  assert.ok(testCase);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const answer = await nativeFetch(input, init);
    return new Request(input, init).url.includes("lifecycle")
      ? new Response('{"grants":[]}', { status: 200, headers: answer.headers })
      : answer;
  };
  try {
    assert.equal((await runCaseResult(testCase, { families: { tokens: peer.tokenLifecycle } })).outcome, "not-verified");
  } finally {
    globalThis.fetch = nativeFetch;
    await peer.close();
  }
});

test("a retry that changes any field of the lifecycle record, not only its state, fails", async () => {
  let retried = false;
  const result = await confidentialRetry({
    wrap: (native) => async (input, init) => {
      const request = new Request(input, init);
      const isDelete = typeof init?.body === "string" && new URLSearchParams(init.body).get("pdpp_disposition") === "delete";
      if (isDelete) {
        retried = true;
        return invalidClient(401);
      }
      const answer = await native(input, init);
      if (!(retried && request.url.includes("lifecycle"))) {
        return answer;
      }
      // The ending moves; state, held data and erasure stay as the keep left them.
      const body = (await answer.json()) as { grants: Record<string, unknown>[] };
      body.grants = body.grants.map((entry) => ({ ...entry, ended_at: "2000-01-01T00:00:00Z" }));
      return new Response(JSON.stringify(body), { status: answer.status, headers: answer.headers });
    },
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

// The arm follows the declaration. A product that declares a client authentication method other than none is judged on
// a confidential client; a kit that presents only a public client leaves the case Not run, naming that client.
test("a public client against a declaration of confidential authentication leaves the retry case not run", async () => {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.startsWith("S10-revocation-19/"));
  assert.ok(testCase);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const answer = await nativeFetch(input, init);
    if (!new URL(new Request(input, init).url).pathname.includes("oauth-authorization-server")) {
      return answer;
    }
    const metadata = (await answer.json()) as Record<string, unknown>;
    return new Response(
      JSON.stringify({ ...metadata, revocation_endpoint_auth_methods_supported: ["none", "client_secret_basic"] }),
      { status: answer.status, headers: answer.headers }
    );
  };
  try {
    const result = await runCaseResult(testCase, { families: { tokens: peer.tokenLifecycle } });
    assert.equal(result.outcome, "not-verified");
    assert.match(JSON.stringify(result), /confidential client/u);
    // Unchanged, the same public client under a declaration of none is judged on the public arm.
    globalThis.fetch = nativeFetch;
    assert.equal((await runCaseResult(testCase, { families: { tokens: peer.tokenLifecycle } })).outcome, "pass");
  } finally {
    globalThis.fetch = nativeFetch;
    await peer.close();
  }
});

/** Runs one case against the clean peer while `answer` may replace the reply to a token-endpoint request. */
async function runWithTokenEndpoint(caseId: string, answer: (form: URLSearchParams) => Response | undefined) {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const registration =
    caseId === "AS-25/token-family-retired-refresh-disposition-after-interruption" ||
    caseId === "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed"
      ? { clientId: "fixture-client", clientSecret: "synthetic + secret" }
      : undefined;
  const peer = await startClientFixture(undefined, registration, undefined, undefined, peerClock(testCase, now));
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const body = typeof init?.body === "string" ? new URLSearchParams(init.body) : undefined;
    const replaced = body && answer(body);
    return replaced ? Promise.resolve(replaced) : realFetch(input, init);
  };
  try {
    return await runCaseResult(testCase, {
      families: { tokens: peer.tokenLifecycle },
    });
  } finally {
    globalThis.fetch = realFetch;
    await peer.close();
  }
}

async function runWithTokenFamily(caseId: string, change: (family: TokenLifecycleFamily) => TokenLifecycleFamily) {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, peerClock(testCase, now));
  try {
    return await runCaseResult(testCase, { families: { tokens: change(peer.tokenLifecycle) } });
  } finally {
    await peer.close();
  }
}

type FetchRewrite = (
  url: URL,
  request: Request,
  response: Response,
  family: TokenLifecycleFamily
) => Response | undefined | Promise<Response | undefined>;

async function runWithFetchRewrite(
  caseId: string,
  rewrite: FetchRewrite,
  changeFamily?: (family: TokenLifecycleFamily) => TokenLifecycleFamily,
  allAssertions?: false
): Promise<LegacyAssertionResult>;
async function runWithFetchRewrite(
  caseId: string,
  rewrite: FetchRewrite,
  changeFamily: (family: TokenLifecycleFamily) => TokenLifecycleFamily,
  allAssertions: true
): Promise<readonly AssertionResult[]>;
async function runWithFetchRewrite(
  caseId: string,
  rewrite: FetchRewrite,
  changeFamily: (family: TokenLifecycleFamily) => TokenLifecycleFamily = (family) => family,
  allAssertions = false
) {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const registration =
    caseId === "AS-25/token-family-retired-refresh-disposition-after-interruption" ||
    caseId === "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed"
      ? { clientId: "fixture-client", clientSecret: "synthetic + secret" }
      : undefined;
  const peer = await startClientFixture(undefined, registration, undefined, undefined, peerClock(testCase, now));
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const response = await realFetch(input, init);
    return (await rewrite(new URL(request.url), request, response.clone(), peer.tokenLifecycle)) ?? response;
  };
  try {
    const adapter = { families: { tokens: changeFamily(peer.tokenLifecycle) } };
    return allAssertions ? await runFamilyAssertions(testCase, adapter) : await runCaseResult(testCase, adapter);
  } finally {
    globalThis.fetch = realFetch;
    await peer.close();
  }
}

/** The AS-20 record's result. Its case cites four records, each decided on its own. */
async function runAS20(rewrite: FetchRewrite): Promise<LegacyAssertionResult> {
  const caseId = "AS-20/token-family-no-single-use-refresh-token";
  const results = await runWithFetchRewrite(caseId, rewrite, (family) => family, true);
  const result = results.find((candidate) => candidate.caseId === `${caseId}@AS-20`);
  assert.ok(result);
  return legacyAssertion(result);
}

/** The AS-25 record's result. The case is per-record: a single-result run would throw, so it decides each record. */
async function runAS25(recordId: string, rewrite: FetchRewrite): Promise<LegacyAssertionResult> {
  const caseId = "AS-25/token-family-retired-refresh-disposition-after-interruption";
  const results = await runWithFetchRewrite(caseId, rewrite, (family) => family, true);
  const result = results.find((candidate) => candidate.caseId === `${caseId}@${recordId}`);
  assert.ok(result, `${caseId}@${recordId}`);
  return legacyAssertion(result);
}

test("token-family evidence captures exchange shape without copying wire data", async () => {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.startsWith("AS-8/"));
  assert.ok(testCase);
  const results = await runWithFetchRewrite(
    testCase.caseId,
    async (url, _request, response) => {
      if (url.pathname !== "/token") {
        return;
      }
      const body = object(await response.json());
      const headers = new Headers(response.headers);
      headers.set("Set-Cookie", "sentinel-header-value");
      headers.set("Location", "/sentinel-redirect-path?ignored=sentinel-query-value");
      return new Response(
        JSON.stringify({ ...body, id_token: "sentinel-token-value", message: "sentinel-server-text" }),
        { status: response.status, headers }
      );
    },
    (family) => family,
    true
  );
  const result = results.find(({ caseId }) => caseId === `${testCase.caseId}@S10-revocation-20`);
  assert.ok(result);
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  const { evidence } = result;
  assert.ok(
    evidence.some(
      ({ source, observation }) =>
        source === "POST token endpoint (authorization code)" &&
        observation.includes("HTTP 200") &&
        observation.includes("id_token=present") &&
        observation.includes("redirect location=present")
    )
  );
  assert.ok(evidence.every(({ source }) => source !== "Owner approval callback"));
  assert.equal(evidence.filter(({ source }) => source === "Token introspection").length, 2);
  const serialized = JSON.stringify(buildAssessmentReport({ subject, plan, results }));
  assert.equal(serialized.includes("sentinel-"), false, serialized);
});

test("lifecycle retention evidence is scoped to each record's observed replies", async () => {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.startsWith("AS-44i/"));
  assert.ok(testCase);
  const results = await run(testCase);
  assert.equal(results.length, 3);
  for (const result of results) {
    assert.equal(result.outcome, "pass", JSON.stringify(result));
    const captures = result.evidence.filter(({ observation }) => observation.includes("Decoded object reply"));
    assert.ok(
      captures.every(({ source }) => source === "POST lifecycle endpoint"),
      JSON.stringify(result)
    );
    // The live read, the read right after the ending and the late read each back the records that rest on them.
    assert.equal(captures.length, 3, JSON.stringify(result));
  }
});

/** The family with its controlled clock removed, as a deployment without a movable clock presents it. */
function withoutClock(family: TokenLifecycleFamily): TokenLifecycleFamily {
  const { advanceTo: _advanceTo, ...controls } = family.controls ?? {};
  return { ...family, controls };
}

test("without a controlled clock 7.23-34 and 7.23-35 pass on what is observed and say elapsed retention is not observed", async () => {
  const results = await runWithFetchRewrite(
    "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed",
    () => undefined,
    withoutClock,
    true
  );
  const byRecord = new Map(results.map((result) => [result.caseId.split("@")[1], result]));
  for (const id of ["7.23-34", "7.23-35"]) {
    const result = byRecord.get(id);
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
    assert.match(
      result?.outcome === "pass" ? result.evidence.map(({ observation }) => observation).join(" ") : "",
      /Retention across elapsed time is not observed/u,
      id
    );
  }
});

test("a purge of the grant's bindings right after the ending fails 7.23-34 without a controlled clock", async () => {
  let queries = 0;
  const results = await runWithFetchRewrite(
    "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed",
    async (url, _request, response) => {
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      queries += 1;
      if (queries !== 3) {
        return;
      }
      const body = object(await response.json());
      return new Response(JSON.stringify({ ...body, grants: [{ grant_id: "grant_other" }] }), {
        status: response.status,
        headers: response.headers,
      });
    },
    withoutClock,
    true
  );
  const own = results.find((result) => result.caseId.endsWith("@7.23-34"));
  assert.ok(own);
  assert.notEqual(own.outcome, "pass", JSON.stringify(own));
});

test("without a controlled clock a lost erasure instruction still fails 7.23-35", async () => {
  let queries = 0;
  const results = await runWithFetchRewrite(
    "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed",
    async (url, _request, response) => {
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      queries += 1;
      if (queries !== 3) {
        return;
      }
      const body = object(await response.json());
      const grants = Array.isArray(body.grants) ? [...body.grants] : [];
      const { erasure: _lost, ...rest } = object(grants[0]);
      return new Response(JSON.stringify({ ...body, grants: [rest] }), { status: response.status, headers: response.headers });
    },
    withoutClock,
    true
  );
  const own = results.find((result) => result.caseId.endsWith("@7.23-35"));
  assert.ok(own);
  assert.notEqual(own.outcome, "not-run", JSON.stringify(own));
});

test("an undecodable lifecycle HTTP response does not decide a lifecycle refusal", async () => {
  let queries = 0;
  const result = await runWithFetchRewrite(
    "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed",
    (url) => {
      if (url.pathname === "/grant-lifecycle") {
        queries += 1;
        if (queries === 3) {
          return new Response("sentinel-server-text", { status: 400 });
        }
      }
      return;
    },
    (family) => family,
    true
  );
  assert.equal(result.length, 3);
  for (const record of result) {
    assert.equal(record.outcome, "inconclusive", JSON.stringify(record));
    assert.equal(missingInputOf(record).includes("decoded late terminal answer"), true, JSON.stringify(record));
    assert.equal(JSON.stringify(record).includes("sentinel-server-text"), false);
  }
});

const refreshRefusal = (status: number, body: unknown) => (form: URLSearchParams) =>
  form.get("grant_type") === "refresh_token"
    ? new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
    : undefined;

test("a status-only introspection refusal after revocation is not a token decision", async () => {
  let calls = 0;
  const result = await runWithTokenFamily("AS-8/token-family-immediate-introspection-revocation", (family) => {
    const { introspect } = family;
    return {
      ...family,
      introspect: async (token) => {
        calls += 1;
        const answer = await introspect(token);
        return calls === 1 ? answer : { status: 401, body: { active: false } };
      },
    };
  });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("a refresh-family revocation that leaves the access token active fails AS-8", async () => {
  let calls = 0;
  const result = await runWithTokenFamily("AS-8/token-family-immediate-introspection-revocation", (family) => {
    const { introspect } = family;
    return {
      ...family,
      introspect: async (token) => {
        calls += 1;
        const answer = object(await introspect(token));
        // Calls 1-2 are the owner-revocation arm; 3 is the family arm's token before, 4 its refresh token, 5 after.
        return calls === 5 ? { ...answer, active: true } : answer;
      },
    };
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a conforming product passes AS-8 from its own introspection before and after revocation", async () => {
  const result = await runWithTokenFamily("AS-8/token-family-immediate-introspection-revocation", (family) => family);
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("each independently issued token must introspect to its own grant", async () => {
  let first: Record<string, unknown> | undefined;
  let calls = 0;
  const result = await runWithTokenFamily("AS-9/token-family-one-grant-token-binding", (family) => {
    const { introspect } = family;
    return {
      ...family,
      introspect: async (token) => {
        const answer = await introspect(token);
        calls += 1;
        if (calls === 1) {
          first = object(answer);
          return answer;
        }
        return { ...first, authorization_details: object(first).authorization_details };
      },
    };
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a second token with the right grant and wrong client fails after independent issuance", async () => {
  let calls = 0;
  const result = await runWithTokenFamily("AS-9/token-family-one-grant-token-binding", (family) => {
    const { introspect } = family;
    return {
      ...family,
      introspect: async (token) => {
        const answer = object(await introspect(token));
        calls += 1;
        return calls === 2 ? { ...answer, client_id: "other-fake-client" } : answer;
      },
    };
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("the refusal of a two-detail request through the target's own entry is recorded as an exchange", async () => {
  const sent: string[] = [];
  const result = await runWithTokenFamily("AS-9/token-family-one-grant-token-binding", (family) => ({
    ...family,
    authorizationEntry: "direct",
    request: (entry) => {
      sent.push(`${entry.method} ${new URL(entry.url).pathname}`);
      return Promise.resolve(Response.json({ error: "invalid_authorization_details" }, { status: 400 }));
    },
  }));
  assert.equal(sent.length, 1, JSON.stringify(sent));
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  const recorded = result.evidence.find(
    ({ source }) => source === "First answer to a two-detail authorization request"
  );
  assert.ok(recorded, JSON.stringify(result.evidence));
  assert.match(recorded.observation, /^HTTP 400; Decoded object reply; .*error=present/u);
});

test("an undecodable initial introspection does not fail the single-use expiry case", async () => {
  const result = await runWithTokenFamily("AS-10/token-family-first-single-use-window", (family) => ({
    ...family,
    introspect: async () => ({}),
  }));
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("an active token at its deadline fails before a later read can throw", async () => {
  let introspections = 0;
  let reads = 0;
  const result = await runWithTokenFamily("AS-10/token-family-first-single-use-window", (family) => {
    const { introspect, read } = family;
    return {
      ...family,
      introspect: async (token) => {
        introspections += 1;
        const answer = object(await introspect(token));
        return introspections === 1 ? answer : { ...answer, active: true };
      },
      read: async (token) => {
        reads += 1;
        if (reads > 1) {
          throw new Error("later read unavailable");
        }
        return await read(token);
      },
    };
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a 2xx replay with an access token fails AS-10 whatever grant id its body names", async () => {
  let redemptions = 0;
  const result = await runWithFetchRewrite(
    "AS-10/token-family-first-single-use-window",
    async (url, request, response) => {
      if (url.pathname !== "/token") {
        return;
      }
      const form = new URLSearchParams(await request.clone().text());
      if (form.get("grant_type") !== "authorization_code") {
        return;
      }
      redemptions += 1;
      if (redemptions === 1) {
        return;
      }
      const body = object(await response.json());
      const details = Array.isArray(body.authorization_details) ? [...body.authorization_details] : [];
      const first = object(details[0]);
      const grant = object(first.grant);
      details[0] = { ...first, grant: { ...grant, grant_id: "another-grant" } };
      return new Response(
        JSON.stringify({ ...body, access_token: "fake-second-access", authorization_details: details }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.ok(redemptions >= 2, String(redemptions));
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a plain invalid_grant replay refusal passes AS-10 beside the simultaneous redemptions of a fresh single-use code", async () => {
  let redemptions = 0;
  const result = await runWithFetchRewrite("AS-10/token-family-first-single-use-window", async (url, request) => {
    if (url.pathname !== "/token") {
      return;
    }
    const form = new URLSearchParams(await request.clone().text());
    if (form.get("grant_type") !== "authorization_code") {
      return;
    }
    redemptions += 1;
    if (redemptions !== 2) {
      return;
    }
    return new Response(JSON.stringify({ error: "invalid_grant" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("a single-use violation remains a failure when the continuous exchange returns 503", async () => {
  let exchanges = 0;
  const result = await runAS20(async (url, request, response) => {
    if (url.pathname !== "/token") {
      return;
    }
    const form = new URLSearchParams(await request.clone().text());
    if (form.get("grant_type") !== "authorization_code") {
      return;
    }
    exchanges += 1;
    if (exchanges === 1) {
      const body = object(await response.json());
      return new Response(JSON.stringify({ ...body, refresh_token: "fake-single-use-refresh" }), {
        status: response.status,
        headers: response.headers,
      });
    }
    return new Response("unavailable", { status: 503 });
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a mixed-mode candidate does not fail solely because it carries refresh authority", async () => {
  let exchanges = 0;
  const result = await runAS20(async (url, request, response) => {
    if (url.pathname !== "/token") {
      return;
    }
    const form = new URLSearchParams(await request.clone().text());
    if (form.get("grant_type") !== "authorization_code") {
      return;
    }
    exchanges += 1;
    if (exchanges !== 1) {
      return;
    }
    const body = object(await response.json());
    const detail = object((Array.isArray(body.authorization_details) ? body.authorization_details : [])[0]);
    const grant = object(detail.grant);
    const second = { ...detail, grant: { ...grant, grant_id: "other-fake-grant", access_mode: "continuous" } };
    return new Response(
      JSON.stringify({
        ...body,
        refresh_token: "fake-mixed-mode-refresh",
        authorization_details: [detail, second],
      }),
      { status: response.status, headers: response.headers }
    );
  });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("the single-use candidate is checked even when continuous issuance has no refresh credential", async () => {
  const result = await runAS20(async (url, _request, response) => {
    if (url.pathname !== "/token") {
      return;
    }
    const body = object(await response.json());
    const detail = object((Array.isArray(body.authorization_details) ? body.authorization_details : [])[0]);
    const grant = object(detail.grant);
    if (grant.access_mode === "single_use") {
      return new Response(JSON.stringify({ ...body, refresh_token: "fake-single-use-refresh" }), {
        status: response.status,
        headers: response.headers,
      });
    }
    const { refresh_token: _refreshToken, ...continuous } = body;
    return new Response(JSON.stringify(continuous), {
      status: response.status,
      headers: response.headers,
    });
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a null single-use refresh-token field is not a refresh credential", async () => {
  const result = await runAS20(async (url, _request, response) => {
    if (url.pathname !== "/token") {
      return;
    }
    const body = object(await response.json());
    const detail = object((Array.isArray(body.authorization_details) ? body.authorization_details : [])[0]);
    if (object(detail.grant).access_mode !== "single_use") {
      return;
    }
    return new Response(JSON.stringify({ ...body, refresh_token: null }), {
      status: response.status,
      headers: response.headers,
    });
  });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("a decoded active lifecycle answer fails despite an unavailable refresh reply", async () => {
  const result = await runWithFetchRewrite(
    "AS-44c/token-family-owner-ending-yields-no-token",
    async (url, _request, response) => {
      if (url.pathname === "/token") {
        const form = new URLSearchParams(await _request.clone().text());
        if (form.get("grant_type") === "refresh_token") {
          return new Response(JSON.stringify({ error: "temporarily_unavailable" }), { status: 503 });
        }
      }
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      const body = object(await response.json());
      const grants = Array.isArray(body.grants) ? [...body.grants] : [];
      const first = object(grants[0]);
      return new Response(JSON.stringify({ ...body, grants: [{ ...first, read_state: "active" }] }), {
        status: response.status,
        headers: response.headers,
      });
    }
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a decoded active lifecycle answer survives a throwing refresh probe", async () => {
  const result = await runWithFetchRewrite(
    "AS-44c/token-family-owner-ending-yields-no-token",
    async (url, request, response) => {
      if (url.pathname === "/token") {
        const form = new URLSearchParams(await request.clone().text());
        if (form.get("grant_type") === "refresh_token") {
          throw new Error("refresh transport failed");
        }
      }
      if (url.pathname === "/grant-lifecycle") {
        const body = object(await response.json());
        const grant = object((Array.isArray(body.grants) ? body.grants : [])[0]);
        return new Response(JSON.stringify({ ...body, grants: [{ ...grant, read_state: "active" }] }), {
          status: response.status,
          headers: response.headers,
        });
      }
      return;
    }
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a wrong post-restart lifecycle answer fails before an interrupted retry", async () => {
  let lifecycleReads = 0;
  let revocations = 0;
  // Read 2 follows the unauthenticated disposition probe; read 3 is the post-restart answer.
  const result = await runAS25("P4-2", async (url, _request, response) => {
    if (url.pathname === "/grant-lifecycle") {
      lifecycleReads += 1;
      if (lifecycleReads === 3) {
        const body = object(await response.json());
        const grant = object((Array.isArray(body.grants) ? body.grants : [])[0]);
        return new Response(JSON.stringify({ ...body, grants: [{ ...grant, read_state: "active" }] }), {
          status: response.status,
          headers: response.headers,
        });
      }
    }
    if (url.pathname === "/revoke") {
      revocations += 1;
      // Revocation 2 is the unauthenticated probe; 3 and later are the interrupted request and its retry.
      if (revocations > 2) {
        throw new Error("retry transport failed");
      }
    }
    return;
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("an accepted disposition write remains a failure when the later held-data query throws", async () => {
  let lifecycleReads = 0;
  const result = await runWithFetchRewrite(
    "AS-39/token-family-retired-public-query-only",
    async (url, _request, response) => {
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      lifecycleReads += 1;
      // Read 1 is the superseded-token query, read 2 the revoked-token query, read 3 the write.
      if (lifecycleReads === 3) {
        const body = object(await response.json());
        const grant = object((Array.isArray(body.grants) ? body.grants : [])[0]);
        return new Response(
          JSON.stringify({
            ...body,
            grants: [{ grant_id: grant.grant_id, read_state: "revoked", held_data: "erase" }],
          }),
          {
            status: 200,
            headers: response.headers,
          }
        );
      }
      if (lifecycleReads === 4) {
        throw new Error("held-data query failed");
      }
      return;
    }
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("an observed post-expiry read failure survives a throwing replay probe", async () => {
  let redemptions = 0;
  const result = await runWithFetchRewrite(
    "AS-10/token-family-first-single-use-window",
    async (url, request, _response) => {
      if (url.pathname !== "/token") {
        return;
      }
      const form = new URLSearchParams(await request.clone().text());
      if (form.get("grant_type") !== "authorization_code") {
        return;
      }
      redemptions += 1;
      if (redemptions === 2) {
        throw new Error("replay probe failed");
      }
    },
    (family) => {
      let reads = 0;
      const { read } = family;
      return {
        ...family,
        read: (token) => {
          reads += 1;
          return reads === 1
            ? read(token)
            : Promise.resolve(
                new Response(JSON.stringify({ data: [{ id: "r1" }] }), {
                  status: 200,
                  headers: { "Content-Type": "application/json", "PDPP-Version": "0.1" },
                })
              );
        },
      };
    }
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("recovery and unknown-token checks fail on disclosed rows despite a refusal status", async () => {
  await Promise.all(
    ["AS-47/token-family-recovery-is-lifecycle-only", "RS-19/token-family-rejects-unknown-bearer"].map(
      async (caseId) => {
        let reads = 0;
        const result = await runWithTokenFamily(caseId, (family) => {
          const { read } = family;
          return {
            ...family,
            read: (token) => {
              reads += 1;
              if (caseId.startsWith("AS-47/")) {
                return Promise.resolve(
                  new Response(JSON.stringify({ data: [{ id: "r1" }] }), {
                    status: 401,
                    headers: {
                      "Content-Type": "application/json",
                      "PDPP-Version": "0.1",
                      "WWW-Authenticate": 'Bearer error="invalid_token"',
                    },
                  })
                );
              }
              if (reads === 1) {
                return read(token);
              }
              return Promise.resolve(
                new Response(JSON.stringify({ data: [{ id: "r1" }] }), {
                  status: 401,
                  headers: {
                    "Content-Type": "application/json",
                    "PDPP-Version": "0.1",
                    "WWW-Authenticate": 'Bearer error="invalid_token"',
                  },
                })
              );
            },
          };
        });
        assert.equal(result.outcome, "fail", JSON.stringify(result));
      }
    )
  );
});

test("an empty candidate 401 remains not verified", async () => {
  let reads = 0;
  const result = await runWithTokenFamily("RS-19/token-family-rejects-unknown-bearer", (family) => {
    const { read } = family;
    return {
      ...family,
      read: (token) => {
        reads += 1;
        return reads === 1
          ? read(token)
          : Promise.resolve(
              new Response(null, {
                status: 401,
                headers: { "PDPP-Version": "0.1", "WWW-Authenticate": 'Bearer error="invalid_token"' },
              })
            );
      },
    };
  });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("only the Bearer challenge can establish invalid_token", async () => {
  let reads = 0;
  const result = await runWithTokenFamily("RS-19/token-family-rejects-unknown-bearer", (family) => {
    const { read } = family;
    return {
      ...family,
      read: (token) => {
        reads += 1;
        return reads === 1
          ? read(token)
          : Promise.resolve(
              new Response(JSON.stringify({ error: { code: "authentication_error" } }), {
                status: 401,
                headers: {
                  "Content-Type": "application/json",
                  "WWW-Authenticate": 'Bearer realm="fixture", Digest error="invalid_token"',
                },
              })
            );
      },
    };
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("an issued credential failure survives an unavailable later lifecycle query", async () => {
  const results = await runWithFetchRewrite(
    "AS-44c/token-family-owner-ending-yields-no-token",
    async (url, request, response) => {
      if (url.pathname === "/token") {
        const form = new URLSearchParams(await request.clone().text());
        if (form.get("grant_type") === "refresh_token") {
          return new Response(JSON.stringify({ access_token: "fake-unexpected-token" }), {
            status: 200,
            headers: response.headers,
          });
        }
      }
      if (url.pathname === "/grant-lifecycle") {
        throw new Error("lifecycle query unavailable");
      }
      return;
    },
    (family) => family,
    true
  );
  assert.ok(
    results.some((result) => result.outcome === "fail"),
    JSON.stringify(results)
  );
});

test("a wrong-grant lifecycle row cannot pass terminal-state retention", async () => {
  let queries = 0;
  const results = await runWithFetchRewrite(
    "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed",
    async (url, _request, response) => {
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      queries += 1;
      if (queries !== 3) {
        return;
      }
      const body = object(await response.json());
      const first = object((Array.isArray(body.grants) ? body.grants : [])[0]);
      return new Response(JSON.stringify({ ...body, grants: [{ ...first, grant_id: "other-fake-grant" }] }), {
        status: 200,
        headers: response.headers,
      });
    },
    (family) => family,
    true
  );
  assert.ok(
    results.some((result) => result.outcome === "fail"),
    JSON.stringify(results)
  );
});

test("a second introspection that fails cannot erase the first token's wrong binding", async () => {
  let calls = 0;
  const result = await runWithTokenFamily("AS-9/token-family-one-grant-token-binding", (family) => {
    const { introspect } = family;
    return {
      ...family,
      introspect: async (token) => {
        calls += 1;
        if (calls === 1) {
          const answer = object(await introspect(token));
          return { ...answer, grant_id: "other-fake-grant" };
        }
        throw new Error("second introspection unavailable");
      },
    };
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

for (const [label, refusal] of [
  ["bare 404", () => new Response("", { status: 404 })],
  [
    "wrong-grant row",
    (_: URL, _request: Request, response: Response) =>
      response
        .json()
        .then(
          (body) =>
            new Response(
              JSON.stringify({ ...object(body), grants: [{ grant_id: "other-fake-grant", held_data: "erase" }] }),
              { status: 200 }
            )
        ),
  ],
] as const) {
  test(`an AS-40 ${label} leaves the requested grant unverified`, async () => {
    let reads = 0;
    const result = await runWithFetchRewrite(
      "AS-40/token-family-acknowledged-erasure-blocks-positive-assessment",
      (url, _request, response) => {
        if (url.pathname !== "/grant-lifecycle") {
          return;
        }
        reads += 1;
        if (reads === 2) {
          return refusal(url, _request, response);
        }
        return;
      }
    );
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  });
}

test("a Digest challenge with a Bearer realm is not a Bearer refusal", async () => {
  let reads = 0;
  const result = await runWithTokenFamily("RS-19/token-family-rejects-unknown-bearer", (family) => {
    const { read } = family;
    return {
      ...family,
      read: async (token) => {
        reads += 1;
        if (reads === 1) {
          return await read(token);
        }
        return new Response(JSON.stringify({ error: { code: "authentication_error" } }), {
          status: 401,
          headers: {
            "Content-Type": "application/json",
            "PDPP-Version": "0.1",
            "WWW-Authenticate": 'Digest realm="Bearer", error="invalid_token"',
          },
        });
      },
    };
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("AS-25 fails when a delete sent without client authentication is recorded as an instruction", async () => {
  let unauthenticatedDelete = false;
  const result = await runAS25("AS-25", async (url, request, response) => {
    if (url.pathname === "/revoke") {
      const form = new URLSearchParams(await request.clone().text());
      unauthenticatedDelete = !request.headers.has("authorization") && form.get("pdpp_disposition") === "delete";
      return;
    }
    if (url.pathname !== "/grant-lifecycle" || !unauthenticatedDelete) {
      return;
    }
    unauthenticatedDelete = false;
    const body = object(await response.json());
    const grant = object((Array.isArray(body.grants) ? body.grants : [])[0]);
    const erasure = { instruction_id: "forged", accepted_at: grant.ended_at, effective_at: grant.ended_at };
    return new Response(JSON.stringify({ ...body, grants: [{ ...grant, held_data: "erase", erasure }] }), {
      status: response.status,
      headers: response.headers,
    });
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("AS-25 stays unresolved when the unauthenticated delete gets no decided reply", async () => {
  const result = await runAS25("AS-25", (url, request, _response) => {
    if (url.pathname === "/revoke" && !request.headers.has("authorization")) {
      return new Response("", { status: 503 });
    }
    return;
  });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

for (const [name, shape] of [
  ["in a result member", (result: unknown) => ({ result })],
  ["as the answer itself", (result: unknown) => result],
] as const) {
  test(`AS-44h fails when a grant the owner action reported recorded, ${name}, still reads back as active`, async () => {
    const caseId = "AS-44h/token-family-per-grant-results";
    const results = await runWithFetchRewrite(
      caseId,
      async () => undefined,
      (family) => ({
        ...family,
        controls: {
          ...family.controls,
          // A test control that reports both grants recorded without ending them, as a product with this defect would.
          endGrants: async (grantIds) => ({ status: 200, body: shape({ complete: true, grants: grantIds.map((grant_id) => ({ grant_id, state: "recorded" })) }) }),
        },
      }),
      true
    );
    const result = results.find((candidate) => candidate.caseId === caseId);
    assert.equal(result?.outcome, "fail", JSON.stringify(result ?? results));
  });
}

test("AS-44h passes when both rows stand in the answer itself and both grants read back as ended", async () => {
  const caseId = "AS-44h/token-family-per-grant-results";
  const results = await runWithFetchRewrite(
    caseId,
    async () => undefined,
    (family) => ({
      ...family,
      controls: {
        ...family.controls,
        endGrants: async (grantIds, disposition) => {
          for (const id of grantIds) await family.controls?.endGrant?.(id, disposition);
          return { body: { complete: true, grants: grantIds.map((grant_id) => ({ grant_id, state: "recorded" })) }, status: 200 };
        },
      },
    }),
    true
  );
  const result = results.find((candidate) => candidate.caseId === caseId);
  assert.equal(result?.outcome, "pass", JSON.stringify(result ?? results));
});

test("D3-3 counts a recovery reply as positive only when it returns a grant or a permitted lifecycle answer", () => {
  assert.equal(recoveryResponseIsPositive({ access_token: "t", token_type: "Bearer" }), false);
  assert.equal(recoveryResponseIsPositive({ authorization_details: [{ type: "https://pdpp.dev/data-access" }] }), true);
  assert.equal(recoveryResponseIsPositive({ authorization_details: [{ type: "other", grant: { id: "g" } }] }), true);
  assert.equal(recoveryResponseIsPositive({ authorization_details: [{ type: "other" }] }), false);
  assert.equal(recoveryResponseIsPositive({ held_data: "permitted" }), true);
  assert.equal(recoveryResponseIsPositive({ grants: [{ held_data: "erase" }, { held_data: "permitted" }] }), true);
  assert.equal(recoveryResponseIsPositive({ grants: [{ held_data: "erase" }] }), false);
});

test("retry must preserve the original terminal timestamp", async () => {
  let lifecycleReads = 0;
  const result = await runAS25("P4-8", async (url, _request, response) => {
    if (url.pathname !== "/grant-lifecycle") {
      return;
    }
    lifecycleReads += 1;
    // Read 4 follows the retry (reads 2 and 3 follow the unauthenticated probe and the restart).
    if (lifecycleReads !== 4) {
      return;
    }
    const body = object(await response.json());
    const grants = Array.isArray(body.grants) ? [...body.grants] : [];
    const first = object(grants[0]);
    const ended = Date.parse(String(first.ended_at));
    return new Response(
      JSON.stringify({ ...body, grants: [{ ...first, ended_at: new Date(ended + 60_000).toISOString() }] }),
      {
        status: response.status,
        headers: response.headers,
      }
    );
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("an unavailable retry reply remains not verified after durable lifecycle state was observed", async () => {
  const result = await runAS25("P4-8", async (url, request, response) => {
    if (url.pathname !== "/revoke") {
      return;
    }
    const form = new URLSearchParams(await request.clone().text());
    if (form.get("pdpp_disposition") !== "delete") {
      return;
    }
    return new Response(JSON.stringify({ error: "temporarily_unavailable" }), {
      status: 503,
      headers: response.headers,
    });
  });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.doesNotMatch(JSON.stringify(result), SUITE_HARNESS_ERROR);
});

test("matching incomplete authorization details do not pass as a frozen Core grant", async () => {
  const result = await runWithFetchRewrite(
    "AS-32/token-family-refresh-returns-frozen-grant",
    async (url, request, response) => {
      if (url.pathname !== "/token") {
        return;
      }
      const form = new URLSearchParams(await request.clone().text());
      if (!(["authorization_code", "refresh_token"] as const).includes(form.get("grant_type") as never)) {
        return;
      }
      const body = object(await response.json());
      if (!Array.isArray(body.authorization_details)) {
        return;
      }
      const grant = object(object(body.authorization_details[0]).grant);
      const incomplete = [{ grant: { grant_id: grant.grant_id } }];
      return new Response(JSON.stringify({ ...body, authorization_details: incomplete }), {
        status: response.status,
        headers: response.headers,
      });
    }
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("AS-32 stays unverified when refreshed-token introspection omits authorization_details", async () => {
  const result = await runWithTokenFamily("AS-32/token-family-refresh-returns-frozen-grant", (family) => {
    const { introspect } = family;
    return {
      ...family,
      introspect: async (token) => {
        const body = object(await introspect(token));
        const { authorization_details: _details, ...withoutDetails } = body;
        return withoutDetails;
      },
    };
  });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("continuous refresh must rotate its token", async () => {
  let initialContinuousRefresh: string | undefined;
  let authorizationExchanges = 0;
  const result = await runAS20(async (url, request, response) => {
    if (url.pathname !== "/token") {
      return;
    }
    const form = new URLSearchParams(await request.clone().text());
    const grantType = form.get("grant_type");
    if (grantType === "authorization_code") {
      authorizationExchanges += 1;
      if (authorizationExchanges === 2) {
        const body = object(await response.json());
        initialContinuousRefresh = typeof body.refresh_token === "string" ? body.refresh_token : undefined;
      }
    }
    if (grantType === "refresh_token" && initialContinuousRefresh) {
      const body = object(await response.json());
      return new Response(JSON.stringify({ ...body, refresh_token: initialContinuousRefresh }), {
        status: response.status,
        headers: response.headers,
      });
    }
    return;
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("invalid access_mode does not pass as a complete authorization grant", async () => {
  const result = await runWithFetchRewrite(
    "AS-32/token-family-refresh-returns-frozen-grant",
    async (url, request, response) => {
      if (url.pathname !== "/token" && url.pathname !== "/introspect") {
        return;
      }
      if (url.pathname === "/token") {
        const form = new URLSearchParams(await request.clone().text());
        if (form.get("grant_type") !== "authorization_code" && form.get("grant_type") !== "refresh_token") {
          return;
        }
      }
      const body = object(await response.json());
      const details = Array.isArray(body.authorization_details) ? [...body.authorization_details] : [];
      const detail = object(details[0]);
      details[0] = { ...detail, grant: { ...object(detail.grant), access_mode: "invalid-mode" } };
      return new Response(JSON.stringify({ ...body, authorization_details: details }), {
        status: response.status,
        headers: response.headers,
      });
    }
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("required_fields order does not change the frozen grant facts", async () => {
  let expected: unknown;
  const result = await runWithFetchRewrite(
    "AS-32/token-family-refresh-returns-frozen-grant",
    async (url, request, response) => {
      if (url.pathname === "/token") {
        const form = new URLSearchParams(await request.clone().text());
        const grantType = form.get("grant_type");
        if (grantType === "authorization_code" || grantType === "refresh_token") {
          const body = object(await response.json());
          const details = Array.isArray(body.authorization_details) ? [...body.authorization_details] : [];
          const detail = object(details[0]);
          const grant = object(detail.grant);
          const streams = Array.isArray(grant.streams) ? [...grant.streams] : [];
          const stream = object(streams[0]);
          const required = Array.isArray(stream.fields) ? [...stream.fields] : [];
          streams[0] = {
            ...stream,
            required_fields: grantType === "refresh_token" ? [...required].reverse() : required,
          };
          details[0] = { ...detail, grant: { ...grant, streams } };
          const rewritten = { ...body, authorization_details: details };
          if (grantType === "authorization_code") {
            expected = details;
          }
          return new Response(JSON.stringify(rewritten), { status: response.status, headers: response.headers });
        }
      }
      if (url.pathname === "/introspect" && expected) {
        const body = object(await response.json());
        return new Response(JSON.stringify({ ...body, authorization_details: expected }), {
          status: response.status,
          headers: response.headers,
        });
      }
      return;
    },
    (family) => {
      const { introspect } = family;
      return {
        ...family,
        introspect: async (token) => {
          const body = object(await introspect(token));
          return expected ? { ...body, authorization_details: expected } : body;
        },
      };
    }
  );
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("single-use expiry in expires_in is enough when introspection has no exp", async () => {
  let advances = 0;
  const result = await runWithTokenFamily("AS-10/token-family-first-single-use-window", (family) => {
    const { introspect, controls } = family;
    return {
      ...family,
      introspect: async (token) => {
        const answer = object(await introspect(token));
        const { exp: _exp, ...withoutExp } = answer;
        return withoutExp;
      },
      controls: {
        ...controls,
        advanceTo: async (at) => {
          advances += 1;
          await controls?.advanceTo?.(at);
        },
      },
    };
  });
  assert.equal(advances, 1);
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

// Core 1484: a continuous token with no expiration is a SHOULD failure. Both decoded expiry sources absent is that case.
test("a continuous token whose responses omit both expiry sources fails AS-35", async () => {
  const result = await runWithFetchRewrite(
    "AS-35/token-family-continuous-token-finite-expiration",
    async (url, request, response) => {
      if (url.pathname === "/token") {
        const form = new URLSearchParams(await request.clone().text());
        if (form.get("grant_type") === "authorization_code" || form.get("grant_type") === "refresh_token") {
          const body = object(await response.json());
          const { expires_in: _expiresIn, ...withoutExpiry } = body;
          return new Response(JSON.stringify(withoutExpiry), { status: response.status, headers: response.headers });
        }
      }
      if (url.pathname === "/introspect") {
        const body = object(await response.json());
        const { exp: _exp, ...withoutExpiry } = body;
        return new Response(JSON.stringify(withoutExpiry), { status: response.status, headers: response.headers });
      }
      return;
    },
    (family) => {
      const { introspect } = family;
      return {
        ...family,
        introspect: async (token) => {
          const body = object(await introspect(token));
          const { exp: _exp, ...withoutExp } = body;
          return withoutExp;
        },
      };
    }
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a rate-limited retired-token disposition write is not a conformance failure", async () => {
  const result = await runWithFetchRewrite(
    "AS-39/token-family-retired-public-query-only",
    async (url, request, response) => {
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      const form = new URLSearchParams(await request.clone().text());
      if (!form.has("pdpp_disposition")) {
        return;
      }
      return new Response("", { status: 429, headers: response.headers });
    }
  );
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("an authentication refusal that applies delete fails the held-data check", async () => {
  const result = await runWithFetchRewrite(
    "AS-39/token-family-retired-public-query-only",
    async (url, request, response, family) => {
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      const form = new URLSearchParams(await request.clone().text());
      if (!form.has("pdpp_disposition")) {
        return;
      }
      const grantId = form.get("grant_id");
      assert.ok(grantId);
      await family.controls?.endGrant?.(grantId, "delete");
      return new Response(
        JSON.stringify({ grants: [{ grant_id: grantId, error: "current_authentication_required" }] }),
        {
          status: 200,
          headers: response.headers,
        }
      );
    }
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("an unavailable first post-erasure query is not a failure", async () => {
  let queries = 0;
  const result = await runWithFetchRewrite(
    "AS-40/token-family-acknowledged-erasure-blocks-positive-assessment",
    (url, _request, response) => {
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      queries += 1;
      if (queries !== 2) {
        return;
      }
      return new Response(JSON.stringify({ error: "temporarily_unavailable" }), {
        status: 503,
        headers: response.headers,
      });
    }
  );
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("a decoded positive held-data assessment after erasure fails", async () => {
  let queries = 0;
  const result = await runWithFetchRewrite(
    "AS-40/token-family-acknowledged-erasure-blocks-positive-assessment",
    async (url, _request, response) => {
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      queries += 1;
      if (queries !== 2) {
        return;
      }
      const body = object(await response.json());
      const grants = Array.isArray(body.grants) ? [...body.grants] : [];
      const first = object(grants[0]);
      return new Response(JSON.stringify({ ...body, grants: [{ ...first, held_data: "permitted" }] }), {
        status: response.status,
        headers: response.headers,
      });
    }
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("an empty ordinary-read refusal does not decide the recovery case", async () => {
  const result = await runWithTokenFamily("AS-47/token-family-recovery-is-lifecycle-only", (family) => ({
    ...family,
    read: async () =>
      new Response(null, {
        status: 401,
        headers: { "WWW-Authenticate": 'Bearer error="invalid_token"', "PDPP-Version": "0.1" },
      }),
  }));
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("a recovery refresh credential remains a failure when introspection is unavailable", async () => {
  const result = await runWithFetchRewrite(
    "AS-47/token-family-recovery-is-lifecycle-only",
    async (url, request, response) => {
      if (url.pathname !== "/token") {
        return;
      }
      const form = new URLSearchParams(await request.clone().text());
      if (form.get("grant_type") !== "authorization_code") {
        return;
      }
      const body = object(await response.json());
      const detail = object((Array.isArray(body.authorization_details) ? body.authorization_details : [])[0]);
      if (detail.type !== "https://pdpp.dev/grant-lifecycle") {
        return;
      }
      return new Response(JSON.stringify({ ...body, refresh_token: "fake-recovery-refresh" }), {
        status: response.status,
        headers: response.headers,
      });
    },
    (family) => ({
      ...family,
      introspect: () => {
        throw new Error("introspection unavailable");
      },
    })
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("an unavailable late lifecycle query leaves retention unverified", async () => {
  let queries = 0;
  const result = await runWithFetchRewrite(
    "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed",
    (url, _request, response) => {
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      queries += 1;
      if (queries !== 2) {
        return;
      }
      return new Response(JSON.stringify({ error: "temporarily_unavailable" }), {
        status: 503,
        headers: response.headers,
      });
    }
  );
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("equivalent RFC 3339 offsets preserve the ended instant", async () => {
  let queries = 0;
  const result = await runWithFetchRewrite(
    "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed",
    async (url, _request, response) => {
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      queries += 1;
      if (queries !== 2) {
        return;
      }
      const body = object(await response.json());
      const grants = Array.isArray(body.grants) ? [...body.grants] : [];
      const first = object(grants[0]);
      const equivalentOffset = new Date(Date.parse(String(first.ended_at)) - 5 * 60 * 60 * 1000)
        .toISOString()
        .replace("Z", "-05:00");
      return new Response(JSON.stringify({ ...body, grants: [{ ...first, ended_at: equivalentOffset }] }), {
        status: response.status,
        headers: response.headers,
      });
    },
    (family) => family,
    true
  );
  assert.ok(Array.isArray(result));
  assert.ok(
    result.every(({ outcome }) => outcome === "pass"),
    JSON.stringify(result)
  );
});

test("a Digest-only challenge fails after a decoded working control", async () => {
  let reads = 0;
  const result = await runWithTokenFamily("RS-19/token-family-rejects-unknown-bearer", (family) => {
    const { read } = family;
    return {
      ...family,
      read: async (token) => {
        reads += 1;
        if (reads === 1) {
          return await read(token);
        }
        return new Response(JSON.stringify({ error: { code: "authentication_error" } }), {
          status: 401,
          headers: {
            "Content-Type": "application/json",
            "PDPP-Version": "0.1",
            "WWW-Authenticate": 'Digest realm="Bearer", error="invalid_token"',
          },
        });
      },
    };
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("an empty versioned 200 control does not certify the unknown-token probe", async () => {
  let reads = 0;
  const result = await runWithTokenFamily("RS-19/token-family-rejects-unknown-bearer", (family) => {
    const { read } = family;
    return {
      ...family,
      read: async (token) => {
        reads += 1;
        return reads === 1
          ? new Response(null, { status: 200, headers: { "PDPP-Version": "0.1" } })
          : await read(token);
      },
    };
  });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("a server error on the unknown-token read leaves the case not verified", async () => {
  let reads = 0;
  const result = await runWithTokenFamily("RS-19/token-family-rejects-unknown-bearer", (family) => {
    const { read } = family;
    return {
      ...family,
      read: async (token) => {
        reads += 1;
        return reads === 1
          ? await read(token)
          : new Response(JSON.stringify({ error: "temporarily_unavailable" }), { status: 503 });
      },
    };
  });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("a server error on the refresh path of an ended grant is not a refusal", async () => {
  for (const caseId of [
    "AS-44c/token-family-owner-ending-yields-no-token",
    "AS-44c/token-family-expiry-yields-no-token",
  ]) {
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

test("an empty successful refresh reply is not a decoded refusal", async () => {
  const result = await runWithTokenEndpoint(
    "AS-44c/token-family-owner-ending-yields-no-token",
    refreshRefusal(200, {})
  );
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("an echoed credential in an ended refresh error never reaches the case result", async () => {
  const echoedCredential = "fake-ended-refresh-secret";
  const result = await runWithTokenEndpoint(
    "AS-44c/token-family-owner-ending-yields-no-token",
    refreshRefusal(503, { error: echoedCredential })
  );
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes(echoedCredential), serialized);
  assert.match(serialized, UNEXPECTED_503);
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
        delete detail.grant.expires_at;
      }
    }
    return new Response(JSON.stringify(body), { status: response.status, headers: response.headers });
  };
  try {
    const result = await runCaseResult(testCase, { families: { tokens: peer.tokenLifecycle } });
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
    assert.match(result.outcome === "not-verified" ? result.missingInput : "", GRANT_EXPIRY);
  } finally {
    globalThis.fetch = realFetch;
    await peer.close();
  }
});

test("an introspection expiry that is not later than issuance does not show a finite expiry", async () => {
  const expiryCaseId = "AS-35/token-family-continuous-token-finite-expiration";
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === expiryCaseId);
  assert.ok(testCase, expiryCaseId);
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
    delete body.expires_in;
    return new Response(JSON.stringify(body), { status: response.status, headers: response.headers });
  };
  try {
    const { introspect } = peer.tokenLifecycle;
    const past = {
      ...peer.tokenLifecycle,
      introspect: async (token: string) => ({ ...((await introspect(token)) as object), exp: 1 }),
    };
    const results = await runLegacyFamilyAssertions(testCase, { families: { tokens: past } });
    const byRecord = (id: string) => results.find(({ caseId }) => caseId === `${expiryCaseId}@${id}`);
    assert.equal(byRecord("AS-35")?.outcome, "fail", JSON.stringify(results));
    // Core 2736: an expires_in the persisted expiration contradicts also fails the stated-lifetime MUST.
    assert.equal(byRecord("S10-token-security-7")?.outcome, "fail", JSON.stringify(results));
    assert.equal(byRecord("S10-token-security-9")?.outcome, "fail", JSON.stringify(results));
  } finally {
    globalThis.fetch = realFetch;
    await peer.close();
  }
});

// AS-10: after the one read window, the AS rejects access-token issuance against the consumed grant.
// The case redeems the same authorization code a second time and judges what the AS decides.
const SINGLE_USE_CASE = "AS-10/token-family-first-single-use-window";

const JSON_HEADERS = { "content-type": "application/json" };

async function runSingleUseWithRedemptions(
  onRepeat: (first: Response) => Response,
  onFresh?: (response: Response) => Response
) {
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
    return first.size > 1 && onFresh ? onFresh(response) : response;
  };
  try {
    return await runCaseResult(testCase, { families: { tokens: peer.tokenLifecycle } });
  } finally {
    globalThis.fetch = realFetch;
    await peer.close();
  }
}

test("AS-10 fails an AS that issues a second access token against the consumed single-use grant", async () => {
  const result = await runSingleUseWithRedemptions((earlier) => earlier);
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("AS-10 does not fail a plain invalid_grant replay refusal that carries no grant id", async () => {
  const result = await runSingleUseWithRedemptions(
    () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: JSON_HEADERS })
  );
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("AS-10 leaves the issuance part unresolved when the fresh contrast code is refused too", async () => {
  const result = await runSingleUseWithRedemptions(
    () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: JSON_HEADERS }),
    () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: JSON_HEADERS })
  );
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  const missing = result.outcome === "not-verified" ? result.missingInput : "";
  assert.match(missing, /fresh grant/iu, missing);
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
    const result = await runCaseResult(testCase, { families: { tokens: uncertainRead } });
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  } finally {
    await peer.close();
  }
});

test("a credited token assertion needs its decisive response, not prior issuance or an unknown object", () => {
  const capture = new TokenFamilyCapture();
  const verdict = {
    outcome: "pass",
    evidence: [{ source: "Token introspection", observation: "The later token status was checked." }],
  } as const;
  capture.response("POST token endpoint (authorization code)", {
    status: 200,
    headers: new Headers(),
    json: { access_token: "synthetic-credential" },
  });
  capture.introspection({ active: true });
  capture.introspection({ unrelated: true });
  assert.equal(capture.attach(verdict, "case", ["Token introspection"]).outcome, "not-run");
  capture.introspection({ active: false });
  assert.equal(capture.attach(verdict, "case", ["Token introspection"]).outcome, "pass");
});
