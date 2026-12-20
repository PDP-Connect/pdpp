// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: the earlier-consent-text checks could not run because no step before the final review was read; stream wording
// the page drew before any choice counts as declaration text only when it is the exact display value the review bound.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { CapturedRegion } from "../src/harness/browser/owner-pages.ts";
import { earlierStreamWording } from "../src/harness/families/flip-auth-review-capture.ts";

const region = (text: string): CapturedRegion => ({ found: true, text }) as CapturedRegion;
const bound = [
  { id: "streams[notes].display.label", value: "Notes", language: "en" },
  { id: "streams[notes].description", value: "Your notes", language: "en" },
];

it("reads wording the review bound, with its language, and marks a narrowed request as affected", () => {
  const steps = earlierStreamWording(["notes"], { "stream.notes.label": region("Notes"), "stream.notes.description": region(" Your   notes ") }, bound, true, "<html>Notes</html>");
  assert.deepEqual(steps.map(({ label, affectedChoice }) => [label.member, label.language, label.text, affectedChoice]), [
    ["streams[notes].display.label", "en", "Notes", true],
    ["streams[notes].description", "en", "Your notes", true],
  ]);
  assert.equal(steps[0]?.page, "<html>Notes</html>");
});

it("ignores a label the page derived itself and a page that was not read (broken twin)", () => {
  assert.deepEqual(earlierStreamWording(["notes"], { "stream.notes.label": region("notes") }, bound, true, undefined), []);
  assert.deepEqual(earlierStreamWording(["notes"], undefined, bound, true, undefined), []);
  assert.equal(earlierStreamWording(["notes"], { "stream.notes.label": region("Notes") }, bound, false, undefined)[0]?.affectedChoice, false);
});
