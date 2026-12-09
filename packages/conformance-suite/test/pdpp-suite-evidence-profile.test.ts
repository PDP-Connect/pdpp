// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";
import { EVIDENCE_PROFILE_SHAPE_CASE, hasEvidenceVerificationMarker } from "../src/tests/resource-family-evidence.ts";
import { resourceFront } from "./fixtures/resource-front.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

test("4.7-29b judges a positive served item and both seeded marker faults", async () => {
  assert.ok(registeredFamilyCaseList().some(({ caseId }) => caseId === EVIDENCE_PROFILE_SHAPE_CASE.caseId));
  assert.equal(hasEvidenceVerificationMarker([{ proof: { verified: true } }]), false);
  for (const [mode, expected] of [
    ["clean", "pass"],
    ["marks-verified", "fail"],
    ["marks-unverified", "fail"],
    [undefined, "not-verified"],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each seeded mode owns its loopback fixture.
    const peer = await startResourceStandIn(undefined, mode);
    try {
      const [row] = await runLegacyFamilyAssertions(EVIDENCE_PROFILE_SHAPE_CASE, { families: { resources: peer } });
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

for (const [name, rewrite] of [
  ["non-array evidence", (evidence: unknown[]) => ({ items: evidence })],
  ["a malformed sibling", (evidence: unknown[]) => [...evidence, { type: "urn:example:fixture-item", proof: {} }]],
  [
    "an extension marker",
    (evidence: unknown[]) => evidence.map((item) => ({ ...(item as object), status: "verified" })),
  ],
] as const) {
  test(`the evidence record rejects ${name} on the wire`, async () => {
    const peer = await startResourceStandIn(undefined, "clean");
    const front = await resourceFront(peer, {
      reply: (body) => {
        const row = JSON.parse(body) as { evidence?: unknown[] };
        return Array.isArray(row.evidence) ? JSON.stringify({ ...row, evidence: rewrite(row.evidence) }) : body;
      },
    });
    try {
      const [result] = await runLegacyFamilyAssertions(EVIDENCE_PROFILE_SHAPE_CASE, {
        families: { resources: front.family },
      });
      assert.equal(result?.outcome, "fail");
    } finally {
      await front.close();
      await peer.close();
    }
  });
}
