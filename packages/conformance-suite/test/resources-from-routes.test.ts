// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The declaration, withdraw and view-change controls the suite builds from a product's routes. The product here is a
// stand-in resource server behind a small route driver; the driver can acknowledge a route and change nothing. Every verdict is
// read through Core from the stand-in, never from a route's reply.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { declarationControlsFromRoutes, revisedDeclaration, type SentDeclaration } from "../src/harness/families/resources-from-routes.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { RevisionFault } from "../src/harness/standins/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { DECLARATION_REVISION_CASE } from "../src/tests/resource-family-declaration-revision.ts";
import { OWNER_QUERY_CASES } from "../src/tests/resource-family-owner-query.ts";
import { expansionBeforeDeclaration } from "../src/tests/resource-family-access.ts";

type Stand = Awaited<ReturnType<typeof startResourceStandIn>>;
type Driver = "applies" | "acknowledges-only" | "refuses";

/** The product's routes: the driver applies a change to the stand-in, or says yes and does nothing, or refuses. */
async function driveRoutes(peer: Stand, driver: Driver) {
  const primary = peer.fixture.cast.streams.primary;
  const current = { field: "created_at", version: "1" };
  let withdrawn = false;
  const sent: string[] = [];
  const server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", async () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>;
      sent.push(incoming.url ?? "");
      const answer = (status: number) => response.writeHead(status, { "content-type": "application/json" }).end("{}");
      if (driver === "refuses") {
        return answer(422);
      }
      if (driver === "applies") {
        if (incoming.url === "/declare") {
          const declaration = body as unknown as SentDeclaration;
          const stream = declaration.streams.find(({ name }) => name === primary) as { consentTimeField?: string } | undefined;
          const next = { field: stream?.consentTimeField ?? current.field, version: declaration.source.version ?? current.version };
          if (withdrawn) {
            await peer.withdrawStream?.(primary, false);
            withdrawn = false;
          }
          if (next.field !== current.field || next.version !== current.version) {
            await peer.publishTimeRevision?.(next);
            Object.assign(current, next);
          }
        } else if (incoming.url === "/withdraw") {
          await peer.withdrawStream?.(primary, true);
          withdrawn = true;
        } else if (incoming.url === "/view") {
          await peer.fixture.ownerQuery?.changeView?.(body.fields as string[]);
        }
      }
      return answer(200);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return { origin: `http://127.0.0.1:${port}`, sent, close: () => new Promise((resolve) => server.close(resolve)) };
}

function kit(origin: string, routes: readonly ("declarationSubmit" | "declarationWithdraw" | "viewChange")[]): KitRun {
  const all = {
    declarationSubmit: { method: "POST", url: "{as}/declare", as: "owner", body: "{declaration}" },
    declarationWithdraw: { method: "POST", url: "{as}/withdraw", as: "owner", body: { stream: "{stream}" } },
    viewChange: { method: "POST", url: "{as}/view", as: "owner", body: { fields: "{fields}", view: "{view}", stream: "{stream}" } },
  } as const;
  return {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    parameters: {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER}" } },
      routes: Object.fromEntries(routes.map((name) => [name, all[name]])),
    },
    secrets: { OWNER: "owner-credential" },
  };
}

function controlsOf(peer: Stand, origin: string, routes: Parameters<typeof kit>[1]) {
  const primary = peer.fixture.cast.streams.primary;
  const view = peer.fixture.ownerQuery?.view as string;
  const declaration: SentDeclaration = {
    source: { id: peer.fixture.sourceId, name: "Fixture", version: "1" },
    streams: peer.fixture.streams.map((stream) => ({
      name: stream.name,
      properties: Object.fromEntries(stream.fields.map((field) => [field, { type: "string" }])),
      required: stream.requiredFields,
      primaryKey: ["id"],
      ...(stream.consentTime && { consentTimeField: stream.consentTime.field, cursorField: stream.consentTime.field }),
      ...(stream.name === primary && { views: [{ id: view, label: "Titles", fields: ["id", "title"] }] }),
    })),
  };
  return declarationControlsFromRoutes({
    declaration,
    ownerReadScope: {},
    ownerToken: () => Promise.resolve(peer.ownerToken as string),
    primary,
    queryBase: peer.queryBase,
    run: kit(origin, routes),
    sourceAlias: peer.fixture.sourceId,
    view: { id: view, stream: primary },
  });
}

const ALL = ["declarationSubmit", "declarationWithdraw", "viewChange"] as const;

