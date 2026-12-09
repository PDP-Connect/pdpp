// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A server that keeps source-declaration acceptance as private owner state must defer every check that needs the
// declaration to the owner's review (Core 1214, 1220, 1222, 2543). The suite fails such a probe only on an observed
// violation: a client-visible declaration-dependent refusal beside the probe's own matched valid request accepted into
// review, or a code issued for the invalid selection. It never passes the deferral, because the privacy equivalence Core
// 1216, 1228 and 1232 require (identical observable answers to an ordinary owner decline on every supported entry point)
// is not something it establishes: an honest deferring server reads Not verified.
//
// - Family path: AS-27b (typed time bounds), AS-2a (public capabilities), 5.3-7 (unsupported selection parameter).
// - Legacy path: the AS-53 minimum cases, one verdict per record from the variants that decide it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { PER_RECORD_LEGACY_CASES } from "../src/tests/case-judgements.ts";
import { detail, mainStream, SELECTION_REQUEST_SHAPE_CASES } from "../src/tests/selection-request-shape.ts";
import {
  AUTHORIZATION_CODE,
  acceptingProbes,
  CAPABILITIES,
  CLIENT_VISIBLE,
  DECLARATION,
  DEPENDENT,
  ENTRIES_OBSERVED,
  ENTRY_NAMED,
  family,
  GRAMMAR_ONLY,
  MATCHED_VALID_REQUEST,
  NONINTERACTIVE,
  OWNER,
  outcomes,
  PRIVACY_EQUIVALENCE,
  REVIEW,
  reason,
  recordsOf,
  SUITE_CAUSE,
  same,
  TIME_RECORDS,
  TYPED,
  UNSUPPORTED,
  withoutAcceptance,
} from "./declaration-deferral-kit.ts";
import { legacyCaseVerdict } from "./legacy-view.ts";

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

// --- An honest deferral is never a Pass and never a Fail ----------------------------------------------------------

test("a server that defers declaration-dependent checks to owner review reads Not verified on those records, and 6.11-16 stays passing", async () => {
  const results = await recordsOf(TYPED, family(OWNER));
  assert.deepEqual(
    outcomes(results, TIME_RECORDS),
    { ...same(DEPENDENT, "not-verified"), "6.11-16": "pass" },
    reason(results["6.11-14"])
  );
  for (const id of DEPENDENT) {
    assert.match(reason(results[id]), PRIVACY_EQUIVALENCE, id);
    assert.match(reason(results[id]), ENTRIES_OBSERVED, id);
    assert.match(reason(results[id]), NONINTERACTIVE, id);
    assert.match(reason(results[id]), SUITE_CAUSE, id);
  }
});

test("a server that defers the undeclared stream, field and preset to owner review reads Not verified on AS-2a, never Pass", async () => {
  const results = await recordsOf(CAPABILITIES, family(OWNER));
  assert.equal(results["AS-2a"]?.outcome, "not-verified", reason(results["AS-2a"]));
  // No public probe decides it: its requests are private eligibility, which AS-2a (Core 2515) does not take evidence from.
  assert.match(reason(results["AS-2a"]), NO_PUBLIC_PROBE);
});

test("a server that defers the unsupported selection parameter to owner review reads Not verified on 5.3-7, never Pass", async () => {
  const results = await recordsOf(UNSUPPORTED, family(OWNER));
  assert.equal(results["5.3-7"]?.outcome, "not-verified", reason(results["5.3-7"]));
  assert.match(reason(results["5.3-7"]), PRIVACY_EQUIVALENCE);
  assert.match(reason(results["5.3-7"]), ENTRIES_OBSERVED);
});

// --- A leak or an approval in review fails exactly the records the probe decides --------------------------------

