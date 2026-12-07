// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { assertionId } from "../src/harness/runner.ts";
import type { RequirementRecord } from "../src/requirements/catalog.ts";
import { runsUnderPlan } from "../src/suite.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const record = (id: string, role: RequirementRecord["role"]) => ({ id, role }) as RequirementRecord;
const as = record("AS-1", "authorization-server");
const rs = record("RS-1", "resource-server");

test("a family case that cites records of two roles runs when either role is planned, in either citation order", () => {
  const orders: readonly (readonly [RequirementRecord, ...RequirementRecord[]])[] = [
    [as, rs],
    [rs, as],
  ];
  for (const requirements of orders) {
    const testCase = { caseId: "X-1/mixed", requirements };
    const idOf = (r: RequirementRecord) => assertionId(testCase, r);
    assert.equal(runsUnderPlan(testCase, new Set([idOf(rs)])), true, "resource-server plan only");
    assert.equal(runsUnderPlan(testCase, new Set([idOf(as)])), true, "authorization-server plan only");
    assert.equal(runsUnderPlan(testCase, new Set([idOf(as), idOf(rs)])), true, "both planned");
    assert.equal(runsUnderPlan(testCase, new Set(["other"])), false, "neither planned");
  }
});

test("every registered family case cites records of one role, so no case depends on citation order today", () => {
  for (const { caseId, requirements } of registeredFamilyCaseList()) {
    assert.equal(new Set(requirements.map(({ role }) => role)).size, 1, caseId);
  }
});
