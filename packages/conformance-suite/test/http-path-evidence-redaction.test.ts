// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import * as http from "../src/harness/http.ts";

const BASE = "https://example.invalid:8443";
const MASK = "%3Credacted%3E";
const CODE = "a".repeat(20);

test("a short path value and ordinary query values are absent from capture, not from the wire", async (t) => {
  const path = `/reset/${CODE}?page=${CODE}&page=second&empty=#fragment`;
  let sent: string | undefined;
  t.mock.method(globalThis, "fetch", (url: URL) => {
    sent = url.href;
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  const result = await http.request(BASE, path);
  assert.equal(sent, BASE + path);
  assert.equal(result.evidence.request.url, `${BASE}/${MASK}/${MASK}?page=${MASK}&page=${MASK}&empty=${MASK}`);
});

test("a Location keeps only header presence, not a short path value, userinfo, query values, or fragment", async (t) => {
  const location = `https://name:fixture@example.invalid:8443/reset/${CODE}?view=${CODE}#fixture`;
  t.mock.method(globalThis, "fetch", () => Promise.resolve(new Response(null, { status: 302, headers: { location } })));
  const result = await http.request(BASE, "/oauth/token");
  assert.equal(result.evidence.request.url, `${BASE}/oauth/token`);
  assert.equal(result.headers.get("location"), location);
  assert.equal(result.evidence.response.headers.location, "<redacted>");
});

test("a driven Core route stays readable without publishing identifiers spelled like route words", async (t) => {
  t.mock.method(globalThis, "fetch", () => Promise.resolve(new Response(null, { status: 204 })));
  const result = await http.request(BASE, "/v1/streams/token/records/revoke");
  assert.equal(result.evidence.request.url, `${BASE}/v1/streams/${MASK}/records/${MASK}`);
});

test("a discovered endpoint cannot allowlist arbitrary segments in captured URLs", async (t) => {
  const endpoint = `${BASE}/tenant/oauth2/check-token`;
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(
      new Response(null, { status: 302, headers: { location: `https://elsewhere.invalid/tenant/${CODE}` } })
    )
  );
  const result = await http.request(endpoint, "", { advertisedEvidenceRoute: endpoint, query: { value: CODE } });
  assert.equal(result.evidence.request.url, `${BASE}/${MASK}/${MASK}/${MASK}?value=${MASK}`);
  assert.equal(result.evidence.response.headers.location, "<redacted>");
});

test("relative protocol links resolve from the wire URL, not from the published route shape", async (t) => {
  t.mock.method(globalThis, "fetch", () => Promise.resolve(new Response(null, { status: 204 })));
  const result = await http.request(BASE, `/v1/streams/${CODE}/records`);
  assert.equal(http.resolveResponseLink(result, "assets/data"), `${BASE}/v1/streams/${CODE}/assets/data`);
});

test("the existing synthetic JWT, opaque and bearer guards still mask dynamic path segments", async (t) => {
  const fixtures = [
    ["eyJhbGciOiJub25lIn0", "eyJzdWIiOiJmaXh0dXJlIn0", "fixture"].join("."),
    "Q8jv2KPa1Zt6Rm4Nx9Fh3Yw7Cg5Ds0",
    "Bearer%20fixture123456789",
  ];
  let location = "";
  t.mock.method(globalThis, "fetch", () => Promise.resolve(new Response(null, { status: 302, headers: { location } })));
  for (const value of fixtures) {
    location = `/authorize/${value}`;
    // biome-ignore lint/performance/noAwaitInLoops: the wire mock supplies the current fixture.
    const result = await http.request(BASE, `/v1/streams/${value}/records`);
    assert.equal(result.headers.get("location"), location);
    assert.equal(result.evidence.response.headers.location, "<redacted>");
    assert.equal(result.evidence.request.url, `${BASE}/v1/streams/${MASK}/records`);
  }
});

test("an advertised prefix defines route position without retaining its arbitrary text", async (t) => {
  const pathname = "/deployment/custom-core/streams/example/records";
  t.mock.method(globalThis, "fetch", () => Promise.resolve(new Response(null, { status: 204 })));
  const [advertised, ordinary] = await Promise.all([
    http.withEvidenceRoutes(BASE, "/deployment/custom-core", undefined, () => http.request(BASE, pathname)),
    http.request(BASE, pathname),
  ]);
  assert.equal(advertised.evidence.request.url, `${BASE}/${MASK}/${MASK}/streams/${MASK}/records`);
  assert.equal(ordinary.evidence.request.url, `${BASE}/${MASK}/${MASK}/${MASK}/${MASK}/${MASK}`);
});

test("terminal values never become structural solely by spelling route words", async (t) => {
  t.mock.method(globalThis, "fetch", () => Promise.resolve(new Response(null, { status: 204 })));
  const [callback, blob, nested] = await Promise.all([
    http.request(BASE, "/authorize/revoke"),
    http.request(BASE, "/v1/blobs/token"),
    http.request(BASE, "/v1/streams/token/records/revoke/blobs/authorize"),
  ]);
  assert.equal(callback.evidence.request.url, `${BASE}/authorize/${MASK}`);
  assert.equal(blob.evidence.request.url, `${BASE}/v1/blobs/${MASK}`);
  assert.equal(nested.evidence.request.url, `${BASE}/v1/streams/${MASK}/records/${MASK}/${MASK}/${MASK}`);
});
