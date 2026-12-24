// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The version 3 intake cross-checks against the contract's refusal set: every document the contract says an intake
// cross-check refuses is refused, every document it says intake accepts as incomplete reads incomplete, every document
// that only a run-time rule or a printed condition answers is accepted, and the four example kits are accepted and
// ready for review. Documents the schema refuses are test/contract-schema-3.test.ts's.
//
// Protected risk: a hostile kit that the contract promises to stop before anything starts reaches a run, or a valid
// kit is refused by a check the contract does not state.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { IntakeRefusal, intake } from "../src/run/intake.ts";
import { type Discovery, type IntakeWorld, PROBE_ITEMS, reviewContract3 } from "../src/run/intake-3.ts";

type Json = Record<string, unknown>;
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as Json;

// The test world the refusal set was written against (CONTRACT-ROUND5 section 4, step 1): the suite's own commit, an
// anchor that resolves, the kit's own files, the statement list, and every probe written.
const SUITE_PIN = "0000000000000000000000000000000000000001";
const OUTSIDE: Readonly<Record<string, string>> = {
  "git-tag https://example.test/data-server.git v2.4.0": "1111111111111111111111111111111111111111",
};
const KIT_FILES = ["launch", "launch.mjs", "run-connector", "drive"];
const DISCOVERY: Discovery = {
  "authorization-server": {
    issuer: "{as}",
    authorization_endpoint: "{as}/authorize",
    token_endpoint: "{as}/token",
    grant_types_supported: ["authorization_code", "refresh_token"],
    revocation_endpoint: "{as}/revoke",
    token_endpoint_auth_methods_supported: [],
  },
  "resource-server": { resource: "{rs}", authorization_servers: ["{as}"], sources: ["notes"] },
};

const io = read("../schema/adapter-io-3.schema.json");
const ajv = new Ajv2020({ allErrors: true, strict: false });
ajv.addSchema(io);
const resultSummary = ajv.getSchema(`${String(io.$id)}#/$defs/resultSummary`);

function worldOf(document: Json): IntakeWorld {
  const outside = (document.outside ?? OUTSIDE) as Record<string, string>;
  return {
    suitePin: SUITE_PIN,
    ...(document.discovery !== undefined && { discovery: document.discovery as Discovery }),
    resolveAnchor: (key) => outside[key],
    isKitFile: (path) => ((document.kitFiles as string[] | undefined) ?? KIT_FILES).includes(path),
    ...(document.fetched !== undefined && { fetched: document.fetched as Json }),
    resultSummaryError: (value) => (resultSummary?.(value) ? undefined : (resultSummary?.errors?.[0]?.message ?? "invalid")),
    statementList: new Set(["core.secret-at-rest"]),
    ...(document.statements !== undefined && { statements: document.statements as string[] }),
    probesWritten: new Set((document.probesWritten as string[] | undefined) ?? PROBE_ITEMS),
  };
}

