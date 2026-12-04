// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { CORE_RECORDS, requirementRecord } from "../src/requirements/records/index.ts";
import { registeredFamilyCases } from "../src/tests/family-registry.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

test("every Core record id is unique across all sections", () => {
  const seen = new Map<string, number>();
  const duplicates = CORE_RECORDS.filter((record) => {
    const first = seen.get(record.id);
    seen.set(record.id, record.coreLine);
    return first !== undefined;
  }).map((record) => record.id);
  assert.deepEqual(duplicates, []);
});

test("requirementRecord returns the inventory's record and throws on an unknown id", () => {
  for (const record of CORE_RECORDS) {
    assert.equal(requirementRecord(record.id), record);
  }
  assert.throws(() => requirementRecord("AS-999"), { message: 'No Core record has id "AS-999".' });
});

test("every case of every registered family uses its inventory record unchanged", () => {
  const cases = registeredFamilyCases();
  assert.ok(cases.length >= TOKEN_LIFECYCLE_CASES.length);
  for (const { caseId, requirement } of cases) {
    assert.ok(caseId.startsWith(`${requirement.id}/`), caseId);
    assert.equal(requirement, requirementRecord(requirement.id), caseId);
  }
});
