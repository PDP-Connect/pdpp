// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The generic target hands the older record fixtures to the cases, built from the seed it just made. The seed sends a
// record to the product under the suite's own instance name; the store control later writes by the product's own handle.
// Protected risk: those two paths naming two records, so the sparse record's edit or an exact instant landed beside the
// seeded record (a second copy, or in another instance) and a case judged data the product served from neither.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { request } from "../src/harness/http.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";
import { OWNER_TOKEN, parametersFor, runFor, standIn, type StandIn } from "./fixtures/kit-stand-in.ts";

let before: string | undefined;
beforeEach(() => {
  before = process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
  process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = "suite";
});
afterEach(() => {
  if (before === undefined) delete process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
  else process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = before;
});

async function target(product: StandIn, multiInstance: boolean, extraRoutes?: KitRun["parameters"]["routes"]) {
  const base = runFor(product.origin, multiInstance);
  const parameters = parametersFor();
  const routes = { ...parameters.routes, instanceRegister: { method: "PUT", url: "{as}/instances/{instanceId}", as: "owner" as const }, ...extraRoutes };
  const adapter = new HttpTargetAdapter({
    targetId: "stand-in",
    targetVersion: "0",
    baseUrl: product.origin,
    queryBase: "/v1",
    roles: ["resource-server"],
    capabilities: { separatedDeployment: false, ownerTokens: false, selfExport: false, incrementalSync: false, views: false, singleUseGrants: false, refreshTokens: false, blobs: false },
    streams: [],
    ownerToken: OWNER_TOKEN,
    kit: { ...base, parameters: { ...parameters, routes } },
  });
  await adapter.setup();
  return adapter;
}

/** Every copy of one record the product holds, by the handle it holds it under. */
async function copiesOf(origin: string, stream: string, id: string, handles: readonly string[]) {
  const found: { handle: string; data: Record<string, unknown> }[] = [];
  for (const handle of handles) {
    // Core's list read names no instance; each row carries its own.
    const reply = await request(`${origin}/v1`, `${origin}/v1/streams/${stream}/records`, { token: OWNER_TOKEN });
    for (const row of (reply.json as { data: { id: string; instance_id: string; data: Record<string, unknown> }[] }).data ?? []) {
      if (row.id === id && row.instance_id === handle) found.push({ handle, data: row.data });
    }
  }
  return found;
}

const MINT: NonNullable<KitRun["parameters"]["routes"]>["ownerTokenMint"] = {
  method: "POST",
  url: "{as}/owner-token",
  as: "owner",
  body: { source_id: "{sourceAlias}", instance_id: "{instanceId?}" },
  returns: { token: "$.access_token" },
};

describe("owner reads after the credential minted for the seed expires", () => {
  it("refreshes the resource family before the next case reads", async (t) => {
    const realNow = Date.now;
    let elapsed = 0;
    t.mock.method(Date, "now", () => realNow() + elapsed);
    const product = await standIn();
    t.after(() => product.close());
    product.flags.readsNeedSourceToken = true;
    const adapter = await target(product, false, { ownerTokenMint: MINT });
    t.after(() => adapter.teardown());
    const family = adapter.families?.resources;
    assert.ok(family);
    assert.equal(family.ownerToken, "source:all");

    elapsed = 16 * 60 * 1000;
    product.flags.sourceReadToken = "source:renewed";
    await family.beforeCase?.();
    const reply = await request(family.queryBase, `${family.queryBase}/streams/notes/records`, {
      token: family.ownerToken as string,
    });
    assert.equal(reply.status, 200);
    assert.equal(family.ownerToken, "source:renewed");
  });

  it("builds a later legacy fixture with the current credential", async (t) => {
    const realNow = Date.now;
    let elapsed = 0;
    t.mock.method(Date, "now", () => realNow() + elapsed);
    const product = await standIn();
    t.after(() => product.close());
    product.flags.readsNeedSourceToken = true;
    const adapter = await target(product, false, { ownerTokenMint: MINT });
    t.after(() => adapter.teardown());
    assert.equal((await adapter.singleInstanceOwnerReadFixture())?.token, "source:all");

    elapsed = 16 * 60 * 1000;
    product.flags.sourceReadToken = "source:renewed";
    assert.equal((await adapter.singleInstanceOwnerReadFixture())?.token, "source:renewed");
  });
  it("reads a staged field's schema with the current credential", async (t) => {
    const realNow = Date.now;
    let elapsed = 0;
    t.mock.method(Date, "now", () => realNow() + elapsed);
    const product = await standIn();
    t.after(() => product.close());
    product.flags.readsNeedSourceToken = true;
    const adapter = await target(product, false, { ownerTokenMint: MINT });
    t.after(() => adapter.teardown());
    const fixture = await adapter.fieldRefusalFixture();
    assert.ok(fixture);

    elapsed = 16 * 60 * 1000;
    product.flags.sourceReadToken = "source:renewed";
    assert.equal((await fixture.stageSchema(false))?.includes(fixture.deniedFields[0]), false);
  });
});

