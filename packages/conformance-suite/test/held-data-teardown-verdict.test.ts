// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { finishHeldDataScenario } from "../src/tests/held-data.ts";

test("cleanup failure cannot remove an already observed held-data verdict", async () => {
  const failure = { outcome: "fail", detail: "The disposable observation contradicted the duty." } as const;
  const close = () => Promise.reject(new Error("inert teardown marker"));
  assert.equal(await finishHeldDataScenario(close, () => Promise.resolve(failure)), failure);
  await assert.rejects(finishHeldDataScenario(close, () => Promise.reject(new Error("no fixture result"))));
});
