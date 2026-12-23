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
