// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a long case (AS-53c, AS-30e) made more than 80 exchanges before the requests its verdict rests on, so
// those requests were cut by the per-case cap and the verdict kept none of them. The cap now drops the oldest context
// rows, never a row inside decidingRun, and the result says how many it dropped.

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

type WithRows = AssertionResult & { exchanges: readonly Evidence[]; evidence: readonly { observation: string }[] };

async function runCase(outcome: "pass" | "fail", context: number, probes: number): Promise<WithRows> {
  const { exchanges } = await withExchangeLog(async () => {
    for (let at = 0; at < context; at += 1) {
      await fetch(`${baseUrl}/context/${at}`);
    }
    await decidingRun(async () => {
      for (let at = 0; at < probes; at += 1) {
        await fetch(`${baseUrl}/probe/${at}`, { method: "POST", body: "{}" });
      }
    });
    for (let at = 0; at < 5; at += 1) {
      await fetch(`${baseUrl}/after/${at}`);
    }
  });
  const input = { outcome, detail: "x", evidence: [{ source: "S", observation: "Refused." }] } as unknown as AssertionResult;
  return familyResultWithExchanges(input, exchanges) as WithRows;
}

describe("the per-case cap keeps every deciding row and drops the oldest context first", () => {
  for (const outcome of ["pass", "fail"] as const) {
    it(`keeps all ${outcome} deciding rows among more than 80 context rows, and says what it dropped`, async () => {
      const result = await runCase(outcome, 120, 10);
      const rows = result.exchanges;
      assert.equal(rows.length, 80);
      assert.equal(rows.filter((row) => !row.appended).length, 10);
      assert.equal(rows.filter((row) => row.request.method === "POST" && !row.appended).length, 10);
      // Oldest context goes first: the newest context is still there, the first is not.
      const contextRows = rows.filter((row) => row.request.method === "GET");
      assert.equal(contextRows.length, 70);
      assert.ok(contextRows.every((row) => row.appended));
      assert.ok(result.evidence.some(({ observation }) => /^55 older context exchanges/u.test(observation)));
    });
  }

  it("says nothing when the case fits under the cap", async () => {
    const result = await runCase("pass", 10, 3);
    assert.equal(result.exchanges.length, 18);
    assert.ok(!result.evidence.some(({ observation }) => /older context/u.test(observation)));
  });
});
