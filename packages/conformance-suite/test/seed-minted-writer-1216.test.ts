// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product whose owner credential is limited to one source and connection takes the suite's blob and records only under a
// credential minted for that connection. When the kit declares a registration and a mint route, the seed registers each
// instance, mints its credential, and writes under it, as the authorization fixture's seed already does.
//
// Protected risk: the seed's blob is refused (401), the whole resource cast is never loaded, and every case that reads it
// is reported as a kit credential fault instead of being measured.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { DEFAULT_SOURCE } from "../src/harness/client-selection.ts";
import { seedResourceCast } from "../src/harness/seed/cast-seed.ts";
import { kitResourceControls } from "../src/harness/seed/record-writes.ts";
import { parametersFor, runFor, standIn, type StandIn } from "./fixtures/kit-stand-in.ts";

function mintingRun(product: StandIn, multiInstance = false): KitRun {
  const base = runFor(product.origin, multiInstance);
  const parameters = parametersFor();
  return {
    ...base,
    parameters: {
      ...parameters,
      connectionSetup: "mint-first",
      routes: {
        ...parameters.routes,
        instanceRegister: { method: "PUT", url: "{as}/instances/{instanceId}", as: "owner" },
        ownerTokenMint: { method: "POST", url: "{as}/owner-token", as: "owner", body: { instance_id: "{instanceId}" }, returns: { token: "$.access_token" } },
      },
    },
  };
}

async function seed(product: StandIn, run: KitRun) {
  const journey = await AuthorizationJourney.open(run);
  try {
    return await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session: await journey.ownerSession() });
  } finally {
    await journey.close();
  }
}

