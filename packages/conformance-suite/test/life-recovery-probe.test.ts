// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The staged recovery probe a kit's recovery routes give the lifecycle cases.
// Protected risk: the recovery cases ended "No staged recovery review" on a kit that declares the routes; or a review row, an
// approval or a foreign redemption was made up instead of read from the product's own replies.

import { OwnerPageRefusal } from "../src/harness/owner-page-notice.ts";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { recoveryProbeFromKit, recoveryRows } from "../src/harness/families/flip-life-recovery-probe.ts";
import type { PushedOwner } from "../src/harness/families/flip-auth-pushed-approval.ts";
import { showsWord } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const SESSION = "sess_1";

async function product(options: { refusePush?: boolean } = {}) {
  const seen: string[] = [];
  const history = { current: true };
  const redeemed: { client?: string | null; redirect?: string | null; verifier?: string | null }[] = [];
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk) => {
      body += chunk;
    });
    incoming.on("end", () => {
      seen.push(`${incoming.method} ${incoming.url}`);
      const json = (status: number, value: unknown) => outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (incoming.url === "/history") return json(200, { current: history.current });
      if (incoming.url === "/reestablish") {
        history.current = true;
        return json(200, { current: true });
      }
      if (incoming.url === "/par") return options.refusePush ? json(400, { error: "invalid_request" }) : json(201, { request_uri: "urn:req:1", expires_in: 60 });
      if (incoming.url === `/rec/${SESSION}/review`) {
        return json(200, {
          recovery: {
            review_digest: "digest-1",
            statement: "Recovery lets the app ask about those grants, report erasure and convey erasure requests; it gives no read access.",
            grants: [{ grant_id: "g1", client: { client_id: "c1" }, source_id: "s1", purpose_description: "Export", issued_at: "2026-12-01T00:00:00Z" }],
          },
        });
      }
      if (incoming.url === `/rec/${SESSION}/approve`) return json(200, { redirect_uri: "http://127.0.0.1:1/callback?code=code-1&state=ignored" });
      if (incoming.url === "/token") {
        const form = new URLSearchParams(body);
        redeemed.push({ client: form.get("client_id"), redirect: form.get("redirect_uri"), verifier: form.get("code_verifier") });
        return form.get("client_id") === "c1"
          ? json(200, { authorization_details: [{ type: "https://pdpp.dev/grant-lifecycle", grant_ids: ["g1"] }] })
          : json(400, { error: "invalid_grant" });
      }
      return json(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = runFor(origin);
  const run: KitRun = {
    ...base,
    bases: { ...base.bases, app: origin },
    parameters: {
      ...base.parameters,
      addresses: { ...base.parameters.addresses, consentEntry: "{app}/consent?request_uri={requestUri}" },
      routes: {
        ...base.parameters.routes,
        lifecycleHistory: { method: "GET", url: "{app}/history", as: "owner" },
        lifecycleReestablish: { method: "POST", url: "{app}/reestablish", as: "owner" },
        recoveryRequest: {
          method: "POST", url: "{app}/par", as: "none",
          body: { client_id: "{clientId}", redirect_uri: "{redirectUri}", state: "{state}", response_type: "{responseType}", code_challenge: "{codeChallenge}", code_challenge_method: "{codeChallengeMethod}", authorization_details: "{authorizationDetails}" },
        },
        recoveryReview: {
          method: "GET", url: "{app}/rec/{sessionId}/review", as: "owner",
          returns: { grantIds: "$.recovery.grants[*].grant_id", clientIds: "$.recovery.grants[*].client.client_id", sourceIds: "$.recovery.grants[*].source_id", issuedAts: "$.recovery.grants[*].issued_at", purposeDescriptions: "$.recovery.grants[*].purpose_description", reviewDigest: "$.recovery.review_digest", statement: "$.recovery.statement" },
        },
        recoveryApprove: { method: "POST", url: "{app}/rec/{sessionId}/approve", as: "owner", body: { review_digest: "{reviewDigest?}" }, returns: { redirectUri: "$.redirect_uri" } },
        tokenExchange: { method: "POST", url: "{app}/token", as: "none", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=authorization_code&code={code}&client_id={clientId}&redirect_uri={redirectUri}&code_verifier={codeVerifier}" },
      },
    },
  };
  return { run, seen, redeemed, history, origin, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

function owner(origin: string, opts: { second?: boolean } = {}): PushedOwner {
  const outcome = { kind: "awaiting-decision" as const, url: `${origin}/consent?x`, captures: [], finalOrigin: origin, ran: [] };
  return {
    client: () => ({ id: "c1", redirectUri: "http://127.0.0.1:9/callback" }),
    ...(opts.second && { otherClient: () => ({ id: "c2", redirectUri: "http://localhost:9/callback" }) }),
    authorizationEndpoint: () => `${origin}/authorize`,
    ownerSession: async () => ({ cookie: "k=v", origin }),
    openReview: async () => ({ outcome, arrivedBefore: 0 }),
    decideOpenReview: async () => ({ outcome }),
    lastArrival: () => undefined,
    shownRefusal: async () => undefined,
    pageAddresses: async () => [`${origin}/rec/${SESSION}/review`],
  } as unknown as PushedOwner;
}

describe("the staged recovery a kit's routes give", () => {
  it("reads the review's grants and statement, approves, and redeems as the client and as the second client", async () => {
    const p = await product();
    try {
      const probe = recoveryProbeFromKit({ run: p.run, owner: async () => owner(p.origin, { second: true }) });
      assert.ok(probe);
      const staged = await probe.stage("c1", "owner-1", [{ type: "https://pdpp.dev/grant-lifecycle", grant_ids: ["g1"] }]);
      assert.equal(staged.status, 201);
      assert.deepEqual(staged.review?.grants, [{ grantId: "g1", clientId: "c1", sourceId: "s1", purpose: "Export", issuedAt: "2026-12-01T00:00:00Z" }]);
      assert.match(staged.review?.prose?.[0] ?? "", /no read access/u);
      assert.equal(staged.review?.exchange?.status, 200);
      const approved = await staged.approve?.();
      assert.deepEqual(approved?.approved, { clientId: "c1", grantIds: ["g1"] });
      assert.equal(approved?.oneStoredRow, true);
      assert.equal(approved?.foreignRedemption?.clientId, "c2");
      assert.equal(approved?.foreignRedemption?.status, 400);
      // The foreign redemption is the same redirect address and verifier as the first, only the client differs.
      const [first, foreign] = p.redeemed;
      assert.equal(foreign?.client, "c2");
      assert.equal(foreign?.redirect, first?.redirect);
    } finally {
      await p.close();
    }
  });

  it("recovers a history that is not current and stages the same request once more when the owner's page does not open", async () => {
    const p = await product();
    p.history.current = false;
    try {
      const open = owner(p.origin);
      let opens = 0;
      const stuck = { kind: "stuck" as const, reason: "the page showed nothing", finalOrigin: p.origin, ran: [], captures: [] };
      const ready = (await open.openReview("")).outcome;
      const probe = recoveryProbeFromKit({ run: p.run, owner: async () => ({ ...open, openReview: async () => ({ outcome: ++opens === 1 ? stuck : ready, arrivedBefore: 0 }) }) as unknown as PushedOwner });
      const staged = await probe?.stage("c1", "owner-1", [{ type: "https://pdpp.dev/grant-lifecycle", grant_ids: ["g1"] }]);
      assert.equal(opens, 2);
      assert.equal(p.history.current, true);
      assert.equal(staged?.status, 201);
    } finally {
      await p.close();
    }
  });

  it("asks once more after a page failure that names nothing, and keeps a refusal that names its code", async () => {
    const p = await product();
    try {
      const open = owner(p.origin);
      const stuck = { kind: "stuck" as const, reason: "the page showed nothing", finalOrigin: p.origin, ran: [], captures: [] };
      const ready = (await open.openReview("")).outcome;
      const details = [{ type: "https://pdpp.dev/grant-lifecycle", grant_ids: ["g1"] }];
      const staging = (notice: Record<string, unknown>, failures: number) => {
        let opens = 0;
        const probe = recoveryProbeFromKit({ run: p.run, owner: async () => ({ ...open, shownRefusal: async () => ({ via: "owner-page", ...notice }), openReview: async () => ({ outcome: ++opens <= failures ? stuck : ready, arrivedBefore: 0 }) }) as unknown as PushedOwner });
        return { result: Promise.resolve(probe?.stage("c1", "owner-1", details)), opens: () => opens };
      };
      const once = staging({}, 1);
      assert.equal((await once.result)?.status, 201);
      assert.equal(once.opens(), 2);
      const always = staging({}, 9);
      await assert.rejects(always.result, OwnerPageRefusal);
      assert.equal(always.opens(), 2);
      const named = staging({ code: "invalid_authorization_details" }, 9);
      await assert.rejects(named.result, OwnerPageRefusal);
      assert.equal(named.opens(), 1);
    } finally {
      await p.close();
    }
  });

  it("does not retry when the history is current, and keeps the stop", async () => {
    const p = await product();
    try {
      const open = owner(p.origin);
      let opens = 0;
      const stuck = { kind: "stuck" as const, reason: "the page showed nothing", finalOrigin: p.origin, ran: [], captures: [] };
      const probe = recoveryProbeFromKit({ run: p.run, owner: async () => ({ ...open, openReview: async () => { opens++; return { outcome: stuck, arrivedBefore: 0 }; } }) as unknown as PushedOwner });
      await assert.rejects(Promise.resolve(probe?.stage("c1", "owner-1", [{ type: "https://pdpp.dev/grant-lifecycle", grant_ids: ["g1"] }])), /did not open the recovery review/u);
      assert.equal(opens, 1);
    } finally {
      await p.close();
    }
  });

  it("returns the product's refusal of the push as the answer, and no review", async () => {
    const p = await product({ refusePush: true });
    try {
      const probe = recoveryProbeFromKit({ run: p.run, owner: async () => owner(p.origin) });
      const staged = await probe?.stage("c1", "owner-1", [{ type: "https://pdpp.dev/grant-lifecycle", grant_ids: [] }]);
      assert.equal(staged?.status, 400);
      assert.deepEqual(staged?.body, { error: "invalid_request" });
      assert.equal(staged?.review, undefined);
      assert.equal(staged?.approve, undefined);
    } finally {
      await p.close();
    }
  });

  it("records the owner-page stop without a wire status when the product opened no recovery session", async () => {
    const p = await product();
    try {
      const refusing = { ...owner(p.origin), pageAddresses: async () => [], shownRefusal: async () => ({
        via: "owner-page", kind: "http", stage: "owner-token", status: 503, code: "temporarily_unavailable",
      }) } as unknown as PushedOwner;
      const probe = recoveryProbeFromKit({ run: p.run, owner: async () => refusing, reviewWaitMs: 0 });
      await assert.rejects(Promise.resolve(probe?.stage("c1", "owner-1", [{ type: "https://pdpp.dev/grant-lifecycle", grant_ids: [] }])), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /shown on the owner's page.*owner-token.*reported upstream status 503.*temporarily_unavailable/u);
        assert.doesNotMatch(error.message, /HTTP 400/u);
        return true;
      });
      const silent = { ...owner(p.origin), pageAddresses: async () => [], pageWords: async () => "Try again" } as unknown as PushedOwner;
      const stuck = recoveryProbeFromKit({ run: p.run, owner: async () => silent, reviewWaitMs: 0 });
      await assert.rejects(Promise.resolve(stuck?.stage("c1", "owner-1", [])), /session the product's page opened/u);
    } finally {
      await p.close();
    }
  });

  it("stops a request by another client, and offers no probe when the kit declares no review route (broken twin)", async () => {
    const p = await product();
    try {
      const probe = recoveryProbeFromKit({ run: p.run, owner: async () => owner(p.origin) });
      await assert.rejects(Promise.resolve(probe?.stage("c9", "owner-1", [])), /second separately provisioned client/u);
      const routes = { ...p.run.parameters.routes, recoveryReview: undefined as never };
      assert.equal(recoveryProbeFromKit({ run: { ...p.run, parameters: { ...p.run.parameters, routes } }, owner: async () => owner(p.origin) }), undefined);
      assert.equal(p.seen.length, 0);
    } finally {
      await p.close();
    }
  });

  it("leaves out a grant row that lacks a fact instead of filling it in", () => {
    assert.deepEqual(recoveryRows({ grantIds: ["a", "b"], clientIds: ["c", "c"], sourceIds: ["s", ""], issuedAts: ["t", "t"], purposeDescriptions: ["p", "p"] }), [
      { grantId: "a", clientId: "c", sourceId: "s", purpose: "p", issuedAt: "t" },
    ]);
  });
});

for (const [name, shown, singlesOut] of [
  ["one of two requested grants", ["g1"], true],
  ["both requested grants", ["g1", "g2"], false],
  ["no requested grant", [], false],
] as const) {
  it(`marks an owner's page refusal that names ${name} as ${singlesOut ? "" : "not "}singling one out`, async () => {
    const p = await product();
    try {
      const refusing = {
        ...owner(p.origin), pageAddresses: async () => [],
        shownRefusal: async () => ({ via: "owner-page", code: "invalid_authorization_details" }),
        valuesShown: async (values: readonly string[]) => values.filter((value) => (shown as readonly string[]).includes(value)),
      } as unknown as PushedOwner;
      const probe = recoveryProbeFromKit({ run: p.run, owner: async () => refusing, reviewWaitMs: 0 });
      await assert.rejects(
        Promise.resolve(probe?.stage("c1", "owner-1", [{ type: "https://pdpp.dev/grant-lifecycle", grant_ids: ["g1", "g2"] }])),
        (error: unknown) => {
          assert.ok(error instanceof OwnerPageRefusal);
          assert.equal(error.singlesOut, singlesOut);
          assert.doesNotMatch(error.message, /g1|g2/u);
          return true;
        }
      );
    } finally {
      await p.close();
    }
  });
}

it("finds a grant id on the page only as a word of its own", () => {
  for (const id of ["grant-1.a", "g1", "urn:x:(1)/[2]"]) {
    assert.equal(showsWord(`Access ${id}, given today`, id), true, id);
    assert.equal(showsWord(`Access x${id}`, id), false, id);
    assert.equal(showsWord(`Access ${id}-2`, id), false, id);
  }
  assert.equal(showsWord("grant-1xa", "grant-1.a"), false);
});