describe("version 3 intake", () => {
  for (const kit of ["server", "client", "runtime", "publisher"]) {
    it(`accepts the ${kit} example kit, ready for review`, () => {
      const declaration = read(`../examples/adapter-3/${kit}/declaration.json`);
      const parameters = read(`../examples/adapter-3/${kit}/parameters.json`);
      const review = reviewContract3(declaration, parameters, worldOf(kit === "server" ? { discovery: DISCOVERY } : {}));
      assert.deepEqual(review.refusals, []);
      assert.deepEqual(review.gaps, []);
      assert.equal(review.readiness, "ready-for-review");
    });
  }

  it("accepts a single declaration document wrapper and refuses duplicate, foreign or missing document values", () => {
    const declaration = read("../examples/adapter-3/server/declaration.json");
    const parameters = read("../examples/adapter-3/server/parameters.json");
    const check = (body: unknown) => reviewContract3(declaration, {
      ...parameters,
      routes: { ...(parameters.routes as Json), declarationDocumentSubmit: { method: "POST", url: "{as}/admin/declarations", as: "operator", body } },
    }, worldOf({ discovery: DISCOVERY })).refusals;
    assert.deepEqual(check({ name: "{document.display.name}", nested: { doc: "{document}" }, streams: "{document.streams?}" }), []);
    assert.match(check({ a: "{document}", b: "{document}" }).join("\n"), /exactly one/);
    assert.match(check({ doc: "{document}", owner: "{ownerSubject}" }).join("\n"), /allowed declaration-derived values|not allowed/);
    assert.match(check({ label: "fixed" }).join("\n"), /exactly one/);
    assert.match(check({ nested: [{ doc: "{document}" }] }).join("\n"), /outside arrays/);
  });

  it("refuses a source alias that gives two suite sources one identity", () => {
    const declaration = read("../examples/adapter-3/server/declaration.json");
    const parameters = read("../examples/adapter-3/server/parameters.json");
    const collide = (aliases: Json) => reviewContract3(declaration, { ...parameters, sourceAliases: aliases }, worldOf({})).refusals.join("\n");
    // The selection source is left unaliased, so it keeps its own id; the fixture source may not be mapped onto it.
    assert.match(collide({ "https://fixture.invalid/source": "https://pdpp-conformance.invalid/source/selection" }), /names another suite source/u);
    assert.doesNotMatch(collide({ "https://fixture.invalid/source": "https://registry.example/notes" }), /names another suite source|share one/u);
    assert.doesNotMatch(collide({ "https://fixture.invalid/source": "https://fixture.invalid/source" }), /names another suite source/u);
  });

  it("ships the launcher the client example names, passing intake", () => {
    const declaration = read("../examples/adapter-3/client/declaration.json");
    const parameters = read("../examples/adapter-3/client/parameters.json");
    const review = reviewContract3(declaration, parameters, worldOf({}));
    assert.deepEqual(review.refusals, []);
    assert.equal(review.readiness, "ready-for-review");
    const launcher = (parameters.launcher as Json).command as string[];
    assert.deepEqual(launcher, ["./launch.mjs"]);
    assert.ok(existsSync(new URL("../examples/adapter-3/client/launch.mjs", import.meta.url)), "launch.mjs exists");
  });

  const negatives = readdirSync(new URL("../examples/adapter-3/negative/", import.meta.url))
    .filter((name) => name.endsWith(".json"))
    .map((name) => ({ name, document: read(`../examples/adapter-3/negative/${name}`) }))
    .filter(({ document }) => document.expect !== "schema" && document.io === undefined);

  it("has the refusal set's intake, incomplete, no-pass and condition documents", () => {
    assert.ok(negatives.length >= 50, `found ${negatives.length}`);
  });

  for (const { name, document } of negatives) {
    const expect = String(document.expect);
    it(`${expect.startsWith("condition") ? "prints" : expect === "intake" ? "refuses" : "accepts"} ${name}: ${String(document.trick)}`, () => {
      const review = reviewContract3(obj(document.declaration), obj(document.parameters), worldOf(document));
      if (expect === "intake") {
        assert.ok(review.refusals.length > 0, "intake accepted a document the contract says it refuses");
        return;
      }
      assert.deepEqual(review.refusals, []);
      if (expect === "incomplete") {
        assert.equal(review.readiness, "incomplete");
        return;
      }
      // A hosted server kit always carries the lifetime gap (H3: no launcher, so no lifetimes and no clock); the
      // condition documents check that nothing else is a gap.
      assert.deepEqual(review.gaps.filter((gap) => !gap.startsWith("no lifetime control: a hosted kit")), []);
      if (expect.startsWith("condition ")) {
        assert.ok(review.conditions.includes(expect.slice("condition ".length)), `conditions ${review.conditions.join(",")}`);
      }
    });
  }

  it("reports no lifetime control for a hosted server kit: it has no launcher, so no lifetimes and no clock (H3)", () => {
    const document = read("../examples/adapter-3/negative/f7-hosted-echoed-mark.json");
    const review = reviewContract3(obj(document.declaration), obj(document.parameters), worldOf(document));
    assert.ok(review.gaps.some((gap) => gap.startsWith("no lifetime control: a hosted kit")), review.gaps.join("; "));
    assert.equal(review.readiness, "incomplete");
  });

  it("prints C2 when the run may not resolve anchors, even for an anchored kit", () => {
    const declaration = read("../examples/adapter-3/server/declaration.json");
    const parameters = read("../examples/adapter-3/server/parameters.json");
    const { resolveAnchor: _resolved, ...offline } = worldOf({ discovery: DISCOVERY });
    assert.ok(reviewContract3(declaration, parameters, offline).conditions.includes("C2"));
  });
});