describe("seeding under a credential minted for the connection", () => {
  it("uploads the blob and writes the records with the minted credential, and reads them back", async () => {
    const product = await standIn();
    product.flags.blobNeedsMintedToken = true;
    try {
      const seeded = await seed(product, mintingRun(product));
      assert.ok(product.blobs.size > 0, "the blob was taken");
      // A single-instance run writes the first instance only; none of its records may be missing.
      assert.deepEqual([...seeded.readback.missing].filter((key) => key.startsWith("first/")), []);
      assert.ok(seeded.readback.present.size > 0);
      assert.ok(product.registered.length > 0, "the connection was registered by the mint step");
    } finally {
      await product.close();
    }
  });

  it("offers the owner-credential exchange as the recorded evidence of a single owner subject", async () => {
    const product = await standIn();
    product.flags.blobNeedsMintedToken = true;
    try {
      const seeded = await seed(product, mintingRun(product));
      const before = product.registered.length;
      await seeded.fixture?.ownerQuery?.ownerSubjectExchange?.();
      assert.equal(typeof seeded.fixture?.ownerQuery?.ownerSubjectExchange, "function");
      assert.ok(product.registered.length >= before);
    } finally {
      await product.close();
    }
  });

  it("registers the connection under the kit's handle for the cast source, the product's own form for it", async () => {
    const product = await standIn();
    product.flags.blobNeedsMintedToken = true;
    product.flags.onlyConnections = ["notes:0xowner"];
    try {
      const base = mintingRun(product);
      const run: KitRun = {
        ...base,
        secrets: { ...base.secrets, OWNER_ADDRESS: "0xowner" },
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the kit's own placeholder, filled from the launcher values.
        parameters: { ...base.parameters, connectionAliases: { [DEFAULT_SOURCE]: "notes:${OWNER_ADDRESS}" } },
      };
      const seeded = await seed(product, run);
      assert.deepEqual(product.registered, ["notes:0xowner"]);
      assert.ok(product.blobs.size > 0, "the blob was taken");
      assert.deepEqual([...seeded.readback.missing].filter((key) => key.startsWith("first/")), []);
      assert.ok(seeded.readback.present.size > 0);
    } finally {
      await product.close();
    }
  });
  it("registers both connections of a multi-instance product under the handles the kit names for them", async () => {
    const product = await standIn();
    product.flags.blobNeedsMintedToken = true;
    // The product keeps two connections and takes only its own handles for them.
    product.flags.multi = true;
    product.flags.onlyConnections = ["cin_a", "cin_b"];
    try {
      const base = mintingRun(product, true);
      const run: KitRun = { ...base, parameters: { ...base.parameters, connectionAliases: { [DEFAULT_SOURCE]: { first: "cin_a", second: "cin_b" } } } };
      const seeded = await seed(product, run);
      assert.deepEqual([...product.registered].sort(), ["cin_a", "cin_b"]);
      assert.deepEqual([...seeded.readback.missing], []);
      assert.ok(seeded.readback.present.size > 0);
    } finally {
      await product.close();
    }
  });

  for (const aliases of [false, true]) {
    it(aliases
      ? "routes record writes and removals with aliases but reads the served handles"
      : "uses the served handle for both record route values without aliases", async (t) => {
      const origin = "http://127.0.0.1:1";
      const base = runFor(origin, true);
      const handles = ["served-first", "served-second"] as const;
      const endpoints = "/fixture/{stream}?connection={instance}&handle={instanceId}";
      const run: KitRun = {
        ...base,
        parameters: {
          ...base.parameters,
          ...(aliases && { connectionAliases: { [DEFAULT_SOURCE]: { first: "write-first", second: "write-second" } } }),
          routes: {
            ...base.parameters.routes,
            ingest: { method: "POST", url: `{rs}${endpoints}`, as: "owner" },
            ingestDelete: { method: "DELETE", url: `{rs}${endpoints}`, as: "owner" },
          },
        },
      };
      const written = new Set<string>();
      const writes: (string | null)[][] = [];
      const reads: (string | null)[] = [];
      t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        assert.equal(url.origin, origin);
        if (request.method === "GET") {
          assert.equal(url.pathname, "/v1/streams/notes/records/entry");
          const instance = url.searchParams.get("instance_id");
          reads.push(instance);
          return instance !== null && written.has(instance)
            ? Response.json({ id: "entry", instance_id: instance, data: { id: "entry", title: "Fixture" } })
            : new Response(null, { status: 404 });
        }
        assert.equal(url.pathname, "/fixture/notes");
        const handle = url.searchParams.get("handle");
        assert.ok(handle !== null);
        writes.push([request.method, url.searchParams.get("connection"), handle]);
        if (request.method === "POST") written.add(handle);
        else {
          assert.equal(request.method, "DELETE");
          written.delete(handle);
        }
        return new Response(null, { status: 204 });
      });
      const store = kitResourceControls({ queryBase: `${origin}/v1`, run, storedInstances: handles });
      assert.ok(store?.controls.write);
      for (const instanceId of handles) {
        await store.controls.write({ kind: "upsert", instanceId, stream: "notes", id: "entry", data: { title: "Fixture" } });
        await store.controls.write({ kind: "remove", instanceId, stream: "notes", id: "entry" });
      }
      const [first, second] = aliases ? ["write-first", "write-second"] : handles;
      assert.deepEqual(writes, [
        ["POST", first, handles[0]], ["DELETE", first, handles[0]],
        ["POST", second, handles[1]], ["DELETE", second, handles[1]],
      ]);
      assert.deepEqual(reads, [handles[0], handles[0], handles[1], handles[1]]);
    });
  }

  it("checks writes by instance without sending the list's source selector on a detail read", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.detailRequiresCoreQuery = true;
    const run = mintingRun(product, true);
    try {
      const session = { cookie: "session=ok", origin: product.origin };
      const queryBase = `${product.origin}/v1`;
      const seeded = await seedResourceCast({ queryBase, run, session });
      const store = kitResourceControls({ queryBase, run, session, originals: seeded.originals });
      const { instances, records, streams } = seeded.fixture.cast;
      assert.ok(store?.controls.write);
      await store.controls.write({ kind: "patch", stream: streams.primary, id: records.shared, instanceId: instances.second, data: { title: "changed in second" } });
    } finally {
      await product.close();
    }
  });

  it("reads the cast back, and lets cases write and read it, under a credential minted for the whole source", async () => {
    const product = await standIn();
    product.flags.blobNeedsMintedToken = true;
    product.flags.readsNeedSourceToken = true;
    try {
      const base = mintingRun(product);
      const run: KitRun = {
        ...base,
        parameters: {
          ...base.parameters,
          routes: { ...base.parameters.routes, ownerTokenMint: { method: "POST", url: "{as}/owner-token", as: "owner", body: { source_id: "{sourceAlias}", instance_id: "{instanceId?}" }, returns: { token: "$.access_token" } } },
        },
      };
      const journey = await AuthorizationJourney.open(run);
      try {
        const session = await journey.ownerSession();
        const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session });
        assert.deepEqual([...seeded.readback.missing].filter((key) => key.startsWith("first/")), []);
        assert.ok(seeded.readback.present.size > 0);
        assert.equal(await seeded.freshOwnerReader(), "source:all");
        const store = kitResourceControls({ queryBase: `${product.origin}/v1`, run, session, originals: seeded.originals });
        const { instances, records, streams } = seeded.fixture.cast;
        await store?.controls.write?.({ kind: "patch", stream: streams.primary, id: records.shared, instanceId: instances.first, data: { title: "changed" } });
      } finally {
        await journey.close();
      }
    } finally {
      await product.close();
    }
  });
});
