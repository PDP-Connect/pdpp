// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A server that keeps source-declaration acceptance as private owner state must defer every check that needs the
// declaration to the owner's review (Core 1214, 1220, 1222, 2543). The suite reads that deferral as the server doing its
// duty, and fails only a client-visible declaration-dependent error, or a review that approves what the declaration cannot
// support. Without a statement of whose state the acceptance is, the dependent records are Not verified, never Fail.
//
// - Family path: AS-27b (typed time bounds), AS-2a (public capabilities), 5.3-7 (unsupported selection parameter).
// - Legacy path: the AS-53 minimum cases, one verdict per record from the variants that decide it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { PER_RECORD_LEGACY_CASES } from "../src/tests/case-judgements.ts";
import { SELECTION_REQUEST_SHAPE_CASES } from "../src/tests/selection-request-shape.ts";

type StandInOptions = NonNullable<Parameters<typeof createAuthorizationStandIn>[1]>;

const TYPED = "AS-27b/authorization-family-typed-time-bounds";
const CAPABILITIES = "AS-2a/authorization-family-public-capabilities";
const UNSUPPORTED = "5.3-7/authorization-family-unsupported-selection-parameter";
const TIME_RECORDS = ["AS-27b", "6.11-16", "6.11-17", "6.R1202-1", "6.11-14"] as const;
const OWNER = { declarationAcceptance: "owner" } as const satisfies StandInOptions;
const CLIENT_VISIBLE = /client-visible/u;
const ACCESS_DENIED = /access_denied/u;
const DECLARATION = /declaration/u;
const REVIEW = /review/u;
const GRAMMAR_ONLY = '"time_range":{}';

const caseNamed = (caseId: string) => {
  const found = AUTHORIZATION_CASES.find((testCase) => testCase.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};

function family(options: StandInOptions = {}): AuthorizationFamily {
  return createAuthorizationStandIn(undefined, { supportsProcessingPermission: false, ...options });
}

async function recordsOf(
  caseId: string,
  target: AuthorizationFamily
): Promise<Record<string, AssertionResult | undefined>> {
  const testCase = caseNamed(caseId);
  const results = await runFamilyAssertions(testCase, { families: { authorization: target } });
  // A case that judges one record keys its result by case id; a case that judges several, by `<case id>@<record id>`.
  const only = testCase.requirements.length === 1 ? testCase.requirements[0]?.id : undefined;
  return Object.fromEntries(
    results.map((result) => [only ?? result.caseId.split("@").at(-1) ?? result.caseId, result])
  );
}

const outcomes = (results: Record<string, AssertionResult | undefined>, ids: readonly string[]) =>
  Object.fromEntries(ids.map((id) => [id, results[id]?.outcome ?? "absent"]));
const same = (ids: readonly string[], outcome: string) => Object.fromEntries(ids.map((id) => [id, outcome]));
const reason = (result: AssertionResult | undefined) => JSON.stringify(result);

/** The same target with the stated declaration acceptance removed. */
function withoutAcceptance(target: AuthorizationFamily): AuthorizationFamily {
  const { declarationAcceptance: _stated, ...rest } = target as AuthorizationFamily & {
    declarationAcceptance?: unknown;
  };
  return rest as AuthorizationFamily;
}

/** The target, except that a pushed request whose authorization_details match `accepts` is accepted outright. */
function acceptingProbes(base: AuthorizationFamily, accepts: (details: string) => boolean): AuthorizationFamily {
  return {
    ...base,
    request: async (request: Request) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/par") {
        const details = String((await request.clone().formData()).get("authorization_details") ?? "");
        if (accepts(details)) {
          return Response.json({ request_uri: "urn:synthetic", expires_in: 60 }, { status: 201 });
        }
      }
      return base.request(request);
    },
  };
}

test("the stand-in states the acceptance it implements: public by default, per owner when asked", () => {
  assert.deepEqual(family().declarationAcceptance?.scope, "public");
  assert.deepEqual(family(OWNER).declarationAcceptance?.scope, "owner");
  assert.ok(family(OWNER).declarationAcceptance?.source);
});

