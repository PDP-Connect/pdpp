// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A case that moved the product's clock puts it back when it ends, so a case that shares the instance after it is not judged
// on a moved clock (a kept-grant erasure read after another case advanced the clock failed on exactly that).

import assert from "node:assert/strict";
import { test } from "node:test";
import { productClockOffsetMs, recordClockMove, resetProductClock, restoreProductClock } from "../src/harness/browser/product-clock.ts";

const channel = (calls: string[], failFirstMove = false) => {
  let failed = false;
  return {
    moveClock: async (move: { readonly advance: number } | { readonly setBack: number }) => {
      if (failFirstMove && !failed) {
        failed = true;
        throw new Error("no owned server is running");
      }
      calls.push(JSON.stringify(move));
      recordClockMove(move);
    },
    startAgain: async () => {
      calls.push("start");
    },
  };
};

test("a clock the case moved forward is set back by the same amount", async () => {
  resetProductClock();
  recordClockMove({ advance: 120 });
  const calls: string[] = [];
  await restoreProductClock(channel(calls));
  assert.deepEqual(calls, ['{"setBack":120}']);
  assert.equal(productClockOffsetMs(), 0);
});

test("a clock nobody moved is left alone, and so is a run with no case channel", async () => {
  resetProductClock();
  const calls: string[] = [];
  await restoreProductClock(channel(calls));
  recordClockMove({ advance: 30 });
  await restoreProductClock(undefined);
  assert.deepEqual(calls, []);
  resetProductClock();
});

test("a product the case left stopped is started before the clock is taken back (broken twin: the move alone is refused)", async () => {
  resetProductClock();
  recordClockMove({ advance: 60 });
  const calls: string[] = [];
  await restoreProductClock(channel(calls, true));
  assert.deepEqual(calls, ["start", '{"setBack":60}']);
  assert.equal(productClockOffsetMs(), 0);
});
