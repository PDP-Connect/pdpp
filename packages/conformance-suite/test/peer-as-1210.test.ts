// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startPeerAs } from "../src/harness/peer-as.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { INTROSPECTION_CASES, SEPARATED_HANDLE_CASE } from "../src/tests/resource-family-introspection.ts";
import { SEPARATED_RESOURCE_CASES } from "../src/tests/resource-family-separated.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const PEERS = /peers/u;
const ACTIVE = {
  active: true,
  pdpp_token_kind: "client",
  exp: 4_000_000_000,
  sub: "s",
};

async function introspect(address: string, token: string, init: { auth?: boolean } = {}) {
  const metadata = (await (await fetch(`${address}/.well-known/oauth-authorization-server`)).json()) as {
    introspection_endpoint: string;
  };
  const response = await fetch(metadata.introspection_endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...(init.auth === false ? {} : { authorization: `Basic ${Buffer.from("rs:secret").toString("base64")}` }),
    },
    body: new URLSearchParams({ token }).toString(),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

test("the peer serves RFC 8414 metadata and scripted RFC 7662 answers per bearer", async () => {
  const peer = await startPeerAs();
  try {
    const metadata = (await (await fetch(`${peer.address}/.well-known/oauth-authorization-server`)).json()) as Record<
      string,
      unknown
    >;
    assert.equal(metadata.issuer, peer.address);
    assert.equal(metadata.introspection_endpoint, `${peer.address}/oauth/introspect`);

    const honest = peer.mint({ label: "honest", answer: ACTIVE });
    const inactive = peer.mint({ label: "inactive", answer: ACTIVE, change: "inactive" });
    const past = peer.mint({ label: "past", answer: ACTIVE, expiresInSeconds: -30 });
    const dropped = peer.mint({ label: "dropped", answer: ACTIVE, drop: ["pdpp_token_kind"] });
    const malformed = peer.mint({ label: "malformed", answer: ACTIVE, set: { active: "yes" } });

    assert.deepEqual((await introspect(peer.address, honest)).body, ACTIVE);
    assert.deepEqual((await introspect(peer.address, inactive)).body, { active: false });
    const { body: expired } = await introspect(peer.address, past);
    assert.ok(typeof expired.exp === "number" && expired.exp < Date.now() / 1000);
    assert.equal("pdpp_token_kind" in (await introspect(peer.address, dropped)).body, false);
    assert.equal((await introspect(peer.address, malformed)).body.active, "yes");
    // A bearer the peer never minted is not active (RFC 7662 section 2.2).
    assert.deepEqual((await introspect(peer.address, "stranger")).body, { active: false });

    const [call] = peer.callsFor(honest);
    assert.equal(call?.basicPresent, true);
    assert.equal(call?.method, "POST");
    assert.equal(call?.mediaType, "application/x-www-form-urlencoded");
    assert.ok(!JSON.stringify(peer.calls()).includes(honest), "the log never keeps a bearer");
    assert.equal((await introspect(peer.address, honest, { auth: false })).status, 200);
    assert.equal(peer.callsFor(honest).at(-1)?.basicPresent, false);
  } finally {
    await peer.close();
  }
});

test("the peer holds an answer until released and delays one for real time", async () => {
  const peer = await startPeerAs();
  try {
    const held = peer.mint({ label: "held", answer: ACTIVE });
    const hold = peer.hold(held);
    let answered = false;
    const pending = introspect(peer.address, held).then((reply) => {
      answered = true;
      return reply;
    });
    await hold.arrived;
    assert.equal(answered, false);
    assert.equal(peer.callsFor(held).length, 0);
    hold.release();
    assert.equal((await pending).body.active, true);

    const slow = peer.mint({ label: "slow", answer: ACTIVE, delayMs: 150 });
    const started = Date.now();
    await introspect(peer.address, slow);
    assert.ok(Date.now() - started >= 140);
    const [call] = peer.callsFor(slow);
    assert.ok(call && call.answeredAt - call.receivedAt >= 0.14);
  } finally {
    await peer.close();
  }
});

const CASES = [
  SEPARATED_HANDLE_CASE,
  ...INTROSPECTION_CASES.filter(({ requirements }) => requirements.some(({ id }) => id === "8.1-4")),
  ...SEPARATED_RESOURCE_CASES.filter(({ requirements }) => requirements.some(({ id }) => id === "RS-24a")),
];
const MIGRATED = ["8.3-17a", "8.1-4", "RS-24a"] as const;

async function runMigrated(family: unknown) {
  const results: Awaited<ReturnType<typeof runLegacyFamilyAssertions>>[number][] = [];
  for (const probe of CASES) {
    // biome-ignore lint/performance/noAwaitInLoops: each case owns the fixture in turn.
    results.push(...(await runLegacyFamilyAssertions(probe, { families: { resources: family } } as never)));
  }
  return MIGRATED.map((id) => results.find(({ caseId }) => caseId.endsWith(`@${id}`)));
}

test("a conforming stand-in bound to the peer passes the three migrated records", async () => {
  const fixture = await startResourceStandIn();
  try {
    for (const result of await runMigrated(fixture)) {
      assert.equal(result?.outcome, "pass", JSON.stringify(result));
    }
  } finally {
    await fixture.close();
  }
});

test("without a binding for `peers` the migrated records are Not run and name it", async () => {
  const fixture = await startResourceStandIn();
  const unbound = {
    ...fixture,
    openSeparatedResources: async (options?: Parameters<NonNullable<typeof fixture.openSeparatedResources>>[0]) => {
      const { bindPeer: _bindPeer, ...facet } = await (
        fixture.openSeparatedResources as NonNullable<typeof fixture.openSeparatedResources>
      )(options);
      return facet;
    },
  };
  try {
    for (const result of await runMigrated(unbound)) {
      assert.notEqual(result?.outcome, "pass", JSON.stringify(result));
      assert.notEqual(result?.outcome, "fail", JSON.stringify(result));
      assert.match(JSON.stringify(result), PEERS, JSON.stringify(result));
    }
  } finally {
    await fixture.close();
  }
});
