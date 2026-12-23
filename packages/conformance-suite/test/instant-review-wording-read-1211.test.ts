// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: the AS-28 instant-review case hands an owner explanation that states both exact bounds correctly to a
// person only because its sentence differs from the suite's wording (Core 5.R879 lets the AS phrase it), or it passes
// wording that names another instant, includes the end, or describes a rolling window.

import assert from "node:assert/strict";
import { it } from "node:test";
import { INSTANT_RANGE } from "../src/tests/selection-request-shape.ts";
import { readInstantBounds } from "../src/tests/selection-resolution.ts";

const MEANING = "The instant the source recorded the event.";
const shown = (start: string, startNote: string, end: string, endNote: string) =>
  `fixture_events: records whose \`event_at\` ("${MEANING}") is at or after ${start} (${startNote}) and before ${end} (${endNote}).`;

it("reads the AS's own sentence when both bounds are the approved instants with the right ends", () => {
  const reading = readInstantBounds(
    shown(INSTANT_RANGE.since, "included", INSTANT_RANGE.until, "not included"),
    true
  );
  assert.equal(reading?.outcome, "pass");
});

it("accepts the same instants written at another offset", () => {
  const reading = readInstantBounds(
    shown("2026-01-01T00:00:00.123456789Z", "included", "2026-01-01T01:00:00.123456790+01:00", "not included"),
    true
  );
  assert.equal(reading?.outcome, "pass");
});

it("fails a wrong instant, an included end, an excluded start and a rolling window", () => {
  for (const text of [
    shown("2026-01-01T01:00:00.123456788+01:00", "included", INSTANT_RANGE.until, "not included"),
    shown(INSTANT_RANGE.since, "included", INSTANT_RANGE.until, "included"),
    shown(INSTANT_RANGE.since, "not included", INSTANT_RANGE.until, "not included"),
    `${shown(INSTANT_RANGE.since, "included", INSTANT_RANGE.until, "not included")} The client sees the last 30 days.`,
  ]) {
    assert.equal(readInstantBounds(text, true)?.outcome, "fail", text);
  }
});

it("leaves wording it does not recognise to a person", () => {
  assert.equal(readInstantBounds("Events in January 2026.", true), undefined);
  assert.equal(readInstantBounds(shown(INSTANT_RANGE.since, "included", INSTANT_RANGE.until, "not included").replace(MEANING, "x"), true), undefined);
});
