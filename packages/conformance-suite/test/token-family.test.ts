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
import { familyPlanItems, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import type { AssertionResult, SignedStatement } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const UNEXPECTED_503 = /HTTP 503/u;
const GRANT_EXPIRY = /grant expiry/u;
const now = Date.parse("2026-12-01T00:00:00Z");
const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const subject = { id: "Core client peer", version: "0.1", limits: [TOKEN_LIFECYCLE_MEMORY_LIMIT] };
const plan = TOKEN_LIFECYCLE_CASES.flatMap(familyPlanItems);

const CONFIDENTIAL = new Set(["AS-25", "AS-44i", "7-1739-0", "D3-2", "7-1720-0"]);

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

/** One case's result. A case that decides its records one by one reports its first record here. */
async function runCaseResult(
  testCase: FamilyCase<"tokens">,
  adapter: Parameters<typeof runFamilyCase>[1]
): Promise<AssertionResult> {
  if (testCase.verdict !== "per-record") {
    return await runFamilyCase(testCase, adapter);
  }
  const results = await runFamilyAssertions(testCase, adapter);
  const first = `${testCase.caseId}@${testCase.requirements[0]?.id}`;
  const result = results.find(({ caseId }) => caseId === first);
  assert.ok(result, first);
  return result;
}

// A case is cited by a fault when it names the fault or a record the fault is named to fail.
// A table entry names a record id or, for a record shared by two cases, one case id.
const namedFor = (fault: string) => FAULT_FAILS[fault as TokenLifecycleFault];
const cites = (testCase: FamilyCase<"tokens">, fault: string) =>
  testCase.requirements.some(({ id }) => id === fault || (namedFor(fault)?.includes(id) ?? false)) ||
  (namedFor(fault)?.includes(testCase.caseId) ?? false);

function expectedCleanOutcome(caseId: string): string {
  if (NOT_APPLICABLE_IN_CLEAN_RUN.includes(caseId)) {
    return "not-applicable";
  }
  return unverifiedInCleanRun(caseId) ? "not-verified" : "pass";
}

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
    const expected = expectedCleanOutcome(result.caseId);
    assert.equal(result.outcome, expected, JSON.stringify(result));
  }
  assert.equal(clean.filter(({ outcome }) => outcome === "not-applicable").length, 3);
  assert.equal(clean.filter(({ outcome }) => outcome === "pass").length, 36);
  assert.equal(clean.filter(({ outcome }) => outcome === "not-verified").length, 15);
  for (const result of clean) {
    if (result.outcome === "pass") {
      assert.ok(
        result.evidence.some(({ observation }) => observation.includes("Decoded object reply")),
        result.caseId
      );
    }
  }
  const report = buildAssessmentReport({ subject, plan, results: clean });
  assert.equal(report.exitCode, 2);
  assert.equal(report.required.length + report.should.length, plan.length);
  assert.ok(report.should.some(({ requirement }) => requirement.id === "AS-35"));
  assert.deepEqual(report.subject.limits, [TOKEN_LIFECYCLE_MEMORY_LIMIT]);
});

