// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { once } from "node:events";
import type { AddressInfo, Server } from "node:net";

export async function listenLoopback(server: Server, port = 0): Promise<AddressInfo> {
  await once(server.listen(port, "127.0.0.1"), "listening");
  const address = server.address();
  if (address && typeof address !== "string") {
    return address;
  }
  throw new Error("Loopback server did not bind a TCP address.");
}

export function closeLoopback(server: Server & { closeAllConnections?: () => void }): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error?: NodeJS.ErrnoException) => {
      if (error && error.code !== "ERR_SERVER_NOT_RUNNING") {
        reject(error);
      } else {
        resolve();
      }
    });
    // Stop accepting new connections before destroying both active and idle HTTP sockets.
    server.closeAllConnections?.();
  });
}
