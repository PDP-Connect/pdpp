// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Acceptance for the resource-server query-surface round: each record closed here is cited by a case whose
// judgement covers it, passes on the clean stand-in, and fails on its own seeded stand-in fault.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

/**
 * Each record closed in this round, the case that judges it, and the seeded stand-in fault that breaks that judgement.
 * 8.L2234b is broken by the RS-5b fault: it serves the declared-field filters the predicate probes refuse.
 */
const CLOSED: readonly { readonly record: string; readonly caseId: string; readonly fault: string }[] = [
  { record: "8.L2224a", caseId: "RS-10/unknown-parameters-and-shapes-rejected", fault: "8.L2224a" },
  { record: "8.L2225a", caseId: "RS-10/unknown-parameters-and-shapes-rejected", fault: "8.L2225a" },
  { record: "8.L2234b", caseId: "RS-5b/client-request-predicates-rejected", fault: "RS-5b" },
  { record: "8.L2221a", caseId: "RS-5b/client-request-predicates-rejected", fault: "RS-5b" },
  { record: "8.L2223c", caseId: "8.L2223c/fields-are-top-level-names-only", fault: "8.L2223c" },
  { record: "RS-31b", caseId: "RS-31a/mixed-fields-request-refused-whole", fault: "RS-31b" },
  { record: "RS-22b", caseId: "RS-22c/absent-or-invalid-time-excluded-everywhere", fault: "RS-22b" },
  { record: "8.L2218a", caseId: "8.L2218a/default-page-and-clamped-limit", fault: "8.L2218a" },
  { record: "8.L2218b", caseId: "8.L2218a/default-page-and-clamped-limit", fault: "8.L2218b" },
  { record: "8.L2232c", caseId: "8.L2218a/default-page-and-clamped-limit", fault: "8.L2232c" },
  { record: "7-1401-5", caseId: "RS-33a/list-order-follows-the-frozen-sort-field", fault: "RS-33a" },
  { record: "RS-33b", caseId: "RS-33a/list-order-follows-the-frozen-sort-field", fault: "8.L2245b" },
  { record: "7-1402-8", caseId: "RS-22a/time-bounds-follow-the-frozen-type", fault: "7-1402-8" },
];

const caseOf = (caseId: string): FamilyCase<"resources"> => {
  const found = RESOURCE_CASES.find((testCase) => testCase.caseId === caseId);
  assert.ok(found, `No registered resource case ${caseId}`);
  return found;
};

/** The outcome each record the case cites receives, keyed by record id. */
async function perRecord(testCase: FamilyCase<"resources">, fault?: ResourceFault) {
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    const results = await runFamilyAssertions(testCase, { families: { resources: peer } });
    return new Map(
      testCase.requirements.map((record) => {
        const id = assertionId(testCase, record);
        const result = results.find((candidate) => candidate.caseId === id);
        assert.ok(result, `${testCase.caseId} produced no outcome for ${record.id}`);
        return [record.id, result] as const;
      })
    );
  } finally {
    await peer.close();
  }
}

for (const { record, caseId, fault } of CLOSED) {
  test(`${record} is judged by ${caseId}`, () => {
    assert.ok(
      caseOf(caseId).requirements.some(({ id }) => id === record),
      `${caseId} does not cite ${record}`
    );
  });

  test(`${record} passes on the clean stand-in and fails with its own fault`, async () => {
    const testCase = caseOf(caseId);
    const clean = await perRecord(testCase);
    assert.equal(clean.get(record)?.outcome, "pass", JSON.stringify(clean.get(record)));

    const faulted = await perRecord(testCase, fault as ResourceFault);
    assert.equal(faulted.get(record)?.outcome, "fail", JSON.stringify(faulted.get(record)));
  });
}

test("the page-size fault for 8.L2218a leaves the clamp records passing", async () => {
  const testCase = caseOf("8.L2218a/default-page-and-clamped-limit");
  const faulted = await perRecord(testCase, "8.L2218a");
  assert.equal(faulted.get("8.L2218a")?.outcome, "fail");
  assert.equal(faulted.get("8.L2218b")?.outcome, "pass", JSON.stringify(faulted.get("8.L2218b")));
  assert.equal(faulted.get("8.L2232c")?.outcome, "pass", JSON.stringify(faulted.get("8.L2232c")));
});

// Core 2234: the wire shows a declaration-first product only by an unknown_field answer. The registry keeps a passing
// wire read Not run for the target's statement (TARGET_INPUTS), so only the failure is decided here.
test("8.L2234a shows no violation on the clean stand-in and fails when the declaration answers first", async () => {
  const testCase = caseOf("RS-5b/client-request-predicates-rejected");
  const clean = await perRecord(testCase);
  assert.equal(clean.get("8.L2234a")?.outcome, "pass", JSON.stringify(clean.get("8.L2234a")));
  const faulted = await perRecord(testCase, "RS-9a" as ResourceFault);
  assert.equal(faulted.get("8.L2234a")?.outcome, "fail", JSON.stringify(faulted.get("8.L2234a")));
});
