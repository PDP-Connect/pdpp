// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Resource-metadata negatives: a header-only confirmation is not an observation of a served response.

import assert from "node:assert/strict";
import http from "node:http";
import { it } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ALL_CASES, runAssessedSuite } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RESOURCE_METADATA_CASES } from "../src/tests/resource-metadata.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyRecord } from "./legacy-record-kit.ts";

async function runMetadataCase(caseId: string) {
  const found = RESOURCE_METADATA_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  const adapter = new SelfTestAdapter();
  const { streams } = await adapter.setup();
  try {
    return await runCase(found, makeContext(adapter, streams));
  } finally {
    await adapter.teardown();
  }
}

const VERSION_CASE = "RS-11/exact-version-and-response-confirmation-variants";

it("RS-11 passes on the clean self-test target", async () => {
  const result = await runMetadataCase(VERSION_CASE);
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a refusal to select Core does not decide whitespace comparison or selected response confirmation", async (t) => {
  const send = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/.well-known/oauth-protected-resource") {
      return Promise.resolve(
        Response.json({ pdpp_core_query_base: "/v1", pdpp_provider_connect_version: "2026-04-06" })
      );
    }
    if (request.headers.get("PDPP-Version") === "0.1") {
      return Promise.resolve(
        Response.json({ error: { code: "unsupported_version", param: "PDPP-Version" } }, { status: 400 })
      );
    }
    return send(input, init);
  });
  const cases = ALL_CASES.filter(({ caseId }) => caseId.startsWith("RS-11/") || caseId.startsWith("8.5-5/"));
  const { assessment } = await runAssessedSuite(new SelfTestAdapter(), cases, {}, true);
  assert.ok(assessment);
  const outcome = (id: string) => legacyRecord(assessment.records.find(({ record }) => record.id === id)).outcome;
  assert.equal(outcome("8.17-4"), "not-verified");
  // The refusal of a valid PDPP-Version selection is observed against the version duty itself (result-model §5.2): the
  // dependents stay undecided, and 8.17-12 is the record that fails.
  assert.equal(outcome("8.17-12"), "fail");
  assert.equal(outcome("8.17-14"), "pass");
  assert.equal(outcome("8.5-5"), "fail");
  assert.equal(outcome("8.17-8"), "not-verified");
});

it("an unsupported version reply fails if it echoes that identifier as selected", async (t) => {
  const send = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    const version = request.headers.get("PDPP-Version");
    return version === "0.1.0"
      ? Promise.resolve(
          Response.json(
            { error: { code: "unsupported_version", param: "PDPP-Version" } },
            { status: 400, headers: { "PDPP-Version": version } }
          )
        )
      : send(input, init);
  });
  const result = await runMetadataCase("RS-11/unsupported-version-is-not-echoed");
  assert.equal(legacyOutcomeName(result.outcome), "fail");
});

it("a working exact-version control cannot cover a refused padded-version trial", async (t) => {
  // The padded leg is sent through node:http so its padding reaches the wire; refuse that leg there.
  const send = http.request;
  let padded = 0;
  t.mock.method(http, "request", (...args: unknown[]) => {
    const options = args.find(
      (arg): arg is { headers?: Record<string, string> } => typeof arg === "object" && !(arg instanceof URL)
    );
    if (options?.headers?.["PDPP-Version"] !== undefined && options.headers["PDPP-Version"] !== "0.1") {
      padded += 1;
      options.headers["PDPP-Version"] = "9.9";
    }
    return (send as (...rest: unknown[]) => ReturnType<typeof http.request>)(...args);
  });
  const result = await runMetadataCase("RS-11/padded-version-keeps-identifier");
  assert.equal(padded, 1);
  assert.equal(legacyOutcomeName(result.outcome), "fail");
});

for (const status of [404, 405, 429, 503, 500]) {
  // Core 2486 puts PDPP-Version on error responses too, and Core requires HEAD only for blobs (2380), so a
  // failed HEAD on the records endpoint that carries the header breaks no rule: it leaves the HEAD leg unconfirmed.
  it(`RS-11 does not pass a HEAD that answers ${status} with the selected version header and no body`, async (t) => {
    const send = globalThis.fetch;
    t.mock.method(globalThis, "fetch", (...args: Parameters<typeof fetch>) => {
      if (args[1]?.method === "HEAD") {
        return Promise.resolve(new Response(null, { status, headers: { "PDPP-Version": "0.1" } }));
      }
      return send(...args);
    });
    const result = await runMetadataCase(VERSION_CASE);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

for (const status of [429, 503]) {
  it(`RS-11 leaves a selected-version records request answered ${status} not verified`, async (t) => {
    const found = RESOURCE_METADATA_CASES.find((candidate) => candidate.caseId === VERSION_CASE);
    assert.ok(found);
    const adapter = new SelfTestAdapter();
    const originalFetch = globalThis.fetch.bind(globalThis);
    let interrupted = 0;
    t.mock.method(globalThis, "fetch", (...args: Parameters<typeof fetch>) => {
      const url = new URL(args[0] instanceof Request ? args[0].url : args[0].toString());
      if (url.pathname.endsWith("/records") && args[1]?.method !== "HEAD") {
        interrupted += 1;
        return Promise.resolve(new Response(JSON.stringify({ error: { code: "rate_limit_exceeded" } }), { status }));
      }
      return originalFetch(...args);
    });
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(found, makeContext(adapter, streams));
      assert.equal(interrupted, 1, "the selected-version records leg was intercepted");
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    } finally {
      await adapter.teardown();
    }
  });
}

const QUERY_BASE_CASE = "8.5-5/advertised-default-resolves-at-query-base";

it("8.5-5 passes on the clean self-test target", async () => {
  const result = await runMetadataCase(QUERY_BASE_CASE);
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("8.5-5 sends no bearer to a query base on another origin and credits no answer from it", async (t) => {
  const send = globalThis.fetch;
  const foreignRequests: string[] = [];
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname === "query.example.invalid") {
      foreignRequests.push(request.url);
      return Promise.resolve(Response.json({ data: [{ name: "anything" }] }, { headers: { "PDPP-Version": "0.1" } }));
    }
    if (url.pathname === "/.well-known/oauth-protected-resource") {
      return Promise.resolve(
        Response.json({
          pdpp_core_query_base: "https://query.example.invalid/v1",
          pdpp_provider_connect_version: "0.1",
        })
      );
    }
    return send(input, init);
  });
  const result = await runMetadataCase(QUERY_BASE_CASE);
  assert.deepEqual(foreignRequests, []);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
});

it("8.5-5 checks the metadata version before judging a query base with a search", async (t) => {
  const send = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/.well-known/oauth-protected-resource") {
      return Promise.resolve(
        Response.json({ pdpp_core_query_base: "/v1?x=1", pdpp_provider_connect_version: "2026-04-06" })
      );
    }
    return send(input, init);
  });
  const result = await runMetadataCase(QUERY_BASE_CASE);
  assert.equal(legacyOutcomeName(result.outcome), "fail");
});

it("8.5-5 keeps a transport failure on one query attempt unresolved", async (t) => {
  const send = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname.endsWith("/streams") && !request.headers.has("PDPP-Version")) {
      return Promise.reject(new TypeError("fetch failed"));
    }
    return send(input, init);
  });
  const result = await runMetadataCase(QUERY_BASE_CASE);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
});
