// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { OWNER_QUERY_FAULTS } from "../src/harness/families/resources.ts";
import { compareCodePoints } from "../src/harness/record-order.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { object, rows } from "../src/tests/resource-family-kit.ts";
import { OWNER_QUERY_CASES } from "../src/tests/resource-family-owner-query.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";

test("owner filter status and structured error are judged independently", async () => {
  const testCase = OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2257a"));
  assert.ok(testCase);
  await behind(
    {
      edit: ({ url }, answer) => {
        if (!url.searchParams.has("filter[pdpp_probe_missing]")) {
          return answer;
        }
        const body = parsed(answer);
        return json(answer, { ...body, error: { ...object(body.error), type: "permission_error" } });
      },
    },
    async (family) => {
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      assert.deepEqual(
        results.map(({ outcome }) => outcome),
        ["pass", "fail"]
      );
    }
  );
});

test("owner metadata publishes a view that the owner can use to read records", async () => {
  const peer = await startResourceStandIn();
  try {
    const path = `${peer.queryBase}/streams/${peer.fixture.cast.streams.primary}`;
    const headers = { Authorization: `Bearer ${peer.ownerToken}`, "PDPP-Version": "0.1" };
    const metadata = await (await fetch(path, { headers })).json();
    assert.ok(rows(object(metadata).views).some((view) => object(view).id === "basic"));
    const listing = await fetch(`${path}/records?view=basic`, { headers });
    assert.equal(listing.status, 200);
    assert.ok(rows(object(await listing.json()).data).length > 0);
  } finally {
    await peer.close();
  }
});

const ALSO_FAILS: Readonly<Partial<Record<ResourceFault, readonly string[]>>> = {
  "8.L2222b": ["8.L2223d"],
  "8.L2235a": ["8.L2257a"],
  "8.L2241b": ["RS-22d"],
  "8.L2243a": ["8.L2415a"],
  "RS-22d": ["8.L2241b"],
};

async function run(testCase: FamilyCase<"resources">, fault?: ResourceFault) {
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    return await runFamilyAssertions(testCase, { families: { resources: peer } });
  } finally {
    await peer.close();
  }
}

test("the clean stand-in passes all 18 owner-query records registered in the resource-server plan", async () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const records = OWNER_QUERY_CASES.flatMap(({ requirements }) => requirements.map(({ id }) => id));
  assert.equal(new Set(records).size, 18);
  for (const id of records) {
    const entry = plan.entries.find(({ record }) => record.id === id);
    assert.ok(entry);
    const planned = entry.kind === "declared" ? entry.underlying : entry;
    assert.equal(planned.kind, "cases", id);
  }
  for (const testCase of OWNER_QUERY_CASES) {
    for (const result of await run(testCase)) {
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  }
});

const existingCases = (FAMILY_CASES.resources ?? []).filter((item) => !OWNER_QUERY_CASES.includes(item));

async function existingOutcomes(fault?: ResourceFault) {
  const results: Record<string, string> = {};
  for (const testCase of existingCases) {
    // biome-ignore lint/performance/noAwaitInLoops: keep stand-in server creation bounded through the fault matrix.
    const assertions = await run(testCase, fault);
    for (const { caseId, outcome } of assertions) {
      results[caseId] = outcome;
    }
  }
  return results;
}

let baseline: ReturnType<typeof existingOutcomes> | undefined;

function cleanExistingOutcomes() {
  baseline ??= existingOutcomes();
  return baseline;
}

for (const fault of OWNER_QUERY_FAULTS) {
  test(`the owner fault ${fault} fails exactly its records`, async () => {
    const ownerOutcomes = (await Promise.all(OWNER_QUERY_CASES.map((testCase) => run(testCase, fault)))).flat();
    const failed = ownerOutcomes.filter(({ outcome }) => outcome === "fail");
    assert.deepEqual(
      failed.map(({ caseId }) => caseId.split("@")[1] ?? caseId.split("/")[0] ?? caseId).sort(compareCodePoints),
      [fault, ...(ALSO_FAILS[fault] ?? [])].sort(compareCodePoints),
      JSON.stringify(ownerOutcomes.filter(({ outcome }) => outcome !== "pass"))
    );
    assert.deepEqual(
      ownerOutcomes.filter(({ outcome }) => outcome === "not-verified"),
      []
    );
    const clean = await cleanExistingOutcomes();
    const counts = "8.L2071a/stream-list-counts-match-token-scope";
    assert.equal(clean[counts], "pass");
    // An out-of-scope record also makes the owner listing disagree with its reported count.
    const expected = fault === "8.L2236a" ? { ...clean, [counts]: "fail" } : clean;
    assert.deepEqual(await existingOutcomes(fault), expected);
  });
}
