// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Session comparison, observed by the suite (adapter contract round 5, section 2.3; Core 4.4-2).
//
// Protected risk: a product whose continuation tokens move when the store changes outside a credential's scope passes
// because a kit supplied the comparison, or a status alone is read as the comparison.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ObserverContext } from "../src/harness/observers/context.ts";
import { observeSessionComparison } from "../src/harness/observers/session-comparison.ts";
import { judgeSessionComparison } from "../src/harness/session-comparison-receipt.ts";
import { type Fault, observerStandIn } from "./fixtures/observer-stand-in.ts";

async function observe(fault: Fault, omit: readonly (keyof ObserverContext)[] = [], sessionScopeOnly = false) {
  const product = await observerStandIn(fault);
  try {
    const context = product.context({}, omit);
    // The owner's narrower session as a product that mints a credential per connection supplies it, without the page-cursor matrix.
    const { pageCursor, ...ownerQuery } = context.fixture.ownerQuery as unknown as { pageCursor: { narrowerScope: unknown } };
    const receipts = await observeSessionComparison(
      sessionScopeOnly ? { ...context, fixture: { ...context.fixture, ownerQuery: { ...ownerQuery, sessionScope: pageCursor.narrowerScope } } as ObserverContext["fixture"] } : context
    );
    return { receipts, writes: product.writes };
  } finally {
    await product.close();
  }
}

describe("the suite's session comparison", () => {
  it("passes opaque tokens for the client's grant and the owner's narrower scope, after the suite's own outside writes", async () => {
    const { receipts, writes } = await observe("clean");
    assert.equal(judgeSessionComparison(receipts["client-grant"], "client-grant"), "pass");
    assert.equal(judgeSessionComparison(receipts["owner-session"], "owner-session"), "pass");
    assert.ok(writes.length >= 4, "the suite wrote outside the scope in each hidden leg");
    for (const receipt of Object.values(receipts)) {
      assert.equal(receipt.populated.hiddenChangeOutsideScope, true, "the write is read back with the full owner credential");
      assert.equal(receipt.empty.unchanged.visibleRows, 0);
      assert.ok(receipt.populated.unchanged.visibleRows > 0);
    }
  });

  it("fails tokens that carry the store revision, which a change outside the scope moves", async () => {
    const { receipts } = await observe("revision-token");
    assert.equal(judgeSessionComparison(receipts["client-grant"], "client-grant"), "fail");
    assert.equal(judgeSessionComparison(receipts["owner-session"], "owner-session"), "fail");
  });

  it("builds nothing without a write the suite can make, and the old reason stays", async () => {
    const { receipts } = await observe("clean", ["write"]);
    assert.deepEqual(receipts, {});
    assert.equal(judgeSessionComparison(receipts["client-grant"], "client-grant"), "not-run");
  });

  it("builds the owner's half alone when no grant can be issued", async () => {
    const { receipts } = await observe("clean", ["grant"]);
    assert.deepEqual(Object.keys(receipts), ["owner-session"]);
  });

  it("takes the owner's narrower session from the kit's per-connection credential, without the page-cursor matrix", async () => {
    const { receipts } = await observe("clean", [], true);
    assert.equal(judgeSessionComparison(receipts["owner-session"], "owner-session"), "pass");
    assert.equal(judgeSessionComparison(receipts["client-grant"], "client-grant"), "pass");
  });
});
