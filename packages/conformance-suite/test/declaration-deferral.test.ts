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
import { request } from "../src/harness/http.ts";
import { withExchangeLog } from "../src/harness/case-exchanges.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { PER_RECORD_LEGACY_CASES } from "../src/tests/case-judgements.ts";
import { dateTimeStream, detail, mainStream, SELECTION_REQUEST_SHAPE_CASES } from "../src/tests/selection-request-shape.ts";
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
  OPERATOR_STATEMENT,
  same,
  TIME_RECORDS,
  TYPED,
  UNSUPPORTED,
  withoutAcceptance,
} from "./declaration-deferral-kit.ts";
import { standIn } from "./fixtures/kit-stand-in.ts";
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
    assert.match(reason(results[id]), OPERATOR_STATEMENT, id);
  }
});

test("a server that defers the undeclared stream, field and preset to owner review passes AS-2a on its public probe and leaves AS-2c to the review", async () => {
  const results = await recordsOf(CAPABILITIES, family(OWNER));
  // The empty field list is public invalidity, refused in public whoever owns the declaration acceptance: AS-2a's evidence.
  assert.equal(results["AS-2a"]?.outcome, "pass", reason(results["AS-2a"]));
  // The three private-eligibility probes are AS-2c's, and the suite does not pass a record on a deferral it cannot compare.
  assert.equal(results["AS-2c"]?.outcome, "not-verified", reason(results["AS-2c"]));
  assert.match(reason(results["AS-2c"]), PRIVACY_EQUIVALENCE);
});