test("the per-owner stand-in answers a declaration-dependent probe as it answers a valid control, and a public probe with 400", async () => {
  const target = family(OWNER);
  const parBody = (streams: unknown[]) =>
    new URLSearchParams({
      client_id: target.client.id,
      redirect_uri: target.client.redirectUri,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: "A".repeat(43),
      authorization_details: JSON.stringify([
        {
          type: "https://pdpp.dev/data-access",
          source: { id: SELECTION_FIXTURE.source },
          purpose_code: "https://pdpp.dev/purpose/personalization",
          access_mode: "single_use",
          streams,
        },
      ]),
    });
  const par = (streams: unknown[]) =>
    target.request(new Request(new URL("/par", target.metadataUrl), { method: "POST", body: parBody(streams) }));
  const valid = { name: SELECTION_FIXTURE.stream, fields: [SELECTION_FIXTURE.minimum] };
  assert.equal((await par([valid])).status, 201);
  assert.equal((await par([{ ...valid, fields: ["undeclared"] }])).status, 201);
  assert.equal((await par([{ ...valid, time_range: {} }])).status, 400);
});

// --- Honest deferral passes ---------------------------------------------------------------------------------------

test("a server that defers declaration-dependent checks to owner review passes every time-bound record", async () => {
  const results = await recordsOf(TYPED, family(OWNER));
  assert.deepEqual(outcomes(results, TIME_RECORDS), same(TIME_RECORDS, "pass"), reason(results["6.11-14"]));
});

test("a server that defers the undeclared stream, field and preset to owner review passes AS-2a", async () => {
  const results = await recordsOf(CAPABILITIES, family(OWNER));
  assert.equal(results["AS-2a"]?.outcome, "pass", reason(results["AS-2a"]));
});

test("a server that defers the unsupported selection parameter to owner review passes 5.3-7", async () => {
  const results = await recordsOf(UNSUPPORTED, family(OWNER));
  assert.equal(results["5.3-7"]?.outcome, "pass", reason(results["5.3-7"]));
});

// --- A leak or an approval in review fails exactly the records the probe decides --------------------------------

const LEAKED = ["AS-27b", "6.11-17", "6.R1202-1", "6.11-14"] as const;

test("a client-visible declaration-dependent error fails the records those probes decide, and 6.11-16 stays passing", async () => {
  const results = await recordsOf(TYPED, family({ ...OWNER, acceptanceFault: "leaks-error" }));
  assert.deepEqual(outcomes(results, LEAKED), same(LEAKED, "fail"), reason(results["AS-27b"]));
  assert.equal(results["6.11-16"]?.outcome, "pass", reason(results["6.11-16"]));
  assert.match(reason(results["6.11-14"]), CLIENT_VISIBLE);
});

test("a review that approves what the declaration cannot support fails the same records", async () => {
  const results = await recordsOf(TYPED, family({ ...OWNER, acceptanceFault: "approves-in-review" }));
  assert.deepEqual(outcomes(results, LEAKED), same(LEAKED, "fail"), reason(results["AS-27b"]));
  assert.equal(results["6.11-16"]?.outcome, "pass", reason(results["6.11-16"]));
  assert.match(reason(results["6.11-14"]), ACCESS_DENIED);
});

test("AS-2a and 5.3-7 fail under a leak and under an approval in review", async () => {
  for (const acceptanceFault of ["leaks-error", "approves-in-review"] as const) {
    const options = { ...OWNER, acceptanceFault };
    // biome-ignore lint/performance/noAwaitInLoops: Each fault is its own run; the order does not matter.
    const [capabilities, unsupported] = await Promise.all([
      recordsOf(CAPABILITIES, family(options)),
      recordsOf(UNSUPPORTED, family(options)),
    ]);
    assert.equal(capabilities["AS-2a"]?.outcome, "fail", acceptanceFault);
    assert.equal(unsupported["5.3-7"]?.outcome, "fail", acceptanceFault);
  }
});