/** Cases whose every assertion is Not verified in a clean run, by design. */
const UNVERIFIED_PREFIXES = ["AS-9/", "AS-39/"] as const;
/** The AS-10 record stays Not verified on a clean run; its sibling 8.L2000a is observed and passes. */
const UNVERIFIED_RECORDS = ["AS-10/token-family-first-single-use-window@AS-10"] as const;
/** Assertions a case leaves Not verified by a reasoned judgement: the stand-in cannot show the duty it names. */
const UNJUDGED_BY_DESIGN = [
  "S10-token-security-12/token-family-code-replay-refused@AS-19a",
  "S10-token-security-12/token-family-code-replay-refused@S10-token-security-11",
  "AS-20/token-family-no-single-use-refresh-token@S10-token-security-14",
  "AS-20/token-family-no-single-use-refresh-token@S10-token-security-20",
  "AS-20/token-family-no-single-use-refresh-token@S10-token-security-21a",
  "AS-20/token-family-no-single-use-refresh-token@S10-token-security-21b",
  "AS-35/token-family-continuous-token-finite-expiration@8.L2000b",
  "AS-10/token-family-first-single-use-window@7.L1483-1",
  "8.L1995a/token-family-introspection-response-members@8.L2002a",
  "8.L1995a/token-family-introspection-response-members@8.L2002b",
  "8.L1995a/token-family-introspection-response-members@8.L2006a",
  "8.L1995a/token-family-introspection-response-members@AS-18a",
];
/** Assertions whose Core condition is absent on a clean run: the token has an expiration, so the no-expiration duty is not triggered. */
const NOT_APPLICABLE_IN_CLEAN_RUN = [
  "AS-35/token-family-continuous-token-finite-expiration@S10-token-security-8",
  "AS-35/token-family-continuous-token-finite-expiration@S10-token-security-9",
  "8.L1995a/token-family-introspection-response-members@S10-token-security-3",
];
const unverifiedInCleanRun = (caseId: string) =>
  [...UNVERIFIED_PREFIXES].some((prefix) => caseId.startsWith(prefix)) ||
  UNVERIFIED_RECORDS.includes(caseId as (typeof UNVERIFIED_RECORDS)[number]) ||
  UNJUDGED_BY_DESIGN.includes(caseId);

/** The records a seeded fault fails, where the case records more than the one the fault is named for. */
const FAULT_FAILS: Partial<Record<TokenLifecycleFault, readonly string[]>> = {
  "AS-20": ["AS-20", "S10-token-security-18"],
  "S10-token-security-12": ["AS-19b", "S10-token-security-12", "S10-token-security-12-mn"],
  "S10-token-security-10": ["S10-token-security-10"],
  "7-1714-3": ["7-1714-3", "D5-2", "7-1808-11"],
  "7-1731-0": ["7-1731-0", "7-1731-3"],
  "D3-3": ["D3-3"],
  "7-1720-0": ["7-1720-0"],
  "7-1720-1": ["7-1720-1"],
  "7-1739-0": ["7-1739-0"],
  "7-1739-1": ["7-1739-1"],
  "D3-1": ["D3-1"],
  "7-1717-0": ["7-1717-0"],
  "D3-2": ["D3-2"],
  "7-1748-6": ["7-1748-6"],
};

/**
 * Cases outside a fault's own record set whose oracle truly judges the same fact, so the fault must fail them too.
 * Each is a single-record case; the stand-in change is a real violation of that case's own record.
 */
const OVERLAPS: Partial<Record<TokenLifecycleFault, readonly string[]>> = {
  "7-1714-3": ["AS-39"], // A retired token that writes is also a retired public query that changed disposition.
  "7-1731-0": ["AS-25"], // A later attempt that moves the first ending also changes the retired refresh disposition.
  "D3-3": ["AS-47"], // Data-access detail in the recovery response is a lifecycle-only scope failure.
  "S10-token-security-6": ["AS-35", "AS-35b", "7-1484-4", "7-1484-4b", "S10-token-security-6"],
  // Without an expiration a continuous token is a SHOULD fail (Core 1484). The refresh-issued token is the S10-token-security-6 record.
  "AS-35": ["AS-35", "AS-35b", "7-1484-4", "7-1484-4b", "S10-token-security-6"],
  "AS-10": ["8.L2000a"],
  "AS-9": ["AS-9", "8.L1999a", "8.L2028a"],
  "8.L1995a": ["8.L1995a"],
  // A missing or wrong member also fails the binding case (AS-9) and, for the authorization details, the refresh result (AS-32).
  "8.L1996a": ["8.L1996a", "AS-9"],
  "8.L1998a": ["8.L1998a", "AS-9"],
  "8.L2001a": ["8.L2001a", "AS-9", "AS-32"],
  "8.L2028a": ["8.L2028a", "AS-9", "AS-32"],
  "AS-18b": ["AS-18b"],
  // Introspection that reports a revoked self-contained token active breaks every case that revokes and then introspects.
  "S10-token-security-3": [
    "AS-8",
    "S10-revocation-20",
    "AS-10",
    "AS-20",
    "S10-token-security-6",
    "S10-token-security-13",
    "S10-token-security-16",
    "S10-token-security-17",
    "AS-44c/token-family-expiry-yields-no-token",
    "S10-token-security-3",
  ],
  "S10-token-security-7": ["S10-token-security-7"],
  "S10-token-security-8": ["S10-token-security-8"],
  "S10-token-security-9": [
    "AS-35",
    "AS-35b",
    "7-1484-4",
    "7-1484-4b",
    "S10-token-security-6",
    "S10-token-security-7",
    "S10-token-security-9",
  ],
  "S10-token-security-13": ["AS-20", "S10-token-security-13"],
  "S10-token-security-15": ["S10-token-security-15"],
  "S10-token-security-16": [
    "AS-20",
    "S10-token-security-6",
    "S10-token-security-13",
    "S10-token-security-16",
    "S10-token-security-17",
  ],
  "S10-token-security-17": [
    "AS-20",
    "S10-token-security-6",
    "S10-token-security-13",
    "S10-token-security-16",
    "S10-token-security-17",
  ],
};

