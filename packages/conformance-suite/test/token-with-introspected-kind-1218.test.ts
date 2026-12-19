// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: RS-4 stays Not run on a product whose launcher can change a stored token kind, because the target
// offers no token of an unrecognized kind.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";

function adapter() {
  return new HttpTargetAdapter({
    targetId: "stand-in",
    targetVersion: "0",
    baseUrl: "http://127.0.0.1:1",
    queryBase: "/v1",
    roles: ["resource-server"],
    capabilities: { separatedDeployment: false, ownerTokens: true, selfExport: false, incrementalSync: true, views: false, singleUseGrants: false, refreshTokens: false, blobs: false },
    streams: [],
  });
}

describe("the token of an unrecognized kind", () => {
  it("is offered only where the launcher changes a stored kind, and is the grant's own token after that change", async () => {
    const made = adapter();
    assert.equal((made as { tokenWithIntrospectedKind?: unknown }).tokenWithIntrospectedKind, undefined);
    const calls: unknown[][] = [];
    const inner = made as unknown as { storedKindFault: unknown; issueGrant: unknown };
    inner.storedKindFault = async (...args: unknown[]) => void calls.push(args);
    inner.issueGrant = async () => ({ accessToken: "tok", grantId: "grt_1" });
    const probe = await (made as { tokenWithIntrospectedKind?: (kind: string, request: never) => Promise<{ accessToken: string; isolatedControl?: string } | null> }).tokenWithIntrospectedKind?.("pdpp-conformance-unknown-kind", { streams: [] } as never);
    assert.equal(probe?.accessToken, "tok");
    assert.match(probe?.isolatedControl ?? "", /stored kind/u);
    assert.deepEqual(calls, [["kind-unknown", "grt_1"]]);
  });
});
