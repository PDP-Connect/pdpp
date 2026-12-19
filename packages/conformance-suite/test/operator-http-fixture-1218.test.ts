// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The HTTP facts and captures the contract-version, projection and time-window cases ask of `operatorHttpFixture`, made from a
// kit's routes: rows written to a disposable operator instance, an ordinary grant over it, and client list reads whose trailer
// section is kept.
//
// Protected risk: rules 7.10-1, 8.17-17, 8.17-21 and 8.L2247b end "not run, bind seed" on every kit run, because the suite built no
// operatorHttpFixture; or a browser origin that is the product's own is offered as a separate one.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { ResourceGrant } from "../src/harness/families/resources.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { kitOperatorHttpFixture } from "../src/harness/seed/operator-http-fixture.ts";
import type { FixtureRecordWrite, RecordOperatorFixture } from "../src/harness/record-operator-fixture.ts";

async function product() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    response.setHeader("content-type", "application/json");
    response.setHeader("trailer", "x-after");
    const limit = Number(url.searchParams.get("limit") ?? "10");
    const all = [{ id: "contract-2" }, { id: "contract-1" }];
    const rows = url.searchParams.get("cursor") ? all.slice(1) : all.slice(0, limit);
    const version = request.headers["pdpp-version"];
    if (version === "0.2") return void response.writeHead(400).end(JSON.stringify({ error: { code: "unsupported_version" } }));
    response.write(JSON.stringify({ object: "list", data: rows, ...(limit === 1 && !url.searchParams.get("cursor") && { next_cursor: "c1" }) }));
    response.addTrailers({ "x-after": "1" });
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }) };
}

const run = (origin: string, app?: string): KitRun =>
  ({ bases: { as: origin, rs: origin, ...(app && { app }) }, multiInstance: true, parameters: { operatorHttp: { browser: { credentialed: false, policyAllowsAnyOrigin: true } } }, secrets: {} }) as unknown as KitRun;

const open = async (): Promise<RecordOperatorFixture> => {
  const written: FixtureRecordWrite[] = [];
  return { instanceId: "conn_1", ownerToken: "t", stream: "operator_mutable", write: async (record) => (written.push(record), "accepted") };
};
const grant = async (): Promise<ResourceGrant> => ({ grantId: "g1", token: "tok", issuedGrant: { streams: [] } });

describe("operatorHttpFixture from a kit's routes", () => {
  it("gives the resource identifier, the browser origin, and the captures with their trailer sections", async () => {
    const live = await product();
    try {
      const make = kitOperatorHttpFixture({ run: run(live.origin, "http://localhost:3101"), queryBase: () => "/v1", open, grant });
      assert.ok(make);
      const fixture = await make();
      assert.equal(fixture?.resourceId, live.origin);
      assert.deepEqual(fixture?.browser, { origin: "http://localhost:3101", credentialed: false, policyAllowsAnyOrigin: true });
      assert.equal(fixture?.projection?.implicit.response.status, 200);
      assert.deepEqual(fixture?.projection?.explicit.response.trailers, [["x-after", "1"]]);
      assert.equal(fixture?.projection?.explicit.requestedVersion, "0.1");
      assert.equal(fixture?.oneContract?.unserved.response.status, 400);
      assert.equal(fixture?.oneContract?.original.query?.cursor, "c1");
      assert.equal(fixture?.recordListTimeWindow?.field, "event_at");
    } finally {
      await live.close();
    }
  });

  it("offers no browser when the app origin is the product's own or not loopback, and nothing when the kit has no resource base", async () => {
    const live = await product();
    try {
      assert.equal((await kitOperatorHttpFixture({ run: run(live.origin, live.origin), queryBase: () => "/v1", open, grant })?.())?.browser, undefined);
      assert.equal((await kitOperatorHttpFixture({ run: run(live.origin, "https://example.com"), queryBase: () => "/v1", open, grant })?.())?.browser, undefined);
      assert.equal(kitOperatorHttpFixture({ run: { ...run(live.origin), bases: {} }, queryBase: () => "/v1", open, grant }), undefined);
    } finally {
      await live.close();
    }
  });

  it("leaves a capture out when the producer does not accept the rows", async () => {
    const live = await product();
    try {
      const refusing = async (): Promise<RecordOperatorFixture> => ({ ...(await open()), write: async () => "rejected" });
      const fixture = await kitOperatorHttpFixture({ run: run(live.origin), queryBase: () => "/v1", open: refusing, grant })?.();
      assert.equal(fixture?.projection, undefined);
      assert.equal(fixture?.oneContract, undefined);
    } finally {
      await live.close();
    }
  });

  const withRevision = (origin: string): KitRun => {
    const base = run(origin);
    return { ...base, parameters: { operatorHttp: { ...base.parameters.operatorHttp, retainedRevision: { declaration_version: "operator-v1", streams: [] } } } } as unknown as KitRun;
  };
  const introspect = async () => ({ status: 200, body: { authorization_details: [{ type: "https://pdpp.dev/data-access", grant: { version: "0.1", streams: [] } }] } });

  it("captures a retained grant only from a revision the product says it admitted, read and introspected after it", async () => {
    const live = await product();
    try {
      const sent: Record<string, unknown>[] = [];
      const publish = async (document: Readonly<Record<string, unknown>>) => (sent.push({ ...document }), { accepted: true, body: { version: document.declaration_version, digest: "d" } });
      const made = await kitOperatorHttpFixture({ run: withRevision(live.origin), queryBase: () => "/v1", open, grant, publish, introspect })?.();
      assert.equal(sent.length, 1);
      assert.notEqual(sent[0]?.declaration_version, "operator-v1");
      assert.equal(made?.retainedGrant?.currentDeclarationRevision, sent[0]?.declaration_version);
      assert.equal(made?.retainedGrant?.read.response.status, 200);
      // Broken twin: a reply that names another version is not an admission of this one.
      const wrong = async () => ({ accepted: true, body: { version: "other", digest: "d" } });
      assert.equal((await kitOperatorHttpFixture({ run: withRevision(live.origin), queryBase: () => "/v1", open, grant, publish: wrong, introspect })?.())?.retainedGrant, undefined);
    } finally {
      await live.close();
    }
  });
});
