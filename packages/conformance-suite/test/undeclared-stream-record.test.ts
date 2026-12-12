// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-2/undeclared-stream-refused decides Core 2515 item 2's public-invalidity duty (record AS-2a), not the
// binding-error preservation of 6.12-3 (Core 1218, a MAY-validated pre-authentication set). Its cited record is AS-2a.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { ALL_CASES } from "../src/suite.ts";

const CASE = "AS-2/undeclared-stream-refused";

test("the undeclared-stream case still exists and asserts a public-invalidity refusal", () => {
  const found = ALL_CASES.find((c) => c.caseId === CASE);
  assert.ok(found, "the case is registered");
  assert.match(found.assertion, /refused as invalid_authorization_details/u);
});

test("AS-2a is the record whose Core line the case's refusal decides", () => {
  const record = CORE_RECORDS.find((r) => r.id === "AS-2a");
  assert.equal(record?.coreLine, 2515);
  assert.match(record?.text ?? "", /rejecting public invalidity with `invalid_authorization_details`/u);
});

test("6.12-3 no longer cites the undeclared-stream case", () => {
  const clause = CLAUSE_MATRIX.find((c) => c.clauseId === "6.12-3");
  assert.ok(clause);
  assert.ok(!clause.caseIds.includes(CASE));
  // The lane moved the clause to the family case AS-2a/authorization-family-public-capabilities; no AS-2 declaration case cites it.
  assert.deepEqual(clause.caseIds, []);
});

test("no clause other than a public-invalidity one cites the undeclared-stream case", () => {
  const citing = CLAUSE_MATRIX.filter((c) => c.caseIds.includes(CASE)).map((c) => c.clauseId);
  assert.ok(!citing.includes("6.12-3"));
});
