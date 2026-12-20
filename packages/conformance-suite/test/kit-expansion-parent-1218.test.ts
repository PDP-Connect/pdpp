// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// 8.L2247a: the arranged expansion parent names only declared members, so the write is applied.
import assert from "node:assert/strict";
import { test } from "node:test";
import { expansionParentData } from "../src/harness/seed/expansion-parent.ts";

test("primary-stream expansion parent carries title, not label", () => {
  assert.deepEqual(expansionParentData(["id", "title", "body", "created_at"]), { id: "cursor-parent-control", title: "Second expansion parent" });
});
test("label-only parent stream carries label", () => {
  assert.deepEqual(expansionParentData(["id", "label"]), { id: "cursor-parent-control", label: "Second expansion parent" });
});
test("unknown fields send id alone", () => {
  assert.deepEqual(expansionParentData(undefined), { id: "cursor-parent-control" });
  assert.deepEqual(expansionParentData(["id"]), { id: "cursor-parent-control" });
});
import { resourceData } from "../src/harness/standins/resources-data.ts";
test("equivalent view declares the owner view's exact fields under another id", () => {
  const data = resourceData();
  const views = data.declared[data.cast.streams.primary]!.views;
  const owner = views.find((v) => v.id === data.ownerView);
  const alias = views.find((v) => v.id === data.equivalentView);
  assert.ok(owner && alias && data.equivalentView !== data.ownerView);
  assert.deepEqual(alias.fields, owner.fields);
});
