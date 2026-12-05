// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { SourceDeclarationSubmission } from "../src/harness/adapter.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";

const baseDeclaration: SourceDeclarationSubmission = {
  declarationVersion: "v1",
  source: { kind: "connector", id: "https://source.example/connector" },
  streams: [
    {
      name: "items",
      fields: ["id"],
      schema: { type: "object", properties: { id: { type: "string" } } },
      primaryKey: ["id"],
    },
  ],
};
const baseStream =
  baseDeclaration.streams[0] ??
  (() => {
    throw new Error("missing base stream");
  })();

test("same declaration key refuses changes to parsed stream content", async () => {
  const adapter = new ReferenceTargetAdapter();
  assert.equal((await adapter.submitDeclaration(baseDeclaration)).accepted, true);
  const changed: SourceDeclarationSubmission = {
    ...baseDeclaration,
    streams: [
      {
        ...baseStream,
        schema: { type: "object", properties: { id: { type: "integer" } } },
      },
    ],
  };
  const result = await adapter.submitDeclaration(changed);
  assert.equal(result.accepted, false);
  assert.equal(result.errorCode, "declaration_equivocation");

  const presetAdapter = new ReferenceTargetAdapter();
  assert.equal((await presetAdapter.submitDeclaration(baseDeclaration)).accepted, true);
  const changedPreset: SourceDeclarationSubmission = {
    ...baseDeclaration,
    selectionPresets: [{ name: "default", streams: ["items"] }],
  };
  const presetResult = await presetAdapter.submitDeclaration(changedPreset);
  assert.equal(presetResult.accepted, false);
  assert.equal(presetResult.errorCode, "declaration_equivocation");
});

test("same declaration key refuses a change in source provenance", async () => {
  const adapter = new ReferenceTargetAdapter();
  const connector: SourceDeclarationSubmission = {
    ...baseDeclaration,
    source: { kind: "connector", id: "https://rs.example/pdpp/reference" },
  };
  const providerNative: SourceDeclarationSubmission = {
    ...connector,
    source: { kind: "provider_native", id: "https://rs.example/pdpp/reference" },
  };

  assert.equal((await adapter.submitDeclaration(connector)).accepted, true);
  const result = await adapter.submitDeclaration(providerNative);
  assert.equal(result.accepted, false);
  assert.equal(result.errorCode, "declaration_equivocation");
});

test("schema validation walks schema-valued keywords only", async () => {
  const adapter = new ReferenceTargetAdapter();
  const declaration: SourceDeclarationSubmission = {
    ...baseDeclaration,
    streams: [
      {
        ...baseStream,
        schema: {
          type: ["object", "null"],
          required: ["id"],
          properties: { id: { type: "string", examples: ["sample"], enum: ["a", "b"] } },
        },
      },
    ],
  };
  assert.equal((await adapter.submitDeclaration(declaration)).accepted, true);
});

test("schema validation still finds remote refs inside property schema maps", async () => {
  const result = await new ReferenceTargetAdapter().submitDeclaration({
    ...baseDeclaration,
    streams: [
      {
        ...baseStream,
        schema: { type: "object", properties: { id: { $ref: "https://schemas.example/id.json" } } },
      },
    ],
  });
  assert.equal(result.accepted, false);
});

test("selection rejects time ranges that wildcard into incapable streams", async () => {
  const result = await new ReferenceTargetAdapter().submitSelection({
    streams: [{ name: "*", fields: ["*"] }],
    timeRange: { since: "2026-01-01T00:00:00Z" },
  } as never);
  assert.equal(result.status, 400);
});

test("selection rejects empty stream and field selections", async () => {
  const adapter = new ReferenceTargetAdapter();
  const emptyStreams = await adapter.submitSelection({ streams: [] } as never);
  const emptyFields = await adapter.submitSelection({ streams: [{ name: "conversations", fields: [] }] } as never);
  assert.equal(emptyStreams.status, 400);
  assert.equal(emptyFields.status, 400);
});

test("URL hosted identity fetch does not follow redirects and is bounded", async () => {
  const adapter = new ReferenceTargetAdapter();
  const originalFetch = globalThis.fetch;
  let init: RequestInit | undefined;
  globalThis.fetch = ((_input: string | URL | Request, options?: RequestInit) => {
    init = options;
    return Promise.resolve(
      Response.json({ client_id: "http://localhost/client.json", redirect_uris: ["https://client.example/cb"] })
    );
  }) as typeof fetch;
  try {
    await adapter.offerUrlHostedClientIdentity({
      document: "{}",
      documentUrl: "http://localhost/client.json",
      redirectUri: "https://client.example/cb",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(init?.redirect, "manual");
  assert.ok(init?.signal, "fetch should have a time bound");

  globalThis.fetch = (() => Promise.resolve(new Response("x".repeat(65 * 1024)))) as typeof fetch;
  try {
    const oversized = await adapter.offerUrlHostedClientIdentity({
      document: "{}",
      documentUrl: "http://localhost/client.json",
      redirectUri: "https://client.example/cb",
    });
    assert.equal(oversized.accepted, false);
    assert.equal(oversized.documentFetched, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
