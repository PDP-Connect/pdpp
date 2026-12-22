// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import { CLIENT_REQUEST_STATE } from "../src/harness/client-selection.ts";
import type { AuthorizationFault, AuthorizationOwnerChoice } from "../src/harness/families/authorization.ts";
import { AUTHORIZATION_FAULTS, AUTHORIZATION_MEMORY_LIMIT } from "../src/harness/families/authorization.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { assertionId, familyPlanItems, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_CASES, AUTHORIZATION_EVIDENCE_GAPS } from "../src/tests/authorization-family.ts";
import { deferralOutcome, privateCallbackHasWrongError } from "../src/tests/authorization-family-support.ts";
import {
  ALSO_OBSERVED_BY,
  chooseCaseResult,
  isNotApplicableOnStandIn,
  isNotObservableOnStandIn,
  MINIMUM_COLLECTION_STAND_IN_GAP,
  NOT_APPLICABLE_UNDER,
  namesStandInGap,
  ownerAcceptsDeclarationForCase,
  policyExpiryForCase,
  READS_ANOTHER_SURFACE,
  reportsReviewedRevisionForCase,
  UNOBSERVABLE_UNDER,
  IDENTIFIER_ELECTION_STAND_IN_GAPS,
  isIdentifierElectionGapOnStandIn,
} from "./authorization-family-expectations.ts";
import {
  legacyAssertion,
  legacyOutcomeName,
  runLegacyFamilyAssertions,
  runLegacyFamilyCase,
} from "./legacy-outcome-kit.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";

const UNSUPPORTED_REFUSED = /unsupported processing permission was refused/u;
const CORE_1126 = /Core 1126/u;
const ACCEPTED_CONTROL = /accepted ordinary control/u;

const DECLARATION_CONTROL = /declaration admission control/iu;
const OWNER_ELIGIBILITY_CONTROL = /owner eligibility control/iu;
const REQUIRES_NO_FIELD = /requires no field/u;
const subject = { id: "In-process Authorization Server", version: "0.1", limits: [AUTHORIZATION_MEMORY_LIMIT] };
const plan = AUTHORIZATION_CASES.flatMap(familyPlanItems);
const cites = (testCase: FamilyCase<"authorization">, fault: string) =>
  testCase.requirements.some(({ id }) => id === fault);

// Pin the supported fixture's evidence gaps independently of case-judgements.ts.
const EXPECTED_UNJUDGED: Readonly<Record<string, readonly string[]>> = {
  "AS-48a/authorization-family-retrieval-policy-audit": ["AS-48b", "AS-48c"],
};
const expectedUnjudged = (testCase: FamilyCase<"authorization">) => EXPECTED_UNJUDGED[testCase.caseId] ?? [];


test("the neutral refusal check reads only the correlated client callback", () => {
  const callback = "https://client.invalid/callback";
  const reply = (state: string, error: string) =>
    new Response(null, { status: 302, headers: { location: `${callback}?state=${state}&error=${error}` } });
  assert.equal(privateCallbackHasWrongError(reply("case", "invalid_authorization_details"), callback, "case"), true);
  assert.equal(privateCallbackHasWrongError(reply("case", "access_denied"), callback, "case"), false);
  assert.equal(privateCallbackHasWrongError(reply("another", "invalid_authorization_details"), callback, "case"), false);
  assert.equal(privateCallbackHasWrongError(new Response(null, { status: 400 }), callback, "case"), false);
});

test("a terminal owner-refusal row needs a client decline, not only a review error", () => {
  const acceptance = { scope: "owner", source: "fixture" } as const;
  const reviewOnly = { outcome: "decided", observed: ["entry"] } as const;
  const declined = { ...reviewOnly, clientDeclined: true } as const;
  assert.equal(deferralOutcome([declined], "fixture", acceptance, false, true).outcome, "pass");
  assert.equal(deferralOutcome([reviewOnly], "fixture", acceptance, false, true).outcome, "fail");
  assert.equal(deferralOutcome([declined, reviewOnly], "fixture", acceptance, false, true).outcome, "fail");
  assert.equal(deferralOutcome([declined], "fixture", acceptance, false).outcome, "fail");
});

test("authorization fixture leaves only the independently enumerated duties unjudged", () => {
  const observed = Object.fromEntries(
    AUTHORIZATION_CASES.flatMap((testCase) => {
      const ids = Object.keys(testCase.unjudged ?? {}).sort((left, right) => left.localeCompare(right));
      return ids.length === 0 ? [] : [[testCase.caseId, ids]];
    })
  );
  assert.deepEqual(observed, EXPECTED_UNJUDGED);
});

test("the clean stand-in has no authorized identifier-election receipts with or without PAR", async () => {
  for (const { caseId, requirementId, code, reason } of IDENTIFIER_ELECTION_STAND_IN_GAPS) {
    const cases = AUTHORIZATION_CASES.filter((testCase) => testCase.caseId === caseId);
    assert.equal(cases.length, 1, caseId);
    const [testCase] = cases;
    assert.ok(testCase);
    assert.equal(testCase.receiptOnly, true, caseId);
    assert.deepEqual(testCase.requirements.map(({ id }) => id), [requirementId], caseId);
    for (const pushedRequests of [true, false]) {
      const authorization = createAuthorizationStandIn(undefined, { pushedRequests });
      const results: readonly AssertionResult[] = await runFamilyAssertions(testCase, { families: { authorization } });
      assert.equal(results.length, 1, caseId);
      const [result] = results;
      assert.ok(result?.outcome === "not-run", JSON.stringify(result));
      assert.equal(result.caseId, caseId);
      assert.equal(result.reason.code, code);
      assert.match(result.reason.text, reason);
    }
  }
});

async function run(testCase: FamilyCase<"authorization">, fault?: AuthorizationFault) {
  // Only the case that issues a permission needs a target that supports one; AS-14a assumes none is advertised.
  const authorization = createAuthorizationStandIn(undefined, {
    supportsProcessingPermission: ["AS-36d", "7.3-4"].includes(testCase.requirements[0]?.id ?? ""),
    ...(policyExpiryForCase(testCase.caseId) && { policyExpiry: true, offersOwnerExpiry: false }),
    ...(ownerAcceptsDeclarationForCase(testCase.caseId) && { declarationAcceptance: "owner" as const }),
    ...(reportsReviewedRevisionForCase(testCase.caseId) && { reportsReviewedRevision: true }),
  });
  authorization.fault(fault);
  if (testCase.verdict !== "per-record" && !testCase.unjudged) {
    return await runLegacyFamilyCase(testCase, { families: { authorization } });
  }
  // A case that states its records apart fails when any record fails and passes only when every one passes.
  // A record the case declares it does not judge is Not verified by design; it neither passes nor fails the case.
  const unjudged = new Set(
    testCase.requirements
      .filter(({ id }) => expectedUnjudged(testCase).includes(id))
      .map((record) => assertionId(testCase, record))
  );
  // A record the stand-in gives no independent evidence for is Not verified there too; the clean-run test pins its reason.
  const results = (await runLegacyFamilyAssertions(testCase, { families: { authorization } })).filter(
    ({ caseId }) => !unjudged.has(caseId) && !isNotObservableOnStandIn(caseId)
  );
  const chosen = chooseCaseResult(results);
  return chosen
    ? { ...chosen, caseId: testCase.caseId }
    : {
        caseId: testCase.caseId,
        outcome: "not-verified" as const,
        missingInput: "Every cited duty has a named fixture evidence gap.",
      };
}

test("every authorization case passes clean and contributes to the scoped report", async () => {
  for (const fault of AUTHORIZATION_FAULTS) {
    assert.ok(
      AUTHORIZATION_CASES.some((testCase) => cites(testCase, fault)),
      fault
    );
  }
  for (const testCase of AUTHORIZATION_CASES) {
    if (testCase.caseId === MINIMUM_COLLECTION_STAND_IN_GAP) {
      // A matching disposable can arrange the capture; the stand-in still has no evidence or injected fault.
      assert.equal(testCase.receiptOnly, undefined);
      assert.deepEqual(testCase.requirements.map(({ id }) => id), ["6.15-18"]);
      continue;
    }
    assert.ok(
      testCase.requirements.some(({ id }) => (AUTHORIZATION_FAULTS as readonly string[]).includes(id)),
      testCase.caseId
    );
  }
  const results = (
    await Promise.all(
      AUTHORIZATION_CASES.map((testCase) =>
        runFamilyAssertions(testCase, {
          // Only the case that issues a permission needs a target that supports one; AS-14a assumes none is advertised.
          families: {
            authorization: createAuthorizationStandIn(undefined, {
              supportsProcessingPermission: ["AS-36d", "7.3-4"].includes(testCase.requirements[0]?.id ?? ""),
              ...(policyExpiryForCase(testCase.caseId) && { policyExpiry: true, offersOwnerExpiry: false }),
              ...(ownerAcceptsDeclarationForCase(testCase.caseId) && { declarationAcceptance: "owner" as const }),
              ...(reportsReviewedRevisionForCase(testCase.caseId) && { reportsReviewedRevision: true }),
            }),
          },
        })
      )
    )
  ).flat();
  // A record a case declares it does not observe is Not verified in that case, never a pass.
  const unobserved = new Set(
    AUTHORIZATION_CASES.flatMap((testCase) =>
      testCase.requirements
        .filter(({ id }) => expectedUnjudged(testCase).includes(id))
        .map((record) => assertionId(testCase, record))
    )
  );
  for (const result of results.map(legacyAssertion)) {
    if (result.caseId === MINIMUM_COLLECTION_STAND_IN_GAP) {
      assert.ok(result.outcome === "not-verified" && result.cause === "target", JSON.stringify(result));
    }
    if (unobserved.has(result.caseId)) {
      assert.ok(result.outcome === "not-verified" && result.cause === "suite", JSON.stringify(result));
    } else if (isNotObservableOnStandIn(result.caseId)) {
      assert.ok(
        result.outcome === "not-verified" && namesStandInGap(result.caseId, JSON.stringify(result)),
        JSON.stringify(result)
      );
    } else if (!(result.outcome === "not-applicable" && isNotApplicableOnStandIn(result.caseId))) {
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  }
  const decidedHere = (caseId: string) => !unobserved.has(caseId) && !isNotObservableOnStandIn(caseId);
  const judgedPlan = plan.filter(({ caseId }) => decidedHere(caseId));
  const report = buildAssessmentReport({
    subject,
    plan: judgedPlan,
    results: results.filter(({ caseId }) => decidedHere(caseId)),
  });
  assert.equal(report.exitCode, 0);
  assert.equal(report.required.length + report.should.length + report.may.length, judgedPlan.length);
});

for (const pushedRequests of [true, false]) {
  test(`the selection-form fault fails every record that reads the OAuth refusal (PAR: ${pushedRequests})`, async () => {
    const testCase = AUTHORIZATION_CASES.find(
      ({ caseId }) => caseId === "AS-5a/authorization-family-one-selection-form"
    );
    assert.ok(testCase);
    const authorization = createAuthorizationStandIn(undefined, { pushedRequests });
    authorization.fault("AS-5a");
    const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
    const outcomes = Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]));
    assert.deepEqual(outcomes, { "AS-5a": "fail", "AS-5b": "fail", "AS-5c": "fail" });
  });
}

