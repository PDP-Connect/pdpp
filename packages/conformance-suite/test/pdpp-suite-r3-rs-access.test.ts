// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Round 3, resource-server access group: each record this group closed is judged by a case whose judgement covers it,
// the plan no longer reports it as a suite gap, each seeded fault flips the record it decides to Fail while the clean
// stand-in passes, and the one clause the stand-in cannot exercise stays Not verified with its reason.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

/** Records this group closed, each with the case whose one verdict judges it. */
const CLOSED: Readonly<Record<string, string>> = {
  "8.L1959b": "RS-2a/grant-constraints-bound-every-read",
  "8.L1962a": "RS-2a/grant-constraints-bound-every-read",
  "8.L1963a": "RS-6/structured-errors",
  "RS-16c": "RS-16a/protected-resource-metadata-and-challenge",
  "8.L2036a": "RS-16a/protected-resource-metadata-and-challenge",
  "8.L2036b": "RS-16a/protected-resource-metadata-and-challenge",
  "8.L2036c": "RS-16a/protected-resource-metadata-and-challenge",
  "8.L2038a": "RS-16a/protected-resource-metadata-and-challenge",
  "8.L2044a": "RS-16a/metadata-names-issuer-and-query-base",
  "8.L2054a": "RS-16a/metadata-names-issuer-and-query-base",
  "8.L2047a": "RS-11a/version-selection-and-rejection",
  "8.L2107b": "RS-14/owner-stream-metadata-is-whole",
  "8.L2110a": "RS-15a/client-stream-metadata-is-a-grant-projection",
  "8.L2110c": "RS-15a/client-stream-metadata-is-a-grant-projection",
  "8.L2110f": "RS-15a/client-stream-metadata-is-a-grant-projection",
};

/** A record a case cites whose unobserved clause is named, so it stays Not verified with that reason. */
const NAMED: Readonly<Record<string, string>> = {
  "8.L2110g": "RS-15a/client-stream-metadata-is-a-grant-projection",
};

/** Each seeded fault and the record it must flip to Fail, in the case that judges that record. */
const FAULT_CASES: readonly (readonly [ResourceFault, string, string])[] = [
  ["RS-2a", "RS-2a/grant-constraints-bound-every-read", "8.L1959b"],
  ["RS-2a", "RS-2a/grant-constraints-bound-every-read", "8.L1962a"],
  ["RS-6", "RS-6/structured-errors", "8.L1963a"],
  ["8.L2036a", "RS-16a/protected-resource-metadata-and-challenge", "8.L2036a"],
  ["8.L2036b", "RS-16a/protected-resource-metadata-and-challenge", "8.L2036b"],
  ["8.L2036c", "RS-16a/protected-resource-metadata-and-challenge", "8.L2036c"],
  ["8.L2036c", "RS-16a/protected-resource-metadata-and-challenge", "RS-16c"],
  ["8.L2038a", "RS-16a/protected-resource-metadata-and-challenge", "8.L2038a"],
  ["8.L2044a", "RS-16a/metadata-names-issuer-and-query-base", "8.L2044a"],
  ["8.L2054a", "RS-16a/metadata-names-issuer-and-query-base", "8.L2054a"],
  ["8.L2047a", "RS-11a/version-selection-and-rejection", "8.L2047a"],
  ["8.L2107b", "RS-14/owner-stream-metadata-is-whole", "8.L2107b"],
  ["RS-15a", "RS-15a/client-stream-metadata-is-a-grant-projection", "8.L2110a"],
  ["RS-15a", "RS-15a/client-stream-metadata-is-a-grant-projection", "8.L2110c"],
  ["RS-15a", "RS-15a/client-stream-metadata-is-a-grant-projection", "8.L2110f"],
];

/** The resource-server suite gaps before this group, at the group's base commit (18b5ab3c91). */
const RESOURCE_SERVER_GAPS_BEFORE = 240;

const caseOf = (caseId: string) => {
  const testCase = RESOURCE_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(testCase, `${caseId} is registered`);
  return testCase;
};

test("every closed record is cited by the case that judges it, and every named clause is left unjudged with its reason", () => {
  for (const [id, caseId] of Object.entries(CLOSED)) {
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

test("the plan no longer reports the closed records as suite gaps, and the resource-server gap count drops by at least them", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const id of [...Object.keys(CLOSED), ...Object.keys(NAMED)]) {
    const entry = plan.entries.find((planned) => planned.record.id === id);
    assert.ok(entry, `${id} is in the resource-server plan`);
    assert.notEqual(entry.kind, "gap", `${id} is not a suite gap`);
  }
  const gaps = plan.entries.filter((entry) => entry.kind === "gap" && entry.cause === "suite").length;
  // Other groups close records too once merged, so the count can only be at or below this group's own drop.
  assert.ok(gaps <= RESOURCE_SERVER_GAPS_BEFORE - Object.keys({ ...CLOSED, ...NAMED }).length);
});

test("each seeded fault flips its record to fail in the judging case, and the clean stand-in passes it", async () => {
  const outcomeOf = async (testCase: (typeof RESOURCE_CASES)[number], id: string, seeded?: ResourceFault) => {
    const record = testCase.requirements.find((entry) => entry.id === id);
    assert.ok(record, `${testCase.caseId} cites ${id}`);
    const peer = await startResourceStandIn();
    try {
      peer.fault(seeded);
      const results = await runFamilyAssertions(testCase, { families: { resources: peer } });
      const result = results.find((entry) => entry.caseId === assertionId(testCase, record));
      assert.ok(result, `${id} has a result`);
      return result;
    } finally {
      await peer.close();
    }
  };
  await Promise.all(
    FAULT_CASES.map(async ([fault, caseId, id]) => {
      const testCase = caseOf(caseId);
      assert.equal((await outcomeOf(testCase, id, fault)).outcome, "fail", `${fault} is observed on ${id}`);
      assert.equal((await outcomeOf(testCase, id)).outcome, "pass", `${id} passes without the fault`);
    })
  );
});

test("the named clause stays Not verified with its reason on the clean stand-in", async () => {
  await Promise.all(
    Object.entries(NAMED).map(async ([id, caseId]) => {
      const testCase = caseOf(caseId);
      const record = testCase.requirements.find((entry) => entry.id === id);
      assert.ok(record);
      const peer = await startResourceStandIn();
      try {
        const results = await runFamilyAssertions(testCase, { families: { resources: peer } });
        const result = results.find((entry) => entry.caseId === assertionId(testCase, record));
        assert.equal(result?.outcome, "not-verified", `${id} stays Not verified`);
      } finally {
        await peer.close();
      }
    })
  );
});
