// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a refusal of a choice the product should have taken is read as the owner declining, so a product that
// refuses every narrowing would pass the cases that expect a refusal.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { choiceFallsShort } from "../src/harness/families/owner-choice-minimum.ts";

const range = { since: "2026-01-10", until: "2026-01-21" };
const main = { name: "main", fields: ["title", "note"], minimum: { fields: ["title"], time_range: range } };
const request = (row: object) => [{ streams: [{ ...main, ...row }, { name: "extra", fields: ["id"] }] }];
const required = request({ necessity: "required" });

describe("a choice that gives the app less than it requires", () => {
  it("keeps nothing, leaves out a required stream, or misses its minimum fields or time", () => {
    assert.ok(choiceFallsShort({ streams: [] }, request({})));
    assert.ok(choiceFallsShort({ streams: [{ name: "extra" }] }, required));
    assert.ok(choiceFallsShort({ streams: [{ name: "main", fields: ["note"] }] }, required));
    assert.ok(choiceFallsShort({ streams: [{ name: "main", timeRange: { ...range, since: "2026-01-11" } }] }, required));
    assert.ok(choiceFallsShort({ streams: [{ name: "main", timeRange: { ...range, until: "2026-01-20" } }] }, required));
  });
  it("is not a choice at the minimum, one with wider time, or one that only leaves optional data out", () => {
    assert.ok(!choiceFallsShort({ streams: [{ name: "main", fields: ["title"], timeRange: range }] }, required));
    assert.ok(!choiceFallsShort({ streams: [{ name: "main", timeRange: { since: "2026-01-01" } }] }, required));
    assert.ok(!choiceFallsShort({ streams: [{ name: "extra" }] }, request({})));
    assert.ok(!choiceFallsShort({ streams: [{ name: "main", fields: ["note"] }, { name: "extra" }] }, request({ necessity: "optional" })));
  });
  it("concludes nothing from two bounds written in different forms", () => {
    assert.ok(!choiceFallsShort({ streams: [{ name: "main", timeRange: { since: "2026-01-11T00:00:00Z" } }] }, required));
  });
});
