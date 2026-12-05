// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFault } from "../src/harness/families/authorization.ts";
import { AUTHORIZATION_FAULTS, AUTHORIZATION_MEMORY_LIMIT } from "../src/harness/families/authorization.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { assertionId, familyPlanItems, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { AUTHORIZATION_CASES, AUTHORIZATION_EVIDENCE_GAPS } from "../src/tests/authorization-family.ts";

const subject = { id: "In-process Authorization Server", version: "0.1", limits: [AUTHORIZATION_MEMORY_LIMIT] };
const plan = AUTHORIZATION_CASES.flatMap(familyPlanItems);
const cites = (testCase: FamilyCase<"authorization">, fault: string) =>
  testCase.requirements.some(({ id }) => id === fault);

async function run(testCase: FamilyCase<"authorization">, fault?: AuthorizationFault) {
  // Only the case that issues a permission needs a target that supports one; AS-14a assumes none is advertised.
  const authorization = createAuthorizationStandIn(undefined, {
    supportsProcessingPermission: testCase.requirements[0]?.id === "AS-36d",
  });
  authorization.fault(fault);
  if (testCase.verdict !== "per-record") {
    return await runFamilyCase(testCase, { families: { authorization } });
  }
  // A case that states its records apart fails when any record fails and passes only when every one passes.
  const results = await runFamilyAssertions(testCase, { families: { authorization } });
  const chosen =
    results.find(({ outcome }) => outcome === "fail") ??
    results.find(({ outcome }) => outcome !== "pass") ??
    results[0];
  assert.ok(chosen);
  return { ...chosen, caseId: testCase.caseId };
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

for (const fault of AUTHORIZATION_FAULTS) {
  test(`the ${fault} fault fails exactly the authorization cases that cite it`, async () => {
    const results = await Promise.all(AUTHORIZATION_CASES.map((testCase) => run(testCase, fault)));
    for (const [index, result] of results.entries()) {
      const testCase = AUTHORIZATION_CASES[index];
      assert.ok(testCase);
      assert.equal(result.outcome, cites(testCase, fault) ? "fail" : "pass", JSON.stringify(result));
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
const MALFORMED_CASE = "AS-53a/authorization-family-omission-and-required-ineligibility";
for (const [fault, failing, passing] of [
  ["AS-30d", MINIMA_CASE, MALFORMED_CASE],
  ["AS-30e", MALFORMED_CASE, MINIMA_CASE],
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
