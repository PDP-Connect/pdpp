// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The third-round grant-shape records of the authorization server: the ones the complete-grant exchange, the
// independent-grant exchange and the resource-key exchange now decide. Each record is proved two ways: the plan
// counts it as decided by a case (not a suite gap), and a seeded fault that breaks only the row it names fails that
// record while a neighbour it should not touch still passes. Conditional records are not applicable when the issued
// grant shows their Core condition absent, and the stand-in's grant is the evidence for that.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Detail = Record<string, unknown>;

const isToken = (request: Request) => request.method === "POST" && new URL(request.url).pathname === "/token";

/** The stand-in, with the grant of every successful token response rewritten by `change`. */
function grantRewrite(change: (grant: Detail) => void): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  return {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      if (!(isToken(request) && response.status === 200)) {
        return response;
      }
      const body = (await response.clone().json()) as Detail;
      const details = body.authorization_details as readonly Detail[] | undefined;
      const grant = details?.[0]?.grant as Detail | undefined;
      if (!grant) {
        return response;
      }
      change(grant);
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
}

/** The outcome of the record `recordId` that the case `caseId` cites. */
async function outcomeOf(caseId: string, recordId: string, family: AuthorizationFamily) {
  const testCase = AUTHORIZATION_CASES.find((candidate) => candidate.caseId.startsWith(`${caseId}/`));
  assert.ok(testCase, caseId);
  const results = await runFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.find(({ caseId: id }) => id.endsWith(`@${recordId}`));
  assert.ok(own, `${caseId} has no result for ${recordId}: ${JSON.stringify(results)}`);
  return legacyOutcomeName(own.outcome);
}

/** The streams of an issued grant. */
function streamsOf(grant: Detail): Detail[] {
  return (grant.streams as Detail[] | undefined) ?? [];
}

/** The records this change closes, each with the case that decides it. */
const CLOSED: readonly { readonly record: string; readonly case: string }[] = [
  { record: "7-1375-5", case: "AS-3a" },
  { record: "7-1376-4", case: "AS-24a" },
  { record: "7-1383-5", case: "AS-3a" },
  { record: "7-1385-4", case: "AS-3a" },
  { record: "7-1389-5", case: "AS-3a" },
  { record: "7-1391-6", case: "AS-3a" },
  { record: "7-1403-4", case: "AS-11a" },
  { record: "7-1403-5", case: "AS-11a" },
];

test("the plan counts each closed record as decided by a case, not as a suite gap", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  for (const { record } of CLOSED) {
    const entry = plan.entries.find((candidate) => candidate.record.id === record);
    assert.ok(entry, record);
    assert.notEqual(entry.kind, "gap", `${record} is still a suite gap`);
  }
});

test("each closed record passes on the conforming stand-in, or is not applicable on the grant it issued", async () => {
  const expected: Record<string, "pass" | "not-applicable" | "not-verified"> = {
    "7-1375-5": "pass",
    "7-1376-4": "pass",
    "7-1383-5": "pass",
    "7-1385-4": "pass",
    "7-1389-5": "not-applicable",
    "7-1391-6": "not-applicable",
    "7-1403-4": "pass",
    // Core 1403 says resources appear only with exactly one handle; the fixture never requests several, so a pass would be vacuous.
    "7-1403-5": "not-verified",
  };
  const outcomes = await Promise.all(
    CLOSED.map(({ record, case: caseId }) => outcomeOf(caseId, record, createAuthorizationStandIn()))
  );
  for (const [index, { record }] of CLOSED.entries()) {
    assert.equal(outcomes[index], expected[record], record);
  }
});

// Each seeded fault breaks one row. The named record fails; the neighbour it should not touch still passes.
const GRANT_FAULTS: readonly {
  readonly label: string;
  readonly caseId: string;
  readonly fails: string;
  readonly neighbour: string;
  readonly neighbourCase: string;
  readonly change: (grant: Detail) => void;
}[] = [
  {
    label: "a grant version other than 0.1.0",
    caseId: "AS-3a",
    fails: "7-1375-5",
    neighbour: "7-1384-4",
    neighbourCase: "AS-3a",
    change: (grant) => {
      grant.version = "0.2.0";
    },
  },
  {
    label: "a grant_id that two independent approvals share",
    caseId: "AS-24a",
    fails: "7-1376-4",
    neighbour: "7-1375-5",
    neighbourCase: "AS-3a",
    change: (grant) => {
      grant.grant_id = "fixed-grant-identifier";
    },
  },
  {
    label: "a grant for a purpose code outside Appendix A that omits purpose_description",
    caseId: "AS-3a",
    fails: "7-1383-5",
    neighbour: "7-1375-5",
    neighbourCase: "AS-3a",
    change: (grant) => {
      grant.purpose_description = undefined;
    },
  },
  {
    label: "a processing permission that is not an absolute URI",
    caseId: "AS-3a",
    fails: "7-1385-4",
    neighbour: "7-1375-5",
    neighbourCase: "AS-3a",
    change: (grant) => {
      grant.processing_permissions = ["relative-permission"];
    },
  },
  {
    label: "the AI training permission issued without expires_at",
    caseId: "AS-3a",
    fails: "7-1389-5",
    neighbour: "7-1375-5",
    neighbourCase: "AS-3a",
    change: (grant) => {
      grant.processing_permissions = ["https://pdpp.dev/processing/ai_training"];
      grant.expires_at = undefined;
    },
  },
  {
    label: "an extension that names a stream the Core rows do not authorize",
    caseId: "AS-3a",
    fails: "7-1391-6",
    neighbour: "7-1375-5",
    neighbourCase: "AS-3a",
    change: (grant) => {
      grant.extensions = { "https://example.invalid/profile": { streams: [{ name: "other_stream" }] } };
    },
  },
  {
    label: "a resource key rewritten away from its canonical string",
    caseId: "AS-11a",
    fails: "7-1403-4",
    neighbour: "7-1403-5",
    neighbourCase: "AS-11a",
    change: (grant) => {
      for (const row of streamsOf(grant)) {
        if (row.resources !== undefined) {
          row.resources = ["not-the-canonical-key"];
        }
      }
    },
  },
  {
    label: "a resource-scoped stream that lists two instance handles",
    caseId: "AS-11a",
    fails: "7-1403-5",
    neighbour: "7-1403-4",
    neighbourCase: "AS-11a",
    change: (grant) => {
      for (const row of streamsOf(grant)) {
        if (row.resources !== undefined) {
          row.instance_ids = ["handle-one", "handle-two"];
        }
      }
    },
  },
];

for (const fault of GRANT_FAULTS) {
  test(`${fault.fails} fails for ${fault.label}, and ${fault.neighbour} still passes`, async () => {
    assert.equal(await outcomeOf(fault.caseId, fault.fails, grantRewrite(fault.change)), "fail");
    // 7-1403-5's only-when clause is never triggered by the fixture, so unfaulted it is Not verified, not a pass.
    const untouched = fault.neighbour === "7-1403-5" ? "not-verified" : "pass";
    assert.equal(await outcomeOf(fault.neighbourCase, fault.neighbour, grantRewrite(fault.change)), untouched);
  });
}
