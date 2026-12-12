// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The first slice of block B7 of the kit migration (ADAPTER-MIGRATION.md section 5 step 1, narrowed to three files).
// These tests moved with the code from the Vana kit at b1b502701eb8: vana-ps-resource-observation.test.ts,
// vana-s-disp.test.ts (its two owner-count tests) and vana-ps-lifecycle-reads.test.ts. What changed: the advertised
// resource identifier is read by the suite at case time (one read, no capture object), and the owner count takes the
// owner bearer as a function instead of minting it through the product's owner route.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { SeededStream, SourceDeclarationSubmission, TargetAdapter } from "../src/harness/adapter.ts";
import {
  advertisedResource,
  fixtureClientRoster,
  ownerRecordCount,
  recordReadMembers,
  suiteMakesKitReads,
} from "../src/harness/core-route-reads.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { DECLARATION_TRUST_CASES } from "../src/tests/declaration-trust.ts";

const BASE = "http://ps.test";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("the old path is the default; only PDPP_CONFORMANCE_SUITE_READS=suite switches the reads to the suite", () => {
  assert.equal(suiteMakesKitReads({}), false);
  assert.equal(suiteMakesKitReads({ PDPP_CONFORMANCE_SUITE_READS: "kit" }), false);
  assert.equal(suiteMakesKitReads({ PDPP_CONFORMANCE_SUITE_READS: "suite" }), true);
});

// ---- from vana-ps-resource-observation.test.ts ----------------------------------------------------------------------

test("only the exact advertised identifier on the service's own RFC 9728 route is taken", async () => {
  const origin = "https://assessed.example";
  const route = `${origin}/.well-known/oauth-protected-resource`;
  const advertised = `${origin}/public-resource/`;
  let reply = () => json(200, { resource: advertised });
  const asked: { url: string; redirect: string | undefined }[] = [];
  const http = (async (input: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: String(input), redirect: init?.redirect });
    return reply();
  }) as typeof fetch;
  assert.equal(await advertisedResource(`${origin}/some/base`, http), advertised);
  assert.deepEqual(
    asked,
    [{ url: route, redirect: "manual" }],
    "the origin's route, never followed through a redirect"
  );
  reply = () => json(200, { resource: 7 });
  assert.equal(await advertisedResource(origin, http), undefined);
  reply = () => json(200, { resource: ` ${advertised}` });
  assert.equal(await advertisedResource(origin, http), undefined);
  reply = () => new Response(null, { status: 302, headers: { location: `${route}/elsewhere` } });
  assert.equal(await advertisedResource(origin, http), undefined);
  reply = () => json(404, { resource: advertised });
  assert.equal(await advertisedResource(origin, http), undefined);
  reply = () => {
    throw new TypeError("connection refused");
  };
  assert.equal(await advertisedResource(origin, http), undefined);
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
    const sourceIds = async (switchValue: string | undefined) => {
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
      await runCase(mismatch, makeContext(adapter, [stream]));
      return submitted.map(({ source }) => source.id);
    };
    assert.equal((await sourceIds(undefined))[0], "https://kit.example/claimed");
    assert.equal((await sourceIds("suite"))[0], advertised);
  } finally {
    if (saved === undefined) {
      delete process.env.PDPP_CONFORMANCE_SUITE_READS;
    } else {
      process.env.PDPP_CONFORMANCE_SUITE_READS = saved;
    }
    await new Promise<void>((done) => server.close(() => done()));
  }
});

// ---- from vana-s-disp.test.ts ---------------------------------------------------------------------------------------

test("the owner's read counts the records a stream holds, and zero for an empty one", async () => {
  const records: Record<string, unknown[]> = { notes: [{ id: "r1" }] };
  const http: typeof fetch = async (input) => {
    const stream = /\/v1\/streams\/([^/?]+)\/records/u.exec(String(input))?.[1] ?? "";
    return json(200, { data: records[decodeURIComponent(stream)] ?? [] });
  };
  const count = ownerRecordCount({ baseUrl: BASE, http, ownerBearer: async () => "owner" });
  assert.equal(await count("notes"), 1);
  assert.equal(await count("empty"), 0);
});

test("a refused owner read goes to the suite as the product's answer", async () => {
  const http: typeof fetch = async () => json(403, {});
  await assert.rejects(ownerRecordCount({ baseUrl: BASE, http, ownerBearer: async () => "owner" })("empty"), {
    status: 403,
  });
});

// ---- from vana-ps-lifecycle-reads.test.ts ---------------------------------------------------------------------------

/** A records route that answers by bearer token, with the Core version header the suite requires on a decision. */
async function withServer(run: (baseUrl: string) => Promise<void>) {
  const server = createServer((request, response) => {
    const token = (request.headers.authorization ?? "").replace("Bearer ", "");
    const headers = { "content-type": "application/json", "pdpp-version": "0.1" };
    if (token === "good") {
      response.writeHead(200, headers).end(JSON.stringify({ data: [{ id: "r1" }, { id: "r2" }] }));
    } else if (token === "ended") {
      response.writeHead(401, headers).end(JSON.stringify({ error: { code: "invalid_token" } }));
    } else {
      response.writeHead(502, headers).end("<html>bad gateway</html>");
    }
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
    const { readObservation } = recordReadMembers({ baseUrl, introspect: async () => ({}), stream: "s" });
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
    const introspect = async (token: string) =>
      token === "good" ? { active: true, grant_id: "g1", client_id: "c1" } : { active: false };
    const { readAsRecipient } = recordReadMembers({ baseUrl, introspect, stream: "s" });
    const served = await readAsRecipient("good", "another-client");
    assert.equal(served.status, 200);
    assert.equal(served.grantId, "g1");
    assert.equal(served.clientId, "c1");
    assert.deepEqual(served.recordIds, ["r1", "r2"]);
    assert.deepEqual(served.request, {
      method: "GET",
      url: `${baseUrl}/v1/streams/s/records?limit=5`,
      headerNames: ["authorization"],
    });
    const refused = await readAsRecipient("ended", "c1");
    assert.equal(refused.status, 401);
    assert.equal(refused.grantId, undefined);
    assert.equal(refused.recordIds, undefined);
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
  assert.equal(roster.clientOf("unknown"), "primary");
});
