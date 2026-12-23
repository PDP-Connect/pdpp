// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The older record fixtures (a sparse record, one stored instance, an owner list order, a stored reference, exact
// instants) are answered from the suite's own seed: the suite writes the rows, reads each back, and names a record in a
// fixture only when the product held it as written. A product's kit declares none of it.
//
// Protected risk: a fixture built on a record the product dropped, changed or folded into another instance, so a case
// passed or failed on data that was never there; or a credential taken as "limited to one instance" that reads both.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { request } from "../src/harness/http.ts";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { seedResourceCast, seededStreamsOf } from "../src/harness/seed/cast-seed.ts";
import { legacySeedExtra } from "../src/harness/seed/legacy-extras.ts";
import { declaredFieldControl } from "../src/harness/seed/legacy-declaration.ts";
import { legacyFixtures } from "../src/harness/seed/legacy-fixtures.ts";
import { kitResourceControls } from "../src/harness/seed/record-writes.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../src/harness/families/resources.ts";
import { OWNER_TOKEN, parametersFor, runFor, standIn, type StandIn } from "./fixtures/kit-stand-in.ts";

function twoInstanceRun(product: StandIn): KitRun {
  const base = runFor(product.origin, true);
  const parameters = parametersFor();
  const routes = { ...parameters.routes, instanceRegister: { method: "PUT", url: "{as}/instances/{instanceId}", as: "owner" as const } };
  return { ...base, parameters: { ...parameters, routes } };
}

/** A grant as the suite's journey returns one: the client's own handle for each owner instance, not the owner's. */
const CLIENT_HANDLES = { cin_a: "zz-client-a", cin_b: "aa-client-b", cin_1: "client-1" } as const;
const grantFor =
  (refusesFanIn = false) =>
  async (selection: readonly ResourceStreamSelection[]): Promise<ResourceGrant> => {
    if (refusesFanIn && selection.some(({ instanceIds }) => instanceIds.length > 1)) throw new ProductAnswer("authorization.approve", { status: 400 });
    return {
      grantId: "grt_fixture",
      token: "client-token",
      handles: Object.fromEntries(selection.flatMap(({ instanceIds }) => instanceIds.map((id) => [id, CLIENT_HANDLES[id as keyof typeof CLIENT_HANDLES] ?? id]))),
      issuedGrant: { streams: selection.map(({ name, fields }) => ({ name, fields, sort_field: "event_at" })) },
    };
  };

const journeys: AuthorizationJourney[] = [];

async function built(product: StandIn, run: KitRun, options: { sourceAlias?: string; scopes?: boolean; fanInRefused?: boolean; fullCredential?: boolean; wholeStore?: () => { capture: () => Promise<unknown>; restore: (handle: unknown) => Promise<void> } | undefined } = {}) {
  const journey = await AuthorizationJourney.open(run);
  // The owner's session stays open for the whole test: a later declaration change is sent with it.
  journeys.push(journey);
  const session = await journey.ownerSession();
  const queryBase = `${product.origin}/v1`;
  const seeded = await seedResourceCast({ queryBase, run, session, extra: legacySeedExtra() });
  const store = kitResourceControls({ queryBase, run, session, originals: seeded.originals });
  const { first, second } = seeded.fixture.cast.instances;
  const scope = options.scopes
    ? {
        stream: "notes",
        inside: "n2",
        insideToken: options.fullCredential ? OWNER_TOKEN : `scoped:${first}`,
        outside: [{ boundary: "connection" as const, id: "n6", token: `scoped:${second}` }],
      }
    : undefined;
  const declaredField = declaredFieldControl({ ownerToken: seeded.freshOwnerReader, queryBase, run, seeded, session, sourceAlias: "fixture-source" });
  const fixtures = legacyFixtures({
    declaredField,
    grant: grantFor(options.fanInRefused),
    multiInstance: run.multiInstance,
    ownerToken: seeded.freshOwnerReader,
    ownerScope: () => scope,
    queryBase,
    seeded,
    ...(options.wholeStore && { wholeStore: options.wholeStore as never }),
    ...(options.sourceAlias && { referenceSourceId: options.sourceAlias }),
    withdrawStream: seeded.declarationControls.withdrawStream,
    ...(store && { write: store.controls.write as NonNullable<typeof store.controls.write> }),
  });
  return { fixtures, queryBase, seeded, store };
}

