// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFault } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { oauth, reviewFrom, selection } from "../src/tests/authorization-family-support.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const id = "6.R1057-1/authorization-family-server-access-mode-prose-and-language";

async function observe(fault?: AuthorizationFault) {
  const family = createAuthorizationStandIn(undefined, {});
  family.fault(fault);
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === id);
  assert.ok(testCase, "the case is registered");
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: family } });
  return Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]));
}

// The case also cites 6.5-1 (2d70eea39f), which neither fault touches, so it passes in all three runs.
test("both consent prose records pass clean and benign faults affect their own observations", async () => {
  assert.deepEqual(await observe(), { "6.R1057-1": "pass", "6.5-4": "pass", "6.5-1": "pass" });
  assert.deepEqual(await observe("6.R1057-1"), { "6.R1057-1": "fail", "6.5-4": "not-verified", "6.5-1": "pass" });
  assert.deepEqual(await observe("6.5-4"), { "6.R1057-1": "pass", "6.5-4": "fail", "6.5-1": "pass" });
});

test("the stand-in emits real localized prose, not just language-tag metadata", async () => {
  const family = createAuthorizationStandIn(undefined, {});
  const client = await oauth(family);
  const reply = await client.direct([selection({ access_mode: "continuous" })], { ui_locales: "fr-CA" });
  const review = await reviewFrom(family, reply);
  assert.ok(review.renderedHtml?.includes('lang="fr" dir="auto">L’accès continue jusqu’à sa révocation.</p>'));
  family.fault("6.R1057-1");
  const omitted = await reviewFrom(family, await client.direct([selection()]));
  assert.ok(omitted.renderedHtml);
  assert.ok(!omitted.renderedHtml.includes('data-kind="access-mode"'));
});
