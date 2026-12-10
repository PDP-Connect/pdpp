// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SeededStream } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";

test("RS-13 uses observed metadata and a real owner record list, not the adapter flag or status alone", async (t) => {
  const scenario =
    RESOURCE_SERVER_CASES.find(({ caseId }) => caseId === "RS-13/self-export-supported") ??
    assert.fail("Missing the owner self-export case");
  const standIn = await startResourceStandIn();
  t.after(standIn.close);
  const owner = standIn.ownerToken;
  assert.ok(owner);
  const baseUrl = standIn.resource;
  const queryBase = new URL(standIn.queryBase).pathname;
  const stream: SeededStream = {
    name: standIn.fixture.cast.streams.primary,
    fields: ["id"],
    primaryKey: ["id"],
    recordCount: 1,
    semantics: "mutable_state",
  };
  const self = new SelfTestAdapter();
  const adapter = Object.create(self, {
    baseUrl: { configurable: true, writable: true, value: baseUrl },
    queryBase: { configurable: true, writable: true, value: queryBase },
    capabilities: { configurable: true, writable: true, value: { ...self.capabilities, selfExport: false } },
    ownerReadParams: { configurable: true, writable: true, value: { limit: "1" } },
    ownerToken: { configurable: true, writable: true, value: async () => owner },
  }) as SelfTestAdapter;
  const recordsUrl = new URL(`${queryBase}/streams/${encodeURIComponent(stream.name)}/records`, baseUrl);
  const metadataUrl = new URL("/.well-known/oauth-protected-resource", baseUrl);
  const nativeFetch = globalThis.fetch;
  const ownerLimits: (string | null)[] = [];
  let mode:
    | "ordinary"
    | "malformed"
    | "empty"
    | "tombstone"
    | "wrong-stream"
    | "hollow"
    | "unsupported"
    | "missing"
    | "wrong-type"
    | "unrelated-resource"
    | "metadata-503"
    | "metadata-404"
    | "owner-503"
    | "owner-interrupted" = "ordinary";
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url);
    if (url.origin === metadataUrl.origin && url.pathname === metadataUrl.pathname) {
      if (mode === "unsupported") {
        return Promise.resolve(Response.json({ resource: baseUrl, pdpp_self_export_supported: false }));
      }
      if (mode === "missing") {
        return Promise.resolve(Response.json({ resource: baseUrl }));
      }
      if (mode === "wrong-type") {
        return Promise.resolve(Response.json({ resource: baseUrl, pdpp_self_export_supported: "true" }));
      }
      if (mode === "unrelated-resource") {
        return Promise.resolve(
          Response.json({ resource: new URL("/other-resource", baseUrl).href, pdpp_self_export_supported: false })
        );
      }
      if (mode === "metadata-503" || mode === "metadata-404") {
        return Promise.resolve(new Response(null, { status: mode === "metadata-503" ? 503 : 404 }));
      }
    }
    if (url.origin === recordsUrl.origin && url.pathname === recordsUrl.pathname) {
      ownerLimits.push(url.searchParams.get("limit"));
      const headers = { "PDPP-Version": "0.1" };
      if (mode === "malformed") {
        return Promise.resolve(Response.json({ object: "record", id: "x" }, { headers }));
      }
      if (mode === "empty" || mode === "tombstone" || mode === "wrong-stream" || mode === "hollow") {
        const record = { object: "record", stream: stream.name, id: "record-1", data: { id: "record-1" } };
        const byMode = {
          empty: [],
          tombstone: [{ object: "record", stream: stream.name, id: record.id, deleted: true }],
          "wrong-stream": [{ ...record, stream: "other-stream" }],
          hollow: [{ object: "record", stream: stream.name, data: {} }],
        };
        return Promise.resolve(Response.json({ object: "list", data: byMode[mode], has_more: false }, { headers }));
      }
      if (mode === "owner-503") {
        return Promise.resolve(new Response(null, { status: 503, headers }));
      }
      if (mode === "owner-interrupted") {
        return Promise.reject(new TypeError("The mock owner read did not complete."));
      }
    }
    return nativeFetch(input, init);
  });
  const assess = (streams: readonly SeededStream[] = [stream]) => runCase(scenario, makeContext(adapter, streams));
  assert.equal((await assess()).outcome, "pass");
  assert.equal((await assess([{ ...stream, recordCount: 0 }])).outcome, "not-run");
  assert.deepEqual(ownerLimits, ["1"]);
  mode = "malformed";
  assert.equal((await assess()).outcome, "fail");
  mode = "empty";
  assert.equal((await assess()).outcome, "fail");
  mode = "tombstone";
  assert.equal((await assess()).outcome, "fail");
  mode = "wrong-stream";
  assert.equal((await assess()).outcome, "fail");
  mode = "hollow";
  assert.equal((await assess()).outcome, "fail");
  mode = "owner-503";
  const unavailable = await assess();
  assert.equal(unavailable.outcome, "inconclusive");
  assert.equal(unavailable.evidence?.length, 2);
  mode = "owner-interrupted";
  const interrupted = await assess();
  assert.equal(interrupted.outcome, "inconclusive");
  assert.equal(interrupted.evidence?.length, 1);
  assert.deepEqual(
    ownerLimits,
    Array.from({ length: 8 }, () => "1")
  );
  mode = "unsupported";
  assert.equal((await assess()).outcome, "warning");
  mode = "missing";
  assert.equal((await assess()).outcome, "not-run");
  mode = "wrong-type";
  assert.equal((await assess()).outcome, "fail");
  mode = "unrelated-resource";
  assert.equal((await assess()).outcome, "not-run");
  mode = "metadata-503";
  assert.equal((await assess()).outcome, "inconclusive");
  mode = "metadata-404";
  assert.equal((await assess()).outcome, "not-run");
  assert.equal(ownerLimits.length, 8);
});
