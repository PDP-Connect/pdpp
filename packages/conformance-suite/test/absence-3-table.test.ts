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
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { ITEM_CORE_LINES, recordsForItem } from "../src/run/absence-3.ts";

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

describe("an item that answers false", () => {
  it("excuses the multi-grant credential duties and not the pushed-request duties that sit near them in Core", () => {
    const excused = recordsForItem("multi-grant-credentials", CORE_RECORDS, new Set(["authorization-server", "resource-server"])).map(
      ({ id }) => id
    );
    // 6.12-23 to 6.12-25 are owed at every authorization entry point (Core 1232); a product without credential packages still owes them.
    for (const id of ["6.12-23", "6.12-24", "6.12-25"]) {
      assert.equal(excused.includes(id), false, `${id} is excused by multi-grant-credentials`);
    }
    // The records whose Core condition is a credential that covers several grants (Core 1421, 2777).
    for (const id of ["7.3-9", "7.3-10", "S10-revocation-7", "AS-26"]) {
      assert.equal(excused.includes(id), true, `${id} is not excused by multi-grant-credentials`);
    }
  });
});
