// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A server can answer an owner's click before the suite starts to wait for the page. That load must not be waited for a
// second time: it cost about six seconds a step, and a case with many reviews ran into its time limit.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { HeadlessBrowser } from "../src/harness/browser/cdp-browser.ts";
import { playOwner } from "../src/harness/browser/owner-pages.ts";

const ROUNDS = 5;

test("the owner goes on at once after a page that loaded at its own address, and still waits for a slow one", async () => {
  let delayMs = 0;
  let choices = 0;
  const server = createServer((request, response) => {
    const answered = request.method === "POST";
    if (answered) choices += 1;
    const send = () => {
      response.setHeader("content-type", "text/html");
      response.end(answered
        ? `<p id="terms">terms after choice ${choices}</p>`
        : `<form method="post" action="${request.url}"><button id="choose">Choose</button></form>`);
    };
    if (answered && delayMs > 0) setTimeout(send, delayMs);
    else send();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await HeadlessBrowser.launch();
  const review = async (round: string) => {
    const startedAt = Date.now();
    const outcome = await playOwner({
      decision: "none",
      origins: new Set([origin]),
      page: browser.page,
      returned: () => false,
      script: [
        { task: "choose-accounts", match: `${origin}/review*`, commands: [["click", "css", "#choose"]] },
        { task: "show", match: `${origin}/review*`, commands: [["wait", "css", "#terms"], ["capture", "terms", "css", "#terms", "text"]] },
      ] as never,
      secrets: {},
      startUrl: `${origin}/review?round=${round}`,
      values: {},
    });
    assert.equal(outcome.kind, "awaiting-decision", JSON.stringify(outcome));
    const shown = outcome.captures.find(({ phase, task }) => phase === "before" && task === "show");
    assert.match(shown?.html ?? "", new RegExp(`terms after choice ${choices}<`, "u"));
    return Date.now() - startedAt;
  };
  try {
    const took: number[] = [];
    for (let round = 0; round < ROUNDS; round += 1) took.push(await review(`fast-${round}`));
    assert.ok(Math.max(...took) < 2_000, `each fast review took ${took.join(", ")} ms`);
    delayMs = 1_500;
    assert.ok((await review("slow")) >= 1_500);
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
});
