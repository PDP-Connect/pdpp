// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A review that shows a stream's window as the grant's own `time_constraint` (field, type, since, until) shows the
// time range as much as one that shows `time_range`. Reading only the second ended every case that asks for a window
// as Not run ("a review that shows the time range of ...").

import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewDifference } from "../src/harness/journey/api-approval.ts";

const asked = [{ name: "notes", fields: ["id"], timeRange: { since: "2026-01-01T00:00:00Z", until: "2026-02-01T00:00:00Z" } }];
const row = (constraint: unknown) => [{ name: "notes", fields: ["id"], ...(constraint !== undefined && { time_constraint: constraint }) }];

test("a window shown as time_constraint is read, whatever way the product writes the same instants", () => {
  const shown = { field: "t", type: "date-time", since: "2026-01-01T00:00:00.000Z", until: "2026-02-01T00:00:00Z" };
  assert.deepEqual(reviewDifference(row(shown), "s", asked as never, "s"), {});
});

test("broken twin: a different window differs, and no window shown is still unreadable", () => {
  const other = { field: "t", type: "date-time", since: "2026-01-02T00:00:00Z", until: "2026-02-01T00:00:00Z" };
  assert.deepEqual(reviewDifference(row(other), "s", asked as never, "s"), { differs: "the time range of notes" });
  assert.deepEqual(reviewDifference(row(undefined), "s", asked as never, "s"), { unreadable: "the time range of notes" });
});
