// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2442 lists duplicate `PDPP-Version` field lines as an invalid form of its own. `fetch` folds repeated values into
// one comma-joined line, so the 8.L2442e probe sends that form through `repeatedFieldFetch`. These tests read the raw
// request a server receives, which is the only place the two forms differ.

import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { repeatedFieldFetch } from "../src/harness/repeated-field-fetch.ts";

async function serve(handle: (request: IncomingMessage) => { status: number; body: string }) {
  const seen: IncomingMessage[] = [];
  const server = createServer((request, response) => {
    seen.push(request);
    const { status, body } = handle(request);
    response.writeHead(status, { "content-type": "application/json", "x-reply": "one" });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { seen, base: `http://127.0.0.1:${port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

const versionLines = (request: IncomingMessage): string[] => {
  const lines: string[] = [];
  for (let index = 0; index + 1 < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index]?.toLowerCase() === "pdpp-version") {
      lines.push(request.rawHeaders[index + 1] as string);
    }
  }
  return lines;
};

test("the field goes out as one line per value, and other headers once each", async () => {
  const server = await serve(() => ({ status: 400, body: '{"error":{"code":"invalid_request"}}' }));
  try {
    const send = repeatedFieldFetch("PDPP-Version", ["0.1", "0.1"]);
    const reply = await send(new URL(`${server.base}/v1/streams/s/records?limit=1`), {
      method: "GET",
      headers: { "PDPP-Version": "0.1", Authorization: "Bearer t" },
    });
    const [request] = server.seen;
    assert.ok(request);
    assert.deepEqual(versionLines(request), ["0.1", "0.1"]);
    assert.equal(request.headers.authorization, "Bearer t");
    assert.equal(request.url, "/v1/streams/s/records?limit=1");
    assert.equal(reply.status, 400);
    assert.equal(reply.headers.get("x-reply"), "one");
    assert.deepEqual(await reply.json(), { error: { code: "invalid_request" } });
  } finally {
    await server.close();
  }
});

test("a plain fetch of a comma-joined value sends one line, so the two forms differ on the wire", async () => {
  const server = await serve(() => ({ status: 400, body: "{}" }));
  try {
    await fetch(`${server.base}/`, { headers: { "PDPP-Version": "0.1, 0.1" } });
    const [request] = server.seen;
    assert.ok(request);
    assert.deepEqual(versionLines(request), ["0.1, 0.1"]);
  } finally {
    await server.close();
  }
});
