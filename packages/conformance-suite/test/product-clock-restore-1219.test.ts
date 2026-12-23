// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A case that moved the product's clock puts it back when it ends, so a case that shares the instance after it is not judged
// on a moved clock (a kept-grant erasure read after another case advanced the clock failed on exactly that).

import assert from "node:assert/strict";
import { test } from "node:test";
import { productClockOffsetMs, recordClockMove, resetProductClock, restoreProductClock } from "../src/harness/browser/product-clock.ts";

/** A product with a clock: a start ends a move, and a stopped product has no clock to read. */
const product = (offset: number, running = true) => {
  const calls: string[] = [];
  const state = { offset, running };
  return {
    calls,
    state,
    settleClock: async () => {
      if (!state.running) throw new Error("the product is not running");
      calls.push(`settle ${state.offset}`);
      state.offset = 0;
      resetProductClock();
    },
    startAgain: async () => {
      calls.push("start");
      state.running = true;
      state.offset = 0;
    },
  };
};

test("a clock the case moved is taken back when the case ends", async () => {
  resetProductClock();
  recordClockMove({ advance: 120 });
  const moved = product(120);
  await restoreProductClock(moved);
  assert.deepEqual(moved.calls, ["settle 120"]);
  assert.equal(productClockOffsetMs(), 0);
});

test("a clock nobody moved is left alone, and so is a run with no case channel", async () => {
  resetProductClock();
  const untouched = product(0);
  await restoreProductClock(untouched);
  recordClockMove({ advance: 30 });
  await restoreProductClock(undefined);
  assert.deepEqual(untouched.calls, []);
  resetProductClock();
});

test("a product the case left stopped is started first, and the start that ended the move is not followed by a move back", async () => {
  resetProductClock();
  recordClockMove({ advance: 60 });
  const stopped = product(60, false);
  await restoreProductClock(stopped);
  assert.deepEqual(stopped.calls, ["start", "settle 0"]);
  assert.equal(stopped.state.offset, 0);
  assert.equal(productClockOffsetMs(), 0);
});
