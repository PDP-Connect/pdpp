// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { preservesRequestedBounds } from "../src/tests/authorization-family.ts";

test("every requested time bound must be observed in the issued constraint", () => {
  const requested = { since: "2026-06-01", until: "2026-07-01" };
  assert.equal(preservesRequestedBounds({}, requested), false);
  assert.equal(preservesRequestedBounds({ since: requested.since }, requested), false);
  assert.equal(preservesRequestedBounds({ ...requested, until: "2026-07-02" }, requested), false);
  assert.equal(preservesRequestedBounds(requested, requested), true);
});

test("distinguishes intentionally one-sided and byte-exact time bounds", () => {
  const requested = { since: "2026-06-01T10:00:00.0001+02:00" };
  assert.equal(preservesRequestedBounds(requested, requested), true);
  assert.equal(preservesRequestedBounds({ since: "2026-06-01T08:00:00.0001Z" }, requested), false);
  assert.equal(preservesRequestedBounds({ ...requested, until: "2026-07-01" }, requested), false);
});
