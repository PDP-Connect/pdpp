// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { OpenProviderAction, StampEvent } from "../src/harness/provider-action.ts";
import { PROVIDER_ACTION_CASES } from "../src/tests/provider-action.ts";

function runCase(appendWithoutRights: boolean): ReturnType<(typeof PROVIDER_ACTION_CASES)[number]["run"]> {
  const row = { title: "Fixture title", privateNote: "Fixture note" };
  const denied = { status: "denied" };
  const openProviderAction: OpenProviderAction = async (permissions) => {
    const events: StampEvent[] = [];
    return {
      row,
      permissions,
      journal: async () => [...events],
      readProvider: async () => row,
      readData: async () => permissions.data ? { title: row.title } : denied,
      readWithReceipt: async () => denied,
      stamp: async (result) => {
        if (!(permissions.action && permissions.data)) {
          if (appendWithoutRights) events.push({ kind: "append", operationId: "fixture-unexpected" });
          throw new TypeError("raw caller response failure");
        }
        const operation_id = `fixture-${events.length}`;
        events.push({ kind: "append", operationId: operation_id });
        return {
          status: "stamped",
          operation_id,
          ...(result === "record" ? { record: { title: row.title } } : { title_length: row.title.length }),
        };
      },
    };
  };
  const scenario = PROVIDER_ACTION_CASES.find(({ caseId }) => caseId === "RS-27/independent-read-and-action-rights");
  assert.ok(scenario);
  return scenario.run({ adapter: { openProviderAction } } as Parameters<typeof scenario.run>[0]);
}

test("an independently observed unauthorized append survives a missing caller reply", async () => {
  const verdict = await runCase(true);
  assert.equal(verdict.outcome, "fail");
  assert.doesNotMatch(JSON.stringify(verdict), /raw caller response failure/u);
});

test("a missing reply and no append do not count as a refusal", async () => {
  assert.equal((await runCase(false)).outcome, "not-verified");
});
