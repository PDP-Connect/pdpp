import assert from "node:assert/strict";
import { test } from "node:test";
import { readInstantBounds } from "../src/tests/selection-resolution.ts";

const MEANING = "The instant the source recorded the event.";
const SHOWN =
  "Time rangeFrom 01:00:00.123456789 UTC+01:00 on January 1, 2026 (included)" +
  "Up to 00:00:00.123456790 UTC on January 1, 2026 (not included)" +
  `Based on Event at (${MEANING})`;

test("written-instant From/Up-to wording with exact bounds passes", () => {
  assert.equal(readInstantBounds(SHOWN, true)?.outcome, "pass");
});

test("swapped inclusivity fails", () => {
  const swapped = SHOWN.replace("(included)", "(not included)").replace(
    "00:00:00.123456790 UTC on January 1, 2026 (not included)",
    "00:00:00.123456790 UTC on January 1, 2026 (included)"
  );
  assert.equal(readInstantBounds(swapped, true)?.outcome, "fail");
});

test("a different written instant fails", () => {
  assert.equal(readInstantBounds(SHOWN.replace("123456790", "123456791"), true)?.outcome, "fail");
});

test("missing meaning stays undecided when required", () => {
  assert.equal(readInstantBounds(SHOWN.replace(MEANING, "Event time."), true), undefined);
});