const stopsNotPresent = (error: unknown) => error instanceof CaseStop && /seed-not-present/u.test(JSON.stringify(error.outcome));
const withProduct = async (flags: (product: StandIn) => void, body: (product: StandIn) => Promise<void>) => {
  const product = await standIn();
  flags(product);
  try {
    await body(product);
  } finally {
    for (const journey of journeys.splice(0)) {
      await journey.close();
    }
    await product.close();
  }
};

describe("sparse projection fixture", () => {
  it("names the cast's null-time record, a floor of the key alone, and edits that read back", async () => {
    await withProduct(() => undefined, async (product) => {
      const { fixtures, queryBase } = await built(product, runFor(product.origin));
      const fixture = await fixtures.sparseProjectionFixture?.();
      assert.ok(fixture);
      assert.equal(fixture.record.id, "n4");
      assert.equal(fixture.record.data.created_at, null);
      assert.deepEqual(fixture.requiredFields, ["id"]);
      assert.deepEqual(fixture.grant.streams, [{ name: "notes", fields: ["id", "created_at", "body"] }]);
      assert.equal(fixture.record.instanceId, "client-1");
      const edit = await fixture.sync?.write("title");
      assert.equal(edit?.before, "Delta");
      assert.equal(edit?.after, "Delta-edit-1");
      const read = await request(queryBase, `${queryBase}/streams/notes/records/n4`, { token: OWNER_TOKEN });
      assert.equal((read.json as { data: { title: string } }).data.title, "Delta-edit-1");
      // The edit stays in the store, so the next case is given the record as it is now, not as the seed wrote it.
      const later = await fixtures.sparseProjectionFixture?.();
      assert.equal(later?.record.data.title, "Delta-edit-1");
      assert.equal(later?.record.data.body, fixture.record.data.body);
    });
  });

  it("broken twin: a product that drops the record gets no fixture, so its cases keep today's not-run reason", async () => {
    await withProduct((product) => product.dropped.add("n4"), async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      await assert.rejects(async () => fixtures.sparseProjectionFixture?.(), stopsNotPresent);
    });
  });
});

describe("single-instance read fixtures", () => {
  it("owner read: the owner's credential on a product that keeps one instance, with the record the seed wrote", async () => {
    await withProduct(() => undefined, async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      const fixture = await fixtures.singleInstanceOwnerReadFixture?.();
      assert.equal(fixture?.token, OWNER_TOKEN);
      assert.equal(fixture?.id, "n2");
      assert.equal(fixture?.expectedData?.title, "Bravo");
    });
  });

  it("owner read, two instances: a credential limited to the first reaches its record and not the second's", async () => {
    await withProduct((product) => (product.flags.multi = true), async (product) => {
      const { fixtures } = await built(product, twoInstanceRun(product), { scopes: true });
      const fixture = await fixtures.singleInstanceOwnerReadFixture?.();
      assert.equal(fixture?.token, "scoped:cin_a");
      assert.equal(fixture?.instanceId, "cin_a");
    });
  });

  it("broken twin: a credential that also reads the second instance is not 'one instance', so no fixture", async () => {
    await withProduct(
      (product) => {
        product.flags.multi = true;
        product.flags.detailIgnoresInstance = true;
      },
      async (product) => {
        const { fixtures } = await built(product, twoInstanceRun(product), { scopes: true, fullCredential: true });
        assert.equal(await fixtures.singleInstanceOwnerReadFixture?.(), null);
      }
    );
  });

  it("two instances and no credential limited to one: no fixture (the seed does not assume a scope)", async () => {
    await withProduct((product) => (product.flags.multi = true), async (product) => {
      const { fixtures } = await built(product, twoInstanceRun(product));
      assert.equal(await fixtures.singleInstanceOwnerReadFixture?.(), null);
    });
  });

  it("client read: a grant over the record names the client's own handle, and the data the seed wrote", async () => {
    await withProduct((product) => (product.flags.multi = true), async (product) => {
      const { fixtures } = await built(product, twoInstanceRun(product));
      const fixture = await fixtures.singleInstanceClientReadFixture?.();
      assert.equal(fixture?.instanceId, "zz-client-a");
      assert.equal(fixture?.id, "n2");
      assert.deepEqual(fixture?.expectedData, { id: "n2", title: "Bravo", body: "body of Bravo" });
    });
  });

  it("broken twin: a record the product dropped is no fixture, for either reader", async () => {
    await withProduct((product) => product.dropped.add("n2"), async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      await assert.rejects(async () => fixtures.singleInstanceClientReadFixture?.(), stopsNotPresent);
      await assert.rejects(async () => fixtures.singleInstanceOwnerReadFixture?.(), stopsNotPresent);
    });
  });
});

