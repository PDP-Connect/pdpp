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
  let mode: "ordinary" | "malformed" | "empty" | "unsupported" | "missing" = "ordinary";
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url);
    if (url.origin === metadataUrl.origin && url.pathname === metadataUrl.pathname) {
      if (mode === "unsupported") {
        return Promise.resolve(Response.json({ resource: baseUrl, pdpp_self_export_supported: false }));
      }
      if (mode === "missing") {
        return Promise.resolve(Response.json({ resource: baseUrl }));
      }
    }
    if (url.origin === recordsUrl.origin && url.pathname === recordsUrl.pathname) {
      ownerLimits.push(url.searchParams.get("limit"));
      const headers = { "PDPP-Version": "0.1" };
      if (mode === "malformed") {
        return Promise.resolve(Response.json({ object: "record", id: "x" }, { headers }));
      }
      if (mode === "empty") {
        return Promise.resolve(Response.json({ object: "list", data: [], has_more: false }, { headers }));
      }
    }
    return nativeFetch(input, init);
  });
  const assess = () => runCase(scenario, makeContext(adapter, [stream]));
  assert.equal((await assess()).outcome, "pass");
  mode = "malformed";
  assert.equal((await assess()).outcome, "fail");
  mode = "empty";
  assert.equal((await assess()).outcome, "not-run");
  mode = "unsupported";
  assert.equal((await assess()).outcome, "warning");
  mode = "missing";
  assert.equal((await assess()).outcome, "not-run");
  assert.deepEqual(ownerLimits, ["1", "1", "1"]);
});
