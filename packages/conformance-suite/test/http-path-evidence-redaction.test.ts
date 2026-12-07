// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "../src/harness/http.ts";

const BASE = "https://example.invalid";
const PLACEHOLDER = "%3Credacted%3E";

test("captured Location hides a synthetic JWT-shaped path segment", async (t) => {
  const fixture = ["eyJhbGciOiJub25lIn0", "eyJzdWIiOiJmaXh0dXJlIn0", "fixture"].join(".");
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(new Response(null, { status: 302, headers: { Location: `/reset/${fixture}` } }))
  );
  const result = await request(BASE, "/oauth/token");
  assert.equal(result.evidence.response.headers.location, `${BASE}/reset/${PLACEHOLDER}`);
  assert.equal(result.headers.get("location"), `/reset/${fixture}`, "wire response is unchanged");
});

test("captured request hides a synthetic opaque path value without changing the wire request", async (t) => {
  const fixture = "Q8jv2KPa1Zt6Rm4Nx9Fh3Yw7Cg5Ds0";
  const path = `/claim/${fixture}`;
  let sent: string | undefined;
  t.mock.method(globalThis, "fetch", (url: URL) => {
    sent = url.pathname;
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  const result = await request(BASE, path);
  assert.equal(sent, path);
  assert.equal(result.evidence.request.url, `${BASE}/claim/${PLACEHOLDER}`);
});

test("captured URL hides a synthetic bearer-shaped segment and preserves ordinary route names", async (t) => {
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(new Response(null, { status: 302, headers: { Location: "/credential/Bearer%20fixture123456789" } }))
  );
  const paths = ["/oauth/token", "/v1/streams/x/records", "/v1/streams/ordinary-hyphenated-stream-name/records"];
  await Promise.all(
    paths.map(async (path) => {
      const result = await request(BASE, path);
      assert.equal(result.evidence.request.url, BASE + path);
      assert.equal(result.evidence.response.headers.location, `${BASE}/credential/${PLACEHOLDER}`);
    })
  );
});
