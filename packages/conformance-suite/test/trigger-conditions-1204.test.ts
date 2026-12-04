// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

// Each trigger below says when a Core duty applies. A duty reported Not applicable on the wrong
// trigger reads as a pass in a conformance report, so the trigger text is pinned per record.

const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const record = (id: string) => {
  const found = CORE_RECORDS.find((entry) => entry.id === id);
  assert.ok(found, `${id} is not in the inventory`);
  return found;
};
const trigger = (id: string) => {
  const { trigger: t } = record(id);
  assert.notEqual(t.kind, "unconditional", `${id} must be conditional`);
  return t as Extract<typeof t, { condition: string }>;
};
const sound = (id: string) => assert.deepEqual(requirementRecordProblems(spec, record(id)), [], id);

test("4.7-12 applies when the profile does not define retrieval, access control and integrity binding", () => {
  assert.deepEqual(trigger("4.7-12"), {
    kind: "core-condition",
    coreLine: 447,
    condition: "the profile does not define retrieval, access control, and integrity binding for it",
  });
  sound("4.7-12");
});
