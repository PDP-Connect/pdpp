// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: RS-16 (resource discovery names the configured issuer) and AS-33 (issuer metadata) stop Not run on a
// co-located product, because the target names no configured issuer though the kit's `addresses.authorizationServer` does.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

function adapter(kit: boolean) {
  const made = new HttpTargetAdapter({
    targetId: "stand-in",
    targetVersion: "0",
    baseUrl: "http://127.0.0.1:1",
    queryBase: "/v1",
    roles: ["resource-server"],
    capabilities: { separatedDeployment: false, ownerTokens: true, selfExport: false, incrementalSync: true, views: false, singleUseGrants: false, refreshTokens: false, blobs: false },
    streams: [],
    ...(kit && { kit: { ...runFor("http://127.0.0.1:1"), bases: { as: "http://127.0.0.1:1/pdpp/v1/", rs: "http://127.0.0.1:1" } } as never }),
  });
  return made;
}

describe("the issuer the kit names", () => {
  it("is the configured issuer inventory and the issuer whose metadata is read", () => {
    assert.deepEqual(adapter(true).expectedAuthorizationServers, ["http://127.0.0.1:1/pdpp/v1"]);
    assert.equal(adapter(true).advertisedIssuer, "http://127.0.0.1:1/pdpp/v1");
  });

  it("is nothing without a kit", () => {
    assert.equal(adapter(false).expectedAuthorizationServers, null);
    assert.equal(adapter(false).advertisedIssuer, undefined);
  });
});