/** The same case, with the three controls built from routes instead of the stand-in's own. */
async function through(driver: Driver, routes: Parameters<typeof kit>[1], fault?: RevisionFault) {
  const peer = await startResourceStandIn(undefined, undefined, fault ? { revision: fault } : {});
  const product = await driveRoutes(peer, driver);
  try {
    const built = controlsOf(peer, product.origin, routes);
    const family = {
      ...peer,
      publishTimeRevision: built.publishTimeRevision,
      withdrawStream: built.withdrawStream,
      fixture: { ...peer.fixture, ownerQuery: { ...peer.fixture.ownerQuery, changeView: built.changeView } },
    } as unknown as ResourcesFamily;
    return { family, product, peer, built };
  } catch (error) {
    await product.close();
    await peer.close();
    throw error;
  }
}

async function revisionDecisions(driver: Driver, routes: Parameters<typeof kit>[1], fault?: RevisionFault) {
  const { family, product, peer } = await through(driver, routes, fault);
  try {
    const results = await runFamilyAssertions(DECLARATION_REVISION_CASE, { families: { resources: family } });
    return results.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]);
  } finally {
    await product.close();
    await peer.close();
  }
}

test("the suite's revision is a second declaration with a different version and time field, and refuses a revision that is none", () => {
  const base: SentDeclaration = {
    source: { id: "s", name: "n", version: "1" },
    streams: [{ name: "a", properties: { created_at: {}, body: {} }, consentTimeField: "created_at" } as never, { name: "b" }],
  };
  const next = revisedDeclaration(base, "a", { field: "body", version: "2" });
  assert.equal(next.source.version, "2");
  assert.deepEqual(next.streams[1], base.streams[1]);
  assert.equal((next.streams[0] as unknown as { consentTimeField: string }).consentTimeField, "body");
  assert.equal(base.source.version, "1", "the seeded declaration is not changed");
  assert.throws(() => revisedDeclaration(base, "a", { field: "created_at", version: "2" }));
  assert.throws(() => revisedDeclaration(base, "a", { field: "body", version: "1" }));
});

test("a declaration revision sent by route and read back through Core decides the same records as the stand-in's own", async () => {
  assert.deepEqual(await revisionDecisions("applies", ALL), [
    ["7-1381-5", "pass"],
    ["8.L1969a", "pass"],
    ["8.L1969c", "pass"],
    ["5.10-9-rs", "pass"],
    ["8.L2110g", "pass"],
    ["RS-15b", "pass"],
    ["RS-15c", "pass"],
  ]);
});

test("a product that serves the old grant by the live version fails the record, with the controls built from routes", async () => {
  const results = await revisionDecisions("applies", ALL, "uses-live-version");
  assert.equal(results.find(([id]) => id === "7-1381-5")?.[1], "fail", JSON.stringify(results));
});

test("a route that acknowledges the revision and changes nothing leaves every record Not run, never a pass", async () => {
  const results = await revisionDecisions("acknowledges-only", ALL);
  assert.ok(results.length > 0);
  for (const [id, outcome] of results) {
    assert.equal(outcome, "not-run", String(id));
  }
});

test("a product that refuses the revision route makes the case stop on its answer", async () => {
  const results = await revisionDecisions("refuses", ALL);
  for (const [id, outcome] of results) {
    assert.equal(outcome, "not-run", String(id));
  }
});

test("without a declarationSubmit route the revision control is absent and the record keeps its reason", async () => {
  const { family, product, peer, built } = await through("applies", ["declarationWithdraw", "viewChange"]);
  try {
    assert.equal(built.publishTimeRevision, undefined);
    const results = await runFamilyAssertions(DECLARATION_REVISION_CASE, { families: { resources: { ...family, publishTimeRevision: built.publishTimeRevision } as never } });
    for (const result of results) {
      assert.equal(result.outcome, "not-run");
      assert.match(JSON.stringify(result), /resources\.publishTimeRevision/u);
    }
  } finally {
    await product.close();
    await peer.close();
  }
});

const SYNC_VIEW = () => OWNER_QUERY_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "8.L2253b")) as (typeof OWNER_QUERY_CASES)[number];

async function viewOutcome(driver: Driver, routes: Parameters<typeof kit>[1]) {
  const { family, product, peer } = await through(driver, routes);
  try {
    const [result] = await runFamilyAssertions(SYNC_VIEW(), { families: { resources: family } });
    return result;
  } finally {
    await product.close();
    await peer.close();
  }
}

test("a view change sent by route and read back through Core decides the view binding record", async () => {
  assert.equal((await viewOutcome("applies", ALL))?.outcome, "pass");
});

