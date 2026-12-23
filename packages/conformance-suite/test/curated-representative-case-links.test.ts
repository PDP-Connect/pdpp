// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { legacyLinkedRecords } from "../src/report/plan.ts";
import { REPRESENTATIVE_APPROVAL_CASE_RECORDS } from "../src/requirements/representative-case-records.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { SEPARATED_HANDLE_CASE } from "../src/tests/resource-family-introspection.ts";

test("the six legacy representative observations have only their intended conditional link", () => {
  const links = legacyLinkedRecords(["authorization-server"]);
  assert.equal(Object.keys(REPRESENTATIVE_APPROVAL_CASE_RECORDS).length, 6);
  for (const [caseId, intended] of Object.entries(REPRESENTATIVE_APPROVAL_CASE_RECORDS)) {
    assert.ok(links.get(caseId)?.some((record) => record.id === intended));
    assert.notEqual(requirementRecord(intended).trigger.kind, "unconditional");
  }
});
test("the separated handle case leaves its independent owner binding record attached", () => {
  assert.ok(SEPARATED_HANDLE_CASE.requirements.some((record) => record.id === "RS-24a"));
  // 8.L2014c is decided by its own case (owner-list-follows-remaining-bindings), which needs no peer authorization server.
  assert.ok(!SEPARATED_HANDLE_CASE.requirements.some((record) => record.id === "8.L2014c"));
  assert.equal(requirementRecord("RS-24a").trigger.kind, "core-condition");
  assert.equal(requirementRecord("8.L2014c").trigger.kind, "unconditional");
});
