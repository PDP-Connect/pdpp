// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { connectorOf, mintOwnerToken, writeQuery } from "../src/targets/vana-ps-owner.ts";

const SOURCE = "https://registry.pdpp.dev/connectors/spotify";

test("an owner token is requested for the one source it is for, with the boot credential", async () => {
  const seen: { url: string; auth: string | null; body: unknown }[] = [];
  const http: typeof fetch = (input, init) => {
    seen.push({
      url: String(input),
      auth: new Headers(init?.headers).get("authorization"),
      body: JSON.parse(String(init?.body)),
    });
    return Promise.resolve(Response.json({ access_token: "scoped" }));
  };
  assert.equal(await mintOwnerToken("http://ps.test", "boot", SOURCE, http), "scoped");
  assert.deepEqual(seen, [
    { url: "http://ps.test/pdpp/v1/owner/token", auth: "Bearer boot", body: { source_id: SOURCE } },
  ]);
});

test("a source the server refuses an owner token for yields no token", async () => {
  const http: typeof fetch = () => Promise.resolve(Response.json({ error: "not_found" }, { status: 404 }));
  assert.equal(await mintOwnerToken("http://ps.test", "boot", SOURCE, http), null);
});

test("a write names the source's method, first binding generation and any extra selector", () => {
  assert.equal(connectorOf(SOURCE), "spotify");
  assert.equal(writeQuery(SOURCE), "method=spotify&binding_generation=1");
  assert.equal(
    writeQuery(SOURCE, { instance: "spotify:0xa" }),
    "instance=spotify%3A0xa&method=spotify&binding_generation=1"
  );
});
