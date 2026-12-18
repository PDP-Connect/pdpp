// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner states that only a different declaration makes (the owner never accepted the source, its stream has no
// consent-time field, its views and presets are gone) are made by sending the fixture source's declaration with that one
// thing left out, and the first content comes back after.
//
// Protected risk: AS-27c and AS-57a end Not run on "controls.setEligibility" on every kit run.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { declarationRevisionsFromKit } from "../src/harness/families/authorization-kit-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

type Json = Record<string, unknown>;

async function product(): Promise<{ origin: string; documents: Json[]; close: () => Promise<void> }> {
  const documents: Json[] = [];
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => {
      documents.push(JSON.parse(text) as Json);
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, documents, close: () => new Promise((done) => server.close(() => done())) };
}

const ROUTE = { method: "POST", url: "{as}/declarations", as: "owner", body: "{document}" };
const kit = (origin: string): KitRun => {
  const run = runFor(origin);
  return { ...run, parameters: { ...run.parameters, routes: { ...run.parameters.routes, declarationDocumentSubmit: ROUTE } } } as unknown as KitRun;
};
const streamOf = (document: Json): Json | undefined => (document.streams as Json[]).find((row) => row.name === SELECTION_FIXTURE.stream);

test("each variant leaves out only its own thing, and restore sends the first content again", async () => {
  const server = await product();
  try {
    const revisions = declarationRevisionsFromKit({ run: kit(server.origin) });
    assert.ok(revisions);
    await revisions.arrangeVariant("declaration-acceptance");
    assert.equal(streamOf(server.documents[0] as Json), undefined, "the requested stream is not declared");
    await revisions.arrangeVariant("temporal-capability");
    const timed = streamOf(server.documents[1] as Json) as Json;
    assert.ok(timed && timed.consent_time_field === undefined, "the stream has no consent-time field");
    await revisions.arrangeVariant("view-availability");
    const viewless = streamOf(server.documents[2] as Json) as Json;
    assert.ok(viewless && viewless.views === undefined && (server.documents[2] as Json).selection_presets === undefined, "no views or presets");
    const versions = new Set(server.documents.map((document) => document.declaration_version));
    assert.equal(versions.size, 3, "every send has its own version");
    await revisions.restore();
    assert.ok(streamOf(server.documents.at(-1) as Json), "the first content is back");
    assert.equal(server.documents.length, 4);
  } finally {
    await server.close();
  }
});
