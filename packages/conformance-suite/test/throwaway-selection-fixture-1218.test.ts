// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A target with no disposable server of its own, whose measured instance is the throwaway one the suite started from a
// kit, gives its own selection fixture to the minimum-collection case. Before, the case never reached a fixture and read the
// generic gap; now it reaches the fixture and names the member that fixture lacks.
import assert from "node:assert/strict";
import type { AssertionOutcome } from "../src/report/result.ts";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { CAPTURED_MINIMUM_COLLECTION_CASE as probe } from "../src/tests/collection-removal-evidence.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";

test("the throwaway instance's fixture is the one the case reads when no disposable server is offered", async () => {
  const family = { throwawaySelectionFixture: async () => ({ clientId: "c", instanceId: "i", submit: async () => null }) as unknown as SelectionFixture } as unknown as AuthorizationFamily;
  const outcome = (await probe.run(family, undefined, undefined)) as AssertionOutcome;
  assert.equal(outcome.outcome, "not-run");
  assert.equal("reason" in outcome && outcome.reason.code, "control:selectionFixture.readStreamCompleteness");
});

test("without any fixture the case keeps the generic gap", async () => {
  const outcome = (await probe.run({} as AuthorizationFamily, undefined, undefined)) as AssertionOutcome;
  assert.equal("reason" in outcome && outcome.reason.code, "control:authorization.minimumCollectionEvidence");
});
