// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { FixtureBoundFormat } from "../src/harness/standins/authorization-time-bound.ts";
import { fixtureReviewBound } from "../src/harness/standins/authorization-time-bound.ts";
import { sampleReviewBounds } from "../src/tests/consent-review-bounds.ts";

const DAYS = { since: "2026-01-01", until: "2026-02-01" };
const INSTANTS = { since: "2026-01-01T00:00:00Z", until: "2026-02-01T00:00:00Z" };
const TIMES_INCLUDING_FRACTION = { since: "2026-01-02T04:15:00.125Z", until: "2026-02-01T00:00:00Z" };

function fixtureWording(format: FixtureBoundFormat, fault?: "AS-28a") {
  return [
    "The statement's posted day.",
    fixtureReviewBound("since", DAYS.since, format, fault),
    fixtureReviewBound("until", DAYS.until, format),
  ].join(" ");
}

for (const format of ["iso", "english"] as const) {
  test(`the stand-in's ${format} formatting passes, and its AS-28a one-day shift is detected`, () => {
    assert.equal(sampleReviewBounds(fixtureWording(format), DAYS, "date"), "match");
    assert.equal(sampleReviewBounds(fixtureWording(format, "AS-28a"), DAYS, "date"), "wrong-bound");
  });
}

test("accepts the Account's included wording and either English month-name ordering", () => {
  assert.equal(
    sampleReviewBounds("At or after January 1, 2026 (included) and before 1 February 2026.", DAYS, "date"),
    "match"
  );
  assert.equal(
    sampleReviewBounds("On or after Jan. 1, 2026 and up to (not including) February 1, 2026.", DAYS, "date"),
    "match"
  );
});

test("still rejects the opposite semantics, including inconsistent explicit qualifiers", () => {
  for (const wording of [
    "Since 2026-01-01 (exclusive). Until 2026-02-01 (exclusive).",
    "On or after January 1, 2026 and on or before February 1, 2026.",
    "On or after January 1, 2026 (excluded) and before February 1, 2026.",
    "January 1, 2026 (included). February 1, 2026 (included).",
  ]) {
    assert.equal(sampleReviewBounds(wording, DAYS, "date"), "wrong-inclusivity", wording);
  }
});

test("detects a real different date in a sampled bound even if a matching date is also mentioned", () => {
  assert.equal(
    sampleReviewBounds(
      "Since January 2, 2026 (inclusive) and before February 1, 2026. Updated January 1, 2026.",
      DAYS,
      "date"
    ),
    "wrong-bound"
  );
  assert.equal(
    sampleReviewBounds("At or after 2026-01-01 and before March 1, 2026.", DAYS, "date"),
    "wrong-bound"
  );
});

test("an ambiguous, missing, malformed, or negated claim is not invented into a bound", () => {
  for (const wording of [
    "At or after 01/02/2026 and before February 1, 2026.",
    "At or after January 1, 2026.",
    "Since 2026-02-30 (inclusive). Until 2026-02-01 (exclusive).",
    "January 1, 2026. February 1, 2026.",
    "Not at or after January 1, 2026 (included), and before February 1, 2026.",
    "Updated January 1, 2026 and February 1, 2026.",
  ]) {
    assert.equal(sampleReviewBounds(wording, DAYS, "date"), "unknown", wording);
  }
});

test("the Core example and another explicitly zoned English instant compare exactly", () => {
  assert.equal(
    sampleReviewBounds(
      "At or after 00:00 UTC on 1 January 2026 and before February 1, 2026, 00:00 UTC.",
      INSTANTS,
      "date-time"
    ),
    "match"
  );
  assert.equal(
    sampleReviewBounds(
      "At or after January 1, 2026 at 23:15:00.125 UTC-05:00 and before 2026-02-01T00:00Z.",
      TIMES_INCLUDING_FRACTION,
      "date-time"
    ),
    "match"
  );
  assert.equal(
    sampleReviewBounds(
      "At or after January 1, 2026 at 23:15:00.126 UTC-05:00 and before 2026-02-01T00:00Z.",
      TIMES_INCLUDING_FRACTION,
      "date-time"
    ),
    "wrong-bound"
  );
});

test("an instant needs a time and unambiguous zone; a clock is not part of a calendar date", () => {
  for (const wording of [
    "At or after January 1, 2026 and before February 1, 2026.",
    "At or after January 1, 2026 at 00:00 and before February 1, 2026 at 00:00 UTC.",
    "At or after January 1, 2026 at 00:00 CST and before February 1, 2026 at 00:00 UTC.",
  ]) {
    assert.equal(sampleReviewBounds(wording, INSTANTS, "date-time"), "unknown", wording);
  }
  for (const wording of [
    "At or after January 1, 2026 at 00:00 and before February 1, 2026.",
    "At or after January 1, 2026, 00:00 and before February 1, 2026.",
    "At or after 00:00 CST on January 1, 2026 (included) and before February 1, 2026.",
  ]) {
    assert.equal(sampleReviewBounds(wording, DAYS, "date"), "unknown", wording);
  }
});
