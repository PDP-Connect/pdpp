// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-2/time-constraint-enforced must be able to tell a server that enforces a
// grant's frozen window from one that answers every windowed grant with an
// empty page.

import assert from "node:assert/strict";
import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";

import { makeContext, runCase } from "../src/harness/runner.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { QUERY_SURFACE_CASES } from "../src/tests/query-surface.ts";

const CASE_ID = "RS-2/time-constraint-enforced";
const BEARER = /^Bearer (?<t>\S+)$/iu;

type Edit = (data: Record<string, unknown>[], field: string) => Record<string, unknown>[];

/** Forward to the reference RS, rewriting record lists read with a windowed grant's token. */
async function startFront(upstream: string, windowed: ReadonlySet<string>, field: string, edit: Edit) {
  const server: Server = createServer(async (incoming, outgoing) => {
    const target = new URL(incoming.url ?? "/", upstream);
    const headers = Object.fromEntries(
      Object.entries(incoming.headers).flatMap(([key, value]) =>
        typeof value === "string" && key !== "host" ? [[key, value]] : []
      )
    );
    const answer = await fetch(target, { headers, method: incoming.method ?? "GET", redirect: "manual" });
    let body = Buffer.from(await answer.arrayBuffer());
    const token = BEARER.exec(incoming.headers.authorization ?? "")?.groups?.t ?? "";
    if (windowed.has(token) && answer.status === 200 && target.pathname.endsWith("/records")) {
      const parsed = JSON.parse(body.toString("utf8")) as { data: Record<string, unknown>[] };
      parsed.data = edit(parsed.data, field);
      body = Buffer.from(JSON.stringify(parsed));
    }
    const copied = Object.fromEntries(
      [...answer.headers.entries()].filter(
        ([key]) => !["content-encoding", "content-length", "transfer-encoding"].includes(key)
      )
    );
    outgoing.writeHead(answer.status, copied).end(body);
  });
  await listenLoopback(server);
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

async function judge(edit: Edit | undefined) {
  const inner = new ReferenceTargetAdapter();
  const { streams } = await inner.setup();
  const field = streams.find((stream) => stream.consentTimeField)?.consentTimeField;
  assert.ok(field);
  const windowed = new Set<string>();
  const issue = inner.issueGrant.bind(inner);
  inner.issueGrant = async (request) => {
    const issued = await issue(request);
    if (issued && request.timeConstraint) {
      windowed.add(issued.accessToken);
    }
    return issued;
  };
  const front = await startFront(inner.baseUrl, windowed, field, edit ?? ((data) => data));
  try {
    const adapter = Object.create(inner, { baseUrl: { value: front.url } }) as typeof inner;
    const conformanceCase = QUERY_SURFACE_CASES.find((c) => c.caseId === CASE_ID);
    assert.ok(conformanceCase);
    return await runCase(conformanceCase, makeContext(adapter, streams));
  } finally {
    await closeLoopback(front.server);
    await inner.teardown();
  }
}

test("RS-2 time constraint: the clean target passes", async () => {
  const result = await judge(undefined);
  assert.equal(result.outcome, "pass", result.detail ?? "");
});

test("RS-2 time constraint: a server that answers every windowed grant with an empty page fails", async () => {
  const result = await judge(() => []);
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

test("RS-2 time constraint: a server that returns a record from outside the window still fails", async () => {
  const result = await judge((data, field) => [
    ...data,
    ...data
      .slice(0, 1)
      .map((first) => ({ ...first, data: { ...(first.data as object), [field]: "2999-01-01T00:00:00Z" } })),
  ]);
  assert.equal(result.outcome, "fail", result.detail ?? "");
});
