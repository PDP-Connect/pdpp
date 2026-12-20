// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The wire half of lookup order, observed by the suite (adapter contract round 5, section 2.3; Core 8.L2234a, RS-9a).
//
// Protected risk: a product that looks a record up before it refuses a client filter passes, or a product whose wire
// is consistent is passed on a claim about its internal order that no wire can show.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reviewFirstLookupOrder } from "../src/harness/first-resource-lookup.ts";
import { judgeLookupWire } from "../src/harness/lookup-order-wire.ts";
import type { ObserverContext } from "../src/harness/observers/context.ts";
import { observeLookupOrder } from "../src/harness/observers/lookup-order.ts";
import { type Fault, observerStandIn } from "./fixtures/observer-stand-in.ts";

async function observe(fault: Fault, omit: readonly (keyof ObserverContext)[] = []) {
  const product = await observerStandIn(fault);
  try {
    return await observeLookupOrder(product.context({}, omit));
  } finally {
    await product.close();
  }
}

describe("the suite's wire half of lookup order", () => {
  it("sees the filter refused first and leaves only the internal order, on the statement list", async () => {
    const receipt = await observe("clean");
    assert.deepEqual(receipt?.legs[0], {
      category: "detail-filter",
      filteredAbsent: { status: 400, code: "invalid_request" },
      plainAbsent: { status: 404, code: "not_found" },
      filteredPresent: { status: 400, code: "invalid_request" },
    });
    const outcome = judgeLookupWire(receipt);
    assert.ok(outcome?.outcome === "not-run" && outcome.reason.code === "input:statement-list");
    const byRecord = reviewFirstLookupOrder(undefined, receipt);
    for (const record of ["8.L2234a", "RS-9a-lookup-order"]) {
      const verdict = byRecord[record];
      assert.ok(verdict?.outcome === "not-run" && verdict.reason.code === "input:statement-list", record);
    }
    assert.equal(byRecord["8.12-11"]?.outcome, "not-run", "the expansion order records are not decided by this wire half");
  });

  it("fails a product that looks the record up before it refuses the filter", async () => {
    const receipt = await observe("lookup-first");
    assert.equal(judgeLookupWire(receipt)?.outcome, "fail");
    const byRecord = reviewFirstLookupOrder(undefined, receipt);
    assert.equal(byRecord["8.L2234a"]?.outcome, "fail");
    assert.equal(byRecord["RS-9a-lookup-order"]?.outcome, "fail");
  });

  it("decides nothing when the filter is not refused on a held record, because the pair cannot tell the orders apart", async () => {
    const outcome = judgeLookupWire(await observe("filter-served"));
    assert.ok(outcome?.outcome === "not-run" && outcome.reason.code === "fixture:lookup-order-distinguishing-pair");
  });

  it("builds nothing without a grant, and the records keep their old not-run reason", async () => {
    const receipt = await observe("clean", ["grant"]);
    assert.equal(receipt, undefined);
    const verdict = reviewFirstLookupOrder(undefined, receipt)["8.L2234a"];
    assert.ok(verdict?.outcome === "not-run" && verdict.reason.code === "control:reviewReceipts.firstLookupOrder");
  });
});
