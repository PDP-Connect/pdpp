// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { MissingFamilyInput, runFamilyCase } from "../src/harness/runner.ts";
import { resolvePlaceholders } from "../src/targets/vana-personal-server.ts";
import type { VanaFamilyConfig } from "../src/targets/vana-ps-families.ts";
import { vanaFamilies } from "../src/targets/vana-ps-families.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const placeholder = (name: string) => `$\u007b${name}}`;
const SET_NOT_SET = /Set NOT_SET/u;

const config: VanaFamilyConfig = {
  baseUrl: "http://ps.test",
  clientId: "music_recommendations",
  redirectUri: "https://app.example.com/callback",
  operatorToken: "operator-secret",
  ownerBootstrapToken: "boot-secret",
  purposeCode: "https://pdpp.dev/purpose/personalization",
  sourceId: "https://registry.pdpp.dev/connectors/spotify",
  stream: { name: "top_artists", fields: ["id", "name"] },
};

interface Call {
  readonly body: string;
  readonly headers: Headers;
  readonly method: string;
  readonly url: string;
}

/** A fake server: records every call and answers by route. */
function fakeServer(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  const http = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    return request.text().then((body) => {
      const call = { url: request.url, method: request.method, headers: request.headers, body };
      calls.push(call);
      return answer(call);
    });
  }) as typeof fetch;
  return { calls, http };
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

test("introspection mints an owner bearer from the boot credential, then asks the co-located route", async () => {
  const { calls, http } = fakeServer((call) =>
    call.url.endsWith("/pdpp/v1/owner/token") ? json({ access_token: "owner-bearer" }) : json({ active: true })
  );
  const { tokens } = vanaFamilies(config, http);
  assert.deepEqual(await tokens?.introspect("client-token"), { active: true });
  assert.equal(calls[0]?.headers.get("authorization"), "Bearer boot-secret");
  assert.equal(calls[1]?.url, "http://ps.test/pdpp/v1/introspect");
  assert.equal(calls[1]?.headers.get("authorization"), "Bearer owner-bearer");
  assert.equal(new URLSearchParams(calls[1]?.body).get("token"), "client-token");
});

test("an owner credential the server refuses is a named missing input, not an inactive token", async () => {
  const { http } = fakeServer(() => json({ error: "invalid_token" }, 401));
  const { tokens } = vanaFamilies(config, http);
  await assert.rejects(tokens?.introspect("t") ?? Promise.reject(new Error("no tokens family")), MissingFamilyInput);
});

test("the token family reads with the token over the server's own stream route and names the ordinary selection", async () => {
  const { calls, http } = fakeServer(() => json({ data: [] }));
  const { tokens } = vanaFamilies(config, http);
  assert.ok(tokens);
  await tokens.read("client-token");
  assert.equal(calls[0]?.url, "http://ps.test/v1/streams/top_artists/records?limit=1");
  assert.equal(calls[0]?.headers.get("authorization"), "Bearer client-token");
  assert.equal(tokens.metadataUrl, "http://ps.test/.well-known/oauth-authorization-server/pdpp/v1");
  assert.deepEqual(tokens.ordinaryDetail, {
    type: "https://pdpp.dev/data-access",
    source: { id: "https://registry.pdpp.dev/connectors/spotify" },
    purpose_code: "https://pdpp.dev/purpose/personalization",
    access_mode: "continuous",
    streams: [{ name: "top_artists", fields: ["id", "name"] }],
  });
});

test("declaration admission posts the operator credential and maps the server's decision", async () => {
  const { calls, http } = fakeServer((call) =>
    call.body.includes("bad") ? json({ error: "invalid_document" }, 400) : json({ version: "r1" })
  );
  const registry = vanaFamilies(config, http).authorization?.declarations;
  assert.ok(registry);
  assert.equal(await registry.admit({ declaration_version: "r1" }), "accepted");
  assert.equal(await registry.admit({ declaration_version: "bad" }), "rejected");
  assert.equal(calls[0]?.url, "http://ps.test/pdpp/declarations");
  assert.equal(calls[0]?.headers.get("authorization"), "Bearer operator-secret");
  assert.equal(calls[0]?.body, JSON.stringify({ declaration_version: "r1" }));
});

test("controls the server lacks stay named missing inputs rather than guesses", async () => {
  const { http } = fakeServer(() => json({}));
  const { authorization } = vanaFamilies(config, http);
  assert.ok(authorization?.declarations);
  await assert.rejects(authorization.declarations.read("s", "r"), MissingFamilyInput);
  await assert.rejects(authorization.declarations.admit({}, "https://other.example"), MissingFamilyInput);
  assert.equal(authorization.review, undefined);
  assert.equal(authorization.controls, undefined);
});

test("no operator credential means no declaration admission control", () => {
  const { operatorToken: _omitted, ...withoutOperator } = config;
  assert.equal(vanaFamilies(withoutOperator).authorization?.declarations, undefined);
});

test("only the families the server can supply are offered", () => {
  const offered = vanaFamilies(config);
  assert.deepEqual(
    Object.keys(offered).sort((a, b) => a.localeCompare(b)),
    ["authorization", "tokens"]
  );
  assert.deepEqual(
    Object.keys(vanaFamilies({ ...config, declaration: { streams: [] } })).sort((a, b) => a.localeCompare(b)),
    ["authorization", "sourceArtifacts", "tokens"]
  );
  assert.equal(offered.tokens?.controls, undefined);
});

test("every token case reads Not verified with a named input when the server lacks the control", async () => {
  const { http } = fakeServer(() => json({}));
  const families = vanaFamilies(config, http);
  const results = await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => runFamilyCase(testCase, { families })));
  for (const result of results) {
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
    assert.ok("missingInput" in result && result.missingInput.length > 0, JSON.stringify(result));
  }
});

test("environment placeholders resolve, and a missing one is an error", () => {
  assert.deepEqual(resolvePlaceholders({ a: [placeholder("X_TOKEN")], b: "plain" }, { X_TOKEN: "v" }), {
    a: ["v"],
    b: "plain",
  });
  assert.throws(() => resolvePlaceholders(placeholder("NOT_SET"), {}), SET_NOT_SET);
});
