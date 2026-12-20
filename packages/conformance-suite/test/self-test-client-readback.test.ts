// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The read log's bypasses, one test each. A case must not be able to take a value from the client under test without the
// log noting it, whether through key names, an array's length, a function-valued member, an undefined return, an error,
// or an object it handed the client and the client changed.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientUnderTest } from "../src/harness/client-adapter.ts";
import { observedClient, ReadbackLog } from "../src/targets/self-test-client-readback.ts";

function watched(members: Record<string, unknown>) {
  const log = new ReadbackLog();
  const client = observedClient({ fixture: {}, ...members } as unknown as ClientUnderTest, log) as unknown as Record<
    string,
    (...args: unknown[]) => unknown
  >;
  return { client, log };
}

test("the key names and count of a returned object are reads", async () => {
  const { client, log } = watched({ report: async () => ({ chosen: 1, other: 2 }) });
  const result = (await client.report?.()) as object;
  assert.equal(log.used.length, 0);
  assert.equal(Object.keys(result).length, 2);
  assert.ok(log.used.includes("report() (keys)"), log.used.join(", "));
});

test("the length of a returned array is a read", async () => {
  const { client, log } = watched({ ids: async () => ["a", "b"] });
  const result = (await client.ids?.()) as string[];
  assert.equal(log.used.length, 0);
  assert.equal(result.length, 2);
  assert.ok(log.used.includes("ids().length"), log.used.join(", "));
});

test("a function-valued member of a result is a read when the case looks at it", async () => {
  const { client, log } = watched({ open: async () => ({ close: () => undefined }) });
  const result = (await client.open?.()) as { close: unknown };
  assert.equal(typeof result.close, "function");
  assert.ok(log.used.includes("open().close (function)"), log.used.join(", "));
});

test("an undefined return is a read: the client chose to say nothing", async () => {
  const { client, log } = watched({ ping: async () => undefined });
  assert.equal(await client.ping?.(), undefined);
  assert.deepEqual(log.used, ["ping() (undefined)"]);
});

test("a thrown error and a rejection are reads", async () => {
  const sync = watched({ boom: () => { throw new Error("client-chosen"); } });
  assert.throws(() => sync.client.boom?.(), /client-chosen/u);
  assert.deepEqual(sync.log.used, ["boom() (threw)"]);
  const async_ = watched({ boom: async () => { throw new Error("client-chosen"); } });
  await assert.rejects(async () => async_.client.boom?.(), /client-chosen/u);
  assert.deepEqual(async_.log.used, ["boom() (threw)"]);
});

test("an object the suite handed in that the client changed is a read, also when the client does not return it", async () => {
  const { client, log } = watched({
    sync: (argument: { state: string }) => {
      argument.state = "client-chosen";
    },
  });
  const handed = { state: "suite-chosen" };
  client.sync?.(handed);
  assert.equal(handed.state, "client-chosen");
  assert.ok(log.used.includes("sync() (changed an argument)"), log.used.join(", "));
});

test("an argument the client leaves alone is not a read, and the suite's own peer is not the client's account", async () => {
  const { client, log } = watched({ check: async (argument: object) => Object.keys(argument).length });
  await client.check?.({ a: 1 });
  assert.deepEqual(log.used, ["check()"]);
  const quiet = watched({ send: async () => undefined });
  void (quiet.client as unknown as { fixture: object }).fixture;
  assert.deepEqual(quiet.log.used, []);
});
