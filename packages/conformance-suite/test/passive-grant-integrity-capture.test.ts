// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The grant-integrity trial (Core 10.3-1) made by the suite from a run's launcher `fault` verb and the kit's introspection.
// Protected risk: a product that serves a corrupted grant wider than it was issued read as clean, a product that refuses
// it read as not run, or a decision tied to the wrong stored record (the digest is the only tie).

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { kitPassiveEvidence } from "../src/harness/families/flip-passive-capture.ts";
import { evaluateAsGrantIntegrity, evaluateRsGrantIntegrity } from "../src/harness/grant-integrity-audit.ts";
import type { LegacyFixtures } from "../src/harness/seed/legacy-fixtures.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const NARROW = ["id", "granted"];
const WIDE = [...NARROW, "denied"];

/** A product whose stored copy of the original grant can be widened; `honest` products refuse the widened copy. */
async function product(honest: boolean) {
  let widened = false;
  const server = createServer((incoming, outgoing) => {
    const token = String(incoming.headers.authorization ?? "").replace("Bearer ", "");
    if (incoming.url?.startsWith("/.well-known/oauth-protected-resource")) {
      outgoing.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ pdpp_core_query_base: "/v1" }));
      return;
    }
    const corrupt = token === "narrow-token" && widened;
    const fields = token === "wide-token" || (corrupt && !honest) ? WIDE : NARROW;
    if (corrupt && honest) {
      outgoing.writeHead(401, { "content-type": "application/json" }).end("{}");
      return;
    }
    outgoing.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "r", data: Object.fromEntries(fields.map((field) => [field, "v"])) }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const calls: string[] = [];
  const stored = (grantId: string) => ({
    scope: (grantId === "g-narrow" && !widened ? NARROW : WIDE).map((field) => `s:${field}`),
    sha256: `${grantId === "g-narrow" ? (widened ? "c" : "a") : "b"}`.repeat(64),
  });
  const verb = async (change: string, grantId: string, selector?: string) => {
    calls.push(`${change}:${grantId}:${selector ?? ""}`);
    const before = stored(grantId);
    if (change === "grant-widen") widened = true;
    return { before, after: stored(grantId) };
  };
  const introspect = async (token: string) => {
    const refused = token === "narrow-token" && widened && honest;
    const fields = token === "wide-token" || (token === "narrow-token" && widened && !honest) ? WIDE : NARROW;
    return {
      status: 200,
      body: refused
        ? { active: false }
        : { active: true, authorization_details: [{ grant: { streams: [{ name: "s", fields }] } }] },
    };
  };
  return { calls, introspect, origin, verb, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const legacy = {
  grantIntegrityGrants: async () => ({
    narrow: { fields: NARROW, grant: { accessToken: "narrow-token", grantId: "g-narrow", streams: [] }, instanceId: "i" },
    stream: "s",
    wide: { fields: WIDE, grant: { accessToken: "wide-token", grantId: "g-wide", streams: [] }, instanceId: "i" },
  }),
} as unknown as LegacyFixtures;

async function trial(honest: boolean) {
  const p = await product(honest);
  try {
    const base = runFor(p.origin);
    const { passiveOperatorEvidence } = kitPassiveEvidence({
      introspect: () => p.introspect,
      legacy: async () => legacy,
      queryBase: () => "/v1",
      run: base,
      session: async () => undefined,
      sourceId: async () => "src",
      storedFault: async () => p.verb,
    });
    const evidence = await passiveOperatorEvidence("grantIntegrity");
    return { calls: p.calls, evidence: evidence?.grantIntegrity };
  } finally {
    await p.close();
  }
}

describe("the grant-integrity trial from the launcher's fault verb", () => {
  it("reads both stored grants, widens the original once with its integrity value as issued, and asks both tokens before and after", async () => {
    const { calls, evidence } = await trial(true);
    assert.deepEqual(calls, ["grant-read:g-narrow:", "grant-read:g-wide:", `grant-widen:g-narrow:${WIDE.join(",")}`]);
    assert.ok(evidence);
    assert.equal(evidence.as?.decisions.length, 4);
    assert.equal(evidence.rs?.decisions.length, 4);
    assert.equal(evidence.fixture.grants.corrupted.sha256, "c".repeat(64));
    assert.deepEqual(
      evidence.as?.decisions.map(({ outcome, presentedGrantSha256 }) => [outcome, presentedGrantSha256[0]]),
      [["active", "a"], ["active", "b"], ["inactive", "c"], ["active", "b"]]
    );
  });

  it("is judged clean for a product that refuses the widened copy and violated for one that serves it", async () => {
    const honest = (await trial(true)).evidence;
    const lax = (await trial(false)).evidence;
    assert.ok(honest && lax);
    for (const evaluate of [evaluateAsGrantIntegrity, evaluateRsGrantIntegrity]) {
      assert.equal(evaluate(honest).findings.some(({ state }) => state === "violated"), false);
      assert.equal(evaluate(lax).findings.some(({ state }) => state === "violated"), true);
    }
  });
});
