// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Path composition against a target's declared query base.
//
// Protected risk: the suite hardcoding "/v1" and thereby failing a conforming
// server that mounts its query surface elsewhere. Core does not fix the prefix —
// Section 8 publishes `pdpp_core_query_base` in the RFC 9728 metadata document
// specifically "so a client composes a record query without assuming a version
// segment". A suite that assumed it would be testing its own convention rather
// than the specification, and would report a conforming target as broken.
//
// This is not hypothetical: the first real target the suite ran against (the
// PDP-Connect reference operations served by apps/site) mounts its surface at
// `/sandbox/v1`, and every case would have 404'd against it.
//
// A cheaper test is insufficient because the defect is in how a case composes
// its URL, which only shows up once a context is built from a target whose base
// differs from the default.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { SeededStream } from "../src/harness/adapter.ts";
import { CaseStop } from "../src/harness/case-stop.ts";
import { requestCoreBytes } from "../src/harness/http.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { kitIntrospect } from "../src/harness/seed/token-introspect.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { HttpTargetAdapter, sameOriginQueryBasePath } from "../src/targets/http-target.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

/** The kit contract writes a credential reference as ${NAME}. */
const credentialRef = (name: string): string => `${"$"}{${name}}`;

const STREAMS: readonly SeededStream[] = [
  {
    name: "conversations",
    fields: ["id", "title"],
    primaryKey: ["id"],
    semantics: "append_only",
    recordCount: 1,
  },
];

describe("endpoint paths follow the target's declared query base", () => {
  it("defaults to /v1 when a target declares no base", () => {
    const context = makeContext(new SelfTestAdapter(), STREAMS);
    assert.equal(context.path("/streams"), "/v1/streams");
    assert.equal(context.wellKnownPath(), "/.well-known/oauth-protected-resource");
  });

  it("uses a declared base, so a target mounting elsewhere is not falsely failed", () => {
    const adapter = new HttpTargetAdapter({
      targetId: "example",
      targetVersion: "0",
      baseUrl: "http://127.0.0.1:1",
      queryBase: "/sandbox/v1",
      wellKnownPath: "/sandbox/well-known/oauth-protected-resource",
      roles: ["resource-server"],
      capabilities: {
        separatedDeployment: false,
        ownerTokens: false,
        selfExport: false,
        incrementalSync: false,
        views: false,
        singleUseGrants: false,
        refreshTokens: false,
        blobs: false,
      },
      streams: STREAMS,
    });
    const context = makeContext(adapter, STREAMS);
    assert.equal(context.path("/streams"), "/sandbox/v1/streams");
    assert.equal(context.path("/streams/conversations/records"), "/sandbox/v1/streams/conversations/records");
    assert.equal(context.wellKnownPath(), "/sandbox/well-known/oauth-protected-resource");
  });

  it("tolerates a trailing slash in the declared base rather than doubling it", () => {
    const adapter = new HttpTargetAdapter({
      targetId: "example",
      targetVersion: "0",
      baseUrl: "http://127.0.0.1:1",
      queryBase: "/api/",
      roles: ["resource-server"],
      capabilities: {
        separatedDeployment: false,
        ownerTokens: false,
        selfExport: false,
        incrementalSync: false,
        views: false,
        singleUseGrants: false,
        refreshTokens: false,
        blobs: false,
      },
      streams: STREAMS,
    });
    assert.equal(makeContext(adapter, STREAMS).path("/streams"), "/api/streams");
  });

  it("reads the query base from resource metadata when an HTTP target has no configured base", async (t) => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ resource: "http://example.test", pdpp_core_query_base: "/core" }));
    });
    await listenLoopback(server);

    t.after(() => closeLoopback(server));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const adapter = new HttpTargetAdapter({
      targetId: "metadata-query-base",
      targetVersion: "0",
      baseUrl: `http://127.0.0.1:${address.port}`,
      roles: ["resource-server"],
      capabilities: new SelfTestAdapter().capabilities,
      streams: STREAMS,
    });

    await adapter.setup();

    assert.equal(makeContext(adapter, STREAMS).path("/streams"), "/core/streams");
  });

  it("does not probe /v1 when HTTP metadata omits the required query base", async (t) => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ resource: "http://example.test" }));
    });
    await listenLoopback(server);

    t.after(() => closeLoopback(server));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const adapter = new HttpTargetAdapter({
      targetId: "missing-metadata-query-base",
      targetVersion: "0",
      baseUrl: `http://127.0.0.1:${address.port}`,
      roles: ["resource-server"],
      capabilities: new SelfTestAdapter().capabilities,
      streams: STREAMS,
    });

    await adapter.setup();

    assert.throws(
      () => makeContext(adapter, STREAMS).path("/streams"),
      (error: unknown) => error instanceof Error && error.message.includes("pdpp_core_query_base")
    );
  });
});