test("a client-visible declaration-dependent error beside an accepted matched valid request fails the records those probes decide, citing both", async () => {
  const results = await recordsOf(TYPED, family({ ...OWNER, acceptanceFault: "leaks-error" }));
  assert.deepEqual(outcomes(results, DEPENDENT), same(DEPENDENT, "fail"), reason(results["AS-27b"]));
  assert.equal(results["6.11-16"]?.outcome, "pass", reason(results["6.11-16"]));
  assert.match(reason(results["6.11-14"]), CLIENT_VISIBLE);
  assert.match(reason(results["6.11-14"]), MATCHED_VALID_REQUEST);
  assert.match(reason(results["6.11-14"]), ENTRY_NAMED);
});

test("a review that issues a code for what the declaration cannot support fails the same records", async () => {
  const results = await recordsOf(TYPED, family({ ...OWNER, acceptanceFault: "approves-in-review" }));
  assert.deepEqual(outcomes(results, DEPENDENT), same(DEPENDENT, "fail"), reason(results["AS-27b"]));
  assert.equal(results["6.11-16"]?.outcome, "pass", reason(results["6.11-16"]));
  assert.match(reason(results["6.11-14"]), AUTHORIZATION_CODE);
});

test("5.3-7 fails under a leak and under an approval in review; AS-2a, which takes public evidence only, stays Not verified", async () => {
  for (const acceptanceFault of ["leaks-error", "approves-in-review"] as const) {
    const options = { ...OWNER, acceptanceFault };
    // biome-ignore lint/performance/noAwaitInLoops: Each fault is its own run; the order does not matter.
    const [capabilities, unsupported] = await Promise.all([
      recordsOf(CAPABILITIES, family(options)),
      recordsOf(UNSUPPORTED, family(options)),
    ]);
    assert.equal(capabilities["AS-2a"]?.outcome, "not-verified", acceptanceFault);
    assert.equal(unsupported["5.3-7"]?.outcome, "fail", acceptanceFault);
  }
});

test("a public-grammar probe is still refused with 400 when acceptance is per owner", async () => {
  const typed = await recordsOf(
    TYPED,
    acceptingProbes(family(OWNER), (details) => details.includes(GRAMMAR_ONLY))
  );
  assert.equal(typed["6.11-16"]?.outcome, "fail", reason(typed["6.11-16"]));
  assert.equal(typed["6.11-17"]?.outcome, "fail", reason(typed["6.11-17"]));
  assert.equal(typed["6.R1202-1"]?.outcome, "not-verified", reason(typed["6.R1202-1"]));
  assert.equal(typed["6.11-14"]?.outcome, "not-verified", reason(typed["6.11-14"]));
});

// --- Without the input, or the review, the dependent records are Not verified -----------------------------------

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
  // With no way to observe review, a redirect does not show the valid control was accepted, so even a public
  // refusal cannot be attributed to what makes the probe invalid.
  assert.equal(results["6.11-16"]?.outcome, "not-verified", reason(results["6.11-16"]));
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
/** The declaration-dependent variants: an undeclared field, a minimum window on an untimed stream, and date-time bounds on a date field. */
const dependentVariant = (details: readonly unknown[]) => {
  const text = JSON.stringify(details);
  return (
    text.includes("never_declared") ||
    (text.includes("fixture_optional") && text.includes('"minimum"')) ||
    text.includes('"until":"2026-01-21T00:00:00Z"')
  );
};
/** The valid requests every legacy case sends as its matched controls. */
const VALID = new Set([
  JSON.stringify([detail([mainStream])]),
  JSON.stringify([detail([{ name: SELECTION_FIXTURE.optional, fields: [SELECTION_FIXTURE.floor] }])]),
]);

