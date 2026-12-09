// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-13 and RS-16: a bare 200 is no record list, and a Bearer challenge counts only when one challenge states the
// error and a metadata URL that the target really serves, each exactly once.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { parseAuthChallenges, RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";
import { R1, stream } from "./fixtures/query-surface-loopback.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

interface Reply {
  body: unknown;
  headers?: Record<string, string>;
  status: number;
}
type Handler = (url: URL, bearer: string) => Reply;

async function drive(caseId: string, handler: Handler) {
  const found = RESOURCE_SERVER_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(found, caseId);
  const server = createServer((request, response) => {
    const bearer = String(request.headers.authorization ?? "").replace("Bearer ", "");
    const reply = handler(new URL(request.url ?? "/", "http://x"), bearer);
    response.writeHead(reply.status, {
      "content-type": "application/json",
      "pdpp-version": "0.1",
      ...reply.headers,
    });
    response.end(JSON.stringify(reply.body));
  });
  const { port } = await listenLoopback(server);
  const target = {
    baseUrl: `http://127.0.0.1:${port}`,
    capabilities: { ownerTokens: true, selfExport: true },
    issueGrant: () =>
      Promise.resolve({ accessToken: "client", grantId: "g", streams: [{ name: "items", fields: ["id"] }] }),
    ownerToken: () => Promise.resolve("owner"),
  } as unknown as TargetAdapter;
  try {
    return await runCase(found, makeContext(target, [stream()]));
  } finally {
    await closeLoopback(server);
  }
}

const outcome = async (caseId: string, handler: Handler) => legacyOutcomeName((await drive(caseId, handler)).outcome);

describe("RS-13 owner read must be a record list", () => {
  const id = "RS-13/self-export-supported";
  it("fails a 200 whose body is no list", async () => {
    assert.equal(await outcome(id, () => ({ status: 200, body: { ok: true } })), "fail");
  });
  it("fails a list whose rows are not records", async () => {
    assert.equal(
      await outcome(id, () => ({ status: 200, body: { object: "list", data: [1], has_more: false } })),
      "fail"
    );
  });
  it("passes a record list and a genuinely empty list", async () => {
    assert.equal(
      await outcome(id, () => ({ status: 200, body: { object: "list", data: [R1], has_more: false } })),
      "pass"
    );
    assert.equal(
      await outcome(id, () => ({ status: 200, body: { object: "list", data: [], has_more: false } })),
      "pass"
    );
  });
});

describe("parseAuthChallenges", () => {
  it("reads parameters per challenge in a list", () => {
    const parsed = parseAuthChallenges(
      'Basic realm="a", Bearer error="invalid_token", resource_metadata="https://x/m"'
    );
    assert.deepEqual(
      parsed?.map((c) => [c.scheme, c.params.map(([n]) => n)]),
      [
        ["Basic", ["realm"]],
        ["Bearer", ["error", "resource_metadata"]],
      ]
    );
  });
  it("keeps a quoted value from posing as a parameter", () => {
    const parsed = parseAuthChallenges('Bearer realm="error=invalid_token resource_metadata=x"');
    assert.deepEqual(parsed?.[0]?.params, [["realm", "error=invalid_token resource_metadata=x"]]);
  });
  it("rejects an unterminated quote", () => {
    assert.equal(parseAuthChallenges('Bearer realm="x'), undefined);
  });
});

describe("RS-16 401 challenge binds to the served metadata", () => {
  const id = "RS-16/401-carries-resource-metadata-challenge";
  const METADATA = {
    resource: "http://r/",
    pdpp_core_query_base: "/v1",
    pdpp_token_kinds_supported: ["client"],
    pdpp_self_export_supported: true,
    pdpp_provider_connect_version: "0.1",
  };
  const target =
    (challenge: string, metadata: Reply = { status: 200, body: METADATA }): Handler =>
    (url) =>
      url.pathname.startsWith("/.well-known/")
        ? metadata
        : {
            status: 401,
            headers: { "www-authenticate": challenge },
            body: { error: { code: "invalid_token", type: "authentication_error", message: "no" } },
          };
  const GOOD = 'Bearer error="invalid_token", resource_metadata="/.well-known/oauth-protected-resource"';

  it("passes one Bearer challenge that states both, with the document served", async () => {
    assert.equal(await outcome(id, target(GOOD)), "pass");
  });
  it("fails parameters split across two Bearer challenges", async () => {
    const split = 'Bearer error="invalid_token", Bearer resource_metadata="/.well-known/oauth-protected-resource"';
    assert.equal(await outcome(id, target(split)), "fail");
  });
  it("fails an error value hidden inside a quoted realm", async () => {
    const hidden = 'Bearer realm="error=invalid_token", resource_metadata="/.well-known/oauth-protected-resource"';
    assert.equal(await outcome(id, target(hidden)), "fail");
  });
  it("fails a duplicated parameter", async () => {
    const twice = `${GOOD}, error="invalid_token"`;
    assert.equal(await outcome(id, target(twice)), "fail");
  });
  it("fails an advertised URL that serves no metadata document, though it names the predicted path", async () => {
    const dead = { status: 404, body: { error: { code: "not_found" } } };
    assert.equal(await outcome(id, target(GOOD, dead)), "fail");
  });
  it("fails an advertised URL that serves a document naming another resource", async () => {
    const other = 'Bearer error="invalid_token", resource_metadata="/other-doc"';
    const handler: Handler = (url, bearer) =>
      url.pathname === "/other-doc"
        ? { status: 200, body: { ...METADATA, resource: "http://elsewhere/" } }
        : target(other)(url, bearer);
    assert.equal(await outcome(id, handler), "fail");
  });
});
