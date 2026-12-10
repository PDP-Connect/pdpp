// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { compareFrozenIntrospectionFloor } from "../src/tests/frozen-introspection-floor.ts";

test("identically missing floors, empty floors and unusable replies are never a pass", () => {
  assert.equal(compareFrozenIntrospectionFloor(undefined, undefined), "unobserved");
  assert.equal(compareFrozenIntrospectionFloor(["id"], []), "unobserved");
  assert.equal(compareFrozenIntrospectionFloor([42], ["id"]), "unobserved");
  assert.equal(compareFrozenIntrospectionFloor([], []), "unobserved");
});

test("only an unchanged observed floor compares equal", () => {
  assert.equal(compareFrozenIntrospectionFloor(["id"], ["id", "title"]), "changed");
  assert.equal(compareFrozenIntrospectionFloor(["id"], ["id"]), "same");
});
