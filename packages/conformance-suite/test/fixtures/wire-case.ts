// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { TargetAdapter } from "../../src/harness/adapter.ts";
import type { ConformanceCase } from "../../src/harness/runner.ts";
import { makeContext, runCase } from "../../src/harness/runner.ts";
import { ReferenceTargetAdapter } from "../../src/targets/reference-adapter.ts";

export type Reply = (status: number, body: unknown, headers?: Record<string, string>) => void;

/**
 * Run one case against a disposable loopback HTTP server whose every response `responseFor` decides.
 * `hooks` overrides adapter members (fixtures, grants) so a case sees only what the proof declares.
 */
export async function runWire(
  conformanceCase: ConformanceCase,
  responseFor: (url: URL, token: string | undefined, reply: Reply) => unknown,
  hooks: Partial<TargetAdapter> = {}
) {
  const inner = new ReferenceTargetAdapter();
  const { streams } = await inner.setup();
  const server = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? "/", "http://fixture.invalid");
    if (incoming.headers["pdpp-version"] === "0.1") {
      response.setHeader("PDPP-Version", "0.1");
    }
    const reply: Reply = (status, payload, headers) => {
      response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(payload));
    };
    const body = responseFor(url, incoming.headers.authorization, reply);
    if (!response.headersSent) {
      reply(body === undefined ? 404 : 200, body);
    }
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const adapter = Object.create(inner, {
      baseUrl: { value: `http://127.0.0.1:${address.port}` },
      ...Object.fromEntries(Object.entries(hooks).map(([name, value]) => [name, { value, configurable: true }])),
    }) as TargetAdapter;
    return await runCase(conformanceCase, makeContext(adapter, streams));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await inner.teardown();
  }
}
