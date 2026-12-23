// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOCK_SLACK_MS } from "../src/tests/lifecycle-real-expiry.ts";
import { immediateClocks } from "../src/tests/owner-lifecycle-kit.ts";

const fixture = { ownerHistory: { captures: { clockUncertaintyMs: 0 } } } as Parameters<typeof immediateClocks>[0];
const start = Date.parse("2026-12-10T02:19:21.650Z");
const end = Date.parse("2026-12-10T02:19:21.680Z");
const window = { sentAt: start, receivedAt: end };
const iso = (ms: number) => new Date(ms).toISOString();
const recorded = (at: number) => ({
  instruction_id: "instruction-fixture",
  accepted_at: iso(at),
  effective_at: iso(at),
  stop_use_by: iso(at + 48 * 60 * 60 * 1000),
});

test("immediate erasure accepts the recording instant anywhere inside the request window", () => {
  for (const at of [start, start + 15, end]) {
    assert.equal(immediateClocks(fixture, recorded(at), window), true);
  }
});

test("immediate erasure rejects recording before sending and after the reply", () => {
  assert.equal(immediateClocks(fixture, recorded(start - 1), window), false);
  assert.equal(immediateClocks(fixture, recorded(end + 1), window), false);
});

test("immediate erasure requires one exact acceptance/effect instant and its own 48-hour deadline", () => {
  const entry = recorded(start + 15);
  assert.equal(immediateClocks(fixture, { ...entry, accepted_at: iso(start + 16) }, window), false);
  assert.equal(
    immediateClocks(fixture, { ...entry, accepted_at: entry.accepted_at.replace("Z", "1Z") }, window),
    false
  );
  assert.equal(immediateClocks(fixture, { ...entry, stop_use_by: recorded(start + 16).stop_use_by }, window), false);
  assert.equal(immediateClocks(fixture, { ...entry, instruction_id: "" }, window), false);
});

test("a sub-millisecond recording after the exact upper bound does not slip inside", () => {
  const entry = recorded(end);
  const later = (s: string) => s.replace("Z", "1Z");
  assert.equal(
    immediateClocks(
      fixture,
      {
        ...entry,
        accepted_at: later(entry.accepted_at),
        effective_at: later(entry.effective_at),
        stop_use_by: later(entry.stop_use_by),
      },
      window
    ),
    false
  );
});

test("declared uncertainty expands only the recording window, not equality or the stop deadline", () => {
  const measured = { ownerHistory: { captures: { clockUncertaintyMs: 2 } } } as Parameters<typeof immediateClocks>[0];
  assert.equal(immediateClocks(measured, recorded(start - 2), window), true);
  assert.equal(immediateClocks(measured, recorded(start - 3), window), false);
  assert.equal(immediateClocks(measured, recorded(end + 2), window), true);
  assert.equal(immediateClocks(measured, recorded(end + 3), window), false);
  const entry = recorded(start);
  assert.equal(immediateClocks(measured, { ...entry, accepted_at: iso(start + 1) }, window), false);
  assert.equal(immediateClocks(measured, { ...entry, stop_use_by: recorded(start + 1).stop_use_by }, window), false);
});

test("without a declared uncertainty the suite's own allowance applies", () => {
  const undeclared = {} as Parameters<typeof immediateClocks>[0];
  assert.equal(immediateClocks(undeclared, recorded(start - CLOCK_SLACK_MS), window), true);
  assert.equal(immediateClocks(undeclared, recorded(start - CLOCK_SLACK_MS - 1), window), false);
  assert.equal(immediateClocks(undeclared, recorded(end + CLOCK_SLACK_MS + 1), window), false);
});
