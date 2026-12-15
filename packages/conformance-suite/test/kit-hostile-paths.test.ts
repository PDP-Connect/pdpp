// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a product's kit can and cannot steer, and what is the product's own answer. A kit supplies addresses, routes,
// page tasks and a few names; it never changes what the suite asks, where the suite sends a credential or types a
// secret, or what the suite concludes. A well-formed request the product refuses is the product's answer, kept with
// its exchange; a credential, address or page the kit got wrong is a stop that names the kit.
//
// Protected risk: a kit (or a hostile product) that steers the authorization request, collects a credential or a
// typed secret, or turns the product's refusal into a quiet "not run".

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import { type KitRun, validateKit } from "../src/harness/kit/kit-config.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { seedResourceCast } from "../src/harness/seed/cast-seed.ts";
import { kitResourceControls } from "../src/harness/seed/record-writes.ts";
import { browserInstalled, lookalike, type parametersFor, runFor, standIn } from "./fixtures/kit-stand-in.ts";

const SOURCE = "https://fixture.invalid/source";
const select = [{ name: "notes", fields: ["id"], instanceIds: [] }];

const kitFault = (error: unknown, where: string, text?: RegExp) =>
  error instanceof CaseStop &&
  JSON.stringify(error.outcome).includes(`control:kit.${where}`) &&
  (text === undefined || text.test(error.outcome.reason.text));

// A copy of the kit's parameters that a test may change member by member.
// biome-ignore lint/suspicious/noExplicitAny: the kit's parameters are read-only; a hostile kit is written by hand here.
type Editable = Record<string, any>;
const withParameters = (run: KitRun, change: (parameters: Editable) => void): KitRun => {
  const parameters = structuredClone(run.parameters) as unknown as Editable;
  change(parameters);
  return { ...run, parameters: parameters as unknown as ReturnType<typeof parametersFor> };
};

describe("what a kit may not steer, refused before anything is sent", () => {
  const run = runFor("http://127.0.0.1:9");

  for (const name of ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "authorization_details", "scope"]) {
    it(`refuses an authorization entry that sets ${name}`, () => {
      const kit = withParameters(run, (parameters) => {
        parameters.authorizationEntry = { flow: "authorization-code", parameters: { [name]: "x" } };
      });
      assert.throws(() => validateKit(kit), (error: unknown) => kitFault(error, "authorizationEntry"));
    });
  }

  it("lets an entry parameter the suite does not own through", () => {
    const kit = withParameters(run, (parameters) => {
      parameters.authorizationEntry = { flow: "authorization-code", parameters: { prompt: "consent" } };
    });
    assert.doesNotThrow(() => validateKit(kit));
  });

  it("refuses a route, an address or a page that does not start at a declared origin", () => {
    const route = withParameters(run, (parameters) => {
      parameters.routes.ingest.url = "https://elsewhere.invalid/ingest";
    });
    assert.throws(() => validateKit(route), (error: unknown) => kitFault(error, "origin", /route "ingest"/u));
    const address = withParameters(run, (parameters) => {
      parameters.addresses = { authorizationServerDiscovery: "https://elsewhere.invalid/.well-known/x" };
    });
    assert.throws(() => validateKit(address), (error: unknown) => kitFault(error, "origin", /address/u));
    const page = withParameters(run, (parameters) => {
      parameters.pages[0].match = "*";
    });
    assert.throws(() => validateKit(page), (error: unknown) => kitFault(error, "origin", /page task/u));
  });

  it("refuses an owner-read scope that is a Core query member, a literal, or a secret", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    for (const scope of [{ cursor: "{source}" }, { connector_id: "somebody-else" }, { connector_id: "${OWNER_TOKEN}" }, { Limit: "{source}" }]) {
      const kit = withParameters(run, (parameters) => {
        parameters.ownerReadScope = scope;
      });
      assert.throws(() => validateKit(kit), (error: unknown) => kitFault(error, "ownerReadScope"), JSON.stringify(scope));
    }
  });
});

describe("where the suite sends a credential, and where it types a secret", () => {
  it("never opens the journey on a discovery address or endpoint outside the declared origins", async () => {
    const product = await standIn();
    const other = await lookalike();
    try {
      product.flags.authorizeOn = other.origin;
      await assert.rejects(AuthorizationJourney.open(runFor(product.origin)), (error: unknown) =>
        kitFault(error, "origin", /authorization endpoint named by the product's discovery document/u)
      );
    } finally {
      await product.close();
      await other.close();
    }
  });

  it("types nothing, and clicks nothing, on a page of another origin", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const other = await lookalike();
    product.flags.consentOn = other.origin;
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      await assert.rejects(journey.grant(select, { sourceId: SOURCE }), (error: unknown) => kitFault(error, "pages", /not one of the origins the product declared/u));
      assert.deepEqual(other.posted, [], "nothing was submitted to the other origin");
      assert.equal(product.redirects.length, 0);
    } finally {
      await journey.close();
      await product.close();
      await other.close();
    }
  });

  it("does not take a sign-in for done because the sign-in page lost its field", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    product.flags.loginBroken = true;
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      await assert.rejects(journey.ownerSession(), (error: unknown) => kitFault(error, "pages", /sign-in task did not sign the owner in/u));
    } finally {
      await journey.close();
      await product.close();
    }
  });
});

