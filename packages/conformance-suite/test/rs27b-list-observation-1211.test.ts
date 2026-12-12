// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { refusedActionListObservation } from "../src/tests/resource-provider-action-list-observation.ts";

const list = (...entries: readonly unknown[]) => ({ status: 200, json: { data: entries } });
const notFound = { status: 404, json: { error: { code: "not_found" } } };
const missingData = { status: 200, json: {} };

test("RS-27b does not decide stability from two non-list replies", () => {
  assert.deepEqual(refusedActionListObservation(notFound, notFound), {
    kind: "unobserved",
    reason: "The list read before the refused actions returned HTTP 404, not HTTP 200. The list read after the refused actions returned HTTP 404, not HTTP 200.",
  });
  const undecoded = refusedActionListObservation(missingData, missingData);
  assert.equal(undecoded.kind, "unobserved");
  if (undecoded.kind === "unobserved") {
    assert.match(undecoded.reason, /before.*data array.*after.*data array/);
  }
});

test("RS-27b accepts two equal decoded lists, including two empty lists", () => {
  assert.equal(refusedActionListObservation(list({ id: "r1" }), list({ id: "r1" })).kind, "unchanged");
  assert.equal(refusedActionListObservation(list(), list()).kind, "unchanged");
});

test("RS-27b rejects two decoded lists whose data changed", () => {
  assert.equal(refusedActionListObservation(list({ id: "r1" }), list({ id: "r2" })).kind, "changed");
});

test("RS-27b names the missing reply when only one list decoded", () => {
  assert.deepEqual(refusedActionListObservation(list(), notFound), {
    kind: "unobserved",
    reason: "The list read after the refused actions returned HTTP 404, not HTTP 200.",
  });
  assert.deepEqual(refusedActionListObservation(missingData, list()), {
    kind: "unobserved",
    reason: "The HTTP 200 list read before the refused actions did not contain a decoded object with a data array.",
  });
});
