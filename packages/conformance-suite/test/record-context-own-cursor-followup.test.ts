// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core Section 8: a page cursor is bound to the first page's context, including any changes_since token, and a
// client MUST follow it with the same context. The "an added changes_since=beginning" variant of the page-cursor
// binding cases opens a page under changes_since and must follow that page's own cursor under the same
// changes_since. A front that enforces the binding (a cursor issued under changes_since is refused without it)
// would otherwise answer 400 invalid_cursor and the variant could never be observed.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RECORD_CONTEXT_CASES } from "../src/tests/record-context.ts";

const CASE_IDS = [
  "RS-21/client-page-cursor-binds-grant-stream-fields-and-order",
  "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
];

/** Forwards to the self-test server and enforces the changes_since half of the cursor binding. */
async function bindingFront(target: string) {
  const openedUnderSync = new Set<string>();
  const followUps: { changesSince: string | null; openedUnderSync: boolean; status: number }[] = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", target);
    const cursor = url.searchParams.get("cursor");
    const sync = url.searchParams.get("changes_since");
    const headers = Object.fromEntries(
      Object.entries(request.headers).filter(([name]) => name !== "host" && typeof request.headers[name] === "string")
    ) as Record<string, string>;
    const own = cursor !== null && openedUnderSync.has(cursor);
    if (cursor && own !== (sync !== null)) {
      followUps.push({ changesSince: sync, openedUnderSync: own, status: 400 });
      response.writeHead(400, { "content-type": "application/json", "pdpp-version": "0.1" });
      response.end(JSON.stringify({ error: { type: "invalid_request_error", code: "invalid_cursor", message: "x" } }));
      return;
    }
    const upstream = await fetch(url, { method: request.method ?? "GET", headers });
    const text = await upstream.text();
    if (sync !== null && upstream.status === 200) {
      const next = (JSON.parse(text) as { next_cursor?: unknown }).next_cursor;
      if (typeof next === "string") {
        openedUnderSync.add(next);
      }
    }
    if (cursor) {
      followUps.push({ changesSince: sync, openedUnderSync: own, status: upstream.status });
    }
    response.writeHead(upstream.status, {
      "content-type": upstream.headers.get("content-type") ?? "application/json",
      "pdpp-version": upstream.headers.get("pdpp-version") ?? "0.1",
    });
    response.end(text);
  });
  const { port } = await listenLoopback(server);
  return { baseUrl: `http://127.0.0.1:${port}`, followUps, close: () => closeLoopback(server) };
}

for (const caseId of CASE_IDS) {
  test(`${caseId}: a changes_since page is followed under its own changes_since`, async (t) => {
    const subject = new SelfTestAdapter();
    t.after(() => subject.teardown());
    const { streams } = await subject.setup();
    const front = await bindingFront(subject.baseUrl);
    t.after(front.close);
    const adapter = Object.create(subject, { baseUrl: { value: front.baseUrl } }) as SelfTestAdapter;
    const probe = RECORD_CONTEXT_CASES.find((entry) => entry.caseId === caseId);
    assert.ok(probe);
    const observed = await runCase(probe, makeContext(adapter, streams));
    const detail = JSON.stringify(observed.reason ?? observed).slice(0, 600);
    assert.ok(!detail.includes("following its own cursor did not return"), detail);
    // The deliberate replay of another context's cursor is expected to be refused; only a cursor that was opened
    // under changes_since must be followed, and it must be followed under that changes_since.
    const ownFollowUps = front.followUps.filter(({ openedUnderSync }) => openedUnderSync);
    assert.ok(ownFollowUps.length > 0, "the added changes_since variant never followed its own cursor");
    assert.ok(
      ownFollowUps.every(({ status }) => status === 200),
      JSON.stringify(front.followUps)
    );
  });
}
