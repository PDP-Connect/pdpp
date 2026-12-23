// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How the observers are put together into `reviewReceipts` (adapter contract round 5, section 2.3, wiring).
//
// Protected risk: one observer's fault removes the others' receipts; a receipt a product supplies is overwritten; the
// suite asks for the same grant twice, which is two owner consent journeys.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { observerReceipts } from "../src/harness/observers/index.ts";
import { publishedFailure } from "../src/harness/published-failure.ts";
import { observerStandIn } from "./fixtures/observer-stand-in.ts";

describe("the suite's observers together", () => {
  it("builds each receipt it can, shares one grant between the observers that ask for the same selection, and says what it could not build", async () => {
    const product = await observerStandIn("clean");
    try {
      const { receipts, notes } = await observerReceipts({ ...product.context(), run: "run-1" });
      assert.ok(receipts.blobRange, "blob range");
      assert.deepEqual(Object.keys(receipts.sessionComparison ?? {}).sort(), ["client-grant", "owner-session"]);
      assert.equal(receipts.lookupWire?.provenance, "suite-observed");
      assert.equal(receipts.contractInventory, undefined, "no signed inventory was given");
      assert.equal(product.grants.count, 1, "the session comparison and the lookup order ask for the same selection once");
      assert.deepEqual(notes, ["observer contractInventory: no input to observe from"]);
    } finally {
      await product.close();
    }
  });

  it("keeps the others when one observer throws, and a supplied receipt wins", async () => {
    const product = await observerStandIn("clean");
    try {
      const supplied = { lookupWire: { provenance: "suite-observed" as const, legs: [] } };
      const { receipts, notes } = await observerReceipts({
        ...product.context({ write: () => Promise.reject(new Error("write refused")) }),
        supplied,
        run: "run-2",
      });
      assert.ok(receipts.blobRange);
      assert.equal(receipts.sessionComparison, undefined);
      assert.equal(receipts.lookupWire, supplied.lookupWire);
      // The note is published on stderr, so it carries no product text: the thrown message is withheld.
      assert.ok(notes.includes(`observer sessionComparison not built: ${publishedFailure(new Error("write refused"))}`), notes.join("\n"));
      assert.ok(!notes.some((note) => note.includes("write refused")), notes.join("\n"));
    } finally {
      await product.close();
    }
  });
});
