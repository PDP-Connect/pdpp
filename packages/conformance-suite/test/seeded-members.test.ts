// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The facts the suite knows from its own seed, handed to the cases as target members: the views its declaration
// publishes, one preset of its selection source, and one resource of the seeded primary stream.
//
// Protected risk: a case stops "not run" for a fixture the suite itself wrote. A member that names a view, preset or
// resource the product was never given would credit or fail a product for a request the suite invented.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";

const CAPABILITIES = { separatedDeployment: false, ownerTokens: false, selfExport: false, incrementalSync: false, views: true, singleUseGrants: false, refreshTokens: false, blobs: false };

function adapter() {
  return new HttpTargetAdapter({ targetId: "t", targetVersion: "1", baseUrl: "http://127.0.0.1:9", roles: ["authorization-server"], capabilities: CAPABILITIES, streams: [] });
}

const seeded = {
  declaration: { streams: [{ name: "notes", views: [{ id: "title", fields: ["id", "title"] }] }, { name: "tags" }] },
  fixture: { cast: { streams: { primary: "notes" }, records: { shared: "n1" } }, streams: [{ name: "notes", fields: ["id", "title", "created_at"] }] },
};

describe("the members the suite's own seed gives a target", () => {
  it("names the views its declaration published, each with its stream, and none before it seeded", async () => {
    const target = adapter();
    assert.deepEqual(await target.declaredViews(), []);
    Object.assign(target, { seededDeclared: seeded });
    assert.deepEqual(await target.declaredViews(), [{ stream: "notes", view: "title", fields: ["id", "title"] }]);
  });

  it("names one resource of the primary stream by its key, only where the kit can stage an approval", () => {
    const without = adapter();
    Object.assign(without, { seededDeclared: seeded });
    (without as unknown as { offerSeededMembers(): void }).offerSeededMembers();
    assert.equal(without.resourceSelection, undefined);

    const staging = adapter();
    Object.assign(staging, { seededDeclared: seeded, members: { stageApproval: () => undefined } });
    (staging as unknown as { offerSeededMembers(): void }).offerSeededMembers();
    assert.deepEqual(staging.resourceSelection, { stream: "notes", fields: ["id", "title"], resource: "n1" });
  });

  it("names a preset of its selection source only where the kit sends selection requests", () => {
    const without = adapter();
    (without as unknown as { offerSeededMembers(): void }).offerSeededMembers();
    assert.equal(without.selectionPresetForControl, undefined);

    const selecting = adapter();
    Object.assign(selecting, { members: { submitSelection: () => undefined } });
    (selecting as unknown as { offerSeededMembers(): void }).offerSeededMembers();
    assert.equal(selecting.selectionPresetForControl, "basic");
  });
});