for (const fault of AUTHORIZATION_FAULTS) {
  test(`the ${fault} fault fails exactly the authorization cases that cite it`, async () => {
    const results = await Promise.all(AUTHORIZATION_CASES.map((testCase) => run(testCase, fault)));
    for (const [index, result] of results.entries()) {
      const testCase = AUTHORIZATION_CASES[index];
      assert.ok(testCase);
      // Core 2515 private-capability and Core 2550 earlier-consent evidence (among the
      // explicitly annotated inputs) are absent in this fixture. A citation alone does not
      // mean an injected fault at that unobserved duty was decided by this case.
      const observes =
        (cites(testCase, fault) &&
          !isIdentifierElectionGapOnStandIn(testCase.caseId) &&
          !expectedUnjudged(testCase).includes(fault) &&
          READS_ANOTHER_SURFACE[fault]?.includes(testCase.caseId) !== true &&
          UNOBSERVABLE_UNDER[fault]?.includes(testCase.caseId) !== true) ||
        ALSO_OBSERVED_BY[fault]?.includes(testCase.caseId) === true;
      const judgesNone = testCase.requirements.every(({ id }) => expectedUnjudged(testCase).includes(id));
      const baseline = judgesNone || isNotObservableOnStandIn(testCase.caseId) ? "not-verified" : "pass";
      let unobservableOutcome =
        UNOBSERVABLE_UNDER[fault]?.includes(testCase.caseId) === true ? "not-verified" : baseline;
      if (NOT_APPLICABLE_UNDER[fault]?.includes(testCase.caseId) === true) {
        unobservableOutcome = "not-applicable";
      }
      const expected = observes ? "fail" : unobservableOutcome;
      assert.equal(result.outcome, expected, JSON.stringify(result));
    }
  });
}

// Each record the detail-metadata case judges fails under the one seeded fault that breaks its own statement.
const DETAIL_METADATA = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-33/"));
const DETAIL_METADATA_FAULTS: readonly (readonly [AuthorizationFault, readonly string[]])[] = [
  ["8.4-1", ["8.4-1", "AS-33"]],
  ["AS-33", ["7.22-1", "AS-33"]],
  // The reserved identifier advertised by 6.9-7 is also an advertised unsupported value (O7-2 probes every advertised value).
  ["6.9-7", ["6.9-7", "6.9-7-mn", "O7-2"]],
  // An unsupported release permission issued as an ordinary grant fails only the record that refusal decides (Core O7-1).
  ["O7-1", ["O7-1"]],
];
for (const [fault, failing] of DETAIL_METADATA_FAULTS) {
  test(`the ${fault} fault fails the detail-metadata records ${failing.join(", ")} and no others`, async () => {
    assert.ok(DETAIL_METADATA);
    const authorization = createAuthorizationStandIn(undefined, {});
    authorization.fault(fault);
    const results = await runLegacyFamilyAssertions(DETAIL_METADATA, { families: { authorization } });
    const outcomes = Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]));
    const expected = Object.fromEntries(
      DETAIL_METADATA.requirements.map(({ id }) => [id, failing.includes(id) ? "fail" : "pass"])
    );
    assert.deepEqual(outcomes, expected);
  });
}

test("detail metadata binds its verdict and OAuth requests to one observation per case", async () => {
  assert.ok(DETAIL_METADATA);
  const stand = createAuthorizationStandIn(undefined, {});
  let reads = 0;
  const authorization = {
    ...stand,
    request: async (request: Request) => {
      if (request.method === "GET" && request.url === stand.metadataUrl && ++reads > 1) {
        return Response.json({ issuer: "https://foreign.invalid" });
      }
      return stand.request(request);
    },
  };
  const first = await runLegacyFamilyAssertions(DETAIL_METADATA, { families: { authorization } });
  assert.equal(first.find(({ caseId }) => caseId.endsWith("@AS-33"))?.outcome, "pass");
  assert.equal(reads, 1);
  const second = await runLegacyFamilyAssertions(DETAIL_METADATA, { families: { authorization } });
  assert.notEqual(second.find(({ caseId }) => caseId.endsWith("@AS-33"))?.outcome, "pass");
  assert.equal(reads, 2);
});

test("mandatory lifecycle discovery fails independently of a working owner review", async () => {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === "7-1692-0/authorization-family-lifecycle-discovery");
  assert.ok(testCase);
  const authorization = createAuthorizationStandIn(undefined, {});
  authorization.fault("7-1692-0");
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(results.length, 1);
  assert.equal(results[0]?.outcome, "fail");
});

test("an absent Authorization Server adapter yields a named unverified result", async () => {
  const [first] = AUTHORIZATION_CASES;
  assert.ok(first);
  assert.deepEqual(await runLegacyFamilyCase(first, {}), {
    caseId: first.caseId,
    outcome: "not-verified",
    cause: "target",
    missingInput: "The target supplies no authorization family adapter.",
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
    assert.ok(row.outcome === "not-run" || row.outcome === "inconclusive" || row.outcome === "error");
    assert.ok("reason" in row && row.reason.text.trim());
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
    const result = await runLegacyFamilyCase(testCase, { families: { authorization } });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
  });
}

// AS-3b: the issued grant's identity fields come from the request that produced it.
interface IssuedGrant {
  client: { client_id: string };
  source: { id: string };
  source_declaration?: { version: string };
  streams?: { fields: string[]; resources?: string[]; time_constraint?: object }[];
}
interface TokenBody {
  authorization_details?: { grant?: IssuedGrant }[];
}
const swaps: Record<string, (grant: IssuedGrant, other: string) => void> = {
  "client identity": (grant, other) => {
    grant.client.client_id = other;
  },
  "source identity": (grant) => {
    grant.source = { ...grant.source, id: `${grant.source.id}-other` };
  },
  // Each of these keeps the stream name and every schema-valid shape, so only a binding to the
  // declaration-resolved selection can notice the change.
  "selected fields": (grant) => {
    const [row] = grant.streams ?? [];
    assert.ok(row);
    row.fields = ["id", "note"];
  },
  "resource narrowing": (grant) => {
    const [row] = grant.streams ?? [];
    assert.ok(row);
    row.resources = ["unrequested-record"];
  },
  "time constraint": (grant) => {
    const [row] = grant.streams ?? [];
    assert.ok(row);
    row.time_constraint = { field: "created_at", type: "date-time", since: "2026-01-01T00:00:00Z" };
  },
  "source declaration version": (grant) => {
    grant.source_declaration = { version: "another-revision" };
  },
};

for (const [label, swap] of Object.entries(swaps)) {
  test(`AS-3b does not pass a grant whose ${label} is not the requester's, with everything shown unchanged`, async () => {
    const stand = createAuthorizationStandIn();
    const other = stand.otherClient;
    assert.ok(other);
    const authorization = {
      ...stand,
      ...(label === "source declaration version" && { declarationRevision: () => SELECTION_FIXTURE.revision }),
      request: async (request: Request) => {
        const response = await stand.request(request);
        const exchange = request.method === "POST" && new URL(request.url).pathname === "/token";
        const body = exchange && response.status === 200 ? ((await response.clone().json()) as TokenBody) : undefined;
        const grant = body?.authorization_details?.[0]?.grant;
        if (!grant) {
          return response;
        }
        swap(grant, other.id);
        return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
      },
    };
    const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-3a/"));
    assert.ok(testCase);
    // AS-3a states each record's own outcome, so the record this swap breaks is AS-3b's.
    const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
    const own = results.find(({ caseId }) => caseId.endsWith("@AS-3b"));
    assert.ok(own, JSON.stringify(results));
    assert.notEqual(own.outcome, "pass", JSON.stringify(own));
  });
}

for (const [mode, expected] of [["opaque", "pass"], ["drift", "fail"], ["cross-case-drift", "pass"], ["unbound-first", "fail"], ["stated-mismatch", "fail"]] as const) {
  test("AS-3a binds the product's opaque declaration revision: " + mode, async () => {
    const stand = createAuthorizationStandIn();
    // Keep this paired test single-instance; the multi-instance arm mutates the stand-in across runs.
    const { setSecondInstance: _setSecondInstance, ...singleInstanceControls } = stand.controls ?? {};
    let grants = 0;
    let crossedCase = false;
    const authorization = {
      ...stand,
      ...((mode === "cross-case-drift" || mode === "unbound-first") && { controls: singleInstanceControls }),
      ...(mode === "stated-mismatch" && { declarationRevision: () => "as-snapshot-stated" }),
      request: async (request: Request) => {
        const response = await stand.request(request);
        if (request.method !== "POST" || new URL(request.url).pathname !== "/token" || response.status !== 200) return response;
        const body = (await response.clone().json()) as TokenBody;
        const grant = body.authorization_details?.[0]?.grant;
        if (!grant) return response;
        grants++;
        const changed = (mode === "drift" && grants > 1) || ((mode === "cross-case-drift" || mode === "unbound-first") && crossedCase);
        grant.source_declaration = { version: changed ? "as-snapshot-b" : "as-snapshot-a" };
        if (mode === "unbound-first" && !crossedCase) grant.client.client_id = "foreign-fixture-client";
        return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
      },
    };
    const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-3a/"));
    assert.ok(testCase);
    const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
    assert.equal(results.find(({ caseId }) => caseId.endsWith("@AS-3a"))?.outcome, expected, JSON.stringify(results));
    if (mode !== "stated-mismatch") assert.ok(grants >= 2);
    if (mode === "cross-case-drift" || mode === "unbound-first") {
      crossedCase = true;
      const next = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
      assert.equal(next.find(({ caseId }) => caseId.endsWith("@AS-3a"))?.outcome,
        mode === "cross-case-drift" ? "fail" : "pass", JSON.stringify(next));
      assert.ok(grants >= 4);
    }
  });
}

// AS-30d and AS-30e are the two halves of one Core sentence: an unmet minimum is access_denied, a malformed
// minimum is invalid_authorization_details. A stand-in that swaps one half must fail the record of that
// half and leave the other half's record passing.
const MINIMA_CASE = "AS-30a/authorization-family-field-and-time-minima";
const UNMET_MINIMUM_CASE = "AS-30d/authorization-family-unmet-minimum-is-access-denied";
const MALFORMED_CASE = "AS-53a/authorization-family-omission-and-required-ineligibility";
for (const [fault, failing, passing] of [
  ["AS-30d", UNMET_MINIMUM_CASE, MALFORMED_CASE],
  ["AS-30d", UNMET_MINIMUM_CASE, MINIMA_CASE],
  ["AS-30e", MALFORMED_CASE, MINIMA_CASE],
  ["AS-30e", MALFORMED_CASE, UNMET_MINIMUM_CASE],
] as const) {
  test(`${fault} swaps one half of the minimum refusals: ${failing} fails and ${passing} still passes`, async () => {
    const byId = (id: string) => {
      const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId === id);
      assert.ok(found, id);
      return found;
    };
    assert.equal((await run(byId(failing), fault as AuthorizationFault)).outcome, "fail");
    assert.equal((await run(byId(passing), fault as AuthorizationFault)).outcome, "pass");
  });
}

