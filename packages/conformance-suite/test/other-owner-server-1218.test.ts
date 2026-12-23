// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a product that serves one owner per server (the kit declares `ownerSubjects: "single"`) has no way to show
// owner isolation, because the suite starts no second owner's server. The opener starts the launcher's second instance, seeds
// it as its own run, answers on the same Core path, and stops it, also when seeding fails.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SecondInstance } from "../src/harness/case-channel-client.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { otherOwnerServerOpener } from "../src/harness/seed/other-owner-server.ts";

const run = {
  bases: { as: "http://127.0.0.1:1000", rs: "http://127.0.0.1:1000" },
  secrets: { OWNER_TOKEN: "first" },
  parameters: { launcher: { envNames: ["OWNER_TOKEN"] } },
} as unknown as KitRun;

function channel(stops: string[]) {
  const second: SecondInstance = {
    id: "2",
    health: "http://127.0.0.1:2000/health",
    instance: 2,
    values: { rs: "http://127.0.0.1:2000", as: "http://127.0.0.1:2000", OWNER_TOKEN: "second" },
    stop: async () => {
      stops.push("stopped");
      return { clean: true };
    },
  };
  return { abilities: async () => ({ secondInstance: true }), secondInstance: async () => second };
}

test("the second server answers at its own address on the first server's Core path, with its own owner", async () => {
  const stops: string[] = [];
  const open = otherOwnerServerOpener({
    channel: channel(stops),
    queryBase: "http://127.0.0.1:1000/v1",
    run,
    seed: async (second, base) => {
      assert.equal(second.secrets.OWNER_TOKEN, "second");
      assert.equal(base, "http://127.0.0.1:2000/v1");
      return { ownerToken: second.secrets.OWNER_TOKEN as string, stream: "notes" };
    },
  });
  const server = await open();
  assert.equal(server?.queryBase, "http://127.0.0.1:2000/v1");
  assert.equal(server?.ownerToken, "second");
  assert.deepEqual(stops, []);
  await server?.close();
  assert.deepEqual(stops, ["stopped"]);
});

test("a run whose channel cannot start a second instance offers no second server", async () => {
  const none = otherOwnerServerOpener({ channel: undefined, queryBase: "http://x/v1", run, seed: async () => assert.fail("seeded") });
  assert.equal(await none(), null);
  const off = otherOwnerServerOpener({
    channel: { abilities: async () => ({ secondInstance: false }), secondInstance: async () => assert.fail("started") },
    queryBase: "http://x/v1",
    run,
    seed: async () => assert.fail("seeded"),
  });
  assert.equal(await off(), null);
});

test("a second server that cannot be seeded is stopped before the failure surfaces", async () => {
  const stops: string[] = [];
  const open = otherOwnerServerOpener({
    channel: channel(stops),
    queryBase: "http://127.0.0.1:1000/v1",
    run,
    seed: async () => {
      throw new Error("refused");
    },
  });
  await assert.rejects(open(), /refused/u);
  assert.deepEqual(stops, ["stopped"]);
});