test("a public-grammar probe is still refused with 400 when acceptance is per owner", async () => {
  const results = await recordsOf(
    TYPED,
    acceptingProbes(family(OWNER), (details) => details.includes(GRAMMAR_ONLY))
  );
  assert.equal(results["6.11-16"]?.outcome, "fail", reason(results["6.11-16"]));
  assert.equal(results["6.11-17"]?.outcome, "fail", reason(results["6.11-17"]));
  assert.equal(results["6.R1202-1"]?.outcome, "pass", reason(results["6.R1202-1"]));
  assert.equal(results["6.11-14"]?.outcome, "pass", reason(results["6.11-14"]));
});

// --- Without the input, or the review, the dependent records are Not verified -----------------------------------

const DEPENDENT = ["AS-27b", "6.11-17", "6.R1202-1", "6.11-14"] as const;

test("with no statement of whose state the acceptance is, the dependent records are Not verified and name it", async () => {
  for (const base of [family(), family(OWNER), family({ ...OWNER, acceptanceFault: "leaks-error" })]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each target is its own run; the order does not matter.
    const results = await recordsOf(TYPED, withoutAcceptance(base));
    assert.deepEqual(outcomes(results, DEPENDENT), same(DEPENDENT, "not-verified"), reason(results["6.11-14"]));
    assert.match(reason(results["6.11-14"]), DECLARATION);
    assert.equal(results["6.11-16"]?.outcome, "pass", reason(results["6.11-16"]));
  }
  const capabilities = await recordsOf(CAPABILITIES, withoutAcceptance(family()));
  assert.equal(capabilities["AS-2a"]?.outcome, "not-verified", reason(capabilities["AS-2a"]));
});

test("a per-owner target with no owner review observation is Not verified, never Fail", async () => {
  const { review: _review, ...withoutReview } = family(OWNER);
  const results = await recordsOf(TYPED, withoutReview as AuthorizationFamily);
  assert.deepEqual(outcomes(results, DEPENDENT), same(DEPENDENT, "not-verified"), reason(results["6.11-14"]));
  assert.match(reason(results["6.11-14"]), REVIEW);
  assert.equal(results["6.11-16"]?.outcome, "pass", reason(results["6.11-16"]));
});

test("when acceptance is public the 400 expectation holds: a deferred probe fails", async () => {
  const results = await recordsOf(
    TYPED,
    family({ declarationAcceptance: "public", acceptanceFault: "approves-in-review" })
  );
  // The public stand-in refuses before review, so the fault never shows; the clean public run passes.
  assert.deepEqual(outcomes(results, TIME_RECORDS), same(TIME_RECORDS, "pass"));
  const accepting = await recordsOf(
    TYPED,
    acceptingProbes(family(), (details) => details.includes('"fixture_optional"') && details.includes("time_range"))
  );
  assert.equal(accepting["6.11-14"]?.outcome, "fail", reason(accepting["6.11-14"]));
});

// --- Legacy minimum cases: a verdict per record from the variants that decide it ----------------------------------

const FIELD_MINIMA = "AS-53/minimum-validates-field-members-and-ceiling";
const TIME_MINIMA = "AS-53/minimum-validates-time-window-and-capability";
const UNTIMED_MINIMA = "AS-53/minimum-time-window-requires-declared-time-field";

