// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a legacy case that ends not run after it asked the product something lost those requests and answers,
// so a reviewer saw a not run with no sign of what the product said (results.json held 0 rows, exchanges.json {}).
// A not run now keeps every exchange its case made; rows from a deciding step stay unmarked.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { decidingRun, installExchangeRecorder } from "../src/harness/case-exchanges.ts";
import { makeContext, notRun, runCase } from "../src/harness/runner.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { reason } from "../src/report/verdict.ts";
import { failureExchanges } from "../src/report/rerun-pack.ts";

const server = createServer((_request, response) => {
  response.statusCode = 503;
  response.setHeader("content-type", "application/json");
  response.end('{"error":"temporarily_unavailable"}');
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
const caseOf: ConformanceCase = {
  caseId: "RS-1/not-run-keeps-exchanges",
  requirementId: "RS-1",
  assertion: "test double",
  run: async () => {
    await fetch(`${baseUrl}/setup`);
    await decidingRun(() => fetch(`${baseUrl}/decides`, { method: "POST", body: "{}" }));
    return notRun(reason.fixture("later-step", "The later step could not be arranged."));
  },
};

it("a legacy not run keeps the exchanges its case made, the deciding one unmarked", async () => {
  const result = await runCase(caseOf, makeContext(adapter(), []));
  assert.equal(result.outcome, "not-run");
  const rows = "evidence" in result ? (result.evidence ?? []) : [];
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.request.method === "POST")?.appended, undefined);
  assert.equal(rows.find((row) => row.request.method === "GET")?.appended, true);
});

it("the private exchanges file lists a legacy not run that has rows, and omits one that has none", () => {
  const row = { caseId: "A/x", outcome: "not-run", assertion: "a", reason: { code: "fixture:x", text: "why" } };
  const kept = failureExchanges({
    family: [],
    legacy: [{ ...row, evidence: [{ request: { method: "GET", url: "https://x/y" }, response: { status: 503 } }] }, { ...row, caseId: "A/none" }] as never,
    receipts: [
      { caseId: "legacy:A/x", kind: "legacy", outcome: "not-run", runId: "r", finishedAt: "t" },
      { caseId: "legacy:A/none", kind: "legacy", outcome: "not-run", runId: "r", finishedAt: "t" },
    ] as never,
  });
  assert.deepEqual(Object.keys(kept), ["legacy:A/x"]);
});
