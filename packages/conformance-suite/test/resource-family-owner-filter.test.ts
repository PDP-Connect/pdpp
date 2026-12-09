// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { OwnerFilterFault } from "../src/harness/standins/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { OWNER_FILTER_CASE } from "../src/tests/resource-family-owner-filter.ts";

async function decisions(fault?: OwnerFilterFault) {
  const resources = await startResourceStandIn(undefined, undefined, fault ? { ownerFilter: fault } : {});
  try {
    assert.ok(FAMILY_CASES.resources?.includes(OWNER_FILTER_CASE));
    const results = await runFamilyAssertions(OWNER_FILTER_CASE, { families: { resources } });
    return results.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]);
  } finally {
    await resources.close();
  }
}

test("the advertised owner range honors the owner's context and both bounds", async () => {
  assert.deepEqual(await decisions(), [
    ["8.L1965a", "pass"],
    ["RS-5a", "pass"],
    ["8.L1965b", "pass"],
  ]);
});

test("intersecting an owner filter with a client grant fails only the owner-filter-alone duty", async () => {
  assert.deepEqual(await decisions("intersects-client-window"), [
    ["8.L1965a", "fail"],
    ["RS-5a", "fail"],
    ["8.L1965b", "pass"],
  ]);
});

test("dropping an owner range bound fails only the narrowing duty", async () => {
  assert.deepEqual(await decisions("drops-upper-bound"), [
    ["8.L1965a", "pass"],
    ["RS-5a", "pass"],
    ["8.L1965b", "fail"],
  ]);
});
