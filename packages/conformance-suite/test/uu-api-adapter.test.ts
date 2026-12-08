// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The UU API adapter's mapping, proven against a fake UU API service (no product, no database).

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { PreconditionFailed } from "../src/harness/adapter.ts";
import { DEFAULT_SOURCES } from "../src/harness/client-selection.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import type { UuApiGrantSeed } from "../src/targets/uu-api-adapter.ts";
import {
  createUuApiAdapter,
  decryptUuApiToken,
  encryptUuApiToken,
  fixtureSources,
  issueGrantAtPeer,
  sourceClaimsOf,
} from "../src/targets/uu-api-adapter.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";

const LEAK_PATTERN = /lifecycle_unavailable|uu_test_sk_abc/u;
const REVOCATION_RESPONSE = /completed revocation response/iu;

const STREAM_SYNC = /Stream Sync/u;
const ACCOUNT = /Vana Account/u;
const COPY = /copy/u;
const SET_KEY = /Set UU_ENC_KEY/u;
const KEY = Buffer.alloc(32, 7).toString("base64");

interface Seen {
  readonly authorization: string | undefined;
  readonly url: string;
}

/** A stand-in for the UU API record route: answers one scripted response and records what it was asked. */
async function fakeUu(
  respond: (seen: Seen) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>
) {
  const seen: Seen[] = [];
  const server = createServer(async (request, response) => {
    const entry = { authorization: request.headers.authorization, url: request.url ?? "" };
    seen.push(entry);
    const { status, body } = await respond(entry);
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  });
  const address = await listenLoopback(server);
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    seen,
    close: () => closeLoopback(server),
  };
}

async function open(respond: (seen: Seen) => { status: number; body: unknown }) {
  const uu = await fakeUu(respond);
  const seeds: UuApiGrantSeed[] = [];
  const adapter = createUuApiAdapter({
    appKey: "uu_test_sk_abc",
    baseUrl: uu.baseUrl,
    commit: "c421ab74354f40440320d55b89600fffb7873679",
    encryptionKey: KEY,
    seedGrant: (seed) => {
      seeds.push(seed);
      return Promise.resolve({ connectionId: "conn_1" });
    },
  });
  const family = adapter.families?.heldData;
  assert.ok(family, "the adapter supplies the heldData family");
  return { adapter, family, seeds, uu };
}

test("token encryption round-trips in the shape UU API stores (iv, tag, body)", () => {
  const ciphertext = encryptUuApiToken("secret-token", KEY);
  assert.equal(decryptUuApiToken(ciphertext, KEY), "secret-token");
  assert.notEqual(ciphertext, encryptUuApiToken("secret-token", KEY));
});

test("peer grant setup resolves relative redirects and selects the data-access detail", async () => {
  const server = createServer((request, response) => {
    if (request.url?.startsWith("/authorize")) {
      response.writeHead(302, { location: "/callback?code=fixture-code" });
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        access_token: "fixture-token",
        authorization_details: [
          { type: "https://pdpp.dev/grant-lifecycle", grant_ids: ["g1"] },
          { type: "https://pdpp.dev/data-access", grant: { grant_id: "data-grant" } },
        ],
      })
    );
  });
  await listenLoopback(server);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    assert.deepEqual(await issueGrantAtPeer(`http://127.0.0.1:${address.port}`), {
      accessToken: "fixture-token",
      controls: [],
      grantId: "data-grant",
    });
  } finally {
    await closeLoopback(server);
  }
});

test("peer grant setup selects a data-access detail after an unrelated detail", async () => {
  let origin = "";
  const server = createServer((request, response) => {
    if (request.url?.startsWith("/authorize")) {
      response.writeHead(302, { location: `${origin}/callback?code=fixture-code` });
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        access_token: "fixture-token",
        authorization_details: [
          { type: "https://pdpp.dev/grant-lifecycle", grant_ids: ["g1"] },
          { type: "https://pdpp.dev/data-access", grant: { grant_id: "data-grant" } },
        ],
      })
    );
  });
  await listenLoopback(server);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
  try {
    assert.deepEqual(await issueGrantAtPeer(origin), {
      accessToken: "fixture-token",
      controls: [],
      grantId: "data-grant",
    });
  } finally {
    await closeLoopback(server);
  }
});

