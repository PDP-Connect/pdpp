// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The sources a deployment serves come from the kit's `ownerSources` route, so the case that compares each served source's
// metadata (8.L2038b) probes the sources the product lists, and stays Not run for a kit with no such route.
//
// Protected risk: 8.L2038b ending "openProtectedSources" Not run on every kit run, though the kit binds `ownerSources`.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { servedSourcesOfKit } from "../src/harness/resource-family-reads.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const serve = async (status: number, body: unknown) => {
  const server = createServer((_request, response) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
};

const withRoute = (base: string, route?: Record<string, unknown>): KitRun => {
  const run = runFor(base);
  const { ownerSources: _drop, ...routes } = (run.parameters.routes ?? {}) as Record<string, unknown>;
  return { ...run, parameters: { ...run.parameters, routes: { ...routes, ...(route && { ownerSources: route }) } } } as unknown as KitRun;
};
const ROUTE = { method: "GET", url: "{as}/sources", as: "owner", returns: { sourceIds: "$.sources[*].source_id" } };

test("each source the product lists is probed with a tokenless read naming it", async () => {
  const product = await serve(200, { sources: [{ source_id: "s1" }, { source_id: "s2" }] });
  try {
    const { servedSourceProbes } = servedSourcesOfKit(withRoute(product.base, ROUTE), () => "notes");
    assert.deepEqual(await servedSourceProbes?.(), [
      { sourceId: "s1", path: "/streams/notes/records", query: { source: "s1" } },
      { sourceId: "s2", path: "/streams/notes/records", query: { source: "s2" } },
    ]);
  } finally {
    product.close();
  }
});

test("broken twin: a refused list or a list of non-strings names no source", async () => {
  for (const [status, body] of [[401, { error: "unauthorized" }], [200, { sources: [{ source_id: 3 }] }]] as const) {
    const product = await serve(status, body);
    try {
      const { servedSourceProbes } = servedSourcesOfKit(withRoute(product.base, ROUTE), () => "notes");
      assert.deepEqual(await servedSourceProbes?.(), []);
    } finally {
      product.close();
    }
  }
});

test("no route, or a route that maps no sourceIds, states no probes", () => {
  assert.deepEqual(servedSourcesOfKit(withRoute("http://127.0.0.1:9"), () => "notes"), {});
  assert.deepEqual(servedSourcesOfKit(withRoute("http://127.0.0.1:9", { ...ROUTE, returns: undefined }), () => "notes"), {});
});