describe("version 3 intake of an owner who approves by the product's own routes", () => {
  const decision = { method: "POST", url: "{as}/api/decide", as: "owner", body: { session: "{sessionId}", decision: "{decision}", digest: "{reviewDigest?}", choices: "{ownerChoices?}", expires_at: "{ownerExpiresAt?}", language: "{ownerLanguage?}" } };
  const request = {
    method: "POST",
    url: "{as}/api/authorize",
    as: "none",
    body: { client_id: "{clientId}", redirect_uri: "{redirectUri}", state: "{state}", code_challenge: "{codeChallenge}", code_challenge_method: "{codeChallengeMethod}", response_type: "{responseType}", authorization_details: "{authorizationDetails}", client_display: "{request.client_display?}", grant_version: "{grantVersion?}" },
  };
  const reviewOf = (routes: Json, addresses: Json = {}) => {
    const declaration = read("../examples/adapter-3/server/declaration.json");
    const parameters = read("../examples/adapter-3/server/parameters.json");
    const document = { ...parameters, addresses: { ...(parameters.addresses as Json), ...addresses }, routes: { ...(parameters.routes as Json), ...routes } };
    return reviewContract3(declaration, document, worldOf({ discovery: DISCOVERY })).refusals.join("\n");
  };

  it("accepts the owner's choices, the grant version, the client's other request parameters and the review address", () => {
    const refusals = reviewOf({ reviewDecision: decision, authorizeRequest: request }, { reviewEntry: "{as}/review/{sessionId}" });
    assert.doesNotMatch(refusals, /ownerChoices|ownerExpiresAt|ownerLanguage|grantVersion|request\.client_display|reviewEntry/u);
  });

  it("accepts the client's ui_locales preference in the pushed request", () => {
    const pushed = { ...request, url: "{as}/api/par", body: { client_id: "{clientId}", ui_locales: "{uiLocales?}" } };
    assert.doesNotMatch(reviewOf({ pushedRequest: pushed }), /uiLocales/u);
  });

  it("accepts a mint that leaves the connection out when the suite asks for the whole source", () => {
    const mint = { method: "POST", url: "{as}/owner/token", as: "owner", body: { source_id: "{sourceAlias}", instance_id: "{instanceId?}" }, returns: { token: "$.access_token" } };
    assert.doesNotMatch(reviewOf({ ownerTokenMint: mint }), /instanceId/u);
  });

  it("refuses a client request parameter on any route but the request route, and a review address without the session", () => {
    assert.match(reviewOf({ reviewDecision: { ...decision, body: { ...decision.body, display: "{request.client_display?}" } } }), /request\.client_display/u);
    // The schema, which intake reads before these cross-checks, holds the review address to the session.
    const addresses = (read("../schema/adapter-parameters-3.schema.json").properties as Json).addresses as { properties: Record<string, { allOf: { pattern?: string }[] }> };
    const pattern = new RegExp(addresses.properties.reviewEntry?.allOf.find((part) => part.pattern)?.pattern ?? "^$", "u");
    assert.equal(pattern.test("{as}/review"), false);
    assert.equal(pattern.test("{as}/review/{sessionId}"), true);
  });
});

