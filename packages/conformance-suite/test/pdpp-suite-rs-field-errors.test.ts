// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const controls = [
  ["8.L2416a", "8.L2416a/owner-current-field-error", "8.L2416a"],
  ["8.L2416b", "8.L2416b/client-field-errors", "8.L2416b"],
  ["8.L2420a", "8.L2416b/client-field-errors", "8.L2420a"],
  ["8.L2426a", "8.L2006b/rs-enforces-the-grant-context-from-the-answer", "8.3-14"],
] as const;

for (const [id, caseId, fault] of controls) {
  test(`${id} changes verdict under its seeded refusal fault`, async () => {
    const probe = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(probe);
    const record = probe.requirements.find((candidate) => candidate.id === id);
    assert.ok(record);
    const peer = await startResourceStandIn();
    try {
      const decide = async () =>
        (await runFamilyAssertions(probe, { families: { resources: peer } })).find(
          (result) => result.caseId === assertionId(probe, record)
        );
      const clean = await decide();
      assert.equal(clean?.outcome, "pass", JSON.stringify(clean));
      peer.fault(fault);
      const broken = await decide();
      assert.equal(broken?.outcome, "fail", JSON.stringify(broken));
    } finally {
      await peer.close();
    }
  });
}