describe("owner list order fixture", () => {
  it("orders by the cursor field with ties by instance then key, and the invalid, null and absent values last", async () => {
    await withProduct((product) => (product.flags.multi = true), async (product) => {
      const { fixtures } = await built(product, twoInstanceRun(product));
      const order = fixtures.ownerOrder();
      assert.deepEqual(order?.ascending, ["cin_a/b-tie", "cin_a/d-tie", "cin_b/c-tie", "cin_a/a-high", "cin_a/e-null", "cin_a/f-absent", "cin_a/g-invalid"]);
      assert.deepEqual(order?.descending, ["cin_a/a-high", "cin_b/c-tie", "cin_a/d-tie", "cin_a/b-tie", "cin_a/g-invalid", "cin_a/f-absent", "cin_a/e-null"]);
      assert.equal(order?.keyOnly?.descending[0], "cin_b/key-shared", "the key-only list is by instance, then key, by code point");
      assert.equal(order?.keyOnly?.descending.length, 8);
    });
  });

  it("a single-instance product is asked about its own instance's rows only", async () => {
    await withProduct(() => undefined, async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      const order = fixtures.ownerOrder();
      assert.ok(order);
      assert.ok(order.ascending.every((entry) => entry.startsWith("cin_1/")));
      assert.equal(order.ascending.length, 6);
    });
  });

  it("broken twin: a product that refuses an invalid instant (or drops any row) gives no order, never a shorter one", async () => {
    await withProduct((product) => {
      product.flags.multi = true;
      product.dropped.add("g-invalid");
    }, async (product) => {
      const { fixtures } = await built(product, twoInstanceRun(product));
      assert.equal(fixtures.ownerOrder(), undefined);
    });
  });

  it("broken twin: a lost key-order row removes the key-only list and keeps the cursor-field list", async () => {
    await withProduct((product) => {
      product.flags.multi = true;
      product.dropped.add("key-z");
    }, async (product) => {
      const { fixtures } = await built(product, twoInstanceRun(product));
      const order = fixtures.ownerOrder();
      assert.ok(order);
      assert.equal(order.keyOnly, undefined);
    });
  });
});

