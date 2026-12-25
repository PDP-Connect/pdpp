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
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { AuthorizationJourney, grantedHandles } from "../src/harness/journey/authorization-journey.ts";
import type { KitParameters } from "../src/harness/kit/kit-config.ts";
import { OwnerPageRefusal } from "../src/harness/owner-page-notice.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { seedResourceCast } from "../src/harness/seed/cast-seed.ts";
import { kitResourceControls, seededRecordsOf } from "../src/harness/seed/record-writes.ts";
import { browserInstalled, type StandIn, SOURCE, OWNER_TOKEN, runFor, standIn, parametersFor } from "./fixtures/kit-stand-in.ts";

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

  it("names the kit, not the product, when the owner's credential or session is refused", async () => {
    const product = await standIn();
    try {
      await assert.rejects(
        seedResourceCast({ queryBase: `${product.origin}/v1`, run: runFor(product.origin) }),
        (error: unknown) => error instanceof CaseStop && /kit\.identities/u.test(JSON.stringify(error.outcome)) && /refused by the declaration route/u.test(JSON.stringify(error.outcome))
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
  async function controlsOf(
    product: StandIn,
    originals?: ReadonlyMap<string, Record<string, unknown>>,
    removedByCases?: readonly { stream: string; id: string; instanceId: string }[],
    addedByCases?: readonly { stream: string; id: string; instanceId: string }[]
  ) {
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const session = await journey.ownerSession();
      return kitResourceControls({ queryBase: `${product.origin}/v1`, run: runFor(product.origin), session, ...(originals && { originals }), ...(removedByCases && { removedByCases }), ...(addedByCases && { addedByCases }) });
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

  it("learns what the product holds from the stream's list when it cannot answer a detail read, and still judges a list it cannot read", async () => {
    const product = await standIn();
    try {
      product.flags.detailStatus = 500;
      const write = (await controlsOf(product))?.controls.write;
      assert.ok(write);
      await write({ kind: "upsert", ...target, id: "odd", data: { id: "odd", title: "kept" } });
      await write({ kind: "remove", ...target, id: "odd" });
      product.flags.detailStatus = 414;
      await write({ kind: "upsert", ...target, id: "long", data: { id: "long", title: "kept" } });
      await write({ kind: "remove", ...target, id: "long" });
      delete product.flags.detailStatus;
      product.flags.detailAnswersOther = true;
      await write({ kind: "upsert", ...target, id: "twice", data: { id: "twice", title: "kept" } });
      await write({ kind: "remove", ...target, id: "twice" });
      product.flags.listStatus = 500;
      await assert.rejects(write({ kind: "upsert", ...target, id: "odd2", data: { id: "odd2", title: "kept" } }), (error: unknown) => error instanceof ProductAnswer);
    } finally {
      await product.close();
    }
  });

  it("puts a removed cast record back and removes a record the cast never held, before the next case", async () => {
    const product = await standIn();
    try {
      const store = await controlsOf(product, new Map([["cin_1\u0000notes\u0000c1", { id: "c1", title: "as seeded" }]]));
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

  it("puts back a record a case removed through the product's own owner route, which the store control never saw", async () => {
    const product = await standIn();
    try {
      const seeded = new Map([
        ["cin_1\u0000notes\u0000d1", { id: "d1", title: "as seeded" }],
        ["cin_1\u0000tags\u0000t1", { id: "t1" }],
      ]);
      assert.deepEqual(seededRecordsOf(seeded, "notes"), [{ ...target, id: "d1" }], "only the records of the stream asked for");
      const store = await controlsOf(product, seeded, seededRecordsOf(seeded, "notes"));
      assert.ok(store?.controls.write);
      await store.controls.write({ kind: "upsert", ...target, id: "d1", data: { id: "d1", title: "as seeded" } });
      await store.restore();
      const read = () => fetch(`${product.origin}/v1/streams/notes/records/d1`, { headers: { authorization: "Bearer owner-token" } });
      const removed = await fetch(`${product.origin}/v1/streams/notes/records/d1`, { method: "DELETE", headers: { authorization: "Bearer owner-token" } });
      assert.ok(removed.status < 300, "the case's own delete took effect");
      assert.equal((await read()).status, 404);
      await store.restore();
      assert.equal((await read()).status, 200, "the record is back before the next case");
    } finally {
      await product.close();
    }
  });

  it("removes a record a case added outside the store control, and leaves the store alone when no case did", async () => {
    const product = await standIn();
    try {
      const other = await controlsOf(product);
      assert.ok(other?.controls.write);
      const store = await controlsOf(product, undefined, undefined, [{ ...target, id: "marker" }]);
      assert.ok(store);
      const read = () => fetch(`${product.origin}/v1/streams/notes/records/marker`, { headers: { authorization: "Bearer owner-token" } });
      await store.restore();
      assert.equal((await read()).status, 404);
      await other.controls.write({ kind: "upsert", ...target, id: "marker", data: { id: "marker", title: "added by a case" } });
      assert.equal((await read()).status, 200);
      await store.restore();
      assert.equal((await read()).status, 404, "the next case reads the seeded list");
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

  it("takes the kit's page session as the owner's session, so the client's requests to the authorization page carry it", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const { addresses, identities, ...rest } = parametersFor();
    const { signIn: _signIn, ...unsigned } = addresses ?? {};
    const parameters = {
      ...rest,
      addresses: unsigned,
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { ...identities, owner: { ...identities?.owner, pageSession: { name: "session", credential: "${OWNER_SESSION}", at: "{as}/" } } },
    } as KitParameters;
    const journey = await AuthorizationJourney.open({ ...runFor(product.origin), parameters, secrets: { ...runFor(product.origin).secrets, OWNER_SESSION: "ok" } });
    try {
      const session = await journey.signedInOwner();
      assert.equal(session?.origin, product.origin);
      assert.ok(session?.cookie.includes("session=ok"), "the Cookie header the owner's browser sends to the page session's origin");
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("presents the page session again after the product started again and printed a new one", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const { addresses, identities, ...rest } = parametersFor();
    const { signIn: _signIn, ...unsigned } = addresses ?? {};
    const parameters = {
      ...rest,
      addresses: unsigned,
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { ...identities, owner: { ...identities?.owner, pageSession: { name: "session", credential: "${OWNER_SESSION}", at: "{as}/" } } },
    } as KitParameters;
    const run = { ...runFor(product.origin), parameters, secrets: { ...runFor(product.origin).secrets, OWNER_SESSION: "first" } };
    const journey = await AuthorizationJourney.open(run);
    try {
      assert.ok((await journey.signedInOwner())?.cookie.includes("session=first"));
      run.secrets.OWNER_SESSION = "second";
      await journey.renewOwnerSession();
      assert.ok((await journey.signedInOwner())?.cookie.includes("session=second"), "the browser holds the new boot's session");
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("stops, never approves for the owner, when no page task matches the page the owner is on", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const parameters = parametersFor();
    const run = { ...runFor(product.origin), parameters: { ...parameters, pages: (parameters.pages ?? []).filter(({ task }) => task === "sign-in") } };
    const journey = await AuthorizationJourney.open(run);
    try {
      await assert.rejects(
        journey.grant([{ name: "notes", fields: ["id"], instanceIds: [] }], { sourceId: SOURCE }),
        (error: unknown) => error instanceof CaseStop && error.outcome.reason.code === "control:kit.pages" &&
          /No page of the browser script matches the page the owner is on\./u.test(error.message)
      );
      assert.equal(product.logins.length, 1, "sign-in completed before the missing review task");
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
        (error: unknown) => error instanceof OwnerPageRefusal && /code invalid_authorization_details/u.test(error.message)
      );
    } finally {
      await journey.close();
      await product.close();
    }
  });
});

describe("the handle a client is served for a cast instance", () => {
  const issued = (name: string, ids: readonly string[]) => ({ streams: [{ name, instance_ids: ids }] });

  it("is read from the grant the product issued for the one instance the suite selected", () => {
    const handles = grantedHandles([{ name: "notes", fields: ["id"], instanceIds: ["cin_1"] }], [issued("notes", ["inst_v1_a"])]);
    assert.deepEqual(handles, { cin_1: "inst_v1_a" });
  });

  it("is read from the grant member of an authorization detail, where Core returns the complete grant", () => {
    const detail = { type: "https://pdpp.dev/data-access", grant: { streams: [{ name: "notes", instance_ids: ["pwi_pairwise"] }] } };
    assert.deepEqual(grantedHandles([{ name: "notes", fields: ["id"], instanceIds: ["cin_1"] }], [detail]), { cin_1: "pwi_pairwise" });
  });

  it("is not guessed when several instances were selected or the product listed several handles", () => {
    assert.equal(grantedHandles([{ name: "notes", fields: ["id"], instanceIds: ["cin_1", "cin_2"] }], [issued("notes", ["h1", "h2"])]), undefined);
    assert.equal(grantedHandles([{ name: "notes", fields: ["id"], instanceIds: ["cin_1"] }], [issued("notes", ["h1", "h2"])]), undefined);
    assert.equal(grantedHandles([{ name: "notes", fields: ["id"], instanceIds: [] }], [issued("notes", ["h1"])]), undefined);
  });

  it("leaves out an instance two streams give different handles to", () => {
    const selection = [
      { name: "notes", fields: ["id"], instanceIds: ["cin_1"] },
      { name: "folders", fields: ["id"], instanceIds: ["cin_1"] },
    ];
    assert.equal(grantedHandles(selection, [issued("notes", ["h1"]), issued("folders", ["h2"])]), undefined);
    assert.deepEqual(grantedHandles(selection, [issued("notes", ["h1"]), issued("folders", ["h1"])]), { cin_1: "h1" });
  });
});
