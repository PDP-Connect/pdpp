// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a pass or fail rested on a status line ("HTTP 400") with no recorded request and answer beside it.
// The per-case recorder keeps the full exchange, with only credentials removed, for legacy and family cases alike.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { familyResultWithExchanges, withRecordedExchanges } from "../src/harness/case-exchanges.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { fail, makeContext, pass, runCase, shareObservation } from "../src/harness/runner.ts";
import { privateFamilyResults, readPackResults } from "../src/report/rerun-pack.ts";
import type { AssertionResult, Evidence } from "../src/report/result.ts";
import { WIRE_BODY_LIMIT } from "../src/report/result.ts";

const server = createServer((request, response) => {
  response.setHeader("content-type", "application/json");
  response.setHeader("set-cookie", "sid=abc123; HttpOnly");
  response.setHeader("x-trace", "visible");
  if (request.url?.startsWith("/big")) {
    response.end(JSON.stringify({ data: "x".repeat(WIRE_BODY_LIMIT * 2) }));
    return;
  }
  response.statusCode = 400;
  response.end(
    JSON.stringify({
      error: { code: "invalid_request", message: "bad", type: "invalid_request_error" },
      error_description: "The grant is not approved.",
      access_token: "tok-should-vanish",
    })
  );
});
let baseUrl = "";
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const adapter = () =>
  ({ targetId: "fake", targetVersion: "0", baseUrl, roles: ["resource-server"] }) as unknown as TargetAdapter;
const caseOf = (run: ConformanceCase["run"]): ConformanceCase => ({
  caseId: "RS-1/wire-recording",
  requirementId: "RS-1",
  assertion: "test double",
  run,
});
const rowsOf = (result: { evidence?: unknown }) => (result.evidence ?? []) as readonly Evidence[];

