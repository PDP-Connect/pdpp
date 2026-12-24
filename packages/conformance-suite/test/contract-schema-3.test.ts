// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The version 3 adapter contract's three schemas against its own examples: every example kit is accepted, every
// document in the refusal set that the contract says the schema refuses is refused, and every other refusal document
// (refused later, by an intake cross-check, or accepted with a condition) gets past the schema, so the cross-check is
// what decides it. A schema that drifts from the contract text fails here before any product is run against it.
//
// Protected risk: a hostile kit document the contract promises to refuse at intake reaches a run because the shipped
// schema is looser than the text; or a valid kit is refused because the schema is stricter than the text.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { type KitParameters, validateKit } from "../src/harness/kit/kit-config.ts";

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as Record<string, unknown>;

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats.default(ajv);
const validators = {
  declaration: ajv.compile(read("../schema/adapter-declaration-3.schema.json")),
  parameters: ajv.compile(read("../schema/adapter-parameters-3.schema.json")),
} as const;
type Part = keyof typeof validators | "io";

// The run-time messages schema is a set of named definitions; an io document names the one it is (`def`) and holds it (`doc`).
ajv.addSchema(read("../schema/adapter-io-3.schema.json"));
const IO_ID = "https://pdpp.org/schemas/conformance/adapter-io-3.schema.json";

function errorsOf(part: Part, document: unknown): string[] {
  let validate = part === "io" ? undefined : validators[part];
  let value = document;
  if (part === "io") {
    const { def, doc } = document as { def: string; doc: unknown };
    validate = ajv.getSchema(`${IO_ID}#/$defs/${def}`);
    assert.ok(validate, `adapter-io-3 defines ${def}`);
    value = doc;
  }
  const check = validate as NonNullable<typeof validate>;
  return check(value) ? [] : (check.errors ?? []).map((error) => `${part}${error.instancePath} ${error.message}`);
}

it("a source names lines by number or by words, and nothing vaguer", () => {
  const source = ajv.compile({ $ref: `${String(read("../schema/adapter-declaration-3.schema.json").$id)}#/$defs/source` });
  for (const good of ["repo:src/a.ts#L4", "repo:src/a.ts#L4-L9", "repo:src/a.ts#text=serve the blob bytes", "repo:src/a.ts#text=import x from ../b.ts"]) assert.ok(source(good), good);
  for (const bad of ["repo:src/a.ts", "repo:src/a.ts#", "repo:src/a.ts#text=", "repo:src/a.ts#text= ", "repo:../a.ts#text=x", "repo:src/../../a.ts#text=x", "repo:src/a.ts#words"]) {
    assert.ok(!source(bad), bad);
  }
});

const KITS = ["server", "client", "publisher", "runtime"] as const;
const NEGATIVE = new URL("../examples/adapter-3/negative/", import.meta.url);
const negatives = readdirSync(NEGATIVE)
  .filter((name) => name.endsWith(".json"))
  .map((name) => ({ name, document: read(`../examples/adapter-3/negative/${name}`) }));

describe("the version 3 adapter schemas", () => {
  for (const kit of KITS) {
    it(`accept the ${kit} example kit`, () => {
      const errors = [
        ...errorsOf("declaration", read(`../examples/adapter-3/${kit}/declaration.json`)),
        ...errorsOf("parameters", read(`../examples/adapter-3/${kit}/parameters.json`)),
      ];
      assert.deepEqual(errors, []);
    });
  }

  it("have a refusal set to check", () => {
    assert.ok(negatives.length >= 100, `found ${negatives.length} refusal documents`);
  });

  for (const { name, document } of negatives) {
    const parts = (["declaration", "parameters", "io"] as const).filter((part) => part in document);
    const errors = parts.flatMap((part) => errorsOf(part, document[part]));
    if (document.expect === "schema") {
      it(`refuse ${name}: ${String(document.trick)}`, () => {
        assert.ok(errors.length > 0, "the schema accepted a document the contract says it refuses");
      });
    } else {
      it(`leave ${name} to ${String(document.expect)}: the schema accepts it`, () => {
        assert.deepEqual(errors, []);
      });
    }
  }
});