for (const fault of TOKEN_LIFECYCLE_FAULTS) {
  test(`the ${fault} fault fails only its own token or lifecycle cases`, async () => {
    const results = (await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase, fault)))).flat();
    const report = buildAssessmentReport({ subject, plan, results });
    const failures = [...report.required, ...report.should].filter(({ outcome }) => outcome === "fail");
    const named = namedFor(fault);
    const overlaps = OVERLAPS[fault] ?? [];
    assert.deepEqual(
      failures.map(({ caseId }) => caseId).sort((a, b) => a.localeCompare(b)),
      TOKEN_LIFECYCLE_CASES.filter(
        (testCase) => cites(testCase, fault) || overlaps.includes(testCase.requirements[0].id)
      )
        .flatMap((testCase) =>
          familyPlanItems(testCase).filter(
            ({ requirement }) =>
              overlaps.includes(testCase.requirements[0].id) ||
              (named
                ? named.includes(requirement.id) || named.includes(testCase.caseId)
                : !((fault === "AS-44i" && requirement.id === "7.23-34") || fault === "AS-10" || fault === "AS-35"))
          )
        )
        .map(({ caseId }) => caseId)
        .sort((a, b) => a.localeCompare(b)),
      JSON.stringify(results)
    );
    for (const result of results) {
      assert.ok(
        result.outcome === "pass" ||
          result.outcome === "fail" ||
          (([...UNVERIFIED_PREFIXES, "AS-35/", "AS-20/"].some((prefix) => result.caseId.startsWith(prefix)) ||
            UNVERIFIED_RECORDS.includes(result.caseId as (typeof UNVERIFIED_RECORDS)[number])) &&
            result.outcome === "not-verified") ||
          // Without a boolean active member, every case that starts from an active token is not verified, with its missing input named.
          (fault === "8.L1995a" && result.outcome === "not-verified") ||
          (UNJUDGED_BY_DESIGN.includes(result.caseId) && result.outcome === "not-verified") ||
          (NOT_APPLICABLE_IN_CLEAN_RUN.includes(result.caseId) && result.outcome === "not-applicable"),
        JSON.stringify(result)
      );
    }
    assert.equal(report.exitCode, 1);
  });
}

