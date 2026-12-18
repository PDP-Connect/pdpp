// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's apps page lists a source only after the owner types it in. Protected risk: an ending or an erasure on the
// apps page stopped with "The page offers nothing matching pdpp-grants-list-..." because the source was never listed.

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

const ENSURE: PageCommand = ["ensure", "css", '[data-testid="row-{source}"]', '[data-testid="add"]', "{source}", '[data-testid="add-submit"]'];
const PAGE = `<input data-testid="add"><button data-testid="add-submit" type="button" onclick="
  const v = document.querySelector('[data-testid=add]').value; const d = document.createElement('div'); d.setAttribute('data-testid','row-'+v); document.body.append(d)">Add</button>`;
const LISTED = `<div data-testid="row-src1"></div><input data-testid="add"><button data-testid="add-submit" type="button" onclick="document.body.append('DONE')">Add</button>`;

describe("the ensure page command", { skip: !browserInstalled }, () => {
  async function play(html: string, commands: readonly PageCommand[]): Promise<{ result: string; body: string }> {
    const server = createServer((_, response) => response.writeHead(200, { "content-type": "text/html" }).end(html));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const browser = await HeadlessBrowser.launch();
    try {
      await browser.page.navigate(origin);
      let result = "ran";
      try {
        await runCommands(browser.page, commands, new Set([origin]), {}, { source: "src1" });
      } catch (error) {
        result = (error as Error).message;
      }
      return { result, body: await browser.page.evaluate<string>("document.body.innerHTML") };
    } finally {
      await browser.close();
      await new Promise<void>((done) => server.close(() => done()));
    }
  }

  it("adds the source when the page does not list it", async () => {
    const { result, body } = await play(PAGE, [ENSURE, ["wait", "css", '[data-testid="row-src1"]', 2]]);
    assert.equal(result, "ran");
    assert.match(body, /row-src1/u);
  });

  it("presses nothing when the source is already listed", async () => {
    const { result, body } = await play(LISTED, [ENSURE]);
    assert.equal(result, "ran");
    assert.equal(body.endsWith("DONE"), false);
  });
});

describe("the parameters schema takes the ensure command", () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  ajv.addSchema(read("../schema/adapter-io-3.schema.json"));
  const valid = ajv.compile(read("../schema/adapter-parameters-3.schema.json"));
  const base = read("../examples/adapter-3/server/parameters.json");
  const accepts = (command: unknown) => valid({ ...base, pages: [...(base.pages as Json[]).filter(({ task }) => task !== "narrow"), { task: "narrow", match: "{request}/consent*", commands: [command, ["click", "css", "#go"]] }] });
  it("accepts the source value and refuses any other", () => {
    assert.equal(accepts(ENSURE), true, JSON.stringify(valid.errors));
    assert.equal(accepts(["ensure", "css", "#r", "#f", "{decision.grantId}", "#s"]), false);
  });
});
