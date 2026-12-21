// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { bindRetainedSelectionRead } from "../src/harness/seed/retained-selection-read.ts";
import { SELECTION_FIXTURE as F } from "../src/harness/selection-fixture.ts";
import { retainedPresetName, retainedViewName } from "../src/tests/retained-selection-names.ts";

test("a kit uses the declaration the product holds now and refuses a changed or unreadable one", async (t) => {
  const held = {
    source: { id: F.source },
    declaration_version: "opaque-product-revision-9",
    streams: [{
      name: F.stream,
      schema: { properties: { [F.floor]: { type: "string" }, [F.minimum]: { type: "string" } } },
      views: [{ id: "read-only-view", fields: [F.minimum] }],
    }],
    selection_presets: [{ id: "read-only-preset", streams: [{ name: F.stream, fields: [F.minimum] }] }],
  };
  let current: unknown = held;
  const server = createServer((incoming, outgoing) => {
    if (incoming.url !== "/connectors/fixture") {
      outgoing.writeHead(404).end();
      return;
    }
    outgoing.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ source_declaration: current }));
  });
  const address = await listenLoopback(server);
  t.after(async () => closeLoopback(server));
  const origin = `http://127.0.0.1:${address.port}`;
  const run = {
    bases: { as: origin }, secrets: {},
    parameters: { routes: { declarationRead: {
      as: "none", method: "GET", url: "{as}/connectors/{sourceAlias}",
      returns: { artifact: "$.source_declaration" },
    } } },
  } as unknown as KitRun;
  const bind = () => bindRetainedSelectionRead({ run, sourceId: F.source, sourceAlias: "fixture", session: async () => undefined });
  const readSelection = await bind();
  assert.ok(readSelection);
  let legacyReads = 0;
  const family = { declarations: {
    admit: async () => "accepted" as const,
    readSelection,
    read: async () => { legacyReads++; return { ...held, declaration_version: F.revision }; },
  } };
  assert.equal(await retainedPresetName(family), "read-only-preset");
  assert.equal(await retainedViewName(family, F.stream, [F.minimum]), "read-only-view");
  for (const invalid of [
    { ...held, selection_presets: [] },
    { ...held, source: { id: "https://other.invalid/source" } },
    undefined,
  ]) {
    current = invalid;
    assert.equal(await readSelection(), null);
    await assert.rejects(retainedPresetName(family));
  }
  assert.equal(legacyReads, 0);
  // A declaration that becomes readable only after setup, and a later revision, are both what the product holds.
  const late = await bind();
  current = held;
  assert.deepEqual(await late?.(), held);
  current = { ...held, declaration_version: "another-revision", selection_presets: [{ id: "later-preset", streams: [{ name: F.stream, fields: [F.minimum] }] }] };
  assert.equal(await retainedPresetName(family), "later-preset");
});
