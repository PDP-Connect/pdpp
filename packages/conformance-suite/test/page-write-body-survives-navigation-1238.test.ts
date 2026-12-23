// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A page that acts on its write's answer by leaving at once takes the answer's body with it. The recorder must have
// read that body first, or the case has no recorded answer that sent the owner back to the client.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { test } from "node:test";
import { HeadlessBrowser } from "../src/harness/browser/cdp-browser.ts";
import { watchWrites } from "../src/harness/browser/flip-pages-owner-browser.ts";

const ROUNDS = 20;

async function listen(server: Server, host: string): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://${host}:${(server.address() as { port: number }).port}`;
}

test("every write's answer is kept whole when the page leaves for another site as soon as it has it", async () => {
  // A different host name than the page's, so the browser changes process for the new page, as for a real client.
  const client = createServer((_request, response) => response.end("<p>back at the app</p>"));
  const clientOrigin = await listen(client, "localhost");
  const callback = `${clientOrigin}/callback?error=access_denied&state=S`;
  const server = createServer((request, response) => {
    if (request.method === "POST") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ redirect_uri: callback }));
      return;
    }
    response.setHeader("content-type", "text/html");
    response.end(
      `<button id="deny" onclick="fetch('/deny',{method:'POST',body:'{}'}).then(r=>r.json()).then(b=>{location.href=b.redirect_uri})">Deny</button>`
    );
  });
  const origin = await listen(server, "127.0.0.1");
  const browser = await HeadlessBrowser.launch();
  try {
    const kept: unknown[] = [];
    for (let round = 0; round < ROUNDS; round += 1) {
      await browser.page.navigate(`${origin}/review`);
      const watch = watchWrites(browser.page, new Set([origin]));
      await browser.page.evaluate("document.getElementById('deny').click()");
      await browser.page.waitForLoad(2000);
      await watch.settle();
      watch.stop();
      assert.match(await browser.page.url(), /\/callback\?/u);
      kept.push(watch.writes.map(({ body }) => body));
    }
    assert.deepEqual(kept, Array.from({ length: ROUNDS }, () => [{ redirect_uri: callback }]));
  } finally {
    await browser.close();
    client.close();
    server.close();
  }
});
