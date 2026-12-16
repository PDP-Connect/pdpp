// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner credential limited to another source, and the record of that source the cross-source reference points at
// (package res, plan row 10), seeded through the kit's routes only: the suite mints a credential for the kit's connection
// with the owner's own credential, registers that connection with the minted one, writes and reads the other source's
// record with it, and proves it does not read the cast.
//
// Protected risk: an other-source restriction or a cross-source reference built on a credential the product never
// minted, or on one that also reads the suite's own source; a connection registered under the owner's own credential,
// which a product that limits owner credentials to one source refuses; a refusal reported under the wrong route; a
// request sent with a connection handle whose launcher value the launcher never gave.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import type { ResourceCast } from "../src/harness/families/resources.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { RouteTemplate } from "../src/harness/kit/route-template.ts";
import { FOREIGN_SOURCE, type OwnerScopesWithForeign, withForeignSource } from "../src/harness/seed/flip-res-foreign-source.ts";
import type { OwnerScopes } from "../src/harness/seed/owner-scopes.ts";

const OWNER_TOKEN = "owner-own-source";
const MINTED = "minted-for-the-other-source";
const ALIAS = "alternate";
const OWNER_ADDRESS = "0xowner";
const HANDLE = `foreign:${OWNER_ADDRESS}`;
const RECORD = { stream: "foreign-notes", id: "fr-1", data: { title: "From the other source" } };
const CAST = {
  streams: { primary: "notes", related: "labels" },
  records: { shared: "n-shared" },
  instances: { first: "inst-a" },
} as unknown as ResourceCast;

interface Faults {
  /** The owner token route answers this status. */
  readonly mintStatus?: number;
  /** The registration route answers this status, whatever credential it is sent with. */
  readonly registerStatus?: number;
  /** The minted credential also reads the cast's own source. */
  readonly readsCast?: boolean;
  /** Refuse a registration not sent with the minted credential (the default), as a product whose owner credential names the cast's source. */
  readonly registerNeedsMinted?: boolean;
  /** Refuse a mint for a connection that is not registered yet, as a product that mints only for a connection it holds. */
  readonly mintNeedsRegistration?: boolean;
}

