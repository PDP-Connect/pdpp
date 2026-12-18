// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The list-order case judges RS-33a and 8.L2245d from one exchange: the list read of a grant without a
// sort field, in both directions, and of a grant with it. These tests show the clean stand-in passes the
// fallback record and a seeded order fault fails it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ProductAnswer } from "../src/harness/product-answer.ts";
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

/** The stand-in as a server that refuses a grant listing two instances for one stream (Core 1184, 1398 do not oblige it). */
async function outcomesWithoutFanIn(fault?: "RS-33a") {
  const testCase = RESOURCE_CASES.find((candidate) => candidate.caseId === CASE_ID);
  assert.ok(testCase, CASE_ID);
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    const family = new Proxy(peer, {
      get: (target, key) =>
        key === "grant"
          ? (selection: Parameters<typeof peer.grant>[0]) =>
              selection.some(({ instanceIds }) => instanceIds.length > 1)
                ? Promise.reject(
                    new ProductAnswer("resources.grant", {
                      status: 400,
                      body: { error: "unsupported_instance_fan_in" },
                    })
                  )
                : target.grant(selection)
          : Reflect.get(target, key),
    });
    const results = await runFamilyAssertions(testCase, { families: { resources: family } });
    return (id: string) => results.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
  } finally {
    await peer.close();
  }
}

test("a server that refuses fan-in passes the fallback order on the instance whose date order differs from key order", async () => {
  const outcome = await outcomesWithoutFanIn();
  assert.equal(outcome("8.L2245d"), "pass");
});

test("a date-ordered list fails the fallback order on a server that refuses fan-in", async () => {
  const outcome = await outcomesWithoutFanIn("RS-33a");
  assert.equal(outcome("8.L2245d"), "fail");
});
