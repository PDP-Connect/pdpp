// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The authorization family the suite builds from a kit's parameters offers the clients the kit registered in each
// requester identity state, a second client, hosted client ids and the owner's eligibility through the kit's owner
// routes; and the second instance's declaration is sent the way the first one's was.
//
// Protected risk: a case that needs one of these stops "not run" naming a member the kit's parameters already gave, so
// rules a product earned stay unreproduced; or the suite answers a state it cannot make.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

import { authorizationFamilyFromKit } from "../src/harness/families/authorization-from-kit.ts";
import { eligibilityFromKit, identityClientMember } from "../src/harness/families/authorization-kit-members.ts";
import { ownerInstanceControl } from "../src/harness/families/flip-res-owner-instance.ts";
import { declareSelectionSource } from "../src/harness/families/flip-auth-privacy.ts";
import { otherSectorRedirect } from "../src/harness/families/flip-hosted-clients.ts";
import type { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitIdentityClient, KitRun } from "../src/harness/kit/kit-config.ts";
import { parametersFor } from "./fixtures/kit-stand-in.ts";

const main = { id: "main-client", redirectUri: "http://127.0.0.1:9/callback" };
const declared: readonly KitIdentityClient[] = [
  { clientId: "named", sources: ["registration"], trusted: false, names: { registration: "Registered Requester" } },
  { clientId: "approved", sources: ["registration"], trusted: true, names: { registration: "Registered Requester" }, redirectUri: "https://app.example/cb" },
];

test("the client in each identity state is the one the kit declared, and a state it declared none for answers null", async () => {
  const ask = identityClientMember(declared, main);
  assert.deepEqual(await ask({ sources: [], trusted: false }), { id: "main-client", names: {}, redirectUri: main.redirectUri });
  assert.deepEqual(await ask({ sources: ["registration"], trusted: false }), {
    id: "named", names: { registration: "Registered Requester" }, redirectUri: main.redirectUri,
  });
  // A registered requester returns to the suite's own listener, not the address the product registered it at.
  assert.equal((await ask({ sources: ["registration"], trusted: true }))?.redirectUri, main.redirectUri);
  assert.equal(await ask({ sources: ["binding", "statement"], trusted: false }), null);
  assert.equal(await identityClientMember(undefined, main)({ sources: ["registration"], trusted: true }), null);
});

function journeyStub() {
  return {
    authorizationEndpoint: () => "http://127.0.0.1:1/authorize",
    client: () => main,
    signedInOwner: () => Promise.resolve(undefined),
  } as unknown as AuthorizationJourney;
}

test("the family offers the members the parameters and the run gave, and leaves out the rest", () => {
  const run = { bases: {}, multiInstance: false, parameters: { ...parametersFor(), identityClients: declared }, secrets: {} } as unknown as KitRun;
  const other = { id: "https://docs.example/second", redirectUri: "http://localhost:9/callback" };
  const hosted = { valid: { ...main, id: "v" }, invalid: { ...main, id: "i" }, policyDenied: { ...main, id: "p" } };
  const family = authorizationFamilyFromKit({ journey: journeyStub(), metadataUrl: "http://127.0.0.1:1/m", run, otherClient: other, hostedClients: hosted });
  assert.equal(family.otherClient, other);
  assert.equal(family.hostedClients, hosted);
  assert.equal(typeof family.controls?.identityClient, "function");
  assert.equal(family.controls?.setEligibility, undefined, "no eligibility without the kit's routes");
  const bare = authorizationFamilyFromKit({ journey: journeyStub(), metadataUrl: "http://127.0.0.1:1/m" });
  assert.equal(bare.otherClient, undefined);
  assert.equal(bare.hostedClients, undefined);
  assert.equal(bare.controls?.identityClient, undefined);
});

test("the second client's redirect is the suite's listener under another host name, so it sits in another sector", () => {
  assert.equal(otherSectorRedirect("http://127.0.0.1:4455/callback"), "http://localhost:4455/callback");
});