// Like a product whose owner credentials are limited to one source: the owner's own credential names the cast's source,
// so it may mint a credential for the other source, but registering a connection there needs the minted credential
// (`registerNeedsMinted`, the default). With `mintNeedsRegistration` it mints only for a connection registered first.
async function product(faults: Faults = {}) {
  const seen: string[] = [];
  const registered = new Set<string>();
  const server = createServer((request, response) => {
    const auth = request.headers.authorization ?? "";
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const send = (status: number, value: unknown = {}) =>
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      const text = Buffer.concat(chunks).toString("utf8");
      const body = (text === "" ? {} : JSON.parse(text)) as Record<string, unknown>;
      const url = new URL(request.url ?? "/", "http://stand-in");
      const path = decodeURIComponent(url.pathname);
      const minted = auth === `Bearer ${MINTED}`;
      if (path === "/api/owner-token" && request.method === "POST") {
        seen.push(`mint ${String(body.instance)} as ${auth}`);
        if (faults.mintNeedsRegistration && !registered.has(String(body.instance))) return send(404, { error: "unknown_connection" });
        if (faults.mintStatus !== undefined) return send(faults.mintStatus, { error: "refused" });
        return auth === `Bearer ${OWNER_TOKEN}` ? send(200, { access_token: MINTED }) : send(401);
      }
      const connection = /^\/api\/connections\/(.+)$/u.exec(path);
      if (connection && request.method === "PUT") {
        seen.push(`register ${connection[1]} for ${String(body.source)} as ${auth}`);
        if (faults.registerStatus !== undefined) return send(faults.registerStatus, { error: "refused" });
        if ((faults.registerNeedsMinted ?? true) && !minted) return send(403, { error: "wrong_source" });
        registered.add(connection[1] as string);
        return send(201);
      }
      if (path === "/api/ingest" && request.method === "POST") {
        const ids = (body.records as { id: string }[]).map((record) => record.id).join(",");
        seen.push(`ingest ${ids} to ${String(body.stream)} on ${String(body.instance)} as ${auth}`);
        return minted ? send(201) : send(403, { error: "wrong_source" });
      }
      // The read-back lists the stream with no instance_id and takes the instance from the row.
      if (path === `/v1/streams/${RECORD.stream}/records` && request.method === "GET" && minted) {
        return send(200, { data: [{ id: RECORD.id, instance_id: HANDLE }] });
      }
      const reading = /^\/v1\/streams\/([^/]+)\/records\/([^/]+)$/u.exec(path);
      if (reading && request.method === "GET" && minted) {
        const [, stream, id] = reading;
        if (stream === RECORD.stream && id === RECORD.id && url.searchParams.get("instance_id") === HANDLE) return send(200, { id });
        if (stream === "notes" && faults.readsCast) return send(200, { id });
        return send(404, { error: "not_found" });
      }
      return send(401, { error: "unauthorized" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const ROUTES: Record<string, RouteTemplate> = {
  ownerTokenMint: { method: "POST", url: "{as}/api/owner-token", as: "owner", body: { instance: "{instanceId}" }, returns: { token: "$.access_token" } },
  instanceRegister: { method: "PUT", url: "{rs}/api/connections/{instanceId}", as: "owner", body: { source: "{sourceAlias}" } },
  ingest: { method: "POST", url: "{rs}/api/ingest", as: "owner", body: { records: "{records}", stream: "{stream}", instance: "{instanceId}" } },
};

function runFor(origin: string, secrets: Readonly<Record<string, string>> = { OWNER_TOKEN, OWNER_ADDRESS }): KitRun {
  return {
    bases: { as: origin, rs: origin },
    multiInstance: true,
    parameters: {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER_TOKEN}" } },
      routes: ROUTES,
      seed: { foreign: RECORD },
      sourceAliases: { [FOREIGN_SOURCE]: ALIAS },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a launcher value as ${NAME}.
      connectionAliases: { [FOREIGN_SOURCE]: "foreign:${OWNER_ADDRESS}" },
      // The order this stand-in needs by default: mint with the owner's credential, then register with the minted one.
      connectionSetup: "mint-first",
    },
    secrets,
  };
}

/** Scopes the seed built with nothing left out, so only the other-source credential is under test. */
const seeded = (): OwnerScopes => ({
  reason: () => undefined,
  current: () => ({ blobScope: { restrictions: [] } }) as unknown as ReturnType<OwnerScopes["current"]>,
  refresh: () => Promise.resolve(),
});

async function foreignFor(origin: string, run: KitRun = runFor(origin)): Promise<OwnerScopesWithForeign> {
  const scopes = withForeignSource(seeded(), { cast: CAST, queryBase: `${origin}/v1`, run }) as OwnerScopesWithForeign;
  await scopes.refresh();
  return scopes;
}

const minting = `mint ${HANDLE} as Bearer ${OWNER_TOKEN}`;
const registering = `register ${HANDLE} for ${ALIAS} as Bearer ${MINTED}`;
const registeringAsOwner = `register ${HANDLE} for ${ALIAS} as Bearer ${OWNER_TOKEN}`;
const registerFirst = (run: KitRun): KitRun => ({ ...run, parameters: { ...run.parameters, connectionSetup: "register-first" } });

it("builds the other-source restriction and reference under a credential minted for the kit's connection", async () => {
  const fake = await product();
  try {
    const scopes = await foreignFor(fake.origin);
    assert.equal(scopes.reason(), undefined);
    // Minted first with the owner's own credential; the connection and the record go in under the minted one only.
    assert.deepEqual(fake.seen, [minting, registering, `ingest ${RECORD.id} to ${RECORD.stream} on ${HANDLE} as Bearer ${MINTED}`]);
    const { blobScope, crossSourceReference } = scopes.current();
    assert.deepEqual(blobScope?.restrictions, [
      {
        dimension: "source",
        token: MINTED,
        identity: { subject: "owner", source: FOREIGN_SOURCE, connection: HANDLE },
        operations: ["record", "blob"],
        control: { stream: RECORD.stream, id: RECORD.id, instanceId: HANDLE },
      },
    ]);
    assert.deepEqual(crossSourceReference, {
      ownerToken: MINTED,
      source: FOREIGN_SOURCE,
      stream: RECORD.stream,
      id: RECORD.id,
      instanceId: HANDLE,
      localTarget: { stream: "labels", id: "f1" },
    });
  } finally {
    await fake.close();
  }
});

it("accepts a registration the product answers 409 (the connection is there already)", async () => {
  const fake = await product({ registerStatus: 409 });
  try {
    const scopes = await foreignFor(fake.origin);
    assert.equal(scopes.reason(), undefined);
    assert.equal(scopes.current().crossSourceReference?.instanceId, HANDLE);
  } finally {
    await fake.close();
  }
});

it("names the owner token route when the mint is refused, and sends no registration", async () => {
  const fake = await product({ mintStatus: 403 });
  try {
    const scopes = await foreignFor(fake.origin);
    assert.match(scopes.reason() ?? "", /owner token route/u);
    assert.deepEqual(fake.seen, [minting]);
    assert.equal(scopes.current().crossSourceReference, undefined);
    assert.deepEqual(scopes.current().blobScope?.restrictions, []);
  } finally {
    await fake.close();
  }
});

it("names the instance registration route when the registration is refused, and writes nothing", async () => {
  const fake = await product({ registerStatus: 403 });
  try {
    const scopes = await foreignFor(fake.origin);
    assert.match(scopes.reason() ?? "", /instance registration route/u);
    assert.deepEqual(fake.seen, [minting, registering]);
    assert.equal(scopes.current().crossSourceReference, undefined);
  } finally {
    await fake.close();
  }
});

it("sends nothing when the kit's connection handle names a launcher value the launcher did not give", async () => {
  const fake = await product();
  try {
    const scopes = await foreignFor(fake.origin, runFor(fake.origin, { OWNER_TOKEN }));
    assert.match(scopes.reason() ?? "", /launcher value the launcher did not give/u);
    assert.deepEqual(fake.seen, []);
    assert.equal(scopes.current().crossSourceReference, undefined);
  } finally {
    await fake.close();
  }
});

it("does not use a minted credential that also reads the suite's own source", async () => {
  const fake = await product({ readsCast: true });
  try {
    const scopes = await foreignFor(fake.origin);
    assert.match(scopes.reason() ?? "", /not the scope the case needs/u);
    assert.equal(scopes.current().crossSourceReference, undefined);
  } finally {
    await fake.close();
  }
});

it("registers under the owner's credential first, then mints, when the kit declares register-first", async () => {
  const fake = await product({ registerNeedsMinted: false, mintNeedsRegistration: true });
  try {
    const scopes = await foreignFor(fake.origin, registerFirst(runFor(fake.origin)));
    assert.equal(scopes.reason(), undefined);
    assert.deepEqual(fake.seen, [registeringAsOwner, minting, `ingest ${RECORD.id} to ${RECORD.stream} on ${HANDLE} as Bearer ${MINTED}`]);
    assert.equal(scopes.current().crossSourceReference?.instanceId, HANDLE);
  } finally {
    await fake.close();
  }
});

it("names the instance registration route when register-first meets a product that needs the minted credential, and mints nothing", async () => {
  const fake = await product();
  try {
    const scopes = await foreignFor(fake.origin, registerFirst(runFor(fake.origin)));
    assert.match(scopes.reason() ?? "", /instance registration route/u);
    assert.deepEqual(fake.seen, [registeringAsOwner]);
    assert.equal(scopes.current().crossSourceReference, undefined);
  } finally {
    await fake.close();
  }
});

it("names the owner token route when mint-first meets a product that mints only for a registered connection", async () => {
  const fake = await product({ registerNeedsMinted: false, mintNeedsRegistration: true });
  try {
    const scopes = await foreignFor(fake.origin);
    assert.match(scopes.reason() ?? "", /owner token route/u);
    assert.deepEqual(fake.seen, [minting]);
    assert.equal(scopes.current().crossSourceReference, undefined);
  } finally {
    await fake.close();
  }
});
