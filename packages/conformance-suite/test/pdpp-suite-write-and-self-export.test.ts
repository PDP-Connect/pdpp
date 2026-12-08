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

test("record reads preserve independently seeded case and Unicode spellings", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId === "4.6-5b/record-keys-used-exactly-as-stored");
  assert.ok(probe);
  const resource = await startResourceStandIn();
  try {
    const [clean] = await runFamilyAssertions(probe, { families: { resources: resource } });
    assert.equal(clean?.outcome, "pass", JSON.stringify(clean));
    resource.fault("4.6-5b");
    const [broken] = await runFamilyAssertions(probe, { families: { resources: resource } });
    assert.equal(broken?.outcome, "fail", JSON.stringify(broken));
  } finally {
    await resource.close();
  }
});
