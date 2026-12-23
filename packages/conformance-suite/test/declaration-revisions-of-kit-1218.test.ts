// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The authorization family revises the fixture source's declaration (one more required field, a new display label) by sending
// the whole document through the kit's `declarationDocumentSubmit` route, and puts the first content back before the next case.
//
// Protected risk: AS-49 and AS-51d ending Not run on "controls.setDeclarationLabel" / "controls.publishNextDeclaration" on
// every kit run, though the kit can send a declaration document.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { declarationRevisionsFromKit } from "../src/harness/families/authorization-kit-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

type Json = Record<string, unknown>;

async function product(status = 200): Promise<{ origin: string; documents: Json[]; close: () => Promise<void> }> {
  const documents: Json[] = [];
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => {
      documents.push(JSON.parse(text) as Json);
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ version: "x" }));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, documents, close: () => new Promise((done) => server.close(() => done())) };
}

const kitWith = (origin: string, route?: Json): KitRun => {
  const run = runFor(origin);
  return { ...run, parameters: { ...run.parameters, routes: { ...run.parameters.routes, ...(route && { declarationDocumentSubmit: route }) } } } as unknown as KitRun;
};
const ROUTE = { method: "POST", url: "{as}/declarations", as: "owner", body: "{document}" };

const requiredOf = (document: Json): readonly string[] => {
  const stream = (document.streams as Json[]).find((row) => row.name === SELECTION_FIXTURE.stream) as Json;
  return (stream.schema as { required: string[] }).required;
};

test("the next declaration adds one required field to the fixture stream, under a version no earlier send used", async () => {
  const server = await product();
  try {
    const revisions = declarationRevisionsFromKit({ run: kitWith(server.origin, ROUTE) });
    assert.ok(revisions);
    const next = await revisions.controls.publishNextDeclaration();
    const again = await revisions.controls.publishNextDeclaration();
    assert.deepEqual(next, { addedField: "next_revision_field" });
    assert.deepEqual(again, next);
    const firstSent = server.documents[0] as Json;
    const secondSent = server.documents[1] as Json;
    assert.equal(typeof firstSent.declaration_version, "string");
    assert.equal(typeof secondSent.declaration_version, "string");
    assert.notEqual(firstSent.declaration_version, secondSent.declaration_version);
    assert.ok(requiredOf(firstSent).includes(next.addedField));
  } finally {
    await server.close();
  }
});

test("the label is a language-tagged display name, and the first content comes back under a fresh version", async () => {
  const server = await product();
  try {
    const revisions = declarationRevisionsFromKit({ run: kitWith(server.origin, ROUTE) });
    assert.ok(revisions);
    await revisions.restore();
    assert.equal(server.documents.length, 0, "nothing was changed, so nothing is sent");
    await revisions.controls.setDeclarationLabel("Fiction & <history>");
    assert.deepEqual((server.documents[0]?.display as Json).name, { en: "Fiction & <history>" });
    await revisions.controls.setLocalizedDeclarationName?.({ en: "Library", FR: "Bibliothèque" }, "FR");
    assert.deepEqual((server.documents.at(-1)?.display as Json), { name: { en: "Library", FR: "Bibliothèque" }, default_language: "FR" });
    await revisions.controls.publishNextDeclaration();
    await revisions.restore();
    const restored = server.documents.at(-1) as Json;
    assert.deepEqual(restored.display, { name: "Conformance selection fixture" });
    assert.ok(!requiredOf(restored).includes("next_revision_field"));
    assert.notEqual(restored.declaration_version, SELECTION_FIXTURE.revision);
    await revisions.restore();
    assert.equal(server.documents.at(-1), restored, "a second restore sends nothing");
  } finally {
    await server.close();
  }
});

test("broken twin: a refusal stops the case naming the control, and a kit with no document route has no revisions", async () => {
  const server = await product(422);
  try {
    const revisions = declarationRevisionsFromKit({ run: kitWith(server.origin, ROUTE) });
    await assert.rejects(async () => await revisions?.controls.setDeclarationLabel("x"), /declarationDocumentSubmit/u);
    assert.equal(declarationRevisionsFromKit({ run: kitWith(server.origin) }), undefined);
  } finally {
    await server.close();
  }
});

test("the selection fixture publishes its next revision with the removable field in the floor, and the boot content comes back after it", async () => {
  const server = await product();
  try {
    const revisions = declarationRevisionsFromKit({ run: kitWith(server.origin, ROUTE) });
    assert.ok(revisions?.selectionHooks.publishNextDeclaration);
    const next = await revisions.selectionHooks.publishNextDeclaration();
    assert.deepEqual(next, { required: [SELECTION_FIXTURE.floor, SELECTION_FIXTURE.removable] });
    const sent = server.documents[0] as Json;
    assert.equal(sent.declaration_version, SELECTION_FIXTURE.nextRevision);
    assert.deepEqual(requiredOf(sent), [SELECTION_FIXTURE.floor, SELECTION_FIXTURE.removable]);
    await revisions.restore();
    const restored = server.documents.at(-1) as Json;
    assert.deepEqual(requiredOf(restored), [SELECTION_FIXTURE.floor]);
    assert.notEqual(restored.declaration_version, SELECTION_FIXTURE.nextRevision);
  } finally {
    await server.close();
  }
});

test("the request-carried recipient terms are the kit's id with the declaration revision last sent (AS-45)", async () => {
  const server = await product();
  try {
    const base = kitWith(server.origin, ROUTE);
    const none = declarationRevisionsFromKit({ run: base });
    assert.equal(none?.selectionHooks.recipientAuthority, undefined, "a kit that names no terms id offers none");
    const run = { ...base, parameters: { ...base.parameters, recipientTerms: { id: "urn:test:terms", source: "product constant" } } } as unknown as KitRun;
    const revisions = declarationRevisionsFromKit({ run });
    const first = await revisions?.selectionHooks.recipientAuthority?.();
    assert.equal(first?.id, "urn:test:terms");
    await revisions?.selectionHooks.publishNextDeclaration?.();
    const sentVersion = server.documents.at(-1)?.declaration_version;
    assert.equal(typeof sentVersion, "string");
    assert.deepEqual(await revisions?.selectionHooks.recipientAuthority?.(), { id: "urn:test:terms", version: sentVersion });
    assert.notEqual(first?.version, sentVersion);
  } finally {
    await server.close();
  }
});