describe("a refusal of a well-formed request is the product's answer", () => {
  async function seedWith(change: (product: Awaited<ReturnType<typeof standIn>>) => void) {
    const product = await standIn();
    change(product);
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const session = await journey.ownerSession();
      return await seedResourceCast({ queryBase: `${product.origin}/v1`, run: runFor(product.origin), session });
    } finally {
      await journey.close();
      await product.close();
    }
  }
  const answered = (member: string, status: number) => (error: unknown) =>
    error instanceof ProductAnswer && error.member === member && error.status === status;

  it("keeps a refused declaration, a refused load and a broken owner read as the product's answers", { skip: !browserInstalled }, async () => {
    await assert.rejects(seedWith((product) => { product.flags.declarationStatus = 422; }), answered("declarationSubmit", 422));
    await assert.rejects(seedWith((product) => { product.flags.ingestStatus = 500; }), answered("ingest", 500));
    await assert.rejects(seedWith((product) => { product.flags.listStatus = 500; }), answered("ownerRead", 500));
  });

  it("does not go on without the file when the product refuses the blob upload", { skip: !browserInstalled }, async () => {
    await assert.rejects(seedWith((product) => { product.flags.blobStatus = 413; }), answered("blobUpload", 413));
  });

  it("goes on without a file only when the kit declares no upload route", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const base = runFor(product.origin);
    const run = withParameters(base, (parameters) => {
      delete parameters.routes.blobUpload;
    });
    const journey = await AuthorizationJourney.open(run);
    try {
      const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session: await journey.ownerSession() });
      assert.deepEqual(seeded.fixture.blobs, []);
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("does not trust a blob name the product cannot serve the suite's bytes under", { skip: !browserInstalled }, async () => {
    await assert.rejects(
      seedWith((product) => { product.flags.blobServed = "not the bytes that were sent"; }),
      (error: unknown) => error instanceof CaseStop && JSON.stringify(error.outcome).includes("seed-blob")
    );
  });

  it("keeps a refused record change as the product's answer, and a refused credential as the kit's", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const session = await journey.ownerSession();
      const store = kitResourceControls({ queryBase: `${product.origin}/v1`, run: runFor(product.origin), session });
      assert.ok(store);
      product.flags.ingestStatus = 409;
      await assert.rejects(
        store.controls.write!({ kind: "upsert", stream: "notes", instanceId: "cin_1", id: "w1", data: { id: "w1" } }),
        answered("ingest", 409)
      );
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("reads back with the scope the suite built from what it seeded, and nothing else", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      await seedResourceCast({ queryBase: `${product.origin}/v1`, run: runFor(product.origin), session: await journey.ownerSession() });
      assert.ok(product.listQueries.length > 0);
      for (const query of product.listQueries) {
        assert.deepEqual([...query.keys()].sort(), ["connector_id", "limit"]);
        assert.equal(query.get("connector_id"), "fixture-source");
      }
    } finally {
      await journey.close();
      await product.close();
    }
  });
});

describe("a product that keeps two instances of the source", () => {
  it("loads and reads back each instance by its own name and handle, never by id alone", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    product.flags.multi = true;
    const run = runFor(product.origin, true);
    const journey = await AuthorizationJourney.open(run);
    try {
      const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session: await journey.ownerSession() });
      assert.equal(seeded.handle, "cin_a");
      assert.deepEqual(seeded.fixture.cast.instances.second, "cin_b");
      // The shared record `n1` is two records, one in each instance, and each is held as that instance's own.
      assert.ok(seeded.readback.present.has("first/notes/n1"));
      assert.ok(seeded.readback.present.has("second/notes/n1"));
      assert.ok(seeded.readback.present.has("second/notes/n6"));
      assert.ok(!seeded.readback.present.has("first/notes/n6"));
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("does not read the other instance's copy as present when the product dropped it", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.dropped.add("n6");
    const run = runFor(product.origin, true);
    const journey = await AuthorizationJourney.open(run);
    try {
      const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session: await journey.ownerSession() });
      assert.ok(seeded.readback.missing.has("second/notes/n6"));
      assert.ok(seeded.readback.present.has("first/notes/n1"));
    } finally {
      await journey.close();
      await product.close();
    }
  });
});

describe("the owner's decision, and what the suite kept of it", () => {
  it("tells a deny that ends in an error redirect from an approve that ends in one", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    product.flags.decideError = true;
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const denied = await journey.decide(select, { sourceId: SOURCE, decision: "deny" });
      assert.deepEqual(denied, { kind: "refused", error: "access_denied" });
      await assert.rejects(
        journey.grant(select, { sourceId: SOURCE }),
        (error: unknown) => error instanceof ProductAnswer && error.member === "issueGrant"
      );
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("keeps the tasks it ran, where the browser ended, and the consent page before and after the decision", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const grant = await journey.grant(select, { sourceId: SOURCE });
      const pages = grant.ownerPages;
      assert.ok(pages);
      assert.deepEqual(pages.ran.map(({ task }) => task), ["sign-in", "approve"]);
      assert.equal(pages.ran[1]?.commands.length, 2);
      assert.equal(pages.finalOrigin.startsWith("http://127.0.0.1:"), true);
      assert.deepEqual(pages.captures.map(({ phase }) => phase), ["before", "after"]);
      assert.match(pages.captures[0]?.html ?? "", /notes from fixture-source/u);
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("does not use an approval given on a consent page that does not show what the case asked for", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    product.flags.consentOmits = true;
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      await assert.rejects(journey.grant(select, { sourceId: SOURCE }), (error: unknown) => kitFault(error, "pages", /does not show what the case asked for/u));
    } finally {
      await journey.close();
      await product.close();
    }
  });
});