describe("version 3 intake of the final review's disclosure statements", () => {
  const reviewOf = (extra: Json) => {
    const declaration = read("../examples/adapter-3/server/declaration.json");
    const parameters = read("../examples/adapter-3/server/parameters.json");
    return reviewContract3(declaration, { ...parameters, ...extra }, worldOf({ discovery: DISCOVERY })).refusals.join("\n");
  };
  const show = (regions: string[]) => ({
    pages: [{ task: "show", match: "{app}/review*", commands: regions.map((region) => ["capture", region, "#statements", "text"]) }],
  });

  it("accepts regions the show task captures and patterns that compile", () => {
    const refusals = reviewOf({ ...show(["held"]), disclosure: { regions: ["held"], facets: { "deletion-any-time": ["ask for deletion at any time"] } } });
    assert.doesNotMatch(refusals, /disclosure/u);
  });

  it("refuses a region the show task does not capture, and a pattern that is not a regular expression", () => {
    assert.match(reviewOf({ ...show(["other"]), disclosure: { regions: ["held"], facets: {} } }), /disclosure region held is not captured by the show task/u);
    assert.match(reviewOf({ ...show(["held"]), disclosure: { regions: ["held"], facets: { "deletion-any-time": ["("] } } }), /disclosure facet deletion-any-time has a pattern/u);
  });
});