test("the adapter claims only the client role and names the pinned product commit", async () => {
  const { adapter, uu } = await open(() => ({ status: 200, body: {} }));
  assert.deepEqual(adapter.roles, ["client"]);
  assert.equal(adapter.targetVersion, "c421ab74354f40440320d55b89600fffb7873679");
  await uu.close();
});

test("a record read goes through UU API's connection route with the app key, pointing the seeded grant at the suite peer", async () => {
  const { family, seeds, uu } = await open(() => ({
    status: 200,
    body: { records: [], has_more: false },
  }));
  const client = await family.openClient();
  try {
    const result = await client.readPage("fixture_stream", "cursor-1");
    assert.deepEqual(result, { ok: true, status: 200, recordIds: [] });
    const [seen] = uu.seen;
    assert.equal(seen?.authorization, "Bearer uu_test_sk_abc");
    assert.equal(seen?.url, "/app/api/v1/connections/conn_1/records/fixture_stream?cursor=cursor-1");
    const [seed] = seeds;
    assert.equal(seed?.coreQueryBaseUrl, `${client.fixture.url}/v1`);
    assert.equal(seed?.issuer, client.fixture.url);
    assert.deepEqual(seed?.streams, ["fixture_stream"]);
    // The seeded token and grant are ones the peer issued, so its lifecycle endpoint answers about them
    // instead of `invalid_token` (the artefact that made UU API report the grant unknown in the first live run).
    assert.ok(client.fixture.issuedAuthorizations?.().some(({ accessToken }) => accessToken === seed?.accessToken));
    const lifecycle = await fetch(seed?.lifecycleEndpoint ?? "", {
      body: new URLSearchParams({
        client_id: "fixture-client",
        grant_id: seed?.grantId ?? "",
        token: seed?.accessToken ?? "",
      }),
      method: "POST",
    });
    const answered = (await lifecycle.json()) as { grants?: { grant_id?: string; read_state?: string }[] };
    assert.equal(lifecycle.status, 200);
    assert.equal(answered.grants?.[0]?.grant_id, seed?.grantId);
    assert.equal(answered.grants?.[0]?.read_state, "active");
  } finally {
    await client.fixture.close();
    await uu.close();
  }
});

test("a rejected seed is retried, and concurrent reads share the successful retry", async (t) => {
  const uu = await fakeUu(() => ({ body: { has_more: false, records: [] }, status: 200 }));
  t.after(uu.close);
  let seeds = 0;
  const adapter = createUuApiAdapter({
    appKey: "fixture",
    baseUrl: uu.baseUrl,
    commit: "fixture",
    encryptionKey: KEY,
    seedGrant: () => {
      seeds += 1;
      return seeds === 1
        ? Promise.reject(new Error("Temporary seed failure"))
        : Promise.resolve({ connectionId: "conn_1" });
    },
  });
  const client = await adapter.families?.heldData?.openClient();
  assert.ok(client);
  t.after(() => client.fixture.close());

  await assert.rejects(client.readPage("fixture_stream"), { message: "Temporary seed failure" });
  const reads = await Promise.all([client.readPage("fixture_stream"), client.readPage("fixture_stream")]);
  assert.ok(reads.every(({ ok }) => ok));
  assert.equal(seeds, 2);
});

