// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A page task that only waits for, reads or ticks controls does not wait out a page load that cannot come.
// Protected risk: every review step of every grant costing the full load wait (6 s a task), so a bulk case never ends.

import assert from "node:assert/strict";
import { it } from "node:test";
import { startsNoNavigation } from "../src/harness/browser/owner-pages.ts";

it("treats reading and waiting commands as quiet and acting commands as navigating", () => {
  for (const quiet of [["wait", "css", "x", 60], ["capture", "a", "css", "x"], ["check", "css", "x"]]) {
    assert.equal(startsNoNavigation(quiet as never), true);
  }
  for (const acting of [["click", "css", "x"], ["open", "css", "x"], ["each", "css", "x", []], ["text", "css", "x", "v"]]) {
    assert.equal(startsNoNavigation(acting as never), false);
  }
});

it("looks once for a region the settled page does not draw, and does not wait for it", async () => {
  const { captureRegion, SETTLED_WAIT_MS } = await import("../src/harness/browser/owner-pages.ts");
  const page = { evaluate: async () => ({ found: false }) } as never;
  const startedAt = Date.now();
  const region = await captureRegion(page, "[data-testid=x]", "text", SETTLED_WAIT_MS);
  assert.equal(region.found, false);
  assert.ok(Date.now() - startedAt < 90);
});
