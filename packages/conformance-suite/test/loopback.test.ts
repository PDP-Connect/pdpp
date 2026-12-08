// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";

test("binding an occupied loopback port rejects with EADDRINUSE", { timeout: 2000 }, async (t) => {
  const owner = createServer();
  const contender = createServer();
  t.after(async () => {
    await Promise.all([closeLoopback(contender), closeLoopback(owner)]);
  });

  const { port } = await listenLoopback(owner);
  await assert.rejects(listenLoopback(contender, port), { code: "EADDRINUSE" });
});

test("closing a loopback server interrupts an active response", { timeout: 2000 }, async (t) => {
  const server = createServer((_request, outgoing) => {
    outgoing.write("partial response");
  });
  t.after(() => closeLoopback(server));

  const { port } = await listenLoopback(server);
  const response = await fetch(`http://127.0.0.1:${port}`, { signal: t.signal });
  const interrupted = assert.rejects(response.text());
  await closeLoopback(server);
  await interrupted;
});
