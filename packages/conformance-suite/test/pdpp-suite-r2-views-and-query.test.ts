// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Group 9 (views, query surface): each record this group closed is judged by a case whose judgement covers it,
// the plan no longer reports it as a suite gap, each new or re-pointed fault flips its record to Fail, and each
// clause the suite cannot observe stays Not verified with its reason.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { assertionId } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

/** Records judged by a case's one verdict, keyed by the record id and the case that judges it. */
const JUDGED: Readonly<Record<string, string>> = {
  "8.L2230b": "RS-10/unknown-parameters-and-shapes-rejected",
  "8.L1967a": "RS-5b/client-request-predicates-rejected",
  // Core 2234: judged from an independently captured lookup trace; without one the case leaves it Not verified, naming it.
  "8.L2234a": "RS-5b/client-request-predicates-rejected",
  "8.L2110b": "RS-15a/client-stream-metadata-is-a-grant-projection",
  "8.L2110d": "RS-15a/client-stream-metadata-is-a-grant-projection",
  "RS-14": "RS-14/owner-stream-metadata-is-whole",
  "8.L2109a": "RS-14/owner-stream-metadata-is-whole",
  "8.L2107a": "8.L2107a/client-metadata-only-for-granted-streams",
  "8.L2071a": "8.L2071a/stream-list-counts-match-token-scope",
  "8.L2222a": "RS-10/unknown-parameters-and-shapes-rejected",
  "8.L2259a": "RS-10/unknown-parameters-and-shapes-rejected",
  "8.L2334c": "RS-10/unknown-parameters-and-shapes-rejected",
};

/** Records a case cites whose unobserved clause is named, so they stay Not verified with that reason. */
const NAMED: Readonly<Record<string, string>> = {
  "RS-9a-lookup-order": "RS-9a/filter-rejected-before-declaration",
  "RS-15b": "RS-15a/client-stream-metadata-is-a-grant-projection",
  "RS-15c": "RS-15a/client-stream-metadata-is-a-grant-projection",
};

const caseOf = (caseId: string) => {
  const testCase = RESOURCE_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(testCase, `${caseId} is registered`);
  return testCase;
};

test("every closed record is cited by a case that judges it, and every named clause is left unjudged with its reason", () => {
  for (const [id, caseId] of Object.entries(JUDGED)) {
    const testCase = caseOf(caseId);
    assert.ok(
      testCase.requirements.some((record) => record.id === id),
      `${caseId} cites ${id}`
    );
    assert.equal(testCase.unjudged?.[id], undefined, `${caseId} judges ${id}`);
  }
  for (const [id, caseId] of Object.entries(NAMED)) {
    const testCase = caseOf(caseId);
    assert.ok(
      testCase.requirements.some((record) => record.id === id),
      `${caseId} cites ${id}`
    );
    const reason = testCase.unjudged?.[id];
    assert.ok(reason && reason.length > 0, `${caseId} names why ${id} is not judged`);
  }
});

test("the plan no longer reports the group's records as suite gaps", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const id of [...Object.keys(JUDGED), ...Object.keys(NAMED)]) {
    const entry = plan.entries.find((planned) => planned.record.id === id);
    assert.ok(entry, `${id} is in the resource-server plan`);
    assert.notEqual(entry.kind, "gap", `${id} is not a suite gap`);
  }
});

const FAULT_CASES: readonly (readonly [ResourceFault, string, string])[] = [
  ["RS-10", "RS-10/unknown-parameters-and-shapes-rejected", "8.L2230b"],
  ["RS-5b", "RS-5b/client-request-predicates-rejected", "8.L1967a"],
  ["RS-15a", "RS-15a/client-stream-metadata-is-a-grant-projection", "8.L2110b"],
  ["RS-15a", "RS-15a/client-stream-metadata-is-a-grant-projection", "8.L2110d"],
  ["RS-14", "RS-14/owner-stream-metadata-is-whole", "RS-14"],
  ["RS-14", "RS-14/owner-stream-metadata-is-whole", "8.L2109a"],
  ["8.L2107a", "8.L2107a/client-metadata-only-for-granted-streams", "8.L2107a"],
];

for (const [fault, caseId, id] of FAULT_CASES) {
  test(`fault ${fault} flips ${id} to fail in ${caseId}, and the clean stand-in passes it`, async () => {
    const testCase = caseOf(caseId);
    const record = testCase.requirements.find((entry) => entry.id === id);
    assert.ok(record);
    const outcomeOf = async (seeded?: ResourceFault) => {
      const peer = await startResourceStandIn();
      try {
        peer.fault(seeded);
        const results = await runLegacyFamilyAssertions(testCase, { families: { resources: peer } });
        const result = results.find((entry) => entry.caseId === assertionId(testCase, record));
        assert.ok(result, `${id} has a result`);
        return result;
      } finally {
        await peer.close();
      }
    };
    assert.equal((await outcomeOf(fault)).outcome, "fail", `${fault} is observed on ${id}`);
    assert.equal((await outcomeOf()).outcome, "pass", `${id} passes without the fault`);
  });
}

test("a named clause stays Not verified with its reason on the clean stand-in", async () => {
  const peer = await startResourceStandIn();
  try {
    const named = Object.entries(NAMED).map(async ([id, caseId]) => {
      const testCase = caseOf(caseId);
      const record = testCase.requirements.find((entry) => entry.id === id);
      assert.ok(record);
      const results = await runLegacyFamilyAssertions(testCase, { families: { resources: peer } });
      const result = results.find((entry) => entry.caseId === assertionId(testCase, record));
      assert.ok(result, `${id} has a result`);
      assert.equal(result.outcome, "not-verified", id);
      assert.ok(
        result.outcome === "not-verified" && result.missingInput.includes(`Observation of ${id}`),
        `${id} names its unobserved clause`
      );
    });
    await Promise.all(named);
  } finally {
    await peer.close();
  }
});
