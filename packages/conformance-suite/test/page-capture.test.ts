// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A page task can name a region of the owner's page to capture (`["capture", name, selector, "text" | "render"]`). The
// suite reads the region itself; the kit says where, never what counts. The command reads and never edits, and only a
// display task may carry it.
//
// Protected risk: a client's name written into the consent page as markup read as plain text, or a logo that did not
// load read as shown; or a decision task that reads the page and then changes what it approves.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type BrowserPage, HeadlessBrowser } from "../src/harness/browser/cdp-browser.ts";
import { type PageTask, playOwner } from "../src/harness/browser/owner-pages.ts";
import { browserInstalled, OWNER_TOKEN, parametersFor, standIn, type StandIn } from "./fixtures/kit-stand-in.ts";

const show = (...commands: PageTask["commands"]): PageTask => ({ task: "show", match: "{as}/authorize*", commands });

async function playShow(product: StandIn, task: PageTask) {
  const parameters = parametersFor();
  const browser = await HeadlessBrowser.launch();
  try {
    return await playOwner({
      decision: "none",
      origins: new Set([product.origin]),
      page: browser.page,
      returned: () => false,
      script: [...(parameters.pages ?? []).filter(({ task: name }) => name === "sign-in"), task],
      secrets: { OWNER_TOKEN, OWNER_PASSWORD: "open sesame" },
      startUrl: `${product.origin}/authorize?client_id=c&redirect_uri=http%3A%2F%2F127.0.0.1%2Fcb&state=s`,
      values: { as: product.origin, "actor.login": "owner", "actor.secret": "open sesame" },
    });
  } finally {
    await browser.close();
  }
}

describe("capturing a named region of the owner's page", { skip: !browserInstalled }, () => {
  it("reads the region's text and how it rendered, and the image's own size", async () => {
    const product = await standIn();
    product.flags.consentClient = "Acme <b>Notes</b>";
    try {
      const outcome = await playShow(product, show(["capture", "client", "#client", "render"], ["capture", "words", "p", "text"], ["capture", "logo", "#logo", "render"]));
      assert.equal(outcome.kind, "awaiting-decision");
      const captured = outcome.ran.find(({ task }) => task === "show")?.captured;
      assert.equal(captured?.client?.text, "Acme <b>Notes</b>");
      assert.equal(captured?.client?.childElements, 0, "markup written as text has no element inside it");
      assert.match(captured?.words?.text ?? "", /Share notes from fixture-source/u);
      assert.equal(captured?.logo?.tag, "img");
      assert.equal(captured?.logo?.loaded, true);
      assert.equal(captured?.logo?.naturalWidth, 1);
      assert.match(captured?.logo?.src ?? "", /\/logo\.png$/u);
    } finally {
      await product.close();
    }
  });

  it("broken twin: a client name written as markup renders an element, which the capture shows", async () => {
    const product = await standIn();
    product.flags.consentClient = "Acme <b>Notes</b>";
    product.flags.consentClientRaw = true;
    try {
      const outcome = await playShow(product, show(["capture", "client", "#client", "render"]));
      const captured = outcome.ran.find(({ task }) => task === "show")?.captured;
      assert.equal(captured?.client?.text, "Acme Notes");
      assert.equal(captured?.client?.childElements, 1);
    } finally {
      await product.close();
    }
  });

  it("keeps the page as the display task left it, after its waits, as the review the owner saw", async () => {
    const product = await standIn();
    product.flags.consentLate = true;
    try {
      const outcome = await playShow(product, show(["wait", "css", "#late[data-ready]", 20]));
      assert.equal(outcome.kind, "awaiting-decision");
      assert.match(outcome.captures.at(-1)?.html ?? "", /Shown once loaded/u);
    } finally {
      await product.close();
    }
  });

  it("a region the page does not have is recorded as not found, never as empty text", async () => {
    const product = await standIn();
    try {
      const outcome = await playShow(product, show(["capture", "logo", "#logo", "render"]));
      assert.equal(outcome.ran.find(({ task }) => task === "show")?.captured?.logo?.found, false);
    } finally {
      await product.close();
    }
  });

  it("broken twin: a decision task that carries a capture is refused, and nothing is approved", async () => {
    const product = await standIn();
    try {
      const parameters = parametersFor();
      const browser = await HeadlessBrowser.launch();
      try {
        const outcome = await playOwner({
          decision: "approve",
          origins: new Set([product.origin]),
          page: browser.page,
          returned: () => false,
          script: [
            ...(parameters.pages ?? []).filter(({ task }) => task === "sign-in"),
            { task: "approve", match: "{as}/authorize*", commands: [["capture", "words", "p", "text"], ["click", "id", "approve"]] },
          ],
          secrets: { OWNER_TOKEN, OWNER_PASSWORD: "open sesame" },
          startUrl: `${product.origin}/authorize?client_id=c&redirect_uri=http%3A%2F%2F127.0.0.1%2Fcb&state=s`,
          values: { as: product.origin, "actor.login": "owner", "actor.secret": "open sesame" },
        });
        assert.equal(outcome.kind, "stuck");
        assert.match(outcome.kind === "stuck" ? outcome.reason : "", /display task/u);
        assert.equal(product.redirects.length, 0);
      } finally {
        await browser.close();
      }
    } finally {
      await product.close();
    }
  });

  it("keeps the three commands as they were", async () => {
    const product = await standIn();
    try {
      const outcome = await playShow(product, show(["wait", "id", "confirm", 2]));
      assert.equal(outcome.kind, "awaiting-decision");
      assert.equal(outcome.ran.find(({ task }) => task === "show")?.captured, undefined);
    } finally {
      await product.close();
    }
  });
});

