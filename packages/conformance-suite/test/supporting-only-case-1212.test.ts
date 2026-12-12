// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { registeredFamilyCaseList, registeredFamilyCases } from "../src/tests/family-registry.ts";

const MOVED = "7.21-21b/lifecycle-query-quota-holds-under-movable-clock";
const REAL = "7.21-21b/lifecycle-query-quota-admits-one-per-client-and-grant";

it("the moved-clock quota case is supporting evidence and never decides 7.21-21b", () => {
  const items = registeredFamilyCases().filter(({ requirement }) => requirement.id === "7.21-21b");
  assert.equal(items.find(({ caseId }) => caseId === MOVED)?.supportingOnly, true);
  const plan = buildAssessmentPlan({ roles: ["authorization-server"], cases: items });
  const entry = plan.entries.find(({ record }) => record.id === "7.21-21b");
  assert.ok(entry);
  const deciding = entry.kind === "cases" ? entry.cases.map(({ caseId }) => caseId) : [];
  assert.ok(!deciding.includes(MOVED), `deciders: ${deciding.join(", ")}`);
  assert.ok(deciding.includes(REAL));
});

it("a record whose only case is the moved-clock case is not planned as decided by it", () => {
  const only = registeredFamilyCases().filter(({ caseId }) => caseId === MOVED);
  const plan = buildAssessmentPlan({ roles: ["authorization-server"], cases: only });
  const entry = plan.entries.find(({ record }) => record.id === "7.21-21b");
  assert.ok(entry);
  assert.notEqual(entry.kind, "cases");
  // It stays registered, so a run of the case by name still reads it; the plan never lists it.
  assert.ok(!plan.cases.some(({ caseId }) => caseId === MOVED));
  assert.ok(registeredFamilyCaseList().some(({ caseId }) => caseId === MOVED));
});
