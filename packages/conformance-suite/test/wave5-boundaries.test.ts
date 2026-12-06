// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { redactCredentials } from "../src/harness/adapter.ts";
import { createFixtureGrants } from "../src/harness/client-grants.ts";
import { request } from "../src/harness/http.ts";
import { lifecycleEndpoint } from "../src/tests/lifecycle-case.ts";
import { matchesSignedHandoff } from "../src/tests/resource-server.ts";

const MARKER = "inert-fixture-marker";
const AT = Date.parse("2026-01-01T00:00:00Z");

test("lifecycle discovery requires an explicit safe absolute HTTP(S) endpoint", () => {
  assert.equal(lifecycleEndpoint("https://api.invalid/lifecycle")?.host, "api.invalid");
  for (const value of [
    "/lifecycle",
    "//route.invalid/lifecycle",
    "https://route.invalid/life\tcycle",
    "https://route.invalid/lifecycle#part",
    "https://inert-fixture@route.invalid/lifecycle",
    "https:route.invalid/lifecycle",
  ]) {
    assert.equal(lifecycleEndpoint(value), null);
  }
});

test("captured redirect fragments and embedded user info are never included in evidence", async (t) => {
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(
      new Response(null, { status: 302, headers: { location: `https://storage.invalid/object#${MARKER}` } })
    )
  );
  const response = await request("https://issuer.invalid", "/fixture");
  const location = response.evidence.response.headers.location;
  assert.ok(location, "the redirect location is recorded");
  assert.equal(location.includes(MARKER), false);
  assert.equal(redactCredentials(`fixture link https://${MARKER}@storage.invalid/object`).includes(MARKER), false);
});

test("a redirect's unverified naming is not delivery proof and a matching baseline stays attributable", () => {
  const mock = (origin: string) => ({
    status: 302,
    headers: new Headers({ location: `${origin}/blob/fixture-record?sig=fixture-value` }),
  });
  const goodShape = {
    origin: "https://storage.invalid",
    path: "/blob/{blob-id}",
    signingFields: "sig",
    namesFixtureBlob: true,
  };
  assert.equal(matchesSignedHandoff(mock("https://unrelated.invalid"), goodShape, "fixture-record"), false);
  assert.equal(matchesSignedHandoff(mock("https://storage.invalid"), undefined, "fixture-record"), false);
  assert.equal(matchesSignedHandoff(mock("https://storage.invalid"), goodShape, "fixture-record"), true);
});

test("a completion earlier than AS acceptance requires an earlier owner-choice receipt", () => {
  let now = AT;
  const client = {
    id: "fixture-client",
    confidential: true,
    method: "fixture",
    authenticate: () => true,
  } as Parameters<typeof createFixtureGrants>[1];
  const fixture = createFixtureGrants(() => now, client);
  assert.ok(
    fixture.issue({
      access_mode: "continuous",
      client: { client_id: "fixture-client" },
      grant_id: "fixture-grant",
      issued_at: new Date(AT).toISOString(),
      purpose_code: "https://pdpp.dev/purposes/test",
      source: { id: "fixture-source", kind: "connector" },
      source_declaration: { version: "1" },
      streams: [],
      subject: { id: "fixture-owner" },
      version: "0.1.0",
    })
  );
  fixture.endGrant("fixture-grant", "delete");
  const access = fixture.issueRecovery(["fixture-grant"]);
  assert.ok(access);
  function invoke(fields: Record<string, string>) {
    let status = 0;
    let body = "";
    const response = {
      writeHead: (value: number) => {
        status = value;
        return response;
      },
      end: (value: string) => {
        body = value;
        return response;
      },
    } as never;
    fixture.lifecycle(
      new URLSearchParams({ token: access?.access_token ?? "", grant_id: "fixture-grant", ...fields }),
      response
    );
    return { status, body: JSON.parse(body) };
  }
  const { instruction_id } = invoke({}).body.grants[0].erasure;
  const write = (report: string, offset: number) =>
    invoke({ report, instruction_id, reported_at: new Date(AT + offset).toISOString() });
  now += 4000;
  assert.equal(write("completed", -1000).status, 400);
  assert.equal(write("received", -2000).status, 200);
  assert.equal(write("completed", -1000).status, 200);
});
