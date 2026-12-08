// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";

const OPERATOR_TRACE = /openFailureProbe.*trace/u;
const records = ["8.L2431a", "8.L2431b"] as const;

function decide(id: (typeof records)[number], family: ResourcesFamily) {
  const registered = FAMILY_CASES.resources?.find((row) => row.requirements.some((record) => record.id === id));
  assert.ok(registered, `${id} must have a registered case`);
  assert.equal(registered.requirements.length, 1, "Each refusal duty is decided independently.");
  return runFamilyCase(registered, { families: { resources: family } });
}

for (const id of records) {
  test(`${id}: an ordinary read after genuine quota exhaustion decides only its own duty`, async () => {
    const clean = await startResourceStandIn();
    const broken = await startResourceStandIn(undefined, undefined, { failureFault: id });
    try {
      assert.equal(typeof clean.openFailureProbe, "function");
      const sibling = id === "8.L2431a" ? "8.L2431b" : "8.L2431a";
      const good = await decide(id, clean);
      assert.equal(good.outcome, "pass", JSON.stringify(good));
      const bad = await decide(id, broken);
      assert.equal(bad.outcome, "fail", JSON.stringify(bad));
      const other = await decide(sibling, broken);
      assert.equal(other.outcome, "pass", JSON.stringify(other));
    } finally {
      await Promise.all([clean.close(), broken.close()]);
    }
  });
}

test("missing optional operator control is target-caused Not verified, not a suite gap", async () => {
  const peer = await startResourceStandIn();
  try {
    const { openFailureProbe, ...family } = peer;
    assert.equal(typeof openFailureProbe, "function");
    const results = await Promise.all(records.map((id) => decide(id, family)));
    for (const result of results) {
      assert.equal(result.outcome, "not-verified");
      if (result.outcome === "not-verified") {
        assert.equal(result.cause, "target");
        assert.match(result.missingInput, OPERATOR_TRACE);
      }
    }
  } finally {
    await peer.close();
  }
});
