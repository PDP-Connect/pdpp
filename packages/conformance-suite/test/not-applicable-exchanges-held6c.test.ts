// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssertionResult, Evidence } from "../src/report/result.ts";
import { privateFamilyResults } from "../src/report/rerun-pack.ts";

const refusal = {
  request: { method: "POST", url: "http://server/pdpp/declarations", headers: { "content-type": "application/json" } },
  response: { status: 400, headers: { "content-type": "application/json" }, body: '{"error":"invalid_document"}' },
} as unknown as Evidence;

test("a not-applicable family record keeps the refusal rows it rests on, unmarked, in the results pack", () => {
  const result = {
    caseId: "RS-17/x",
    outcome: "not-applicable",
    condition: { coreLine: 278, condition: "an unrecognized stream semantic" },
    evidence: [{ source: "Declaration admission", observation: "Refused with HTTP 400." }],
    exchanges: [refusal],
  } as unknown as AssertionResult;
  const [packed] = privateFamilyResults([{ caseId: "RS-17/x", results: [result] }]);
  const [row] = packed?.results ?? [];
  assert.equal(row?.outcome, "not-applicable");
  const evidence = (row as unknown as { evidence: readonly Record<string, unknown>[] }).evidence;
  const kept = evidence.filter((entry) => "request" in entry && "response" in entry);
  assert.equal(kept.length, 1);
  assert.equal(kept[0]?.appended, undefined);
  assert.equal((kept[0]?.response as { status: number }).status, 400);
  assert.equal("exchanges" in (row as object), false);
});
