// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite loads its own test records into a product and reads each one back before any case relies on it, and it
// gets an owner's approval by driving the product's own pages. Both are exercised against a small stand-in product
// with a sign-in page and a consent page that need a real browser (the journey test is skipped where none is installed).
//
// Protected risk: a record the product dropped or changed read as present, so a case passed or failed on data that was
// never there; or an approval taken from a shortcut instead of the product's own pages.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { BrowserUnavailable, findBrowser } from "../src/harness/browser/cdp-browser.ts";
import { CaseStop } from "../src/harness/case-stop.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitParameters, KitRun } from "../src/harness/kit/kit-config.ts";
import { seedResourceCast } from "../src/harness/seed/cast-seed.ts";
import { kitResourceControls } from "../src/harness/seed/record-writes.ts";

const OWNER_TOKEN = "owner-token";
const SOURCE = "https://fixture.invalid/source";

interface StandIn {
  /** Record ids the product silently refuses to keep. */
  dropped: Set<string>;
  /** Record ids whose stored title the product changes. */
  changed: Set<string>;
  /** Record ids the product keeps although it was asked to remove them. */
  keeps: Set<string>;
  /** The product refuses every authorization request with an OAuth error instead of showing a consent page. */
  refusing: { value: boolean };
  /** What the product was sent as a blob, by the record key it was bound to. */
  readonly blobs: Map<string, { readonly bytes: string; readonly type: string; readonly path: string }>;
  readonly origin: string;
  readonly redirects: string[];
  close(): Promise<void>;
}

const html = (response: ServerResponse, status: number, body: string, headers: Record<string, string> = {}) =>
  response.writeHead(status, { "content-type": "text/html", ...headers }).end(body);

const json = (response: ServerResponse, status: number, body: unknown) =>
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