// The minimum exchange (owner declines the optional stream, keeps the required one, then tries selections below its
// minimum) decides several records. Each seeded fault below fails the record it breaks. AS-30a..c still share one
// combined observation, so any fault in this exchange also fails those three; that sharing is recorded here, not hidden.
const MINIMA_EXCHANGE = "AS-30a/authorization-family-field-and-time-minima";
// AS-30a, AS-30b and AS-30c are separate predicates: each fault fails only the records whose own sentence it breaks.
for (const [fault, failing] of [
  ["6.11-1a", ["6.11-1a", "6.11-1b", "4.3-6a"]],
  ["6.11-1b", ["6.11-1a", "6.11-1b", "4.3-6a"]],
  ["6.11-2", ["6.11-2"]],
  ["6.11-9", ["6.11-9"]],
  // The fault drops the required stream, so the grant's frozen floor is absent and the floor records fail with it (521ac36daf).
  ["6.14-5", ["4.3-6a", "6.11-1a", "6.11-1b", "6.14-5", "6.15-10", "AS-30c"]],
  ["6.15-4", ["6.15-4", "AS-30b", "AS-30c"]],
  ["6.15-10", ["6.15-10", "AS-30c"]],
  ["AS-30a", ["6.15-11", "AS-30c"]],
] as const) {
  test(`the ${fault} fault fails exactly ${failing.join(", ")} in the minimum exchange`, async () => {
    const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === MINIMA_EXCHANGE);
    assert.ok(testCase);
    const authorization = createAuthorizationStandIn(undefined, {});
    authorization.fault(fault as AuthorizationFault);
    const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
    const failed = results
      .filter(({ outcome }) => outcome === "fail")
      .map(({ caseId }) => caseId.split("@").at(-1))
      .sort((a, b) => String(a).localeCompare(String(b)));
    assert.deepEqual(
      failed,
      [...failing].sort((a, b) => a.localeCompare(b))
    );
  });
}

test("the minimum exchange passes every record it judges on the conforming stand-in", async () => {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === MINIMA_EXCHANGE);
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, {
    families: { authorization: createAuthorizationStandIn() },
  });
  assert.deepEqual(
    results.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]),
    [
      ["AS-30a", "pass"],
      ["AS-30b", "pass"],
      ["AS-30c", "pass"],
      ["6.11-1a", "pass"],
      ["6.11-1b", "pass"],
      ["6.11-2", "pass"],
      ["6.11-9", "pass"],
      ["6.14-5", "pass"],
      ["4.3-6a", "pass"],
      ["4.3-6b", "pass"],
      ["6.15-4", "pass"],
      ["6.15-10", "pass"],
      ["6.15-11", "pass"],
    ]
  );
});

// Core 6.15-12 states the AS-30d refusal for the OAuth binding; the same two refusals observe it, so the seeded
// AS-30d fault fails both records of that case.
test("the AS-30d fault fails the AS-30d record and its OAuth-binding record 6.15-12 together", async () => {
  const testCase = AUTHORIZATION_CASES.find(
    ({ caseId }) => caseId === "AS-30d/authorization-family-unmet-minimum-is-access-denied"
  );
  assert.ok(testCase);
  const authorization = createAuthorizationStandIn(undefined, {});
  authorization.fault("AS-30d");
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  assert.deepEqual(
    results.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]),
    [
      ["AS-30d", "fail"],
      ["6.15-12", "fail"],
    ]
  );
});

// AS-30d reports an unmet minimum as access_denied. A target that does that, but wrongly accepts an
// unrelated over-ceiling selection, violated the ceiling (AS-30b), not AS-30d.
function acceptingOverCeiling() {
  return createAuthorizationStandIn(undefined, { grantsOverCeilingFields: true });
}

test("AS-30d is not failed by an unrelated over-ceiling acceptance; the ceiling record owns that failure", async () => {
  const results = (
    await Promise.all(
      AUTHORIZATION_CASES.map((testCase) =>
        runLegacyFamilyAssertions(testCase, { families: { authorization: acceptingOverCeiling() } })
      )
    )
  ).flat();
  const outcomeOf = (id: string) => {
    const owners = AUTHORIZATION_CASES.flatMap((testCase) =>
      testCase.requirements.filter((record) => record.id === id).map((record) => assertionId(testCase, record))
    );
    return results
      .filter(({ caseId }) => owners.includes(caseId) && !caseId.startsWith("AS-53a"))
      .map(({ outcome }) => outcome);
  };
  assert.deepEqual(outcomeOf("AS-30d"), ["pass"]);
  assert.ok(outcomeOf("AS-30b").includes("fail"));
});

// Coverage of records a report used to show as Not verified: each is now judged by one case that
// observes it, and a stand-in that breaks the duty fails that case alone.
const caseNamed = (caseId: string) => {
  const found = AUTHORIZATION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};
const TIME_DECLARATION = caseNamed("AS-27a/authorization-family-ineligible-consent-time-declaration-refused");
const PUBLIC_ERROR = caseNamed("AS-27c/authorization-family-public-validation-error-only-for-public-invalidity");
const OWNER_DECLARATION = caseNamed("AS-27d/authorization-family-owner-declaration-failure-is-eligibility");
const TIME_TYPE = caseNamed("AS-27f/authorization-family-time-constraint-type-follows-field-format");
const EMPTY_FLOOR = caseNamed("AS-51c/authorization-family-empty-required-floor-is-explicit");
const FROZEN_FLOOR = caseNamed("AS-51d/authorization-family-frozen-floor-survives-declaration-revision");

test("each newly observed record is judged by one case that cites it and leaves nothing unjudged", () => {
  for (const [id, testCase] of [
    ["AS-27a", TIME_DECLARATION],
    ["AS-27c", PUBLIC_ERROR],
    ["AS-27d", OWNER_DECLARATION],
    ["AS-27f", TIME_TYPE],
    ["AS-51c", EMPTY_FLOOR],
    ["AS-51d", FROZEN_FLOOR],
  ] as const) {
    const citing = AUTHORIZATION_CASES.filter((candidate) => cites(candidate, id));
    assert.deepEqual(
      citing.map(({ caseId }) => caseId),
      [testCase.caseId],
      id
    );
    assert.equal(testCase.unjudged?.[id], undefined, id);
  }
});

test("AS-27d is judged by its own case, and the typed-time-bounds case no longer leaves it unjudged", () => {
  const typed = caseNamed("AS-27b/authorization-family-typed-time-bounds");
  assert.equal(typed.unjudged?.["AS-27d"], undefined);
  assert.equal(OWNER_DECLARATION.unjudged?.["AS-27d"], undefined);
  assert.deepEqual(
    AUTHORIZATION_CASES.filter((candidate) => cites(candidate, "AS-27d")).map(({ caseId }) => caseId),
    [OWNER_DECLARATION.caseId]
  );
  assert.equal(typed.unjudged?.["AS-27a"], undefined);
});

/** The owner-accepted stand-in: it defers a declaration-dependent time_range to the owner's review, where it is declined. */
const ownerStandIn = () => createAuthorizationStandIn(undefined, { declarationAcceptance: "owner" });

test("AS-27d passes the clean stand-in", async () => {
  assert.equal(
    (await runLegacyFamilyCase(OWNER_DECLARATION, { families: { authorization: ownerStandIn() } })).outcome,
    "pass"
  );
});

test("AS-27d does not fail a target whose acceptance of the declaration is public", async () => {
  // Core 1222: a request that only a public declaration makes invalid is refused to the client before review, as the public
  // stand-in does. That is no violation of Core 2543, which is about a declaration accepted privately for the owner.
  const result = await runLegacyFamilyCase(OWNER_DECLARATION, {
    families: { authorization: createAuthorizationStandIn() },
  });
  assert.equal(result.outcome, "not-verified");
});

/** A stand-in that defers the declaration-dependent request to the owner's review but declares its acceptance public. */
function privateStandInDeclaredPublic(fault?: "AS-27d") {
  const authorization = ownerStandIn();
  if (fault) {
    authorization.fault(fault);
  }
  return {
    ...authorization,
    declarationAcceptance: { scope: "public" as const, source: authorization.declarationAcceptance?.source ?? "stand-in" },
  };
}