describe("resource reference fixture", () => {
  it("names the stored reference, a grant over the referring field, and two credentials that differ only in the target", async () => {
    await withProduct((product) => (product.flags.multi = true), async (product) => {
      const { fixtures, queryBase } = await built(product, twoInstanceRun(product), { scopes: true });
      const fixture = await fixtures.resourceReferenceFixture?.();
      assert.ok(fixture);
      assert.deepEqual(fixture.referring, { stream: "legacy_referrers", id: "referrer-1", field: "ref" });
      assert.equal(fixture.allowed.referringInstanceId, "zz-client-a");
      assert.deepEqual(fixture.ownerLookup, {
        allowed: { accessToken: "scoped:cin_a", referringInstanceId: "cin_a" },
        restricted: { accessToken: "scoped:cin_b", referringInstanceId: "cin_b" },
        targetInstanceId: "cin_a",
      });
      // The target is read with the grant's own token, so it is named by the client's handle, not the owner's.
      assert.deepEqual(fixture.target, { sourceId: fixture.target.sourceId, stream: "legacy_reference_targets", recordId: "f2", instanceId: "zz-client-a" });
      assert.deepEqual(fixture.restricted.map(({ constraint }) => constraint), ["stream", "time"]);
      assert.deepEqual(fixture.independentLookup?.expectedData, { id: "f2", label: "Reference target", event_at: "2026-04-03T19:00:00-05:00" });
      assert.deepEqual(fixture.allowed.grant.streams, [
        { name: "legacy_referrers", fields: ["id", "ref"] },
        { name: "legacy_reference_targets", fields: ["id"] },
      ]);
      assert.equal(await fixture.sync?.deleteTarget(), true);
      const gone = await request(queryBase, `${queryBase}/streams/legacy_reference_targets/records/f2`, { token: OWNER_TOKEN, query: { instance_id: "cin_a" } });
      assert.equal(gone.status, 404);
      assert.equal(await fixture.sync?.restoreTarget(), true);
      const back = await request(queryBase, `${queryBase}/streams/legacy_reference_targets/records/f2`, { token: OWNER_TOKEN, query: { instance_id: "cin_a" } });
      assert.equal((back.json as { data: { label: string } }).data.label, "Reference target");
    });
  });

  it("carries the run's whole-store copy and restore to the sync controls, read when the case asks (RS-23 loses history by restoring a copy)", async () => {
    await withProduct(() => undefined, async (product) => {
      const copy = { capture: async () => "handle", restore: async () => {} };
      let offered: typeof copy | undefined;
      const { fixtures } = await built(product, runFor(product.origin), { wholeStore: () => offered });
      offered = copy;
      assert.equal((await fixtures.resourceReferenceFixture?.())?.sync?.wholeStore, copy);
    });
  });

  it("broken twin: a run that offers no whole-store copy gives the sync controls none", async () => {
    await withProduct(() => undefined, async (product) => {
      const { fixtures } = await built(product, runFor(product.origin), { wholeStore: () => undefined });
      assert.equal((await fixtures.resourceReferenceFixture?.())?.sync?.wholeStore, undefined);
    });
  });

  it("names the target's source the way the product serves it, so a served reference is compared with the product's own name (4.11-1)", async () => {
    await withProduct(() => undefined, async (product) => {
      const { fixtures } = await built(product, runFor(product.origin), { sourceAlias: "fixture-source" });
      const fixture = await fixtures.resourceReferenceFixture?.();
      assert.equal(fixture?.target.sourceId, "fixture-source");
    });
  });

  it("names a restricted leg: a grant over the referring stream alone, so the reference must come back redacted (4.11-1)", async () => {
    await withProduct(() => undefined, async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      const fixture = await fixtures.resourceReferenceFixture?.();
      assert.deepEqual(fixture?.restricted.map(({ constraint }) => constraint), ["stream", "time"]);
      const [leg] = fixture?.restricted ?? [];
      assert.deepEqual(leg?.grant.streams, [{ name: "legacy_referrers", fields: ["id", "ref"] }]);
    });
  });

  it("the referring stream has a second visible row that sorts first, so the referring row is on the second page of a two-row session", async () => {
    await withProduct((product) => (product.flags.multi = true), async (product) => {
      const { queryBase } = await built(product, twoInstanceRun(product), { scopes: true });
      const listed = await request(queryBase, `${queryBase}/streams/legacy_referrers/records`, { token: OWNER_TOKEN });
      const rows = (listed.json as { data: { id: string; instance_id: string }[] }).data.filter((row) => row.instance_id === "cin_a").map(({ id }) => id);
      assert.deepEqual(rows.sort(), ["referrer-1", "referrer-2"]);
      assert.ok("referrer-2" > "referrer-1", "a default descending key order lists the filler first");
    });
  });

  it("a second instance that serves the copied reference redacted still holds the suite's record, so the owner lookup is arranged", async () => {
    await withProduct((product) => {
      product.flags.multi = true;
      product.flags.redactsReferencesInSecond = true;
    }, async (product) => {
      const { fixtures, seeded } = await built(product, twoInstanceRun(product), { scopes: true });
      assert.ok(seeded.readback.present.has("second/legacy_referrers/referrer-1"));
      assert.equal(seeded.readback.altered.has("second/legacy_referrers/referrer-1"), false);
      const fixture = await fixtures.resourceReferenceFixture?.();
      assert.ok(fixture?.ownerLookup);
    });
  });

  it("broken twin: a second instance that serves another value for the reference is altered, not held", async () => {
    await withProduct((product) => {
      product.flags.multi = true;
      product.flags.redactsReferencesInSecond = "names-another-stream";
    }, async (product) => {
      const { seeded } = await built(product, twoInstanceRun(product), { scopes: true });
      assert.equal(seeded.readback.present.has("second/legacy_referrers/referrer-1"), false);
    });
  });

  it("a product that keeps one instance has the grant leg and no owner lookup", async () => {
    await withProduct(() => undefined, async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      const fixture = await fixtures.resourceReferenceFixture?.();
      assert.ok(fixture?.allowed);
      assert.equal(fixture.ownerLookup, undefined);
    });
  });

  it("two instances and no credential limited to one: the grant leg stays, the owner lookup does not", async () => {
    await withProduct((product) => (product.flags.multi = true), async (product) => {
      const { fixtures } = await built(product, twoInstanceRun(product));
      const fixture = await fixtures.resourceReferenceFixture?.();
      assert.ok(fixture?.allowed);
      assert.equal(fixture.ownerLookup, undefined);
    });
  });

  it("broken twin: a lost referring record or a lost target is a stop naming it, never a fixture on a record that is not there", async () => {
    for (const dropped of ["referrer-1", "referrer-2", "f2"]) {
      await withProduct((product) => {
      product.flags.multi = true;
      product.dropped.add(dropped);
    }, async (product) => {
        const { fixtures } = await built(product, twoInstanceRun(product), { scopes: true });
        await assert.rejects(async () => fixtures.resourceReferenceFixture?.(), stopsNotPresent);
      });
    }
  });
});

