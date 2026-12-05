// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { VanaPsAdapter } from "../src/targets/vana-ps-adapter.ts";

function adapter() {
  return new VanaPsAdapter({
    baseUrl: "https://ps.example",
    capabilities: {
      blobs: false,
      incrementalSync: false,
      ownerTokens: false,
      refreshTokens: true,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: false,
      views: false,
    },
    clientId: "client",
    ownerBootstrapToken: "owner-bootstrap",
    redirectUri: "https://client.example/callback",
    roles: ["authorization-server"],
    sourceId: "https://source.example",
    streams: [],
    targetId: "test-vana",
    targetVersion: "1",
  });
}

it("preserves the OAuth error and status from a refresh refusal", async (t) => {
  const target = adapter();
  const fixture = target as unknown as {
    ownerToken: () => Promise<string | null>;
    stageApproval: () => Promise<{ handle: string; reviewRevision: string }>;
  };
  fixture.ownerToken = () => Promise.resolve("owner-token");
  fixture.stageApproval = () => Promise.resolve({ handle: "approval", reviewRevision: "revision" });
  let tokenExchanges = 0;
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.endsWith("/approve")) {
      return new Response(JSON.stringify({ redirect_uri: "https://client.example/callback?code=code" }), {
        status: 200,
      });
    }
    tokenExchanges += 1;
    return tokenExchanges === 1
      ? new Response(JSON.stringify({ access_token: "access", refresh_token: "refresh" }), { status: 200 })
      : new Response(JSON.stringify({ error: "wrong_error" }), { status: 400 });
  });

  const grant = await target.issueRefreshableGrant({ streams: [], accessMode: "continuous" });
  assert.ok(grant);
  assert.deepEqual(await grant.refresh(grant.refreshToken), { refused: true, status: 400, errorCode: "wrong_error" });
});

it("does not accept a non-string OAuth token value on a successful response", async (t) => {
  const target = adapter();
  const fixture = target as unknown as {
    ownerToken: () => Promise<string | null>;
    stageApproval: () => Promise<{ handle: string; reviewRevision: string }>;
  };
  fixture.ownerToken = () => Promise.resolve("owner-token");
  fixture.stageApproval = () => Promise.resolve({ handle: "approval", reviewRevision: "revision" });
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0]) =>
    String(input).endsWith("/approve")
      ? new Response(JSON.stringify({ redirect_uri: "https://client.example/callback?code=code" }), { status: 200 })
      : new Response(JSON.stringify({ access_token: 42, refresh_token: "refresh" }), { status: 200 })
  );

  assert.equal(await target.issueRefreshableGrant({ streams: [], accessMode: "continuous" }), null);
});
