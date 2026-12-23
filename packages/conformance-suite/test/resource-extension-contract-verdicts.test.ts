// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { EVIDENCE_DISCOVERY_MEMBER } from "../src/harness/resource-extension.ts";
import { discoveryDecision, rowsStayWithinSparseProjection } from "../src/tests/resource-extension-contracts.ts";

test("every sparse-list row must stay within requested and frozen required fields", () => {
  const named = { id: "one", data: { id: "one", title: "First" } };
  const ordinary = { id: "two", data: { title: "Second" } };
  assert.equal(rowsStayWithinSparseProjection([named, ordinary], ["title"], ["id"]), true);
  const excess = { ...ordinary, data: { ...ordinary.data, note: "Fictional metadata" } };
  assert.equal(rowsStayWithinSparseProjection([named, excess], ["title"], ["id"]), false);
});

test("independently established extensions need decided resource metadata advertising the capability", () => {
  const resource = "https://fixture.invalid/resource";
  const advertised = { resource, capabilities: { [EVIDENCE_DISCOVERY_MEMBER]: true } };
  assert.equal(discoveryDecision(true, 200, advertised, resource), "advertised");
  assert.equal(discoveryDecision(true, 200, { resource }, resource), "missing");
  assert.equal(discoveryDecision(true, 404, {}, resource), "missing");
  assert.equal(discoveryDecision(true, 503, {}, resource), "unobserved");
  assert.equal(discoveryDecision(false, 404, {}, resource), "unobserved");
});
