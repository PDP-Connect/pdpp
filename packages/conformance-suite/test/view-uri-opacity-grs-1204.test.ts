// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-14: an unrecognized view URI is an opaque identifier. Two judgements the case made too
// readily: it built the "unrecognized" URI without checking it against every published view id,
// and it read any structured 4xx as an opacity refusal even when the refusal proved the URI had
// been parsed.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { VIEW_URI_RESOURCE_SERVER_CASES } from "../src/tests/view-uri-opacity.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM = { name: "items", fields: ["id", "title"] } as unknown as SeededStream;
const [opacityCase] = VIEW_URI_RESOURCE_SERVER_CASES;

interface Answer {
  body?: unknown;
  status: number;
}

async function runAgainst(
  published: readonly string[],
  answer: (view: string) => Answer,
  served: (view: string) => Answer = () => ({ status: 200, body: { data: [] } })
) {
  assert.ok(opacityCase);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    const headers = { "Content-Type": "application/json", "PDPP-Version": "0.1" };
    if (url.pathname === "/v1/streams/items") {
      response.writeHead(200, headers).end(JSON.stringify({ views: published.map((id) => ({ id })) }));
      return;
    }
    const view = url.searchParams.get("view") ?? "";
    const { status, body } = published.includes(view) ? served(view) : answer(view);
    response.writeHead(status, headers).end(body === "" ? "" : JSON.stringify(body ?? {}));
  });
  await listenLoopback(server);

  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const adapter = {
      baseUrl: `http://127.0.0.1:${address.port}`,
      capabilities: { ownerTokens: true },
      ownerToken: () => Promise.resolve("owner"),
    } as unknown as TargetAdapter;
    return await runCase(opacityCase, makeContext(adapter, [STREAM]));
  } finally {
    await closeLoopback(server);
  }
}

const unknownView = (code: string): Answer => ({
  status: 400,
  body: { error: { type: "invalid_request_error", code, message: "no such view" } },
});

describe("RS-14 builds an unrecognized URI that no published view id equals", () => {
  it("passes a server that publishes a URI-shaped id equal to the first candidate", async () => {
    const result = await runAgainst(["summary", "https://pdpp.dev/views/summary/v2#summary"], () =>
      unknownView("unknown_view")
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });
});

describe("RS-14 asks whether the URI was treated as opaque, not only whether it was refused", () => {
  it("fails a server that rejects the URI for its parsed version segment but refuses a plain unknown id as unknown", async () => {
    const result = await runAgainst(["summary"], (view) =>
      view.includes("/v2") ? unknownView("unsupported_view_version") : unknownView("unknown_view")
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("fails a server that rejects the URI as malformed while a plain unknown id is refused as unknown", async () => {
    const result = await runAgainst(["summary"], (view) =>
      view.includes("#") ? unknownView("invalid_view_uri") : unknownView("unknown_view")
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("passes a server that refuses both unknown identifiers the same way", async () => {
    const result = await runAgainst(["summary"], () => unknownView("unknown_view"));
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("is not verified when the plain unknown id gets no decision to compare against", async () => {
    const result = await runAgainst(["summary"], (view) =>
      view.includes("/v2") ? unknownView("unknown_view") : { status: 429 }
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("is not verified when the control read of the published view served 200 with no decodable list", async () => {
    const result = await runAgainst(
      ["summary"],
      () => unknownView("unknown_view"),
      () => ({ status: 200, body: "" })
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("is not verified when the published view stops serving a list after the refusal", async () => {
    let reads = 0;
    const result = await runAgainst(
      ["summary"],
      () => unknownView("unknown_view"),
      () => {
        reads += 1;
        return reads === 1 ? { status: 200, body: { data: [] } } : { status: 200, body: "" };
      }
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});

describe("a target that publishes no view", () => {
  it("is not passed on two matching generic refusals", async () => {
    const result = await runAgainst([], () => unknownView("invalid_view"));
    assert.notEqual(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});
