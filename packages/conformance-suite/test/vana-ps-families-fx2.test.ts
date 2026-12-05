// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { MissingFamilyInput } from "../src/harness/runner.ts";
import { vanaFamilies } from "../src/targets/vana-ps-families.ts";

const config = {
  baseUrl: "https://ps.example",
  clientId: "client",
  operatorToken: "operator-token",
  ownerBootstrapToken: "bootstrap",
  purposeCode: "https://pdpp.dev/purpose/test",
  redirectUri: "https://client.example/callback",
  sourceId: "https://source.example",
  stream: { name: "items", fields: ["id"] },
};

function admit(response: Response, document: Record<string, unknown> = { version: "1" }) {
  const families = vanaFamilies(config, (() => Promise.resolve(response)) as typeof fetch);
  const declarations = families.authorization?.declarations;
  assert.ok(declarations);
  return declarations.admit(document);
}

it("does not treat an empty 2xx or a non-decision status mentioning validation as a declaration decision", async () => {
  await assert.rejects(() => admit(new Response(null, { status: 204 })), MissingFamilyInput);
  await assert.rejects(() => admit(Response.json({ error: "validation_failed" }, { status: 401 })), MissingFamilyInput);
  await assert.rejects(() => admit(Response.json({ error: "validation_failed" }, { status: 404 })), MissingFamilyInput);
  assert.equal(await admit(Response.json({ error: "validation_failed" }, { status: 400 })), "rejected");
  assert.equal(
    await admit(
      Response.json({
        source_id: "https://source.example",
        source_kind: "connector",
        version: "r1",
        digest: "sha256:abc",
        streams: ["items"],
      })
    ),
    "accepted"
  );
});

it("does not take an invented acknowledgment shape for the route's retained snapshot", async () => {
  await assert.rejects(() => admit(Response.json({ accepted: true })), MissingFamilyInput);
  await assert.rejects(() => admit(Response.json({ version: "r1" })), MissingFamilyInput);
});

it("requires a retained 200 snapshot and rejects a decoded snapshot bound to another source", async () => {
  const snapshot = {
    source_id: config.sourceId,
    source_kind: "connector",
    version: "r1",
    digest: "sha256:abc",
    streams: ["items"],
  };
  await assert.rejects(() => admit(Response.json(snapshot, { status: 202 })), MissingFamilyInput);
  assert.equal(
    await admit(Response.json({ ...snapshot, source_id: "https://other.example" }), { source_id: config.sourceId }),
    "rejected"
  );
});

it("recognizes a structured 422 declaration judgment without requiring an error member", async () => {
  assert.equal(
    await admit(
      Response.json({ title: "Invalid declaration", detail: "The declaration schema is invalid." }, { status: 422 })
    ),
    "rejected"
  );
});

it("does not count a 415 media-type rejection as a declaration judgment", async () => {
  await assert.rejects(
    () => admit(Response.json({ error: "unsupported_media_type" }, { status: 415 })),
    MissingFamilyInput
  );
});
