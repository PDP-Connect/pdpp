// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

test("resource metadata case passes clean and fails only under its fault", async () => {
  const testCase = RESOURCE_CASES.find(({ requirement }) => requirement.id === "RS-16");
  assert.ok(testCase);
  for (const fault of [undefined, "RS-16"] as const) {
    const peer = await startResourceStandIn();
    try {
      peer.fault(fault);
      const result: AssertionResult = await runFamilyCase(testCase, { families: { resources: peer } });
      assert.equal(result.outcome, fault ? "fail" : "pass", JSON.stringify(result));
    } finally {
      await peer.close();
    }
  }
});
