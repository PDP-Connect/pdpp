// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { withObservedOrderContrast } from "../src/tests/resource-family-client-order.ts";

const key = { outcome: "pass", evidence: [{ source: "key", observation: "keys appear ordered" }] } as const;
const date = { outcome: "pass", evidence: [{ source: "date", observation: "dates appear ordered" }] } as const;

test("a theoretical rank difference cannot pass a fallback without a deciding date reply", () => {
  const none = withObservedOrderContrast(key, undefined, true);
  assert.equal(none.outcome, "not-run");
  assert.equal(withObservedOrderContrast(key, date, false).outcome, "not-run");
  const both = withObservedOrderContrast(key, date, true);
  assert.equal(both.outcome, "pass");
  if (both.outcome === "pass") {
    assert.deepEqual(both.evidence.map(({ source }) => source), ["key", "date"]);
  }
});

test("a true key-order failure is not hidden by a missing contrast", () => {
  const fail = { outcome: "fail", detail: "incorrect key order", evidence: key.evidence } as const;
  assert.equal(withObservedOrderContrast(fail, undefined, false), fail);
});