describe("starting the owner on the declared address", () => {
  const fakePage = (landsOnSecond: boolean) => {
    let url = "about:blank"; let navigations = 0;
    const page = {
      navigate: async (to: string) => { navigations += 1; if (navigations > 1 && landsOnSecond) url = to; },
      pressing: () => undefined, loadedSincePress: () => false, waitForLoadAfterPress: async () => undefined, waitForLoad: async () => {},
      url: async () => url,
      html: async () => "<html></html>",
      evaluate: async () => ({ html: "<html></html>", visible: "" }),
      // The page's network events, which the owner reads for its own writes; this page sends none.
      onEvent: () => () => {},
      send: async () => undefined,
    };
    return page as unknown as BrowserPage;
  };
  const play = (page: BrowserPage) => playOwner({
    decision: "none", origins: new Set(["https://product.example"]), page, returned: () => false,
    script: [{ task: "show", match: "{as}/authorize*", commands: [] }],
    secrets: {}, startUrl: "https://product.example/authorize", values: { as: "https://product.example" },
  });
  it("re-navigates once when the first navigation has not committed off the blank page", async () => {
    assert.equal((await play(fakePage(true))).kind, "awaiting-decision");
  });
  it("keeps the words of a page only when it stayed at one address while they were read", async () => {
    const wordsOf = async (moves: boolean) => {
      const page = fakePage(true) as unknown as Record<string, unknown>;
      const { url } = page as { url: () => Promise<string> };
      let reads = 0;
      page.evaluate = async () => { reads += 1; return { html: "<html></html>", visible: "Fixture words" }; };
      page.url = async () => (reads > 0 && moves ? `https://product.example/authorize/${reads}` : await url());
      return (await play(page as unknown as BrowserPage)).captures.at(-1)?.visible;
    };
    assert.equal(await wordsOf(false), "Fixture words");
    assert.equal(await wordsOf(true), undefined);
  });
  it("broken twin: a page that stays blank still stops on the null origin", async () => {
    const outcome = await play(fakePage(false));
    assert.equal(outcome.kind, "stuck");
    assert.equal(outcome.finalOrigin, "null");
    assert.deepEqual(outcome.ran, []);
    assert.match(outcome.kind === "stuck" ? outcome.reason : "", /browser is not on an origin the product declared\. No command ran and no secret was typed there\./u);
  });
});