// Round 5 of the contract (sections 1 to 3 of the round-5 design): the flow routes and their actors, the consent entry
// address, the two minted owner-scope actors, the capture page command, the kit's extra seed rows, and the operator's
// events file. Each addition is accepted in its allowed form and refused in the form a hostile kit would use.
describe("the version 3 schemas with the round-5 additions", () => {
  const server = () => structuredClone(read("../examples/adapter-3/server/parameters.json")) as Record<string, any>;
  const accepted = (parameters: unknown) => assert.deepEqual(errorsOf("parameters", parameters), []);
  const refused = (parameters: unknown) => assert.ok(errorsOf("parameters", parameters).length > 0, "the schema accepted it");

  const FLOW_ROUTES = {
    authorizeRequest: {
      method: "POST",
      url: "{as}/api/authorize",
      as: "none",
      body: { client_id: "{clientId}", redirect_uri: "{redirectUri}", state: "{state}", code_challenge: "{codeChallenge}", code_challenge_method: "{codeChallengeMethod}", response_type: "{responseType}", authorization_details: "{authorizationDetails}" },
      returns: { sessionId: "$.session", state: "$.state" },
    },
    pushedRequest: { method: "POST", url: "{as}/par", as: "none", body: "client_id={clientId}&redirect_uri={redirectUri}&state={state}&code_challenge={codeChallenge}&code_challenge_method={codeChallengeMethod}&response_type={responseType}&authorization_details={authorizationDetailsJson}" },
    reviewRead: { method: "GET", url: "{as}/api/review?session={sessionId}", as: "owner", returns: { reviewDigest: "$.digest", streams: "$.streams", source: "$.source" } },
    reviewDecision: { method: "POST", url: "{as}/api/decide", as: "owner", body: { session: "{sessionId}", decision: "{decision}" }, returns: { code: "$.code" } },
    tokenExchange: { method: "POST", url: "{as}/api/token", as: "none", body: "code={code}&code_verifier={codeVerifier}" },
    instanceRegister: { method: "POST", url: "{as}/api/instances", as: "owner", body: { instance: "{instanceId}" } },
    ownerTokenMint: { method: "POST", url: "{as}/api/owner/token", as: "owner", body: { instance: "{instanceId}" }, returns: { token: "$.token" } },
    viewChange: { method: "POST", url: "{rs}/api/views/{instanceId}", as: "owner", body: { view: "{view}" } },
    instanceDisconnect: { method: "DELETE", url: "{as}/api/instances/{instanceId}", as: "owner" },
    instanceDelete: { method: "DELETE", url: "{as}/api/instances/{instanceId}/records", as: "owner" },
  };

  it("accept the flow and control routes, sent by the actors rule K-a names", () => {
    const parameters = server();
    Object.assign(parameters.routes, FLOW_ROUTES);
    accepted(parameters);
  });

  for (const [name, actor] of [["authorizeRequest", "owner"], ["tokenExchange", "owner"], ["pushedRequest", "operator"], ["reviewRead", "appUser"], ["reviewDecision", "none"], ["instanceRegister", "operator"], ["ownerTokenMint", "appUser"], ["viewChange", "appUser"], ["instanceDisconnect", "appUser"], ["instanceDelete", "operator"]] as const) {
    it(`refuse ${name} sent as ${actor}`, () => {
      const parameters = server();
      parameters.routes[name] = { ...FLOW_ROUTES[name], as: actor };
      refused(parameters);
    });
  }

  it("accept a route that adds a connection and returns the id the product gave it, sent by the owner only", () => {
    const parameters = server();
    const instanceCreate = { method: "POST", url: "{as}/connectors/{sourceAlias}/connections", as: "owner", body: { name: "{instance}" }, returns: { connectionId: "$.connection_id" } };
    parameters.routes.instanceCreate = instanceCreate;
    accepted(parameters);
    parameters.routes.instanceCreate = { ...instanceCreate, as: "operator" };
    refused(parameters);
  });

  it("refuse a flow's reply names on a route that does not drive a flow: a returned value is never a verdict", () => {
    const parameters = server();
    parameters.routes.grantEnd.returns = { state: "$.state" };
    refused(parameters);
  });

  it("accept a consent entry address that carries the pushed request's reference, and refuse one that does not", () => {
    const parameters = server();
    parameters.addresses.consentEntry = "{as}/consent?request_uri={requestUri}";
    accepted(parameters);
    parameters.addresses.consentEntry = "{as}/consent";
    refused(parameters);
  });

  it("accept a contract document address that carries {version}, and refuse one that does not", () => {
    const parameters = server();
    parameters.addresses.contractDocument = "{as}/contracts/{version}";
    accepted(parameters);
    parameters.addresses.contractDocument = "{as}/contracts/latest";
    refused(parameters);
  });

  it("accept the narrow and foreign owners as minted credentials, and refuse a minted owner", () => {
    const parameters = server();
    parameters.identities.ownerNarrow = { credential: "mint" };
    parameters.identities.ownerForeign = { credential: "mint", presentation: { kind: "bearer" } };
    accepted(parameters);
    parameters.identities.owner = { credential: "mint" };
    refused(parameters);
  });

  it("accept an owner who signs in with an injected signer, and a cookie only with its name", () => {
    const parameters = server();
    parameters.identities.owner = { signIn: "signer" };
    accepted(parameters);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    parameters.identities.owner = { credential: "${OWNER_TOKEN}", presentation: { kind: "cookie" } };
    refused(parameters);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    parameters.identities.owner = { credential: "${OWNER_TOKEN}", presentation: { kind: "bearer", name: "session" } };
    refused(parameters);
  });

  it("accept a capture command only in a display task", () => {
    const parameters = server();
    parameters.pages = [
      ...(parameters.pages ?? []),
      { task: "pending-actions", match: "{as}/pending*", commands: [["wait", "id", "grants"], ["capture", "grant-list", "#grants", "text"]] },
    ];
    accepted(parameters);
    parameters.pages.push({ task: "approve", match: "{as}/consent*", commands: [["capture", "consent", "#consent", "render"]] });
    refused(parameters);
  });

  it("accept the capture region names and route returns the suite reads, and nothing looser", () => {
    const parameters = server();
    const page = (region: string) => ({ task: "pending-actions", match: "{as}/pending*", commands: [["capture", region, "#grants", "content"]] });
    for (const region of ["heldData", "stream.{stream}.resources", "grant-list"]) {
      parameters.pages = [page(region)];
      accepted(parameters);
    }
    for (const region of ["Held", "stream.{Stream}", "stream..x", "a b"]) {
      parameters.pages = [page(region)];
      refused(parameters);
    }
    parameters.pages = [];
    parameters.routes.declarationSubmit = { method: "POST", url: "{as}/declarations", as: "owner", returns: { declarationVersion: "$.version", streams: "$.streams" } };
    accepted(parameters);
    parameters.routes.declarationSubmit.returns = { retainedDigest: "$.digest" };
    accepted(parameters);
    parameters.routes.declarationSubmit.returns = { anything: "$.x" };
    refused(parameters);
  });

  it("accept the owner's instance list and a recovery review's parallel lists, and no other names", () => {
    const parameters = server();
    parameters.routes.instanceList = { method: "GET", url: "{rs}/connections?source_id={sourceAlias}", as: "owner", returns: { instanceIds: "$.connections[*].connection_id" } };
    accepted(parameters);
    parameters.routes.recoveryReview = { method: "GET", url: "{app}/api/recovery/{sessionId}/review", as: "owner", returns: { grantIds: "$.g[*].id", clientIds: "$.g[*].c", sourceIds: "$.g[*].s", issuedAts: "$.g[*].i", purposeDescriptions: "$.g[*].d", purposeCodes: "$.g[*].p", reviewDigest: "$.d", statement: "$.s" } };
    accepted(parameters);
    parameters.routes.recoveryReview.returns = { clientIds: "$.g[*].client.client_id" };
    accepted(parameters);
    parameters.routes.recoveryReview.returns = { grantIdz: "$.x" };
    refused(parameters);
  });

  it("accept extra seed streams and rows a product needs, with no credential reference in them", () => {
    const parameters = server();
    parameters.seed = {
      extra: {
        streams: [{ name: "labels", fields: ["id", "label"], requiredFields: ["id"] }],
        rows: [{ stream: "labels", id: "label-1", instance: "first", data: { id: "label-1", label: "one" } }],
      },
    };
    accepted(parameters);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    parameters.seed.extra.rows[0].data.label = "${OWNER_TOKEN}";
    refused(parameters);
  });

  it("define the operator's event, and refuse one with a member outside it", () => {
    const event = { time: "2026-12-15T18:00:00Z", kind: "storage-fault", request_id: "0af7651916cd43dd8448eb211c80319c" };
    assert.deepEqual(errorsOf("io", { def: "operatorEvent", doc: event }), []);
    assert.ok(errorsOf("io", { def: "operatorEvent", doc: { ...event, verdict: "pass" } }).length > 0);
  });
});

