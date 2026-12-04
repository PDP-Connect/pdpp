// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core definitions that carry no sentence of their own (tables, shapes, bounds) are binding only
// through a Section 9 item. Each such definition names the item that makes it binding on a
// client; a family case must observe that item, so the definition is not orphaned.

import assert from "node:assert/strict";
import { test } from "node:test";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

/** Core line of the definition → the record ids whose cases observe it. */
const DEFINITION_BINDINGS: Readonly<Record<string, readonly string[]>> = {
  "306 visibility table": ["CL-11a", "CL-10b"],
  "325 tombstone shape": ["CL-10b"],
  "394 record fields": ["CL-14"],
  "410 absent and null fields": ["CL-5c"],
  "418 evidence members": ["CL-16c", "CL-16d", "CL-16f"],
  "431 attester roles": ["CL-16b"],
  "1553 reconciliation interval": ["C1-1"],
  "1554 retry interval": ["C1a-1"],
  "1555 stop-use bound": ["C2-1"],
  "1556 deletion bound": ["C4-1"],
  "1567-1573 grant endings and dispositions": ["P2-3", "P3-3", "P4-1", "C6-1"],
  "1618-1629 erasure scope": ["C4-1", "C6-1", "C8-2"],
  "1698-1729 lifecycle parameters and answer": ["CL-20a", "C1-1", "C4-3"],
  "1743-1745 reports": ["C4-3", "C9-3", "C9-7"],
};

test("every definition without a sentence of its own is observed through a binding item's case", () => {
  const cited = new Set(registeredFamilyCaseList().flatMap(({ requirements }) => requirements.map(({ id }) => id)));
  const unobserved = Object.entries(DEFINITION_BINDINGS).flatMap(([definition, ids]) =>
    ids.filter((id) => !cited.has(id)).map((id) => `${definition}: no case cites ${id}`)
  );
  assert.deepEqual(unobserved, []);
});
