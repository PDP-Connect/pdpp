// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a failed result (the owner page refusing a Core-valid request) came out with every exchange marked as
// added context, so a reader could not tell which exchange with the product the failure rests on.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { decidingRun, familyResultWithExchanges, installExchangeRecorder, withExchangeLog } from "../src/harness/case-exchanges.ts";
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

const failed = {
  outcome: "fail",
  detail: "The owner page disabled Approve.",
  evidence: [{ source: "The owner's decision", observation: "The owner page disabled Approve: choose valid dates." }],
} as unknown as AssertionResult;

describe("a failed result keeps the exchanges the case's deciding step made", () => {
  it("leaves the deciding step's exchanges unmarked and the setup's marked, though the observation cites no HTTP answer", async () => {
    const { exchanges } = await withExchangeLog(async () => {
      await fetch(`${baseUrl}/setup`);
      await decidingRun(async () => {
        await fetch(`${baseUrl}/par`, { method: "POST", body: "{}" });
        await fetch(`${baseUrl}/page`);
      });
    });
    const result = familyResultWithExchanges(failed, exchanges) as AssertionResult & { exchanges: readonly Evidence[] };
    assert.equal(result.outcome, "fail");
    assert.equal(result.exchanges.length, 3);
    assert.equal(result.exchanges.filter((row) => !row.appended).length, 2);
    assert.ok(!result.exchanges.find((row) => row.request.method === "POST")?.appended);
  });
});
