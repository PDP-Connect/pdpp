// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import type { BrowserPage } from "../src/harness/browser/cdp-browser.ts";
import { captureRegion, REGION_READER } from "../src/harness/browser/owner-pages.ts";

const node = (text: string) => ({ innerText: text, textContent: text });
const documentWith = (rows: readonly ReturnType<typeof node>[]) => ({
  querySelector: () => rows[0] ?? null,
  querySelectorAll: () => rows,
  documentElement: { getAttribute: () => "en" },
});
const selector = "[data-testid='fixture-time']";

test("a present but empty lines region is not yet an owner observation", async () => {
  assert.deepEqual(
    JSON.parse(JSON.stringify(runInNewContext(REGION_READER(selector, "lines"), { document: documentWith([node(" ")]) }))),
    { found: false },
  );
  let reads = 0;
  const page = {
    evaluate: async (script: string) =>
      runInNewContext(script, { document: documentWith(++reads === 1 ? [node(" ")] : [node("Fixed start."), node("Moves at the same pace.")]) }),
  } as BrowserPage;
  const region = await captureRegion(page, selector, "lines", 1000);
  assert.equal(reads, 2);
  assert.equal(region.text, "Fixed start.\nMoves at the same pace.");
  assert.equal(region.pageLang, "en");
});
