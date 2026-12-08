// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

test("the self-export recommendation is judged by the existing owner-only reads", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId === "RS-13/owner-reads-records-without-a-grant");
  assert.ok(probe);
  const resource = await startResourceStandIn();
  try {
    const results = () => runFamilyAssertions(probe, { families: { resources: resource } });
    const clean = (await results()).find(({ caseId }) => caseId.endsWith("@8.L2030b"));
    assert.equal(clean?.outcome, "pass");
    resource.fault("RS-13");
    const broken = (await results()).find(({ caseId }) => caseId.endsWith("@8.L2030b"));
    assert.equal(broken?.outcome, "fail");
  } finally {
    await resource.close();
  }
});