describe("the version 3 schemas with the owner-history and approval additions", () => {
  const server = () => structuredClone(read("../examples/adapter-3/server/parameters.json")) as Record<string, any>;
  const accepted = (parameters: unknown) => assert.deepEqual(errorsOf("parameters", parameters), []);
  const refused = (parameters: unknown) => assert.ok(errorsOf("parameters", parameters).length > 0, "the schema accepted it");
  const withRoute = (name: string, route: unknown) => {
    const parameters = server();
    parameters.routes = { ...parameters.routes, [name]: route };
    return parameters;
  };

  it("accept the owner's retained approval read for one grant, and refuse it without the grant or sent as another actor", () => {
    accepted(withRoute("grantConsent", { method: "GET", url: "{as}/api/grants/{grantId}/consent", as: "owner" }));
    refused(withRoute("grantConsent", { method: "GET", url: "{as}/api/grants/consent", as: "owner" }));
    refused(withRoute("grantConsent", { method: "GET", url: "{as}/api/grants/{grantId}/consent", as: "operator" }));
    refused(withRoute("grantConsent", { method: "POST", url: "{as}/api/grants/{grantId}/consent", as: "owner" }));
  });

  it("accept an owner's ending of one client's grants as the owner only", () => {
    accepted(withRoute("ownerClientEnd", { method: "DELETE", url: "{as}/api/clients/{client.id}/grants", as: "owner" }));
    refused(withRoute("ownerClientEnd", { method: "DELETE", url: "{as}/api/clients/{client.id}/grants", as: "operator" }));
  });

  it("accept an introspection route sent as the owner by POST only", () => {
    const route = { method: "POST", url: "{as}/introspect", as: "owner", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "token={token}" };
    accepted(withRoute("introspect", route));
    refused(withRoute("introspect", { ...route, as: "operator" }));
    refused(withRoute("introspect", { ...route, method: "GET" }));
  });

  it("accept the operator's read of the product's lookup trace and no other actor or method", () => {
    accepted(withRoute("lookupTrace", { method: "GET", url: "{rs}/pdpp/operator/lookup-trace/{requestId}", as: "operator" }));
    refused(withRoute("lookupTrace", { method: "GET", url: "{rs}/pdpp/operator/lookup-trace/{requestId}", as: "owner" }));
    refused(withRoute("lookupTrace", { method: "POST", url: "{rs}/pdpp/operator/lookup-trace/{requestId}", as: "operator" }));
  });

  it("accept the owner's reads of one grant's offer and of the decommission review as the owner only", () => {
    accepted(withRoute("ownerOffer", { method: "GET", url: "{as}/api/owner/affected?grant_id={grantId}", as: "owner" }));
    refused(withRoute("ownerOffer", { method: "GET", url: "{as}/api/owner/affected?grant_id={grantId}", as: "operator" }));
    refused(withRoute("ownerOffer", { method: "POST", url: "{as}/api/owner/affected?grant_id={grantId}", as: "owner" }));
    accepted(withRoute("ownerNarrowOffer", { method: "GET", url: "{as}/api/owner/affected?for=narrowing&grant_id={grantId}", as: "owner" }));
    refused(withRoute("ownerNarrowOffer", { method: "GET", url: "{as}/api/owner/affected?grant_id={grantId}", as: "operator" }));
    accepted(withRoute("ownerDecommission", { method: "GET", url: "{as}/api/owner/decommission", as: "owner" }));
    refused(withRoute("ownerDecommission", { method: "GET", url: "{as}/api/owner/decommission", as: "operator" }));
  });

  it("accept the owner's history read and re-establishment as the owner only, the fault verb, and the detected restore paths from the closed list", () => {
    accepted(withRoute("lifecycleHistory", { method: "GET", url: "{as}/api/owner/history", as: "owner" }));
    refused(withRoute("lifecycleHistory", { method: "GET", url: "{as}/api/owner/history", as: "operator" }));
    refused(withRoute("lifecycleHistory", { method: "POST", url: "{as}/api/owner/history", as: "owner" }));
    accepted(withRoute("ownerSources", { method: "GET", url: "{as}/sources", as: "owner", returns: { sourceIds: "$.sources[*].source_id" } }));
    refused(withRoute("ownerSources", { method: "POST", url: "{as}/sources", as: "owner" }));
    accepted(withRoute("lifecycleReestablish", { method: "POST", url: "{as}/api/owner/reestablish", as: "owner" }));
    refused(withRoute("lifecycleReestablish", { method: "GET", url: "{as}/api/owner/reestablish", as: "owner" }));
    const withVerbs = (verbs: string[]) => {
      const parameters = server();
      parameters.launcher = { ...parameters.launcher, verbs };
      return parameters;
    };
    accepted(withVerbs(["prepare", "up", "down", "release", "fault"]));
    refused(withVerbs(["up", "down", "release", "erase-everything"]));
    accepted({ ...server(), detectedRestorePaths: ["history-loss", "database-only"] });
    refused({ ...server(), detectedRestorePaths: ["whatever"] });
    refused({ ...server(), detectedRestorePaths: ["backup", "backup"] });
    accepted({ ...server(), absentCapabilities: { packages: { source: "The product issues no package." } } });
    refused({ ...server(), absentCapabilities: { packages: {} } });
    refused({ ...server(), absentCapabilities: { widgets: { source: "x" } } });
    accepted({ ...server(), revocationExtension: { disposition: "pdpp_disposition", reportedAt: "reported_at" } });
    refused({ ...server(), revocationExtension: { disposition: "has space" } });
    refused({ ...server(), revocationExtension: { other: "x" } });
  });

  it("accept owner lifecycle view decoders as data, and refuse one with a query, no facts or an unknown member", () => {
    const view = { url: "{as}/api/owner/grants", grants: { path: "items", facts: { grantId: "id", stage: { path: "state", map: { done: "ended" } } } } };
    accepted({ ...server(), ownerLifecycleView: [view, { url: "{as}/api/owner/history", top: { complete: "complete" } }] });
    refused({ ...server(), ownerLifecycleView: [{ ...view, url: "{as}/api/owner/grants?all=1" }] });
    refused({ ...server(), ownerLifecycleView: [{ url: "{as}/api/owner/grants" }] });
    refused({ ...server(), ownerLifecycleView: [{ ...view, script: "x" }] });
    refused({ ...server(), ownerLifecycleView: [{ ...view, url: "https://elsewhere.example.test/grants" }] });
  });
});

