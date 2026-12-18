// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The browser writes its DevTools address file in more than one step. The suite reads an address only once the file
// holds a whole one: a port and a browser path. A partly written file is "not yet", never an address to dial.

import assert from "node:assert/strict";
import { test } from "node:test";
import { devToolsEndpoint } from "../src/harness/browser/cdp-browser.ts";

test("a whole DevTools address file gives the browser's socket address", () => {
  assert.equal(devToolsEndpoint("41234\n/devtools/browser/0f8c2a4e-6b1d-4c3e-9a7f-2d5e8b1c4a90\n"), "ws://127.0.0.1:41234/devtools/browser/0f8c2a4e-6b1d-4c3e-9a7f-2d5e8b1c4a90");
});

test("a file the browser is still writing is not an address yet", () => {
  for (const partial of ["", "4123", "41234\n", "41234\n/devtools/brow", "41234\n/devtools/browser/0f8c2a4e-6b1d", "\n/devtools/browser/abc"]) {
    assert.equal(devToolsEndpoint(partial), undefined, JSON.stringify(partial));
  }
});

test("the owner's browser states no language, so a page cannot take the machine's for the owner's", async () => {
  const { runInNewContext } = await import("node:vm");
  const { NO_LANGUAGE_SCRIPT } = await import("../src/harness/browser/cdp-browser.ts");
  class Navigator {}
  const navigator = new Navigator();
  Object.defineProperty(Navigator.prototype, "languages", { configurable: true, get: () => ["en-US"] });
  runInNewContext(NO_LANGUAGE_SCRIPT, { Navigator });
  assert.equal((navigator as unknown as { languages: readonly string[] }).languages.length, 0);
});
