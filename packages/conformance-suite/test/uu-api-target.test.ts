// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The UU API target module: one run, one Account peer, and a fresh application and client for each client case.

import assert from "node:assert/strict";
import { createServer } from "node:net";
import { test } from "node:test";
import { uuApiTargetOver } from "../src/targets/uu-api-target.ts";

const SQL = /INSERT INTO/u;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (!address || typeof address === "string") {
    throw new Error("no port");
  }
  return address.port;
}

async function withEnvironment<T>(port: number, run: () => Promise<T>): Promise<T> {
  const saved = { ...process.env };
  Object.assign(process.env, {
    UU_ACCOUNT_PEER_PORT: String(port),
    UU_BASE_URL: "http://127.0.0.1:9",
    UU_COMMIT: "841e8803",
    UU_ENC_KEY: Buffer.alloc(32, 5).toString("base64"),
  });
  try {
    return await run();
  } finally {
    process.env = saved;
  }
}

test("each client case gets its own application and client while the run keeps one peer on one port", async () => {
  const port = await freePort();
  const seeded: string[] = [];
  const load = uuApiTargetOver((sql) => {
    assert.match(sql, SQL);
    seeded.push(sql);
    return Promise.resolve("");
  });
  await withEnvironment(port, async () => {
    const outer = await load();
    assert.equal(typeof outer.createClientTarget, "function");
    // The run's own target has no client of its own: the client cases each take one.
    assert.equal(outer.clientUnderTest, undefined);
    const first = await outer.createClientTarget?.();
    const second = await outer.createClientTarget?.();
    assert.ok(first && second);
    try {
      await first.setup();
      await second.setup();
      assert.ok(first.clientUnderTest && second.clientUnderTest);
      assert.notEqual(first.clientUnderTest.fixture, second.clientUnderTest.fixture);
      assert.notEqual(first.clientUnderTest.fixture.url, second.clientUnderTest.fixture.url);
      assert.equal(first.targetId, outer.targetId);
      // One application per target, so one case's connect sessions never count against another's.
      assert.equal(seeded.length, 3);
    } finally {
      await first.teardown();
      await second.teardown();
      // The peer is still the outer target's: the run's port is held until the last target closes.
      const stillHeld = await fetch(`http://127.0.0.1:${port}/.well-known/pdpp-handoff-jwks.json`);
      assert.equal(stillHeld.status, 200);
      await outer.teardown();
    }
    await assert.rejects(fetch(`http://127.0.0.1:${port}/.well-known/pdpp-handoff-jwks.json`));
    // The next run in the same process starts a peer again on the same port.
    const again = await load();
    try {
      const reopened = await fetch(`http://127.0.0.1:${port}/.well-known/pdpp-handoff-jwks.json`);
      assert.equal(reopened.status, 200);
    } finally {
      await again.teardown();
    }
  });
});
