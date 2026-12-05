// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFault } from "../src/harness/families/authorization.ts";
import { AUTHORIZATION_FAULTS, AUTHORIZATION_MEMORY_LIMIT } from "../src/harness/families/authorization.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { assertionId, familyPlanItems, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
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

// A fault that drops the minimum leaves a below-minimum selection accepted, so the case that watches the
// refusal of such a selection also sees the wrong decision. No other fault has such a second observer.
const ALSO_OBSERVED_BY: Readonly<Record<string, readonly string[]>> = {
  "AS-30a": ["AS-30d/authorization-family-unmet-minimum-is-access-denied"],
};

for (const fault of AUTHORIZATION_FAULTS) {
  test(`the ${fault} fault fails exactly the authorization cases that cite it`, async () => {
    const results = await Promise.all(AUTHORIZATION_CASES.map((testCase) => run(testCase, fault)));
    for (const [index, result] of results.entries()) {
      const testCase = AUTHORIZATION_CASES[index];
      assert.ok(testCase);
      const observes = cites(testCase, fault) || ALSO_OBSERVED_BY[fault]?.includes(testCase.caseId) === true;
      assert.equal(result.outcome, observes ? "fail" : "pass", JSON.stringify(result));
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
    const result = await runFamilyCase(testCase, { families: { authorization } });
    assert.notEqual(result.outcome, "pass", JSON.stringify(result));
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