describe("ordinary RS behavior must be observed under the locked Core HTTP contract", () => {
  for (const confirmation of ["selected", "missing", "different", "duplicate", "refused"] as const) {
    it(`keeps an alternate default out of behavior evidence when explicit confirmation is ${confirmation}`, async (t) => {
      const requests: (string | undefined)[] = [];
      const server = createServer((req, res) => {
        const requested = req.headers["pdpp-version"];
        requests.push(typeof requested === "string" ? requested : undefined);
        if (confirmation === "refused" && requested === "0.1") {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { code: "unsupported_version", param: "PDPP-Version" } }));
          return;
        }
        const selected = requested === "0.1" && confirmation === "selected" ? "0.1" : "2026-04-06";
        const confirmed = confirmation === "duplicate" ? ["0.1", "0.1"] : selected;
        res.writeHead(200, {
          "content-type": "application/json",
          ...(confirmation === "missing" ? {} : { "pdpp-version": confirmed }),
        });
        res.end(JSON.stringify({ object: "list", data: [] }));
      });
      await listenLoopback(server);

      t.after(() => closeLoopback(server));
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const adapter = new HttpTargetAdapter({
        targetId: "version-fixture",
        targetVersion: "0",
        baseUrl: `http://127.0.0.1:${address.port}`,
        queryBase: "/sandbox/v1",
        roles: ["resource-server"],
        capabilities: new SelfTestAdapter().capabilities,
        streams: STREAMS,
        grants: { preprovisioned: [{ accessToken: "fixture", grantId: "fixture", streams: STREAMS }] },
      });
      const context = makeContext(adapter, STREAMS);
      const query = RESOURCE_SERVER_CASES.find(({ caseId }) => caseId === "RS-1/list-streams-envelope");
      const version = RESOURCE_SERVER_CASES.find(({ caseId }) => caseId === "RS-11/http-contract-confirmation-on-read");
      assert.ok(query && version);
      const behavior = await runCase(query, context);
      assert.equal(legacyOutcomeName(behavior.outcome), confirmation === "selected" ? "pass" : "not-verified");
      assert.equal(behavior.evidence?.[0]?.response.status, confirmation === "refused" ? 400 : 200);
      assert.deepEqual(requests, ["0.1"]);

      if (confirmation === "selected") {
        assert.equal((await requestCoreBytes(adapter.baseUrl, context.path("/blobs/fixture"))).status, 200);
      } else {
        await assert.rejects(requestCoreBytes(adapter.baseUrl, context.path("/blobs/fixture")), CaseStop);
      }
      const negotiation = await runCase(version, context);
      assert.equal(legacyOutcomeName(negotiation.outcome), "fail");
      assert.deepEqual(requests.slice(2), [undefined, "0.1", '"0.1"']);
    });
  }
});