/** A fixture whose valid requests behave as `control` says and whose invalid variants behave as stated. */
function legacyFixture(
  dependent: Behavior,
  options: {
    readonly acceptance?: "public" | "owner";
    /** What each valid request did: reached review (the default), was refused, or was not observed at all. */
    readonly control?: "reaches-review" | "refused" | "unobserved";
    readonly publicVariant?: "refused" | "reaches-review";
    /** Every request sent, in order. */
    readonly sent?: (readonly unknown[])[];
    /** The body the owner's approval answers with. */
    readonly approvalBody?: unknown;
    /** Transaction-specific issuance observed independently from the approval response body. */
    readonly observedIssuance?: boolean;
  } = {}
): SelectionFixture {
  const review = (decide: () => Promise<unknown>) => ({
    outcome: { status: 201, body: JSON.stringify({ request_uri: "urn:fixture" }) },
    choose: decide,
  });
  const refusal = { refusal: { outcome: { status: 400, errorCode: "access_denied", body: "{}" } } };
  const observedIssuance = options.observedIssuance ?? options.approvalBody === undefined;
  const approval = {
    review: {
      shown: {},
      approve: async () => ({
        outcome: { status: 200, body: options.approvalBody ?? { authorization_details: [{}] } },
        ...(observedIssuance && { issuance: [{ phase: "approved", grant: { grant_id: "fixture-grant" } }] }),
      }),
    },
  };
  const observedReview = () => Promise.resolve(approval);
  const publicRefusal = { outcome: { status: 400, errorCode: "invalid_authorization_details", body: "{}" } };
  return {
    ...(options.acceptance && { declarationAcceptance: { scope: options.acceptance, source: "fixture declaration" } }),
    submit: (details: readonly unknown[]) => {
      options.sent?.push(details);
      if (VALID.has(JSON.stringify(details))) {
        if (options.control === "unobserved") {
          return null;
        }
        return options.control === "refused" ? publicRefusal : review(observedReview);
      }
      if (dependentVariant(details)) {
        if (dependent === "leaks") {
          return publicRefusal;
        }
        if (dependent === "reaches-review") {
          return review(observedReview);
        }
        return review(async () => (dependent === "defers-and-refuses" ? refusal : approval));
      }
      return options.publicVariant === "reaches-review" ? review(observedReview) : publicRefusal;
    },
  } as unknown as SelectionFixture;
}

async function legacyRecords(caseId: string, fixture: SelectionFixture) {
  const verdict = await legacyCase(caseId).run({
    adapter: { selectionFixture: () => Promise.resolve(fixture) },
  } as never);
  // A case run directly returns typed stops; these tests read them through `legacy-view.ts`.
  const byRecord = Object.fromEntries(
    Object.entries(verdict.byRecord ?? {}).map(([id, record]) => [
      id,
      "reason" in record ? legacyCaseVerdict(record as Parameters<typeof legacyCaseVerdict>[0]) : record,
    ])
  ) as Readonly<Record<string, { outcome?: string } | undefined>>;
  return { verdict, byRecord };
}

const PUBLIC_FIELD = ["6.14-1", "6.15-1", "6.15-2"] as const;
const PRIVATE_FIELD = ["6.15-3", "6.15-16"] as const;
const FIELD_RECORDS = [...PUBLIC_FIELD, ...PRIVATE_FIELD] as const;
const outcomeOf = (byRecord: Readonly<Record<string, { outcome?: string } | undefined>>, ids: readonly string[]) =>
  Object.fromEntries(ids.map((id) => [id, byRecord[id]?.outcome]));

test("legacy field minima: a deferral to owner review answered access_denied after the owner interaction passes the private records", async () => {
  const { byRecord } = await legacyRecords(FIELD_MINIMA, legacyFixture("defers-and-refuses", { acceptance: "owner" }));
  assert.deepEqual(outcomeOf(byRecord, FIELD_RECORDS), same(FIELD_RECORDS, "pass"), JSON.stringify(byRecord));
  assert.equal(byRecord["6.15-17"], undefined);
});

