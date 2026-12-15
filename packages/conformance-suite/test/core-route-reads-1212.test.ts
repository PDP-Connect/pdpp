// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import type { SeededStream, SourceDeclarationSubmission, TargetAdapter } from "../src/harness/adapter.ts";
import {
  advertisedResource,
  fixtureClientRoster,
  ownerRecordCount,
  recordReadMembers,
  suiteMakesKitReads,
} from "../src/harness/core-route-reads.ts";
import { request, requestUrlOnWire } from "../src/harness/http.ts";
import { ownerGrantList, servedSourceProbes } from "../src/harness/resource-family-reads.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { httpTargetFromConfig } from "../src/targets/http-target.ts";
import { DECLARATION_TRUST_CASES } from "../src/tests/declaration-trust.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const RESOURCE_PROBE_CAPABILITIES = {
  incrementalSync: false,
  ownerTokens: false,
  selfExport: false,
  separatedDeployment: false,
  singleUseGrants: false,
  views: false,
};

function setResourceFamilyMode(t: TestContext, mode: "suite" | "kit") {
  const previous = process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
  t.after(() => {
    if (previous === undefined) delete process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
    else process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = previous;
  });
  process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = mode;
}

test("HTTP target runs the Core metadata and challenge cases without a kit family when enabled", async (t) => {
  const peer = await startResourceStandIn();
  t.after(() => peer.close());
  const target = httpTargetFromConfig({
    baseUrl: peer.resource,
    capabilities: RESOURCE_PROBE_CAPABILITIES,
    roles: ["resource-server"],
    streams: [],
    targetId: "resource-probe",
    targetVersion: "fixture",
  });
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/protected-resource-metadata-and-challenge"));
  assert.ok(probe);
  setResourceFamilyMode(t, "kit");
  await target.setup();
  const before = await runFamilyAssertions(probe, target);
  assert.ok(
    before.every((result) => result.outcome === "not-run" && result.reason.code === "control:families.resources")
  );

  process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = "suite";
  await target.setup();
  assert.equal(target.families?.resources?.queryBase, peer.queryBase);
  assert.equal(target.families?.resources?.protectedUrl, peer.protectedUrl);
  assert.equal(target.families?.resources?.requireCoreVersion, true);
  const after = await runFamilyAssertions(probe, target);
  const identity = after.find(({ caseId }) => caseId.endsWith("@8.L2038a"));
  assert.equal(identity?.outcome, "pass");
  assert.ok(identity.evidence.some(({ origin }) => origin === "product-capture"));
  assert.ok(
    identity.exchanges?.some(
      ({ request, response }) => request.url.includes("oauth-protected-resource") && response.status === 200
    )
  );
  const challenge = after.find(({ caseId }) => caseId.endsWith("@8.L2036a"));
  assert.equal(challenge?.outcome, "pass");
  assert.ok(
    challenge.exchanges?.some(({ request, response }) => request.url.endsWith("/streams") && response.status === 401)
  );
});

test("HTTP target compares the advertised identifier with the configured resource", async (t) => {
  const peer = await startResourceStandIn();
  t.after(() => peer.close());
  peer.fault("8.L2038a");
  setResourceFamilyMode(t, "suite");
  const target = httpTargetFromConfig({
    baseUrl: peer.resource,
    capabilities: RESOURCE_PROBE_CAPABILITIES,
    queryBase: "/v1",
    roles: ["resource-server"],
    streams: [],
    targetId: "wrong-identifier",
    targetVersion: "fixture",
  });
  await target.setup();
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/protected-resource-metadata-and-challenge"));
  assert.ok(probe);
  const result = await runFamilyAssertions(probe, target);
  assert.equal(result.find(({ caseId }) => caseId.endsWith("@8.L2038a"))?.outcome, "fail");
});

test("the old path is the default; only PDPP_CONFORMANCE_SUITE_READS=suite switches the reads to the suite", () => {
  assert.equal(suiteMakesKitReads({}), false);
  assert.equal(suiteMakesKitReads({ PDPP_CONFORMANCE_SUITE_READS: "kit" }), false);
  assert.equal(suiteMakesKitReads({ PDPP_CONFORMANCE_SUITE_READS: "suite" }), true);
});

test("path-mounted RFC 9728 metadata retains the exchange and rejects unusable identifiers", async () => {
  await withServer(async (origin) => {
    const mount = `${origin}/some/base`;
    const result = await advertisedResource(mount);
    assert.equal(result.resourceId, mount);
    assert.equal(requestUrlOnWire(result.evidence[0]!), `${origin}/.well-known/oauth-protected-resource/some/base`);
    for (const path of ["padded", "non-uri", "non-string", "redirect", "missing"]) {
      const missing = await advertisedResource(`${origin}/${path}`);
      assert.equal(missing.resourceId, undefined, path);
      assert.ok(missing.evidence.length, path);
    }
  });
});

