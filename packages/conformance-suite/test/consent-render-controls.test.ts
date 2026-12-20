// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { expandCommands, startsNoNavigation, type PageCommand } from "../src/harness/browser/owner-pages.ts";
import { renderedFieldsOf, renderReaderScript, type PageRender } from "../src/harness/consent-render.ts";
import { startLogoHostRecorder } from "../src/harness/logo-host-recorder.ts";

const config = {
  images: "img",
  monogram: "[data-testid='monogram']",
  sinks: [{ name: "source-name", selector: "[data-testid='source-name']" }],
} as const;

test("capture-render is a display read that starts no navigation and survives expansion", () => {
  const command: PageCommand = ["capture-render", "consentRender", config];
  assert.equal(startsNoNavigation(command), true);
  assert.deepEqual(expandCommands([command], {}), [command]);
  // The reader script carries the kit's declared selectors, never a product name of its own.
  assert.match(renderReaderScript(config), /source-name/u);
});

test("renderedFieldsOf reports one entry per sink and per whole-value attribute", () => {
  const render: PageRender = {
    attributes: [{ element: "div", name: "title", raw: '<div title="A <b> label">', value: "A <b> label" }],
    images: [],
    language: "en",
    monogram: null,
    sinks: [
      {
        elements: ["span"],
        name: "source-name",
        raw: "<span>A &lt;b&gt; label</span>",
        structure: "<span>A &lt;b&gt; label</span>",
        visibleText: "A <b> label",
      },
      { elements: ["span"], name: "purpose", raw: "<span>other</span>", structure: "<span>other</span>", visibleText: "other" },
    ],
  };
  const entries = renderedFieldsOf("declaration-label", "A <b> label", render);
  assert.deepEqual(
    entries.map(({ context }) => context),
    ["html-text:source-name", "html-attribute:div.title"]
  );
  assert.equal(entries[0]?.structure, "<span>{value}</span>");
});

test("the logo host recorder counts only connections made to it, control included", async () => {
  const recorder = startLogoHostRecorder();
  try {
    const origin = await recorder.origin();
    assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/u);
    assert.equal(recorder.hits(), 0);
    const control = await recorder.control();
    assert.equal(control.hits, 1);
    assert.equal(recorder.hits(), 1);
  } finally {
    await recorder.close();
  }
});