describe("an advertised query base given as an absolute URL", () => {
  const base = "http://127.0.0.1:4100";
  it("is taken when it names the resource server's own origin", () => {
    assert.equal(sameOriginQueryBasePath("http://127.0.0.1:4100/v1", base), "/v1");
  });
  it("is taken when it names the same loopback server by another loopback name, scheme and port equal", () => {
    assert.equal(sameOriginQueryBasePath("http://localhost:4100/v1", base), "/v1");
    assert.equal(sameOriginQueryBasePath("http://[::1]:4100/v1", base), "/v1");
    assert.equal(sameOriginQueryBasePath("http://127.0.0.1:4100/v1", "http://localhost:4100"), "/v1");
  });
  it("is refused on another port, another scheme, or a host that is not loopback", () => {
    assert.equal(sameOriginQueryBasePath("http://localhost:4101/v1", base), undefined);
    assert.equal(sameOriginQueryBasePath("https://localhost:4100/v1", base), undefined);
    assert.equal(sameOriginQueryBasePath("http://data.example.test:4100/v1", base), undefined);
    assert.equal(sameOriginQueryBasePath("http://localhost:4100/v1", "http://data.example.test:4100"), undefined);
  });
});

it("generic direct token questions do not create a local-equivalent resource facet", async () => {
  const seen: { authorization: string | undefined; body: string }[] = [];
  const server = createServer(async (request, response) => {
    if (request.method !== "POST" || request.url !== "/introspect") {
      response.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    seen.push({ authorization: request.headers.authorization, body: Buffer.concat(chunks).toString("utf8") });
    response.writeHead(200, { "content-type": "application/json" }).end('{"active":true}');
  });
  const address = await listenLoopback(server);
  const origin = `http://127.0.0.1:${address.port}`;
  const mode = process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
  process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = "suite";
  try {
    async function observe(actor: "none" | "owner", explicit = false) {
      const kit: KitRun = {
        bases: { as: origin, rs: origin },
        multiInstance: false,
        secrets: { RS_ID: "fixture-rs", RS_SECRET: "fixture-proof", OWNER_TOKEN: "fixture-owner" },
        parameters: {
          ...(actor === "none"
            ? { introspectionCaller: { clientId: credentialRef("RS_ID"), secret: credentialRef("RS_SECRET") } }
            : { identities: { owner: { credential: credentialRef("OWNER_TOKEN"), presentation: { kind: "bearer" as const } } } }),
          routes: { introspect: actor === "none"
            ? { method: "POST", url: "{as}/introspect", as: "none", body: "token={token}" }
            : { method: "POST", url: "{as}/introspect", as: "owner", body: "token={token}", headers: { "content-type": "application/x-www-form-urlencoded" } } },
        },
      };
      const target = new HttpTargetAdapter({
        targetId: "regression", targetVersion: "1", baseUrl: origin, queryBase: "/v1",
        roles: ["resource-server"], streams: [], kit,
        ...(explicit && { localResourceResolution: { source: "independent fixture declaration" } }),
        capabilities: { separatedDeployment: false, ownerTokens: false, selfExport: false, incrementalSync: false, views: false, singleUseGrants: false },
      });
      try {
        await target.setup();
        const resources = target.families?.resources;
        assert.ok(resources, actor);
        if (explicit) {
          assert.equal(resources.introspection?.localEquivalent, true);
        } else {
          assert.equal(resources.introspection, undefined, actor);
          assert.equal(resources.capturedLocalTokenValidation, undefined, actor);
        }
        const ask = kitIntrospect(kit);
        assert.ok(ask);
        const reply = await ask("fixture-client-token");
        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body, { active: true });
      } finally {
        await target.teardown();
      }
    }
    await observe("none");
    await observe("owner");
    await observe("owner", true);
    assert.deepEqual(seen, [
      { authorization: `Basic ${Buffer.from("fixture-rs:fixture-proof").toString("base64")}`, body: "token=fixture-client-token" },
      { authorization: "Bearer fixture-owner", body: "token=fixture-client-token" },
      { authorization: "Bearer fixture-owner", body: "token=fixture-client-token" },
    ]);
  } finally {
    if (mode === undefined) delete process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
    else process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = mode;
    await closeLoopback(server);
  }
});