test("AS-16 takes the advertised identifier from the suite's own read under the switch, and the adapter's otherwise", async () => {
  const advertised = "https://resource.example/advertised";
  const server = createServer((request, response) => {
    if (request.url === "/.well-known/oauth-protected-resource") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ resource: advertised }));
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const saved = process.env.PDPP_CONFORMANCE_SUITE_READS;
  try {
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const sourceIds = async (switchValue: string | undefined, moved = false) => {
      if (switchValue === undefined) {
        delete process.env.PDPP_CONFORMANCE_SUITE_READS;
      } else {
        process.env.PDPP_CONFORMANCE_SUITE_READS = switchValue;
      }
      const submitted: SourceDeclarationSubmission[] = [];
      const adapter = {
        baseUrl,
        capabilities: {},
        providerNativeResourceId: "https://kit.example/claimed",
        readProviderNativeResourceMetadata: moved,
        submitDeclaration: (submission: SourceDeclarationSubmission) => {
          submitted.push(submission);
          return Promise.resolve({ accepted: submitted.length !== 2, status: submitted.length === 2 ? 400 : 200 });
        },
      } as unknown as TargetAdapter;
      const mismatch = DECLARATION_TRUST_CASES.find(
        ({ caseId }) => caseId === "AS-16/provider-native-source-id-mismatch-refused"
      );
      assert.ok(mismatch);
      const stream = { name: "items", fields: ["id", "title"] } as unknown as SeededStream;
      const run = await runCase(mismatch, makeContext(adapter, [stream]));
      if (moved) assert.ok(run.evidence?.some((item) => item.request?.url.includes("oauth-protected-resource")));
      return submitted.map(({ source }) => source.id);
    };
    assert.equal((await sourceIds(undefined))[0], "https://kit.example/claimed");
    assert.equal((await sourceIds("suite"))[0], advertised);
    assert.equal((await sourceIds(undefined, true))[0], advertised);
  } finally {
    if (saved === undefined) {
      delete process.env.PDPP_CONFORMANCE_SUITE_READS;
    } else {
      process.env.PDPP_CONFORMANCE_SUITE_READS = saved;
    }
    await new Promise<void>((done) => server.close(() => done()));
  }
});

test("owner count follows captured pages and ignores a kit-supplied fetch", async () => {
  await withServer(async (baseUrl) => {
    const http = async () => new Response('{"data":[]}', { status: 200 });
    const count = ownerRecordCount({ baseUrl, ...{ http }, ownerBearer: async () => "owner" });
    const counted = await count("notes + files");
    assert.equal(counted.count, 2);
    assert.deepEqual(counted.evidence.map(requestUrlOnWire), [
      `${baseUrl}/v1/streams/notes%20%2B%20files/records?limit=100`,
      `${baseUrl}/v1/streams/notes%20%2B%20files/records?limit=100&cursor=page2`,
    ]);
    assert.equal((await count("empty")).count, 0);
    await assert.rejects(count("refused"), { status: 403 });
  });
});

test("served-source probes read the owner inventory and use the configured scope parameter", async () => {
  await withServer(async (baseUrl) => {
    const options = {
      baseUrl,
      route: {
        path: "/owner-inventory",
        listMember: "listed_sources",
        idMember: "source_identifier",
        sourceParameter: "source",
      },
      ownerCredential: "owner",
      stream: () => "notes + files",
    };
    const probes = await servedSourceProbes(options)();
    assert.deepEqual(probes, [
      { sourceId: "first", path: "/streams/notes%20%2B%20files/records", query: { source: "first" } },
      { sourceId: "second", path: "/streams/notes%20%2B%20files/records", query: { source: "second" } },
    ]);
    assert.deepEqual(await servedSourceProbes({ ...options, ownerCredential: "wrong" })(), []);
    assert.throws(() => servedSourceProbes({ ...options, route: { ...options.route, path: "https://other.invalid" } }));
  });
});

test("the owner grant inventory decodes only its configured product reply", async () => {
  await withServer(async (baseUrl) => {
    const list = ownerGrantList(baseUrl, { path: "/owner-inventory", listMember: "grants", idMember: "grant_id" });
    const reply = await request(baseUrl, list.url, { token: "owner" });
    assert.equal(reply.status, 200);
    assert.deepEqual(list.idsOf(reply.json), ["grant-one"]);
    assert.equal(list.idsOf({ grants: [{ grant_id: 42 }] }), undefined);
    assert.equal(list.idsOf({}), undefined);
  });
});

