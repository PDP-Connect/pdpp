// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import type { SpawnSyncReturns } from "node:child_process";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ClientDisconnectCapture } from "../src/harness/client-adapter.ts";
import type { HeldDataDeployment } from "../src/harness/held-data-deployment.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { CLIENT_DISCONNECT_FAMILY_CASES } from "../src/tests/client-disconnect.ts";

const WAIT_UNTIL_READY = /^wait_until_ready\(\) \{[\s\S]*?^\}/mu;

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
    CLIENT_DISCONNECT_FAMILY_CASES.map((entry) => runFamilyCase(entry, { families: { heldData: family } }))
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

test("Vana startup failure and timeout mention the private log without replaying it", () => {
  const script = readFileSync(new URL("../scripts/vana-target.sh", import.meta.url), "utf8");
  const wait = script.match(WAIT_UNTIL_READY)?.[0];
  assert.ok(wait);
  const dir = mkdtempSync(join(tmpdir(), "vana-ready-"));
  try {
    const log = join(dir, "server.log");
    const pid = join(dir, "server.pid");
    writeFileSync(log, "synthetic private startup marker", { mode: 0o600 });
    writeFileSync(pid, "1000");
    for (const [timeout, expected] of [
      ["1", "process exited"],
      ["0", "not ready within"],
    ] as const) {
      const run: SpawnSyncReturns<string> = spawnSync(
        "bash",
        [
          "-c",
          wait +
            "\nrecorded_process_alive() { return 1; }\nkill() { return 1; }\nlog() { printf '%s\\n' \"$1\" >&2; }\nwait_until_ready",
        ],
        {
          encoding: "utf8",
          env: { PATH: process.env.PATH, LOG_FILE: log, PID_FILE: pid, READY_TIMEOUT_SECONDS: timeout },
        }
      );
      assert.equal(run.status, 1, run.stderr);
      assert.ok(run.stderr.includes(expected));
      assert.ok(run.stderr.includes(log));
      assert.ok(!(run.stdout + run.stderr).includes("synthetic private startup marker"));
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
