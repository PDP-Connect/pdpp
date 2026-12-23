// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How the collect executor reads a run under an injected upstream fault (adapter contract section 4.10; Collection
// Profile 5.5 and 5.8): only a non-zero exit or a failed DONE is the runtime's failure signal. A SKIP_RESULT reports an
// intentional omission, so a run that skips, then says DONE succeeded and exits 0, reported itself complete: fail.

import assert from "node:assert/strict";
import { test } from "node:test";
import { faultSignal } from "../src/run/flip-collect-executor.ts";

const printed = (done: string | undefined, skips: number) => ({ done: done === undefined ? undefined : { status: done }, malformed: 0, afterDone: 0, records: [], skips });

test("a faulted run that skips a stream, then says DONE succeeded and exits 0, gave no failure signal", () => {
  assert.equal(faultSignal({ exit: 0, status: "done", printed: printed("succeeded", 1) }).signalled, false);
});

test("a faulted run that ends with a failed DONE, or exits non-zero, signalled the failure", () => {
  assert.equal(faultSignal({ exit: 1, status: "done", printed: printed("failed", 1) }).signalled, true);
  assert.equal(faultSignal({ exit: 0, status: "done", printed: printed("failed", 0) }).signalled, true);
  assert.equal(faultSignal({ exit: 2, status: "done", printed: printed(undefined, 0) }).signalled, true);
});

test("no input: a run that never ended gave no signal at all, which is never a pass", () => {
  assert.equal(faultSignal({ exit: null, status: "timeout", printed: printed(undefined, 0) }).signalled, false);
});