async function standIn(): Promise<StandIn> {
  const stored = new Map<string, { id: string; data: Record<string, unknown> }[]>();
  const state = {
    dropped: new Set<string>(),
    changed: new Set<string>(),
    keeps: new Set<string>(),
    refusing: { value: false },
    blobs: new Map<string, { bytes: string; type: string; path: string }>(),
    redirects: [] as string[],
  };
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", "http://stand-in");
      const body = Buffer.concat(chunks).toString("utf8");
      const signedIn = (request.headers.cookie ?? "").includes("session=ok");
      const path = url.pathname;
      if (path === "/.well-known/oauth-authorization-server") {
        const origin = `http://${request.headers.host}`;
        return json(response, 200, { authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token` });
      }
      if (path === "/register") return json(response, 201, { client_id: "client-1" });
      if (path === "/connectors") return signedIn ? json(response, 201, {}) : json(response, 401, {});
      if (path.startsWith("/ingest/")) {
        const stream = decodeURIComponent(path.slice("/ingest/".length));
        const rows = body
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as { key: string; data: Record<string, unknown> })
          .filter((row) => !state.dropped.has(row.key))
          .map((row) => ({
            id: row.key,
            data: state.changed.has(row.key) ? { ...row.data, title: "changed by the product" } : row.data,
          }));
        const kept = (stored.get(stream) ?? []).filter((old) => !rows.some((row) => row.id === old.id));
        stored.set(stream, [...kept, ...rows]);
        return json(response, 200, {});
      }
      if (path === "/blobs" && request.method === "POST") {
        const key = url.searchParams.get("record_key") ?? "";
        state.blobs.set(key, {
          bytes: body,
          type: String(request.headers["content-type"]),
          path: url.searchParams.get("json_path") ?? "",
        });
        return json(response, 200, { object: "blob", blob_id: `blob-for-${key}` });
      }
      const single = /^\/v1\/streams\/([^/]+)\/records\/([^/]+)$/u.exec(path);
      if (single) {
        const [, rawStream, rawId] = single;
        const stream = decodeURIComponent(rawStream ?? "");
        const id = decodeURIComponent(rawId ?? "");
        if (request.method === "DELETE") {
          if (!state.keeps.has(id)) stored.set(stream, (stored.get(stream) ?? []).filter((row) => row.id !== id));
          return response.writeHead(204).end();
        }
        const row = (stored.get(stream) ?? []).find((candidate) => candidate.id === id);
        return row ? json(response, 200, { ...row, object: "record", instance_id: "inst_v1_x" }) : json(response, 404, {});
      }
      if (path.startsWith("/v1/streams/") && path.endsWith("/records")) {
        if (request.headers.authorization !== `Bearer ${OWNER_TOKEN}`) return json(response, 401, {});
        const stream = decodeURIComponent(path.split("/")[3] ?? "");
        const data = (stored.get(stream) ?? []).map((row) => ({ ...row, instance_id: "cin_1" }));
        return json(response, 200, { object: "list", data, has_more: false });
      }
      if (path === "/login" && request.method === "POST") {
        return response.writeHead(302, { location: url.searchParams.get("return_to") ?? "/", "set-cookie": "session=ok; Path=/" }).end();
      }
      if (path === "/authorize") {
        if (!signedIn) {
          const back = encodeURIComponent(`/authorize${url.search}`);
          return html(response, 200, `<form method="post" action="/login?return_to=${back}"><input id="pw" name="password"><button id="go" type="submit">Sign in</button></form>`);
        }
        if (state.refusing.value) return json(response, 400, { error: "invalid_authorization_details" });
        const target = `${url.searchParams.get("redirect_uri")}?code=code-1&state=${url.searchParams.get("state")}`;
        return html(
          response,
          200,
          `<form method="post" action="/decide?to=${encodeURIComponent(target)}"><input type="checkbox" id="confirm"><button id="approve" type="submit">Approve</button></form>`
        );
      }
      if (path === "/decide") {
        state.redirects.push(url.searchParams.get("to") ?? "");
        return response.writeHead(302, { location: url.searchParams.get("to") ?? "/" }).end();
      }
      if (path === "/token") return json(response, 200, { access_token: "client-token", grant_id: "grt_1" });
      return json(response, 404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    ...state,
    origin,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function parametersFor(): KitParameters {
  return {
    addresses: { ownerSignIn: "{as}/authorize?client_id=x" },
    authorizationEntry: { flow: "authorization-code", pkce: true },
    clients: [{ name: "client", registration: "route" }],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    identities: { owner: { credential: "${OWNER_TOKEN}", login: "owner", secret: "${OWNER_PASSWORD}", signIn: "page" } },
    ownerReadScope: { connector_id: "{sourceAlias}" },
    sourceAliases: { [SOURCE]: "fixture-source" },
    routes: {
      clientRegister: {
        method: "POST",
        url: "{as}/register",
        as: "none",
        body: { redirect_uris: ["{peer.client}/callback"] },
        returns: { clientId: "$.client_id" },
      },
      declarationSubmit: { method: "POST", url: "{as}/connectors", as: "owner", body: "{declaration}" },
      blobUpload: {
        method: "POST",
        url: "{rs}/blobs?connector_id={sourceAlias}&stream={stream}&record_key={id}&json_path={blob.path}",
        as: "owner",
        headers: { "content-type": "{blob.contentType}" },
        body: "{blob.text}",
      },
      recordRemove: {
        method: "DELETE",
        url: "{rs}/v1/streams/{stream}/records/{id}?connector_id={sourceAlias}",
        as: "owner",
      },
      ingest: {
        method: "POST",
        url: "{rs}/ingest/{stream}?connector_id={sourceAlias}",
        as: "owner",
        body: { $lines: "records", as: "record", body: { key: "{record.id}", data: "{record.data}" } },
      },
    },
    pages: [
      {
        task: "sign-in",
        match: "{as}/authorize*",
        commands: [["text", "id", "pw", "{actor.secret}"], ["click", "id", "go"]],
      },
      { task: "approve", match: "{as}/authorize*", commands: [["click", "id", "confirm"], ["click", "id", "approve"]] },
    ],
  };
}

const runFor = (origin: string, multiInstance = false): KitRun => ({
  bases: { as: origin, rs: origin },
  multiInstance,
  parameters: parametersFor(),
  secrets: { OWNER_TOKEN, OWNER_PASSWORD: "open sesame" },
});

const browserInstalled = (() => {
  try {
    findBrowser();
    return true;
  } catch (error) {
    if (error instanceof BrowserUnavailable) return false;
    throw error;
  }
})();

describe("seeding the suite's cast into a product", () => {
  it("holds each record the product kept and reports the rest as missing or altered, never as present", async () => {
    const product = await standIn();
    product.dropped.add("n3");
    product.changed.add("n1");
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const session = await journey.ownerSession();
      const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run: runFor(product.origin), session });
      assert.equal(seeded.handle, "cin_1");
      assert.ok(seeded.readback.missing.has("first/notes/n3"));
      assert.ok(seeded.readback.altered.has("first/notes/n1"));
      assert.ok(seeded.readback.present.has("first/notes/n2") || seeded.readback.altered.has("first/notes/n2"));
      assert.ok(seeded.readback.present.has("first/days/d1"));
      assert.deepEqual(seeded.fixture.storedInstances, ["cin_1"]);

      const { records } = seeded.fixture.cast;
      assert.equal(records.nullTime, "n4", "a record the product holds is named as usual");
      assert.throws(() => records.deletable, (error: unknown) => error instanceof CaseStop, "a dropped record stops the case");
      assert.throws(() => records.shared, (error: unknown) => error instanceof CaseStop, "an altered record stops the case");
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("stops every case when the product refuses the declaration (no signed-in session, no owner)", async () => {
    const product = await standIn();
    try {
      await assert.rejects(
        seedResourceCast({ queryBase: `${product.origin}/v1`, run: runFor(product.origin) }),
        (error: unknown) => error instanceof CaseStop && /refused the suite's source declaration/u.test(error.message)
      );
    } finally {
      await product.close();
    }
  });

  it("uploads the suite's blob first and names it in the record that refers to it", async () => {
    const product = await standIn();
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const session = await journey.ownerSession();
      const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run: runFor(product.origin), session });
      const sent = product.blobs.get("n2");
      assert.equal(sent?.bytes, "PDPP resource blob\n");
      assert.equal(sent?.path, "/blob_ref");
      assert.deepEqual(
        seeded.fixture.blobs.map(({ id, recordId, instanceId }) => ({ id, recordId, instanceId })),
        [{ id: "blob-for-n2", recordId: "n2", instanceId: "cin_1" }]
      );
      assert.ok(seeded.readback.present.has("first/notes/n2"), "the record holds the product's own blob name");
    } finally {
      await journey.close();
      await product.close();
    }
  });
});

describe("changing the suite's records through the store control", () => {
  async function controlsOf(product: StandIn, originals?: ReadonlyMap<string, Record<string, unknown>>) {
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const session = await journey.ownerSession();
      return kitResourceControls({ queryBase: `${product.origin}/v1`, run: runFor(product.origin), session, ...(originals && { originals }) });
    } finally {
      await journey.close();
    }
  }
  const target = { stream: "notes", instanceId: "cin_1" };

  it("writes, patches and removes a record and reads each change back", async () => {
    const product = await standIn();
    try {
      const write = (await controlsOf(product))?.controls.write;
      assert.ok(write);
      await write({ kind: "upsert", ...target, id: "w1", data: { id: "w1", title: "first" } });
      await write({ kind: "patch", ...target, id: "w1", data: { title: "second" } });
      await write({ kind: "remove", ...target, id: "w1" });
    } finally {
      await product.close();
    }
  });

  it("puts a removed cast record back and removes a record the cast never held, before the next case", async () => {
    const product = await standIn();
    try {
      const store = await controlsOf(product, new Map([["notes\u0000c1", { id: "c1", title: "as seeded" }]]));
      assert.ok(store?.controls.write);
      await store.controls.write({ kind: "upsert", ...target, id: "c1", data: { id: "c1", title: "as seeded" } });
      await store.controls.write({ kind: "remove", ...target, id: "c1" });
      await store.controls.write({ kind: "upsert", ...target, id: "extra", data: { id: "extra", title: "added" } });
      await store.restore();
      const read = (id: string) => fetch(`${product.origin}/v1/streams/notes/records/${id}`, { headers: { authorization: "Bearer owner-token" } });
      assert.equal((await read("c1")).status, 200, "the removed cast record is back");
      assert.equal((await read("extra")).status, 404, "the record the cast never held is gone");
    } finally {
      await product.close();
    }
  });

  it("stops as 'not applied' when the product keeps a record it was asked to remove or drops one it was asked to write", async () => {
    const product = await standIn();
    try {
      const write = (await controlsOf(product))?.controls.write;
      assert.ok(write);
      await write({ kind: "upsert", ...target, id: "w2", data: { id: "w2", title: "kept" } });
      product.keeps.add("w2");
      await assert.rejects(
        write({ kind: "remove", ...target, id: "w2" }),
        (error: unknown) => error instanceof CaseStop && /still holds/u.test(error.message)
      );
      product.dropped.add("w3");
      await assert.rejects(
        write({ kind: "upsert", ...target, id: "w3", data: { id: "w3", title: "lost" } }),
        (error: unknown) => error instanceof CaseStop && /does not hold the test record/u.test(error.message)
      );
    } finally {
      await product.close();
    }
  });
});

describe("the owner's approval, on the product's own pages", () => {
  it("signs in and approves through the pages, receives the redirect and redeems the code", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const grant = await journey.grant([{ name: "notes", fields: ["id"], instanceIds: [] }], { sourceId: SOURCE });
      assert.equal(grant.grantId, "grt_1");
      assert.equal(grant.token, "client-token");
      assert.equal(product.redirects.length, 1, "the owner's decision went through the product's consent page");
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("stops, never approves for the owner, when no page task matches the page the owner is on", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const run = { ...runFor(product.origin), parameters: { ...parametersFor(), pages: [] } };
    const journey = await AuthorizationJourney.open(run);
    try {
      await assert.rejects(
        journey.grant([{ name: "notes", fields: ["id"], instanceIds: [] }], { sourceId: SOURCE }),
        (error: unknown) => error instanceof CaseStop
      );
      assert.equal(product.redirects.length, 0);
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("passes the product's own refusal of the request through, instead of calling it a failure of the owner's pages", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    product.refusing.value = true;
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      await assert.rejects(
        journey.grant([{ name: "notes", fields: ["id"], instanceIds: [] }], { sourceId: SOURCE }),
        (error: unknown) => error instanceof ProductAnswer && error.status === 400
      );
    } finally {
      await journey.close();
      await product.close();
    }
  });
});
