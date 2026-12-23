// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

test("the client list applies both the grant and its explicit sparse fieldset", async () => {
  const probe = RESOURCE_CASES.find(
    ({ caseId }) => caseId === "8.L2212a/client-list-applies-grant-and-request-projection"
  );
  assert.ok(probe);
  const resources = await startResourceStandIn();
  try {
    const run = () => runFamilyCase(probe, { families: { resources } });
    const clean = await run();
    assert.ok(clean.outcome === "pass", JSON.stringify(clean));
    assert.ok(clean.evidence.some(({ observation }) => observation.includes("explicit fields present: true")));
    resources.fault("8.L2212a");
    const broken = await run();
    assert.equal(broken.outcome, "fail", JSON.stringify(broken));
  } finally {
    await resources.close();
  }
});
