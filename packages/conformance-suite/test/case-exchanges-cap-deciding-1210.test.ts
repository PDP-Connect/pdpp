// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a case that sets up a large fixture before the request its verdict rests on made more exchanges than
// the per-case cap, so the deciding request was dropped and the pass read as "ran, exchange not recorded" in a full run
// while it kept its deciding rows when run alone. A deciding row now survives the cap, and two cases that run in one
// process each keep only their own.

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

const SETUP = 90; // more than the per-case cap of 80

/** A case: many setup GETs, then one request of its own `method` inside a deciding step. */
async function runCase(method: "POST" | "PUT"): Promise<readonly Evidence[]> {
  const { exchanges } = await withExchangeLog(async () => {
    for (let at = 0; at < SETUP; at += 1) {
      await fetch(`${baseUrl}/setup/${at}`);
    }
    await decidingRun(async () => {
      await fetch(`${baseUrl}/decide`, { method, body: "{}" });
    });
  });
  const input = { outcome: "pass", evidence: [{ source: "Reuse", observation: "Refused." }] } as unknown as AssertionResult;
  return (familyResultWithExchanges(input, exchanges) as AssertionResult & { exchanges: readonly Evidence[] }).exchanges;
}

describe("a deciding exchange survives the per-case cap", () => {
  it("keeps the deciding row, unmarked, after more setup exchanges than the cap", async () => {
    const rows = await runCase("POST");
    const deciding = rows.filter((row) => !row.appended);
    assert.equal(rows.length, 80);
    assert.equal(deciding.length, 1);
    assert.equal(deciding[0]?.request.method, "POST");
    assert.equal(rows.filter((row) => row.appended).length, 79);
  });

  it("gives two cases run in one process each its own deciding row and no other", async () => {
    const [first, second] = await Promise.all([runCase("POST"), runCase("PUT")]);
    for (const [rows, method, other] of [
      [first, "POST", "PUT"],
      [second, "PUT", "POST"],
    ] as const) {
      const methods = rows.filter((row) => !row.appended).map((row) => row.request.method);
      assert.deepEqual(methods, [method]);
      assert.ok(!rows.some((row) => row.request.method === other));
    }
    const sequential = [await runCase("POST"), await runCase("PUT")];
    assert.deepEqual(
      sequential.map((rows) => rows.filter((row) => !row.appended).map((row) => row.request.method)),
      [["POST"], ["PUT"]]
    );
  });
});
