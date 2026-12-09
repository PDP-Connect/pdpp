// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { once } from "node:events";
import { createServer } from "node:http";
import type { Socket } from "node:net";
import { connect, createServer as createTcpServer } from "node:net";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { closeLoopback, listenLoopback, resetLoopbackConnections } from "../src/harness/loopback.ts";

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

test("closing a loopback server resets an idle HTTP connection", { timeout: 2000 }, async (t) => {
  const server = createServer((_request, outgoing) => outgoing.end());
  const { port } = await listenLoopback(server);
  const socket = connect(port, "127.0.0.1");
  t.after(async () => {
    socket.destroy();
    await closeLoopback(server);
  });

  // Read the empty response on the TCP socket so the HTTP agent cannot mask a reset.
  const response = Promise.withResolvers<void>();
  let headers = "";
  socket.setEncoding("ascii");
  socket.on("data", (chunk: string) => {
    headers += chunk;
    if (headers.includes("\r\n\r\n")) {
      response.resolve();
    }
  });
  await once(socket, "connect");
  socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
  await response.promise;

  const disconnected = assert.rejects(once(socket, "close"), { code: "ECONNRESET" });
  await Promise.all([closeLoopback(server), disconnected]);
});

test("closing a loopback server discards its pooled fetch socket before returning", { timeout: 2000 }, async (t) => {
  const server = createServer((_request, outgoing) => outgoing.end("complete"));
  const { port } = await listenLoopback(server);
  const client = Promise.withResolvers<Socket>();
  const connected = channel("undici:client:connected");
  const capture = (message: unknown) => {
    const { socket } = message as { socket: Socket };
    if (socket.remotePort === port) {
      client.resolve(socket);
    }
  };
  connected.subscribe(capture);
  t.after(async () => {
    connected.unsubscribe(capture);
    await closeLoopback(server);
  });

  const response = await fetch(`http://127.0.0.1:${port}`);
  assert.equal(await response.text(), "complete");
  const socket = await client.promise;
  await closeLoopback(server);
  assert.equal(socket.destroyed, true);
});

test("a loopback HTTP server leaves an idle connection open for its client to close", { timeout: 2000 }, async (t) => {
  // Runner and fixture share one event loop. After a stall longer than a server's idle timeout, the server can close
  // a connection the runner has just sent its next request on, and the runner reads a reset instead of a response.
  const server = createServer({ keepAliveTimeout: 20, keepAliveTimeoutBuffer: 0 }, (_request, outgoing) =>
    outgoing.end()
  );
  const { port } = await listenLoopback(server);
  const socket = connect(port, "127.0.0.1");
  t.after(async () => {
    socket.destroy();
    await closeLoopback(server);
  });
  let received = "";
  let ended = false;
  const responses = (count: number) =>
    new Promise<void>((resolve, reject) => {
      const check = () => {
        if (received.split("HTTP/1.1 200").length > count) {
          socket.off("data", check);
          resolve();
        }
      };
      socket.on("data", check);
      socket.once("close", () => reject(new Error("The server closed the connection.")));
      check();
    });
  socket.setEncoding("ascii");
  socket.on("data", (chunk: string) => {
    received += chunk;
  });
  socket.on("end", () => {
    ended = true;
  });
  await once(socket, "connect");

  socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
  await responses(1);
  await delay(200);
  assert.equal(ended, false, "the server ended an idle connection its client still held");
  socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
  await responses(2);
});

test("resetting a loopback server's connections discards its pooled fetch socket and keeps it listening", {
  timeout: 2000,
}, async (t) => {
  const server = createServer((_request, outgoing) => outgoing.end("complete"));
  const { port } = await listenLoopback(server);
  const client = Promise.withResolvers<Socket>();
  const connected = channel("undici:client:connected");
  const capture = (message: unknown) => {
    const { socket } = message as { socket: Socket };
    if (socket.remotePort === port) {
      client.resolve(socket);
    }
  };
  connected.subscribe(capture);
  t.after(async () => {
    connected.unsubscribe(capture);
    await closeLoopback(server);
  });

  assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), "complete");
  const socket = await client.promise;
  resetLoopbackConnections(server);
  assert.equal(socket.destroyed, true);
  assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), "complete");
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
  const disconnected = assert.rejects(once(socket, "close"), { code: "ECONNRESET" });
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