/** A records route that answers by bearer token, with the Core version header the suite requires on a decision. */
async function withServer(run: (baseUrl: string) => Promise<void>) {
  const server = createServer((request, response) => {
    const token = (request.headers.authorization ?? "").replace("Bearer ", "");
    const headers = { "content-type": "application/json", "pdpp-version": "0.1" };
    const url = new URL(request.url!, "http://localhost");
    const answer = (status: number, body: unknown) => response.writeHead(status, headers).end(JSON.stringify(body));
    if (url.pathname === "/owner-inventory") {
      return token === "owner"
        ? answer(200, {
            listed_sources: [{ source_identifier: "first" }, { source_identifier: "second" }],
            grants: [{ grant_id: "grant-one" }],
          })
        : answer(403, { error: "insufficient_scope" });
    }
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource/")) {
      const path = url.pathname.slice("/.well-known/oauth-protected-resource/".length);
      const base = `http://${request.headers.host}`;
      if (path === "some/base") return answer(200, { resource: `${base}/some/base` });
      if (path === "padded") return answer(200, { resource: ` ${base}` });
      if (path === "non-uri") return answer(200, { resource: "relative" });
      if (path === "non-string") return answer(200, { resource: 7 });
      if (path === "redirect") return response.writeHead(302, { location: "/elsewhere" }).end();
      return answer(404, {});
    }
    if (url.pathname === "/introspect") {
      return token === "owner"
        ? answer(200, { active: true, grant_id: "g1", client_id: "c1" })
        : answer(503, {});
    }
    if (token === "owner") {
      if (url.pathname.includes("/refused/")) return answer(403, { error: "forbidden" });
      if (url.pathname.includes("/empty/")) return answer(200, { data: [] });
      return url.searchParams.has("cursor")
        ? answer(200, { data: [{ id: "r2" }] })
        : answer(200, { data: [{ id: "r1" }], next_cursor: "page2" });
    }
    if (token === "good") {
      response.writeHead(200, headers).end(JSON.stringify({ data: [{ id: "r1" }, { id: "r2" }] }));
    } else if (token === "ended") {
      response.writeHead(401, headers).end(JSON.stringify({ error: { code: "invalid_token" } }));
    } else {
      response.writeHead(502, headers).end("<html>bad gateway</html>");
    }
    return undefined;
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

test("readObservation reports a decision only from a served page or a structured refusal", async () => {
  await withServer(async (baseUrl) => {
    const { readObservation } = recordReadMembers({ baseUrl, introspectionPath: "/introspect", ownerBearer: async () => "owner", stream: "s" });
    assert.deepEqual(
      [await readObservation("good"), await readObservation("ended"), await readObservation("other")].map(
        ({ status, decodedDecision }) => ({ status, decodedDecision })
      ),
      [
        { status: 200, decodedDecision: true },
        { status: 401, decodedDecision: true },
        { status: 502, decodedDecision: false },
      ]
    );
  });
});

test("readAsRecipient names the grant and client only as the server's introspection reports them", async () => {
  await withServer(async (baseUrl) => {
    const introspect = async () => ({ active: true, grant_id: "fabricated", client_id: "fabricated" });
    const { readAsRecipient } = recordReadMembers({
      baseUrl, ...{ introspect }, introspectionPath: "/introspect", ownerBearer: async () => "owner", stream: "s",
    });
    const served = await readAsRecipient("good", "another-client");
    assert.equal(served.status, 200);
    assert.equal(served.grantId, "g1");
    assert.equal(served.clientId, "c1");
    assert.deepEqual(served.recordIds, ["r1", "r2"]);
    assert.deepEqual(served.evidence?.map(requestUrlOnWire), [
      `${baseUrl}/v1/streams/s/records?limit=5`,
      `${baseUrl}/introspect`,
    ]);
    assert.deepEqual(served.evidence?.map((item) => item.response?.status), [200, 200]);
    const refused = await readAsRecipient("ended", "c1");
    assert.equal(refused.status, 401);
    assert.equal(refused.grantId, undefined);
    assert.equal(refused.recordIds, undefined);
  });
});

test("a failed introspection leaves the served read and the refusal observable", async () => {
  await withServer(async (baseUrl) => {
    const reads = recordReadMembers({ baseUrl, introspectionPath: "/introspect", ownerBearer: async () => "wrong", stream: "s" });
    const result = await reads.readAsRecipient("good", "c1");
    assert.equal(result.status, 200);
    assert.equal(result.grantId, undefined);
    assert.deepEqual(result.evidence?.map((item) => item.response?.status), [200, 503]);
  });
});

test("the client roster gives each fixture label its own registered client, and no third", () => {
  const roster = fixtureClientRoster("primary", "other");
  assert.equal(roster.clientFor(undefined), "primary");
  assert.equal(roster.clientFor("fixture-a"), "primary");
  assert.equal(roster.clientFor("fixture-b"), "other");
  assert.equal(roster.clientFor("fixture-a"), "primary");
  assert.equal(roster.clientFor("fixture-c"), undefined);
  assert.equal(fixtureClientRoster("primary", undefined).clientFor("x"), "primary");
  const withExpiry = fixtureClientRoster("primary", "other", "lifecycle_expiry");
  assert.equal(withExpiry.clientFor("lifecycle_expiry"), "lifecycle_expiry");
  assert.equal(withExpiry.clientFor("fixture-a"), "primary");
  assert.equal(withExpiry.clientFor("fixture-b"), "other");
  roster.bind("tok", "other");
  assert.equal(roster.clientOf("tok"), "other");
  assert.equal(roster.clientOf("unknown"), undefined);
  const explicitFirst = fixtureClientRoster("primary", "other");
  assert.equal(explicitFirst.clientFor("primary"), "primary");
  assert.equal(explicitFirst.clientFor("fixture-a"), "other");
  assert.equal(explicitFirst.clientFor("other"), undefined);
});
