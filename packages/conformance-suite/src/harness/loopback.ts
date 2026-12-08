// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { once } from "node:events";
import type { AddressInfo, Server, Socket } from "node:net";

interface LoopbackRun {
  close?: Promise<void>;
  error?: Error | undefined;
  readonly sockets?: Set<Socket>;
}

const runs = new WeakMap<Server, LoopbackRun>();

export async function listenLoopback(server: Server, port = 0): Promise<AddressInfo> {
  const listening = once(server.listen(port, "127.0.0.1"), "listening");
  const sockets = new Set<Socket>();
  const run: LoopbackRun = { sockets };
  runs.set(server, run);

  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  };
  const recordError = (error: Error) => {
    run.error ??= error;
  };
  const cleanup = () => {
    server.off("connection", track);
    server.off("error", recordError);
  };
  server.on("connection", track);
  server.on("error", recordError);
  server.once("close", cleanup);
  try {
    await listening;
  } catch (error) {
    server.off("close", cleanup);
    cleanup();
    // The bind failure already went to the caller of listenLoopback.
    run.error = undefined;
    throw error;
  }

  const address = server.address();
  if (address && typeof address !== "string") {
    return address;
  }
  await closeLoopback(server);
  throw new Error("Loopback server did not bind a TCP address.");
}

export function closeLoopback(server: Server & { closeAllConnections?: () => void }): Promise<void> {
  let run = runs.get(server);
  if (!run) {
    // An HTTP fixture started elsewhere can still close all of its connections.
    run = {};
    if (server.listening && !server.closeAllConnections) {
      run.close = Promise.reject(new Error("Start a TCP fixture with listenLoopback before closing it."));
    }
    runs.set(server, run);
  }
  const state = run;
  state.close ??= new Promise((resolve, reject) => {
    server.close((error?: NodeJS.ErrnoException) => {
      const failure = error?.code === "ERR_SERVER_NOT_RUNNING" ? state.error : (state.error ?? error);
      if (failure) {
        reject(failure);
      } else {
        resolve();
      }
    });
    // Stop accepting connections first, then interrupt active and idle sockets.
    if (state.sockets) {
      for (const socket of state.sockets) {
        socket.destroy();
      }
    } else {
      server.closeAllConnections?.();
    }
  });
  return state.close;
}