describe("the generic target's record fixtures, seeded by name and written by handle", () => {
  it("the sparse record's edit lands on the record the seed wrote, once, in its own instance", async () => {
    const product = await standIn();
    product.flags.multi = true;
    try {
      const adapter = await target(product, true);
      try {
        const fixture = await adapter.sparseProjectionFixture();
        assert.ok(fixture, "the target answers the member from its seed");
        const edit = await fixture.sync?.write("title");
        assert.equal(edit?.before, "Delta");
        assert.equal(edit?.after, "Delta-edit-1");
        const copies = await copiesOf(product.origin, "notes", "n4", ["cin_a", "cin_b"]);
        assert.deepEqual(copies.map(({ handle, data }) => [handle, data.title]), [["cin_a", "Delta-edit-1"]]);
      } finally {
        await adapter.teardown();
      }
    } finally {
      await product.close();
    }
  });

  it("each exact instant lands once, in the instance its slot names", async () => {
    const product = await standIn();
    product.flags.multi = true;
    try {
      const adapter = await target(product, true);
      try {
        const fixture = await adapter.exactInstantListFixture([
          { instance: 0, id: "i-0", event_at: "2026-01-01T00:00:00Z" },
          { instance: 1, id: "i-1", event_at: "2026-01-01T00:00:01Z" },
        ]);
        assert.ok(fixture, "the target answers the member from its seed");
        const zero = await copiesOf(product.origin, "legacy_instants", "i-0", ["cin_a", "cin_b"]);
        const one = await copiesOf(product.origin, "legacy_instants", "i-1", ["cin_a", "cin_b"]);
        assert.equal(zero.length, 1);
        assert.equal(one.length, 1);
        assert.notEqual(zero[0]?.handle, one[0]?.handle, "the two slots are two instances");
      } finally {
        await adapter.teardown();
      }
    } finally {
      await product.close();
    }
  });

  it("a product that keeps one instance answers the members it can and leaves the two-instance ones out", async () => {
    const product = await standIn();
    try {
      const adapter = await target(product, false);
      try {
        assert.ok(await adapter.singleInstanceOwnerReadFixture());
        assert.equal(await adapter.exactInstantListFixture([{ instance: 0, id: "i-0", event_at: "2026-01-01T00:00:00Z" }]), null);
      } finally {
        await adapter.teardown();
      }
    } finally {
      await product.close();
    }
  });

  it("no kit, no fixtures: the members answer null, which is today's not-run reason", async () => {
    const adapter = new HttpTargetAdapter({
      targetId: "no-kit",
      targetVersion: "0",
      baseUrl: "http://127.0.0.1:1",
      roles: ["resource-server"],
      capabilities: { separatedDeployment: false, ownerTokens: false, selfExport: false, incrementalSync: false, views: false, singleUseGrants: false, refreshTokens: false, blobs: false },
      streams: [],
    });
    assert.equal(await adapter.sparseProjectionFixture(), null);
    assert.equal(await adapter.blobFixture(), null);
  });
});

describe("selection capabilities from the kit's declaration acceptance", () => {
  const adapterFor = (scope?: "public" | "owner") => {
    const base = runFor("http://127.0.0.1:1", false);
    const parameters = parametersFor();
    return new HttpTargetAdapter({
      targetId: "stand-in", targetVersion: "0", baseUrl: "http://127.0.0.1:1", roles: ["authorization-server"],
      capabilities: { separatedDeployment: false, ownerTokens: false, selfExport: false, incrementalSync: false, views: false, singleUseGrants: false, refreshTokens: false, blobs: false },
      streams: [],
      kit: { ...base, parameters: { ...parameters, ...(scope && { declarationAcceptance: { scope, source: "kit" } }) } },
    });
  };
  it("public acceptance establishes public selection capabilities; owner or unstated does not", () => {
    assert.equal(adapterFor("public").selectionCapabilitiesArePublic, true);
    assert.equal(adapterFor("owner").selectionCapabilitiesArePublic, undefined);
    assert.equal(adapterFor().selectionCapabilitiesArePublic, undefined);
  });
});