describe("exact instant list fixture", () => {
  const ROWS = [
    { instance: 0, id: "i-0", event_at: "2026-01-01T00:00:00Z" },
    { instance: 1, id: "i-1", event_at: "2026-01-01T00:00:00.5Z" },
  ] as const;
  const listOf = async (queryBase: string, handle: string) => {
    // Core's list read names no instance; each row carries its own.
    const reply = await request(queryBase, `${queryBase}/streams/legacy_instants/records`, { token: OWNER_TOKEN });
    return ((reply.json as { data: { id: string; instance_id: string }[] }).data ?? []).filter((row) => row.instance_id === handle).map(({ id }) => id);
  };

  it("puts slot 0 in the instance whose client handle is first by code point, and reads the sort field from the grant", async () => {
    await withProduct((product) => (product.flags.multi = true), async (product) => {
      const { fixtures, queryBase } = await built(product, twoInstanceRun(product));
      const fixture = await fixtures.exactInstantListFixture?.(ROWS);
      assert.ok(fixture);
      // The client's handles are zz-client-a (owner cin_a) and aa-client-b (owner cin_b): slot 0 is the second instance.
      assert.deepEqual(fixture.instanceIds, ["aa-client-b", "zz-client-a"]);
      assert.deepEqual(await listOf(queryBase, "cin_b"), ["i-0"]);
      assert.deepEqual(await listOf(queryBase, "cin_a"), ["i-1"]);
      assert.equal(fixture.sortField, "event_at");
      assert.equal(fixture.perInstance, undefined);
    });
  });

  it("a product that issues no grant over two instances gets one grant per slot", async () => {
    await withProduct((product) => (product.flags.multi = true), async (product) => {
      const { fixtures } = await built(product, twoInstanceRun(product), { fanInRefused: true });
      const fixture = await fixtures.exactInstantListFixture?.(ROWS);
      assert.deepEqual(fixture?.perInstance?.map(({ instanceId }) => instanceId), ["aa-client-b", "zz-client-a"]);
      assert.deepEqual(fixture?.grant.streams, [{ name: "legacy_instants", fields: ["id", "event_at"] }]);
    });
  });

  it("a product that keeps one instance gets no fixture, since its two slots are not two instances", async () => {
    await withProduct(() => undefined, async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      assert.equal(await fixtures.exactInstantListFixture?.(ROWS), null);
    });
  });

  it("broken twin: a product that refuses an instant after the seed gets no fixture, never a half-written one", async () => {
    await withProduct((product) => (product.flags.multi = true), async (product) => {
      const { fixtures } = await built(product, twoInstanceRun(product));
      product.flags.ingestStatus = 422;
      assert.equal(await fixtures.exactInstantListFixture?.(ROWS), null);
    });
  });
});