for (const firstCapture of ["unavailable", "rejected"] as const) {
  test(`a lifecycle capture retries after a ${firstCapture} result and shares the completed trace`, async (t) => {
    const { adapter, family, seeds, uu } = await open(() => ({ body: {}, status: 200 }));
    t.after(uu.close);
    assert.ok(adapter.lifecycleWireTrace);
    const { openClient } = family;
    let attempts = 0;
    t.mock.method(family, "openClient", async () => {
      const client = await openClient();
      attempts += 1;
      if (attempts !== 1) {
        return client;
      }
      return {
        ...client,
        lifecycleWireTrace:
          firstCapture === "unavailable"
            ? () => Promise.resolve(null)
            : () => Promise.reject(new PreconditionFailed("Temporary capture failure")),
      };
    });

    if (firstCapture === "unavailable") {
      assert.equal(await adapter.lifecycleWireTrace(), null);
    } else {
      await assert.rejects(adapter.lifecycleWireTrace(), PreconditionFailed);
    }
    const [trace, shared] = await Promise.all([adapter.lifecycleWireTrace(), adapter.lifecycleWireTrace()]);
    assert.ok(trace?.configuration);
    assert.equal(shared, trace);
    assert.equal(await adapter.lifecycleWireTrace(), trace);
    assert.equal(attempts, 2);
    assert.equal(seeds.length, 1);
  });
}

test("record pages expose observed identities so the seeded-read case can require its known row", async () => {
  const { family, uu } = await open(() => ({ status: 200, body: { records: [{ id: "unrelated" }], has_more: false } }));
  const client = await family.openClient();
  try {
    const result = await client.readPage("fixture_stream");
    assert.deepEqual(result.recordIds, ["unrelated"]);
  } finally {
    await client.fixture.close();
    await uu.close();
  }
});

