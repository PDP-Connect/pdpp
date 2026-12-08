// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFault, AuthorizationReview } from "../src/harness/families/authorization.ts";
import { AUTHORIZATION_FAULTS, AUTHORIZATION_MEMORY_LIMIT } from "../src/harness/families/authorization.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { assertionId, familyPlanItems, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { AUTHORIZATION_CASES, AUTHORIZATION_EVIDENCE_GAPS } from "../src/tests/authorization-family.ts";

const DECLARATION_CONTROL = /declaration admission control/iu;
const OWNER_ELIGIBILITY_CONTROL = /owner eligibility control/iu;
const REQUIRES_NO_FIELD = /requires no field/u;
const subject = { id: "In-process Authorization Server", version: "0.1", limits: [AUTHORIZATION_MEMORY_LIMIT] };
const plan = AUTHORIZATION_CASES.flatMap(familyPlanItems);
const cites = (testCase: FamilyCase<"authorization">, fault: string) =>
  testCase.requirements.some(({ id }) => id === fault);

// Pin the supported fixture's evidence gaps independently of case-judgements.ts.
const EXPECTED_UNJUDGED: Readonly<Record<string, readonly string[]>> = {
  // Core 2515: PAR admission does not correlate resolution and issuance to the same retained declaration.
  "AS-2a/authorization-family-public-capabilities": ["AS-2b", "AS-2c", "AS-2d"],
  // Core 2518: the OAuth mapping alone does not identify the binding-neutral Source verdict.
  "AS-5a/authorization-family-one-selection-form": ["AS-5a"],
  "AS-6a/authorization-family-extension-purpose": ["AS-6c"],
  "AS-22a/authorization-family-closed-declaration-enums-and-languages": ["AS-22c"],
  // Core 1477: a MUST NOT about rebuilding facts from current configuration; the stand-in's configuration does not change between load and read.
  "AS-21a/authorization-family-invalid-persisted-state-fails-closed": ["7-1477-1"],
  // Core 2543: acceptance/rejection alone does not compare issued bounds for value and type.
  "AS-27b/authorization-family-typed-time-bounds": ["AS-27e"],
  "AS-28a/authorization-family-reviewed-time-meaning-and-bounds": ["AS-28b"],
  // Core 6.R1289-1, 6.R1296-1 and 6.R1299-1: processing-variant and app-offered statements have no stand-in surface.
  "AS-45/authorization-family-post-ending-disclosure": ["6.R1289-1", "6.R1296-1", "6.R1299-1"],
  // Core AS-36a to AS-37e, 6.8-22-mn and the instruction records: each needs a processing input the stand-in does not supply.
  "AS-36d/authorization-family-no-implicit-processing-authority": [
    "6.8-22-mn",
    "7-1650-0",
    "AS-36a",
    "AS-36b",
    "AS-36c",
    "AS-36e",
    "AS-36f",
    "AS-36g",
    "AS-37a",
    "AS-37c",
    "AS-37d",
    "AS-37e",
    "C7-3",
    "C7-4",
    "C7-7",
  ],
  // Core 2545: grantors[].id and the ID Token sub are not observed by this exchange (AS-29a); AS-29b's reversal clause is not probed.
  "AS-29a/authorization-family-pairwise-identifiers": ["7-1398-5", "7.4-2b", "AS-29a", "AS-29b", "AS-29c", "AS-29d"],
  "AS-34a/authorization-family-localized-display-binding": ["AS-34d"],
  // Core 6.R1033-1-m is a MAY and 6.R1033-2 governs a domain-control status this stand-in never presents.
  "6.R1032-1/authorization-family-trust-signal-and-logo-rendering": ["6.R1033-1-m", "6.R1033-2"],
  "AS-46a/authorization-family-narrowing-by-revoke-and-reissue": ["AS-46a", "AS-46b", "AS-46d"],
  "AS-48a/authorization-family-retrieval-policy-audit": ["AS-48b", "AS-48c"],
  "AS-56a/authorization-family-independent-recipient-disclosure": ["AS-56d"],
};
const expectedUnjudged = (testCase: FamilyCase<"authorization">) => EXPECTED_UNJUDGED[testCase.caseId] ?? [];
// Conditional records the stand-in's issued grant shows absent their Core condition: not applicable on that grant.
const NOT_APPLICABLE_ON_STAND_IN = ["7-1389-5", "7-1391-6"] as const;
const isNotApplicableOnStandIn = (caseId: string) =>
  NOT_APPLICABLE_ON_STAND_IN.some((record) => caseId.endsWith(`@${record}`));

