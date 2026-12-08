// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";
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

test("a TCP loopback closes idle sockets and can listen again", { timeout: 2000 }, async (t) => {
  const accepted = Promise.withResolvers<void>();
  const server = createTcpServer(() => accepted.resolve());
  const { port } = await listenLoopback(server);
  const socket = connect(port, "127.0.0.1");
  t.signal.addEventListener("abort", () => socket.destroy(), { once: true });
  t.after(async () => {
    socket.destroy();
    await closeLoopback(server);
  });
  const disconnected = once(socket, "close");
  await accepted.promise;

  const first = closeLoopback(server);
  const deadline = Promise.withResolvers<void>();
  const timer = setTimeout(() => deadline.reject(new Error("TCP teardown waited for the idle socket")), 500);
  try {
    await Promise.race([Promise.all([first, disconnected]), deadline.promise]);
  } finally {
    clearTimeout(timer);
  }

  await listenLoopback(server);
  const reopened = closeLoopback(server);
  assert.notEqual(reopened, first);
  await reopened;
});

test("concurrent and repeated loopback close calls share the same completion", async () => {
  const server = createServer();
  await listenLoopback(server);
  const first = closeLoopback(server);
  const second = closeLoopback(server);
  await Promise.all([first, second]);
  assert.equal(second, first);
  assert.equal(closeLoopback(server), first);
});

test("an error after listen surfaces through teardown", { timeout: 2000 }, async () => {
  const server = createServer();
  await listenLoopback(server);
  const error = new Error("Loopback accept failed");
  try {
    server.emit("error", error);
    await assert.rejects(closeLoopback(server), error);
    assert.equal(server.listening, false);
  } finally {
    await closeLoopback(server).catch(() => undefined);
  }
});
