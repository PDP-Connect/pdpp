// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientDisconnectCapture } from "../src/harness/client-adapter.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { assertCaseScope } from "../src/report/result.ts";
import { CLIENT_DISCONNECT_CASES, CLIENT_DISCONNECT_FAMILY_CASES } from "../src/tests/client-disconnect.ts";
import { HELD_DATA_CLIENT_CASES } from "../src/tests/held-data-family-client.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const clean: ClientDisconnectCapture = {
  choices: [
    { choice: "keep", selected: false },
    { choice: "delete", selected: false },
  ],
  heldDataConsequences: { keep: "retained", delete: "deleted" },
  submittedChoices: { keep: true, delete: true, none: "blocked" },
};
async function outcomes(capture?: ClientDisconnectCapture) {
  const base = createHeldDataStandIn();
  const family = {
    ...base,
    async openClient() {
      const client = await base.openClient();
      return capture === undefined ? client : { ...client, captureDisconnectFlow: async () => capture };
    },
  };
  return (
    await Promise.all(
      CLIENT_DISCONNECT_FAMILY_CASES.map((entry) =>
        runLegacyFamilyAssertions(entry, { families: { heldData: family } })
      )
    )
  ).flat();
}

test("legacy disconnect cases use CL-25 and atomic cases keep both clause records", () => {
  assert.equal(CLIENT_DISCONNECT_CASES.length, 2);
  for (const entry of CLIENT_DISCONNECT_CASES) {
    assert.equal(entry.requirementId, "CL-25");
    assert.equal(assertCaseScope(entry), "client");
  }
  assert.deepEqual(
    CLIENT_DISCONNECT_FAMILY_CASES.map(({ requirements }) => requirements[0].id),
    ["7.16-1", "7.16-2"]
  );
});

test("an independent clean capture decides both disconnect predicates", async () => {
  assert.deepEqual(
    (await outcomes(clean)).map(({ outcome }) => outcome),
    ["pass", "pass"]
  );
  const base = createHeldDataStandIn();
  const family = {
    ...base,
    openClient: async () => ({ ...(await base.openClient()), captureDisconnectFlow: async () => clean }),
  };
  const cases = HELD_DATA_CLIENT_CASES.filter(({ caseId }) =>
    CLIENT_DISCONNECT_FAMILY_CASES.some((entry) => entry.caseId === caseId)
  );
  assert.equal(cases.length, 2);
  const report = (
    await Promise.all(cases.map((entry) => runLegacyFamilyAssertions(entry, { families: { heldData: family } })))
  ).flat();
  assert.deepEqual(
    report.map(({ outcome }) => outcome),
    ["pass", "pass"]
  );
});
test("an observed missing consequence fails only the corresponding statement", async () => {
  const observed = { ...clean, heldDataConsequences: { keep: "retained" as const } };
  assert.deepEqual(
    (await outcomes(observed)).map(({ outcome }) => outcome),
    ["fail", "pass"]
  );
});
test("a preselected owner option or a refused submission fails the control", async () => {
  const preselected = {
    ...clean,
    choices: [
      { choice: "keep" as const, selected: true },
      { choice: "delete" as const, selected: false },
    ],
  };
  const refused = { ...clean, submittedChoices: { keep: true, delete: false } };
  assert.deepEqual(
    (await outcomes(preselected)).map(({ outcome }) => outcome),
    ["pass", "fail"]
  );
  assert.deepEqual(
    (await outcomes(refused)).map(({ outcome }) => outcome),
    ["pass", "fail"]
  );
});
test("missing capture or missing submission cannot pass", async () => {
  assert.deepEqual(
    (await outcomes()).map(({ outcome }) => outcome),
    ["not-verified", "not-verified"]
  );
  assert.deepEqual(
    (await outcomes({ ...clean, submittedChoices: { keep: true } })).map(({ outcome }) => outcome),
    ["pass", "not-verified"]
  );
});

test("a disconnect flow that silently defaults when submitted without a choice fails", async () => {
  const implicit = { ...clean, submittedChoices: { keep: true, delete: true, none: "defaulted" as const } };
  assert.deepEqual(
    (await outcomes(implicit)).map(({ outcome }) => outcome),
    ["pass", "fail"]
  );
});