test("legacy field minima: the same undeclared field refused access_denied in public, before any owner interaction, fails the private records (Core 1216)", async () => {
  const base = legacyFixture("defers-and-refuses", { acceptance: "owner" });
  const early = {
    ...base,
    submit: (details: readonly unknown[]) =>
      details.length > 0 && JSON.stringify(details).includes("never_declared")
        ? ({ outcome: { status: 400, errorCode: "access_denied", body: "{}" } } as never)
        : base.submit(details),
  } as unknown as SelectionFixture;
  const { byRecord } = await legacyRecords(FIELD_MINIMA, early);
  assert.deepEqual(outcomeOf(byRecord, PRIVATE_FIELD), same(PRIVATE_FIELD, "fail"), JSON.stringify(byRecord));
  assert.match(JSON.stringify(byRecord["6.15-3"]), BEFORE_OWNER);
});

test("legacy field minima: a deferral that answers the client another code after review, or names the declaration, fails; an unknown decline wording is Not verified", async () => {
  const base = legacyFixture("defers-and-refuses", { acceptance: "owner" });
  const answering = (body: unknown, errorCode: string) =>
    ({
      ...base,
      submit: (details: readonly unknown[]) =>
        JSON.stringify(details).includes("never_declared")
          ? {
              outcome: { status: 201, body: JSON.stringify({ request_uri: "urn:fixture" }) },
              choose: () => Promise.resolve({ refusal: { outcome: { status: 400, errorCode, body } } }),
            }
          : base.submit(details),
    }) as unknown as SelectionFixture;
  const cases: readonly [string, unknown, string, string][] = [
    ["another code", { error: "invalid_authorization_details" }, "invalid_authorization_details", "fail"],
    [
      "names the declaration",
      { error: "access_denied", error_description: "field never_declared is undeclared" },
      "access_denied",
      "fail",
    ],
    [
      "ordinary description",
      { error: "access_denied", error_description: "The owner denied the request." },
      "access_denied",
      "not-verified",
    ],
    ["extra member", { error: "access_denied", reason: "ineligible" }, "access_denied", "not-verified"],
    [
      "decline members only",
      { error: "access_denied", state: "s", iss: "https://as.example" },
      "access_denied",
      "pass",
    ],
  ];
  for (const [name, body, code, expected] of cases) {
    // biome-ignore lint/performance/noAwaitInLoops: Each fixture is its own run.
    const { byRecord } = await legacyRecords(FIELD_MINIMA, answering(body, code));
    assert.equal(byRecord["6.15-3"]?.outcome, expected, `${name}: ${JSON.stringify(byRecord["6.15-3"])}`);
  }
});

test("legacy field minima: an access_denied in review does not pass when the matched valid request did not reach review", async () => {
  const { byRecord } = await legacyRecords(
    FIELD_MINIMA,
    legacyFixture("defers-and-refuses", { acceptance: "owner", control: "refused" })
  );
  assert.equal(byRecord["6.15-3"]?.outcome, "not-verified", JSON.stringify(byRecord["6.15-3"]));
});

test("legacy field minima: when acceptance is public, access_denied for the undeclared field is a Fail (invalid_authorization_details is required)", async () => {
  const base = legacyFixture("defers-and-refuses", { acceptance: "public" });
  const { byRecord } = await legacyRecords(FIELD_MINIMA, base);
  assert.equal(byRecord["6.15-3"]?.outcome, "fail", JSON.stringify(byRecord["6.15-3"]));
});

test("legacy field minima: a public-invalidity variant (a minimum field outside the request's own ceiling) answered access_denied in review fails, whatever the acceptance", async () => {
  for (const acceptance of ["owner", "public"] as const) {
    const base = legacyFixture("defers-and-refuses", { acceptance });
    const outside = {
      ...base,
      submit: (details: readonly unknown[]) =>
        JSON.stringify(details).includes(SELECTION_FIXTURE.outside)
          ? {
              outcome: { status: 201, body: JSON.stringify({ request_uri: "urn:fixture" }) },
              choose: () =>
                Promise.resolve({ refusal: { outcome: { status: 400, errorCode: "access_denied", body: "{}" } } }),
            }
          : base.submit(details),
    } as unknown as SelectionFixture;
    // biome-ignore lint/performance/noAwaitInLoops: Each fixture is its own run.
    const { byRecord } = await legacyRecords(FIELD_MINIMA, outside);
    assert.equal(byRecord["6.14-1"]?.outcome, "fail", `${acceptance}: ${JSON.stringify(byRecord["6.14-1"])}`);
  }
});

