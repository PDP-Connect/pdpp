// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { CLAUSE_MATRIX, hasClauseCheck } from "../src/requirements/matrix.ts";
import { SOURCE_DECLARATION_STATEMENT_DUTIES } from "../src/source/family-statements.ts";

test("manifest publisher statements are cited but cannot score", () => {
  const records = new Map(SOURCE_DECLARATION_STATEMENT_DUTIES.map(({ requirement }) => [requirement.id, requirement]));
  for (const id of ["5.3-10", "5.5-4", "5.6-4", "5.L877-1"]) {
    const row = CLAUSE_MATRIX.find((entry) => entry.clauseId === id);
    assert.ok(row);
    assert.deepEqual(row.statementSlotIds, [id]);
    assert.equal(hasClauseCheck(row), false);
    assert.equal(records.get(id)?.role, id === "5.5-4" ? "declaration-publisher" : "source-declaration");
    assert.equal(records.get(id)?.evidenceMethod, "signed-statement");
  }
  assert.equal(records.get("5.L877-1")?.level, "should");
});
