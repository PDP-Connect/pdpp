// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientDisconnectCapture } from "../src/harness/client-adapter.ts";
import type { HeldDataDeployment } from "../src/harness/held-data-deployment.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { CLIENT_DISCONNECT_FAMILY_CASES } from "../src/tests/client-disconnect.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

function disconnect(
  capabilities: NonNullable<HeldDataDeployment["capabilities"]>,
  flow: ClientDisconnectCapture | null = null
) {
  const baseFamily = createHeldDataStandIn();
  const family = {
    ...baseFamily,
    async openClient(options?: Parameters<typeof baseFamily.openClient>[0]) {
      return {
        ...(await baseFamily.openClient(options)),
        captureDisconnectFlow: async () => flow,
        heldDataDeployment: {
          adapterId: "synthetic-client",
          capabilities,
          failureDomains: [],
          open: async () => null,
          operationSurfaces: [],
          storageSurfaces: [],
        },
      };
    },
  };
  return Promise.all(
    CLIENT_DISCONNECT_FAMILY_CASES.map((entry) => runLegacyFamilyCase(entry, { families: { heldData: family } }))
  );
}

test("1582: sourced absence of both owner controls applies to both rows", async () => {
  const results = await disconnect({
    "disconnect-or-end-access": { source: "client_metadata:owner-controls", supported: false },
  });
  assert.deepEqual(
    results.map(({ outcome }) => outcome),
    ["not-applicable", "not-applicable"]
  );
  for (const result of results) {
    assert.ok(JSON.stringify(result).includes("client_metadata:owner-controls"));
  }
});

test("1582: no declaration, a narrower absence or unsourced absence cannot establish applicability", async () => {
  const cases = [
    {},
    { "client-disconnect": { source: "client_metadata:disconnect", supported: false } },
    { "disconnect-or-end-access": { source: "unknown", supported: false } },
  ];
  for (const results of await Promise.all(cases.map((capabilities) => disconnect(capabilities)))) {
    assert.deepEqual(
      results.map(({ outcome }) => outcome),
      ["not-verified", "not-verified"]
    );
  }
});

test("1582: an actual defective flow disproves a declaration of absence", async () => {
  const results = await disconnect(
    { "disconnect-or-end-access": { source: "client_metadata:owner-controls", supported: false } },
    { choices: [{ choice: "keep", selected: true }], heldDataConsequences: null }
  );
  assert.deepEqual(
    results.map(({ outcome }) => outcome),
    ["fail", "fail"]
  );
});
