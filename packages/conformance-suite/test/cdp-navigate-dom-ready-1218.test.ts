// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's browser goes on once the page's document is ready. A page that keeps a slow resource loading (a client's logo
// from another host) must not hold the owner for the whole load wait: a grant with a short lifetime is spent in that wait.

import assert from "node:assert/strict";
import { test } from "node:test";
import { BrowserPage } from "../src/harness/browser/cdp-browser.ts";

test("navigate returns when the document is ready, without the load event", async () => {
  const page = Object.create(BrowserPage.prototype) as { navigate(url: string): Promise<void>; receive(text: string): void; waiters: Set<unknown>; pending: Map<number, unknown>; send: () => Promise<unknown> };
  page.waiters = new Set();
  page.pending = new Map();
  page.send = async () => {
    setTimeout(() => page.receive(JSON.stringify({ method: "Page.domContentEventFired", params: {} })), 20);
    return {};
  };
  const startedAt = Date.now();
  await page.navigate("http://127.0.0.1/");
  assert.ok(Date.now() - startedAt < 2000);
});
