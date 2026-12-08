// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The transport used for padded header values writes the padding to the socket.
//
// Protected risk: with Fetch a padded PDPP-Version value is trimmed before it is sent, so RS-11's padded-version
// case would pass against any receiver and show nothing about how the receiver treats padding.

import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { describe, it } from "node:test";

import { rawHeaderFetch } from "../src/harness/raw-fetch.ts";

const PADDED_LINE = /PDPP-Version: \t?\s*\t0\.1\t \r\n/u;

describe("rawHeaderFetch", () => {
  it("writes a padded header value to the socket and returns the receiver's reply", async () => {
    let received = "";
    const server = createServer((socket) => {
      socket.on("data", (chunk) => {
        received += chunk.toString("latin1");
        if (received.includes("\r\n\r\n")) {
          socket.end("HTTP/1.1 200 OK\r\nPDPP-Version: 0.1\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const reply = await rawHeaderFetch(`http://127.0.0.1:${port}/x`, { headers: { "PDPP-Version": " \t0.1\t " } });
      assert.equal(reply.status, 200);
      assert.equal(reply.headers.get("pdpp-version"), "0.1");
      assert.equal(await reply.text(), "{}");
      assert.match(received, PADDED_LINE);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
