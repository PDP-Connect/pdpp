// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A `capture` in `content` mode reads the text in the markup, including a collapsed part, with the text of neighbouring
// elements kept apart; `text` mode reads only what a person sees. Protected risk: statements a page keeps behind a
// collapsed explanation are read as absent, or two list items run together into one unreadable sentence.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REGION_READER } from "../src/harness/browser/owner-pages.ts";
import { displayedAccessModeOf } from "../src/harness/families/flip-auth-review-capture.ts";

/** A page whose region has two list items; the second sits in a collapsed part that `innerText` leaves out. */
function pageWith(visible: string, texts: readonly string[], laidOut?: boolean) {
  const element = {
    innerText: visible,
    textContent: texts.join(""),
    tagName: "DIV",
    querySelectorAll: () => [],
    ...(laidOut !== undefined && {
      checkVisibility: () => laidOut,
      getClientRects: () => [1],
      closest: () => ({ getAttribute: () => "en-GB" }),
    }),
  };
  const document = {
    querySelector: () => element,
    documentElement: { getAttribute: () => null },
    createTreeWalker: () => {
      let at = 0;
      return { nextNode: () => (at < texts.length ? { textContent: texts[at++] } : null) };
    },
  };
  return (mode: string) => new Function("document", "NodeFilter", "HTMLImageElement", `return ${REGION_READER("#r", mode)}`)(document, { SHOW_TEXT: 4 }, class {});
}

describe("capturing a region's content", () => {
  const read = pageWith("You can ask for deletion at any time.", ["You can ask for deletion at any time.", "A try is not an answer."]);

  it("reads text in the markup a page keeps collapsed, with neighbouring items set apart", () => {
    assert.deepEqual(read("content"), { found: true, text: "You can ask for deletion at any time. A try is not an answer." });
  });

  it("reads only what a person sees in text mode", () => {
    assert.deepEqual(read("text"), { found: true, text: "You can ask for deletion at any time." });
  });
});

it("final owner access mode requires a visibly laid-out named region, not an artifact or hidden text", () => {
  assert.deepEqual(
    displayedAccessModeOf(pageWith("Ongoing access", ["Ongoing access"], true)("text")),
    { mode: "continuous", language: "en-GB" }
  );
  assert.deepEqual(
    displayedAccessModeOf(pageWith("One-time access", ["One-time access"], true)("text")),
    { mode: "single_use", language: "en-GB" }
  );
  assert.equal(displayedAccessModeOf(pageWith("Ongoing access", ["Ongoing access"], false)("text")), undefined);
  assert.equal(displayedAccessModeOf(pageWith("Offer pending", ["Offer pending"], true)("text")), undefined);
});

it("reads an access mode from the words a kit declares, and none from words that fit both modes", () => {
  const read = (words: string, declared: Parameters<typeof displayedAccessModeOf>[1]) => displayedAccessModeOf(pageWith(words, [words], true)("text"), declared)?.mode;
  const declared = { continuous: ["Until "], single_use: ["Once"] };
  assert.equal(read("Until you remove it.", declared), "continuous");
  assert.equal(read("Once, until 2 January.", declared), "single_use");
  assert.equal(read("One-time access: until 2 January.", declared), "single_use");
  assert.equal(read("Access ends on 2 January.", declared), undefined);
  assert.equal(read("Until 2 January.", { continuous: ["Until "], single_use: ["Until "] }), undefined);
  assert.equal(read("Until you remove it.", undefined), undefined);
});
