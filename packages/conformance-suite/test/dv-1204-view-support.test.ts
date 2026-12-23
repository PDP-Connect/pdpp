// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Four oracle judgements that counted weak evidence as a pass or a fail:
//   - AS-16 declaration cases accepted any `accepted:false` (including a 503) as a refusal;
//   - AS-16 mismatch used a fixed URI that can equal the configured resource id;
//   - AS-12 selected-view support passed on any status < 400 (a 302 error redirect passed);
//   - RS-14 opacity counted a 429 or unrelated 401 as a refusal.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServer } from "node:http";
import type { SeededStream, SelectionOutcome, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { VIEW_CASES } from "../src/tests/views.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM = { name: "items", fields: ["id", "title"] } as unknown as SeededStream;

function caseNamed<T extends { readonly caseId: string }>(cases: readonly T[], id: string): T {
  const found = cases.find((c) => c.caseId === id);
  assert.ok(found, `missing case ${id}`);
  return found;
}

type View = { stream: string; view: string; fields: string[] };

/** A loopback target whose owner stream metadata publishes `views` over a schema of `schema`. */
async function withViews<T>(views: readonly View[], schema: readonly string[], body: (baseUrl: string) => Promise<T>) {
  const server = createServer((request, response) => {
    const stream = request.url?.split("?")[0]?.split("/streams/")[1];
    response.writeHead(200, { "content-type": "application/json", "pdpp-version": "0.1" });
    response.end(
      JSON.stringify({
        object: "stream_metadata",
        name: stream,
        schema: { properties: Object.fromEntries(schema.map((field) => [field, {}])) },
        views: views.filter((v) => v.stream === stream).map((v) => ({ id: v.view, fields: v.fields })),
      })
    );
  });
  const { port } = await listenLoopback(server);
  try {
    return await body(`http://127.0.0.1:${port}`);
  } finally {
    await closeLoopback(server);
  }
}

function viewAdapter(outcome: SelectionOutcome, views: readonly View[], baseUrl: string): TargetAdapter {
  return {
    baseUrl,
    capabilities: { views: true },
    ownerToken: () => Promise.resolve("owner"),
    declaredViews: () => Promise.resolve(views),
    submitSelection: () => Promise.resolve(outcome),
  } as unknown as TargetAdapter;
}

const SUMMARY: View[] = [{ stream: "items", view: "summary", fields: ["id"] }];

describe("AS-12 selected-view support judges the authorization outcome", () => {
  const viewCase = caseNamed(VIEW_CASES, "AS-12/view-within-declared-schema");
  const run = (outcome: SelectionOutcome) =>
    withViews(SUMMARY, ["id", "title"], (baseUrl) =>
      runCase(viewCase, makeContext(viewAdapter(outcome, SUMMARY, baseUrl), [STREAM]))
    );
  it("a 302 carrying invalid_authorization_details fails", async () => {
    const result = await run({ status: 302, errorCode: "invalid_authorization_details" });
    assert.equal(legacyOutcomeName(result.outcome), "fail");
  });
  it("a 302 with no terminal outcome is not verified", async () => {
    const result = await run({ status: 302 });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  });
  it("a 200 acceptance still passes", async () => {
    const result = await run({ status: 200 });
    assert.equal(legacyOutcomeName(result.outcome), "pass");
  });

  it("fails when a later published view includes a field outside its stream schema", async () => {
    const views = [...SUMMARY, { stream: "items", view: "extended", fields: ["private"] }];
    const result = await withViews(views, ["id", "title"], (baseUrl) =>
      runCase(viewCase, makeContext(viewAdapter({ status: 200 }, views, baseUrl), [STREAM]))
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("does not fail on a view only the adapter's hook claims is outside the schema", async () => {
    const hooked = [{ stream: "items", view: "summary", fields: ["private"] }];
    const result = await withViews(SUMMARY, ["id", "title"], (baseUrl) =>
      runCase(viewCase, makeContext(viewAdapter({ status: 200 }, hooked, baseUrl), [STREAM]))
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("is not run when the product publishes no view, whatever the hook declares", async () => {
    const result = await withViews([], ["id", "title"], (baseUrl) =>
      runCase(viewCase, makeContext(viewAdapter({ status: 200 }, SUMMARY, baseUrl), [STREAM]))
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("is not run without an owner token to read the published views", async () => {
    const result = await withViews(SUMMARY, ["id", "title"], (baseUrl) => {
      const adapter = viewAdapter({ status: 200 }, SUMMARY, baseUrl);
      adapter.ownerToken = () => Promise.resolve(null);
      return runCase(viewCase, makeContext(adapter, [STREAM]));
    });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});

describe("AS-2 view and fields treats authorization redirects as decisions", () => {
  const caseWithBoth = caseNamed(VIEW_CASES, "AS-2/view-and-fields-mutually-exclusive");
  const acceptedPar = { status: 201, body: { request_uri: "urn:request:review" } };
  const run = (outcomes: readonly SelectionOutcome[]) => {
    let index = 0;
    const adapter = viewAdapter({ status: 200 }, SUMMARY, "http://127.0.0.1:1");
    adapter.submitSelection = () => {
      const outcome = outcomes[index] ?? { status: 0 };
      index += 1;
      return Promise.resolve(outcome);
    };
    return runCase(caseWithBoth, makeContext(adapter, [STREAM]));
  };

  it("passes when the invalid combination redirects with the required error", async () => {
    const result = await run([acceptedPar, { status: 302, errorCode: "invalid_authorization_details" }]);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("does not treat a rate limit or request timeout as a view-and-fields decision", async () => {
    for (const status of [408, 429]) {
      const result = await run([acceptedPar, { status }]);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    }
  });
  it("does not fail a redirect with no authorization outcome", async () => {
    const result = await run([acceptedPar, { status: 302 }]);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});