/** A product that retires a removed connection's handle for good. */
async function product() {
  const retired = new Set<string>();
  const held = new Set<string>();
  const records: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", "http://x");
      const handle = decodeURIComponent(url.pathname.split("/").at(-1) ?? "");
      if (request.method === "PUT") {
        if (retired.has(handle)) return void response.writeHead(409).end();
        held.add(handle);
        return void response.writeHead(201).end("{}");
      }
      if (request.method === "DELETE") {
        retired.add(handle);
        held.delete(handle);
        return void response.writeHead(204).end();
      }
      if (request.method === "POST") records.push(`${url.searchParams.get("instance")}:${Buffer.concat(chunks).length > 0}`);
      response.writeHead(200).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { held, records, retired, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); return new Promise<void>((resolve) => server.close(() => resolve())); } };
}

test("eligibility is the owner's connection: removed for no-instance, registered again under a new handle and seeded for eligible", async (t) => {
  const p = await product();
  t.after(p.close);
  const run = {
    bases: { as: p.origin, rs: p.origin },
    multiInstance: true,
    parameters: {
      ...parametersFor(),
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER}" } },
      sourceAliases: { "https://pdpp-conformance.invalid/source/selection": "https://pdpp-conformance.invalid/source/selection" },
      connectionAliases: { "https://pdpp-conformance.invalid/source/selection": "selection:owner" },
      passive: { instanceIdPrefix: "conn_" },
      instanceRemoval: "retires-handle",
      routes: {
        instanceRegister: { method: "PUT", url: "{rs}/connections/{instanceId}", as: "owner", body: { source_id: "{sourceAlias}" } },
        instanceDisconnect: { method: "DELETE", url: "{rs}/connections/{instanceId}", as: "owner" },
        ingest: { method: "POST", url: "{rs}/ingest?stream={stream}&instance={instance}", as: "owner", body: { records: "{records}" } },
      },
    },
    secrets: { OWNER: "owner-token" },
  } as unknown as KitRun;
  const eligibility = eligibilityFromKit({ run });
  assert.ok(eligibility);
  const { setEligibility, setSecondInstance } = eligibility.controls;

  await setEligibility("eligible");
  assert.equal(p.held.size, 0, "the seeded connection is already there: nothing is called");

  await setEligibility("no-instance");
  assert.deepEqual([...p.retired], ["selection:owner"]);

  await setEligibility("eligible");
  assert.equal(p.held.size, 1);
  const [fresh] = [...p.held];
  assert.match(fresh ?? "", /^conn_[0-9a-f-]{36}$/u, "a retired handle is never registered again");
  assert.ok(p.records.length > 0 && p.records.every((row) => row.startsWith(`${fresh}:`)), "the cast's records are written into the new connection");

  const listed = await setSecondInstance();
  assert.equal(p.held.size, 2);
  assert.deepEqual([...(listed ?? [])].sort(), [...p.held].sort(), "the owner's two connections are listed for the owner to pick together");
  await eligibility.controls.dropSecondInstance?.();
  assert.deepEqual([...p.held], [fresh], "the second connection is ended on its own, leaving the owner's one connection");
  await setSecondInstance();
  assert.equal(p.held.size, 2);
  await eligibility.restore();
  assert.deepEqual([...p.held], [fresh], "a second connection a case registered is removed before the next case");

  await assert.rejects(() => setEligibility("temporal-capability"), /temporal-capability/u);
});

test("a kit without a removal route has no eligibility control", () => {
  const run = { bases: {}, multiInstance: true, parameters: { ...parametersFor(), routes: {} }, secrets: {} } as unknown as KitRun;
  assert.equal(eligibilityFromKit({ run }), undefined);
});

