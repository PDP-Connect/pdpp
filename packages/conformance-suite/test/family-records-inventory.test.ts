// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const inventory = new Map(CORE_RECORDS.map((record) => [record.id, record]));

test("every registered family case cites only records of the Core inventory, as that record", () => {
  const cases = registeredFamilyCaseList();
  assert.ok(cases.length > 0);
  for (const testCase of cases) {
    assert.ok(testCase.requirements.length > 0, testCase.caseId);
    const ids = testCase.requirements.map(({ id }) => id);
    assert.equal(new Set(ids).size, ids.length, `${testCase.caseId} cites a record twice`);
    for (const cited of testCase.requirements) {
      assert.equal(
        inventory.get(cited.id),
        cited,
        `${testCase.caseId} cites ${cited.id}, which CORE_RECORDS does not hold`
      );
    }
  }
});

test("case ids are unique across all registered families", () => {
  const ids = registeredFamilyCaseList().map(({ caseId }) => caseId);
  assert.deepEqual(
    ids.filter((id, index) => ids.indexOf(id) !== index),
    []
  );
});
