// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1814: a deployment that declares it detects no restore path is not held to the rules about a detected one.

import assert from "node:assert/strict";
import { it } from "node:test";
import { needsDeclaredRestorePath, withUndetectedRestoreDeclaration } from "../src/report/undetected-restore-applicability.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { inapplicabilityProblem } from "../src/requirements/declared-outcomes.ts";

const SINGLE_STORE = { source: "The product keeps one store and runs no replica of it." };
const added = () => withUndetectedRestoreDeclaration(CORE_RECORDS, undefined, [], SINGLE_STORE)?.inapplicable ?? [];
/** The rules about a replica or about history the server knows it lacks: an empty list of paths says nothing of either. */
const REPLICA_OR_UNAVAILABLE = ["7.23-10", "7-1820-4", "7.23-22", "7-1826-2", "AS-44g", "D1-1"];

it("an empty list makes each rule about a detected restore not applicable, on that rule's own condition", () => {
  const ids = added().map(({ recordId }) => recordId);
  for (const id of ["7.23-5", "7.23-10", "7.23-13", "7.23-14", "7.23-16b", "7.23-19", "7.23-22", "AS-44e", "AS-44g", "D1-1", "D1a-8", "D4-3", "D4-8"]) {
    assert.ok(ids.includes(id), id);
  }
  for (const item of added()) {
    const record = CORE_RECORDS.find(({ id }) => id === item.recordId);
    assert.ok(record && inapplicabilityProblem(record, item) === undefined, item.recordId);
  }
});

it("without the kit's one-store declaration the replica and unavailable-history rules stay undecided", () => {
  const ids = new Set(withUndetectedRestoreDeclaration(CORE_RECORDS, undefined, [])?.inapplicable?.map(({ recordId }) => recordId));
  for (const id of REPLICA_OR_UNAVAILABLE) assert.ok(!ids.has(id), id);
  assert.ok(ids.has("7.23-5"));
  const declared = added();
  for (const id of REPLICA_OR_UNAVAILABLE) {
    const found = declared.find(({ recordId }) => recordId === id);
    assert.match(JSON.stringify(found), /singleStoreNoReplica/u, id);
  }
});

it("the one-store declaration alone, with a declared path, changes nothing", () => {
  const mine = { inapplicable: [] };
  assert.equal(withUndetectedRestoreDeclaration(CORE_RECORDS, mine, ["database-only"], SINGLE_STORE), mine);
  assert.equal(withUndetectedRestoreDeclaration(CORE_RECORDS, mine, undefined, SINGLE_STORE), mine);
});

it("rules that hold without a detected restore stay: disclosure, order, unavailable history of one grant, id reuse", () => {
  const ids = new Set(added().map(({ recordId }) => recordId));
  for (const id of ["7.23-2", "7.23-3", "7.23-4", "7.23-15", "7.23-18", "7.23-20", "7.23-21", "7.23-29", "AS-44a", "AS-44d", "D4-2", "D4-9", "D4-10"]) {
    assert.ok(!ids.has(id), id);
  }
});

it("a declared path, or no list, changes nothing", () => {
  const mine = { inapplicable: [] };
  assert.equal(withUndetectedRestoreDeclaration(CORE_RECORDS, mine, ["database-only"]), mine);
  assert.equal(withUndetectedRestoreDeclaration(CORE_RECORDS, mine, undefined), mine);
});

it("each named condition is one the catalogue still uses", () => {
  const used = new Set(
    CORE_RECORDS.filter(needsDeclaredRestorePath).map(({ trigger }) => (trigger.kind === "core-condition" ? `${trigger.coreLine}: ${trigger.condition}` : ""))
  );
  assert.equal(used.size, 16);
});
