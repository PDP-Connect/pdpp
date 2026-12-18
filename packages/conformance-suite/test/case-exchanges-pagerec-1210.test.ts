// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a verdict that rests on what the owner's page showed or sent carried only observations, because the
// page's requests were not kept, or were kept but all marked as added context. An observer that watched the product for
// a case now records each exchange and names the one the verdict rests on; that one stays unmarked.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bindExchangeRecorder, familyResultWithExchanges, withExchangeLog } from "../src/harness/case-exchanges.ts";
import type { AssertionResult, Evidence } from "../src/report/result.ts";

const page = (url: string, status: number, body: string, extra: Record<string, string> = {}) => ({
  method: "GET",
  url,
  requestHeaderNames: ["cookie"],
  requestHeaders: { cookie: "session=abc", ...extra },
  status,
  headers: { "content-type": "application/json" },
  body,
});

const passed = (): AssertionResult =>
  ({
    outcome: "pass",
    evidence: [{ source: "Captured final owner review", observation: "The review showed the text as inert." }],
  }) as unknown as AssertionResult;

describe("owner-page exchanges kept per case", () => {
  it("a bound recorder keeps the page's exchange on the case, redacted, and only the named one stays unmarked", async () => {
    const { exchanges } = await withExchangeLog(async () => {
      const keep = bindExchangeRecorder();
      // The page's callbacks run outside the case's async context.
      await new Promise<void>((resolve) =>
        setTimeout(() => {
          keep(page("http://localhost:1/api/pdpp-consent/as_1/review?token=zzz", 200, '{"access_token":"hunter2"}'))?.decides();
          keep(page("http://localhost:1/pdpp/v1/other", 200, "{}"));
          resolve();
        }, 1)
      );
    });
    assert.equal(exchanges.length, 2);
    const result = familyResultWithExchanges(passed(), exchanges);
    const rows = ((result as { exchanges?: readonly Evidence[] }).exchanges ?? []) as readonly Evidence[];
    assert.equal(rows.length, 2);
    const [deciding, other] = rows;
    assert.ok(!deciding?.appended, "the exchange the verdict rests on is unmarked");
    assert.equal(other?.appended, true);
    const text = JSON.stringify(rows);
    assert.ok(!(text.includes("hunter2") || text.includes("session=abc") || text.includes("zzz")), text);
  });

  it("an exchange recorded with no case running is dropped and gives nothing to mark", () => {
    assert.equal(bindExchangeRecorder()(page("http://localhost:1/a", 200, "{}")), undefined);
  });

  it("a body past the limit is cut", async () => {
    const { exchanges } = await withExchangeLog(async () => {
      bindExchangeRecorder()(page("http://localhost:1/api/x", 200, "a".repeat(9000)));
    });
    const response = exchanges[0]?.wire?.response;
    assert.equal(response?.bodyTruncated, true);
    assert.ok((response?.body.length ?? 0) < 8400);
  });
});
