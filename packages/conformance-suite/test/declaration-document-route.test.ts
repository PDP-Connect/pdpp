// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `declarationDocumentSubmit` (contract section 4.4) sends the exact declaration document a case wrote, unknown members
// included, as the whole body. The kit cannot rebuild it: a body other than `{document}` is refused before anything is sent.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { kitTargetMembers } from "../src/harness/kit-target-members.ts";
import { validateKit } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const DOCUMENT = { protocol_version: "0.1.0", source: { kind: "connector", id: "https://fixture.invalid/source" }, streams: [{ name: "notes", semantics: "sometimes" }], x_unknown_member: { kept: true } };

async function capture(): Promise<{ origin: string; bodies: string[]; close: () => Promise<void> }> {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => {
      bodies.push(text);
      response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "invalid_declaration" }));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, bodies, close: () => new Promise((done) => server.close(() => done())) };
}

const kitWith = (origin: string, route?: Record<string, unknown>) => {
  const run = runFor(origin);
  return { ...run, parameters: { ...run.parameters, routes: { ...run.parameters.routes, ...(route && { declarationDocumentSubmit: route }) } } } as typeof run;
};

test("the product receives the exact document, unknown members included, and its own answer comes back", async () => {
  const server = await capture();
  try {
    const run = kitWith(server.origin, { method: "POST", url: "{as}/declarations", as: "owner", body: "{document}" });
    validateKit(run);
    const submit = kitTargetMembers({ run }).submitDeclarationDocument;
    assert.ok(submit, "the member is built from the route");
    const outcome = await submit(DOCUMENT);
    assert.deepEqual(JSON.parse(server.bodies[0] ?? ""), DOCUMENT);
    assert.equal(outcome?.accepted, false);
    assert.equal(outcome?.errorCode, "invalid_declaration");
  } finally {
    await server.close();
  }
});

test("broken twin: a route whose body rebuilds the document is refused before anything is sent", () => {
  const run = kitWith("http://127.0.0.1:9", { method: "POST", url: "{as}/declarations", as: "owner", body: { declaration: "{document}" } });
  assert.throws(() => validateKit(run), /must send exactly \{document\} as its body/u);
});

test("no input: a kit with no such route has no member, so the cases keep their missing-member reason", () => {
  assert.equal(kitTargetMembers({ run: kitWith("http://127.0.0.1:9") }).submitDeclarationDocument, undefined);
});
