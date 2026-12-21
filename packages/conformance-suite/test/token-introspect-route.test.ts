// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The product's answer to a token question, asked by the suite through the kit's `introspect` route.
// Protected risk: a token case stops at "no introspection" for a product that has the route, the question goes out under
// a credential of the wrong scope (the product then answers inactive for a live token), the product's refusal is
// swallowed, or the client's own question carries the owner's credential.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { authorizationKitMembers } from "../src/harness/families/authorization-kit-members.ts";
import { tokensFamilyFromKit } from "../src/harness/families/tokens-from-kit.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { kitIntrospect } from "../src/harness/seed/token-introspect.ts";
import { OWNER_TOKEN, runFor } from "./fixtures/kit-stand-in.ts";

const MINTED = "minted-owner-token";

async function product(refuseInstanceMint = false) {
  const seen: { url: string | undefined; authorization: string | undefined; body: string }[] = [];
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk) => {
      body += chunk;
    });
    incoming.on("end", () => {
      seen.push({ url: incoming.url, authorization: incoming.headers.authorization, body });
      const json = (status: number, value: unknown) => outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (incoming.url === "/owner/token") {
        // A connection the product has not registered yet: only the source-wide mint is honoured.
        if (refuseInstanceMint && JSON.parse(body || "{}").instance_id) return json(404, { error: "unknown_connection" });
        return json(200, { access_token: MINTED });
      }
      if (incoming.url === "/.well-known/oauth-authorization-server") return json(200, { introspection_endpoint: `http://${incoming.headers.host}/introspect` });
      if (incoming.url === "/introspect") {
        // Only a credential minted for the source asks; the owner's own answers a live token as inactive.
        if (incoming.headers.authorization === `Bearer ${MINTED}`) return json(200, { active: true, token: new URLSearchParams(body).get("token") });
        if (incoming.headers.authorization === `Bearer ${OWNER_TOKEN}`) return json(200, { active: false });
        return json(401, { error: "invalid_client" });
      }
      return json(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = runFor(origin);
  const withMint = (mint: boolean): KitRun => {
    const { ownerTokenMint: _own, ...others } = base.parameters.routes ?? {};
    return {
      ...base,
      parameters: {
        ...base.parameters,
        routes: {
          ...others,
          introspect: { method: "POST", url: "{as}/introspect", as: "owner", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "token={token}" },
          ...(mint && { ownerTokenMint: { method: "POST", url: "{as}/owner/token", as: "owner", body: { source_id: "{sourceAlias}", instance_id: "{instance}" }, returns: { token: "$.access_token" } } }),
        },
      },
    };
  };
  return { origin, seen, withMint, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const values = () => Promise.resolve({ source: "https://fixture.invalid/source", sourceAlias: "alias", instance: "inst", instanceId: "inst" });

describe("the kit's introspect route", () => {
  it("is absent when the kit declares none, so the case stops naming the member", async () => {
    const p = await product();
    try {
      const run = p.withMint(false);
      const { introspect: _removed, ...routes } = run.parameters.routes ?? {};
      assert.equal(kitIntrospect({ ...run, parameters: { ...run.parameters, routes } }), undefined);
    } finally {
      await p.close();
    }
  });

  it("asks under the credential it is given when the token belongs to another source than the case's", async () => {
    const p = await product();
    try {
      const ask = kitIntrospect(p.withMint(true), values);
      assert.ok(ask);
      // Another source's token, asked about with that source's own credential, is active; asked with the case's, it is not.
      const other = await ask("their-token", MINTED);
      assert.equal((other.body as { active?: boolean }).active, true);
      assert.equal(p.seen.at(-1)?.authorization, `Bearer ${MINTED}`);
      const own = await ask("their-token", OWNER_TOKEN);
      assert.equal((own.body as { active?: boolean }).active, false);
    } finally {
      await p.close();
    }
  });

  it("asks under a credential minted for the case's source, and sends the token in the form body", async () => {
    const p = await product();
    try {
      const ask = kitIntrospect(p.withMint(true), values);
      assert.ok(ask);
      const answer = await ask("tok_abc");
      assert.deepEqual({ status: answer?.status, body: answer?.body }, { status: 200, body: { active: true, token: "tok_abc" } });
      assert.equal(answer?.response?.status, 200, "the recorded exchange is retained");
      const question = p.seen.find(({ url }) => url === "/introspect");
      assert.equal(question?.authorization, `Bearer ${MINTED}`);
      assert.equal(question?.body, "token=tok_abc");
    } finally {
      await p.close();
    }
  });

  it("falls back to the source-wide mint when the product refuses the mint that names an instance", async () => {
    const p = await product(true);
    try {
      const answer = await kitIntrospect(p.withMint(true), values)?.("tok_abc");
      assert.deepEqual({ status: answer?.status, body: answer?.body }, { status: 200, body: { active: true, token: "tok_abc" } });
      assert.equal(answer?.response?.status, 200, "the recorded exchange is retained");
    } finally {
      await p.close();
    }
  });

  it("mints once for a run of questions", async () => {
    const p = await product();
    try {
      const ask = kitIntrospect(p.withMint(true), values);
      await ask?.("a");
      await ask?.("b");
      assert.equal(p.seen.filter(({ url }) => url === "/owner/token").length, 1);
    } finally {
      await p.close();
    }
  });

  it("asks under the owner's own credential when the kit declares no mint, and returns the product's answer as it came", async () => {
    const p = await product();
    try {
      const answer = await kitIntrospect(p.withMint(false), values)?.("tok_abc");
      assert.deepEqual({ status: answer?.status, body: answer?.body }, { status: 200, body: { active: false } });
      assert.equal(answer?.response?.status, 200, "the recorded exchange is retained");
    } finally {
      await p.close();
    }
  });
});

describe("the token family's introspection", () => {
  const family = (run: KitRun, origin: string, introspect?: ReturnType<typeof kitIntrospect>) =>
    tokensFamilyFromKit({
      // The journey's one captured, issuer-bound discovery document: the same one the product serves.
      journey: {
        client: () => ({ id: "client_1", redirectUri: "http://127.0.0.1/callback" }),
        otherClient: () => undefined,
        metadataUrl: () => `${origin}/.well-known/oauth-authorization-server`,
        issuerBoundMetadata: () => ({ introspection_endpoint: `${origin}/introspect` }),
      } as never,
      metadataUrl: `${origin}/.well-known/oauth-authorization-server`,
      queryBase: `${origin}/v1`,
      fixture: { fields: ["id"], sourceId: "https://fixture.invalid/source", stream: "items" },
      run,
      ...(introspect && { introspect }),
    });

  it("uses the kit's route for the resource server's channel", async () => {
    const p = await product();
    try {
      const run = p.withMint(true);
      const answer = (await family(run, p.origin, kitIntrospect(run, values)).introspect("tok_abc")) as { status?: number; body?: unknown } | undefined;
      assert.deepEqual({ status: answer?.status, body: answer?.body }, { status: 200, body: { active: true, token: "tok_abc" } });
    } finally {
      await p.close();
    }
  });

  it("still stops naming the member when the kit declares no route", async () => {
    const p = await product();
    try {
      assert.throws(() => family(p.withMint(true), p.origin).introspect("tok_abc"), /introspect/u);
    } finally {
      await p.close();
    }
  });

  it("puts the client's own question to the metadata's endpoint with the client id and no owner credential", async () => {
    const p = await product();
    try {
      const answer = await family(p.withMint(true), p.origin).introspectAsClient?.("tok_abc");
      assert.equal(answer?.status, 401);
      assert.deepEqual(answer?.body, { error: "invalid_client" });
      const question = p.seen.find(({ url }) => url === "/introspect");
      assert.equal(question?.authorization, undefined);
      assert.equal(new URLSearchParams(question?.body).get("client_id"), "client_1");
    } finally {
      await p.close();
    }
  });
});

describe("the authorization family's introspection", () => {
  const journey = { otherClient: () => undefined, hostedIdentities: () => undefined, ownerSession: () => Promise.resolve(undefined) };

  it("asks under a credential minted for the selection source, once that source is seeded", async () => {
    const p = await product();
    try {
      const members = await authorizationKitMembers(journey, p.withMint(true), true);
      const answer = await members.introspect?.("tok_abc");
      assert.deepEqual({ status: answer?.status, body: answer?.body }, { status: 200, body: { active: true, token: "tok_abc" } });
    } finally {
      await p.close();
    }
  });

  it("offers none before the source is seeded, so no question goes out for a grant that cannot exist", async () => {
    const p = await product();
    try {
      assert.equal((await authorizationKitMembers(journey, p.withMint(true), false)).introspect, undefined);
    } finally {
      await p.close();
    }
  });
});

describe("the introspect credential after the product started again", () => {
  it("is minted again for the case's source when the kept one is refused", async () => {
    let boot = 1;
    const seen: { sourceId: unknown; authorization: string | undefined }[] = [];
    const server = createServer((incoming, outgoing) => {
      let body = "";
      incoming.on("data", (chunk) => {
        body += chunk;
      });
      incoming.on("end", () => {
        const json = (status: number, value: unknown) => outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
        if (incoming.url === "/owner/token") {
          const sourceId = JSON.parse(body || "{}").source_id;
          seen.push({ sourceId, authorization: undefined });
          return json(200, { access_token: `boot${boot}-${sourceId}` });
        }
        if (incoming.url === "/.well-known/oauth-authorization-server") return json(200, { introspection_endpoint: `http://${incoming.headers.host}/introspect` });
        if (incoming.url === "/introspect") {
          seen.push({ sourceId: "introspect", authorization: incoming.headers.authorization });
          if (incoming.headers.authorization === `Bearer boot${boot}-alias`) return json(200, { active: true });
          return json(401, { error: "invalid_client" });
        }
        return json(404, {});
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const base = runFor(origin);
      const { ownerTokenMint: _own, ...others } = base.parameters.routes ?? {};
      const run: KitRun = {
        ...base,
        parameters: {
          ...base.parameters,
          routes: {
            ...others,
            introspect: { method: "POST", url: "{as}/introspect", as: "owner", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "token={token}" },
            ownerTokenMint: { method: "POST", url: "{as}/owner/token", as: "owner", body: { source_id: "{sourceAlias}" }, returns: { token: "$.access_token" } },
          },
        },
      };
      const ask = kitIntrospect(run, values);
      assert.ok(ask);
      assert.deepEqual((await ask("t")).body, { active: true });
      boot = 2;
      assert.deepEqual((await ask("t")).body, { active: true });
      assert.ok(seen.filter((row) => row.sourceId !== "introspect").every((row) => row.sourceId === "alias"));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