test("a route that acknowledges the view change and changes nothing is Not run on what Core shows, never a pass", async () => {
  const result = await viewOutcome("acknowledges-only", ALL);
  assert.equal(result?.outcome, "not-run", JSON.stringify(result));
  assert.ok(JSON.stringify(result).includes("view-resolves-to-different-field-set"));
});

test("without a viewChange route the record keeps its reason", async () => {
  const { family, product, peer, built } = await through("applies", ["declarationSubmit"]);
  try {
    assert.equal(built.changeView, undefined);
    const bare = { ...family, fixture: { ...family.fixture, ownerQuery: { ...family.fixture.ownerQuery, changeView: built.changeView } } };
    const [result] = await runFamilyAssertions(SYNC_VIEW(), { families: { resources: bare as never } });
    assert.equal(result?.outcome, "not-run");
    assert.match(JSON.stringify(result), /disposable-control-changes-published-field/u);
  } finally {
    await product.close();
    await peer.close();
  }
});

/** A product whose Core reads follow a declared flag: the roster lists the stream only while it is declared. */
async function declaredProduct(
  driver: "applies" | "acknowledges-only",
  declarationFirst: boolean,
  currentOwner?: () => string
) {
  const stream = "proof_items";
  let declared = true;
  let restored = 0;
  const server = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? "/", "http://127.0.0.1");
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json", "pdpp-version": "0.1" });
      response.end(JSON.stringify(body));
    };
    incoming.resume();
    if (incoming.method === "POST") {
      incoming.on("end", () => {
        if (driver === "applies" && url.pathname === "/withdraw") declared = false;
        if (driver === "applies" && url.pathname === "/declare") {
          declared = true;
          restored += 1;
        }
        send(200, {});
      });
      return;
    }
    if (url.pathname === "/v1/streams") {
      if (currentOwner && incoming.headers.authorization !== `Bearer ${currentOwner()}`) {
        send(401, { error: "invalid_token" });
        return;
      }
      send(200, { object: "list", has_more: false, data: declared ? [{ name: stream }] : [] });
    } else if (url.searchParams.has("expand[]") && !(declarationFirst && !declared)) {
      send(400, { error: { code: "invalid_request", message: "expand is not accepted", request_id: String(Math.random()) } });
    } else if (!declared) {
      send(404, { error: { code: "not_found", message: "no such stream" } });
    } else if (url.pathname.endsWith("/records")) {
      send(200, { object: "list", data: [{ object: "record", id: "r1", instance_id: "i1", stream, data: {} }], has_more: false });
    } else {
      send(200, { object: "record", id: "r1", instance_id: "i1", stream, data: {} });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const origin = `http://127.0.0.1:${port}`;
  const run = kit(origin, ["declarationSubmit", "declarationWithdraw"]);
  const built = declarationControlsFromRoutes({
    declaration: { source: { id: "https://fixture.invalid/source", name: "n" }, streams: [{ name: stream }] },
    ownerReadScope: {},
    ownerToken: () => Promise.resolve(currentOwner?.() ?? "owner"),
    primary: stream,
    queryBase: `${origin}/v1`,
    run,
    sourceAlias: "x",
  });
  const family = {
    queryBase: `${origin}/v1`,
    fixture: { cast: { streams: { primary: stream }, instances: { first: "i1", second: "i2" } }, storedInstances: ["i1"] },
    withdrawStream: built.withdrawStream,
  } as unknown as ResourcesFamily;
  return { family, restored: () => restored, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("reads the roster after withdrawal with the current owner credential", async () => {
  let current = "owner";
  const product = await declaredProduct("applies", false, () => current);
  try {
    assert.deepEqual(await product.family.withdrawStream?.("proof_items", true), []);
    current = "renewed-owner";
    assert.deepEqual(await product.family.withdrawStream?.("proof_items", false), ["proof_items"]);
  } finally {
    await product.close();
  }
});

async function withdrawal(driver: "applies" | "acknowledges-only", declarationFirst: boolean) {
  const product = await declaredProduct(driver, declarationFirst);
  try {
    const path = `/streams/proof_items/records`;
    const ordinary = await fetch(`${product.family.queryBase}${path}`).then(async (reply) => ({ status: reply.status, json: await reply.json() }));
    const result = await expansionBeforeDeclaration(product.family, "token", ordinary as never);
    return { result, restored: product.restored() };
  } finally {
    await product.close();
  }
}

test("a withdrawal sent by route, shown by Core's roster, lets a refusal that does not change pass, and the restore is the seeded declaration", async () => {
  const { result, restored } = await withdrawal("applies", false);
  assert.equal(result.list.outcome, "pass", JSON.stringify(result));
  assert.equal(result.single.outcome, "pass");
  assert.equal(restored, 1);
});

test("a withdrawal that makes the refusal turn into not-found fails from Core's reads, with the control built from routes", async () => {
  const { result } = await withdrawal("applies", true);
  assert.equal(result.list.outcome, "fail");
  assert.equal(result.single.outcome, "fail");
});

test("a withdrawal route that acknowledges and changes nothing leaves the stream on Core's roster, so the record is Not run", async () => {
  const { result } = await withdrawal("acknowledges-only", false);
  assert.equal(result.list.outcome, "not-run");
  assert.equal(result.single.outcome, "not-run");
});

test("a view change sends the source-level view list with the changed fields, for a product that publishes views from it", async () => {
  const bodies: Record<string, unknown>[] = [];
  const server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      bodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>);
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const declaration: SentDeclaration = {
      source: { id: "https://fixture.invalid/source", name: "Fixture", version: "1" },
      streams: [{ name: "notes", views: [{ id: "title", label: "Titles", fields: ["id", "title"] }] } as { name: string }],
    };
    const run = kit(origin, ["declarationSubmit", "viewChange"]);
    const routes = run.parameters.routes as Record<string, { body: Record<string, unknown> }>;
    const changeRoute = routes.viewChange as { body: Record<string, unknown> };
    changeRoute.body = { ...changeRoute.body, views: "{declaration.views?}" };
    const built = declarationControlsFromRoutes({
      declaration,
      ownerReadScope: {},
      ownerToken: () => Promise.resolve("owner-credential"),
      primary: "notes",
      queryBase: `${origin}/v1`,
      run,
      sourceAlias: "https://fixture.invalid/source",
      view: { id: "title", stream: "notes" },
    });
    await built.changeView?.(["id", "title", "body"]);
    assert.deepEqual(bodies[0]?.views, [{ id: "title", label: "Titles", fields: ["id", "title", "body"] }]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("widenView sends a new revision whose named view has one more field, and refuses a view or field the declaration lacks", async () => {
  const bodies: Record<string, unknown>[] = [];
  const server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      bodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>);
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const declaration: SentDeclaration = {
      source: { id: "https://fixture.invalid/source", name: "Fixture", version: "1" },
      streams: [{ name: "notes", properties: { id: {}, title: {}, body: {} }, views: [{ id: "title", label: "Titles", fields: ["id", "title"] }] } as { name: string }],
    };
    const run = kit(origin, ["declarationSubmit"]);
    const built = declarationControlsFromRoutes({ declaration, ownerReadScope: {}, ownerToken: () => Promise.resolve("owner"), primary: "notes", queryBase: `${origin}/v1`, run, sourceAlias: "https://fixture.invalid/source" });
    assert.ok(built.widenView);
    assert.deepEqual(await built.widenView("notes", "title", "body"), ["id", "title", "body"]);
    assert.equal(bodies.length, 1);
    assert.equal(await built.widenView("notes", "absent", "body"), null);
    assert.equal(await built.widenView("notes", "title", "not_a_field"), null);
    assert.equal(await built.widenView("notes", "title", "id"), null);
    assert.equal(bodies.length, 1, "nothing is sent for a view or field the declaration lacks");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("publishPreset sends a new revision whose one preset names the streams and fields, and restore sends the seed back without it", async () => {
  const bodies: Record<string, unknown>[] = [];
  const server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      bodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>);
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const declaration: SentDeclaration = {
      source: { id: "https://fixture.invalid/source", name: "Fixture", version: "1" },
      streams: [{ name: "notes", properties: { id: {}, title: {}, body: {} } } as { name: string }],
    };
    const built = declarationControlsFromRoutes({ declaration, ownerReadScope: {}, ownerToken: () => Promise.resolve("owner"), primary: "notes", queryBase: `${origin}/v1`, run: kit(origin, ["declarationSubmit"]), sourceAlias: "https://fixture.invalid/source" });
    assert.ok(built.publishPreset);
    await built.publishPreset("disposable-reader", [{ name: "notes", fields: ["id", "body"], instanceIds: [] }]);
    assert.deepEqual((bodies[0] as unknown as SentDeclaration).presets, [{ id: "disposable-reader", name: "disposable-reader", label: "disposable-reader", streams: [{ name: "notes", fields: ["id", "body"] }] }]);
    assert.notEqual((bodies[0] as unknown as SentDeclaration).source.version, "1", "a new declaration version");
    await built.restore();
    assert.equal((bodies[1] as unknown as SentDeclaration).presets, undefined);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
