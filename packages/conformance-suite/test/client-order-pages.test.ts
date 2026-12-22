// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PdppResponse } from "../src/harness/http.ts";
import { completeRead } from "../src/tests/resource-family-client-order.ts";

const expected = [["synthetic-instance", "fixture-first"], ["synthetic-instance", "fixture-second"]] as const;
const reply = (ids: readonly string[], next?: string, status = 200): PdppResponse => ({
  status,
  json: { object: "list", has_more: next !== undefined, next_cursor: next,
    data: ids.map((id) => ({ id, instance_id: "synthetic-instance", data: {} })) },
} as PdppResponse);

test("the client-order probe reads every page without reordering the observations", async () => {
  const requested: (string | undefined)[] = [];
  const result = await completeRead(async (cursor) => {
    requested.push(cursor);
    return cursor === undefined ? reply(["fixture-second"], "opaque-next") : reply(["fixture-first"]);
  }, expected);
  assert.deepEqual(requested, [undefined, "opaque-next"]);
  assert("list" in result);
  assert.deepEqual(result.list.identities, [...expected].reverse());
  assert.equal(result.list.responses.length, 2);
});

test("refusal, no frozen grant, wrong set and unfinished pagination report different bounded diagnostics", async () => {
  assert.deepEqual(await completeRead(async () => reply([], undefined, 503), expected),
    { why: "No decodable list page. HTTP 503; expected 2, seen 0; has_more=false." });
  const unbound = await completeRead(async () => reply(["fixture-first"]), undefined, "The issued grant did not freeze date order.");
  assert.match("why" in unbound ? unbound.why : "", /^The issued grant did not freeze date order\./);
  const mismatch = await completeRead(async () => reply(["fixture-first", "never-print-this-id"]), expected);
  assert.deepEqual(mismatch, { why: "Complete list did not match the fixture identities. HTTP 200; expected 2, seen 2; has_more=false." });
  let calls = 0;
  const repeats = await completeRead(async () => { calls++; return reply([], "never-print-this-cursor"); }, expected);
  assert.equal(calls, 2);
  assert.deepEqual(repeats, { why: "Pagination had no new continuation cursor. HTTP 200; expected 2, seen 0; has_more=true." });
  calls = 0;
  const tooLong = await completeRead(async () => reply([], `opaque-${++calls}`), expected);
  assert.equal(calls, 32);
  assert.match("why" in tooLong ? tooLong.why : "", /did not finish within 32 pages/);
});
