// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a duty Core imposes in every deployment shape stayed Not run on a co-located product because its
// case opened the separated fixture first.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const WIRE = ["8.L2028b", "8.4-4a", "8.4-4b", "8.L1959c"] as const;
const NEEDS_MEMBER = [
  ["7-1469-1", /introspection facet/u],
  ["7-1387-5", /introspection facet/u],
  ["8.L1960b", /introspection facet/u],
  ["8.L1960a", /owner bearer scoped to detail/u],
] as const;

async function observe(family: ResourcesFamily, id: string) {
  const probe = FAMILY_CASES.resources?.find(({ requirements }) => requirements.some((record) => record.id === id));
  assert.ok(probe, id);
  const outcomes = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
  const result = outcomes.find(({ caseId }) => caseId.endsWith(`@${id}`) || caseId === probe.caseId);
  assert.ok(result, id);
  return result;
}

test("a co-located product's wire reads decide the shape-independent duties", async (t) => {
  const peer = await startResourceStandIn();
  t.after(peer.close);
  const { openSeparatedResources: _separated, introspection: _facet, ...family } = peer;
  for (const id of WIRE) {
    // biome-ignore lint/performance/noAwaitInLoops: these cases share a fixture and run serially.
    const result = await observe(family as ResourcesFamily, id);
    assert.equal(result.outcome, "pass", `${id}: ${JSON.stringify(result)}`);
  }
});

test("a duty whose control lives on the introspection facet names that member when it is absent", async (t) => {
  const peer = await startResourceStandIn();
  t.after(peer.close);
  const { openSeparatedResources: _separated, introspection: _facet, ...family } = peer;
  for (const [id, member] of NEEDS_MEMBER) {
    // biome-ignore lint/performance/noAwaitInLoops: these cases share a fixture and run serially.
    const result = await observe(family as ResourcesFamily, id);
    assert.equal(result.outcome, "not-verified", id);
    assert.match(JSON.stringify(result), member, id);
  }
});
