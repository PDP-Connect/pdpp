// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the owner's consent page rendered for a value a client or a declaration authored is read by the suite from the
// page's own DOM, in the places the kit names, and turned into the entries the display cases judge. The kit says where
// a value is shown; the suite reads it, finds every attribute that holds it whole, and decides nothing from the kit's word.
//
// Protected risk: a value the page wrote as markup read as text, a sink the page lacks read as shown, or a display
// value the server chose and the page did not render read as rendered.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HeadlessBrowser } from "../src/harness/browser/cdp-browser.ts";
import {
  type PageRender,
  type RenderReadConfig,
  renderReaderScript,
  renderedDisplayValues,
  renderedFieldsOf,
} from "../src/harness/consent-render.ts";
import { browserInstalled } from "./fixtures/kit-stand-in.ts";

const CONFIG: RenderReadConfig = {
  sinks: [
    { name: "requester-name", selector: '[data-testid="pdpp-requester-name"]' },
    { name: "source-name", selector: '[data-testid="pdpp-source-name"]' },
    { name: "stream-label", selector: '[data-testid^="pdpp-stream-label-"]', each: true, suffixFrom: { attribute: "data-testid", dropPrefix: "pdpp-stream-label-" } },
    {
      name: "purpose",
      selector: '[data-testid="pdpp-purpose"]',
      without: [{ selector: '[data-testid="pdpp-purpose-code"]', wrapper: true }, { selector: '[data-testid="pdpp-purpose-unregistered"]' }],
    },
    { name: "claim", selector: '[data-testid="pdpp-claims-list"] li', each: true },
  ],
  images: "img",
  monogram: '[data-testid="pdpp-requester-monogram"]',
};

const page = (body: string) => `<!doctype html><html lang="es"><body>${body}</body></html>`;

async function read(html: string): Promise<PageRender> {
  const browser = await HeadlessBrowser.launch();
  try {
    await browser.page.navigate(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await browser.page.waitForLoad();
    return await browser.page.evaluate<PageRender>(renderReaderScript(CONFIG));
  } finally {
    await browser.close();
  }
}

describe("reading what the consent page rendered, in the places the kit names", { skip: !browserInstalled }, () => {
  it("reads each named place, the purpose sentence alone, the images and the page language", async () => {
    const render = await read(
      page(`<h1 data-testid="pdpp-requester-name">Acme &lt;b&gt;x&lt;/b&gt;</h1><img src="/logo.png"><span data-testid="pdpp-requester-monogram">A</span>
      <p data-testid="pdpp-source-name">Notes</p><p data-testid="pdpp-stream-label-notes">Mis notas</p>
      <p data-testid="pdpp-purpose">Export your data <label>Purpose ID: <code data-testid="pdpp-purpose-code">p1</code></label><i data-testid="pdpp-purpose-unregistered">unregistered</i></p>
      <ul data-testid="pdpp-claims-list"><li>one</li><li>two</li></ul>`)
    );
    assert.equal(render.language, "es");
    assert.equal(render.monogram, "A");
    assert.deepEqual(render.images.map(({ src }) => src), ["/logo.png"]);
    assert.deepEqual(render.sinks.map(({ name }) => name), ["requester-name", "source-name", "stream-label:notes", "purpose", "claim", "claim"]);
    assert.equal(render.sinks.find(({ name }) => name === "purpose")?.visibleText, "Export your data");
    assert.equal(render.sinks.find(({ name }) => name === "requester-name")?.visibleText, "Acme <b>x</b>");
  });

  it("turns a value shown as text into one entry per place, with the element names the browser parsed", async () => {
    const render = await read(page(`<h1 data-testid="pdpp-requester-name">Acme &lt;b&gt;x&lt;/b&gt;</h1>`));
    const [entry, ...rest] = renderedFieldsOf("client-display-name", "Acme <b>x</b>", render);
    assert.equal(rest.length, 0);
    assert.equal(entry?.context, "html-text:requester-name");
    assert.deepEqual(entry?.elements, ["h1"]);
    assert.equal(entry?.visibleText, "Acme <b>x</b>");
    assert.equal(entry?.structure, "<h1 data-testid=\"pdpp-requester-name\">{value}</h1>");
  });

  it("broken twin: a value the page wrote as markup shows an element inside the place, which the entry carries", async () => {
    const render = await read(page(`<h1 data-testid="pdpp-requester-name">Acme <b>x</b></h1>`));
    const [entry] = renderedFieldsOf("client-display-name", "Acme <b>x</b>", render);
    assert.deepEqual(entry?.elements, ["h1", "b"]);
    assert.equal(entry?.visibleText, "Acme x");
  });

  it("reports a value that is a whole attribute value, and nothing for a place the page does not have", async () => {
    const render = await read(page(`<a title="Acme Notes" href="/x">link</a>`));
    const entries = renderedFieldsOf("client-display-name", "Acme Notes", render);
    assert.deepEqual(entries.map(({ context }) => context), ["html-attribute:a.title"]);
    assert.deepEqual(renderedFieldsOf("purpose-description", "Acme Notes", render).map(({ context }) => context), ["html-attribute:a.title"]);
  });
});

describe("the display values the page rendered", () => {
  const render: PageRender = {
    attributes: [],
    images: [],
    language: null,
    monogram: null,
    sinks: [
      { name: "source-name", raw: "", elements: ["p"], structure: "", visibleText: "Notas" },
      { name: "stream-label:notes", raw: "", elements: ["p"], structure: "", visibleText: "Mis notas" },
    ],
  };
  const envelope = {
    review: {
      display_values: [
        { id: "display.name", value: "Notas", language: "es" },
        { id: "streams[notes].display.label", value: "Mis notas", language: "es" },
        { id: "streams[days].display.label", value: "Días", language: "es" },
      ],
    },
  };

  it("keeps a value the server chose whose exact text the page showed in the matching place", () => {
    assert.deepEqual(renderedDisplayValues({ envelope, render }), [
      { member: "display.name", text: "Notas", language: "es" },
      { member: "streams.items.display.label", text: "Mis notas", language: "es" },
    ]);
  });

  it("broken twin: a chosen value the page showed in other words, or not at all, is left out", () => {
    const other = { ...render, sinks: [{ name: "source-name", raw: "", elements: ["p"], structure: "", visibleText: "Notes" }] };
    assert.deepEqual(renderedDisplayValues({ envelope, render: other }), []);
  });
});
