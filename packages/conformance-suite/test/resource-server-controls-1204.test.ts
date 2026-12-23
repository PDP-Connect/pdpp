// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A positive control counts only as a decoded page of the seeded stream. A 5xx, a redirect, or an empty
// or undecodable 200 shows no read that works, so the refusal beside it shows nothing about the rule.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";
import type { Reply } from "./fixtures/query-surface-loopback.ts";
import { R1, stream } from "./fixtures/query-surface-loopback.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const SERVED = { status: 200, body: { object: "list", data: [R1], has_more: false } } satisfies Reply;
const NOT_A_PAGE = { status: 200, body: { object: "page" } } satisfies Reply;
const SERVER_ERROR = { status: 500, body: { error: { code: "server_error" } } } satisfies Reply;
const refusal = (status: number, code: string): Reply => ({
  status,
  body: { error: { type: "invalid_request_error", code, message: "no" } },
});

type Handler = (url: URL, bearer: string) => Reply;

async function drive(caseId: string, handler: Handler, adapter: Partial<TargetAdapter>) {
  const found = RESOURCE_SERVER_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(found, caseId);
  const server = createServer((request, response) => {
    const bearer = String(request.headers.authorization ?? "").replace("Bearer ", "");
    const reply = handler(new URL(request.url ?? "/", "http://x"), bearer);
    response.writeHead(reply.status, { "content-type": "application/json", "pdpp-version": "0.1" });
    response.end(JSON.stringify(reply.body));
  });
  const { port } = await listenLoopback(server);
  const target = {
    baseUrl: `http://127.0.0.1:${port}`,
    capabilities: { ownerTokens: true },
    issueGrant: () =>
      Promise.resolve({ accessToken: "client", grantId: "g", streams: [{ name: "items", fields: ["id"] }] }),
    ownerToken: () => Promise.resolve("owner"),
    ...adapter,
  } as unknown as TargetAdapter;
  try {
    return await runCase(found, makeContext(target, [stream()]));
  } finally {
    await closeLoopback(server);
  }
}

const REJECTS = {
  "RS-9/client-token-view-rejected": (url: URL) => url.searchParams.has("view"),
  "RS-9/client-token-expand-limit-rejected": (url: URL) =>
    [...url.searchParams.keys()].some((key) => key.startsWith("expand_limit")),
};

describe("a control read that is no decoded page is not a working read", () => {
  for (const [caseId, refuses] of Object.entries(REJECTS)) {
    for (const [what, control] of [
      ["an undecodable 200", NOT_A_PAGE],
      ["a 500", SERVER_ERROR],
    ] as const) {
      it(`${caseId} is Not verified when its control is ${what}`, async () => {
        const result = await drive(caseId, (url) => (refuses(url) ? refusal(400, "invalid_request") : control), {});
        assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
      });
    }
    it(`${caseId} passes when its control is a page of the seeded stream`, async () => {
      const result = await drive(caseId, (url) => (refuses(url) ? refusal(400, "invalid_request") : SERVED), {});
      assert.equal(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result));
    });
  }

  const RS4 = "RS-4/token-kind-not-inferred-from-syntax";
  for (const [what, control] of [
    ["an undecodable 200", NOT_A_PAGE],
    ["a 500", SERVER_ERROR],
  ] as const) {
    it(`${RS4} is Not verified when the genuine owner read is ${what}`, async () => {
      const result = await drive(
        RS4,
        (_url, bearer) => (bearer === "owner" ? control : refusal(401, "invalid_token")),
        {}
      );
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
    });
  }
  it(`${RS4} passes when the genuine owner read is a page of the seeded stream`, async () => {
    const result = await drive(
      RS4,
      (_url, bearer) => (bearer === "owner" ? SERVED : refusal(401, "invalid_token")),
      {}
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result));
  });

  const KIND = "RS-4/unrecognized-token-kind-is-unauthorized";
  const kindHook = {
    tokenWithIntrospectedKind: () => Promise.resolve({ accessToken: "odd", grantId: "g2", streams: [] }),
  };
  it(`${KIND} is Not verified when the ordinary read is an undecodable 200`, async () => {
    const result = await drive(
      KIND,
      (_url, bearer) => (bearer === "odd" ? refusal(403, "forbidden") : NOT_A_PAGE),
      kindHook as never
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
  });

  const refusesOdd = (_url: URL, bearer: string) => (bearer === "odd" ? refusal(403, "forbidden") : SERVED);
  it(`${KIND} says "isolated control" in the result when the adapter made the token by an outside fault`, async () => {
    const result = await drive(KIND, refusesOdd, {
      tokenWithIntrospectedKind: () =>
        Promise.resolve({ accessToken: "odd", isolatedControl: "the stopped server's stored token kind was changed" }),
    } as never);
    assert.equal(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result));
    assert.match(JSON.stringify(result), /\(isolated control\)/);
  });
  it(`${KIND} carries no "isolated control" label when the adapter reports none`, async () => {
    const result = await drive(KIND, refusesOdd, kindHook as never);
    assert.equal(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result));
    assert.doesNotMatch(JSON.stringify(result), /isolated control/);
  });

  const VERSION = "RS-11/unsupported-grant-schema-version-rejected";
  const versionHook = {
    grantWithSchemaVersion: (version: string) =>
      Promise.resolve({ accessToken: version === "9000.1.0" ? "future" : "now", grantId: "g3", streams: [] }),
  };
  it(`${VERSION} is Not verified when the supported-version read is an undecodable 200`, async () => {
    const result = await drive(
      VERSION,
      (_url, bearer) => (bearer === "future" ? refusal(400, "unsupported_version") : NOT_A_PAGE),
      versionHook as never
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
  });
});

for (const [status, body] of [
  [400, {}],
  [200, {}],
  [503, {}],
] as const) {
  it(`an unsupported query shape with framing-only HTTP ${status} stays Not verified`, async () => {
    const result = await drive(
      "RS-10/unsupported-bracketed-shape-rejected",
      (url, bearer) => {
        if (!url.searchParams.has("limit[x]")) {
          return SERVED;
        }
        return bearer === "owner" ? { status, body } : refusal(400, "invalid_request");
      },
      {}
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  });
}
