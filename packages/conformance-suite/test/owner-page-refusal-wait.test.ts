import assert from "node:assert/strict";
import { test } from "node:test";
import { playOwner } from "../src/harness/browser/owner-pages.ts";

/** A page that never shows the control the task waits for; `refused` says whether it states a refusal. */
async function play(refused: boolean, refusalNotice?: string) {
  let url = "http://app.example/consent";
  const started = Date.now();
  const outcome = await playOwner({
    decision: "approve",
    origins: new Set(["http://app.example"]),
    page: {
      url: async () => url,
      navigate: async (next: string) => { url = next; },
      pressing: () => undefined, loadedSincePress: () => false, waitForLoadAfterPress: async () => undefined, waitForLoad: async () => {},
      html: async () => "<html></html>",
      cookieHeader: async () => "",
      onEvent: () => () => {},
      send: async () => undefined,
      evaluate: async (script: string) => (script.includes("innerText") ? "" : script.includes("[data-refused]") && refused),
    } as never,
    ...(refusalNotice !== undefined && { refusalNotice }),
    returned: () => false,
    script: [{ task: "approve", match: "http://app.example/consent*", commands: [["wait", "css", "#approve", 4]] }],
    secrets: {},
    startUrl: url,
    values: {},
  });
  assert.equal(outcome.kind, "stuck");
  return { reason: outcome.kind === "stuck" ? outcome.reason : "", took: Date.now() - started };
}

test("a page that states a refusal is not waited on for the control it lacks", async () => {
  const [stated, slow, undeclared] = await Promise.all([
    play(true, "[data-refused]"),
    play(false, "[data-refused]"),
    play(true),
  ]);
  assert.match(stated.reason, /shows a refusal in place of the declared control/u);
  assert.ok(stated.took < 3000, `${stated.took} ms`);
  for (const waited of [slow, undeclared]) {
    assert.match(waited.reason, /nothing matching the declared control/u);
    assert.ok(waited.took >= 4000, `${waited.took} ms`);
  }
});

test("only opt-in, same-origin browser document status stops the owner entry immediately", async () => {
  async function probe(status: number | undefined, enabled: boolean, actualOrigin = "https://broker.invalid") {
    const origin = "https://broker.invalid";
    const startUrl = `${origin}/owner`;
    let url = startUrl;
    const outcome = await playOwner({
      decision: "none",
      origins: new Set([origin, actualOrigin]),
      page: {
        url: async () => url,
        navigate: async () => { url = `${actualOrigin}/owner`; },
        html: async () => "<html>error</html>",
        cookieHeader: async () => "",
        onEvent: () => () => {},
        send: async () => undefined,
        evaluate: async (expression: string) => expression.includes("responseStatus") ? status : "",
      } as never,
      ...(enabled && { documentRefusalOrigin: origin }),
      returned: () => false,
      script: [],
      secrets: {},
      startUrl,
      values: {},
    });
    assert.equal(outcome.kind, "stuck");
    return outcome.kind === "stuck" ? outcome.documentStatus : undefined;
  }
  const started = Date.now();
  assert.equal(await probe(400, true), 400);
  assert.ok(Date.now() - started < 3000);
  assert.equal(await probe(400, false), undefined);
  assert.equal(await probe(400, true, "https://other.invalid"), undefined);
  for (const status of [0, 200, undefined]) assert.equal(await probe(status, true), undefined);
});
