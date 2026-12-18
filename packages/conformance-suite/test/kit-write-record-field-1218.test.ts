// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A kit target offers the record-field write the owner-sync eligibility cases need (RS-7). Without a seeded store it
// says it cannot write, so the cases end not-run naming the control, never a false pass.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";

test("a target with no kit offers writeRecordField and answers false", async () => {
  const adapter = new HttpTargetAdapter({
    targetId: "t",
    targetVersion: "0",
    baseUrl: "https://ps.example",
    roles: ["resource-server"],
    capabilities: { separatedDeployment: false, ownerTokens: true, selfExport: false, incrementalSync: true, views: false, singleUseGrants: false, refreshTokens: false, blobs: false },
    streams: [],
  } as ConstructorParameters<typeof HttpTargetAdapter>[0]);
  assert.equal(typeof adapter.writeRecordField, "function");
  assert.equal(await adapter.writeRecordField?.("notes", "n1", "title", "x"), false);
});
