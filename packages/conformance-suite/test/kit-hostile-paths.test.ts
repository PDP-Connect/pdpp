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
import { AuthorizationJourney, namesWord, visibleText } from "../src/harness/journey/authorization-journey.ts";
import { reviewRefusalAfterPage } from "../src/harness/journey/review-refusal.ts";
import { type KitRun, ownerLifecycleViewsOf, validateKit } from "../src/harness/kit/kit-config.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { seedResourceCast } from "../src/harness/seed/cast-seed.ts";
import { declaredAddress } from "../src/harness/kit/route-template.ts";
import { kitResourceControls } from "../src/harness/seed/record-writes.ts";
import { browserInstalled, lookalike, type parametersFor, runFor, standIn } from "./fixtures/kit-stand-in.ts";

const SOURCE = "https://fixture.invalid/source";
const select = [{ name: "notes", fields: ["id"], instanceIds: [] }];

const kitFault = (error: unknown, where: string, text?: RegExp) =>
  error instanceof CaseStop &&
  JSON.stringify(error.outcome).includes(`control:kit.${where}`) &&
  (text === undefined || text.test(error.outcome.reason.text));

// The signed-in session the product's sign-in page would give: tests that are not about the page do not open one.
const signedIn = (origin: string) => ({ cookie: "session=ok", origin });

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

  // A request object, a request URI or a resource indicator is honoured by a server in place of the suite's own parameters.
  for (const name of ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "authorization_details", "scope", "request", "request_uri", "resource", "claims", "audience", "access_type", "Request_URI"]) {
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
      parameters.addresses = { signIn: "https://elsewhere.invalid/signin" };
    });
    assert.throws(() => validateKit(address), (error: unknown) => kitFault(error, "origin", /address "signIn"/u));
    // A base is a suite-allocated listener or a fixed https origin; an address filled from the run's environment could
    // move after intake (round-2 finding P1-3).
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    for (const base of ["http://127.0.0.1:${PDPP_PORT_HTTP}", "http://127.0.0.1:8080", "{as}/v1"]) {
      const moved = withParameters(run, (parameters) => {
        parameters.addresses = { authorizationServer: base };
      });
      assert.throws(() => validateKit(moved), (error: unknown) => kitFault(error, "origin") || kitFault(error, "template"), base);
    }
    const page = withParameters(run, (parameters) => {
      parameters.pages[0].match = "*";
    });
    assert.throws(() => validateKit(page), (error: unknown) => kitFault(error, "origin", /page task/u));
  });

  it("refuses a name outside the contract's closed lists of addresses, routes and actors, sending nothing", () => {
    for (const [where, edit] of [
      ["addresses", (parameters: Editable) => (parameters.addresses = { authorizationServerDiscovery: "{as}/.well-known/x" })],
      ["routes", (parameters: Editable) => (parameters.routes.recordRemove = { method: "DELETE", url: "{rs}/x/{id}", as: "owner" })],
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      ["identities", (parameters: Editable) => (parameters.identities.admin = { credential: "${OWNER_TOKEN}" })],
    ] as const) {
      assert.throws(() => validateKit(withParameters(run, edit)), (error: unknown) => kitFault(error, where, /does not define/u), where);
    }
  });

  it("mints only the narrow and foreign owners, and only through a declared mint route", () => {
    const owner = withParameters(run, (parameters: Editable) => {
      parameters.identities.owner = { credential: "mint" };
    });
    assert.throws(() => validateKit(owner), (error: unknown) => kitFault(error, "identities", /only ownerNarrow and ownerForeign/u));
    const noRoute = withParameters(run, (parameters: Editable) => {
      parameters.identities.ownerNarrow = { credential: "mint" };
    });
    assert.throws(() => validateKit(noRoute), (error: unknown) => kitFault(error, "identities", /ownerTokenMint/u));
    const minted = withParameters(run, (parameters: Editable) => {
      parameters.identities.ownerNarrow = { credential: "mint" };
      parameters.routes.ownerTokenMint = { method: "POST", url: "{as}/owner/token", as: "owner", body: { source: "{source}" }, returns: { token: "$.token" } };
    });
    assert.doesNotThrow(() => validateKit(minted));
    // The scope is the product's: by instance or by source. A mint route that carries neither mints for no case.
    for (const body of [{ instance: "{instanceId}" }, { source: "{sourceAlias}" }]) {
      const scoped = withParameters(run, (parameters: Editable) => {
        parameters.routes.ownerTokenMint = { method: "POST", url: "{as}/owner/token", as: "owner", body, returns: { token: "$.token" } };
      });
      assert.doesNotThrow(() => validateKit(scoped), JSON.stringify(body));
    }
    const unscoped = withParameters(run, (parameters: Editable) => {
      parameters.routes.ownerTokenMint = { method: "POST", url: "{as}/owner/token", as: "owner", body: { scope: "everything" }, returns: { token: "$.token" } };
    });
    assert.throws(() => validateKit(unscoped), (error: unknown) => kitFault(error, "routes", /\{instanceId\} or \{source\} or \{sourceAlias\}/u));
  });

  it("reads one grant's retained approval and ends one client's grants only with the value that names them", () => {
    const named = withParameters(run, (parameters: Editable) => {
      parameters.routes.grantConsent = { method: "GET", url: "{as}/grants/{grantId}/consent", as: "owner" };
      parameters.routes.ownerClientEnd = { method: "DELETE", url: "{as}/clients/{client.id}/grants", as: "owner" };
    });
    assert.doesNotThrow(() => validateKit(named));
    const anyGrant = withParameters(run, (parameters: Editable) => {
      parameters.routes.grantConsent = { method: "GET", url: "{as}/grants/latest/consent", as: "owner" };
    });
    assert.throws(() => validateKit(anyGrant), (error: unknown) => kitFault(error, "routes", /grantConsent.*\{grantId\}/u));
    const asOperator = withParameters(run, (parameters: Editable) => {
      parameters.routes.ownerClientEnd = { method: "DELETE", url: "{as}/clients/{client.id}/grants", as: "operator" };
    });
    assert.throws(() => validateKit(asOperator), (error: unknown) => kitFault(error, "routes", /ownerClientEnd/u));
  });

  it("reads an owner lifecycle view only on the product's bases, filled from them", () => {
    const view = { url: "{as}/owner/grants", grants: { path: "items", facts: { grantId: "id" } } };
    const declared = withParameters(run, (parameters: Editable) => {
      parameters.ownerLifecycleView = [view];
    });
    assert.doesNotThrow(() => validateKit(declared));
    assert.deepEqual(ownerLifecycleViewsOf(declared), [{ ...view, url: `${String(run.bases.as).replace(/\/$/u, "")}/owner/grants` }]);
    for (const url of ["https://elsewhere.example.test/owner/grants", "{as}/owner/grants?all=1"]) {
      const hostile = withParameters(run, (parameters: Editable) => {
        parameters.ownerLifecycleView = [{ ...view, url }];
      });
      assert.throws(() => validateKit(hostile), (error: unknown) => kitFault(error, "origin", /owner lifecycle view/u), url);
    }
  });

  it("signs the owner in with an injected signer only when the run carries one", () => {
    const signer = withParameters(run, (parameters: Editable) => {
      parameters.identities.owner = { signIn: "signer" };
    });
    assert.throws(() => validateKit(signer), (error: unknown) => kitFault(error, "identities", /signer/u));
    assert.doesNotThrow(() => validateKit({ ...signer, signer: { account: "0x0", sign: async () => "0x" } as unknown as NonNullable<KitRun["signer"]> }));
  });

  it("takes a cookie presentation only with a plain cookie name, a credential reference and no signer", () => {
    for (const owner of [
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      { credential: "${OWNER_TOKEN}", presentation: { kind: "cookie" } },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      { credential: "${OWNER_TOKEN}", presentation: { kind: "cookie", name: "session; Path=/" } },
      { credential: "mint", presentation: { kind: "cookie", name: "session" } },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      { credential: "${OWNER_TOKEN}", signIn: "signer", presentation: { kind: "cookie", name: "session" } },
    ]) {
      const kit = withParameters(run, (parameters: Editable) => {
        parameters.identities.owner = owner;
      });
      assert.throws(() => validateKit(kit), (error: unknown) => kitFault(error, "identities"), JSON.stringify(owner));
    }
    const cookie = withParameters(run, (parameters: Editable) => {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      parameters.identities.owner = { credential: "${OWNER_TOKEN}", presentation: { kind: "cookie", name: "session" } };
    });
    assert.doesNotThrow(() => validateKit(cookie));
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

  for (const [name, flag, text] of [
    ["a query on the authorization endpoint", { authorizeSuffix: "?authorization_details=%5B%5D&state=x" }, /authorization endpoint named by the product's discovery document carries a query/u],
    ["a fragment on the authorization endpoint", { authorizeSuffix: "#x" }, /authorization endpoint named by the product's discovery document carries a query or a fragment/u],
    ["a query on the token endpoint", { tokenSuffix: "?audience=elsewhere" }, /token endpoint named by the product's discovery document carries a query/u],
  ] as const) {
    it(`refuses a discovery document that gives ${name}`, async () => {
      const product = await standIn();
      Object.assign(product.flags, flag);
      try {
        await assert.rejects(AuthorizationJourney.open(runFor(product.origin)), (error: unknown) => kitFault(error, "origin", text));
      } finally {
        await product.close();
      }
    });
  }

  it("refuses an address that carries a user name, whose origin looks declared", () => {
    const origins = new Set(["http://127.0.0.1:9"]);
    assert.throws(() => declaredAddress("http://127.0.0.1:9@elsewhere.invalid/x", origins, "route"), (error: unknown) => kitFault(error, "origin"));
    assert.throws(() => declaredAddress("http://user:secret@127.0.0.1:9/x", origins, "route"), (error: unknown) => kitFault(error, "origin", /user name or password/u));
  });

  it("types nothing, and clicks nothing, on a page of another origin", { skip: !browserInstalled }, async (t) => {
    const product = await standIn();
    t.after(() => product.close());
    const other = await lookalike();
    t.after(() => other.close());
    product.flags.consentOn = other.origin;
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    t.after(() => journey.close());
    await assert.rejects(journey.grant(select, { sourceId: SOURCE }), (error: unknown) => kitFault(error, "pages", /not one of the origins the product declared/u));
    assert.deepEqual(other.posted, [], "nothing was submitted to the other origin");
    assert.equal(product.redirects.length, 0);
  });

  it("does not acquire an owner session for a refusal review that cannot apply", async () => {
    const kit = withParameters(runFor("http://127.0.0.1:9"), (parameters) => {
      parameters.routes.reviewRead = { method: "GET", as: "owner", url: "{as}/review/{sessionId}" };
    });
    const session = async () => assert.fail("The irrelevant review must not acquire an owner session");
    const common = { run: kit, session };
    assert.equal(await reviewRefusalAfterPage({ ...common, selection: select, pagePath: "/review/fixture-session" }), undefined);
    const [stream] = select;
    assert.ok(stream);
    const multiple = [{ ...stream, instanceIds: ["fixture-a", "fixture-b"] }];
    assert.equal(await reviewRefusalAfterPage({ ...common, selection: multiple, pagePath: undefined }), undefined);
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

describe("the owner's pages cannot be steered once a task has begun", () => {
  it("types no secret after a click took the browser to another origin", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const other = await lookalike();
    product.flags.signInLinksTo = other.origin;
    const run = runFor(product.origin);
    const kit = withParameters(run, (parameters) => {
      parameters.pages[0].commands = [["click", "id", "away"], ["text", "id", "pw", "{actor.secret}"], ["click", "id", "go"]];
    });
    const journey = await AuthorizationJourney.open(kit);
    try {
      await assert.rejects(journey.ownerSession(), (error: unknown) => kitFault(error, "pages", /not on an origin the product declared\. The text command did not run and no secret was typed there\./u));
      assert.deepEqual(other.posted, [], "no secret reached the other origin");
    } finally {
      await journey.close();
      await product.close();
      await other.close();
    }
  });

  it("refuses an approve task that types into the consent page", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const kit = withParameters(runFor(product.origin), (parameters) => {
      parameters.pages[1].commands = [["text", "id", "confirm", "anything"], ...parameters.pages[1].commands];
    });
    const journey = await AuthorizationJourney.open(kit);
    try {
      await assert.rejects(journey.grant(select, { sourceId: SOURCE }), (error: unknown) => kitFault(error, "pages", /only the sign-in task may/iu));
      assert.equal(product.redirects.length, 0, "nothing was approved");
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("types a secret that looks like a placeholder as it is (a guard: a validated kit never reaches a second fill pass)", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const run = runFor(product.origin);
    const kit = { ...run, secrets: { ...run.secrets, OWNER_PASSWORD: "open{actor.login}sesame" } };
    const journey = await AuthorizationJourney.open(kit);
    try {
      await journey.ownerSession();
      assert.match(decodeURIComponent(product.logins[0] ?? ""), /password=open\{actor\.login\}sesame/u);
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("does not take a sign-in for done when it ended on another origin", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const other = await lookalike();
    product.flags.loginRedirectsTo = `${other.origin}/welcome`;
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      await assert.rejects(journey.ownerSession(), (error: unknown) => kitFault(error, "pages", /sign-in ended outside the origins the product declared/u));
    } finally {
      await journey.close();
      await product.close();
      await other.close();
    }
  });

  it("refuses a credential reference anywhere but an identity or a client secret", () => {
    for (const change of [
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      (parameters: Editable) => { parameters.routes.ingest.headers = { "x-note": "${OWNER_PASSWORD}" }; },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: as above.
      (parameters: Editable) => { parameters.routes.ingest.url = "{rs}/ingest?k=${OWNER_TOKEN}"; },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: as above.
      (parameters: Editable) => { parameters.routes.ingest.body = { token: "${OWNER_TOKEN}" }; },
    ]) {
      const kit = withParameters(runFor("http://127.0.0.1:9"), change);
      assert.throws(() => validateKit(kit), (error: unknown) => kitFault(error, "template"));
    }
  });

  it("does not put the secret of a malformed address into a message", () => {
    const origins = new Set(["http://127.0.0.1:9"]);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: as above.
    assert.throws(() => declaredAddress("http://[open sesame", origins, "route"), (error: unknown) => kitFault(error, "origin") && !/open sesame/u.test((error as CaseStop).outcome.reason.text));
  });

  it("refuses a page task whose address pattern names a secret", () => {
    const kit = withParameters(runFor("http://127.0.0.1:9"), (parameters) => {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      parameters.pages[0].match = "{as}/signin?k=${OWNER_PASSWORD}";
    });
    assert.throws(() => validateKit(kit), (error: unknown) => kitFault(error, "template", /pages name a/u));
  });
});

describe("a refusal of a well-formed request is the product's answer", () => {
  async function seedWith(change: (product: Awaited<ReturnType<typeof standIn>>) => void) {
    const product = await standIn();
    change(product);
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const session = signedIn(product.origin);
      return await seedResourceCast({ queryBase: `${product.origin}/v1`, run: runFor(product.origin), session });
    } finally {
      await journey.close();
      await product.close();
    }
  }
  const answered = (member: string, status: number) => (error: unknown) =>
    error instanceof ProductAnswer && error.member === member && error.status === status;

  it("keeps a refused declaration, a refused load and a broken owner read as the product's answers", async () => {
    await assert.rejects(seedWith((product) => { product.flags.declarationStatus = 422; }), answered("declarationSubmit", 422));
    await assert.rejects(seedWith((product) => { product.flags.ingestStatus = 500; }), answered("ingest", 500));
    await assert.rejects(seedWith((product) => { product.flags.listStatus = 500; }), answered("ownerRead", 500));
  });

  it("does not go on without the file when the product refuses the blob upload", async () => {
    await assert.rejects(seedWith((product) => { product.flags.blobStatus = 413; }), answered("blobUpload", 413));
  });

  it("goes on without a file only when the kit declares no upload route", async () => {
    const product = await standIn();
    const base = runFor(product.origin);
    const run = withParameters(base, (parameters) => {
      delete parameters.routes.blobUpload;
    });
    const journey = await AuthorizationJourney.open(run);
    try {
      const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session: signedIn(product.origin) });
      assert.deepEqual(seeded.fixture.blobs, []);
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("does not trust a blob name the product cannot serve the suite's bytes under", async () => {
    await assert.rejects(
      seedWith((product) => { product.flags.blobServed = "not the bytes that were sent"; }),
      (error: unknown) => error instanceof CaseStop && JSON.stringify(error.outcome).includes("seed-blob")
    );
  });

  it("keeps a refused record change as the product's answer, and a refused credential as the kit's", async () => {
    const product = await standIn();
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const session = signedIn(product.origin);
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

  it("sends a compound-key record keyed by its components, with no id of its own in the data", async () => {
    const product = await standIn();
    const base = runFor(product.origin);
    const run = withParameters(base, (parameters) => {
      parameters.routes.ingest!.body = { $lines: "records", as: "record", body: { key: "{record.key}", data: "{record.data}" } };
    });
    const journey = await AuthorizationJourney.open(run);
    try {
      const store = kitResourceControls({ queryBase: `${product.origin}/v1`, run, session: signedIn(product.origin) });
      assert.ok(store);
      const id = JSON.stringify(["owner-1", "item-1"]);
      await store.controls.write!({ kind: "upsert", stream: "notes", instanceId: "cin_1", id, data: { owner_id: "owner-1", item_id: "item-1" } });
      const sent = JSON.parse(product.ingested.at(-1)!.split("\n").filter(Boolean).at(-1)!) as { key: unknown; data: Record<string, unknown> };
      assert.deepEqual(sent.key, ["owner-1", "item-1"]);
      assert.equal("id" in sent.data, false);
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("names a removed compound-key record's components in the removal's data", async () => {
    const product = await standIn();
    const base = runFor(product.origin);
    const run = withParameters(base, (parameters) => {
      parameters.routes.ingestDelete = { ...parameters.routes.ingest!, body: { $lines: "records", as: "record", body: { key: "{record.key}", op: "delete", data: "{record.data}" } } };
    });
    const journey = await AuthorizationJourney.open(run);
    try {
      const store = kitResourceControls({ queryBase: `${product.origin}/v1`, run, session: signedIn(product.origin) });
      assert.ok(store);
      const id = JSON.stringify(["owner-1", "item-1"]);
      await store.controls.write!({ kind: "upsert", stream: "notes", instanceId: "cin_1", id, data: { owner_id: "owner-1", item_id: "item-1" } });
      product.ingested.length = 0;
      await store.controls.write!({ kind: "remove", stream: "notes", instanceId: "cin_1", id }).catch((error: unknown) => { if (!String(error instanceof Error ? error.message : JSON.stringify(error)).includes("still holds")) throw error; });
      const sent = JSON.parse(product.ingested.at(-1)!.split("\n").filter(Boolean).at(-1)!) as { data: unknown };
      assert.deepEqual(sent.data, { owner_id: "owner-1", item_id: "item-1" });
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("reads back with the scope the suite built from what it seeded, and nothing else", async () => {
    const product = await standIn();
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      await seedResourceCast({ queryBase: `${product.origin}/v1`, run: runFor(product.origin), session: signedIn(product.origin) });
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
  it("loads and reads back each instance by its own name and handle, never by id alone", async () => {
    const product = await standIn();
    product.flags.multi = true;
    const run = runFor(product.origin, true);
    const journey = await AuthorizationJourney.open(run);
    try {
      const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session: signedIn(product.origin) });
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

  it("does not read the other instance's copy as present when the product dropped it", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.dropped.add("n6");
    const run = runFor(product.origin, true);
    const journey = await AuthorizationJourney.open(run);
    try {
      const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session: signedIn(product.origin) });
      assert.ok(seeded.readback.missing.has("second/notes/n6"));
      assert.ok(seeded.readback.present.has("first/notes/n1"));
    } finally {
      await journey.close();
      await product.close();
    }
  });
});

describe("what a write and a refusal prove", () => {
  const answered = (member: string, status: number) => (error: unknown) =>
    error instanceof ProductAnswer && error.member === member && error.status === status;

  it("takes a 401 from a route that sent no credential as the product's answer, not the kit's", async () => {
    const product = await standIn();
    product.flags.declarationStatus = 401;
    const base = runFor(product.origin);
    const none = withParameters(base, (parameters) => {
      parameters.routes.declarationSubmit.as = "none";
    });
    try {
      await assert.rejects(seedResourceCast({ queryBase: `${product.origin}/v1`, run: none, session: signedIn(product.origin) }), answered("declarationSubmit", 401));
      // The same refusal of an owner credential is a fault in what the kit arranged.
      await assert.rejects(seedResourceCast({ queryBase: `${product.origin}/v1`, run: base, session: signedIn(product.origin) }), (error: unknown) => kitFault(error, "identities"));
    } finally {
      await product.close();
    }
  });

  it("does not count another instance's copy of a record as the write it asked for", async () => {
    const product = await standIn();
    product.flags.multi = true;
    const run = runFor(product.origin, true);
    try {
      const session = signedIn(product.origin);
      const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session });
      const store = kitResourceControls({ queryBase: `${product.origin}/v1`, run, session, originals: seeded.originals });
      assert.ok(store);
      // The product keeps no new write for n1 and answers a read of the second instance with the first one's copy.
      product.dropped.add("n1");
      product.flags.detailIgnoresInstance = true;
      await assert.rejects(
        store.controls.write!({ kind: "upsert", stream: "notes", instanceId: "cin_b", id: "n1", data: { id: "n1", title: "Alpha" } }),
        (error: unknown) => error instanceof CaseStop && JSON.stringify(error.outcome).includes("write-not-applied")
      );
    } finally {
      await product.close();
    }
  });

  // What a single-declared seed keeps: the first instance's records only (the second connection is written elsewhere).
  const firstOnly = (originals: ReadonlyMap<string, Record<string, unknown>>) => new Map([...originals].filter(([key]) => key.startsWith("cin_a\u0000")));

  // A product declared with one instance per source that holds two here (the seed writes a second connection) refuses a
  // detail read naming no instance; the suite asks again naming it, and from then on checks every reply's instance. A row
  // naming another instance is never the record asked about, refused first or not.
  for (const [name, flags, expected] of [
    ["writes and reads back a record of the instance it names", { needs: true }, "applied"],
    ["does not count another instance's copy as the write it asked for", { needs: true, ignores: true }, "write-not-applied"],
    ["does not count another instance's copy answered to a read naming none", { ignores: true }, "write-not-applied"],
    ["keeps a refusal that is not about the instance as the product's answer", { needs: "always" }, "refused"],
    ["does not count a row naming no instance, answered to the read naming it", { needs: true, ignores: true, omits: true }, "write-not-applied"],
  ] as const) {
    it(`single-declared product holding two instances: ${name}`, async () => {
      const product = await standIn();
      product.flags.multi = true;
      try {
        const session = signedIn(product.origin);
        const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run: runFor(product.origin, true), session });
        const store = kitResourceControls({ queryBase: `${product.origin}/v1`, run: runFor(product.origin, false), session, originals: firstOnly(seeded.originals) });
        assert.ok(store);
        if ("needs" in flags) product.flags.detailNeedsInstance = flags.needs;
        if ("ignores" in flags) {
          product.dropped.add("n1");
          product.flags.detailIgnoresInstance = true;
        }
        if ("omits" in flags) product.flags.detailOmitsInstance = true;
        // The other instance's copy holds what is written, so only its instance can tell it apart.
        const held = [...seeded.originals].find(([key]) => key.startsWith("cin_a\u0000") && key.endsWith("\u0000n1"))?.[1];
        const data = "omits" in flags && held ? { ...held, id: "n1" } : { id: "n1", title: "Alpha" };
        const write = store.controls.write!({ kind: "upsert", stream: "notes", instanceId: "cin_b", id: "n1", data });
        if (expected === "applied") return await write;
        await assert.rejects(write, (error: unknown) =>
          expected === "write-not-applied"
            ? error instanceof CaseStop && JSON.stringify(error.outcome).includes("write-not-applied")
            : error instanceof ProductAnswer && error.member === "ownerRead" && error.status === 400 && error.errorCode === "invalid_request"
        );
      } finally {
        await product.close();
      }
    });
  }

  it("single-declared product holding two instances: a transient failure of the named read draws no conclusion about instances", async () => {
    const product = await standIn();
    product.flags.multi = true;
    try {
      const session = signedIn(product.origin);
      const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run: runFor(product.origin, true), session });
      const store = kitResourceControls({ queryBase: `${product.origin}/v1`, run: runFor(product.origin, false), session, originals: firstOnly(seeded.originals) });
      assert.ok(store);
      product.flags.detailNeedsInstance = true;
      product.flags.namedReadStatuses = [503];
      await store.controls.write!({ kind: "upsert", stream: "notes", instanceId: "cin_b", id: "n1", data: { id: "n1", title: "Alpha" } });
      product.detailQueries.length = 0;
      await store.controls.write!({ kind: "upsert", stream: "notes", instanceId: "cin_b", id: "n2", data: { id: "n2", title: "Beta" } });
      assert.equal(product.detailQueries[0]?.has("instance_id"), false, `the next read still names no instance first: ${product.detailQueries.map(String).join(" ; ")}`);
    } finally {
      await product.close();
    }
  });

  it("does not read two rows for one record as the record held as sent", async () => {
    const product = await standIn();
    product.flags.duplicateRows = true;
    const run = runFor(product.origin);
    try {
      const seeded = await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session: signedIn(product.origin) });
      assert.ok(seeded.readback.altered.has("first/notes/n1"));
      assert.equal(seeded.readback.present.has("first/notes/n1"), false);
    } finally {
      await product.close();
    }
  });

  it("does not trust a blob the product serves under another media type", async () => {
    const product = await standIn();
    const run = runFor(product.origin);
    product.flags.blobType = "application/octet-stream";
    try {
      await assert.rejects(
        seedResourceCast({ queryBase: `${product.origin}/v1`, run, session: signedIn(product.origin) }),
        (error: unknown) => error instanceof CaseStop && JSON.stringify(error.outcome).includes("seed-blob")
      );
    } finally {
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
      assert.ok(denied.kind === "refused", "a deny is a refusal");
      const { ran, ...refusal } = denied;
      assert.deepEqual(refusal, { kind: "refused", error: "access_denied" });
      assert.ok(ran, "a completed owner denial keeps the tasks that actually ran");
      assert.deepEqual(ran.map(({ task }) => task), ["sign-in", "deny"]);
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

  it("does not count a name the owner cannot read as shown on the consent page", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    product.flags.consentHidesNames = true;
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      await assert.rejects(journey.grant(select, { sourceId: SOURCE }), (error: unknown) => kitFault(error, "pages", /final decision page did not show a label for every requested stream/u));
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("takes the source a consent page binds the decision to in its own markup, shown by a display name", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    product.flags.consentBindsSourceInMarkup = true;
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const outcome = await journey.grant(select, { sourceId: SOURCE });
      assert.ok(outcome.grantId);
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("reads a page the way its owner does: no markup, scripts, comments or partial words", () => {
    const page = `<head><title>notes</title></head><!-- notes --><script>notes</script><style>.notes{}</style><p title="notes">Share <b>footnotes</b> and notes_archive</p>`;
    assert.equal(namesWord(visibleText(page).toLowerCase(), "notes"), false);
    assert.equal(namesWord(visibleText(`${page}<li>Notes</li>`).toLowerCase(), "notes"), true);
    assert.equal(namesWord("share fixture-source.", "fixture-source"), true);
  });

  it("does not use an approval given on a consent page that does not show what the case asked for", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    product.flags.consentOmits = true;
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      await assert.rejects(journey.grant(select, { sourceId: SOURCE }), (error: unknown) => kitFault(error, "pages", /final decision page did not show a label for every requested stream/u));
    } finally {
      await journey.close();
      await product.close();
    }
  });
});
