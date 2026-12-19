// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A case that restores the store behind the product's history anchor hands the instance back current: the product issues
// no token until the owner re-establishes its history, and the next case on the instance asks for grants.

import assert from "node:assert/strict";
import { it } from "node:test";
import { leaveHistoryCurrent } from "../src/tests/lifecycle-case.ts";

it("asks the owner's recovery once", async () => {
  let asked = 0;
  await leaveHistoryCurrent({ reestablishHistory: async () => { asked += 1; return { status: 200 } as never; } });
  assert.equal(asked, 1);
});

it("does not fail the case when the recovery is refused", async () => {
  await leaveHistoryCurrent({ reestablishHistory: async () => { throw new Error("refused"); } });
});

it("does nothing for a fixture with no recovery member", async () => {
  await leaveHistoryCurrent({});
});

it("re-establishes history before the restore case asks for a grant of its own", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/tests/lifecycle-election.ts", import.meta.url), "utf8");
  const reestablish = source.indexOf("await leaveHistoryCurrent(fixture)");
  assert.ok(reestablish > 0);
  assert.ok(reestablish < source.indexOf("processingArmVerdict(fixture)", reestablish));
});

it("recovers history before the pairwise case issues when the kit cannot observe a refused issuance", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/tests/lifecycle-recorded-events.ts", import.meta.url), "utf8");
  const recover = source.indexOf("if (!fixture.issueAttempt) {");
  assert.ok(recover > 0);
  assert.ok(source.slice(recover, recover + 400).includes("await leaveHistoryCurrent(fixture)"));
});