// The kit form (src/harness/kit/kit-config.ts) is a typed view of the parameters schema with nothing added: every example
// kit the schema accepts is one the kit form reads, and its closed lists name nothing the schema does not.
describe("the kit form as a view of the version 3 parameters", () => {
  for (const kit of KITS) {
    it(`reads the ${kit} example kit`, () => {
      const parameters = read(`../examples/adapter-3/${kit}/parameters.json`) as KitParameters;
      assert.doesNotThrow(() => validateKit({ bases: { as: "https://as.example.test", rs: "https://rs.example.test" }, multiInstance: false, parameters, secrets: {} }));
    });
  }

  it("names exactly the schema's addresses, routes and actors", async () => {
    const { KIT_ADDRESS_NAMES, KIT_ROUTE_NAMES, KIT_ACTOR_NAMES } = await import("../src/harness/kit/kit-config.ts");
    const schema = read("../schema/adapter-parameters-3.schema.json") as { properties: Record<string, { properties: Record<string, unknown> }> };
    const names = (member: string) => Object.keys(schema.properties[member]?.properties ?? {}).sort();
    assert.deepEqual([...KIT_ADDRESS_NAMES].sort(), names("addresses"));
    assert.deepEqual([...KIT_ROUTE_NAMES].sort(), names("routes"));
    assert.deepEqual([...KIT_ACTOR_NAMES].sort(), names("identities"));
  });
});

describe("the client-visible status channel inventory", () => {
  it("is refused when it has no source or an unnamed channel, and accepted when it lists none", () => {
    const about = (privacyStatusChannels: unknown) => errorsOf("parameters", { privacyStatusChannels }).filter((error) => error.includes("privacyStatusChannels"));
    assert.deepEqual(about({ source: "The route registry", channels: [] }), []);
    assert.ok(about({ source: "", channels: [] }).length > 0);
    assert.ok(about({ source: "x", channels: [{ name: "", missingObservationOwner: "suite" }] }).length > 0);
    assert.ok(about({ source: "x", channels: [{ name: "status page", missingObservationOwner: "nobody" }] }).length > 0);
  });
});