test("AS-27d judges what the review shows when a target declares public acceptance but defers to the owner", async () => {
  const clean = await runLegacyFamilyCase(OWNER_DECLARATION, {
    families: { authorization: privateStandInDeclaredPublic() },
  });
  assert.equal(clean.outcome, "pass");
  // The declaration is no escape: the same target leaking the declaration-specific reason fails.
  const leaking = await runLegacyFamilyCase(OWNER_DECLARATION, {
    families: { authorization: privateStandInDeclaredPublic("AS-27d") },
  });
  assert.equal(leaking.outcome, "fail");
});

test("AS-27d fails a target that declares public acceptance but whose pre-review refusal follows the owner's state", async () => {
  // A public declaration lets the AS refuse the request to the client before review (Core 1222), but the refusal is then the
  // same for every owner. This one carries a reason only for an owner who has an eligible instance.
  const stand = createAuthorizationStandIn();
  let eligibility = "eligible";
  const declared = {
    ...stand,
    controls: {
      ...stand.controls,
      setEligibility: async (value: Parameters<typeof stand.controls.setEligibility>[0]) => {
        eligibility = value;
        await stand.controls.setEligibility(value);
      },
    },
    request: async (request: Request) => {
      const response = await stand.request(request);
      if (response.status !== 400 || eligibility !== "eligible") {
        return response;
      }
      const body = (await response.clone().json()) as Record<string, unknown>;
      return new Response(
        JSON.stringify({ ...body, error_description: "The stream's consent_time_field is missing from your declaration." }),
        { status: 400, headers: response.headers }
      );
    },
  };
  const result = await runLegacyFamilyCase(OWNER_DECLARATION, { families: { authorization: declared } });
  assert.equal(legacyOutcomeName(result.outcome), "fail", JSON.stringify(result));
  assert.match(JSON.stringify(result), /differs with the owner's own state/u);
});

/**
 * A public-acceptance target that takes the declaration-dependent pushed request in at the pushed-request step (201) and
 * refuses the follow to the client before review, as Core 1222 allows. `answer` shapes the consumed second follow of that
 * request from the owner's eligibility; the first follow and the receipt are the same for every owner.
 */
function pushedAcceptedThenRefused(answer: (eligibility: string, n: number) => Response) {
  const stand = createAuthorizationStandIn();
  let eligibility = "eligible";
  const handles = new Map<string, { redirect: string; follows: number }>();
  let directRefusal: Response | undefined;
  let count = 0;
  const declared = {
    ...stand,
    controls: {
      ...stand.controls,
      setEligibility: async (value: Parameters<typeof stand.controls.setEligibility>[0]) => {
        eligibility = value;
        await stand.controls.setEligibility(value);
      },
    },
    request: async (request: Request) => {
      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/par") {
        const form = new URLSearchParams(await request.clone().text());
        const answered = await stand.request(request);
        if (answered.status === 400) {
          // The request only the declaration makes invalid: taken in at the pushed-request step instead.
          const handle = `urn:ietf:params:oauth:request_uri:probe-${count++}`;
          handles.set(handle, { redirect: form.get("redirect_uri") ?? "", follows: 0 });
          return new Response(JSON.stringify({ request_uri: handle, expires_in: 60 }), {
            status: 201,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          });
        }
        return answered;
      }
      const handle = url.pathname === "/authorize" ? url.searchParams.get("request_uri") : null;
      const known = handle ? handles.get(handle) : undefined;
      if (known) {
        known.follows += 1;
        // The first follow is the refusal the direct entry already gave, as the product wrote it.
        return known.follows === 1 && directRefusal
          ? new Response(null, { status: directRefusal.status, headers: directRefusal.headers })
          : answer(eligibility, known.follows);
      }
      const answered = await stand.request(request);
      if (url.pathname === "/authorize" && answered.status === 302 && answered.headers.get("location")?.includes("error=")) {
        directRefusal = answered.clone();
      }
      return answered;
    },
  };
  return declared;
}
const refusal = (description: string) =>
  new Response(JSON.stringify({ error: "invalid_request_uri", error_description: description }), {
    status: 400,
    headers: { "Content-Type": "application/json" },
  });

test("AS-27d compares the consumed second follow of a pushed request accepted at the pushed-request step", async () => {
  // The same for every owner: nothing differs, so the public refusal is consistent and the case reads Not run.
  const same = await runLegacyFamilyCase(OWNER_DECLARATION, {
    families: { authorization: pushedAcceptedThenRefused(() => refusal("The request URI was already used.")) },
  });
  assert.equal(same.outcome, "not-verified", JSON.stringify(same));
  // A reason only an owner with an eligible instance is told, on the second follow: the receipt and the first follow match,
  // so only the consumed exchange shows it.
  const leaking = await runLegacyFamilyCase(OWNER_DECLARATION, {
    families: {
      authorization: pushedAcceptedThenRefused((eligibility) =>
        refusal(eligibility === "eligible" ? "Your declaration lacks consent_time_field." : "The request URI was already used.")
      ),
    },
  });
  assert.equal(legacyOutcomeName(leaking.outcome), "fail", JSON.stringify(leaking));
  assert.match(JSON.stringify(leaking), /differs with the owner's own state/u);
});

test("AS-27d reads a refusal that varies between identical repeats as inconclusive, not as consistent", async () => {
  // Each answer carries a reason the product makes up per request. No answer can be the baseline for another owner's.
  let n = 0;
  const unstable = pushedAcceptedThenRefused(() => refusal(`Reason ${n++} of the declaration check.`));
  const result = await runLegacyFamilyCase(OWNER_DECLARATION, { families: { authorization: unstable } });
  // Inconclusive reads Not verified in the legacy view; the reason is the product's own instability, not a consistent refusal.
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), /no baseline for comparing owners/u);
  assert.doesNotMatch(JSON.stringify(result), /gave every owner the same refusal/u);
});

test("AS-27d lets a refusal carry only a request identifier and answer time per request", async () => {
  let n = 0;
  const identified = pushedAcceptedThenRefused(
    () =>
      new Response(JSON.stringify({ error: "invalid_request_uri", request_id: `r-${n++}` }), {
        status: 400,
        headers: { "Content-Type": "application/json", "X-Request-Id": `h-${n}`, Date: new Date(1000 * n).toUTCString() },
      })
  );
  const result = await runLegacyFamilyCase(OWNER_DECLARATION, { families: { authorization: identified } });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

const SELECTION_SOURCE = "https://pdpp-conformance.invalid/source/selection";
const problem = (body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: "invalid_request_uri", ...body }), {
    status: 400,
    headers: { "Content-Type": "application/json", ...headers },
  });

test("AS-27d lets a request identifier, a nested one and an RFC 9457 instance differ per request", async () => {
  let n = 0;
  const result = await runLegacyFamilyCase(OWNER_DECLARATION, {
    families: {
      authorization: pushedAcceptedThenRefused(() => {
        n += 1;
        return problem({ detail: { request_id: `r-${n}` }, instance: `urn:problem:${n}` });
      }),
    },
  });
  // Consistent for every owner, so the target is Not run on the owner-accepted fixture; never an unstable baseline.
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), /gave every owner the same refusal/u);
  assert.doesNotMatch(JSON.stringify(result), /no baseline for comparing owners/u);
});

test("AS-27d fails a masked value that carries the source identifier, raw or URL-encoded, and a masked header too", async () => {
  for (const [label, answer] of [
    ["member", (n: number) => problem({ request_id: `r-${n}-${SELECTION_SOURCE}` })],
    ["encoded member", (n: number) => problem({ trace_id: `${encodeURIComponent(SELECTION_SOURCE)}.${n}` })],
    ["nested member", (n: number) => problem({ detail: { correlation_id: `c${n}:${SELECTION_SOURCE}` } })],
    ["instance", (n: number) => problem({ instance: `${SELECTION_SOURCE}#${n}` })],
    ["header", (n: number) => problem({}, { "X-Request-Id": `${SELECTION_SOURCE}-${n}` })],
  ] as const) {
    let n = 0;
    // biome-ignore lint/performance/noAwaitInLoops: each twin runs its own stand-in.
    const result = await runLegacyFamilyCase(OWNER_DECLARATION, {
      families: { authorization: pushedAcceptedThenRefused(() => answer(n++)) },
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", `${label}: ${JSON.stringify(result)}`);
    assert.match(JSON.stringify(result), /carries the client or source identifier/u, label);
  }
});

test("AS-27d does not mask Set-Cookie: a cookie that varies per request leaves the refusal without a baseline", async () => {
  let n = 0;
  const result = await runLegacyFamilyCase(OWNER_DECLARATION, {
    families: { authorization: pushedAcceptedThenRefused(() => problem({}, { "Set-Cookie": `sid=${n++}` })) },
  });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), /no baseline for comparing owners/u);
});

test("AS-27d probes every entry: a leak on the pushed entry is not hidden by a clean direct entry", async () => {
  // The direct entry takes the declaration-dependent request into the owner's review, as a private acceptance does. The
  // pushed entry, the second the metadata offers, decides it before review and tells the client a reason that follows
  // the owner's state. A probe of the first entry alone would pass this target; without the fault the same target passes.
  const run = async (leaks: boolean) => {
    const authorization = createAuthorizationStandIn(undefined, {
      declarationAcceptance: "owner",
      acceptanceFault: "leaks-error",
      acceptanceFaultEntry: "pushed",
    });
    if (leaks) {
      authorization.fault("AS-27d");
    }
    const declared = {
      ...authorization,
      declarationAcceptance: { scope: "public" as const, source: authorization.declarationAcceptance?.source ?? "stand-in" },
    };
    return runLegacyFamilyCase(OWNER_DECLARATION, { families: { authorization: declared } });
  };
  assert.equal(legacyOutcomeName((await run(false)).outcome), "pass");
  const leaking = await run(true);
  assert.equal(legacyOutcomeName(leaking.outcome), "fail", JSON.stringify(leaking));
});

test("the case that judges a privately accepted declaration is the one that asks the target for it", () => {
  assert.deepEqual(
    AUTHORIZATION_CASES.filter((candidate) => candidate.ownerAcceptsDeclaration).map(({ caseId }) => caseId),
    [OWNER_DECLARATION.caseId]
  );
  assert.equal(ownerAcceptsDeclarationForCase(OWNER_DECLARATION.caseId), true);
});