describe("the recorder keeps the whole exchange", () => {
  it("keeps request headers and body, response headers and body; removes only credentials", async () => {
    const result = await runCase(
      caseOf(async ({ adapter: target }) => {
        await fetch(`${target.baseUrl}/pdpp/v1/lifecycle?mode=check&code=abc`, {
          method: "POST",
          headers: { authorization: "Bearer sekrit", "content-type": "application/json", "pdpp-version": "0.1" },
          body: JSON.stringify({ grant: "g1", client_secret: "cs", password: "pw" }),
        });
        return pass();
      }),
      makeContext(adapter(), [])
    );
    const [row] = rowsOf(result);
    assert.equal(row?.response.status, 400);
    const wire = row?.wire;
    assert.equal(wire?.request.target, "/pdpp/v1/lifecycle?mode=check&code=%3Credacted%3E");
    assert.equal(wire?.request.headers["pdpp-version"], "0.1");
    assert.equal(wire?.request.headers.authorization, "<redacted>");
    assert.equal(wire?.response.headers["x-trace"], "visible");
    assert.equal(wire?.response.headers["set-cookie"], "<redacted>");
    const sent = JSON.parse(wire?.request.body ?? "{}");
    assert.equal(sent.grant, "g1");
    assert.equal(sent.client_secret, "[redacted]");
    assert.equal(sent.password, "[redacted]");
    const answer = JSON.parse(wire?.response.body ?? "{}");
    assert.equal(answer.error.code, "invalid_request");
    assert.equal(answer.error_description, "The grant is not approved.");
    assert.equal(answer.access_token, "[redacted]");
    assert.ok(!JSON.stringify(row).includes("sekrit"));
    assert.ok(!JSON.stringify(row).includes("tok-should-vanish"));
  });

  it("redacts form-encoded secrets and keeps the rest", async () => {
    const result = await runCase(
      caseOf(async ({ adapter: target }) => {
        await fetch(`${target.baseUrl}/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "authorization_code", code: "c0de", client_secret: "cs" }),
        });
        return pass();
      }),
      makeContext(adapter(), [])
    );
    const body = rowsOf(result)[0]?.wire?.request.body ?? "";
    assert.ok(body.includes("grant_type=authorization_code"), body);
    assert.ok(!(body.includes("c0de") || body.includes("cs&") || body.endsWith("=cs")), body);
  });

  it("cuts a long body at the cap and says so", async () => {
    const result = await runCase(
      caseOf(async ({ adapter: target }) => {
        await fetch(`${target.baseUrl}/big`);
        return pass();
      }),
      makeContext(adapter(), [])
    );
    const wire = rowsOf(result)[0]?.wire;
    assert.equal(wire?.response.bodyTruncated, true);
    assert.ok((wire?.response.body.length ?? 0) < WIRE_BODY_LIMIT + 80);
  });

  it("a legacy verdict's own row is unmarked and gains the wire; setup requests are marked", async () => {
    const result = await runCase(
      caseOf(async ({ adapter: target }) => {
        await fetch(`${target.baseUrl}/setup`, { method: "POST", body: "{}" });
        const own = await fetch(`${target.baseUrl}/v1/streams`);
        return fail("refused", [
          {
            request: { method: "GET", url: `${target.baseUrl}/v1/streams`, headers: {} },
            response: { status: own.status, headers: {}, body: "" },
          },
        ]);
      }),
      makeContext(adapter(), [])
    );
    const rows = rowsOf(result);
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.appended, undefined);
    assert.ok(rows[0]?.wire);
    assert.equal(rows[1]?.appended, true);
  });

  it("a shared observation's requests reach each case that reads it", async () => {
    const shared = shareObservation(async ({ adapter: target }) => {
      await fetch(`${target.baseUrl}/v1/streams`);
      return 1;
    });
    const context = { ...makeContext(adapter(), []), observationScope: {} };
    const read = caseOf(async (ctx) => {
      await shared(ctx);
      return pass();
    });
    for (const result of [await runCase(read, context), await runCase(read, context)]) {
      assert.ok(rowsOf(result)[0]?.wire, "each reader holds the full exchange");
    }
  });

  it("does not change the verdict", async () => {
    const result = await runCase(
      caseOf(async ({ adapter: target }) => {
        await fetch(`${target.baseUrl}/v1/streams`);
        return fail("refused");
      }),
      makeContext(adapter(), [])
    );
    assert.equal(result.outcome, "fail");
    assert.equal("detail" in result && result.detail, "refused");
  });

  it("withRecordedExchanges keeps a repeated request as its own row", () => {
    const row: Evidence = {
      request: { method: "GET", url: "<target>/a", headers: {} },
      response: { status: 200, headers: {}, body: "" },
    };
    assert.equal(withRecordedExchanges(undefined, [row, row])?.length, 2);
  });
});

describe("family results carry request/response rows", () => {
  const exchange = (status: number, method = "POST"): Evidence => ({
    request: { method, url: `<target-origin>/pdpp/v1/lifecycle/${status}`, headers: {} },
    response: { status, headers: {}, body: "" },
    wire: {
      request: { target: "/x", headers: {} },
      response: { headers: {}, body: "{}" },
    },
  });
  const passing = (observation: string) =>
    ({ caseId: "x@AS-1", outcome: "pass", evidence: [{ source: "s", observation }] }) as AssertionResult;

  it("the exchange an observation cites is unmarked; the others are marked", () => {
    const result = familyResultWithExchanges(passing("HTTP 400; the refusal"), [exchange(200), exchange(400)]);
    assert.ok(result.outcome === "pass");
    assert.equal(result.exchanges?.[0]?.appended, true);
    assert.equal(result.exchanges?.[1]?.appended, undefined);
  });

  it("a pass carries its exchanges; the stored result holds them as rows in evidence and reads back", () => {
    const result = familyResultWithExchanges(passing("HTTP 400; the refusal"), [exchange(400)]);
    const [stored] = privateFamilyResults([{ caseId: "x", results: [result] }]);
    const kept = stored?.results[0];
    assert.ok(kept && "evidence" in kept);
    assert.equal(kept.evidence.filter((row) => "request" in row).length, 1);
    assert.ok(!("exchanges" in kept));
    assert.deepEqual(privateFamilyResults([stored as never])[0], stored, "stable on the next pack");
    assert.equal(typeof readPackResults, "function");
  });

  it("a stop is unchanged", () => {
    const stopped = {
      caseId: "x@AS-1",
      outcome: "error",
      reason: { code: "error:suite", text: "t" },
    } as unknown as AssertionResult;
    assert.equal(familyResultWithExchanges(stopped, [exchange(400)]), stopped);
  });
});
