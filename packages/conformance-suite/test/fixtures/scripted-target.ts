// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A loopback resource server whose every reply a test writes by hand: the one input that tells a
// correct verdict from a wrong one. Every reply selects Core 0.1, as a conforming server's does.

import type { IncomingHttpHeaders, Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { SeededStream, TargetAdapter } from "../../src/harness/adapter.ts";
import type { CaseResult } from "../../src/report/result.ts";
import type { ConformanceCase } from "../../src/harness/runner.ts";
import { makeContext, runCase } from "../../src/harness/runner.ts";

const BEARER = /^Bearer /u;

export interface ScriptedRequest {
  readonly headers: IncomingHttpHeaders;
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly token: string;
}

export interface ScriptedReply {
  readonly body?: string | Uint8Array;
  readonly headers?: Record<string, string>;
  readonly status?: number;
}

export type Script = (request: ScriptedRequest) => ScriptedReply | null;

export const jsonReply = (body: unknown, status = 200, headers: Record<string, string> = {}): ScriptedReply => ({
  status,
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body),
});

/** Serves the script until the run ends. An unscripted request is a 404 with no body. */
export async function runAgainstScript(
  scenario: ConformanceCase,
  script: Script,
  adapter: (baseUrl: string) => Partial<TargetAdapter>,
  streams: readonly SeededStream[] = []
): Promise<CaseResult & { readonly seen: readonly ScriptedRequest[] }> {
  const seen: ScriptedRequest[] = [];
  const server: Server = createServer((incoming, outgoing) => {
    const url = new URL(incoming.url ?? "/", "http://scripted.invalid");
    const request: ScriptedRequest = {
      headers: incoming.headers,
      method: incoming.method ?? "GET",
      path: url.pathname,
      query: url.searchParams,
      token: String(incoming.headers.authorization ?? "").replace(BEARER, ""),
    };
    seen.push(request);
    const reply = script(request) ?? { status: 404 };
    outgoing.writeHead(reply.status ?? 200, { "PDPP-Version": "0.1", ...reply.headers }).end(reply.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const target = {
      baseUrl,
      targetId: "scripted",
      targetVersion: "1",
      roles: ["resource-server"],
      capabilities: {},
      ...adapter(baseUrl),
    } as unknown as TargetAdapter;
    const result = await runCase(scenario, makeContext(target, streams));
    return Object.assign(result, { seen });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