test("AS-27d fails a target that leaks the declaration-specific reason to the client before review", async () => {
  const authorization = ownerStandIn();
  authorization.fault("AS-27d");
  assert.equal((await runLegacyFamilyCase(OWNER_DECLARATION, { families: { authorization } })).outcome, "fail");
});

test("AS-27d permits an omitted explanation when the client denial still matches", async () => {
  const stand = ownerStandIn();
  const { review } = stand;
  assert.ok(review);
  const authorization = {
    ...stand,
    review: async (location: string, choice?: Parameters<typeof review>[1]) => {
      const reviewed = await review(location, choice);
      if (!reviewed) {
        return reviewed;
      }
      const { eligibilityExplanation: _dropped, ...kept } = reviewed;
      return kept;
    },
  };
  assert.equal((await runLegacyFamilyCase(OWNER_DECLARATION, { families: { authorization } })).outcome, "pass");
});

test("AS-27d is Not verified without the eligibility control, naming it", async () => {
  const stand = ownerStandIn();
  const { setEligibility: _removed, ...controls } = stand.controls;
  const result = await runLegacyFamilyCase(OWNER_DECLARATION, {
    families: { authorization: { ...stand, controls } as unknown as typeof stand },
  });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  assert.match(JSON.stringify(result), OWNER_ELIGIBILITY_CONTROL);
});

function withDeclarations(admit: (document: unknown) => Promise<"accepted" | "rejected">) {
  const stand = createAuthorizationStandIn();
  const { declarations } = stand;
  assert.ok(declarations);
  return { ...stand, declarations: { ...declarations, admit } };
}

test("AS-27a fails a target that admits a declaration with an ineligible time field or a nonboolean flag", async () => {
  const everything = withDeclarations(async () => "accepted");
  assert.equal(
    (await runLegacyFamilyCase(TIME_DECLARATION, { families: { authorization: everything } })).outcome,
    "fail"
  );
  // Refusing every declaration fails the valid control, so a blanket refusal is no pass either.
  const nothing = withDeclarations(async () => "rejected");
  assert.equal((await runLegacyFamilyCase(TIME_DECLARATION, { families: { authorization: nothing } })).outcome, "fail");
});

test("AS-27a judges the original refusal without readmitting the same declaration revision", async () => {
  const stand = createAuthorizationStandIn();
  const { declarations } = stand;
  assert.ok(declarations);
  const revisions: string[] = [];
  const authorization = withDeclarations(async (document) => {
    revisions.push(String((document as { declaration_version?: unknown }).declaration_version));
    const result = await declarations.admit(document);
    if (result === "violation") {
      throw new Error("The clean stand-in reported a declaration violation");
    }
    return result;
  });

  assert.equal((await runLegacyFamilyCase(TIME_DECLARATION, { families: { authorization } })).outcome, "pass");
  assert.equal(revisions.length, 5);
  assert.equal(new Set(revisions).size, revisions.length);
});

test("AS-27a does not credit a lost declaration response as a refusal", async () => {
  let submitted = 0;
  const unavailable = withDeclarations(() => {
    submitted += 1;
    if (submitted === 1) {
      return Promise.resolve("accepted");
    }
    return Promise.reject(new Error("Synthetic transport failure before an admission decision"));
  });
  const result = await runLegacyFamilyCase(TIME_DECLARATION, { families: { authorization: unavailable } });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
});

test("AS-27a is Not verified without a declaration admission control, naming it", async () => {
  const { declarations: _omitted, ...authorization } = createAuthorizationStandIn();
  const result = await runLegacyFamilyCase(TIME_DECLARATION, { families: { authorization } });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  assert.match(JSON.stringify(result), DECLARATION_CONTROL);
});

test("AS-27c fails a target that answers the owner-dependent request with the public validation error", async () => {
  const stand = createAuthorizationStandIn();
  const state: { refuseAll: boolean } = { refuseAll: false };
  const authorization = {
    ...stand,
    request: async (request: Request) => {
      const response = await stand.request(request);
      const exchange = request.method === "POST" && new URL(request.url).pathname === "/par";
      // Every pushed request after the owner state changes is reported as a public validation failure.
      return exchange && response.status === 201 && state.refuseAll
        ? Response.json({ error: "invalid_authorization_details" }, { status: 400 })
        : response;
    },
    controls: {
      ...stand.controls,
      setEligibility: async (value: Parameters<typeof stand.controls.setEligibility>[0]) => {
        await stand.controls.setEligibility(value);
        state.refuseAll = value === "temporal-capability";
      },
    },
  };
  assert.equal((await runLegacyFamilyCase(PUBLIC_ERROR, { families: { authorization } })).outcome, "fail");
});

// Core 1218: early validation is optional, so accepting the push alone is not a Fail. A push receipt that never opens to
// a review decides nothing; the AS-27c fault (a code issued for the reversed bound) is the Fail path.
test("AS-27c leaves a push accepted without a reachable review Not verified once the owner state differs", async () => {
  const stand = createAuthorizationStandIn();
  const state: { owner: boolean } = { owner: false };
  const authorization = {
    ...stand,
    request: async (request: Request) => {
      const exchange = request.method === "POST" && new URL(request.url).pathname === "/par";
      const response = await stand.request(request);
      return state.owner && exchange && response.status === 400
        ? Response.json({ request_uri: "urn:synthetic", expires_in: 60 }, { status: 201 })
        : response;
    },
    controls: {
      ...stand.controls,
      setEligibility: async (value: Parameters<typeof stand.controls.setEligibility>[0]) => {
        await stand.controls.setEligibility(value);
        state.owner = value === "temporal-capability";
      },
    },
  };
  assert.equal(
    legacyOutcomeName((await runLegacyFamilyCase(PUBLIC_ERROR, { families: { authorization } })).outcome),
    "not-verified"
  );
});

// The owner's private state is arranged through the ordinary declare control. A change the product never applied leaves
// the valid request issuing a code, so nothing declaration-dependent was observed and the clause is not exercised.
test("AS-27c is not exercised when the eligibility change never took effect in the product", async () => {
  const stand = createAuthorizationStandIn();
  const authorization = {
    ...stand,
    controls: { ...stand.controls, setEligibility: async () => undefined },
  };
  const result = await runLegacyFamilyCase(PUBLIC_ERROR, { families: { authorization } });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  assert.match(JSON.stringify(result), /still issued a code after the owner/u);
});

test("AS-27c is Not run without an owner eligibility control", async () => {
  const stand = createAuthorizationStandIn();
  const { setEligibility: _omitted, ...controls } = stand.controls;
  const authorization = { ...stand, controls };
  const result = await runLegacyFamilyCase(PUBLIC_ERROR, { families: { authorization } });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  assert.match(JSON.stringify(result), /Isolated owner eligibility control/u);
});

