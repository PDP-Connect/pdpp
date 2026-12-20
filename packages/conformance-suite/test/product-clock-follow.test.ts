// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The browser's clock follows the product's moved clock.
//
// Protected risk: after a case moves the product's clock, the owner's page signs its request with the machine's real
// time, the product refuses the stamp, and the page cannot start, so every case that approves after a clock move stops
// on a page that never moves on.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import { clockShimScript, productClockOffsetMs, recordClockMove, resetProductClock } from "../src/harness/browser/product-clock.ts";

describe("the browser follows the product's clock", () => {
  it("adds up advances and set-backs, and starts over for a new case", () => {
    resetProductClock();
    recordClockMove({ advance: 3600 });
    recordClockMove({ setBack: 600 });
    assert.equal(productClockOffsetMs(), 3000 * 1000);
    resetProductClock();
    assert.equal(productClockOffsetMs(), 0);
  });

  it("makes the page's Date read the product's time, for a new date and for now()", () => {
    const sandbox: { Date: DateConstructor; out?: { now: number; created: number; fixed: string } } = { Date };
    runInNewContext(`${clockShimScript(86_400_000)}; out = { now: Date.now(), created: new Date().getTime(), fixed: new Date(0).toISOString() };`, sandbox);
    const real = Date.now();
    assert.ok(Math.abs((sandbox.out?.now ?? 0) - real - 86_400_000) < 5000);
    assert.ok(Math.abs((sandbox.out?.created ?? 0) - real - 86_400_000) < 5000);
    assert.equal(sandbox.out?.fixed, "1970-01-01T00:00:00.000Z");
  });

  it("leaves the page alone when the clock was not moved", () => {
    assert.equal(clockShimScript(0), "");
  });
});
