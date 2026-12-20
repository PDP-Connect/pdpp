import assert from "node:assert/strict";
import { test } from "node:test";
import { identityClientMember } from "../src/harness/families/identity-client.ts";

test("a declared identity client returns to the suite's listener, not its registered address", async () => {
  const ask = identityClientMember(
    [{ clientId: "bare", sources: [], trusted: false, redirectUri: "https://app.example.com/callback" }],
    { id: "main", redirectUri: "http://127.0.0.1:1234/callback" }
  );
  assert.deepEqual(await ask({ sources: [], trusted: false }), {
    id: "bare",
    names: {},
    redirectUri: "http://127.0.0.1:1234/callback",
  });
  assert.equal(await ask({ sources: ["registration"], trusted: true }), null);
});
