// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS item 55 with the kit's copy of the product's privacy record: a record that lists only what the run could not observe
// as `unverified` is consistent; a record that claims a compared variant the run never captured is not.

import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES } from "../src/tests/authorization-review-privacy.ts";

const inventoryCase = AUTHORIZATION_REVIEW_PRIVACY_CASES.find((entry) => entry.caseId.startsWith("AS-55/"));

const row = (status: "exercised" | "unverified", variants: readonly string[]) => ({
  entryPoint: "pushed",
  timingMethod: "In-process timing; not observed at the broker.",
  observationLimits: "The consent broker is not observed.",
  variants,
  status,
});

const verdictOf = async (published: readonly unknown[]) => {
  const adapter = { authorizationPrivacyFixture: async () => ({ archive: { supportedEntryPoints: ["pushed"], published, observations: [] } }) };
  return await inventoryCase?.run({ adapter } as never);
};

test("a record that says the entry point was not observed matches a run that observed nothing there", async () => {
  assert.equal((await verdictOf([row("unverified", [])]))?.outcome, "pass");
});

test("a record that claims every compared variant fails when the run captured none", async () => {
  const claimed = await verdictOf([row("exercised", ["declaration-acceptance", "temporal-capability", "view-availability"])]);
  assert.equal(claimed?.outcome, "fail");
});
