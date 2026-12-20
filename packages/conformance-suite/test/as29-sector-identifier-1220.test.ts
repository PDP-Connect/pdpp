// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-29's second client: localhost against 127.0.0.1 is two names for one loopback listener, so its metadata
// document also names a sector identifier on the document host; the first client's document names none.

import assert from "node:assert/strict";
import { test } from "node:test";
import { clientMetadataDocument, otherSectorRedirect } from "../src/harness/families/flip-hosted-clients.ts";

test("the second client's document names its sector identifier", () => {
  const redirect = otherSectorRedirect("http://127.0.0.1:4321/callback");
  assert.equal(redirect, "http://localhost:4321/callback");
  const document = JSON.parse(
    clientMetadataDocument("https://docs.example/client2.json", [redirect], "Conformance second client", "https://docs.example/sector.json")
  ) as Record<string, unknown>;
  assert.equal(document.sector_identifier_uri, "https://docs.example/sector.json");
  assert.deepEqual(document.redirect_uris, [redirect]);
});

test("a document with no sector identifier omits the member", () => {
  const document = JSON.parse(clientMetadataDocument("https://docs.example/client.json", ["http://127.0.0.1:4321/callback"])) as Record<
    string,
    unknown
  >;
  assert.equal("sector_identifier_uri" in document, false);
});
