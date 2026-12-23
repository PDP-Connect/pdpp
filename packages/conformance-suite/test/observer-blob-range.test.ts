// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The ranged blob read, observed by the suite on bytes the suite seeded (adapter contract round 5, section 2.3).
//
// Protected risk: a product that serves a range wrongly (or serves one corruption on both reads) passes because the
// bytes it was compared with came from the product itself, or a receipt a kit wrote decides the record.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { judgeBlobRange } from "../src/harness/captured-blob-delivery.ts";
import { judgeObservedBlobRange, observeBlobRange } from "../src/harness/observers/blob-range.ts";
import type { ObserverContext } from "../src/harness/observers/context.ts";
import { type Fault, observerStandIn } from "./fixtures/observer-stand-in.ts";

async function observe(fault: Fault, change?: (base: ObserverContext) => Partial<ObserverContext>) {
  const product = await observerStandIn(fault);
  try {
    const base = product.context();
    const receipt = await observeBlobRange({ ...base, ...change?.(base) }, "run-1");
    return { receipt, outcome: judgeObservedBlobRange(receipt) };
  } finally {
    await product.close();
  }
}

describe("the suite's ranged blob read", () => {
  it("passes a product that serves the seeded bytes whole and as the range asked for", async () => {
    const { receipt, outcome } = await observe("clean");
    assert.equal(outcome.outcome, "pass");
    assert.equal(receipt?.range.status, 206);
    assert.notEqual(receipt?.known.observerSha256, receipt?.full.observerSha256, "each leg has an observer of its own");
  });

  it("names the seeded instance on both Core blob reads", async () => {
    const { receipt } = await observe("blob-requires-instance");
    assert.equal(receipt?.full.status, 200);
    assert.equal(receipt?.range.status, 206);
  });

  it("defaults to the seeded instance when a blob read supplies no query", async () => {
    const { receipt } = await observe("blob-requires-instance", (base) => ({
      blobRead: { url: `${base.queryBase}/blobs/${base.fixture.blobs[0]?.id}`, token: "owner-full" },
    }));
    assert.equal(receipt?.full.status, 200);
    assert.equal(receipt?.range.status, 206);
  });

  it("fails a 206 whose bytes are not the range of the seeded bytes", async () => {
    assert.equal((await observe("range-wrong-bytes")).outcome.outcome, "fail");
  });

  it("fails the same corruption served on both reads, because neither read is the witness", async () => {
    const { outcome } = await observe("blob-corrupt");
    assert.equal(outcome.outcome, "fail");
    // The judge for a receipt a person supplies would call both legs consistent and call the receipt unusable at most.
    assert.equal(judgeBlobRange((await observe("blob-corrupt")).receipt).outcome === "pass", false);
  });

  it("fails a 206 that does not say byte ranges are accepted", async () => {
    assert.equal((await observe("no-accept-ranges")).outcome.outcome, "fail");
  });

  it("leaves a whole blob for a range request not-run, as the judge does", async () => {
    const { outcome } = await observe("range-ignored");
    assert.equal(outcome.outcome, "not-run");
  });

  it("reads the address and credential the product gave for the blob when it is told them, instead of the owner's path", async () => {
    const { receipt, outcome } = await observe("clean", (base) => ({
      ownerToken: undefined as unknown as string,
      blobRead: { url: `${base.queryBase}/blobs/${base.fixture.blobs[0]?.id}`, token: "owner-full" },
    }));
    assert.equal(outcome.outcome, "pass");
    assert.equal(receipt?.full.status, 200);
  });

  it("builds nothing without the owner's credential or without a seeded blob, and the old reason stays", async () => {
    const changes: Array<(base: ObserverContext) => Partial<ObserverContext>> = [
      () => ({ ownerToken: undefined as unknown as string }),
      (base) => ({ fixture: { ...base.fixture, blobs: [] } }),
    ];
    for (const change of changes) {
      const { receipt, outcome } = await observe("clean", change);
      assert.equal(receipt, undefined);
      assert.ok(outcome.outcome === "not-run" && outcome.reason.code === "control:reviewReceipts.blobRange");
    }
  });
});