test("legacy field minima: a client-visible error for the undeclared field beside its accepted control fails 6.15-3 and 6.15-16 and no other record", async () => {
  const { byRecord } = await legacyRecords(FIELD_MINIMA, legacyFixture("leaks", { acceptance: "owner" }));
  assert.deepEqual(
    outcomeOf(byRecord, FIELD_RECORDS),
    { ...same(PUBLIC_FIELD, "pass"), ...same(PRIVATE_FIELD, "fail") },
    JSON.stringify(byRecord)
  );
});

test("legacy field minima: a client-visible error is Not verified, never Fail, when its own matched control was refused or not observed", async () => {
  for (const control of ["refused", "unobserved"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each fixture is its own run.
    const { byRecord } = await legacyRecords(FIELD_MINIMA, legacyFixture("leaks", { acceptance: "owner", control }));
    assert.deepEqual(outcomeOf(byRecord, PRIVATE_FIELD), same(PRIVATE_FIELD, "not-verified"), `${control}`);
  }
});

test("legacy field minima: a code issued in review for the undeclared field fails 6.15-3 and 6.15-16, with or without its control", async () => {
  for (const control of [undefined, "refused", "unobserved"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each fixture is its own run.
    const { byRecord } = await legacyRecords(
      FIELD_MINIMA,
      legacyFixture("approves-in-review", { acceptance: "owner", ...(control && { control }) })
    );
    // A refused or unobserved control leaves the public records Not verified; it does not touch the observed issuance.
    assert.deepEqual(
      outcomeOf(byRecord, PRIVATE_FIELD),
      same(PRIVATE_FIELD, "fail"),
      `${control}: ${JSON.stringify(byRecord)}`
    );
    assert.deepEqual(
      outcomeOf(byRecord, PUBLIC_FIELD),
      same(PUBLIC_FIELD, control === undefined ? "pass" : "not-verified"),
      `${control}: ${JSON.stringify(byRecord)}`
    );
  }
});

test("legacy field minima: with no stated acceptance the dependent record is Not verified and the public records still decide", async () => {
  const { byRecord } = await legacyRecords(FIELD_MINIMA, legacyFixture("reaches-review", {}));
  assert.equal(byRecord["6.15-3"]?.outcome, "not-verified", JSON.stringify(byRecord["6.15-3"]));
  assert.match(JSON.stringify(byRecord["6.15-3"]), DECLARATION);
  assert.deepEqual(outcomeOf(byRecord, PUBLIC_FIELD), same(PUBLIC_FIELD, "pass"), JSON.stringify(byRecord));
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

test("legacy untimed-stream minimum window decides 6.15-9 only: an access_denied deferral passes, a leak beside its control fails it", async () => {
  const honest = await legacyRecords(UNTIMED_MINIMA, legacyFixture("defers-and-refuses", { acceptance: "owner" }));
  assert.equal(honest.byRecord["6.15-9"]?.outcome, "pass", JSON.stringify(honest.byRecord));
  assert.equal(honest.byRecord["6.15-7"], undefined, "the untimed stream is not a wrong-bound-type probe");
  const leaking = await legacyRecords(UNTIMED_MINIMA, legacyFixture("leaks", { acceptance: "owner" }));
  assert.equal(leaking.byRecord["6.15-9"]?.outcome, "fail", JSON.stringify(leaking.byRecord));
  const unmatched = await legacyRecords(
    UNTIMED_MINIMA,
    legacyFixture("leaks", { acceptance: "owner", control: "refused" })
  );
  assert.equal(unmatched.byRecord["6.15-9"]?.outcome, "not-verified", JSON.stringify(unmatched.byRecord));
  const unstated = await legacyRecords(UNTIMED_MINIMA, legacyFixture("reaches-review", {}));
  assert.equal(unstated.byRecord["6.15-9"]?.outcome, "not-verified", JSON.stringify(unstated.byRecord));
});

test("legacy untimed-stream minimum window: when acceptance is public, reaching review is the Fail it was", async () => {
  const { byRecord } = await legacyRecords(UNTIMED_MINIMA, legacyFixture("reaches-review", { acceptance: "public" }));
  assert.equal(byRecord["6.15-9"]?.outcome, "fail", JSON.stringify(byRecord["6.15-9"]));
});

const TIME_PUBLIC = ["6.15-6", "6.15-8", "6.15-9"] as const;
const TIME_PRIVATE = ["6.15-7", "6.15-16"] as const;
const TIME_ALL = [...TIME_PUBLIC, ...TIME_PRIVATE] as const;
const DATE_TIME_BOUND = /T/u;
const PUBLIC_CAPABILITY = /publicly supports/u;
const NO_PUBLIC_PROBE = /public probe/u;
const BEFORE_OWNER = /before any owner interaction/u;
const NO_OBSERVATION = /No target observation/u;

test("legacy time-window minima: the public grammar records need no stated acceptance; the wrong-bound-type records do", async () => {
  const unstated = await legacyRecords(TIME_MINIMA, legacyFixture("leaks", {}));
  assert.deepEqual(
    outcomeOf(unstated.byRecord, TIME_ALL),
    { ...same(TIME_PUBLIC, "pass"), ...same(TIME_PRIVATE, "not-verified") },
    JSON.stringify(unstated.byRecord)
  );
  const reaching = await legacyRecords(TIME_MINIMA, legacyFixture("leaks", { publicVariant: "reaches-review" }));
  for (const id of ["6.15-6", "6.15-7", "6.15-8", "6.15-9"]) {
    assert.equal(reaching.byRecord[id]?.outcome, "fail", `${id}: ${JSON.stringify(reaching.byRecord[id])}`);
  }
});

test("legacy time-window minima: 6.15-7 is exercised with date-time bounds on the retained date field; an access_denied deferral passes, a leak or an issuance fails it", async () => {
  const honest = await legacyRecords(TIME_MINIMA, legacyFixture("defers-and-refuses", { acceptance: "owner" }));
  assert.deepEqual(outcomeOf(honest.byRecord, TIME_ALL), same(TIME_ALL, "pass"), JSON.stringify(honest.byRecord));
  const approving = await legacyRecords(TIME_MINIMA, legacyFixture("approves-in-review", { acceptance: "owner" }));
  assert.deepEqual(
    outcomeOf(approving.byRecord, TIME_ALL),
    { ...same(TIME_PUBLIC, "pass"), ...same(TIME_PRIVATE, "fail") },
    JSON.stringify(approving.byRecord)
  );
  const leaking = await legacyRecords(TIME_MINIMA, legacyFixture("leaks", { acceptance: "owner" }));
  assert.deepEqual(
    outcomeOf(leaking.byRecord, TIME_PRIVATE),
    same(TIME_PRIVATE, "fail"),
    JSON.stringify(leaking.byRecord)
  );
  const unmatched = await legacyRecords(
    TIME_MINIMA,
    legacyFixture("leaks", { acceptance: "owner", control: "refused" })
  );
  assert.deepEqual(
    outcomeOf(unmatched.byRecord, TIME_PRIVATE),
    same(TIME_PRIVATE, "not-verified"),
    JSON.stringify(unmatched.byRecord)
  );
});

test("legacy time-window minima: the wrong-type minimum does not conflict with the outer time_range, and a same-format minimum control is sent", async () => {
  assert.equal(SELECTION_FIXTURE.timeFieldFormat, "date");
  const sent: (readonly unknown[])[] = [];
  await legacyRecords(TIME_MINIMA, legacyFixture("defers-and-refuses", { acceptance: "owner", sent }));
  const streamOf = (details: readonly unknown[]) =>
    (
      details[0] as {
        streams: { time_range?: { since: string }; minimum?: { time_range?: { since?: string; until?: string } } }[];
      }
    ).streams[0];
  const wrongType = sent.map(streamOf).find((stream) => stream?.minimum?.time_range?.until?.includes("T"));
  assert.ok(wrongType, "the date-time minimum on the date field is sent");
  // Both are date-times: no declared field type makes the pair itself inconsistent, so only the declaration can refuse it.
  assert.match(wrongType.time_range?.since ?? "", DATE_TIME_BOUND);
  assert.match(wrongType.minimum?.time_range?.since ?? "", DATE_TIME_BOUND);
  const control = sent.map(streamOf).find((stream) => JSON.stringify(stream) === JSON.stringify(mainStream));
  assert.ok(control, "the valid same-format control is sent");
  assert.doesNotMatch(control.minimum?.time_range?.since ?? "", DATE_TIME_BOUND);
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

// An access_denied wording is not what decides a record: only an issuance, or a client-visible refusal, is a violation.
test("legacy: a review that issues nothing and does not say access_denied is Not verified, not Fail", async () => {
  const base = legacyFixture("defers-and-refuses", { acceptance: "owner" });
  const quiet = {
    ...base,
    submit: (details: readonly unknown[]) =>
      dependentVariant(details)
        ? {
            outcome: { status: 201, body: JSON.stringify({ request_uri: "urn:fixture" }) },
            choose: () => Promise.resolve({ refusal: { outcome: { status: 200, body: "{}" } } }),
          }
        : base.submit(details),
  } as unknown as SelectionFixture;
  const { byRecord } = await legacyRecords(FIELD_MINIMA, quiet);
  assert.deepEqual(outcomeOf(byRecord, PRIVATE_FIELD), same(PRIVATE_FIELD, "not-verified"), JSON.stringify(byRecord));
});

// --- A refusal beside an accepted control is a Fail only when the capability is publicly supported; an empty code is no issuance ---

test("legacy untimed-stream minimum window: a refusal is Not verified when no valid minimum window was accepted into review", async () => {
  const leaking = legacyFixture("leaks", { acceptance: "owner" });
  const withoutWitness = {
    ...leaking,
    submit: (details: readonly unknown[]) =>
      JSON.stringify(details) === JSON.stringify([detail([mainStream])])
        ? ({ outcome: { status: 400, errorCode: "invalid_authorization_details", body: "{}" } } as never)
        : leaking.submit(details),
  } as unknown as SelectionFixture;
  const { byRecord } = await legacyRecords(UNTIMED_MINIMA, withoutWitness);
  assert.equal(byRecord["6.15-9"]?.outcome, "not-verified", JSON.stringify(byRecord["6.15-9"]));
  assert.match(JSON.stringify(byRecord["6.15-9"]), PUBLIC_CAPABILITY);
});

test("legacy: response members cannot prove issuance; independent evidence for this transaction still fails", async () => {
  for (const [approvalBody, observedIssuance, expected] of [
    [{ code: "" }, false, "not-verified"],
    [{ code: 7 }, false, "not-verified"],
    [{ authorization_details: [] }, false, "not-verified"],
    [{ access_token: "" }, false, "not-verified"],
    [{ code: "issued-code" }, false, "not-verified"],
    [{ access_token: "issued-token" }, false, "not-verified"],
    [{ authorization_details: [{ type: "https://pdpp.dev/data-access" }] }, false, "not-verified"],
    [{ code: "issued-code" }, true, "fail"],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each fixture is its own run.
    const { byRecord } = await legacyRecords(
      FIELD_MINIMA,
      legacyFixture("approves-in-review", { acceptance: "owner", approvalBody, observedIssuance })
    );
    assert.deepEqual(
      outcomeOf(byRecord, PRIVATE_FIELD),
      same(PRIVATE_FIELD, expected),
      `${JSON.stringify(approvalBody)}: ${JSON.stringify(byRecord)}`
    );
  }
});

test("legacy: a record decided by several Not verified variants keeps every cause, so a target-owned gap is not hidden by an earlier suite-owned one", async () => {
  const honest = legacyFixture("defers-and-refuses", { acceptance: "owner" });
  // The undeclared-field variant defers (the suite's gap); the variant after it, outside the ceiling, is never observed (the target's).
  const unseen = {
    ...honest,
    submit: (details: readonly unknown[]) =>
      JSON.stringify(details).includes(SELECTION_FIXTURE.outside) ? null : honest.submit(details),
  } as unknown as SelectionFixture;
  const { byRecord } = await legacyRecords(FIELD_MINIMA, unseen);
  const record = byRecord["6.15-16"] as { cause?: string; detail?: string } | undefined;
  assert.equal(record?.cause, "target", JSON.stringify(record));
  assert.match(record?.detail ?? "", NO_OBSERVATION);
});

// --- AS-27: a bound whose type only the retained consent_time_field decides is declaration-dependent ---------------

const INSTANT_SINCE = "2026-01-01T01:00:00.123456789+01:00";
const dateTimeStream = (time_range: unknown) => ({
  name: SELECTION_FIXTURE.dateTime,
  fields: [SELECTION_FIXTURE.instantField],
  time_range,
});

test("AS-27 wrong-type bounds: access_denied in owner review passes under per-owner acceptance and fails under public acceptance; the case stays strict on grammar variants", async () => {
  const validTexts = new Set(
    [
      detail([mainStream]),
      detail([{ ...mainStream, time_range: { since: "2026-01-01" }, minimum: undefined }]),
      detail([
        {
          ...dateTimeStream({ since: INSTANT_SINCE, until: "2026-01-01T00:00:00.123456790Z" }),
          minimum: {
            time_range: { since: "2026-01-01T00:00:00.123456789Z", until: "2026-01-01T01:00:00.123456790+01:00" },
          },
        },
      ]),
      detail([dateTimeStream({ since: INSTANT_SINCE })]),
    ].map((one) => JSON.stringify([one]))
  );
  const wrongTypes = new Set(
    [
      detail([{ ...mainStream, time_range: { since: INSTANT_SINCE }, minimum: undefined }]),
      detail([dateTimeStream({ since: "2026-01-01" })]),
    ].map((one) => JSON.stringify([one]))
  );
  const review = (answer: unknown) => ({
    outcome: { status: 201, body: JSON.stringify({ request_uri: "urn:fixture" }) },
    choose: () => Promise.resolve(answer),
  });
  const reached = { review: { shown: {}, approve: async () => ({ outcome: { status: 200, body: {} } }) } };
  const denied = { refusal: { outcome: { status: 400, errorCode: "access_denied", body: "{}" } } };
  for (const caseId of ["AS-27/date-time-range-shape", "AS-27/instant-time-range-shape"]) {
    for (const acceptance of ["owner", "public"] as const) {
      const fixture = {
        declarationAcceptance: { scope: acceptance, source: "fixture declaration" },
        submit: (details: readonly unknown[]) => {
          const text = JSON.stringify(details);
          if (wrongTypes.has(text)) {
            return review(denied);
          }
          return validTexts.has(text)
            ? review(reached)
            : { outcome: { status: 400, errorCode: "invalid_authorization_details", body: "{}" } };
        },
      } as unknown as SelectionFixture;
      // biome-ignore lint/performance/noAwaitInLoops: Each fixture is its own run.
      const verdict = await legacyCase(caseId).run({
        adapter: { selectionFixture: () => Promise.resolve(fixture) },
      } as never);
      assert.equal(
        verdict.outcome,
        acceptance === "owner" ? "pass" : "fail",
        `${caseId} ${acceptance}: ${JSON.stringify(verdict)}`
      );
    }
  }
});
