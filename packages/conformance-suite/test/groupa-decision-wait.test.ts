import assert from "node:assert/strict";
import { test } from "node:test";
import { DECISION_WAIT_MS, playOwner } from "../src/harness/browser/owner-pages.ts";

test("a slow decision is given the signed adapter's 30 seconds, not two", async () => {
  assert.equal(DECISION_WAIT_MS, 30_000);
  // A page whose approve click sends the owner on after ~2.5 s: past the old two-second wait, well inside 30 s.
  let url = "http://app.example/authorize?request_uri=x";
  let returned = false;
  const page = {
    url: async () => url,
    navigate: async (next: string) => { url = next; },
    pressing: () => undefined, loadedSincePress: () => false, waitForLoadAfterPress: async () => undefined, waitForLoad: async () => {},
    html: async () => "<html></html>",
    cookieHeader: async () => "",
    // The page's network events, which the owner reads for its own writes; this page sends none.
    onEvent: () => () => {},
    send: async () => undefined,
    evaluate: async (script: string) => {
      if (script.includes(".click()")) {
        setTimeout(() => { returned = true; url = "http://127.0.0.1/callback?code=c"; }, 2500);
        return undefined;
      }
      return true;
    },
  };
  const outcome = await playOwner({
    decision: "approve",
    origins: new Set(["http://app.example"]),
    page: page as never,
    returned: () => returned,
    script: [{ task: "approve", match: "http://app.example/authorize*", commands: [["click", "css", "#approve"]] }],
    secrets: {},
    startUrl: url,
    values: {},
  });
  assert.equal(outcome.kind, "returned");
});
