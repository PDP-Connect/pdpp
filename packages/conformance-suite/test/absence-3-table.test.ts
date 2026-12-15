// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's item table is the contract's table (section 7.1), not a second copy that can drift: every item and every
// Core line in it is the contract's.
//
// Protected risk: an item is tied to a Core line the contract does not name, and a duty is excused for the wrong reason.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { ITEM_CORE_LINES } from "../src/run/absence-3.ts";

const contract = readFileSync(new URL("../docs/adapter-contract.md", import.meta.url), "utf8");

function contractTable(): Map<string, number[]> {
  const section = contract.slice(contract.indexOf("### 7.1 Capability items"), contract.indexOf("### 7.2"));
  const rows = new Map<string, number[]>();
  for (const line of section.split("\n")) {
    const match = /^\| `([a-z-]+)` \| ([0-9, ]+) \|/u.exec(line);
    if (match) {
      rows.set(match[1] as string, (match[2] as string).split(",").map((part) => Number(part.trim())));
    }
  }
  return rows;
}

describe("the item table", () => {
  it("is the contract's table, item for item and line for line", () => {
    const table = contractTable();
    assert.ok(table.size >= 20);
    assert.deepEqual(
      Object.fromEntries([...table].sort()),
      Object.fromEntries(Object.entries(ITEM_CORE_LINES).map(([item, lines]) => [item, [...lines]]).sort())
    );
  });
});
