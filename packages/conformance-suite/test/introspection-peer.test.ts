// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's authorization-server peer for a product run in configuration `introspectionPeer`. The product here is a
// small resource server with the faults a real one can have; the peer and the suite's own read log are the only evidence.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import type { ResourceGrant, ResourceStreamSelection, ResourcesFamily } from "../src/harness/families/resources.ts";
import {
  INTROSPECTION_PEER_ENV,
  introspectionFromPeer,
  localValidationFromPeer,
  startIntrospectionPeer,
  withIntrospectionPeer,
} from "../src/harness/introspection-peer.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { resourceData } from "../src/harness/standins/resources-data.ts";
import { INTROSPECTION_CASES } from "../src/tests/resource-family-introspection.ts";
import { clientAnswer } from "../src/tests/peer-as-reads.ts";

type Behaviour = "honest" | "never-asks" | "no-credential" | "asks-twice" | "asks-by-get" | "wrong-token";

/** A product's resource server, with the environment the run command gives it. It serves one list and asks the peer. */
async function product(environment: Readonly<Record<string, string>>, behaviour: Behaviour) {
  const peerUrl = environment[INTROSPECTION_PEER_ENV.authorizationServerUrl] as string;
  const credential = `Basic ${Buffer.from(`${environment[INTROSPECTION_PEER_ENV.clientId]}:${environment[INTROSPECTION_PEER_ENV.clientSecret]}`).toString("base64")}`;
  const ask = async (token: string) => {
    if (behaviour === "asks-by-get") {
      const asked = await fetch(`${peerUrl}/oauth/introspect?token=${encodeURIComponent(token)}`, { headers: { authorization: credential } });
      return { status: asked.status, body: (await asked.json()) as Record<string, unknown> };
    }
    const asked = await fetch(`${peerUrl}/oauth/introspect`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...(behaviour === "no-credential" ? {} : { authorization: credential }),
      },
      body: new URLSearchParams({ token: behaviour === "wrong-token" ? `${token}x` : token }).toString(),
    });
    return { status: asked.status, body: (await asked.json()) as Record<string, unknown> };
  };
  const server = createServer(async (incoming, response) => {
    const token = /^Bearer (\S+)$/u.exec(incoming.headers.authorization ?? "")?.[1] ?? "";
    let active = behaviour === "never-asks";
    if (behaviour !== "never-asks") {
      const first = await ask(token);
      if (behaviour === "asks-twice") {
        await ask(token);
      }
      active = first.status === 200 && first.body.active === true;
    }
    const seed = resourceData();
    response.writeHead(active ? 200 : 401, { "content-type": "application/json", "pdpp-version": "0.1" });
    response.end(
      JSON.stringify(
        active
          ? { object: "list", data: [{ object: "record", stream: seed.cast.streams.primary, id: "r1", instance_id: "h1", data: { id: "r1", title: "t" } }], has_more: false }
          : { error: { type: "authentication_error", code: "authentication_error" } }
      )
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return { origin: `http://127.0.0.1:${port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function decide(behaviour: Behaviour, records: readonly string[]) {
  const started = await startIntrospectionPeer();
  const running = await product(started.environment, behaviour);
  const seed = resourceData();
  const queryBase = `${running.origin}/v1`;
  const backed = introspectionFromPeer({ peer: started.peer, queryBase });
  const base = {
    kind: "resources",
    limits: [],
    queryBase,
    resource: running.origin,
    protectedUrl: `${queryBase}/streams`,
    fixture: { blobs: [], cast: seed.cast, sourceId: "https://fixture.invalid/source", streams: seed.streamFixtures, internalSubjectId: "subject-1" },
    grant: (selection: readonly ResourceStreamSelection[]): Promise<ResourceGrant> => {
      const grantId = `g-${Math.random().toString(36).slice(2)}`;
      return Promise.resolve({
        grantId,
        token: `product-token-${grantId}`,
        handles: {},
        issuedGrant: {
          grant_id: grantId,
          version: "0.1.0",
          source: { id: "https://fixture.invalid/source" },
          client: { client_id: "client-1" },
          streams: selection.map((chosen) => ({ name: chosen.name, fields: chosen.fields, required_fields: ["id"], instance_ids: ["h1"] })),
        },
      });
    },
  } as unknown as ResourcesFamily;
  const family = withIntrospectionPeer(base, backed, { client: clientAnswer });
  try {
    const wanted = INTROSPECTION_CASES.filter(({ requirements }) => requirements.some(({ id }) => records.includes(id)));
    const out = new Map<string, string>();
    for (const probe of wanted) {
      for (const result of await runFamilyAssertions(probe, { families: { resources: family } })) {
        out.set(result.caseId.split("@").at(-1) as string, result.outcome);
          }
    }
    return { out, calls: started.peer.calls(), reads: backed.reads() };
  } finally {
    backed.close();
    await running.close();
    await started.close();
  }
}

test("the run command's peer hands the product its address and an introspection client", async () => {
  const started = await startIntrospectionPeer();
  try {
    assert.deepEqual(Object.keys(started.environment).sort(), Object.values(INTROSPECTION_PEER_ENV).sort());
    assert.equal(started.environment[INTROSPECTION_PEER_ENV.authorizationServerUrl], started.peer.address);
    const token = started.peer.mint({ label: "t", answer: { active: true } });
    const call = (authorization?: string) =>
      fetch(`${started.peer.address}/oauth/introspect`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...(authorization && { authorization }) },
        body: new URLSearchParams({ token }).toString(),
      });
    assert.equal((await call()).status, 401);
    assert.equal((await call("Basic d3Jvbmc6d3Jvbmc=")).status, 401);
    const id = started.environment[INTROSPECTION_PEER_ENV.clientId];
    const secret = started.environment[INTROSPECTION_PEER_ENV.clientSecret];
    assert.equal((await call(`Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`)).status, 200);
    assert.deepEqual(started.peer.calls().map(({ authenticated }) => authenticated), [false, false, true]);
    assert.ok(!JSON.stringify(started.peer.calls()).includes(secret as string), "the log never keeps the secret");
  } finally {
    await started.close();
  }
});

const RECORDS = ["8.L2006c", "8.3-1"];

test("a product whose resource server asks the peer once, with the credential, passes both records", async () => {
  const { out, calls, reads } = await decide("honest", RECORDS);
  assert.equal(out.get("8.L2006c"), "pass", JSON.stringify([...out]));
  assert.equal(out.get("8.3-1"), "pass");
  assert.ok(reads.length >= 2 && calls.length >= 2);
});

for (const [behaviour, record] of [
  ["no-credential", "8.3-1"],
  ["asks-twice", "8.L2006c"],
] as const) {
  test(`a product that ${behaviour} fails ${record} from the peer's log`, async () => {
    const { out } = await decide(behaviour, RECORDS);
    assert.equal(out.get(record), "fail", JSON.stringify([...out]));
  });
}

test("a product that answers every read and never asks the peer passes neither record", async () => {
  const { out, calls } = await decide("never-asks", RECORDS);
  assert.equal(calls.length, 0);
  for (const record of RECORDS) {
    assert.notEqual(out.get(record), "pass", `${record}: ${JSON.stringify([...out])}`);
  }
});

test("a read the peer was never asked about is a local validation, and one it was asked about is not", async () => {
  const started = await startIntrospectionPeer();
  try {
    const token = started.peer.mint({ label: "t", answer: { active: true } });
    const credential = `Basic ${Buffer.from(`${started.environment[INTROSPECTION_PEER_ENV.clientId]}:${started.environment[INTROSPECTION_PEER_ENV.clientSecret]}`).toString("base64")}`;
    const before = started.peer.now();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const quiet = { kind: "client" as const, dispatchedAs: "client" as const, status: 200, startedAt: before, finishedAt: started.peer.now() };
    // The peer's clock ticks in milliseconds and a window includes both ends: without this gap the read can land in
    // the same millisecond the quiet window closed and be counted inside it.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const asking = started.peer.now();
    await fetch(`${started.peer.address}/oauth/introspect`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: credential },
      body: new URLSearchParams({ token }).toString(),
    });
    const asked = { kind: "owner" as const, dispatchedAs: "owner" as const, status: 200, startedAt: asking, finishedAt: started.peer.now() };
    assert.deepEqual(localValidationFromPeer(started.peer, [quiet, asked]).map(({ returnedKind, source }) => [returnedKind, source]), [["client", "local-validation"]]);
  } finally {
    await started.close();
  }
});

