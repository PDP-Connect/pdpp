// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";
import { EVIDENCE_PROFILE_SHAPE_CASE, hasEvidenceVerificationMarker } from "../src/tests/resource-family-evidence.ts";

test("4.7-29b judges a positive served item and both seeded marker faults", async () => {
  assert.ok(registeredFamilyCaseList().some(({ caseId }) => caseId === EVIDENCE_PROFILE_SHAPE_CASE.caseId));
  assert.equal(hasEvidenceVerificationMarker([{ proof: { verified: true } }]), false);
  for (const [mode, expected] of [
    ["clean", "pass"],
    ["marks-verified", "fail"],
    ["marks-unverified", "fail"],
    [undefined, "not-verified"],
  ] as const) {
    const peer = await startResourceStandIn(undefined, mode);
    try {
      const [row] = await runFamilyAssertions(EVIDENCE_PROFILE_SHAPE_CASE, { families: { resources: peer } });
      assert.equal(row?.outcome, expected, String(mode));
      if (row && "evidence" in row) {
        const evidence = JSON.stringify(row.evidence);
        assert.ok(!evidence.includes("signature"));
        assert.ok(!evidence.includes("urn:example:pdpp-conformance"));
      }
    } finally {
      await peer.close();
    }
  }
});
