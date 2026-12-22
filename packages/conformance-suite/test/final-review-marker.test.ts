// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowserPage } from "../src/harness/browser/cdp-browser.ts";
import { finalReviewMarkerError } from "../src/harness/browser/final-review-marker.ts";
import { type PageCommand, runCommands } from "../src/harness/browser/owner-pages.ts";

test("final-review structure belongs only to one top-level marker on a review-changing task", () => {
  const marker = ["final-review"];
  for (const task of ["narrow", "set-expiry", "set-language"]) {
    assert.equal(finalReviewMarkerError(task, [["click", "id", "continue"], marker]), undefined);
  }
  for (const task of ["show", "approve", "deny", "choose-accounts", "sign-in"]) {
    assert.match(finalReviewMarkerError(task, [marker]) ?? "", /owner-choice task/u);
    assert.equal(finalReviewMarkerError(task, [["click", "id", "next"]]), undefined);
  }
  assert.match(finalReviewMarkerError("narrow", [marker, marker]) ?? "", /only once/u);
  assert.match(finalReviewMarkerError("narrow", [["final-review", "extra"]]) ?? "", /takes no arguments/u);
  assert.match(finalReviewMarkerError("narrow", [["each", "fixture", "item", [marker]]]) ?? "", /top-level/u);
});

test("the legacy command runner refuses an unsplit final-review task before observing or acting on the page", async () => {
  let observed = false;
  const page = { url: async () => { observed = true; return "https://fixture.invalid/review"; } } as unknown as BrowserPage;
  const raw = [["click", "id", "continue"], ["final-review"], ["click", "id", "allow"]];
  await assert.rejects(
    runCommands(page, raw as unknown as readonly PageCommand[], new Set(["https://fixture.invalid"]), undefined, {}),
    /requires a separate final review/u
  );
  assert.equal(observed, false);
});
