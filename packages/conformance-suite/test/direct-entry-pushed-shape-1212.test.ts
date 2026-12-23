// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// A direct authorization entry is read in the shape of a pushed-request answer. A redirect is a redirect by its status
// class (RFC 9110 §15.4), so an entry that redirects with 307 gets the same shape as one that redirects with 302.

import assert from "node:assert/strict";
import { test } from "node:test";
import { pushedShape } from "../src/tests/authorization-family-support.ts";

const client = { id: "inert-fixture", redirectUri: "https://fixture.invalid/callback" };

function redirect(status: number, location: string) {
  return new Response(null, { status, headers: { location } });
}

for (const status of [301, 302, 303, 307, 308]) {
  test(`HTTP ${status} to the owner's review reads as an accepted request`, async () => {
    const shaped = pushedShape(redirect(status, "https://fixture.invalid/review"), client);
    assert.equal(shaped.status, 201);
    assert.deepEqual(await shaped.json(), { request_uri: "direct-authorization-request", expires_in: 1 });
  });

  test(`HTTP ${status} to the registered redirect_uri with an error reads as that refusal`, async () => {
    const shaped = pushedShape(
      redirect(status, `${client.redirectUri}?error=invalid_request&error_description=bad&state=s`),
      client
    );
    assert.equal(shaped.status, 400);
    assert.deepEqual(await shaped.json(), { error: "invalid_request", error_description: "bad" });
  });
}

test("a 3xx with no redirect meaning (HTTP 304) and a redirect with no Location are returned unchanged", () => {
  const notModified = redirect(304, "https://fixture.invalid/review");
  assert.equal(pushedShape(notModified, client), notModified);
  const noLocation = new Response(null, { status: 307 });
  assert.equal(pushedShape(noLocation, client), noLocation);
});