describe("field refusal fixture", () => {
  it("stages, restores, and stages again without reusing a declaration version", async () => {
    await withProduct((product) => (product.flags.rejectDeclarationEquivocation = true), async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      const fixture = await fixtures.fieldRefusalFixture?.();
      assert.ok(fixture);
      assert.equal((await fixture.stageSchema(false))?.includes(fixture.deniedFields[0]), false);
      await fixtures.restore();
      assert.equal((await fixture.stageSchema(true))?.includes(fixture.deniedFields[0]), true);
      await fixtures.restore();
      const versions = product.declarations.map(({ source }) => source?.version);
      assert.equal(versions.length, 5);
      assert.equal(new Set(versions).size, versions.length);
    });
  });

  it("names a grant over one generated field, and a declaration change that read back shows only the first denied field moving", async () => {
    await withProduct(() => undefined, async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      const fixture = await fixtures.fieldRefusalFixture?.();
      assert.ok(fixture);
      assert.deepEqual(fixture.frozenFields, ["id", "pdpp_fixture_granted"]);
      assert.deepEqual(fixture.deniedFields, ["pdpp_fixture_denied_a", "pdpp_fixture_denied_b"]);
      assert.equal(fixture.withdrawStream, undefined, "the kit declares no withdrawal route, so none is offered");
      const without = await fixture.stageSchema(false);
      assert.ok(without && !without.includes("pdpp_fixture_denied_a") && without.includes("pdpp_fixture_denied_b") && without.includes("pdpp_fixture_granted"));
      const withField = await fixture.stageSchema(true);
      assert.ok(withField?.includes("pdpp_fixture_denied_a"));
      await fixture.stageSchema(false);
      await fixtures.restore();
      const back = await request(`${product.origin}/v1`, `${product.origin}/v1/streams/legacy_field_refusal`, { token: OWNER_TOKEN });
      assert.ok(Object.keys((back.json as { schema: { properties: object } }).schema.properties).includes("pdpp_fixture_denied_a"), "restore puts the seed's declaration back");
    });
  });

  it("broken twin: a product that refuses the revised declaration is a refusal the case sees, not a staged schema", async () => {
    await withProduct(() => undefined, async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      const fixture = await fixtures.fieldRefusalFixture?.();
      assert.ok(fixture);
      product.flags.declarationStatus = 500;
      await assert.rejects(async () => fixture.stageSchema(false), ProductAnswer);
    });
  });

  it("broken twin: a lost record is a stop naming it", async () => {
    await withProduct((product) => product.dropped.add("field-refusal-1"), async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      await assert.rejects(async () => fixtures.fieldRefusalFixture?.(), stopsNotPresent);
    });
  });
});