describe("version 3 intake of the owner-history and ending routes", () => {
  const reviewOf = (routes: Json) => {
    const declaration = read("../examples/adapter-3/server/declaration.json");
    const parameters = read("../examples/adapter-3/server/parameters.json");
    return reviewContract3(declaration, { ...parameters, routes: { ...(parameters.routes as Json), ...routes } }, worldOf({ discovery: DISCOVERY })).refusals.join("\n");
  };
  const operator = (body: Json) => ({ method: "POST", url: "{as}/api/admin/grants/{grantId}/end", as: "operator", body });

  it("accepts the operator's reason in a security ending, and refuses it on any other route", () => {
    assert.doesNotMatch(reviewOf({ securityEnd: operator({ reason: "{reason}" }) }), /reason/u);
    assert.match(reviewOf({ clientEnd: operator({ reason: "{reason}" }) }), /\{reason\} not allowed in the body of route clientEnd/u);
  });

  it("places {instanceId} where {instance} goes: in a seed route, never in the sign-in route", () => {
    const ingest = { method: "POST", url: "{as}/api/sources/{source}/instances/{instanceId}/records", as: "owner", body: { records: "{records}" } };
    assert.doesNotMatch(reviewOf({ ingest }), /instanceId/u);
    assert.match(reviewOf({ signIn: { method: "POST", url: "{as}/login/{instanceId}", as: "none", body: { login: "{actor.login}" } } }), /\{instanceId\} not allowed in the URL of route signIn/u);
  });

  it("accepts the client's display name in the body of the pushed request", () => {
    const pushed = { method: "POST", url: "{as}/oauth/par", as: "none", body: { client_display: "{request.client_display?}", requests: [{ source_id: "{authorizationDetails.0.source.id}" }] } };
    assert.doesNotMatch(reviewOf({ pushedRequest: pushed }), /request\.client_display/u);
  });

  it("accepts the erase timing in the body of grantErase only, as {timing} or {advance}", () => {
    const erase = { method: "POST", url: "{as}/api/grants/{grantId}/erase", as: "owner", body: { advance: "{advance}", timing: "{timing}" } };
    assert.doesNotMatch(reviewOf({ grantErase: erase }), /advance|timing/u);
    assert.match(reviewOf({ grantEnd: { ...erase, url: "{as}/api/grants/{grantId}/end" } }), /\{advance\} not allowed in the body of route grantEnd/u);
  });

  it("accepts a member of the authorization details by its path, where the whole value goes", () => {
    const pushed = { method: "POST", url: "{as}/oauth/par", as: "none", body: { requests: [{ source_id: "{authorizationDetails.0.source.id}" }] } };
    assert.doesNotMatch(reviewOf({ pushedRequest: pushed }), /authorizationDetails/u);
    assert.match(reviewOf({ grantEnd: { method: "POST", url: "{as}/api/grants/{grantId}/end", as: "owner", body: { s: "{authorizationDetails.0.source.id}" } } }), /authorizationDetails\.0\.source\.id/u);
  });

  it("refuses an explicit absence when the lifecycle control is bound", () => {
    const declaration = read("../examples/adapter-3/server/declaration.json");
    const parameters = read("../examples/adapter-3/server/parameters.json");
    const result = reviewContract3(
      { ...declaration, notOffered: [{ action: "lifecycle.disable-token", reason: "the fixture does not offer this control" }] },
      { ...parameters, routes: { ...parameters.routes as Json, tokenDisable: { as: "operator", method: "POST", url: "{as}/disable" } } },
      worldOf({})
    );
    assert.match(result.refusals.join("\n"), /lifecycle\.disable-token is both bound and not offered/u);
  });

  it("refuses a kit that says no deletion can be chosen in advance and sends the time of the deletion", () => {
    const declaration = read("../examples/adapter-3/server/declaration.json");
    const parameters = read("../examples/adapter-3/server/parameters.json");
    const review = (body: Record<string, unknown>, pages: unknown = parameters.pages) =>
      reviewContract3(
        declaration,
        {
          ...parameters,
          pages,
          absentCapabilities: { "advance-erasure": { source: "The owner can delete now only." } },
          routes: { ...parameters.routes as Json, grantErase: { as: "owner", body, method: "POST", url: "{as}/grants/{grantId}/erase" } },
        },
        worldOf({})
      ).refusals.join("\n");
    assert.match(review({ timing: "{timing}" }), /advance-erasure contradicts routes\.grantErase/u);
    assert.doesNotMatch(review({ disposition: "delete" }), /advance-erasure/u);
    const erase = { task: "erase", at: "{app}/access", steps: [{ click: "[data-delete='{decision.timing}']" }] };
    assert.match(review({ disposition: "delete" }, [...(parameters.pages as Json[]), erase]), /advance-erasure contradicts a page task/u);
  });

  it("accepts {token} in the body of the introspection route, and nowhere else", () => {
    const introspect = (route: Record<string, unknown>) => ({ method: "POST", url: "{as}/introspect", as: "owner", ...route });
    assert.doesNotMatch(reviewOf({ introspect: introspect({ body: "token={token}" }) }), /\{token\}/u);
    assert.match(reviewOf({ introspect: introspect({ url: "{as}/introspect/{token}" }) }), /\{token\} not allowed in the URL of route introspect/u);
    assert.match(reviewOf({ grantEnd: { method: "POST", url: "{as}/api/grants/{grantId}/end", as: "owner", body: "token={token}" } }), /\{token\} not allowed in the body of route grantEnd/u);
  });

  it("names the record a blob belongs to by {record.key} in the blob upload, and refuses the record's other values there", () => {
    const blobUpload = (body: Record<string, string>) => ({ method: "PUT", url: "{as}/api/streams/{stream}/records/{record.key}/blob", as: "owner", body });
    assert.doesNotMatch(reviewOf({ blobUpload: blobUpload({ path: "{blob.path}", text: "{blob.text}" }) }), /record\.key/u);
    assert.match(reviewOf({ blobUpload: blobUpload({ data: "{record.data}" }) }), /\{record\.data\} not allowed in the body of route blobUpload/u);
  });

  it("accepts the grant in the retained approval read and the client in an owner's client-wide ending, and nowhere else", () => {
    const refusals = reviewOf({
      grantConsent: { method: "GET", url: "{as}/api/grants/{grantId}/consent", as: "owner" },
      ownerClientEnd: { method: "DELETE", url: "{as}/api/clients/{client.id}/grants", as: "owner" },
    });
    assert.doesNotMatch(refusals, /grantConsent|ownerClientEnd/u);
    assert.match(reviewOf({ grantEnd: { method: "POST", url: "{as}/api/clients/{client.id}/end", as: "owner" } }), /\{client\.id\} not allowed in the URL of route grantEnd/u);
  });
});