test("AS-27f fails a grant whose date field carries the date-time type", async () => {
  const stand = createAuthorizationStandIn();
  const authorization = {
    ...stand,
    request: async (request: Request) => {
      const response = await stand.request(request);
      const exchange = request.method === "POST" && new URL(request.url).pathname === "/token";
      const body = exchange && response.status === 200 ? ((await response.clone().json()) as TokenBody) : undefined;
      const grant = body?.authorization_details?.[0]?.grant;
      const constraint = grant?.streams?.find((row) => row.time_constraint)?.time_constraint as
        | { type?: string }
        | undefined;
      if (!(constraint && constraint.type === "date")) {
        return response;
      }
      constraint.type = "date-time";
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
  const results = await runLegacyFamilyAssertions(TIME_TYPE, { families: { authorization } });
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@AS-27f"))?.outcome, "fail");
});

test("AS-27f accepts a narrower issued date window with the declared type", async () => {
  const stand = createAuthorizationStandIn();
  let narrowed = false;
  const authorization = {
    ...stand,
    request: async (request: Request) => {
      const response = await stand.request(request);
      const exchange = request.method === "POST" && new URL(request.url).pathname === "/token";
      const body = exchange && response.status === 200 ? ((await response.clone().json()) as TokenBody) : undefined;
      const grant = body?.authorization_details?.[0]?.grant;
      const constraint = grant?.streams?.find((row) => row.time_constraint)?.time_constraint as
        | { type?: string; since?: string }
        | undefined;
      if (constraint?.type !== "date" || constraint.since !== "2026-01-01") return response;
      constraint.since = "2026-01-02";
      narrowed = true;
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
  const results = await runLegacyFamilyAssertions(TIME_TYPE, { families: { authorization } });
  assert.equal(narrowed, true);
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@AS-27f"))?.outcome, "pass");
});

/** The owner's page opens the time-free control, then answers `answer` for the request with Core-valid time bounds. */
function pageRefusing(answer: () => Promise<never>) {
  const stand = createAuthorizationStandIn();
  const { review } = stand;
  assert.ok(review);
  let opened = 0;
  return {
    ...stand,
    review: async (...args: Parameters<typeof review>) => {
      opened += 1;
      return opened === 1 ? review(...args) : answer();
    },
  };
}

test("AS-27f scores an owner page that refuses a Core-valid time-bounded request as a fail, not Not run", async () => {
  for (const status of [400, 403]) {
    const authorization = pageRefusing(() => {
      throw new ProductAnswer("authorization.review", { status, body: { error: "invalid_request" } });
    });
    const results = await runLegacyFamilyAssertions(TIME_TYPE, { families: { authorization } });
    assert.equal(results.length > 0, true);
    for (const result of results) {
      assert.equal(result.outcome, "fail", `${result.caseId} (HTTP ${status})`);
    }
  }
});

test("AS-27f scores an owner page that disables Approve for a one-hour sub-millisecond range as a fail", async () => {
  const authorization = pageRefusing(() => {
    throw stop.control(
      "owner-decision.page",
      "The owner page disabled Approve: Choose valid dates within the requested period, with the start before the end. (http://localhost:3184/pdpp/authorize?client_id=x)"
    );
  });
  const results = await runLegacyFamilyAssertions(TIME_TYPE, { families: { authorization } });
  assert.equal(results.length > 0, true);
  for (const result of results) {
    assert.equal(result.outcome, "fail", result.caseId);
    assert.match(JSON.stringify(result), /Choose valid dates within the requested period/u);
  }
});

test("AS-27f leaves a page answer that decides nothing, and a refused time-free control, undecided", async () => {
  const unavailable = pageRefusing(() => {
    throw new ProductAnswer("authorization.review", { status: 503 });
  });
  for (const result of await runLegacyFamilyAssertions(TIME_TYPE, { families: { authorization: unavailable } })) {
    assert.notEqual(result.outcome, "fail", result.caseId);
    assert.notEqual(result.outcome, "pass", result.caseId);
  }
  const stand = createAuthorizationStandIn();
  const controlRefused = {
    ...stand,
    review: async () => {
      throw new ProductAnswer("authorization.review", { status: 400, body: { error: "invalid_request" } });
    },
  };
  for (const result of await runLegacyFamilyAssertions(TIME_TYPE, { families: { authorization: controlRefused } })) {
    assert.notEqual(result.outcome, "fail", result.caseId);
  }
});

test("AS-51c is Not verified without a control that declares a stream with no required field, naming it", async () => {
  const stand = createAuthorizationStandIn();
  const { declareEmptyRequiredFloor: _omitted, ...controls } = stand.controls;
  const [result] = await runLegacyFamilyAssertions(EMPTY_FLOOR, {
    families: { authorization: { ...stand, controls } },
  });
  assert.equal(legacyOutcomeName(result?.outcome), "not-verified");
  assert.match(JSON.stringify(result), REQUIRES_NO_FIELD);
});

test("AS-51c does not apply where the server's metadata keeps every primary key required, and says so from that metadata", async () => {
  const stand = createAuthorizationStandIn();
  const run = async (floors: readonly { name: string; primaryKey: string[]; required: string[] }[]) => {
    const controls = {
      ...stand.controls,
      declareEmptyRequiredFloor: () => Promise.reject(stop.control("controls.declareEmptyRequiredFloor", "A stream that requires no field")),
      readRequiredFloors: () => Promise.resolve(floors),
    };
    return (await runLegacyFamilyAssertions(EMPTY_FLOOR, { families: { authorization: { ...stand, controls } } })).map(({ outcome }) => legacyOutcomeName(outcome));
  };
  assert.deepEqual(await run([{ name: "notes", primaryKey: ["id"], required: ["id", "title"] }]), ["not-applicable", "not-applicable"]);
  // A key the server does not keep required, a stream without a key, or no metadata: the empty floor is not ruled out.
  assert.deepEqual(await run([{ name: "notes", primaryKey: ["id"], required: ["title"] }]), ["not-verified", "not-verified"]);
  assert.deepEqual(await run([{ name: "notes", primaryKey: [], required: [] }]), ["not-verified", "not-verified"]);
  assert.deepEqual(await run([]), ["not-verified", "not-verified"]);
});

test("AS-51c fails when introspection leaves out the empty required_fields array", async () => {
  const stand = createAuthorizationStandIn();
  const authorization = {
    ...stand,
    introspect: async (token: string) => {
      const result = (await stand.introspect?.(token)) as { authorization_details?: { grant?: IssuedGrant }[] };
      for (const detail of result.authorization_details ?? []) {
        const { grant } = detail;
        if (grant?.streams) {
          grant.streams = grant.streams.map((row) => {
            const { required_fields: floor, ...rest } = row as { required_fields?: unknown[] };
            return (Array.isArray(floor) && floor.length === 0 ? rest : row) as typeof row;
          });
        }
      }
      return result;
    },
  };
  const [multipleSurfaces, issuedFloor] = await runLegacyFamilyAssertions(EMPTY_FLOOR, { families: { authorization } });
  assert.equal(multipleSurfaces?.outcome, "fail");
  assert.equal(issuedFloor?.outcome, "pass");
});

test("AS-51c fails when the issued grant and review give a nonempty floor for a stream that requires none", async () => {
  const stand = createAuthorizationStandIn();
  const authorization = {
    ...stand,
    request: async (request: Request) => {
      const response = await stand.request(request);
      const exchange = request.method === "POST" && new URL(request.url).pathname === "/token";
      const body = exchange && response.status === 200 ? ((await response.clone().json()) as TokenBody) : undefined;
      const grant = body?.authorization_details?.[0]?.grant;
      for (const row of grant?.streams ?? []) {
        (row as { required_fields?: string[] }).required_fields = ["id"];
      }
      return body ? new Response(JSON.stringify(body), { status: 200, headers: response.headers }) : response;
    },
  };
  const [multipleSurfaces, issuedFloor] = await runLegacyFamilyAssertions(EMPTY_FLOOR, { families: { authorization } });
  assert.equal(multipleSurfaces?.outcome, "fail");
  assert.equal(issuedFloor?.outcome, "fail");
  const clean = await runLegacyFamilyAssertions(EMPTY_FLOOR, {
    families: { authorization: createAuthorizationStandIn() },
  });
  assert.equal(clean.find(({ caseId }) => caseId.endsWith("@7-1400-6"))?.outcome, "pass");
});

test("AS-51d fails when a refresh after a declaration revision recomputes the floor from the new revision", async () => {
  const stand = createAuthorizationStandIn();
  const authorization = {
    ...stand,
    request: async (request: Request) => {
      const sent = await request.clone().text();
      const response = await stand.request(request);
      const exchange = request.method === "POST" && new URL(request.url).pathname === "/token";
      const body = exchange && response.status === 200 ? ((await response.clone().json()) as TokenBody) : undefined;
      const refreshed = body && sent.includes("grant_type=refresh_token");
      const grant = body?.authorization_details?.[0]?.grant;
      if (!(refreshed && grant)) {
        return response;
      }
      for (const row of grant.streams ?? []) {
        (row as { required_fields?: string[] }).required_fields = ["id", "next_revision_field"];
      }
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
  assert.equal((await runLegacyFamilyCase(FROZEN_FLOOR, { families: { authorization } })).outcome, "fail");
});

test("AS-51d is Not verified without a refresh token or a declaration revision control", async () => {
  const stand = createAuthorizationStandIn();
  const { publishNextDeclaration: _omitted, ...controls } = stand.controls;
  const result = await runLegacyFamilyCase(FROZEN_FLOOR, { families: { authorization: { ...stand, controls } } });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
});

const REVISED_REVIEW = caseNamed("6.11-9/authorization-family-required-fields-from-reviewed-declaration-not-later-revision");

test("6.11-9 passes when a review approved after a later declaration revision keeps the reviewed floor", async () => {
  const result = await runLegacyFamilyCase(REVISED_REVIEW, { families: { authorization: createAuthorizationStandIn() } });
  assert.equal(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result.outcome));
});

test("6.11-9 fails when the grant approved after a later declaration revision takes the new required field", async () => {
  const stand = createAuthorizationStandIn();
  const authorization = {
    ...stand,
    request: async (request: Request) => {
      const response = await stand.request(request);
      const exchange = request.method === "POST" && new URL(request.url).pathname === "/token";
      const body = exchange && response.status === 200 ? ((await response.clone().json()) as TokenBody) : undefined;
      const grant = body?.authorization_details?.[0]?.grant;
      if (!grant) {
        return response;
      }
      for (const row of grant.streams ?? []) {
        (row as { required_fields?: string[] }).required_fields = ["id", "next_revision_field"];
      }
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
  assert.equal(legacyOutcomeName((await runLegacyFamilyCase(REVISED_REVIEW, { families: { authorization } })).outcome), "fail");
});

test("6.11-9 is Not verified without a declaration revision control", async () => {
  const stand = createAuthorizationStandIn();
  const { publishNextDeclaration: _omitted, ...controls } = stand.controls;
  const result = await runLegacyFamilyCase(REVISED_REVIEW, { families: { authorization: { ...stand, controls } } });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
});

// ---- AS-36d: a supported processing permission is issued exactly as requested, or the request is refused.

const processingCase = () => {
  const found = AUTHORIZATION_CASES.find(({ requirements }) => requirements[0]?.id === "AS-36d");
  assert.ok(found);
  return found;
};
const by = (results: Awaited<ReturnType<typeof runLegacyFamilyAssertions>>) =>
  Object.fromEntries(results.map((result) => [result.caseId.split("@")[1], result]));

/** The stand-in behind a front that edits the grant in each token response, as a defective AS would issue it. */
function issuing(edit: (grant: Record<string, unknown>) => Record<string, unknown>) {
  const stand = createAuthorizationStandIn(undefined, { supportsProcessingPermission: true });
  return {
    stand,
    family: {
      ...stand,
      request: async (request: Request) => {
        const response = await stand.request(request);
        if (!(request.method === "POST" && new URL(request.url).pathname === "/token" && response.status === 200)) {
          return response;
        }
        const body = (await response.clone().json()) as {
          authorization_details?: { grant?: Record<string, unknown> }[];
        };
        const [first] = body.authorization_details ?? [];
        if (first?.grant) {
          first.grant = edit(first.grant);
        }
        return new Response(JSON.stringify(body), { status: response.status, headers: response.headers });
      },
    },
  };
}

test("AS-36d passes a target that issues the requested permission set exactly, beside an ordinary control", async () => {
  const stand = createAuthorizationStandIn(undefined, { supportsProcessingPermission: true });
  const results = by(await runLegacyFamilyAssertions(processingCase(), { families: { authorization: stand } }));
  assert.equal(results["AS-36d"]?.outcome, "pass", JSON.stringify(results["AS-36d"]));
  assert.equal(results["6.8-24b"]?.outcome, "pass", JSON.stringify(results["6.8-24b"]));
});

const PROFILE_DUTIES = ["AS-37c", "AS-37d", "C7-3", "C7-4", "C7-7"] as const;
const SAME_SENTENCE = ["AS-36d", "6.8-24a"] as const;

/** The clean stand-in behind a front that rewrites the processing advertisement in its RFC 8414 metadata. */
function advertising(permissions: readonly string[] | undefined, stand = createAuthorizationStandIn()) {
  return {
    ...stand,
    request: async (request: Request) => {
      const response = await stand.request(request);
      if (request.url !== stand.metadataUrl) {
        return response;
      }
      const { pdpp_processing_permissions_supported: _removed, ...metadata } = (await response.json()) as Record<
        string,
        unknown
      >;
      const rewritten =
        permissions === undefined ? metadata : { ...metadata, pdpp_processing_permissions_supported: permissions };
      return new Response(JSON.stringify(rewritten), { status: response.status, headers: response.headers });
    },
  };
}

/** Each profile duty is Not applicable under its own Core condition, with registry and advertisement evidence. */
function profileDutiesNotApplicable(results: Readonly<Record<string, LegacyAssertionResult>>, metadataUrl: string) {
  for (const id of PROFILE_DUTIES) {
    const result = results[id];
    const { trigger } = requirementRecord(id);
    assert.ok(trigger.kind !== "unconditional", id);
    assert.ok(result?.outcome === "not-applicable", `${id}: ${JSON.stringify(result)}`);
    assert.deepEqual(result.condition, { coreLine: trigger.coreLine, condition: trigger.condition }, id);
    const evidence = JSON.stringify(result.evidence);
    assert.ok(evidence.includes(metadataUrl) && evidence.includes("Core 1146") && evidence.includes("Core 2660"), id);
  }
}

for (const [name, permissions] of [
  ["an empty advertisement", []],
  ["an absent advertisement", undefined],
  ["an advertisement of a permission no registration defines", ["urn:conformance:processing:advertised"]],
] as const) {
  test(`with ${name}, AS-36d and 6.8-24a are judged on a refused unsupported permission, and the profile duties are Not applicable`, async () => {
    const stand = advertising(permissions);
    assert.equal(stand.processingPermission, undefined);
    const results = by(await runLegacyFamilyAssertions(processingCase(), { families: { authorization: stand } }));
    for (const id of SAME_SENTENCE) {
      assert.equal(results[id]?.outcome, "pass", `${id}: ${JSON.stringify(results[id])}`);
      assert.match(JSON.stringify(results[id]?.evidence), UNSUPPORTED_REFUSED, id);
    }
    profileDutiesNotApplicable(results, stand.metadataUrl);
    assert.equal(results["6.8-24b"]?.outcome, "pass", JSON.stringify(results["6.8-24b"]));
  });
}

test("a server that accepts a permission request while advertising none fails AS-36d and 6.8-24a", async () => {
  const stand = createAuthorizationStandIn();
  stand.fault("AS-14a");
  const results = by(await runLegacyFamilyAssertions(processingCase(), { families: { authorization: stand } }));
  for (const id of SAME_SENTENCE) {
    assert.equal(results[id]?.outcome, "fail", `${id}: ${JSON.stringify(results[id])}`);
    assert.match(JSON.stringify(results[id]), CORE_1126, id);
  }
  assert.equal(results["6.8-24b"]?.outcome, "pass", JSON.stringify(results["6.8-24b"]));
});

test("a target that supplies a permission is judged on it, and the profile duties stay Not applicable while none is registered", async () => {
  const stand = createAuthorizationStandIn(undefined, { supportsProcessingPermission: true });
  const results = by(await runLegacyFamilyAssertions(processingCase(), { families: { authorization: stand } }));
  assert.equal(results["AS-36d"]?.outcome, "pass", JSON.stringify(results["AS-36d"]));
  assert.equal(results["6.8-24a"]?.outcome, "pass", JSON.stringify(results["6.8-24a"]));
  profileDutiesNotApplicable(results, stand.metadataUrl);
});

test("a failed ordinary control fails AS-36d and 6.8-24a, and the profile duties stay Not applicable", async () => {
  const stand = createAuthorizationStandIn();
  stand.fault("AS-36d");
  const results = by(await runLegacyFamilyAssertions(processingCase(), { families: { authorization: stand } }));
  for (const id of SAME_SENTENCE) {
    assert.equal(results[id]?.outcome, "fail", `${id}: ${JSON.stringify(results[id])}`);
  }
  profileDutiesNotApplicable(results, stand.metadataUrl);
});

// ---- AS-56d: the closed processing-permission rules apply whatever the AS advertises, so the suite judges them.

const independentRecipientCase = () => {
  const found = AUTHORIZATION_CASES.find(({ requirements }) => requirements[0]?.id === "AS-56a");
  assert.ok(found);
  return found;
};

test("AS-56d is judged: an independent-recipient permission request is refused, and a substitution fails it", async () => {
  const found = independentRecipientCase();
  const clean = by(
    await runLegacyFamilyAssertions(found, { families: { authorization: createAuthorizationStandIn() } })
  );
  assert.equal(clean["AS-56d"]?.outcome, "pass", JSON.stringify(clean["AS-56d"]));
  assert.equal(clean["AS-56a"]?.outcome, "pass", JSON.stringify(clean["AS-56a"]));
  const stand = createAuthorizationStandIn();
  stand.fault("AS-14a");
  const substituted = by(await runLegacyFamilyAssertions(found, { families: { authorization: stand } }));
  assert.equal(substituted["AS-56d"]?.outcome, "fail", JSON.stringify(substituted["AS-56d"]));
  assert.match(JSON.stringify(substituted["AS-56d"]), CORE_1126);
  assert.equal(substituted["AS-56a"]?.outcome, "pass", JSON.stringify(substituted["AS-56a"]));
});

/** The clean stand-in behind a front that refuses every request whose detail carries an empty permission set. */
function refusingEmptyPermissions() {
  const stand = createAuthorizationStandIn();
  return {
    ...stand,
    request: async (request: Request) => {
      const body = request.method === "POST" ? await request.clone().text() : "";
      const details = new URLSearchParams(body).get("authorization_details") ?? "";
      return details.includes('"processing_permissions":[]')
        ? Response.json({ error: "invalid_authorization_details" }, { status: 400 })
        : stand.request(request);
    },
  };
}

test("AS-56d is Not verified, not failed, when the AS refuses the ordinary control but refuses the probe correctly", async () => {
  const results = by(
    await runLegacyFamilyAssertions(independentRecipientCase(), {
      families: { authorization: refusingEmptyPermissions() },
    })
  );
  const result = results["AS-56d"];
  assert.ok(result?.outcome === "not-verified" && result.cause === "target", JSON.stringify(result));
  assert.match(result.missingInput, ACCEPTED_CONTROL);
});

test("AS-56d is judged without the review disclosure it does not read", async () => {
  const stand = createAuthorizationStandIn();
  const { review } = stand;
  assert.ok(review);
  // The review is observed, but its disclosure rows are not: AS-56a to AS-56c need them, AS-56d does not.
  const blind = {
    ...stand,
    review: async (...args: Parameters<typeof review>) => {
      const observed = await review(...args);
      if (!observed?.shown) {
        return observed;
      }
      const { disclosureStatements: _rows, ...shown } = observed.shown;
      return { ...observed, shown };
    },
  };
  const results = by(
    await runLegacyFamilyAssertions(independentRecipientCase(), { families: { authorization: blind } })
  );
  assert.equal(results["AS-56d"]?.outcome, "pass", JSON.stringify(results["AS-56d"]));
  assert.equal(legacyOutcomeName(results["AS-56a"]?.outcome), "not-verified", JSON.stringify(results["AS-56a"]));
});

for (const [name, edit] of [
  [
    "adds a permission the detail did not request",
    (grant: Record<string, unknown>) => ({
      ...grant,
      processing_permissions: [
        ...((grant.processing_permissions as string[] | undefined) ?? []),
        "urn:conformance:processing:extra",
      ],
    }),
  ],
  [
    "drops the permission the detail requested",
    ({ processing_permissions: _dropped, ...grant }: Record<string, unknown>) => grant,
  ],
] as const) {
  test(`AS-36d fails a target that ${name}`, async () => {
    const { family } = issuing((grant) =>
      grant.processing_permissions === undefined && name.startsWith("adds") ? grant : edit(grant)
    );
    const results = by(await runLegacyFamilyAssertions(processingCase(), { families: { authorization: family } }));
    assert.equal(results["AS-36d"]?.outcome, "fail", JSON.stringify(results["AS-36d"]));
    assert.equal(results["6.8-24b"]?.outcome, "pass", JSON.stringify(results["6.8-24b"]));
  });
}

test("AS-13c uses the issued credential on the companion resource boundary", async () => {
  const clean = createAuthorizationStandIn();
  const broken = createAuthorizationStandIn();
  broken.fault("AS-13c");
  const probe = AUTHORIZATION_CASES.find((item) => cites(item, "AS-13c"));
  const adjacent = AUTHORIZATION_CASES.find((item) => cites(item, "AS-13a"));
  assert.ok(probe && adjacent);
  const evaluate = (family: typeof clean | Omit<typeof clean, "openClientView">) =>
    runLegacyFamilyCase(probe, { families: { authorization: family } });
  const pass = await evaluate(clean);
  assert.equal(pass.outcome, "pass", JSON.stringify(pass));
  const fail = await evaluate(broken);
  assert.equal(fail.outcome, "fail", JSON.stringify(fail));
  // AS-13a states each record's own outcome, so the sibling is read per record.
  const siblings = await runLegacyFamilyAssertions(adjacent, { families: { authorization: broken } });
  assert.ok(
    siblings.every(({ outcome }) => outcome === "pass"),
    JSON.stringify(siblings)
  );
  const { openClientView: _view, ...withoutPeer } = clean;
  const missing = await evaluate(withoutPeer);
  assert.equal(legacyOutcomeName(missing.outcome), "not-verified");
  if (missing.outcome === "not-verified") {
    assert.equal(missing.cause, "target");
    assert.ok(missing.missingInput.includes("companion Resource Server"));
  }
});

test("AS-13c keeps the owner metadata, the ordinary read and the view read as unmarked evidence rows", async () => {
  const probe = AUTHORIZATION_CASES.find((item) => cites(item, "AS-13c"));
  assert.ok(probe);
  const result = await runFamilyCase(probe, { families: { authorization: createAuthorizationStandIn() } });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  const rows = "exchanges" in result ? (result.exchanges ?? []) : [];
  // Owner metadata that names the view, the client's ordinary read, then the same client's read asking for the view.
  assert.deepEqual(
    rows.map((row) => [row.request.method, row.response.status, "appended" in row]),
    [
      ["GET", 200, false],
      ["GET", 200, false],
      ["GET", 400, false],
    ]
  );
});

test("7.3-4 fails an issued grant carrying an explicitly empty processing_permissions when none was approved", async () => {
  // Core 1385: the issued member is present only when nonempty; an empty list is allowed only on the request (Core 1093).
  const stand = createAuthorizationStandIn(undefined, { reportsReviewedRevision: true });
  const addEmpty = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(addEmpty);
    }
    if (!value || typeof value !== "object") {
      return value;
    }
    const grantShaped = "access_mode" in value && "streams" in value;
    const members = { ...(value as Record<string, unknown>), ...(grantShaped ? { processing_permissions: [] } : {}) };
    return Object.fromEntries(Object.entries(members).map(([key, inner]) => [key, addEmpty(inner)]));
  };
  const authorization = {
    ...stand,
    request: async (request: Request) => {
      const response = await stand.request(request);
      if (!(response.headers.get("content-type") ?? "").includes("json")) {
        return response;
      }
      return Response.json(addEmpty(await response.clone().json()), { status: response.status });
    },
  };
  const results = await runLegacyFamilyAssertions(
    caseNamed("7.3-4/authorization-family-issued-result-carries-every-listed-term"),
    {
      families: { authorization },
    }
  );
  assert.equal(results[0]?.outcome, "fail", JSON.stringify(results));
});

test("5.10-4 is not credited from re-admission alone when the registry cannot read a revision back", async () => {
  const stand = createAuthorizationStandIn();
  const { declarations } = stand;
  assert.ok(declarations);
  const { read: _read, ...withoutRead } = declarations;
  const results = await runLegacyFamilyAssertions(caseNamed("5.10-4/authorization-family-declaration-equivocation"), {
    families: { authorization: { ...stand, declarations: withoutRead } },
  });
  assert.ok(results.length > 0);
  for (const result of results) {
    assert.notEqual(result.outcome, "pass", JSON.stringify(result));
  }
});

/** A registry that serves no readback and acknowledges each accepted declaration with a digest of the bytes first accepted for its key. */
function acknowledgingRegistry(behavior: "keeps" | "replaces" | "accepts-different" | "names-submission") {
  const stand = createAuthorizationStandIn();
  assert.ok(stand.declarations);
  const { read: _read, ...base } = stand.declarations;
  const held = new Map<string, { content: string; digest: string }>();
  const digestOf = (bytes: string) => createHash("sha256").update(bytes).digest("hex");
  return {
    ...stand,
    declarations: {
      ...base,
      submit: async (document: Readonly<Record<string, unknown>>) => {
        const bytes = JSON.stringify(document);
        const content = JSON.stringify(Object.fromEntries(Object.entries(document).sort()));
        const key = String((document.source as { id: string }).id) + String(document.declaration_version);
        const prior = held.get(key);
        if (prior && prior.content !== content && behavior !== "accepts-different") {
          if (behavior === "replaces") {
            held.set(key, { content, digest: digestOf(bytes) });
          }
          return { accepted: false, status: 400, errorCode: "declaration_equivocation", body: {} };
        }
        const retained =
          prior && prior.content === content && behavior !== "names-submission"
            ? prior
            : { content, digest: digestOf(bytes) };
        if (!prior || behavior === "accepts-different") {
          held.set(key, retained);
        }
        return { accepted: true, status: 200, body: {}, retainedDigest: retained.digest };
      },
    },
  };
}

for (const [behavior, expected] of [
  ["keeps", "pass"],
  ["replaces", "fail"],
  ["accepts-different", "fail"],
  ["names-submission", "not-verified"],
] as const) {
  test(`5.10-4 from acknowledgments alone: a registry that ${behavior} gives ${expected}`, async () => {
    const results = await runLegacyFamilyAssertions(caseNamed("5.10-4/authorization-family-declaration-equivocation"), {
      families: { authorization: acknowledgingRegistry(behavior) },
    });
    const outcomes = Object.fromEntries(results.map((row) => [row.caseId.split("@").at(-1), row.outcome]));
    assert.equal(outcomes["5.10-4"] ?? results[0]?.outcome, expected, JSON.stringify(results));
    // A lower version kept as its own revision is shown by the same acknowledgments; one that names the submission is not.
    assert.equal(outcomes["5.10-4-mn"], behavior === "keeps" ? "pass" : outcomes["5.10-4-mn"], JSON.stringify(results));
    if (behavior === "names-submission") {
      assert.equal(outcomes["5.10-4-mn"], "not-verified", JSON.stringify(results));
    }
  });
}

test("AS-30d follows protected review refusals and judges only the matching callback", async () => {
  for (const variant of ["missing", "denied", "domain", "code"] as const) {
    const standIn = createAuthorizationStandIn();
    const review = standIn.review;
    assert.ok(review);
    let conclusions = 0;
    const authorization = {
      ...standIn,
      review: async (location: string, choice?: AuthorizationOwnerChoice) => {
        const chosen = choice?.streams?.[SELECTION_FIXTURE.stream];
        if (chosen && (chosen.timeRange?.since === "2026-01-11" ||
          (chosen.fields?.includes(SELECTION_FIXTURE.removable) &&
            !chosen.fields.includes(SELECTION_FIXTURE.minimum)))) {
          throw new ProductAnswer("authorization.review", { status: 403, body: { error: "access_denied" } });
        }
        return review(location, choice);
      },
      observeReviewEntry: async () => {
        conclusions++;
        if (variant === "missing") return new Response("unresolved");
        const location = new URL(standIn.client.redirectUri);
        if (variant === "domain") location.hostname = "unexpected.invalid";
        location.searchParams.set("state", CLIENT_REQUEST_STATE);
        location.searchParams.set("error", "access_denied");
        if (variant === "code") location.searchParams.set("code", "");
        return new Response(null, { status: 302, headers: { location: location.href } });
      },
    };
    const results = await runLegacyFamilyAssertions(caseNamed(UNMET_MINIMUM_CASE), {
      families: { authorization },
    });
    assert.equal(conclusions, 2, variant);
    const expected = variant === "denied" ? "pass" : variant === "code" ? "fail" : "not-verified";
    assert.ok(results.length > 0);
    for (const row of results) {
      assert.equal(legacyOutcomeName(row.outcome), expected, JSON.stringify(row));
    }
  }
});

// The owner's narrowing is Core 1250 MAY. A product whose owner page does not carry the edit through still owes the
// minimum duties on the plain review, and the records whose subject is the narrowing are not run rather than failed.
function withNarrowingAnswered(status: number, body: Record<string, unknown>) {
  const authorization = createAuthorizationStandIn();
  const review = authorization.review;
  assert.ok(review);
  return {
    ...authorization,
    review: async (location: string, choice?: AuthorizationOwnerChoice) => {
      const result = await review(location, choice);
      return result && choice?.streams
        ? {
            ...result,
            finish: async () =>
              new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
          }
        : result;
    },
  };
}

for (const [status, body] of [
  [409, { error: "stale_review" }],
  [400, { error: "invalid_request" }],
] as const) {
  test(`the minimum duties are judged on the plain review when the narrowing answers ${status} ${body.error}`, async () => {
    const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === MINIMA_EXCHANGE);
    assert.ok(testCase);
    const results = await runLegacyFamilyAssertions(testCase, {
      families: { authorization: withNarrowingAnswered(status, body) },
    });
    const byRecord = Object.fromEntries(results.map((row) => [row.caseId.split("@").at(-1), row]));
    for (const id of ["AS-30a", "6.11-9", "6.14-5", "6.15-4"]) {
      assert.equal(legacyOutcomeName(byRecord[id]?.outcome), "pass", `${id}: ${JSON.stringify(byRecord[id])}`);
    }
    for (const id of ["6.11-1a", "6.11-1b", "4.3-6a", "AS-30b", "AS-30c", "4.3-6b", "6.15-10", "6.15-11"]) {
      assert.match(JSON.stringify(byRecord[id]), /owner's narrowing is the subject/u, id);
      assert.notEqual(legacyOutcomeName(byRecord[id]?.outcome), "fail", id);
    }
    // 6.11-2 rests on the empty selection's access_denied, not on a carried edit, and the not-run records above do not touch it.
    assert.notEqual(legacyOutcomeName(byRecord["6.11-2"]?.outcome), "fail");
  });

  test(`AS-30d is not run, and names the owner's narrowing, when the approval answers ${status} ${body.error}`, async () => {
    const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === UNMET_MINIMUM_CASE);
    assert.ok(testCase);
    const results = await runLegacyFamilyAssertions(testCase, {
      families: { authorization: withNarrowingAnswered(status, body) },
    });
    assert.ok(results.length > 0);
    for (const row of results) {
      assert.notEqual(legacyOutcomeName(row.outcome), "fail", JSON.stringify(row));
      assert.notEqual(legacyOutcomeName(row.outcome), "pass", JSON.stringify(row));
      assert.match(JSON.stringify(row), /owner's narrowing is the subject/u);
    }
  });
}

const SERVED_RESOURCE = "https://rs.conformance.invalid";

for (const [server, takesNative, expected] of [
  // Two refusals alone do not show that the product takes none: the kit has to say so as well.
  ["holds connector sources only", () => false, "not-verified"],
  ["takes only its own resource", (id: string) => id === SERVED_RESOURCE, "pass"],
  ["takes any identifier", () => true, "fail"],
  ["refuses only a new kind for a source it holds", (id: string, held: string) => id !== held, "fail"],
  ["takes a source it holds under the other kind", (id: string, held: string) => id === held || id === SERVED_RESOURCE, "fail"],
  ["takes only a source it holds under the other kind", (id: string, held: string) => id === held, "fail"],
] as const) {
  test(`5.R936-2: a server that ${server} gives ${expected}`, async () => {
    const authorization = createAuthorizationStandIn();
    const declarations = authorization.declarations;
    assert.ok(declarations);
    let held = "";
    const result = await runLegacyFamilyCase(caseNamed("5.R936-2/authorization-family-provider-native-resource-binding"), {
      families: {
        authorization: {
          ...authorization,
          declarations: {
            ...declarations,
            servedResource: async () => SERVED_RESOURCE,
            submit: async (document: Readonly<Record<string, unknown>>) => {
              const { id, kind } = document.source as { id: string; kind: string };
              if (kind === "connector") held = id;
              return kind === "connector" || takesNative(id, held)
                ? { accepted: true, status: 200, body: {} }
                : { accepted: false, status: 400, errorCode: "untrusted_source", body: {} };
            },
          },
        },
      },
    });
    assert.equal(result.outcome, expected, JSON.stringify(result));
  });
}
