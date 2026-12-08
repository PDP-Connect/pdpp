// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A report names the record a check decides and only that record. Each case below is a stand-in fault whose record
// must turn red, with the honest stand-in passing.
//
// - 410 `cursor_expired` on a resumed session, a continuation page or a checkpoint is a retention decision Core allows
//   (lines 321 and 2599): the records that exchange would have judged are Not verified. Any other 410 stays a Fail.
// - The old-session deletion check is 8.12-17 (Core 2255, third sentence), not the next-session record 8.L2255e.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import type { Answer, Exchange } from "./fixtures/edit-proxy.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";

const byRecord = (results: readonly AssertionResult[]) =>
  Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1) ?? result.caseId, result]));
const outcome = (result: AssertionResult | undefined) => result?.outcome;
const detail = (result: AssertionResult | undefined) => JSON.stringify(result);

async function resourceResults(caseId: string, edit: Parameters<typeof behind>[0]) {
  const found = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  let results: Record<string, AssertionResult> = {};
  await behind(edit, async (family) => {
    results = byRecord(await runFamilyAssertions(found, { families: { resources: family } }));
  });
  return results;
}

const isList = (exchange: Exchange) => exchange.method === "GET" && exchange.url.pathname.endsWith("/records");
const resumes = (exchange: Exchange) => {
  const since = exchange.url.searchParams.get("changes_since");
  return isList(exchange) && since !== null && since !== "beginning";
};
const continues = (exchange: Exchange) => isList(exchange) && exchange.url.searchParams.has("cursor");

const gone = (answer: Answer, code: string): Answer => ({
  ...json(answer, { error: { type: "gone_error", code, message: "gone", request_id: "probe" } }),
  status: 410,
});
const expired = (answer: Answer) => gone(answer, "cursor_expired");
const otherGone = (answer: Answer) => gone(answer, "resource_gone");

const CASES = {
  delta: {
    caseId: "RS-7b/session-returns-only-changes-in-the-projection",
    records: ["RS-7b", "8.L2251d", "8.L2226b", "8.L2251a", "8.L2226a"],
    hit: resumes,
  },
  paging: {
    caseId: "RS-8/continuation-token-on-the-terminal-page-only",
    records: ["RS-8", "4.4-14", "8.12-19", "4.4-15"],
    // A page continuation of the session, which is where a server may expire it.
    hit: continues,
  },
  tombstone: {
    caseId: "RS-20c/tombstones-for-removed-records-only",
    records: ["RS-20c", "RS-20a"],
    hit: resumes,
  },
} as const;

for (const [name, { caseId, records, hit }] of Object.entries(CASES)) {
  test(`${name}: the honest stand-in passes every record`, async () => {
    const results = await resourceResults(caseId, { edit: (_exchange, answer) => answer });
    for (const id of records) {
      assert.equal(outcome(results[id]), "pass", `${id}: ${detail(results[id])}`);
    }
  });

  test(`${name}: 410 cursor_expired leaves the records Not verified, never a Fail`, async () => {
    const results = await resourceResults(caseId, {
      edit: (exchange, answer) => (hit(exchange) ? expired(answer) : answer),
    });
    for (const id of records) {
      assert.equal(outcome(results[id]), "not-verified", `${id}: ${detail(results[id])}`);
    }
  });

  test(`${name}: a 410 with another error code stays a Fail`, async () => {
    const results = await resourceResults(caseId, {
      edit: (exchange, answer) => (hit(exchange) ? otherGone(answer) : answer),
    });
    assert.ok(
      records.some((id) => outcome(results[id]) === "fail"),
      JSON.stringify(results)
    );
  });
}

// The old-session deletion check (Core 2255, third sentence) is 8.12-17; 8.L2255e is the next session's tombstone.
const HORIZON = "8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions";

test("a client session that serves a record deleted after page one fails 8.12-17 and RS-21b, not 8.L2255e", async () => {
  const faulty = await resourceResults(HORIZON, (peer) => {
    const { records } = peer.fixture.cast;
    const [, deleted] = [records.shared, records.blobbed, records.deletable, records.nullTime].sort((a, b) =>
      a < b ? -1 : Number(a > b)
    );
    return {
      edit: (exchange: Exchange, answer: Answer) => {
        const later = continues(exchange) && exchange.url.searchParams.has("changes_since");
        const body = parsed(answer);
        const [row] = Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : [];
        if (!(isList(exchange) && later && answer.status === 200 && row && row.deleted !== true)) {
          return answer;
        }
        const served = { ...row, id: deleted, data: { ...(row.data as object), id: deleted } };
        return json(answer, { ...body, data: [...(body.data as unknown[]), served] });
      },
    };
  });
  assert.equal(outcome(faulty["8.12-17"]), "fail", detail(faulty["8.12-17"]));
  assert.equal(outcome(faulty["RS-21b"]), "fail", detail(faulty["RS-21b"]));
  assert.equal(outcome(faulty["8.L2255e"]), "pass", detail(faulty["8.L2255e"]));
  const honest = await resourceResults(HORIZON, { edit: (_exchange, answer) => answer });
  assert.equal(outcome(honest["8.12-17"]), "pass", detail(honest["8.12-17"]));
});

test("a 410 cursor_expired continuation leaves 8.12-17 Not verified with the other horizon records", async () => {
  const results = await resourceResults(HORIZON, {
    edit: (exchange, answer) =>
      continues(exchange) && exchange.url.searchParams.has("changes_since") ? expired(answer) : answer,
  });
  for (const id of ["8.12-17", "8.L2255e", "RS-21b"]) {
    assert.equal(outcome(results[id]), "not-verified", `${id}: ${detail(results[id])}`);
  }
});
