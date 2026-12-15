// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The collect executor reports the whole catalogue (flip-needs collect item 6): a role the declaration does not claim is
// not applicable, by that role; a role it claims but this executor has no case for is not run, naming why.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { otherRoleRows } from "../src/run/flip-collect-executor.ts";

const claimed = ["collection-runtime", "source-declaration", "declaration-publisher"];
const rows = otherRoleRows(claimed);

test("every record of an unclaimed role is not applicable, by its role", () => {
  const server = CORE_RECORDS.filter((record) => record.role === "authorization-server");
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const record of server) {
    assert.deepEqual(byId.get(record.id), { id: record.id, role: record.role, verdict: "not-applicable", reasons: ["role:authorization-server"], cases: [] });
  }
});

test("a claimed role this executor has no case for is not run, never not applicable", () => {
  const declared = rows.filter((row) => row.role === "source-declaration");
  assert.equal(declared.length, CORE_RECORDS.filter((record) => record.role === "source-declaration").length);
  assert.ok(declared.every((row) => row.verdict === "not-run" && row.reasons.length === 1 && row.reasons[0]?.startsWith("control:")));
});

test("no input: the collection-runtime records are left to the executor's own cases", () => {
  assert.equal(rows.filter((row) => row.role === "collection-runtime").length, 0);
  assert.equal(rows.length, CORE_RECORDS.filter((record) => record.role !== "collection-runtime").length);
});
