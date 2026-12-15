// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product whose owner approves through its own routes, with no page, still gets its grant from the suite: the suite
// starts the request, reads the review, takes the owner's decision and redeems the code with PKCE.
//
// Protected risk: an approval that goes through although the review shows something other than what the case asked for,
// or a code redeemed with a verifier the product never saw the challenge for, so a grant is credited that no owner
// decided on.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitParameters, KitRun } from "../src/harness/kit/kit-config.ts";
import type { RouteTemplate } from "../src/harness/kit/route-template.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";

const OWNER_TOKEN = "owner-token";
const SOURCE = "https://fixture.invalid/source";
const SELECTION = [{ name: "notes", fields: ["id", "title"], instanceIds: ["inst-a"] }];

interface Faults {
  /** The review names no stream, whatever was asked. */
  reviewDropsStream?: boolean;
  /** The decision route refuses the approval. */
  refuseApproval?: boolean;
}

async function product(faults: Faults = {}) {
  const seen = { challenge: "", decisions: [] as string[], bearers: [] as string[] };
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      const path = new URL(request.url ?? "/", "http://stand-in").pathname;
      if (path === "/register") return send(201, { client_id: "client-1" });
      if (path.startsWith("/api/") && request.headers.authorization !== `Bearer ${OWNER_TOKEN}` && path !== "/api/token") return send(401, {});
      if (path === "/api/authorize") {
        const asked = JSON.parse(body) as { code_challenge: string; authorization_details: unknown[] };
        seen.challenge = asked.code_challenge;
        return send(201, { session: "s-1" });
      }
      if (path === "/api/review") {
        return send(200, { digest: "d-1", streams: faults.reviewDropsStream ? [] : [{ name: "notes" }] });
      }
      if (path === "/api/decide") {
        const decided = JSON.parse(body) as { decision: string; digest?: string };
        seen.decisions.push(`${decided.decision}:${decided.digest}`);
        if (decided.decision === "deny") return send(200, { error: "access_denied" });
        return faults.refuseApproval ? send(403, { error: "not_allowed" }) : send(200, { code: "code-1", grant_id: "grt_1" });
      }
      if (path === "/api/token") {
        const form = new URLSearchParams(body);
        const verifier = form.get("code_verifier") ?? "";
        if (createHash("sha256").update(verifier).digest("base64url") !== seen.challenge) return send(400, { error: "invalid_grant" });
        return send(200, {
          access_token: "client-token",
          grant_id: "grt_1",
          authorization_details: [{ streams: [{ name: "notes", instance_ids: ["cin_9"] }], grant: { grant_id: "grt_1" } }],
        });
      }
      return send(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    seen,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function parameters(without?: string): KitParameters {
  const routes: Record<string, RouteTemplate> = {
    clientRegister: { method: "POST", url: "{as}/register", as: "none", body: { redirect_uris: ["{peer.client}/callback"] }, returns: { clientId: "$.client_id" } },
    authorizeRequest: {
      method: "POST",
      url: "{as}/api/authorize",
      as: "owner",
      body: { client_id: "{clientId}", redirect_uri: "{redirectUri}", code_challenge: "{codeChallenge}", authorization_details: "{authorizationDetails}" },
      returns: { sessionId: "$.session" },
    },
    reviewRead: { method: "GET", url: "{as}/api/review?session={sessionId}", as: "owner", returns: { reviewDigest: "$.digest", streams: "$.streams" } },
    reviewDecision: {
      method: "POST",
      url: "{as}/api/decide",
      as: "owner",
      body: { session: "{sessionId}", decision: "{decision}", digest: "{reviewDigest?}" },
      returns: { code: "$.code", grantId: "$.grant_id", error: "$.error" },
    },
    tokenExchange: {
      method: "POST",
      url: "{as}/api/token",
      as: "none",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=authorization_code&code={code}&client_id={clientId}&code_verifier={codeVerifier}",
    },
  };
  if (without) delete routes[without];
  return {
    authorizationEntry: { flow: "api-approval", pkce: true },
    clients: [{ name: "client", registration: "route" }],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    identities: { owner: { credential: "${OWNER_TOKEN}" } },
    routes,
  };
}

const runFor = (origin: string, without?: string): KitRun => ({
  bases: { as: origin, rs: origin },
  multiInstance: false,
  parameters: parameters(without),
  secrets: { OWNER_TOKEN },
});

describe("a grant for a product whose owner approves by its own routes", () => {
  it("returns the grant the product issued, with the handle it served for the selected instance, redeemed with the PKCE verifier", async () => {
    const live = await product();
    const journey = await AuthorizationJourney.open(runFor(live.origin));
    try {
      const grant = await journey.grant(SELECTION, { sourceId: SOURCE });
      assert.equal(grant.token, "client-token");
      assert.equal(grant.grantId, "grt_1");
      assert.deepEqual(grant.handles, { "inst-a": "cin_9" });
      assert.deepEqual(live.seen.decisions, ["approve:d-1"]);
    } finally {
      await journey.close();
      await live.close();
    }
  });

  it("does not approve a review that leaves out the stream the case asked for, and reports the product's own answer", async () => {
    const live = await product({ reviewDropsStream: true });
    const journey = await AuthorizationJourney.open(runFor(live.origin));
    try {
      await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), (error: unknown) => {
        assert.ok(error instanceof ProductAnswer);
        assert.match(String(error.member ?? error.message), /reviewMismatch/u);
        return true;
      });
      assert.deepEqual(live.seen.decisions, [], "no decision was sent for a review that did not match");
    } finally {
      await journey.close();
      await live.close();
    }
  });

  it("passes the product's refusal of the approval through as its answer, not as a fault of the kit", async () => {
    const live = await product({ refuseApproval: true });
    const journey = await AuthorizationJourney.open(runFor(live.origin));
    try {
      await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), (error: unknown) => error instanceof ProductAnswer);
    } finally {
      await journey.close();
      await live.close();
    }
  });

  it("reports a denial as the owner's decision taking effect", async () => {
    const live = await product();
    const journey = await AuthorizationJourney.open(runFor(live.origin));
    try {
      const decided = await journey.decide(SELECTION, { decision: "deny", sourceId: SOURCE });
      assert.deepEqual(decided, { kind: "refused", error: "access_denied" });
    } finally {
      await journey.close();
      await live.close();
    }
  });

  it("names the kit, and sends nothing, when a route the flow needs is not declared", async () => {
    const live = await product();
    const journey = await AuthorizationJourney.open(runFor(live.origin, "tokenExchange"));
    try {
      await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), (error: unknown) => error instanceof CaseStop && /tokenExchange/u.test(error.message));
      assert.deepEqual(live.seen.decisions, []);
    } finally {
      await journey.close();
      await live.close();
    }
  });
});