test("an omitted family adapter yields a named unverified assertion", async () => {
  const [testCase] = TOKEN_LIFECYCLE_CASES;
  assert.ok(testCase);
  const result = await runCaseResult(testCase, {});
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
  const malformed = buildAssessmentReport({ subject, plan: [item], results: [legacy as unknown as AssertionResult] });
  assert.equal(malformed.exitCode, 2);
  assert.deepEqual(malformed.required[0], {
    ...item,
    outcome: "not-verified",
    missingInput: `Recognized assertion outcome for ${item.caseId}`,
    cause: "suite",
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
    outcome: "not-verified",
    missingInput: `Evidence for the planned Core condition of ${item.caseId}`,
    cause: "suite",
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

/** Runs one case against the clean peer while `answer` may replace the reply to a token-endpoint request. */
async function runWithTokenEndpoint(caseId: string, answer: (form: URLSearchParams) => Response | undefined) {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const registration =
    caseId === "AS-25/token-family-retired-refresh-disposition-after-interruption" ||
    caseId === "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed"
      ? { clientId: "fixture-client", clientSecret: "synthetic + secret" }
      : undefined;
  const peer = await startClientFixture(undefined, registration, undefined, undefined, { clock: () => now });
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
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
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
): Promise<AssertionResult>;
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
  const peer = await startClientFixture(undefined, registration, undefined, undefined, { clock: () => now });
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
async function runAS20(rewrite: FetchRewrite): Promise<AssertionResult> {
  const caseId = "AS-20/token-family-no-single-use-refresh-token";
  const results = await runWithFetchRewrite(caseId, rewrite, (family) => family, true);
  const result = results.find((candidate) => candidate.caseId === `${caseId}@AS-20`);
  assert.ok(result);
  return result;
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
  const result = results.find(({ caseId }) => caseId === `${testCase.caseId}@AS-8`);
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
    assert.equal(captures.length, result.caseId.endsWith("7.23-34") ? 1 : 2, JSON.stringify(result));
  }
});

test("an undecodable lifecycle HTTP response does not decide a lifecycle refusal", async () => {
  let queries = 0;
  const result = await runWithFetchRewrite(
    "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed",
    (url) => {
      if (url.pathname === "/grant-lifecycle") {
        queries += 1;
        if (queries === 2) {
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
    assert.equal(record.outcome, "not-verified", JSON.stringify(record));
    assert.equal(record.missingInput.includes("decoded late terminal answer"), true, JSON.stringify(record));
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

test("a second code redemption for a different grant does not fail the single-use rule", async () => {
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
  assert.equal(redemptions, 2);
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("an unbound invalid_grant replay does not earn AS-10 credit", async () => {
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
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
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
  const result = await runWithFetchRewrite(
    "AS-25/token-family-retired-refresh-disposition-after-interruption",
    async (url, _request, response) => {
      if (url.pathname === "/grant-lifecycle") {
        lifecycleReads += 1;
        if (lifecycleReads === 2) {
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
        if (revocations > 1) {
          throw new Error("retry transport failed");
        }
      }
      return;
    }
  );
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
      if (lifecycleReads === 2) {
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
      if (lifecycleReads === 3) {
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
      if (queries !== 2) {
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

test("retry must preserve the original terminal timestamp", async () => {
  let lifecycleReads = 0;
  const result = await runWithFetchRewrite(
    "AS-25/token-family-retired-refresh-disposition-after-interruption",
    async (url, _request, response) => {
      if (url.pathname !== "/grant-lifecycle") {
        return;
      }
      lifecycleReads += 1;
      if (lifecycleReads !== 3) {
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
    }
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("an unavailable retry reply remains not verified after durable lifecycle state was observed", async () => {
  const result = await runWithFetchRewrite(
    "AS-25/token-family-retired-refresh-disposition-after-interruption",
    async (url, request, response) => {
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
    }
  );
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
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
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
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
        // biome-ignore lint/performance/noDelete: The record must lack the member, not carry an undefined one.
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
    const results = await runFamilyAssertions(testCase, { families: { tokens: past } });
    const result = results.find(({ caseId: resultCaseId }) => resultCaseId === `${expiryCaseId}@AS-35`);
    assert.equal(result?.outcome, "fail", JSON.stringify(results));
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
  assert.equal(capture.attach(verdict, "case", ["Token introspection"]).outcome, "not-verified");
  capture.introspection({ active: false });
  assert.equal(capture.attach(verdict, "case", ["Token introspection"]).outcome, "pass");
});
