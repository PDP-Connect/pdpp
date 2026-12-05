// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";

const TOKEN_RESPONSE_ERROR = /token response/u;

it("does not return a grant when the token endpoint refuses the code", async () => {
  const peer = await startResourceStandIn();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname.endsWith("/token") && (init?.method ?? "GET") === "POST") {
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      return await originalFetch(input, init);
    };
    await assert.rejects(
      peer.grant([{ name: "notes", fields: ["id"], instanceIds: [peer.fixture.cast.instances.first] }]),
      TOKEN_RESPONSE_ERROR
    );
  } finally {
    globalThis.fetch = originalFetch;
    await peer.close();
  }
});

it("forwards an unknown bearer on DELETE to the peer instead of reporting insufficient scope", async () => {
  const peer = await startResourceStandIn();
  try {
    const { streams, records, instances } = peer.fixture.cast;
    const response = await fetch(
      `${peer.queryBase}/streams/${streams.primary}/records/${records.shared}?instance_id=${encodeURIComponent(instances.first)}`,
      { method: "DELETE", headers: { Authorization: "Bearer definitely-invalid", "PDPP-Version": "0.1" } }
    );
    // This peer rejects unsupported DELETE before bearer validation.
    assert.equal(response.status, 404);
  } finally {
    await peer.close();
  }
});