describe("blob fixture", () => {
  it("reads the cast and extra blobs under their stored handles, including the second instance", async () => {
    await withProduct((product) => {
      product.flags.multi = true;
      product.flags.blobRequiresInstance = true;
    }, async (product) => {
      const run = twoInstanceRun(product);
      const extra = legacySeedExtra();
      const secondId = "second-blob";
      const seeded = await seedResourceCast({
        queryBase: `${product.origin}/v1`,
        run,
        session: { cookie: "session=ok", origin: product.origin },
        extra: {
          ...extra,
          rows: [...extra.rows, { instance: "second", stream: "legacy_blobs", id: secondId, data: { id: secondId, at: "2026-03-01T00:00:00Z", blob_ref: {} } }],
          blobs: [...(extra.blobs ?? []), { instance: "second", stream: "legacy_blobs", id: secondId, field: "blob_ref", contentType: "text/plain", text: "second instance blob" }],
        },
      });
      assert.equal(seeded.fixture.blobs[0]?.instanceId, "cin_a");
      assert.equal(seeded.extraBlobs.find(({ recordId }) => recordId === secondId)?.instanceId, "cin_b");
    });
  });

  it("names the granted blob with its digest, one outside the grant, one outside the projection, one outside the window", async () => {
    await withProduct(() => undefined, async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      const fixture = await fixtures.blobFixture?.();
      assert.ok(fixture);
      assert.equal(fixture.blobId, "blob-for-blob-main");
      assert.equal(fixture.mimeType, "text/plain");
      assert.equal(fixture.digest?.length, "legacy blob: granted\n".length);
      assert.equal(fixture.outOfGrantBlobId, "blob-for-blob-outside");
      assert.equal(fixture.projectionExcluded?.blobId, "blob-for-blob-main-hidden_ref");
      assert.equal(fixture.windowExcluded?.blobId, "blob-for-blob-late");
      assert.deepEqual(fixture.grantRequest.streams, [{ name: "legacy_blobs", fields: ["id", "at", "blob_ref"] }]);
      assert.equal(fixture.windowExcluded?.grantRequest.timeConstraint?.field, "at");
    });
  });

  it("broken twin: a blob the product serves other bytes for is left out, and the blobs it serves as sent stay", async () => {
    await withProduct((product) => (product.flags.blobServedFor = { key: "blob-late", bytes: "other bytes" }), async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      const fixture = await fixtures.blobFixture?.();
      assert.equal(fixture?.blobId, "blob-for-blob-main");
      assert.equal(fixture?.windowExcluded, undefined);
      assert.ok(fixture?.projectionExcluded && fixture.outOfGrantBlobId);
    });
  });

  it("broken twin: a product with no blob upload route gets no blob fixture, and the seed carries on", async () => {
    await withProduct(() => undefined, async (product) => {
      const run = runFor(product.origin);
      const { blobUpload: _upload, ...routes } = run.parameters.routes ?? {};
      const { fixtures, seeded } = await built(product, { ...run, parameters: { ...run.parameters, routes } });
      assert.equal(await fixtures.blobFixture?.(), null);
      assert.deepEqual(seeded.extraBlobs, []);
    });
  });

  it("broken twin: a lost record is a stop naming it", async () => {
    await withProduct((product) => product.dropped.add("blob-main"), async (product) => {
      const { fixtures } = await built(product, runFor(product.origin));
      await assert.rejects(async () => fixtures.blobFixture?.(), stopsNotPresent);
    });
  });
});

