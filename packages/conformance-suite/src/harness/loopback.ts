// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { subscribe } from "node:diagnostics_channel";
import { once } from "node:events";
import type { AddressInfo, Server } from "node:net";
import { Socket } from "node:net";

const LOOPBACK_ADDRESS = "127.0.0.1";

interface LoopbackConnections {
  readonly accepted: Set<Socket>;
  readonly clients: Map<number, Socket>;
}

interface LoopbackRun {
  close?: Promise<void>;
  readonly connections?: LoopbackConnections;
  error?: Error | undefined;
}

const runs = new WeakMap<Server, LoopbackRun>();
const listeningClients = new Map<number, Map<number, Socket>>();

subscribe("undici:client:connected", (message) => {
  const { socket } = message as { socket: unknown };
  if (
    !(socket instanceof Socket) ||
    socket.localAddress !== LOOPBACK_ADDRESS ||
    socket.remoteAddress !== LOOPBACK_ADDRESS
  ) {
    return;
  }
  const { localPort, remotePort } = socket;
  const clients = remotePort === undefined ? undefined : listeningClients.get(remotePort);
  if (!clients || localPort === undefined) {
    return;
  }
  clients.set(localPort, socket);
  socket.once("close", () => {
    if (clients.get(localPort) === socket) {
      clients.delete(localPort);
    }
  });
});

export async function listenLoopback(server: Server, port = 0): Promise<AddressInfo> {
  // The client that sends the requests ends an idle connection, never the fixture: they share one event loop, and
  // after a stall the fixture's idle timer could end a connection the client has just sent a request on.
  if ("keepAliveTimeout" in server) {
    server.keepAliveTimeout = 0;
  }
  const listening = once(server.listen(port, LOOPBACK_ADDRESS), "listening");
  const accepted = new Set<Socket>();
  const clients = new Map<number, Socket>();
  const run: LoopbackRun = { connections: { accepted, clients } };
  runs.set(server, run);
  let boundPort: number | undefined;

  const track = (socket: Socket) => {
    accepted.add(socket);
    socket.once("close", () => accepted.delete(socket));
  };
  const recordError = (error: Error) => {
    run.error ??= error;
  };
  const cleanup = () => {
    server.off("connection", track);
    server.off("error", recordError);
    if (boundPort !== undefined && listeningClients.get(boundPort) === clients) {
      listeningClients.delete(boundPort);
    }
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
    boundPort = address.port;
    listeningClients.set(boundPort, clients);
    return address;
  }
  await closeLoopback(server);
  throw new Error("Loopback server did not bind a TCP address.");
}

/**
 * Ends every connection the server accepted, as a crash of its process would, and keeps the server listening.
 * The runner's end of each connection ends at once too: undici can reuse a pooled socket before it reads the reset.
 */
export function resetLoopbackConnections(server: Server): void {
  const connections = runs.get(server)?.connections;
  if (!connections) {
    throw new Error("Start a TCP fixture with listenLoopback before resetting its connections.");
  }
  reset(connections);
}

function reset(connections: LoopbackConnections): void {
  for (const socket of connections.accepted) {
    if (socket.destroyed) {
      continue;
    }
    const clientPort = socket.remotePort;
    socket.resetAndDestroy();
    if (clientPort !== undefined) {
      connections.clients.get(clientPort)?.destroy();
    }
  }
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
    // HTTP close() destroys idle sockets with FIN. Reset tracked sockets first
    // so completed tests release their connections without leaving them in TIME_WAIT.
    if (state.connections) {
      reset(state.connections);
    }
    server.close((error?: NodeJS.ErrnoException) => {
      const failure = error?.code === "ERR_SERVER_NOT_RUNNING" ? state.error : (state.error ?? error);
      if (failure) {
        reject(failure);
      } else {
        resolve();
      }
    });
    if (!state.connections) {
      server.closeAllConnections?.();
    }
  });
  return state.close;
}
