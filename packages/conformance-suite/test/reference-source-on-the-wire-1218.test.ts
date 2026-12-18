// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that names the cast's source by its own id serves references that carry that id. The reference rule
// (RS-23b) compared them with the suite's own id and failed a product that was correct.
import assert from "node:assert/strict";
import { test } from "node:test";
import { sourceOnTheWire } from "../src/tests/resource-family-references.ts";

test("a reference is compared with the product's own source id when the kit maps one", () => {
  assert.equal(sourceOnTheWire({ sourceId: "https://suite.invalid/seed", productSourceId: "https://registry.example/notes" }), "https://registry.example/notes");
  assert.equal(sourceOnTheWire({ sourceId: "https://suite.invalid/seed" }), "https://suite.invalid/seed");
});