test("a successful UU API page is undecoded when any row lacks a string id or the envelope has an error", async () => {
  for (const body of [
    { records: [{ id: "row-a" }, null] },
    { records: [{ id: 17 }] },
    { records: [{ id: "row-a" }], error: { code: "grant_revoked" } },
    { records: [], error: { message: "backend unavailable" } },
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each body needs a distinct server and connection fixture.
    const { family, uu } = await open(() => ({ status: 200, body }));
    const client = await family.openClient();
    try {
      const result = await client.readPage("fixture_stream");
      assert.equal(result.ok, false, JSON.stringify(body));
      if (JSON.stringify(body).includes("grant_revoked")) {
        assert.equal(result.errorCode, "grant_revoked");
      }
    } finally {
      await client.fixture.close();
      await uu.close();
    }
  }
});

test("a 2xx UU API error envelope is not a decoded successful page", async () => {
  const { family, uu } = await open(() => ({
    status: 200,
    body: { records: [{ id: "row-a" }], error: { code: "grant_revoked" } },
  }));
  const client = await family.openClient();
  try {
    const result = await client.readPage("fixture_stream");
    assert.equal(result.ok, false);
    assert.equal(result.errorCode, "grant_revoked");
  } finally {
    await client.fixture.close();
    await uu.close();
  }
});

test("a UU API refusal is reported with UU API's own status and error code, not the peer's", async () => {
  const { family, uu } = await open(() => ({
    status: 403,
    body: { error: "consent_revoked", message: "The user revoked this connection." },
  }));
  const client = await family.openClient();
  try {
    const result = await client.readPage("fixture_stream");
    assert.equal(result.ok, false);
    assert.equal(result.status, 403);
    assert.equal(result.errorCode, "consent_revoked");
  } finally {
    await client.fixture.close();
    await uu.close();
  }
});

test("controls UU API cannot supply throw a named missing input instead of answering", async () => {
  const { family, uu } = await open(() => ({ status: 200, body: {} }));
  const client = await family.openClient();
  try {
    await assert.rejects(client.syncOnce("fixture_stream"), PreconditionFailed);
    await assert.rejects(client.syncAgain("fixture_stream"), STREAM_SYNC);
    await assert.rejects(client.authorize({}), ACCOUNT);
    await assert.rejects(client.ordinaryRead("fixture_stream"), COPY);
    await assert.rejects(client.ordinaryCopy("fixture_stream"), COPY);
    assert.equal(client.storedCopy, undefined);
    assert.equal(client.heldDataDeployment, undefined);
    assert.deepEqual(Object.keys(family.controls ?? {}), []);
  } finally {
    await client.fixture.close();
    await uu.close();
  }
});

test("every held-data case reads Not verified or runs to an outcome; none throws out of the runner", async () => {
  const { adapter, uu } = await open(() => ({ status: 200, body: { records: [], has_more: false } }));
  try {
    const results = await Promise.all(
      HELD_DATA_FAMILY_CASES.slice(0, 12).map((testCase) => runFamilyCase(testCase, adapter))
    );
    for (const result of results) {
      assert.ok(["pass", "fail", "not-applicable", "not-verified"].includes(result.outcome));
      if (result.outcome === "not-verified") {
        assert.ok(result.missingInput.length > 10, result.missingInput);
      }
    }
  } finally {
    await uu.close();
  }
});

test("CL-2 uses the seeded peer revocation exchange, not the app-facing envelope", async (t) => {
  async function verify(recordCompletion: boolean) {
    // A UU API stand-in that forwards the seeded token to the peer and answers its caller with a 503 envelope.
    const seeds: UuApiGrantSeed[] = [];
    const peerStatuses: number[] = [];
    const uu = await fakeUu(async () => {
      const [seed] = seeds;
      const peer = await fetch(`${seed?.coreQueryBaseUrl}/streams/fixture_stream/records`, {
        headers: {
          Authorization: `Bearer ${seed?.accessToken}`,
          "PDPP-Version": "0.1",
        },
      });
      peerStatuses.push(peer.status);
      await peer.arrayBuffer();
      return { status: 503, body: { error: "lifecycle_unavailable" } };
    });
    const adapter = createUuApiAdapter({
      appKey: "uu_test_sk_abc",
      baseUrl: uu.baseUrl,
      commit: "c421ab74354f40440320d55b89600fffb7873679",
      encryptionKey: KEY,
      seedGrant: (seed) => {
        seeds.push(seed);
        return Promise.resolve({ connectionId: "conn_1" });
      },
    });
    try {
      const testCase = HELD_DATA_FAMILY_CASES.find(
        ({ caseId }) => caseId === "CL-2/grant-revocation-stops-further-requests"
      );
      assert.ok(testCase);
      const family = adapter.families?.heldData;
      assert.ok(family);
      const target = recordCompletion
        ? adapter
        : {
            families: {
              heldData: {
                ...family,
                async openClient(options: Parameters<typeof family.openClient>[0]) {
                  const client = await family.openClient(options);
                  return {
                    ...client,
                    fixture: {
                      ...client.fixture,
                      requestLog: () =>
                        client.fixture.requestLog().map((request) => {
                          if (request.responseStatus !== 401) {
                            return request;
                          }
                          const { responseStatus: _status, ...uncompleted } = request;
                          return uncompleted;
                        }),
                    },
                  };
                },
              },
            },
          };
      const result = await runFamilyCase(testCase, target);
      // Core lines 2621 and 2787: prove the 401 stop and access-token use, not the product's app-facing 503.
      assert.deepEqual(peerStatuses, [200, 401]);
      assert.equal(uu.seen.length, 2);
      if (recordCompletion) {
        assert.equal(result.outcome, "pass");
        assert.ok(result.evidence.length > 0);
        const evidence = JSON.stringify(result.evidence);
        assert.doesNotMatch(evidence, LEAK_PATTERN);
      } else {
        assert.equal(result.outcome, "not-verified");
        assert.match(result.missingInput, REVOCATION_RESPONSE);
      }
    } finally {
      await uu.close();
    }
  }
  await t.test("records completed peer 401", () => verify(true));
  await t.test("cannot pass without the completed peer response", () => verify(false));
});

test("the CLI target module names the environment it needs instead of guessing", async () => {
  const { default: load } = await import("../src/targets/uu-api-target.ts");
  const saved = process.env.UU_ENC_KEY;
  delete process.env.UU_ENC_KEY;
  try {
    await assert.rejects(load(), SET_KEY);
  } finally {
    if (saved !== undefined) {
      process.env.UU_ENC_KEY = saved;
    }
  }
});

test("a 2xx answer counts as a read only when its body decodes to a record list", async () => {
  for (const body of [{}, { records: "none" }, { message: "ok" }, null]) {
    // biome-ignore lint/performance/noAwaitInLoops: each body is served by its own short-lived stand-in.
    const { family, uu } = await open(() => ({ status: 200, body }));
    const client = await family.openClient();
    try {
      const result = await client.readPage("fixture_stream");
      assert.equal(result.ok, false, JSON.stringify(body));
      assert.equal(result.status, 200);
    } finally {
      await client.fixture.close();
      await uu.close();
    }
  }
  // A 2xx whose body is not JSON at all is no witness either.
  const plain = createServer((_request, response) => {
    response.writeHead(204);
    response.end();
  });
  await listenLoopback(plain);
  const address = plain.address();
  assert.ok(address && typeof address !== "string");
  const adapter = createUuApiAdapter({
    appKey: "uu_test_sk_abc",
    baseUrl: `http://127.0.0.1:${address.port}`,
    commit: "c421ab74354f40440320d55b89600fffb7873679",
    encryptionKey: KEY,
    seedGrant: () => Promise.resolve({ connectionId: "conn_1" }),
  });
  const client = await adapter.families?.heldData?.openClient();
  try {
    assert.equal((await client?.readPage("fixture_stream"))?.ok, false);
  } finally {
    await client?.fixture.close();
    await closeLoopback(plain);
  }
});

test("the owner can approve every stream of the catalog's source, because the suite's source and the catalog's are one entry", () => {
  const [own] = DEFAULT_SOURCES;
  assert.ok(own);
  const stream = (name: string) => ({ fields: ["id"], instanceIds: ["instance-a"], name, requiredFields: ["id"] });
  const declared = { ...own, streams: [stream("fixture_stream"), stream("other_stream"), stream("media")] };
  const sources = fixtureSources(declared);
  // The owner finds a source by id: one entry per id, so no stream of the catalog hides behind an earlier entry.
  assert.deepEqual(
    sources.map(({ id }) => id),
    [own.id]
  );
  assert.deepEqual(
    sources[0]?.streams.map(({ name }) => name),
    ["fixture_stream", "other_stream", "media"]
  );
  // The suite's own definition of a stream it already has is kept.
  assert.deepEqual(sources[0]?.streams[0], own.streams[0]);
  // A source the suite does not define is added beside the suite's.
  assert.equal(fixtureSources({ ...declared, id: "https://other.invalid/source" }).length, 2);
});

test("UU API's own page and miss answers state no source claim, and an answer that does state one is read as that claim", () => {
  const none = { collectionComplete: false, recordAbsent: false };
  assert.deepEqual(sourceClaimsOf({ has_more: false, records: [], stream: "fixture_stream" }), none);
  assert.deepEqual(
    sourceClaimsOf({ error: { code: "data_not_found", message: "No such record or stream under this grant." } }),
    none
  );
  assert.deepEqual(sourceClaimsOf(undefined), none);
  assert.deepEqual(sourceClaimsOf({ has_more: false, meta: { collection_complete: true }, records: [] }), {
    collectionComplete: true,
    recordAbsent: false,
  });
  assert.deepEqual(sourceClaimsOf({ error: { code: "data_not_found", record_absent: true } }), {
    collectionComplete: false,
    recordAbsent: true,
  });
  assert.deepEqual(sourceClaimsOf({ exists: false }), { collectionComplete: false, recordAbsent: true });
});
