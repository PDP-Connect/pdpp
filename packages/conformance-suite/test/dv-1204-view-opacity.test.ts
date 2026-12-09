// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Four oracle judgements that counted weak evidence as a pass or a fail:
//   - AS-16 declaration cases accepted any `accepted:false` (including a 503) as a refusal;
//   - AS-16 mismatch used a fixed URI that can equal the configured resource id;
//   - AS-12 selected-view support passed on any status < 400 (a 302 error redirect passed);
//   - RS-14 opacity counted a 429 or unrelated 401 as a refusal.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { VIEW_URI_RESOURCE_SERVER_CASES } from "../src/tests/view-uri-opacity.ts";
import { outcomeForRecord } from "./fixtures/legacy-record-outcomes.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM = { name: "items", fields: ["id", "title"] } as unknown as SeededStream;

function caseNamed<T extends { readonly caseId: string }>(cases: readonly T[], id: string): T {
  const found = cases.find((c) => c.caseId === id);
  assert.ok(found, `missing case ${id}`);
  return found;
}

describe("RS-14 opacity needs a structured unknown-view refusal and a working control", () => {
  const opacityCase = caseNamed(VIEW_URI_RESOURCE_SERVER_CASES, "RS-14/owner-view-uri-is-opaque");

  async function runAgainst(unknownView: (control: number) => { status: number; body?: unknown }) {
    let controlReads = 0;
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://fixture.invalid");
      const headers = { "Content-Type": "application/json", "PDPP-Version": "0.1" };
      if (url.pathname === "/v1/streams/items") {
        response.writeHead(200, headers).end(JSON.stringify({ views: [{ id: "summary" }] }));
        return;
      }
      if (url.searchParams.get("view") === "summary") {
        controlReads += 1;
        response.writeHead(200, headers).end(JSON.stringify({ data: [] }));
        return;
      }
      const { status, body } = unknownView(controlReads);
      response.writeHead(status, headers).end(JSON.stringify(body ?? {}));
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

  const structured = { error: { type: "invalid_request_error", code: "invalid_request", message: "no such view" } };
  it("a 429 is not an opacity refusal", async () => {
    assert.equal(legacyOutcomeName((await runAgainst(() => ({ status: 429 }))).outcome), "not-verified");
  });
  it("an unrelated 401 is not an opacity refusal", async () => {
    assert.equal(
      legacyOutcomeName(
        (
          await runAgainst(() => ({
            status: 401,
            body: { error: { type: "authentication_error", code: "invalid_token" } },
          }))
        ).outcome
      ),
      "not-verified"
    );
  });
  it("a structured 400 with a working same-session control passes", async () => {
    const result = await runAgainst(() => ({ status: 400, body: structured }));
    assert.equal(legacyOutcomeName(result.outcome), "pass");
    const record = outcomeForRecord(result, "5.8-4-rs");
    assert.equal(legacyOutcomeName(record?.outcome), "pass");
    assert.ok(record?.outcome === "pass" && record.testedOn?.length);
  });
  it("a 404 not_found with a working control passes", async () => {
    assert.equal(
      legacyOutcomeName(
        (await runAgainst(() => ({ status: 404, body: { error: { type: "not_found_error", code: "not_found" } } })))
          .outcome
      ),
      "pass"
    );
  });
  it("a 400 with another structured code and a working control passes", async () => {
    assert.equal(
      legacyOutcomeName(
        (
          await runAgainst(() => ({
            status: 400,
            body: { error: { type: "invalid_request_error", code: "invalid_view" } },
          }))
        ).outcome
      ),
      "pass"
    );
  });
  it("a 404 without a structured error stays not-verified", async () => {
    assert.equal(legacyOutcomeName((await runAgainst(() => ({ status: 404 }))).outcome), "not-verified");
  });
  it("a 2xx bypass stays a fail", async () => {
    const result = await runAgainst(() => ({ status: 200, body: { data: [] } }));
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    assert.equal(legacyOutcomeName(outcomeForRecord(result, "5.8-4-rs")?.outcome), "fail");
    assert.equal(result.evidence?.[0]?.response.status, 200);
  });
});
