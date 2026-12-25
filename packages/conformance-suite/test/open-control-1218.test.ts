// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's apps page shows a source's grants only after "Show apps" is pressed once the page's script has taken over.
// Protected risk: an ending or an erasure stopped with "The page offers nothing matching pdpp-grants-list-..." because the
// first press came too early and nothing pressed it again.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { HeadlessBrowser } from "../src/harness/browser/cdp-browser.ts";
import { type PageCommand, runCommands } from "../src/harness/browser/owner-pages.ts";
import { browserInstalled } from "./fixtures/kit-stand-in.ts";

type Json = Record<string, unknown>;
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as Json;

const OPEN: PageCommand = ["open", "css", '[data-testid="show"]', '[data-testid="list"]'];
// The page's script takes over only after a moment: a press before that does nothing.
const LATE = `<button data-testid="show" type="button">Show</button><script>setTimeout(() => {
  document.querySelector('[data-testid=show]').addEventListener('click', () => document.body.insertAdjacentHTML('beforeend', '<ul data-testid=list>grants</ul>'));
}, 1500)</script>`;
const OPEN_ALREADY = `<ul data-testid="list">grants</ul><button data-testid="show" type="button" onclick="document.body.append('DONE')">Show</button>`;

describe("the open page command", { skip: !browserInstalled }, () => {
  async function play(html: string, commands: readonly PageCommand[], endingNotice: string | null = '[data-testid="ending-state"]'): Promise<{ result: string; body: string }> {
    const server = createServer((_, response) => response.writeHead(200, { "content-type": "text/html" }).end(html));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const browser = await HeadlessBrowser.launch();
    try {
      await browser.page.navigate(origin);
      let result = "ran";
      try {
        await runCommands(browser.page, commands, new Set([origin]), {}, { source: "src1" }, {}, undefined, undefined, undefined, endingNotice ?? undefined);
      } catch (error) {
        result = (error as Error).message;
      }
      return { result, body: await browser.page.evaluate<string>("document.body.innerHTML") };
    } finally {
      await browser.close();
      await new Promise<void>((done) => server.close(() => done()));
    }
  }

  it("presses again until the page has taken over and shows the list", async () => {
    const { result, body } = await play(LATE, [OPEN]);
    assert.equal(result, "ran");
    assert.match(body, /data-testid="list"/u);
  });

  it("presses nothing when the list already shows", async () => {
    const { result, body } = await play(OPEN_ALREADY, [OPEN]);
    assert.equal(result, "ran");
    assert.equal(body.endsWith("DONE"), false);
  });

  it("reports missing endingNotice without pressing a control", async () => {
    const { result, body } = await play(OPEN_ALREADY, [OPEN], null);
    assert.match(result, /Missing kit input: endingNotice/u);
    assert.equal(body.endsWith("DONE"), false);
  });

  it("reads the declared ending region rather than a product selector", async () => {
    const html = '<div data-testid="custom-ending"><button onclick="document.body.insertAdjacentHTML(\'beforeend\', \'<ul data-testid=list>grants</ul>\')">Try again</button></div>';
    const { result, body } = await play(html, [OPEN], '[data-testid="custom-ending"]');
    assert.equal(result, "ran");
    assert.match(body, /data-testid="list"/u);
  });
});

describe("the parameters schema takes the open command", () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  ajv.addSchema(read("../schema/adapter-io-3.schema.json"));
  const valid = ajv.compile(read("../schema/adapter-parameters-3.schema.json"));
  const base = read("../examples/adapter-3/server/parameters.json");
  const accepts = (command: unknown) => valid({ ...base, endingNotice: '[data-testid="ending-state"]', pages: [...(base.pages as Json[]).filter(({ task }) => task !== "narrow"), { task: "narrow", match: "{request}/consent*", commands: [command, ["click", "css", "#go"]] }] });
  it("accepts the command and refuses a missing target", () => {
    assert.equal(accepts(OPEN), true, JSON.stringify(valid.errors));
    assert.equal(accepts(["open", "css", "#r"]), false);
  });
});

describe("a display task may open a closed list", () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  ajv.addSchema(read("../schema/adapter-io-3.schema.json"));
  const valid = ajv.compile(read("../schema/adapter-parameters-3.schema.json"));
  const base = read("../examples/adapter-3/server/parameters.json");
  const accepts = (commands: unknown[]) => valid({ ...base, endingNotice: '[data-testid="ending-state"]', pages: [...(base.pages as Json[]).filter(({ task }) => task !== "history"), { task: "history", match: "{app}/apps*", commands }] });
  it("takes open and still refuses a click", () => {
    assert.equal(accepts([OPEN, ["capture", "x", "#x", "text"]]), true, JSON.stringify(valid.errors));
    assert.equal(accepts([["click", "css", "#go"], ["capture", "x", "#x", "text"]]), false);
  });
});