describe("intake reads the contract round a kit names", () => {
  const kit = (parameters: Json, declaration: Json) => {
    const directory = mkdtempSync(join(tmpdir(), "intake3-"));
    writeFileSync(join(directory, "parameters.json"), JSON.stringify(parameters));
    writeFileSync(join(directory, "declaration.json"), JSON.stringify(declaration));
    writeFileSync(join(directory, "launch"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(directory, "launch"), 0o755);
    return { directory, input: { declarationFile: join(directory, "declaration.json"), parametersFile: join(directory, "parameters.json") } };
  };
  const server = () => ({ parameters: read("../examples/adapter-3/server/parameters.json"), declaration: read("../examples/adapter-3/server/declaration.json") });

  it("reads a version 3 kit, with its conditions, when it pins the running suite", () => {
    const { parameters, declaration } = server();
    const { directory, input } = kit(parameters, declaration);
    try {
      const contract = intake({ ...input, suitePin: SUITE_PIN });
      assert.equal(contract.contractVersion, 3);
      assert.deepEqual(contract.warnings, []);
      assert.ok(contract.conditions.includes("C2"), "anchors are not resolved without the network");
      assert.equal(contract.launcherCommand[0], join(directory, "launch"));
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it("refuses a version 3 kit that pins another suite, or whose launcher is not a file in the kit", () => {
    const { parameters, declaration } = server();
    const { directory, input } = kit(parameters, declaration);
    try {
      assert.throws(() => intake({ ...input, suitePin: "0".repeat(40) }), (error: unknown) => error instanceof IntakeRefusal && /pins\.suite/u.test(error.message));
      rmSync(join(directory, "launch"));
      assert.throws(() => intake({ ...input, suitePin: SUITE_PIN }), (error: unknown) => error instanceof IntakeRefusal && /regular file inside the kit/u.test(error.message));
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it("takes the owner's internal subject as a reference to a private value, and refuses a literal one", () => {
    const { parameters, declaration } = server();
    const withSubject = (subject: string) => ({
      ...parameters,
      identities: { ...(parameters.identities as Record<string, unknown>), owner: { ...((parameters.identities as { owner?: Record<string, unknown> })?.owner ?? {}), subject } },
    });
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    const accepted = kit(withSubject("${OWNER_TOKEN}"), declaration);
    const refused = kit(withSubject("0xabc"), declaration);
    try {
      assert.doesNotMatch(String((() => { try { intake({ ...accepted.input, suitePin: SUITE_PIN }); return ""; } catch (error) { return (error as Error).message; } })()), /subject/u);
      assert.throws(() => intake({ ...refused.input, suitePin: SUITE_PIN }), (error: unknown) => error instanceof IntakeRefusal && /subject/u.test(error.message));
    } finally {
      rmSync(accepted.directory, { recursive: true });
      rmSync(refused.directory, { recursive: true });
    }
  });

  it("refuses a contract round it does not read", () => {
    const { parameters, declaration } = server();
    const { directory, input } = kit({ ...parameters, contract: "pdpp-conformance-controls/9" }, declaration);
    try {
      assert.throws(() => intake(input), (error: unknown) => error instanceof IntakeRefusal && /controls\/9/u.test(error.message));
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it("refuses parameters or a declaration that are JSON but not an object, instead of crashing", () => {
    const { parameters, declaration } = server();
    const { directory, input } = kit(parameters, declaration);
    try {
      for (const body of ["null", "[]", "3"]) {
        writeFileSync(input.parametersFile, body);
        assert.throws(() => intake(input), (error: unknown) => error instanceof IntakeRefusal && /is not a JSON object/u.test(error.message));
      }
    } finally {
      rmSync(directory, { recursive: true });
    }
  });
});

function obj(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}