const legacyCase = (caseId: string) => {
  const found = SELECTION_REQUEST_SHAPE_CASES.find((testCase) => testCase.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};

type Behavior = "defers-and-refuses" | "leaks" | "approves-in-review" | "reaches-review";
const dependentVariant = (details: readonly unknown[]) => {
  const text = JSON.stringify(details);
  return text.includes("never_declared") || (text.includes("fixture_optional") && text.includes('"minimum"'));
};

/** A fixture whose first request is the valid control and whose invalid variants behave as stated. */
function legacyFixture(
  dependent: Behavior,
  options: { readonly acceptance?: "public" | "owner"; readonly publicVariant?: "refused" | "reaches-review" } = {}
): SelectionFixture {
  let first = true;
  const review = (decide: () => Promise<unknown>) => ({
    outcome: { status: 201, body: JSON.stringify({ request_uri: "urn:fixture" }) },
    choose: decide,
  });
  const refusal = { refusal: { outcome: { status: 400, errorCode: "access_denied", body: "{}" } } };
  const approval = {
    review: { shown: {}, approve: async () => ({ outcome: { status: 200, body: { authorization_details: [{}] } } }) },
  };
  return {
    ...(options.acceptance && { declarationAcceptance: { scope: options.acceptance, source: "fixture declaration" } }),
    submit: (details: readonly unknown[]) => {
      if (first) {
        first = false;
        return review(async () => null);
      }
      if (dependentVariant(details)) {
        if (dependent === "leaks") {
          return { outcome: { status: 400, errorCode: "invalid_authorization_details", body: "{}" } };
        }
        if (dependent === "reaches-review") {
          return review(async () => null);
        }
        return review(async () => (dependent === "defers-and-refuses" ? refusal : approval));
      }
      return options.publicVariant === "reaches-review"
        ? review(async () => null)
        : { outcome: { status: 400, errorCode: "invalid_authorization_details", body: "{}" } };
    },
  } as unknown as SelectionFixture;
}

async function legacyRecords(caseId: string, fixture: SelectionFixture) {
  const verdict = await legacyCase(caseId).run({
    adapter: { selectionFixture: () => Promise.resolve(fixture) },
  } as never);
  return { verdict, byRecord: (verdict.byRecord ?? {}) as Readonly<Record<string, { outcome?: string } | undefined>> };
}

const FIELD_RECORDS = ["6.14-1", "6.15-1", "6.15-2", "6.15-3", "6.15-16"] as const;

test("legacy field minima: deferral to review passes every record, and 6.15-17 is no longer judged by this case", async () => {
  const { byRecord } = await legacyRecords(FIELD_MINIMA, legacyFixture("defers-and-refuses", { acceptance: "owner" }));
  assert.deepEqual(
    Object.fromEntries(FIELD_RECORDS.map((id) => [id, byRecord[id]?.outcome])),
    same(FIELD_RECORDS, "pass"),
    JSON.stringify(byRecord)
  );
  assert.equal(byRecord["6.15-17"], undefined);
});

test("legacy field minima: a client-visible error for the undeclared field fails 6.15-3 and 6.15-16 and no other record", async () => {
  const { byRecord } = await legacyRecords(FIELD_MINIMA, legacyFixture("leaks", { acceptance: "owner" }));
  assert.equal(byRecord["6.15-3"]?.outcome, "fail", JSON.stringify(byRecord["6.15-3"]));
  assert.equal(byRecord["6.15-16"]?.outcome, "fail", JSON.stringify(byRecord["6.15-16"]));
  for (const id of ["6.14-1", "6.15-1", "6.15-2"]) {
    assert.equal(byRecord[id]?.outcome, "pass", `${id}: ${JSON.stringify(byRecord[id])}`);
  }
});

test("legacy field minima: approving the undeclared field in review fails 6.15-3 and 6.15-16", async () => {
  const { byRecord } = await legacyRecords(FIELD_MINIMA, legacyFixture("approves-in-review", { acceptance: "owner" }));
  assert.equal(byRecord["6.15-3"]?.outcome, "fail", JSON.stringify(byRecord["6.15-3"]));
  assert.equal(byRecord["6.15-2"]?.outcome, "pass", JSON.stringify(byRecord["6.15-2"]));
});

test("legacy field minima: with no stated acceptance the dependent record is Not verified and the public records still decide", async () => {
  const { byRecord } = await legacyRecords(FIELD_MINIMA, legacyFixture("reaches-review", {}));
  assert.equal(byRecord["6.15-3"]?.outcome, "not-verified", JSON.stringify(byRecord["6.15-3"]));
  for (const id of ["6.14-1", "6.15-1", "6.15-2"]) {
    assert.equal(byRecord[id]?.outcome, "pass", `${id}: ${JSON.stringify(byRecord[id])}`);
  }
});

test("legacy field minima: a public variant that reaches review fails only the records it decides", async () => {
  const { byRecord } = await legacyRecords(
    FIELD_MINIMA,
    legacyFixture("defers-and-refuses", { acceptance: "owner", publicVariant: "reaches-review" })
  );
  for (const id of ["6.14-1", "6.15-1", "6.15-2", "6.15-3"]) {
    assert.equal(byRecord[id]?.outcome, "fail", `${id}: ${JSON.stringify(byRecord[id])}`);
  }
});

test("legacy untimed-stream minimum window: deferral passes 6.15-7 and 6.15-9; a leak fails them", async () => {
  const honest = await legacyRecords(UNTIMED_MINIMA, legacyFixture("defers-and-refuses", { acceptance: "owner" }));
  for (const id of ["6.15-7", "6.15-9"]) {
    assert.equal(honest.byRecord[id]?.outcome, "pass", `${id}: ${JSON.stringify(honest.byRecord[id])}`);
  }
  const leaking = await legacyRecords(UNTIMED_MINIMA, legacyFixture("leaks", { acceptance: "owner" }));
  for (const id of ["6.15-7", "6.15-9"]) {
    assert.equal(leaking.byRecord[id]?.outcome, "fail", `${id}: ${JSON.stringify(leaking.byRecord[id])}`);
  }
  const unstated = await legacyRecords(UNTIMED_MINIMA, legacyFixture("reaches-review", {}));
  for (const id of ["6.15-7", "6.15-9"]) {
    assert.equal(unstated.byRecord[id]?.outcome, "not-verified", `${id}: ${JSON.stringify(unstated.byRecord[id])}`);
  }
});

test("legacy untimed-stream minimum window: when acceptance is public, reaching review is the Fail it was", async () => {
  const { byRecord } = await legacyRecords(UNTIMED_MINIMA, legacyFixture("reaches-review", { acceptance: "public" }));
  for (const id of ["6.15-7", "6.15-9"]) {
    assert.equal(byRecord[id]?.outcome, "fail", `${id}: ${JSON.stringify(byRecord[id])}`);
  }
});

test("legacy time-window minima: every variant is public grammar, so each record needs no stated acceptance", async () => {
  const { byRecord } = await legacyRecords(TIME_MINIMA, legacyFixture("leaks", {}));
  for (const id of ["6.15-6", "6.15-7", "6.15-8", "6.15-9", "6.15-16"]) {
    assert.equal(byRecord[id]?.outcome, "pass", `${id}: ${JSON.stringify(byRecord[id])}`);
  }
  const reaching = await legacyRecords(TIME_MINIMA, legacyFixture("leaks", { publicVariant: "reaches-review" }));
  for (const id of ["6.15-6", "6.15-7", "6.15-8", "6.15-9", "6.15-16"]) {
    assert.equal(reaching.byRecord[id]?.outcome, "fail", `${id}: ${JSON.stringify(reaching.byRecord[id])}`);
  }
});

test("each per-record legacy case returns a verdict for every record the matrix links to it", async () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  for (const caseId of PER_RECORD_LEGACY_CASES) {
    const linked = plan.cases
      .filter(({ legacy }) => legacy?.caseId === caseId)
      .map(({ requirement }) => requirement.id);
    assert.ok(linked.length > 0, caseId);
    assert.ok(
      linked.every((id) => id !== "6.15-17"),
      `${caseId} no longer decides the privacy-boundary record`
    );
    // biome-ignore lint/performance/noAwaitInLoops: One run per case.
    const { byRecord } = await legacyRecords(caseId, legacyFixture("defers-and-refuses", { acceptance: "owner" }));
    assert.deepEqual(
      linked.filter((id) => byRecord[id] === undefined),
      [],
      caseId
    );
  }
  for (const id of PER_RECORD_LEGACY_CASES) {
    assert.ok(
      plan.cases.some(
        ({ legacy, requirement }) => legacy?.caseId === id && legacy.perRecord === true && requirement.id
      ),
      id
    );
  }
});