test("authorization fixture leaves only the independently enumerated duties unjudged", () => {
  const observed = Object.fromEntries(
    AUTHORIZATION_CASES.flatMap((testCase) => {
      const ids = Object.keys(testCase.unjudged ?? {}).sort((left, right) => left.localeCompare(right));
      return ids.length === 0 ? [] : [[testCase.caseId, ids]];
    })
  );
  assert.deepEqual(observed, EXPECTED_UNJUDGED);
});

async function run(testCase: FamilyCase<"authorization">, fault?: AuthorizationFault) {
  // Only the case that issues a permission needs a target that supports one; AS-14a assumes none is advertised.
  const authorization = createAuthorizationStandIn(undefined, {
    supportsProcessingPermission: testCase.requirements[0]?.id === "AS-36d",
  });
  authorization.fault(fault);
  if (testCase.verdict !== "per-record" && !testCase.unjudged) {
    return await runFamilyCase(testCase, { families: { authorization } });
  }
  // A case that states its records apart fails when any record fails and passes only when every one passes.
  // A record the case declares it does not judge is Not verified by design; it neither passes nor fails the case.
  const unjudged = new Set(
    testCase.requirements
      .filter(({ id }) => expectedUnjudged(testCase).includes(id))
      .map((record) => assertionId(testCase, record))
  );
  const results = (await runFamilyAssertions(testCase, { families: { authorization } })).filter(
    ({ caseId }) => !unjudged.has(caseId)
  );
  // A not-applicable record neither passes nor fails the case: a case that passes its other records passes.
  const chosen =
    results.find(({ outcome }) => outcome === "fail") ??
    results.find(({ outcome }) => outcome !== "pass" && outcome !== "not-applicable") ??
    results.find(({ outcome }) => outcome === "pass") ??
    results[0];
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
              supportsProcessingPermission: testCase.requirements[0]?.id === "AS-36d",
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
  for (const result of results) {
    if (unobserved.has(result.caseId)) {
      assert.ok(result.outcome === "not-verified" && result.cause === "suite", JSON.stringify(result));
    } else if (!(result.outcome === "not-applicable" && isNotApplicableOnStandIn(result.caseId))) {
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

// A fault that drops the minimum leaves a below-minimum selection accepted, so the case that watches the
// refusal of such a selection also sees the wrong decision. Other shared observations are listed below.
const ALSO_OBSERVED_BY: Readonly<Record<string, readonly string[]>> = {
  // The binding-neutral AS-5a record stays unjudged; AS-5b and AS-5c observe its OAuth refusal (Core 2518).
  "AS-5a": ["AS-5a/authorization-family-one-selection-form"],
  "AS-30a": ["AS-30d/authorization-family-unmet-minimum-is-access-denied"],
  // The AS-27b fault accepts a publicly invalid time bound, which is the probe AS-27c refuses, so AS-27c also sees it.
  "AS-27b": ["AS-27c/authorization-family-public-validation-error-only-for-public-invalidity"],
  // Answering the owner-dependent request with the public error is also a client-visible reason for the owner's private state.
  "AS-27c": ["AS-27d/authorization-family-owner-declaration-failure-is-eligibility"],
  // The fixture's historical AS-46a switch removes the narrowing disposition disclosure
  // in Core 2562; it is witnessed under AS-46c, not the security-revocation duty AS-46a.
  "AS-46a": ["AS-46a/authorization-family-narrowing-by-revoke-and-reissue"],
  // The AS-14a fault accepts an unsupported permission, which the AS-33 metadata case refuses (Core 6.9).
  "AS-14a": ["AS-33/authorization-family-detail-metadata"],
  // Core 6.R1091-2: a review that omits the purpose description also loses the purpose text the inert-sink case reads.
  // It also changes the reviewed description: the exact-review case sees the review change between approval and retention, and
  // the commitments case sees a recipient commitment missing from the review.
  "6.R1091-2": [
    "5.10-8/authorization-family-inert-client-review-text",
    "AS-15a/authorization-family-exact-review-and-stale-approval",
    "AS-31a/authorization-family-request-commitments-and-retention-shape",
  ],
  // Core 7-1379-5: a retained client_display that differs from the reviewed one also breaks the exact-review case.
  "7-1379-5": ["AS-15a/authorization-family-exact-review-and-stale-approval"],
  // The 6.9-7 fault advertises and accepts the reserved identifier, which the AS-14a processing case also observes.
  "6.9-7": ["AS-14a/authorization-family-closed-processing-permissions"],
  // The AS-29a record is unjudged for its pass, but a shared identifier between clients still fails it (fail wins).
  "AS-29a": ["AS-29a/authorization-family-pairwise-identifiers"],
  // Review-side and grant-side faults that change terms the grant also carries: the cases that compare the
  // review with the issued grant, or the artifact with the review, observe the same disagreement.
  "7.2-6": [
    "AS-4/authorization-family-expanded-wildcard-and-preset",
    "AS-16a/authorization-family-retained-declaration-through-issuance",
  ],
  "6.16-11": ["AS-31a/authorization-family-request-commitments-and-retention-shape"],
  "6.16-21": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
  "7.2-8": ["AS-31a/authorization-family-request-commitments-and-retention-shape"],
  "7.2-9": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
  "7.2-12": ["AS-15a/authorization-family-exact-review-and-stale-approval"],
  // AS-5c sends a stream with neither fields nor view, the same invalid shape the 6.R1210-1 fault accepts (Core 6.R1210-1).
  "6.R1210-1": ["AS-5a/authorization-family-one-selection-form"],
  // Core 6.R1034-2 renders the client's logo in consent; the trust case judges that logo as Core 6.R1034-1 does.
  "6.R1034-2": ["6.R1032-1/authorization-family-trust-signal-and-logo-rendering"],
};

// Cases that cite a record but read another surface than the fault changes, so the fault leaves them passing: the record
// is judged by more than one case, and the report fails it when either case fails (see pdpp-suite-r2-integration.test.ts).
// AS-3a reads the client_display and policy_uri of the issued grant; the consent faults change the retained consent artifact.
const READS_ANOTHER_SURFACE: Readonly<Record<string, readonly string[]>> = {
  "7-1379-5": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
  "7-1379-7": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
};

// AS-3a judges the issued grant for a purpose code outside Appendix A (7-1383-5). Under AS-6a the server issues no such
// grant to inspect, so that record is not verified (its target did not issue it) rather than passed; AS-6a itself fails.
const UNOBSERVABLE_UNDER: Readonly<Record<string, readonly string[]>> = {
  "AS-6a": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
};

for (const pushedRequests of [true, false]) {
  test(`the selection-form fault is observed only at its judged OAuth duties (PAR: ${pushedRequests})`, async () => {
    const testCase = AUTHORIZATION_CASES.find(
      ({ caseId }) => caseId === "AS-5a/authorization-family-one-selection-form"
    );
    assert.ok(testCase);
    const authorization = createAuthorizationStandIn(undefined, { pushedRequests });
    authorization.fault("AS-5a");
    const results = await runFamilyAssertions(testCase, { families: { authorization } });
    const outcomes = Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]));
    assert.deepEqual(outcomes, { "AS-5a": "not-verified", "AS-5b": "fail", "AS-5c": "fail" });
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
          !expectedUnjudged(testCase).includes(fault) &&
          READS_ANOTHER_SURFACE[fault]?.includes(testCase.caseId) !== true) ||
        ALSO_OBSERVED_BY[fault]?.includes(testCase.caseId) === true;
      const judgesNone = testCase.requirements.every(({ id }) => expectedUnjudged(testCase).includes(id));
      const baseline = judgesNone ? "not-verified" : "pass";
      const unobservableOutcome =
        UNOBSERVABLE_UNDER[fault]?.includes(testCase.caseId) === true ? "not-verified" : baseline;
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
    const results = await runFamilyAssertions(DETAIL_METADATA, { families: { authorization } });
    const outcomes = Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]));
    const expected = Object.fromEntries(
      DETAIL_METADATA.requirements.map(({ id }) => [id, failing.includes(id) ? "fail" : "pass"])
    );
    assert.deepEqual(outcomes, expected);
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
    const results = await runFamilyAssertions(testCase, { families: { authorization } });
    const own = results.find(({ caseId }) => caseId.endsWith("@AS-3b"));
    assert.ok(own, JSON.stringify(results));
    assert.notEqual(own.outcome, "pass", JSON.stringify(own));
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
const COMBINED = ["AS-30a", "AS-30b", "AS-30c"] as const;
for (const [fault, failing] of [
  ["6.11-1a", ["6.11-1a", "6.11-1b", "4.3-6a", ...COMBINED]],
  ["6.11-1b", ["6.11-1a", "6.11-1b", "4.3-6a", ...COMBINED]],
  ["6.11-2", ["6.11-2"]],
  ["6.11-9", ["6.11-9"]],
  ["6.14-5", ["6.14-5", ...COMBINED]],
  ["6.15-4", ["6.15-4", ...COMBINED]],
  ["6.15-10", ["6.15-10", ...COMBINED]],
  ["AS-30a", ["6.15-11", ...COMBINED]],
] as const) {
  test(`the ${fault} fault fails exactly ${failing.join(", ")} in the minimum exchange`, async () => {
    const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === MINIMA_EXCHANGE);
    assert.ok(testCase);
    const authorization = createAuthorizationStandIn(undefined, {});
    authorization.fault(fault as AuthorizationFault);
    const results = await runFamilyAssertions(testCase, { families: { authorization } });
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
  const results = await runFamilyAssertions(testCase, { families: { authorization: createAuthorizationStandIn() } });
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
  const results = await runFamilyAssertions(testCase, { families: { authorization } });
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
  const stand = createAuthorizationStandIn();
  const review: NonNullable<typeof stand.review> = (location, choice) => {
    const narrowed = Object.fromEntries(
      Object.entries(choice?.streams ?? {}).map(([name, chosen]) => [
        name,
        chosen === null
          ? null
          : { ...chosen, fields: (chosen.fields ?? []).filter((field) => field !== FIXTURE.outside) },
      ])
    );
    return stand.review?.(location, choice ? { ...choice, streams: narrowed } : choice) ?? Promise.resolve(null);
  };
  return new Proxy(stand, { get: (target, name) => (name === "review" ? review : Reflect.get(target, name)) });
}

test("AS-30d is not failed by an unrelated over-ceiling acceptance; the ceiling record owns that failure", async () => {
  const results = (
    await Promise.all(
      AUTHORIZATION_CASES.map((testCase) =>
        runFamilyAssertions(testCase, { families: { authorization: acceptingOverCeiling() } })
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

/** The stand-in, with the pushed-request reply and the owner review each editable once the owner state is private. */
function withOwnerDeclaration(edit: {
  readonly reply?: (response: Response) => Promise<Response>;
  readonly review?: (review: AuthorizationReview) => AuthorizationReview;
}) {
  const stand = createAuthorizationStandIn();
  const state: { owner: boolean } = { owner: false };
  const { review } = stand;
  assert.ok(review);
  return {
    ...stand,
    request: async (request: Request) => {
      const response = await stand.request(request);
      return state.owner && edit.reply !== undefined ? edit.reply(response) : response;
    },
    review: async (location: string, choice?: Parameters<typeof review>[1]) => {
      const reviewed = await review(location, choice);
      return reviewed && state.owner && edit.review ? edit.review(reviewed) : reviewed;
    },
    controls: {
      ...stand.controls,
      setEligibility: async (value: Parameters<typeof stand.controls.setEligibility>[0]) => {
        await stand.controls.setEligibility(value);
        state.owner = value === "temporal-capability";
      },
    },
  };
}

test("AS-27d passes the clean stand-in", async () => {
  const authorization = withOwnerDeclaration({});
  assert.equal((await runFamilyCase(OWNER_DECLARATION, { families: { authorization } })).outcome, "pass");
});

test("AS-27d fails a target that leaks the declaration-specific reason to the client before review", async () => {
  const authorization = withOwnerDeclaration({
    reply: async (response) => {
      if (response.status !== 201 && response.status !== 302) {
        return response;
      }
      const leak = "consent_time_field is missing from the declaration";
      return response.status === 201
        ? Response.json({ ...((await response.json()) as object), warning: leak }, { status: 201 })
        : new Response(null, { status: 302, headers: { ...Object.fromEntries(response.headers), "x-reason": leak } });
    },
  });
  assert.equal((await runFamilyCase(OWNER_DECLARATION, { families: { authorization } })).outcome, "fail");
});

test("AS-27d fails a target that drops the failure from the owner's review", async () => {
  const authorization = withOwnerDeclaration({
    review: ({ eligibilityExplanation: _dropped, ...kept }) => kept,
  });
  assert.equal((await runFamilyCase(OWNER_DECLARATION, { families: { authorization } })).outcome, "fail");
});

test("AS-27d is Not verified without the eligibility control, naming it", async () => {
  const stand = createAuthorizationStandIn();
  const { setEligibility: _removed, ...controls } = stand.controls;
  const result = await runFamilyCase(OWNER_DECLARATION, {
    families: { authorization: { ...stand, controls } as unknown as typeof stand },
  });
  assert.equal(result.outcome, "not-verified");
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
  assert.equal((await runFamilyCase(TIME_DECLARATION, { families: { authorization: everything } })).outcome, "fail");
  // Refusing every declaration fails the valid control, so a blanket refusal is no pass either.
  const nothing = withDeclarations(async () => "rejected");
  assert.equal((await runFamilyCase(TIME_DECLARATION, { families: { authorization: nothing } })).outcome, "fail");
});

test("AS-27a fails a target that retains a refused declaration, so the repair at the same revision is not admitted", async () => {
  const stand = createAuthorizationStandIn();
  const { declarations } = stand;
  assert.ok(declarations);
  const refusedButRetained = new Set<string>();
  const authorization = {
    ...stand,
    declarations: {
      ...declarations,
      admit: async (document: unknown) => {
        const revision = String((document as { declaration_version?: unknown }).declaration_version);
        const result = await declarations.admit(document);
        if (result === "rejected") {
          refusedButRetained.add(revision);
          return result;
        }
        return refusedButRetained.has(revision) ? "rejected" : result;
      },
    },
  };
  assert.equal((await runFamilyCase(TIME_DECLARATION, { families: { authorization } })).outcome, "fail");
});

test("AS-27a is Not verified without a declaration admission control, naming it", async () => {
  const { declarations: _omitted, ...authorization } = createAuthorizationStandIn();
  const result = await runFamilyCase(TIME_DECLARATION, { families: { authorization } });
  assert.equal(result.outcome, "not-verified");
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
  assert.equal((await runFamilyCase(PUBLIC_ERROR, { families: { authorization } })).outcome, "fail");
});

test("AS-27c fails a target that accepts a publicly invalid bound once the owner state differs", async () => {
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
  assert.equal((await runFamilyCase(PUBLIC_ERROR, { families: { authorization } })).outcome, "fail");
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
  const results = await runFamilyAssertions(TIME_TYPE, { families: { authorization } });
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@AS-27f"))?.outcome, "fail");
});

test("AS-51c is Not verified without a control that declares a stream with no required field, naming it", async () => {
  const stand = createAuthorizationStandIn();
  const { declareEmptyRequiredFloor: _omitted, ...controls } = stand.controls;
  const result = await runFamilyCase(EMPTY_FLOOR, { families: { authorization: { ...stand, controls } } });
  assert.equal(result.outcome, "not-verified");
  assert.match(JSON.stringify(result), REQUIRES_NO_FIELD);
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
  assert.equal((await runFamilyCase(EMPTY_FLOOR, { families: { authorization } })).outcome, "fail");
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
  assert.equal((await runFamilyCase(EMPTY_FLOOR, { families: { authorization } })).outcome, "fail");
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
  assert.equal((await runFamilyCase(FROZEN_FLOOR, { families: { authorization } })).outcome, "fail");
});

test("AS-51d is Not verified without a refresh token or a declaration revision control", async () => {
  const stand = createAuthorizationStandIn();
  const { publishNextDeclaration: _omitted, ...controls } = stand.controls;
  const result = await runFamilyCase(FROZEN_FLOOR, { families: { authorization: { ...stand, controls } } });
  assert.equal(result.outcome, "not-verified");
});

// ---- AS-36d: a supported processing permission is issued exactly as requested, or the request is refused.

const PROCESSING_PERMISSION = /processing permission/u;
const processingCase = () => {
  const found = AUTHORIZATION_CASES.find(({ requirements }) => requirements[0]?.id === "AS-36d");
  assert.ok(found);
  return found;
};
const by = (results: Awaited<ReturnType<typeof runFamilyAssertions>>) =>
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
  const results = by(await runFamilyAssertions(processingCase(), { families: { authorization: stand } }));
  assert.equal(results["AS-36d"]?.outcome, "pass", JSON.stringify(results["AS-36d"]));
  assert.equal(results["6.8-24b"]?.outcome, "pass", JSON.stringify(results["6.8-24b"]));
});

test("AS-36d is Not verified, naming the missing permission fixture, when the target supplies none", async () => {
  const stand = createAuthorizationStandIn();
  assert.equal(stand.processingPermission, undefined);
  const results = by(await runFamilyAssertions(processingCase(), { families: { authorization: stand } }));
  assert.equal(results["AS-36d"]?.outcome, "not-verified", JSON.stringify(results["AS-36d"]));
  assert.match(JSON.stringify(results["AS-36d"]), PROCESSING_PERMISSION);
  assert.equal(results["6.8-24b"]?.outcome, "pass", JSON.stringify(results["6.8-24b"]));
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
    const results = by(await runFamilyAssertions(processingCase(), { families: { authorization: family } }));
    assert.equal(results["AS-36d"]?.outcome, "fail", JSON.stringify(results["AS-36d"]));
    assert.equal(results["6.8-24b"]?.outcome, "pass", JSON.stringify(results["6.8-24b"]));
  });
}