describe("the suite's own record writes", () => {
  it("a record the suite adds carries its own key, so a product that checks the key as a member of the data admits it", async () => {
    await withProduct((product) => (product.flags.requiresDataId = true), async (product) => {
      const { queryBase, store, seeded } = await built(product, runFor(product.origin));
      assert.ok(store);
      const { first } = seeded.fixture.cast.instances;
      await store.controls.write?.({ kind: "upsert", stream: "notes", instanceId: first, id: "n7", data: { title: "Seventh", created_at: "2026-04-01T00:00:00Z" } });
      const read = await request(queryBase, `${queryBase}/streams/notes/records/n7`, { token: OWNER_TOKEN });
      assert.equal((read.json as { data: { id: string; title: string } }).data.title, "Seventh");
      assert.equal((read.json as { data: { id: string } }).data.id, "n7");
    });
  });
});

describe("the owner-delete records", () => {
  it("the suite declares a stream of records only the owner-delete cases touch, each read back as written", async () => {
    await withProduct(() => undefined, async (product) => {
      const { seeded } = await built(product, runFor(product.origin));
      const { seededStreamsOf } = await import("../src/harness/seed/cast-seed.ts");
      const disposable = seededStreamsOf(seeded).find((stream) => stream.name === "legacy_disposable");
      assert.equal(disposable?.recordCount, 6);
      assert.deepEqual(disposable?.disposableOwnerRecords?.map(({ id }) => id), ["disp_1", "disp_2", "disp_3", "disp_4", "disp_5", "disp_6"]);
      assert.ok(disposable?.disposableOwnerRecords?.every(({ instanceId }) => instanceId === seeded.fixture.cast.instances.first));
      assert.equal(disposable?.consentTimeFieldFormat, "date-time");
      assert.equal(seededStreamsOf(seeded).find((stream) => stream.name === "notes")?.disposableOwnerRecords, undefined);
    });
  });

  it("broken twin: a record the product dropped is not declared disposable", async () => {
    await withProduct((product) => product.dropped.add("disp_3"), async (product) => {
      const { seeded } = await built(product, runFor(product.origin));
      const { seededStreamsOf } = await import("../src/harness/seed/cast-seed.ts");
      const disposable = seededStreamsOf(seeded).find((stream) => stream.name === "legacy_disposable");
      assert.equal(disposable?.disposableOwnerRecords?.some(({ id }) => id === "disp_3"), false);
    });
  });
});

describe("what the suite knows from its own declaration", () => {
  it("an unnarrowed wildcard request is permitted every field the suite declared for the stream, and a view is one the suite declared", async () => {
    await withProduct(() => undefined, async (product) => {
      const { seeded } = await built(product, runFor(product.origin));
      const { seededStreamsOf } = await import("../src/harness/seed/cast-seed.ts");
      const notes = seededStreamsOf(seeded).find((stream) => stream.name === "notes");
      assert.deepEqual(notes?.expectedUnnarrowedWildcardFields, notes?.fields);
      assert.ok((notes?.expectedUnnarrowedWildcardFields ?? []).length > 1);
      const views = seeded.declaration.streams.find(({ name }) => name === "notes")?.views;
      assert.deepEqual(views, [
        { id: "title", label: "Titles", fields: ["id", "title"] },
        { id: "title-alias", label: "Titles, by another name", fields: ["id", "title"] },
      ]);
    });
  });
});

describe("a stream with a compound primary key", () => {
  it("is declared with both key fields required, and listed among the seeded streams for the owner schema rule (RS-14)", async () => {
    await withProduct(() => undefined, async (product) => {
      const { seeded } = await built(product, runFor(product.origin));
      const compound = seededStreamsOf(seeded).find((stream) => stream.primaryKey.length > 1);
      assert.deepEqual(compound?.primaryKey, ["owner_id", "item_id"]);
      assert.deepEqual(seeded.declaration.streams.find(({ name }) => name === compound?.name)?.required, ["owner_id", "item_id"]);
    });
  });
});
