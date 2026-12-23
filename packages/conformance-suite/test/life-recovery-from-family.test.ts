// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Lifecycle recovery as the grant's client asks for it, over the token family's owner approval. Protected risk: a recovery
// request sent as another client than the one that holds the grants, a mixed request that drops its ordinary detail, or a
// reply the suite rewrote.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { LIFECYCLE_RECOVERY } from "../src/harness/client-selection.ts";
import { ordinaryAuthorizationFromFamily, recoveryFromFamily } from "../src/harness/families/flip-life-recovery.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";

async function authorizationServer(refuseRecovery = false) {
  const tokenForms: Record<string, string>[] = [];
  let pushedState: string | null = null;
  let origin = "";
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk) => {
      body += chunk;
    });
    incoming.on("end", () => {
      const reply = (status: number, json: unknown) => {
        outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
      };
      if (incoming.url === "/meta") {
        reply(200, {
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          pushed_authorization_request_endpoint: `${origin}/par`,
        });
      } else if (incoming.url === "/par") {
        const form = Object.fromEntries(new URLSearchParams(body));
        pushedState = form.state ?? null;
        const details = JSON.parse(form.authorization_details ?? "[]") as { type?: string; processing_permissions?: unknown }[];
        if (details.some((detail) => "processing_permissions" in detail || (refuseRecovery && detail.type === LIFECYCLE_RECOVERY))) {
          reply(400, { error: "invalid_authorization_details" });
        } else {
          reply(201, { request_uri: "urn:example:par:1" });
        }
      } else if (incoming.url === "/token") {
        const form = Object.fromEntries(new URLSearchParams(body));
        tokenForms.push(form);
        reply(200, { access_token: "recovery-token", authorization_details: [{ type: LIFECYCLE_RECOVERY, grant_ids: ["grt_1"] }] });
      } else {
        reply(404, {});
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const asked: URL[] = [];
  const family = {
    kind: "tokens",
    limits: [],
    authorizationEntry: "direct",
    approve: async (authorizationUrl: string) => {
      const url = new URL(authorizationUrl);
      asked.push(url);
      return `http://127.0.0.1:1/callback?code=c1&state=${url.searchParams.get("state") ?? pushedState}`;
    },
    client: { id: "public-client", redirectUri: "http://127.0.0.1:1/callback", authentication: "public" },
    metadataUrl: `${origin}/meta`,
    ordinaryDetail: { type: "data_access", marker: "ordinary" },
  } as unknown as TokenLifecycleFamily;
  return { family, asked, tokenForms, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("lifecycle recovery over the token family", () => {
  it("asks for exactly the grants named, as the grant's client, and returns the token endpoint's reply", async () => {
    const as = await authorizationServer();
    try {
      const reply = await recoveryFromFamily(as.family).recover("public-client", ["grt_1"]);
      assert.equal(reply.status, 200);
      assert.deepEqual(JSON.parse(as.asked[0]?.searchParams.get("authorization_details") ?? ""), [{ type: LIFECYCLE_RECOVERY, grant_ids: ["grt_1"] }]);
      assert.equal(as.tokenForms[0]?.client_id, "public-client");
      assert.equal(as.tokenForms[0]?.code, "c1");
      assert.equal((reply.body as { access_token: string }).access_token, "recovery-token");
    } finally {
      await as.close();
    }
  });

  it("adds the ordinary detail when the case asks for a mixed request", async () => {
    const as = await authorizationServer();
    try {
      await recoveryFromFamily(as.family).recover("public-client", ["grt_1"], { mixed: true });
      const details = JSON.parse(as.asked[0]?.searchParams.get("authorization_details") ?? "") as { marker?: string }[];
      assert.equal(details.length, 2);
      assert.equal(details[1]?.marker, "ordinary");
    } finally {
      await as.close();
    }
  });

  it("captures the token exchange, and stops without sending for a client that is not the fixture's (broken twin)", async () => {
    const as = await authorizationServer();
    try {
      const members = recoveryFromFamily(as.family);
      const captured = await members.recoverWithCapture("public-client", ["grt_1"]);
      assert.equal(captured?.status, 200);
      assert.ok(captured?.evidence.request, "the exchange carries its request for the case to cite");
      const before = as.tokenForms.length;
      await assert.rejects(Promise.resolve(members.recover("someone-else", ["grt_1"])), (error: unknown) => error instanceof CaseStop && error.outcome.outcome === "not-run");
      assert.equal(as.tokenForms.length, before);
    } finally {
      await as.close();
    }
  });

  it("sends exactly the details the case supplies as one ordinary request, and offers the family's ordinary detail", async () => {
    const as = await authorizationServer();
    try {
      const members = ordinaryAuthorizationFromFamily(as.family);
      assert.deepEqual(members.ordinaryDetail, { type: "data_access", marker: "ordinary" });
      const reply = await members.authorizeDetails?.([{ type: "data_access", marker: "wide" }, { type: "data_access", marker: "narrow" }]);
      assert.equal(reply?.status, 200);
      assert.deepEqual(JSON.parse(as.asked[0]?.searchParams.get("authorization_details") ?? ""), [
        { type: "data_access", marker: "wide" },
        { type: "data_access", marker: "narrow" },
      ]);
      assert.ok(reply?.request, "the exchange carries its request for the case to cite");
    } finally {
      await as.close();
    }
  });

  it("records a real recovery PAR refusal without turning it into token issuance evidence", async () => {
    const as = await authorizationServer(true);
    try {
      const pushed = { ...as.family, authorizationEntry: undefined } as unknown as TokenLifecycleFamily;
      const members = recoveryFromFamily(pushed);
      const reply = await members.recover("public-client", ["grt_1"]);
      assert.equal(reply.status, 400);
      assert.deepEqual(reply.body, { error: "invalid_authorization_details" });
      assert.ok(reply.request);
      assert.equal(as.asked.length, 0);
      assert.equal(as.tokenForms.length, 0);
      await assert.rejects(members.recoverWithCapture("public-client", ["grt_1"]), CaseStop);
      assert.equal(as.tokenForms.length, 0);
    } finally {
      await as.close();
    }
  });

  it("returns a pushed-request refusal as the reply instead of stopping at the fixture, and still issues the control", async () => {
    const as = await authorizationServer();
    try {
      const pushedFamily = { ...as.family, authorizationEntry: undefined } as unknown as TokenLifecycleFamily;
      const members = ordinaryAuthorizationFromFamily(pushedFamily);
      const refused = await members.authorizeDetails?.([
        { type: "data_access", processing_permissions: null },
      ]);
      assert.equal(refused?.status, 400);
      assert.deepEqual(refused?.body, { error: "invalid_authorization_details" });
      assert.equal(as.tokenForms.length, 0, "no code was redeemed for the refused request");
      const control = await members.authorizeDetails?.([{ type: "data_access", marker: "ordinary" }]);
      assert.equal(control?.status, 200);
      assert.equal(as.tokenForms.length, 1);
    } finally {
      await as.close();
    }
  });
});