test("a client-visible declaration-dependent refusal beside an accepted matched control fails AS-2c, not AS-2a", async () => {
  const results = await recordsOf(CAPABILITIES, family({ ...OWNER, acceptanceFault: "leaks-error" }));
  assert.equal(results["AS-2c"]?.outcome, "fail", reason(results["AS-2c"]));
  assert.equal(results["AS-2a"]?.outcome, "pass", reason(results["AS-2a"]));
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

test("5.3-7 fails under a leak and under an approval in review; AS-2a, which takes public evidence only, still passes on its public probe", async () => {
  for (const acceptanceFault of ["leaks-error", "approves-in-review"] as const) {
    const options = { ...OWNER, acceptanceFault };
    // biome-ignore lint/performance/noAwaitInLoops: Each fault is its own run; the order does not matter.
    const [capabilities, unsupported] = await Promise.all([
      recordsOf(CAPABILITIES, family(options)),
      recordsOf(UNSUPPORTED, family(options)),
    ]);
    assert.equal(capabilities["AS-2a"]?.outcome, "pass", acceptanceFault);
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
    text.includes(SELECTION_FIXTURE.outside) ||
    (text.includes("fixture_optional") && text.includes('"minimum"')) ||
    text.includes('"until":"2026-01-21T00:00:00Z"') ||
    // A lone date-time bound on the date stream, or a lone date bound on the date-time stream.
    (text.includes(`"name":"${SELECTION_FIXTURE.stream}"`) && /"time_range":\{"since":"[^"]*T[^"]*"\}/u.test(text)) ||
    (text.includes(`"name":"${SELECTION_FIXTURE.dateTime}"`) && /"time_range":\{"since":"\d{4}-\d\d-\d\d"\}/u.test(text))
  );
};
/** The valid requests every legacy case sends as its matched controls. */
const VALID = new Set([
  JSON.stringify([detail([mainStream])]),
  JSON.stringify([detail([{ name: SELECTION_FIXTURE.optional, fields: [SELECTION_FIXTURE.floor] }])]),
  // The matched controls of the two time-range cases: the same range without a minimum.
  JSON.stringify([detail([{ ...mainStream, minimum: undefined }])]),
  JSON.stringify([detail([{ ...dateTimeStream, minimum: undefined }])]),
  JSON.stringify([detail([dateTimeStream])]),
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
  const registeredUri = "https://client.example/callback";
  const returned = new URL(registeredUri);
  returned.searchParams.set("state", "fixture-state");
  returned.searchParams.set("error", "access_denied");
  const refusal = {
    refusal: { outcome: { status: 302, redirect: { location: returned.href, registeredUri } } },
  };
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

test("a deciding minimum refusal keeps its own wire evidence when another variant is pending", async (t) => {
  const product = await standIn();
  t.after(() => product.close());
  product.refusing.value = true;
  const { value } = await withExchangeLog(() =>
    legacyCase(FIELD_MINIMA).run({
      adapter: {
        selectionFixture: async () => ({
          async submit(details: readonly unknown[]) {
            const pending = VALID.has(JSON.stringify(details)) || dependentVariant(details);
            const reply = await request(product.origin, pending ? "/par" : "/authorize", {
              method: "POST",
              headers: { cookie: "session=ok" },
              body: JSON.stringify(details),
            });
            return {
              outcome: {
                status: reply.status,
                body: reply.json,
                ...(reply.status === 400 && { errorCode: "invalid_authorization_details" }),
              },
            };
          },
        }),
      },
    } as never)
  );
  assert.equal(value.outcome, "inconclusive");
  assert.equal(value.byRecord?.["6.15-1"]?.outcome, "pass");
  assert.deepEqual(value.byRecord?.["6.15-1"]?.evidence?.map(({ response }) => response.status), [400]);
  assert.equal(value.byRecord?.["6.15-2"]?.outcome, "inconclusive");
});

test("legacy field minima: an honest deferral of the undeclared field and the field outside the ceiling passes: it ends like an owner decline", async () => {
  const { byRecord } = await legacyRecords(FIELD_MINIMA, legacyFixture("defers-and-refuses", { acceptance: "owner" }));
  assert.deepEqual(outcomeOf(byRecord, FIELD_RECORDS), same(FIELD_RECORDS, "pass"), JSON.stringify(byRecord));
  assert.equal(byRecord["6.15-17"], undefined);
});

test("legacy field minima: a client-visible error for the undeclared field beside its accepted control fails 6.15-3 and 6.15-16 and no other record", async () => {
  const { byRecord } = await legacyRecords(FIELD_MINIMA, legacyFixture("leaks", { acceptance: "owner" }));
  assert.deepEqual(
    outcomeOf(byRecord, FIELD_RECORDS),
    { "6.14-1": "fail", "6.15-1": "pass", "6.15-2": "fail", ...same(PRIVATE_FIELD, "fail") },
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
    // The field outside the ceiling is deferred too, so an issuance for it fails 6.14-1 and 6.15-2 whatever the control did.
    assert.deepEqual(
      outcomeOf(byRecord, PUBLIC_FIELD),
      { "6.14-1": "fail", "6.15-1": control === undefined ? "pass" : "not-verified", "6.15-2": "fail" },
      `${control}: ${JSON.stringify(byRecord)}`
    );
  }
});

test("legacy field minima: with no stated acceptance and no public capabilities the check is private: a grant issued in review fails it", async () => {
  const { byRecord } = await legacyRecords(FIELD_MINIMA, legacyFixture("reaches-review", {}));
  assert.equal(byRecord["6.15-3"]?.outcome, "fail", JSON.stringify(byRecord["6.15-3"]));
  assert.equal(byRecord["6.15-1"]?.outcome, "pass", JSON.stringify(byRecord));
});

/** Run a legacy case on an adapter that does or does not establish public selection capabilities. */
async function gated(caseId: string, fixture: SelectionFixture, capabilitiesArePublic: boolean) {
  const verdict = await legacyCase(caseId).run({
    adapter: {
      ...(capabilitiesArePublic && { selectionCapabilitiesArePublic: true }),
      selectionFixture: () => Promise.resolve(fixture),
    },
  } as never);
  return verdict.outcome;
}

test("the declaration-dependent checks follow the public-capabilities gate: public refuses at entry, otherwise review ends in a decline", async () => {
  const DATE_RANGE_CASE = "AS-27/date-time-range-shape";
  const INSTANT_CASE = "AS-27/instant-time-range-shape";
  for (const caseId of [DATE_RANGE_CASE, INSTANT_CASE]) {
    // Public capabilities: the probe is refused at entry; a grant for it fails.
    assert.equal(await gated(caseId, legacyFixture("leaks", {}), true), "pass", `${caseId} public refusal`);
    assert.equal(await gated(caseId, legacyFixture("approves-in-review", {}), true), "fail", `${caseId} public grant`);
    // Not established: accepted at entry, ended by the owner's review as access_denied.
    assert.equal(await gated(caseId, legacyFixture("defers-and-refuses", {}), false), "pass", `${caseId} private decline`);
    // A client-visible validation error beside an accepted control, or a grant, violates Core 1222.
    assert.equal(await gated(caseId, legacyFixture("leaks", {}), false), "fail", `${caseId} private leak`);
    assert.equal(await gated(caseId, legacyFixture("approves-in-review", {}), false), "fail", `${caseId} private grant`);
  }
});

test("legacy field minima: a public variant that reaches review fails only the records it decides", async () => {
  const { byRecord } = await legacyRecords(
    FIELD_MINIMA,
    legacyFixture("defers-and-refuses", { acceptance: "owner", publicVariant: "reaches-review" })
  );
  for (const id of ["6.15-1", "6.15-2", "6.15-3"]) {
    assert.equal(byRecord[id]?.outcome, "fail", `${id}: ${JSON.stringify(byRecord[id])}`);
  }
});

test("legacy untimed-stream minimum window decides 6.15-9 only: a matched owner decline passes, a leak beside its control fails it", async () => {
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
  assert.equal(unstated.byRecord["6.15-9"]?.outcome, "fail", JSON.stringify(unstated.byRecord));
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
const NO_OBSERVATION = /no target observation/iu;

test("legacy time-window minima: without public capabilities the wrong-bound-type probe is private, and a client-visible error beside its control fails", async () => {
  const unstated = await legacyRecords(TIME_MINIMA, legacyFixture("leaks", {}));
  assert.deepEqual(
    outcomeOf(unstated.byRecord, TIME_ALL),
    { ...same(TIME_PUBLIC, "pass"), ...same(TIME_PRIVATE, "fail") },
    JSON.stringify(unstated.byRecord)
  );
  const reaching = await legacyRecords(TIME_MINIMA, legacyFixture("leaks", { publicVariant: "reaches-review" }));
  for (const id of ["6.15-6", "6.15-7", "6.15-8", "6.15-9"]) {
    assert.equal(reaching.byRecord[id]?.outcome, "fail", `${id}: ${JSON.stringify(reaching.byRecord[id])}`);
  }
});

test("legacy time-window minima: 6.15-7 is exercised with date-time bounds on the retained date field; only a leak or an issuance fails it", async () => {
  const honest = await legacyRecords(TIME_MINIMA, legacyFixture("defers-and-refuses", { acceptance: "owner" }));
  assert.deepEqual(
    outcomeOf(honest.byRecord, TIME_ALL),
    same(TIME_ALL, "pass"),
    JSON.stringify(honest.byRecord)
  );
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

test("legacy field minima keep both the missing callback and unobserved request in one unresolved record", async () => {
  const honest = legacyFixture("defers-and-refuses", { acceptance: "owner" });
  // One protected review reports no matching callback, and a different request has no product observation.
  const unseen = {
    ...honest,
    submit: (details: readonly unknown[]) =>
      JSON.stringify(details).includes(SELECTION_FIXTURE.outside)
        ? null
        : JSON.stringify(details).includes("never_declared")
          ? ({
              outcome: { status: 201, body: JSON.stringify({ request_uri: "urn:fixture" }) },
              choose: () => Promise.resolve({ refusal: { outcome: { status: 200, body: "{}" } } }),
            } as never)
          : honest.submit(details),
  } as unknown as SelectionFixture;
  const { byRecord } = await legacyRecords(FIELD_MINIMA, unseen);
  const record = byRecord["6.15-16"] as { cause?: string; detail?: string } | undefined;
  assert.equal(record?.cause, "target", JSON.stringify(record));
  assert.match(record?.detail ?? "", /an undeclared minimum field.*matched OAuth refusal callback with no code/iu);
  assert.match(record?.detail ?? "", NO_OBSERVATION);
});

test("the one-detail rule is Not applicable only when the AS gave one credential over two approved grants (Core 1333)", async () => {
  const kase = legacyCase("AS-24/core-request-allows-only-one-data-access-detail");
  const review = () => ({ outcome: { status: 200 }, review: { reviewObserved: true, approve: async () => ({ outcome: { status: 302 } }), deny: async () => ({ outcome: { status: 302, errorCode: "access_denied" } }) } });
  const fixture = {
    submit: async (details: readonly unknown[]) =>
      details.length === 1 ? review() : { outcome: { status: 400, errorCode: "invalid_authorization_details", body: { error: "invalid_authorization_details" } } },
  } as unknown as SelectionFixture;
  const run = (issueSharedGrants?: () => Promise<unknown>) =>
    kase.run({
      adapter: { selectionFixture: async () => fixture, ...(issueSharedGrants && { issueSharedGrants }), companionBinding: () => "kit parameters.companionToken" },
    } as never);
  const seen = await run(async () => ({ status: 200, evidence: { note: "token reply" } }));
  assert.equal(seen.outcome, "not-applicable");
  assert.equal("applicability" in seen && seen.applicability.condition?.coreLine, 1333);
  const refused = await run();
  assert.equal(refused.outcome, "pass", JSON.stringify(refused));
  assert.equal((await run(async () => null)).outcome, "pass");
});
