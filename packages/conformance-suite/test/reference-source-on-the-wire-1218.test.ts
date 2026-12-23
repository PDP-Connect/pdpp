// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that names the cast's source by its own id serves references that carry that id. The reference rule
// (RS-23b) compared them with the suite's own id and failed a product that was correct.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { productSourceId, sourceAliasOf } from "../src/harness/journey/api-approval.ts";
import { sourceOnTheWire } from "../src/tests/resource-family-references.ts";

test("a reference is compared with the product's own source id when the kit maps one", () => {
  assert.equal(sourceOnTheWire({ sourceId: "https://suite.invalid/seed", productSourceId: "https://registry.example/notes" }), "https://registry.example/notes");
  assert.equal(sourceOnTheWire({ sourceId: "https://suite.invalid/seed" }), "https://suite.invalid/seed");
});

test("a request names the source by an absolute URI: a kit alias that is a connector key stays in route templates only", () => {
  const run = (alias: string) => ({ parameters: { sourceAliases: { "https://suite.invalid/seed": alias } } }) as unknown as KitRun;
  assert.equal(productSourceId(run("https://registry.example/notes"), "https://suite.invalid/seed"), "https://registry.example/notes");
  assert.equal(productSourceId(run("conformance-notes"), "https://suite.invalid/seed"), "https://suite.invalid/seed");
  assert.equal(sourceAliasOf(run("conformance-notes"), "https://suite.invalid/seed"), "conformance-notes");
  assert.equal(productSourceId(run("x"), "https://suite.invalid/other"), "https://suite.invalid/other");
});
