// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeOwnerView } from "../src/harness/owner-view-decoder.ts";

const url = "https://fixture.invalid/owner-view";
const raw = { entries: [{ id: "sample", progress: { name: "offered" }, actions: ["keep", "delete"] }] };
const check = (facts: Record<string, string>) => decodeOwnerView({
  url, grants: { path: "entries", facts },
}, raw);

test("independent facts can be renamed without replacing the product's values", () => {
  assert.deepEqual(check({ grantId: "id", stage: "progress.name", choices: "actions" }), {
    json: { grants: [{ grantId: "sample", stage: "offered", choices: ["keep", "delete"] }] }, missing: [],
  });
});

test("one captured value or its containing subtree cannot count twice", () => {
  assert.deepEqual(check({ grantId: "id", stage: "progress.name", alternateStage: "progress.name" }), {
    json: {}, missing: [], invalidBinding: true,
  });
  assert.equal(check({ stage: "progress.name", details: "progress" }).invalidBinding, true);
});

test("a decoder cannot overwrite a fact using a destination ancestor", () => {
  assert.equal(check({ summary: "id", "summary.stage": "progress.name" }).invalidBinding, true);
});
