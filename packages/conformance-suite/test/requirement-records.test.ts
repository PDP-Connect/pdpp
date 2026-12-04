// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { CORE_RECORDS } from "../src/requirements/records/index.ts";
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

test("every family case requirement is the inventory's record for that id", () => {
  const byId = new Map(CORE_RECORDS.map((record) => [record.id, record]));
  const drift = TOKEN_LIFECYCLE_CASES.map((item) => item.requirement).filter((requirement) => {
    const record = byId.get(requirement.id);
    return (
      record === undefined ||
      record.coreLine !== requirement.coreLine ||
      record.text !== requirement.text ||
      record.level !== requirement.level ||
      record.role !== requirement.role
    );
  });
  assert.deepEqual(drift.map((requirement) => requirement.id), []);
});
