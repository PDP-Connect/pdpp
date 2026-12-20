import assert from "node:assert/strict";
import { test } from "node:test";
import { deliverCallback } from "../src/harness/families/flip-auth-privacy.ts";

test("the callback capture preserves the requested path and query on its recorder", async () => {
  let seen: string | undefined;
  const capture: typeof fetch = async (input, options) => {
    seen = String(input);
    assert.equal(options?.redirect, "manual");
    return new Response(null, { status: 204 });
  };
  const recorded = await deliverCallback("https://example.invalid/client/callback?error=access_denied&state=fixture-state", capture);
  assert.ok(recorded);
  assert.equal(recorded, seen);
  const url = new URL(recorded);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/client/callback");
  assert.equal(url.searchParams.get("error"), "access_denied");
  assert.equal(url.searchParams.get("state"), "fixture-state");
  assert.equal(await deliverCallback("https://example.invalid/client/callback", async () => new Response(null, { status: 403 })), undefined);
});
