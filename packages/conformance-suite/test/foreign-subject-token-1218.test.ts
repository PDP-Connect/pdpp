// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: RS-12 stays Not run on a product that serves one owner per server, though the run can start a second
// server whose owner token this server never issued.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";

function adapter(resources: Record<string, unknown> | undefined, foreign?: string) {
  const made = new HttpTargetAdapter({
    targetId: "stand-in",
    targetVersion: "0",
    baseUrl: "http://127.0.0.1:1",
    queryBase: "/v1",
    roles: ["resource-server"],
    capabilities: { separatedDeployment: false, ownerTokens: true, selfExport: false, incrementalSync: true, views: false, singleUseGrants: false, refreshTokens: false, blobs: false },
    streams: [],
    ...(foreign && { foreignSubjectOwnerToken: foreign }),
  });
  if (resources) made.families = { resources } as never;
  return made;
}

describe("the foreign subject's owner token", () => {
  it("is the second owner's server's token, and that server is stopped once the token is read", async () => {
    let stopped = 0;
    let opened = 0;
    const made = adapter({
      ownerSubjects: "single",
      openOtherOwnerServer: async () => {
        opened += 1;
        return { queryBase: "x", ownerToken: "second-owner", stream: "s", close: async () => void (stopped += 1) };
      },
    });
    assert.equal(await made.foreignSubjectOwnerToken(), "second-owner");
    assert.equal(await made.foreignSubjectOwnerToken(), "second-owner");
    assert.deepEqual({ opened, stopped }, { opened: 1, stopped: 1 });
  });

  it("is the config's when it names one, and nothing for a product that serves several owners per server", async () => {
    assert.equal(await adapter(undefined, "configured").foreignSubjectOwnerToken(), "configured");
    assert.equal(await adapter({ openOtherOwnerServer: async () => assert.fail("opened") }).foreignSubjectOwnerToken(), null);
  });
});