test("the second instance's declaration goes the way the seed's went: as the document when the kit has that route", async (t) => {
  const seen: { path: string; body: unknown }[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      seen.push({ path: request.url ?? "", body });
      // This product admits a declaration only as the whole document, with its presets.
      response.writeHead("selection_presets" in body ? 201 : 422).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise<void>((resolve) => server.close(() => resolve())); });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const kit = (routes: NonNullable<KitRun["parameters"]["routes"]>) =>
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    ({ bases: { rs: origin }, multiInstance: false, parameters: { ...parametersFor(), identities: { operator: { credential: "${OP}" } }, routes }, secrets: { OP: "operator" } }) as unknown as KitRun;
  const thin = { method: "POST", url: "{rs}/d", as: "operator", body: { source: "{sourceAlias}" } } as const;
  const document = { method: "POST", url: "{rs}/d", as: "operator", body: "{document}" } as const;
  assert.equal((await declareSelectionSource(kit({ declarationSubmit: thin }))).accepted, false, "by descriptors alone the product refuses");
  const sent = await declareSelectionSource(kit({ declarationSubmit: thin, declarationDocumentSubmit: document }));
  assert.equal(sent.accepted, true);
  assert.equal(sent.status, 201);
});

test("a connection ending that can only be put back under its own handle is not offered for a product that retires removed handles", () => {
  const route = { method: "POST", url: "{rs}/x/{instanceId}", as: "owner" } as const;
  const routes = { instanceDisconnect: route, instanceRegister: route, ingest: route };
  const kit = (instanceRemoval?: "restorable" | "retires-handle") =>
    ({ bases: {}, multiInstance: true, parameters: { ...parametersFor(), routes, ...(instanceRemoval && { instanceRemoval }) }, secrets: {} }) as unknown as KitRun;
  const options = { originals: new Map(), sourceAlias: "a", sourceId: "b" };
  assert.ok(ownerInstanceControl({ ...options, run: kit() }));
  assert.equal(ownerInstanceControl({ ...options, run: kit("retires-handle") }), undefined);
});

test("a product that retires removed handles is offered the connection ending when the run can restore the whole store: copy before, restore after", async () => {
  const server = createServer((_request, response) => response.writeHead(204).end());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const route = { method: "DELETE", url: "{rs}/x/{instanceId}", as: "none" } as const;
    const routes = { instanceDisconnect: route, instanceRegister: route, ingest: route };
    const kit = { bases: { rs: origin }, multiInstance: true, parameters: { ...parametersFor(), routes, instanceRemoval: "retires-handle" }, secrets: {} } as unknown as KitRun;
    const calls: string[] = [];
    const wholeStore = { capture: async () => { calls.push("capture"); return "copy-1"; }, restore: async (handle: string) => void calls.push(`restore ${handle}`) };
    const control = ownerInstanceControl({ originals: new Map(), run: kit, sourceAlias: "a", sourceId: "b", wholeStore: () => wholeStore });
    assert.ok(control);
    await control.disconnectOwnerInstance("i1");
    await control.disconnectOwnerInstance("i2");
    await control.restore();
    await control.restore();
    assert.deepEqual(calls, ["capture", "restore copy-1"]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("a connection ending whose answer is lost is still owed: the product may have ended the connection", async () => {
  const server = createServer((request) => request.socket.destroy());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const route = { method: "DELETE", url: "{rs}/x/{instanceId}", as: "none" } as const;
    const routes = { instanceDisconnect: route, instanceRegister: route, ingest: route };
    const kit = { bases: { rs: origin }, multiInstance: true, parameters: { ...parametersFor(), routes }, secrets: {} } as unknown as KitRun;
    const control = ownerInstanceControl({ originals: new Map(), run: kit, sourceAlias: "a", sourceId: "b" });
    assert.ok(control);
    assert.equal(control.owed(), undefined);
    await assert.rejects(control.disconnectOwnerInstance("i1"));
    assert.ok(control.owed());
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
