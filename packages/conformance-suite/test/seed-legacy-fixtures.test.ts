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
import { seedResourceCast } from "../src/harness/seed/cast-seed.ts";
import { legacySeedExtra } from "../src/harness/seed/legacy-extras.ts";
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

async function built(product: StandIn, run: KitRun, options: { scopes?: boolean; fanInRefused?: boolean; fullCredential?: boolean } = {}) {
  const journey = await AuthorizationJourney.open(run);
  try {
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
    const fixtures = legacyFixtures({
      grant: grantFor(options.fanInRefused),
      multiInstance: run.multiInstance,
      ownerToken: OWNER_TOKEN,
      ownerScope: () => scope,
      queryBase,
      seeded,
      ...(store && { write: store.controls.write as NonNullable<typeof store.controls.write> }),
    });
    return { fixtures, queryBase, seeded, store };
  } finally {
    await journey.close();
  }
}

const stopsNotPresent = (error: unknown) => error instanceof CaseStop && /seed-not-present/u.test(JSON.stringify(error.outcome));
const withProduct = async (flags: (product: StandIn) => void, body: (product: StandIn) => Promise<void>) => {
  const product = await standIn();
  flags(product);
  try {
    await body(product);
  } finally {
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
      assert.deepEqual(fixture.target, { sourceId: fixture.target.sourceId, stream: "folders", recordId: "f2", instanceId: "cin_a" });
      assert.equal(await fixture.sync?.deleteTarget(), true);
      const gone = await request(queryBase, `${queryBase}/streams/folders/records/f2`, { token: OWNER_TOKEN, query: { instance_id: "cin_a" } });
      assert.equal(gone.status, 404);
      assert.equal(await fixture.sync?.restoreTarget(), true);
      const back = await request(queryBase, `${queryBase}/streams/folders/records/f2`, { token: OWNER_TOKEN, query: { instance_id: "cin_a" } });
      assert.equal((back.json as { data: { name: string } }).data.name, "Work");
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
    for (const dropped of ["referrer-1", "f2"]) {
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
    const reply = await request(queryBase, `${queryBase}/streams/legacy_instants/records`, { token: OWNER_TOKEN, query: { instance_id: handle } });
    return ((reply.json as { data: { id: string }[] }).data ?? []).map(({ id }) => id);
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
