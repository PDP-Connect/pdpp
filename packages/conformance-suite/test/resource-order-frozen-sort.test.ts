// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The list-order case judges RS-33a and 8.L2245d from one exchange: the list read of a grant without a
// sort field, in both directions, and of a grant with it. These tests show the clean stand-in passes the
// fallback record and a seeded order fault fails it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const CASE_ID = "RS-33a/list-order-follows-the-frozen-sort-field";

/** The case's outcome for one cited record, against a fresh stand-in carrying `fault` when given. */
async function outcomeOf(id: string, fault?: "RS-33a") {
  const testCase = RESOURCE_CASES.find((candidate) => candidate.caseId === CASE_ID);
  assert.ok(testCase, CASE_ID);
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    const results = await runFamilyAssertions(testCase, { families: { resources: peer } });
    const own = results.find(({ caseId }) => caseId.endsWith(`@${id}`));
    assert.ok(own, id);
    return own.outcome;
  } finally {
    await peer.close();
  }
}

test("the clean stand-in passes the fallback-order record", async () => {
  assert.equal(await outcomeOf("8.L2245d"), "pass");
});

test("an order fault that sorts every list by the cursor fails the fallback-order record", async () => {
  assert.equal(await outcomeOf("8.L2245d", "RS-33a"), "fail");
});
