// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A request that opens the owner's review as a 200 page (the product's own page, reached through a pushed request) reached
// the review. The answer it led to is then the answer the case rests on; the page alone decides nothing.
//
// Protected risk: a case that read the review from such a page ending "Decoded authorization exchange bound to this record"
// as a suite error (6.5-1), though the request opened a session and reached review.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { exchangeEvidence, oauth, reviewFrom } from "../src/tests/authorization-family-support.ts";

const ORIGIN = "https://as.example";
const client = { id: "client-1", redirectUri: "https://client.example/callback", authentication: "public" as const };

function family(): AuthorizationFamily {
  return {
    kind: "authorization",
    client,
    metadataUrl: `${ORIGIN}/.well-known/oauth-authorization-server`,
    metadataIssuer: ORIGIN,
    request: async (request: Request) => {
      const { pathname } = new URL(request.url);
      if (pathname.endsWith("oauth-authorization-server")) {
        return Response.json({
          issuer: ORIGIN,
          authorization_endpoint: `${ORIGIN}/authorize`,
          pushed_authorization_request_endpoint: `${ORIGIN}/par`,
          token_endpoint: `${ORIGIN}/token`,
        });
      }
      return pathname === "/par"
        ? Response.json({ request_uri: "urn:par:1", expires_in: 60 }, { status: 201 })
        : new Response("<html>review</html>", { status: 200, headers: { "content-type": "text/html" } });
    },
    review: async () => ({ displayedAccessMode: "single_use", finish: async () => new Response(null, { status: 302 }) }),
  } as unknown as AuthorizationFamily;
}

test("the 200 page that carried the owner's review is decisive once the review was read from it", async () => {
  const f = family();
  const as = await oauth(f);
  const staged = await as.stage([{ type: "https://pdpp.dev/data-access" }], {});
  const page = await staged.open();
  assert.equal(page.status, 200);
  assert.equal((await exchangeEvidence(page))[0]?.decisive, false, "a page alone decides nothing");
  await reviewFrom(f, page);
  assert.equal((await exchangeEvidence(page))[0]?.decisive, true);
});
