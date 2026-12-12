// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a verdict rested on requests the case sent itself, or ended as a warning, and its exchanges came out
// marked as added context (or were dropped), so a reader could not tell which exchange with the product it rests on.
// A case can now say that the requests it made inside a step decide it, and a warning keeps its exchanges.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { decidingRun, familyResultWithExchanges, installExchangeRecorder, withExchangeLog } from "../src/harness/case-exchanges.ts";
import { fail, makeContext, runCase, warning } from "../src/harness/runner.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import type { AssertionResult, Evidence } from "../src/report/result.ts";

const server = createServer((_request, response) => {
  response.setHeader("content-type", "application/json");
  response.end("{}");
});
let baseUrl = "";
before(async () => {
  installExchangeRecorder();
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
  caseId: "RS-1/decmark",
  requirementId: "RS-1",
  assertion: "test double",
  run,
});

describe("requests a case sends itself can decide it", () => {
  it("marks only the exchanges made inside the step, and the verdict text is unchanged", async () => {
    const { exchanges } = await withExchangeLog(async () => {
      await fetch(`${baseUrl}/setup`);
      await decidingRun(async () => {
        await Promise.all([fetch(`${baseUrl}/a`, { method: "POST", body: "{}" }), fetch(`${baseUrl}/b`, { method: "POST", body: "{}" })]);
      });
    });
    const input = {
      outcome: "pass",
      evidence: [{ source: "Admission", observation: "Both declarations were refused." }],
    } as unknown as AssertionResult;
    const result = familyResultWithExchanges(input, exchanges) as AssertionResult & { exchanges: readonly Evidence[] };
    // The product's own URLs are redacted in the report, so rows are told apart by method.
    const posts = result.exchanges.filter((row) => row.request.method === "POST");
    const [setup] = result.exchanges.filter((row) => row.request.method === "GET");
    assert.equal(result.exchanges.length, 3);
    assert.equal(posts.length, 2);
    assert.equal(setup?.appended, true);
    assert.ok(posts.every((row) => !row.appended));
    assert.deepEqual((result as unknown as { evidence: unknown[] }).evidence.slice(0, 1), (input as unknown as { evidence: unknown[] }).evidence);
  });

  it("returns the step's value, and an error leaves its rows marked", async () => {
    const value = await decidingRun(() => Promise.resolve(7));
    assert.equal(value, 7);
    const { exchanges } = await withExchangeLog(async () => {
      await decidingRun(async () => {
        await fetch(`${baseUrl}/c`);
        throw new Error("stop");
      }).catch(() => undefined);
    });
    const result = familyResultWithExchanges(
      { outcome: "fail", evidence: [{ source: "s", observation: "o" }] } as unknown as AssertionResult,
      exchanges
    ) as AssertionResult & { exchanges: readonly Evidence[] };
    assert.ok(!result.exchanges[0]?.appended);
  });

  it("outside a case it only runs the step", async () => {
    assert.equal(await decidingRun(() => Promise.resolve("ok")), "ok");
  });
});

describe("a warning keeps the exchanges its case made", () => {
  it("attaches them to a warning, and not to a case that made none", async () => {
    const warned = await runCase(
      caseOf(async ({ adapter: target }) => {
        await fetch(`${target.baseUrl}/.well-known/x`);
        return warning("A SHOULD departed.");
      }),
      makeContext(adapter(), [])
    );
    assert.equal(warned.outcome, "warning");
    assert.equal((warned.evidence as readonly Evidence[]).length, 1);
    assert.equal(warned.evidence?.[0]?.response.status, 200);
    const quiet = await runCase(
      caseOf(() => Promise.resolve(warning("A SHOULD departed."))),
      makeContext(adapter(), [])
    );
    assert.equal(quiet.outcome, "warning");
    assert.equal("evidence" in quiet ? quiet.evidence : undefined, undefined);
  });

  it("a failure that hands back read evidence keeps it", async () => {
    const read: Evidence = {
      request: { method: "GET", url: `${baseUrl}/read` },
      response: { status: 200 },
    } as unknown as Evidence;
    const result = await runCase(
      caseOf(() => Promise.resolve(fail("changed", [read]))),
      makeContext(adapter(), [])
    );
    assert.equal(result.outcome, "fail");
    assert.equal((result.evidence as readonly Evidence[])[0]?.request.url, `${baseUrl}/read`);
  });
});

