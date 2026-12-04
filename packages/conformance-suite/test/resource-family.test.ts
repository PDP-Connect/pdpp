// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { RESOURCE_FAULTS } from "../src/harness/families/resources.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import type { ResourceNames } from "../src/harness/standins/resources-data.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

/** The same store under other names: nothing a case may look up by its default spelling. */
const RENAMED: ResourceNames = {
  instances: { first: "x1", second: "x2", absent: "x9" },
  records: {
    shared: "r1",
    blobbed: "r2",
    deletable: "r3",
    nullTime: "r4",
    invalidTime: "r5",
    secondOnly: "r6",
    added: "r7",
    absent: "gone",
  },
  streams: { primary: "journal", related: "binders", unrelated: "labels", moments: "instants", days: "dates" },
  titles: { sharedFirst: "First", sharedSecond: "First in x2" },
};

async function run(testCase: FamilyCase<"resources">, fault?: ResourceFault, names?: ResourceNames) {
  const peer = await startResourceStandIn(names);
  try {
    peer.fault(fault);
    return await runFamilyCase(testCase, { families: { resources: peer } });
  } finally {
    await peer.close();
  }
}

test("resource case records match Core and cite the inventory", () => {
  const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
  for (const { requirements } of RESOURCE_CASES) {
    for (const record of requirements) {
      assert.deepEqual(requirementRecordProblems(spec, record), []);
      assert.equal(record, requirementRecord(record.id));
    }
  }
  assert.equal(new Set(RESOURCE_CASES.map(({ caseId }) => caseId)).size, RESOURCE_CASES.length);
});

test("every fault keys a case and every case cites a fault", () => {
  const cited = new Set(RESOURCE_CASES.flatMap(({ requirements }) => requirements.map(({ id }) => id)));
  for (const fault of RESOURCE_FAULTS) {
    assert.ok(cited.has(fault), fault);
  }
  for (const { caseId, requirements } of RESOURCE_CASES) {
    assert.ok(
      requirements.some(({ id }) => (RESOURCE_FAULTS as readonly string[]).includes(id)),
      caseId
    );
  }
});

test("each resource case passes on the clean stand-in", async () => {
  const results = await Promise.all(RESOURCE_CASES.map((testCase) => run(testCase)));
  for (const result of results) {
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  }
});

test("the cases take every identity from the family's fixture", async () => {
  const results = await Promise.all(RESOURCE_CASES.map((testCase) => run(testCase, undefined, RENAMED)));
  for (const result of results) {
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  }
});

for (const fault of RESOURCE_FAULTS) {
  test(`the ${fault} fault fails only its own cases when the store uses other names`, async () => {
    const results = await Promise.all(RESOURCE_CASES.map((testCase) => run(testCase, fault, RENAMED)));
    assert.deepEqual(
      results.filter(({ outcome }) => outcome === "fail").map(({ caseId }) => caseId),
      RESOURCE_CASES.filter(({ requirements }) => requirements.some(({ id }) => id === fault)).map(
        ({ caseId }) => caseId
      ),
      JSON.stringify(results.filter(({ outcome }) => outcome !== "pass"))
    );
  });
}

for (const fault of RESOURCE_FAULTS) {
  test(`the ${fault} fault fails only its own resource cases`, async () => {
    const results = await Promise.all(RESOURCE_CASES.map((testCase) => run(testCase, fault)));
    const failing = results.filter(({ outcome }) => outcome === "fail").map(({ caseId }) => caseId);
    assert.deepEqual(
      failing,
      RESOURCE_CASES.filter(({ requirements }) => requirements.some(({ id }) => id === fault)).map(
        ({ caseId }) => caseId
      ),
      JSON.stringify(results.filter(({ outcome }) => outcome !== "pass"))
    );
    for (const result of results) {
      assert.ok(result.outcome === "pass" || result.outcome === "fail", JSON.stringify(result));
    }
  });
}

test("an omitted family adapter yields a named unverified assertion", async () => {
  const [testCase] = RESOURCE_CASES;
  assert.ok(testCase);
  assert.deepEqual(await runFamilyCase(testCase, {}), {
    caseId: testCase.caseId,
    outcome: "not-verified",
    missingInput: "Family adapter: resources",
  });
});