const FORM = "8.L1957a/rs-resolves-the-bearer-through-introspection-or-a-local-equivalent";

test("a product whose resource server puts the bearer in the query of a GET fails the request-form record, from the peer's log", async () => {
  assert.equal((await decide("honest", ["8.L1957a"])).out.get(FORM), "pass");
  const twin = await decide("asks-by-get", ["8.L1957a"]);
  assert.equal(twin.out.get(FORM), "fail", JSON.stringify([...twin.out]));
  assert.equal(twin.calls.at(0)?.method, "GET");
});

test("a product that asks about another bearer than the one it was sent does not pass the request-form record", async () => {
  const twin = await decide("wrong-token", ["8.L1957a", "8.L2006c"]);
  assert.notEqual(twin.out.get(FORM), "pass");
  assert.notEqual(twin.out.get("8.L2006c"), "pass");
});

test("without the peer the records keep their Not run reason and name the introspection capture", async () => {
  const seed = resourceData();
  const bare = { kind: "resources", limits: [], queryBase: "http://127.0.0.1:1/v1", resource: "http://127.0.0.1:1", fixture: { blobs: [], cast: seed.cast, sourceId: "s", streams: seed.streamFixtures }, grant: () => Promise.reject(new Error("unused")) } as unknown as ResourcesFamily;
  const [probe] = INTROSPECTION_CASES.filter(({ requirements }) => requirements.some(({ id }) => id === "8.3-1"));
  assert.ok(probe);
  const results = await runFamilyAssertions(probe, { families: { resources: bare } });
  for (const result of results) {
    assert.equal(result.outcome, "not-run");
    assert.match(JSON.stringify(result), /introspection/u);
  }
});
