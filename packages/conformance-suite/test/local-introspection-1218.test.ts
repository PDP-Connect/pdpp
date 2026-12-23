// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The introspection facet of a co-located product, built from what a kit declares (harness/kit/local-introspection.ts), and
// the launcher's `fault` verb behind the case channel. Protected risk: a co-located product's grant-context, token-kind and
// cache-age rules stopped on "no introspection control" because the suite had no way to ask the product about a bearer, end
// a grant, or change one stored grant; and a facet that reports a change it did not observe.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { caseChannelClient } from "../src/harness/case-channel-client.ts";
import { isStop } from "../src/harness/case-stop.ts";
import { kitLocalIntrospection } from "../src/harness/kit/local-introspection.ts";
import { request } from "../src/harness/http.ts";
import { CaseStop } from "../src/harness/stop.ts";
import { openCaseChannel, type ChannelContext } from "../src/run/case-channel.ts";
import type { InstanceView } from "../src/run/executor.ts";

/** A product stand-in: tokens with a grant and a state, a protected read, and the ending of a grant. */
async function product() {
  const grants = new Map<string, { active: boolean; exp?: number }>([["g1", { active: true, exp: Math.floor(Date.now() / 1000) + 300 }]]);
  const server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url?.startsWith("/v1/streams/")) {
      const bearer = req.headers.authorization?.slice(7);
      res.statusCode = bearer === "tok1" && grants.get("g1")?.active ? 200 : 401;
      res.end("{}");
      return;
    }
    res.end("{}");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const introspect = async (token: string) => {
    const g = token === "tok1" ? grants.get("g1") : undefined;
    return { status: 200, body: g ? { active: g.active, pdpp_token_kind: "client", grant_id: "g1", ...(g.exp ? { exp: g.exp } : {}) } : { active: false } };
  };
  return {
    origin,
    grants,
    introspect,
    endGrant: async (id: string) => {
      const g = grants.get(id);
      if (g) g.active = false;
    },
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

describe("the co-located facet", () => {
  it("offers the product's own answer to a token question, unedited, for the cases that judge a token's resolved context", async () => {
    const p = await product();
    try {
      const facet = kitLocalIntrospection({ introspect: p.introspect, queryBase: `${p.origin}/v1` });
      const answer = await facet.introspect?.("tok1");
      assert.equal(answer?.status, 200);
      assert.deepEqual(answer?.body, (await p.introspect("tok1")).body);
      assert.equal((await facet.introspect?.("unknown"))?.status, 200);
    } finally {
      await p.close();
    }
  });

  it("records each protected read with the product's own resolution of the bearer, before the case sees the reply", async () => {
    const p = await product();
    try {
      const facet = kitLocalIntrospection({ introspect: p.introspect, queryBase: `${p.origin}/v1`, endGrant: p.endGrant });
      assert.equal(facet.localEquivalent, true);
      assert.deepEqual(facet.calls(), []);
      const handled = facet.requests().length;
      const reply = await request(p.origin, "/v1/streams/s/records", { token: "tok1" });
      const [seen, ...more] = facet.requests().slice(handled);
      assert.equal(more.length, 0);
      assert.equal(seen?.status, reply.status);
      assert.equal(seen?.path, "/v1/streams/s/records");
      assert.equal(seen?.localAuthorization?.active, true);
      assert.ok((seen?.localAuthorization?.expiresIn ?? 0) > 200);
    } finally {
      await p.close();
    }
  });

  it("offers each source's owner context only when the kit gave a way to ask for them", async () => {
    const p = await product();
    try {
      const ask = async () => [{ source: "a", status: 200, body: {} }];
      const given = kitLocalIntrospection({ introspect: p.introspect, queryBase: `${p.origin}/v1`, ownerContexts: ask });
      assert.deepEqual(await given.ownerContexts?.(), await ask());
      assert.equal(kitLocalIntrospection({ introspect: p.introspect, queryBase: `${p.origin}/v1` }).ownerContexts, undefined);
    } finally {
      await p.close();
    }
  });

  it("ends a grant through the owner's route and reports inactivity only after the product's own answer says so", async () => {
    const p = await product();
    try {
      const facet = kitLocalIntrospection({ introspect: p.introspect, queryBase: `${p.origin}/v1`, endGrant: p.endGrant });
      await facet.answer("tok1", "inactive");
      assert.equal(p.grants.get("g1")?.active, false);
    } finally {
      await p.close();
    }
  });

  it("makes the bearer inactive by the client's own revocation when the product offers it, and does not end the grant by the owner's route", async () => {
    const p = await product();
    try {
      const revoked: (string | undefined)[] = [];
      let ended = 0;
      const facet = kitLocalIntrospection({
        introspect: p.introspect,
        queryBase: `${p.origin}/v1`,
        endGrant: async () => {
          ended += 1;
        },
        revokeAccessToken: async (token, clientId) => {
          revoked.push(`${token}:${clientId}`);
          await p.endGrant("g1");
          return "revoked";
        },
      });
      await facet.answer("tok1", "inactive");
      assert.deepEqual(revoked, ["tok1:undefined"]);
      assert.equal(ended, 0);
      assert.equal(p.grants.get("g1")?.active, false);
    } finally {
      await p.close();
    }
  });

  it("falls back to the owner's ending when the product advertises no revocation endpoint", async () => {
    const p = await product();
    try {
      const facet = kitLocalIntrospection({ introspect: p.introspect, queryBase: `${p.origin}/v1`, endGrant: p.endGrant, revokeAccessToken: async () => "not-offered" });
      await facet.answer("tok1", "inactive");
      assert.equal(p.grants.get("g1")?.active, false);
    } finally {
      await p.close();
    }
  });

  it("broken twin: a revocation the product ignores is not reported as inactive", async () => {
    const p = await product();
    try {
      const facet = kitLocalIntrospection({ introspect: p.introspect, queryBase: `${p.origin}/v1`, revokeAccessToken: async () => "revoked" });
      await assert.rejects(Promise.resolve(facet.answer("tok1", "inactive")), (error) => isStop(error) && /active:false/u.test((error as Error).message));
    } finally {
      await p.close();
    }
  });

  it("broken twin: an ending the product ignores is not reported as inactive", async () => {
    const p = await product();
    try {
      const facet = kitLocalIntrospection({ introspect: p.introspect, queryBase: `${p.origin}/v1`, endGrant: async () => undefined });
      await assert.rejects(Promise.resolve(facet.answer("tok1", "inactive")), (error) => isStop(error) && /active:false/u.test((error as Error).message));
    } finally {
      await p.close();
    }
  });

  it("passes a stored change to the launcher with the grant the product names, and returns its read-back", async () => {
    const p = await product();
    try {
      const calls: unknown[][] = [];
      const facet = kitLocalIntrospection({
        introspect: p.introspect,
        queryBase: `${p.origin}/v1`,
        storedFault: async (...args) => {
          calls.push(args);
          return { before: ["a"], after: ["b"] };
        },
      });
      const change = await facet.answer("tok1", "floor-absent", "notes");
      assert.deepEqual(calls, [["floor-absent", "g1", "notes"]]);
      assert.deepEqual(change, { before: ["a"], after: ["b"] });
    } finally {
      await p.close();
    }
  });

  it("names an owner's bearer, which has no grant, by the digest of the token for a change of the token's own kind", async () => {
    const calls: unknown[][] = [];
    const facet = kitLocalIntrospection({
      introspect: async () => ({ status: 200, body: { active: true, pdpp_token_kind: "owner" } }),
      queryBase: "http://127.0.0.1:1/v1",
      storedFault: async (...args) => {
        calls.push(args);
        return {};
      },
    });
    await facet.answer("owner-tok", "kind-unknown");
    assert.deepEqual(calls, [["kind-unknown", `token:${createHash("sha256").update("owner-tok").digest("hex")}`, undefined]]);
    // A change that needs a grant still stops for an owner's bearer.
    await assert.rejects(Promise.resolve(facet.answer("owner-tok", "floor-absent")), (error) => isStop(error));
  });

  it("broken twin: with no launcher fault verb a stored change stops the case naming the control, and nothing is claimed", async () => {
    const p = await product();
    try {
      const facet = kitLocalIntrospection({ introspect: p.introspect, queryBase: `${p.origin}/v1` });
      await assert.rejects(Promise.resolve(facet.answer("tok1", "kind-unknown")), (error) => isStop(error) && /fault/u.test((error as Error).message));
      await assert.rejects(Promise.resolve(facet.answer("tok1", "binding-swap")), (error) => isStop(error));
    } finally {
      await p.close();
    }
  });

  it("will not wait out more than two minutes for an exp that is further away", async () => {
    const p = await product();
    try {
      const facet = kitLocalIntrospection({ introspect: p.introspect, queryBase: `${p.origin}/v1`, sleep: async () => undefined });
      await assert.rejects(Promise.resolve(facet.answer("tok1", "exp-soon")), (error) => isStop(error) && /two minutes/u.test((error as Error).message));
      await assert.rejects(Promise.resolve(facet.advance(500)), (error) => isStop(error));
      await facet.answer("tok1", "exp-absent");
    } finally {
      await p.close();
    }
  });
});

describe("the fault action of the case channel", () => {
  async function run(fault: ChannelContext["fault"]) {
    const live = createServer((_q, r) => r.end("ok"));
    await new Promise<void>((done) => live.listen(0, "127.0.0.1", () => done()));
    const view = { health: `http://127.0.0.1:${(live.address() as { port: number }).port}/h`, n: 1 } as InstanceView;
    const context: ChannelContext = {
      token: "t".repeat(32),
      parameters: { addresses: {}, contract: "", instance: { kind: "throwaway" }, subject: { id: "x" }, launcher: { command: [], verbs: ["fault"] } } as never,
      clock: async () => "moved",
      startSecond: async () => view,
      endSecond: async () => ({ clean: true }),
      instance: () => ({ ...view, operatorEvents: "x" }) as InstanceView,
      crash: async () => 0,
      startAgain: async () => view,
      stopProduct: async () => ({ clean: true }),
      saveState: () => "",
      restoreState: () => undefined,
      ...(fault && { fault }),
    };
    const { Root } = await import("../src/run/safe-remove.ts");
    const dir = Root.make("pdpp-test-");
    const channel = await openCaseChannel(context, dir.path);
    return {
      client: caseChannelClient(channel.address, context.token),
      close: async () => {
        await channel.close();
        await new Promise<void>((done) => live.close(() => done()));
        dir.dispose();
      },
    };
  }

  it("runs the launcher's fault verb with the change and the grant, reads back what it printed and confirms the product answers", async () => {
    let flags: readonly string[] = [];
    const r = await run(async (given) => {
      flags = given;
      return { outcome: "done", stdout: JSON.stringify({ before: 1, after: 2 }) };
    });
    try {
      assert.equal((await r.client.abilities()).fault, true);
      assert.deepEqual(await r.client.storedFault?.("floor-absent", "g1", "s"), { before: 1, after: 2 });
      assert.deepEqual(flags, ["--change", "floor-absent", "--grant", "g1", "--selector", "s"]);
    } finally {
      await r.close();
    }
  });

  it("broken twins: a change outside the closed list, a launcher that does not offer it, and one that fails are refused", async () => {
    const r = await run(async () => ({ outcome: "not-offered", stdout: "" }));
    try {
      await assert.rejects(r.client.storedFault?.("format-disk", "g1") as Promise<unknown>, /closed list/u);
      await assert.rejects(r.client.storedFault?.("kind-case", "g1") as Promise<unknown>, (error: unknown) => error instanceof CaseStop && error.outcome.reason.code === "control:launcher.fault.kind-case");
    } finally {
      await r.close();
    }
    const failing = await run(async () => ({ outcome: "failed", stdout: "", message: "the launcher's `fault` exited 1: boom" }));
    try {
      await assert.rejects(failing.client.storedFault?.("kind-case", "g1") as Promise<unknown>, /boom/u);
    } finally {
      await failing.close();
    }
  });
});

describe("the facet's outbound-connection trace", () => {
  it("offers the launcher's trace as the facet's outbound measurement, and none when the kit builds none", async () => {
    const outbound = { mark: async () => 3, since: async () => [] };
    const parts = { introspect: async () => ({ status: 200, body: {} }), queryBase: "http://127.0.0.1:1/v1" };
    assert.equal(kitLocalIntrospection({ ...parts, outbound }).outbound, outbound);
    assert.equal(kitLocalIntrospection(parts).outbound, undefined);
  });
});

describe("the outbound trace of a product that holds clients by document address", () => {
  it("sets aside the connections to the document host and keeps every other", async () => {
    const { withoutDocumentHost } = await import("../src/harness/kit/outbound-trace.ts");
    const seen = [
      { family: "inet", address: "104.16.231.132", port: 443 },
      { family: "inet", address: "93.184.216.34", port: 443 },
    ];
    assert.deepEqual(withoutDocumentHost(seen, new Set(["104.16.231.132"])), [seen[1]]);
    assert.deepEqual(withoutDocumentHost(seen, new Set()), seen);
  });
});
