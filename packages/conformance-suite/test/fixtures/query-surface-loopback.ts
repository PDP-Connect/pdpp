// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A loopback target for driving one query-surface case against scripted HTTP replies.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { SeededStream, TargetAdapter } from "../../src/harness/adapter.ts";
import { makeContext, runCase } from "../../src/harness/runner.ts";
import { QUERY_SURFACE_CASES, SYNC_VISIBILITY_CASES } from "../../src/tests/query-surface.ts";

export interface Reply {
  readonly status: number;
  readonly body: unknown;
}
export type Handler = (url: URL, method: string) => Reply;

export const EXPIRED = { error: { type: "invalid_request_error", code: "cursor_expired", message: "expired" } };
export const R1 = { object: "record", id: "r1", instance_id: "i1", stream: "items", data: { id: "r1", name: "a" } };
export const TERMINAL = { object: "list", data: [R1], has_more: false, next_changes_since: "tok" };

export function stream(extra: Partial<SeededStream> = {}): SeededStream {
  return {
    name: "items",
    fields: ["id", "name"],
    primaryKey: ["id"],
    recordCount: 2,
    semantics: "mutable_state",
    ...extra,
  } as unknown as SeededStream;
}

export async function drive(
  caseId: string,
  handler: Handler,
  options: { adapter?: Partial<TargetAdapter>; streams?: readonly SeededStream[] } = {}
): Promise<{ outcome: string; detail?: string }> {
  const found = [...QUERY_SURFACE_CASES, ...SYNC_VISIBILITY_CASES].find((entry) => entry.caseId === caseId);
  assert.ok(found, caseId);
  const server = createServer((request, response) => {
    const reply = handler(new URL(request.url ?? "/", "http://x"), request.method ?? "GET");
    response.writeHead(reply.status, { "content-type": "application/json", "pdpp-version": "0.1" });
    response.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const adapter = {
    baseUrl: `http://127.0.0.1:${port}`,
    capabilities: {},
    issueGrant: () =>
      Promise.resolve({ accessToken: "tok", grantId: "g", streams: [{ name: "items", fields: ["id"] }] }),
    ...options.adapter,
  } as unknown as TargetAdapter;
  try {
    return await runCase(found, makeContext(adapter, options.streams ?? [stream()]));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
