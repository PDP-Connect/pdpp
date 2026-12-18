// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { advertisedIssuerOf } from "../src/tests/authorization-server.ts";

const adapter = (parts: { authorizationServerUrl?: string; advertisedIssuer?: string; metadataUrl?: string }) =>
  ({
    ...(parts.authorizationServerUrl && { authorizationServerUrl: parts.authorizationServerUrl }),
    ...(parts.advertisedIssuer && { advertisedIssuer: parts.advertisedIssuer }),
    ...(parts.metadataUrl && { families: { authorization: { metadataUrl: parts.metadataUrl } } }),
  }) as unknown as TargetAdapter;

describe("the issuer the advertisement cases read", () => {
  it("is the adapter's own authorization server URL when it has one", () =>
    assert.equal(advertisedIssuerOf(adapter({ authorizationServerUrl: "https://as.example/pdpp/v1", metadataUrl: "https://x.example/.well-known/oauth-authorization-server" })), "https://as.example/pdpp/v1"));

  it("is the issuer a kit's metadata address belongs to when the adapter names no authorization server", () =>
    assert.equal(advertisedIssuerOf(adapter({ metadataUrl: "https://127.0.0.1:1/pdpp/v1/.well-known/oauth-authorization-server" })), "https://127.0.0.1:1/pdpp/v1"));

  it("is the issuer a co-located kit names when no authorization family was built for the run", () =>
    assert.equal(advertisedIssuerOf(adapter({ advertisedIssuer: "http://127.0.0.1:9" })), "http://127.0.0.1:9"));

  it("is nothing when neither is known", () => assert.equal(advertisedIssuerOf(adapter({})), undefined));
});
