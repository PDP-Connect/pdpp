// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's review of a pending request, for a product whose owner approves by its own routes: the suite reads the
// review terms, applies the owner's narrowing, expiry and language where the routes carry them, sends the decision and
// reads back what the product retained.
//
// Protected risk: a wrong product credited by a review the suite repainted. Terms filled from the request or a default
// when the product's reply does not state them; a narrowing the product ignored shown as applied; retained terms taken
// from the review instead of the product's own record; a choice the routes cannot carry played as if it were.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { claimBindingConditions } from "../src/tests/authorization-family-review.ts";
import { CaseStop } from "../src/harness/case-stop.ts";
import { reviewBySession, reviewTermsOf } from "../src/harness/journey/api-approval-review.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { RouteTemplate } from "../src/harness/kit/route-template.ts";

const OWNER_TOKEN = "owner-token";
const FULL = [
  { name: "notes", fields: ["id", "title", "body"], instance_ids: ["inst-a"], required_fields: ["id"] },
  { name: "tags", fields: ["id"], instance_ids: ["inst-a"] },
];

interface Faults {
  /** The review shows the whole request whatever the owner narrowed. */
  ignoresNarrowing?: boolean;
  /** The grant the product retained carries a field the owner never reviewed. */
  retainedWidens?: boolean;
  /** The review states no access mode. */
  noAccessMode?: boolean;
}

async function product(faults: Faults = {}) {
  const seen = { decisions: [] as Record<string, unknown>[], sources: [] as string[] };
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      const url = new URL(request.url ?? "/", "http://stand-in");
      if (request.headers.authorization !== `Bearer ${OWNER_TOKEN}`) return send(401, {});
      if (typeof request.headers["x-source"] === "string") seen.sources.push(`${url.pathname} ${request.headers["x-source"]}`);
      const narrowing = request.headers["x-owner-choices"];
      const kept = typeof narrowing === "string" && !faults.ignoresNarrowing ? (JSON.parse(narrowing) as Record<string, { fields?: string[] } | null>) : {};
      const streams = FULL.filter(({ name }) => kept[name] !== null).map((stream) => ({ ...stream, ...(kept[stream.name]?.fields && { fields: kept[stream.name]?.fields }) }));
      if (url.pathname === "/api/review") {
        return send(200, {
          review: {
            digest: "d-1",
            ...(!faults.noAccessMode && { access_mode: "continuous" }),
            purpose_code: "https://pdpp.dev/purpose/export",
            retention: { max_duration: "P30D", on_expiry: "delete" },
            expires_at: request.headers["x-expires"] ?? null,
            requester: { client_id: "client-1", name: "Fixture client" },
            language: request.headers["accept-language"] ?? "en",
            streams,
          },
        });
      }
      if (url.pathname === "/api/decide") {
        const decided = JSON.parse(body) as Record<string, unknown>;
        seen.decisions.push(decided);
        if (decided.digest !== "d-1") return send(409, { error: "stale_review" });
        if (decided.decision === "deny") return send(200, { error: "access_denied" });
        return send(200, { grant_id: "grt_1", redirect_uri: "http://127.0.0.1:9/callback?code=c-1&state=s-1" });
      }
      if (url.pathname === "/api/grants") {
        return send(200, {
          grants: [
            { grant_id: "grt_0", access_mode: "single_use", streams: [] },
            {
              grant_id: "grt_1",
              access_mode: "continuous",
              purpose_code: "https://pdpp.dev/purpose/export",
              client: { client_id: "client-1" },
              expires_at: null,
              streams: [{ name: "notes", fields: faults.retainedWidens ? ["id", "title", "body"] : ["id", "title"], instance_ids: ["inst-a"] }],
            },
          ],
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

const ROUTES: Record<string, RouteTemplate> = {
  reviewRead: {
    method: "GET",
    url: "{as}/api/review?session={sessionId}",
    as: "owner",
    headers: { "x-source": "{sourceAlias?}", "x-owner-choices": "{ownerChoicesJson?}", "x-expires": "{ownerExpiresAt?}", "accept-language": "{ownerLanguage?}" },
    returns: {
      reviewDigest: "$.review.digest",
      streams: "$.review.streams",
      accessMode: "$.review.access_mode",
      purposeCode: "$.review.purpose_code",
      retention: "$.review.retention",
      expiresAt: "$.review.expires_at",
      clientId: "$.review.requester.client_id",
      requesterLabel: "$.review.requester.name",
    },
  },
  reviewDecision: {
    method: "POST",
    url: "{as}/api/decide",
    as: "owner",
    headers: { "x-source": "{sourceAlias?}" },
    body: { session: "{sessionId}", decision: "{decision}", digest: "{reviewDigest?}", owner_choices: "{ownerChoices?}", expires_at: "{ownerExpiresAt?}" },
    returns: { grantId: "$.grant_id", redirectUri: "$.redirect_uri" },
  },
  ownerGrants: { method: "GET", url: "{as}/api/grants", as: "owner", returns: { grants: "$.grants" } },
};

function runFor(origin: string, routes: Readonly<Record<string, RouteTemplate | undefined>> = {}): KitRun {
  const merged: Record<string, RouteTemplate> = { ...ROUTES };
  for (const [name, route] of Object.entries(routes)) {
    if (route) merged[name] = route;
    else delete merged[name];
  }
  return {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    parameters: {
      authorizationEntry: { flow: "api-approval", pkce: true },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER_TOKEN}" } },
      routes: merged,
    },
    secrets: { OWNER_TOKEN },
  };
}

async function withProduct<T>(faults: Faults, body: (origin: string, live: Awaited<ReturnType<typeof product>>) => Promise<T>): Promise<T> {
  const live = await product(faults);
  try {
    return await body(live.origin, live);
  } finally {
    await live.close();
  }
}

const stopsOn = (control: string) => (error: unknown) => {
  assert.ok(error instanceof CaseStop, `a stop, got ${String(error)}`);
  assert.equal(error.outcome.reason.code, `control:${control}`);
  return true;
};

describe("the owner's review read from the product's own routes", () => {
  it("reads and decides the review for the source the request named, when the caller says which", () =>
    withProduct({}, async (origin, live) => {
      const review = await reviewBySession({ run: runFor(origin), sessionId: "s-1", sourceAlias: "source-b" });
      await review.finish("approve", review.revision);
      assert.deepEqual(live.seen.sources, ["/api/review source-b", "/api/decide source-b"]);
    }));

  it("states the review's own terms as the artifact and as what the owner was shown", () =>
    withProduct({}, async (origin) => {
      const review = await reviewBySession({ run: runFor(origin), sessionId: "s-1" });
      assert.equal(review.revision, "d-1");
      assert.deepEqual(review.artifact, review.shown);
      assert.equal(review.artifact?.accessMode, "continuous");
      assert.equal(review.artifact?.clientId, "client-1");
      assert.equal(review.artifact?.requesterLabel, "Fixture client");
      assert.deepEqual(review.artifact?.retention, { max_duration: "P30D", on_expiry: "delete" });
      assert.equal(review.artifact?.expiresAt, null);
      assert.deepEqual(review.artifact?.streams[0], { name: "notes", fields: ["id", "title", "body"], instance_ids: ["inst-a"], required_fields: ["id"] });
      assert.equal("required_fields" in (review.artifact?.streams[1] ?? {}), false, "a floor the review does not state stays absent");
    }));

  it("reads no artifact when the review states no access mode, rather than assuming one", () =>
    withProduct({ noAccessMode: true }, async (origin) => {
      const review = await reviewBySession({ run: runFor(origin), sessionId: "s-1" });
      assert.equal(review.artifact, null);
      assert.equal(review.shown, null);
    }));

  it("binds the claims the review states to the client it attributes them to", () => {
    const stated = { streams: [{ name: "notes", fields: ["id"] }], accessMode: "continuous", clientId: "client-1" };
    const artifact = reviewTermsOf({ ...stated, clientClaims: ["A promise."], claimAttribution: "Fixture client" });
    assert.deepEqual([artifact?.clientClaims, artifact?.claimAttribution], [["A promise."], "Fixture client"]);
    assert.equal(reviewTermsOf({ ...stated, claimAttribution: "Fixture client" })?.claimAttribution, undefined, "no claims, nothing to attribute");
    const conditions = (attribution: string | undefined) =>
      claimBindingConditions({
        artifact: attribution === undefined ? reviewTermsOf({ ...stated, clientClaims: ["A promise."] }) : reviewTermsOf({ ...stated, clientClaims: ["A promise."], claimAttribution: attribution }),
        changed: { artifact: reviewTermsOf({ ...stated, clientClaims: ["Another promise."] }), revision: "d-2" },
        clientId: "client-1",
        clientName: "Fixture client",
        retained: null,
        revision: "d-1",
        sent: ["A promise."],
      });
    assert.ok(conditions("Fixture client").every(({ ok }) => ok === true));
    assert.equal(conditions("Another client").find(({ name }) => name.endsWith("attribution"))?.ok, false);
    assert.equal(conditions(undefined).find(({ name }) => name.endsWith("attribution"))?.ok, undefined);
  });

  it("leaves out every term the kit does not map", () => {
    assert.deepEqual(reviewTermsOf({ streams: [{ name: "notes", fields: ["id"] }], accessMode: "single_use" }), {
      accessMode: "single_use",
      earlierDeclarationLabels: [],
      streams: [{ name: "notes", fields: ["id"], instance_ids: [] }],
    });
    assert.equal(reviewTermsOf({ streams: [{ name: "notes" }], accessMode: "continuous" }), null, "a stream row without fields is unread");
  });

  describe("the owner's choices", () => {
    it("narrows on the routes that carry it, and the review shows what the product made of it", () =>
      withProduct({}, async (origin, live) => {
        const review = await reviewBySession({ run: runFor(origin), sessionId: "s-1", choice: { streams: { notes: { fields: ["id", "title"] }, tags: null } } });
        assert.deepEqual(review.shown?.streams.map(({ name, fields }) => ({ name, fields })), [{ name: "notes", fields: ["id", "title"] }]);
        await review.finish("approve", review.revision);
        assert.deepEqual(live.seen.decisions[0]?.owner_choices, { notes: { fields: ["id", "title"] }, tags: null });
      }));

    it("shows a narrowing the product ignored as ignored", () =>
      withProduct({ ignoresNarrowing: true }, async (origin) => {
        const review = await reviewBySession({ run: runFor(origin), sessionId: "s-1", choice: { streams: { tags: null } } });
        assert.deepEqual(review.shown?.streams.map(({ name }) => name), ["notes", "tags"]);
      }));

    it("sends the owner's expiry and language where the routes carry them", () =>
      withProduct({}, async (origin, live) => {
        const review = await reviewBySession({ run: runFor(origin), sessionId: "s-1", choice: { expiresAt: "2027-01-01T00:00:00Z", language: "fr" } });
        assert.equal(review.shown?.expiresAt, "2027-01-01T00:00:00Z");
        await review.finish("approve", review.revision);
        assert.equal(live.seen.decisions[0]?.expires_at, "2027-01-01T00:00:00Z");
      }));

    it("stops on each choice the routes do not carry, with the name the page flow stops with", () =>
      withProduct({}, async (origin) => {
        const bare = runFor(origin, {
          reviewRead: { ...(ROUTES.reviewRead as RouteTemplate), headers: {} },
          reviewDecision: { ...(ROUTES.reviewDecision as RouteTemplate), body: { session: "{sessionId}", decision: "{decision}", digest: "{reviewDigest?}" } },
        });
        await assert.rejects(reviewBySession({ run: bare, sessionId: "s-1", choice: { streams: { tags: null } } }), stopsOn("owner-review.narrow"));
        await assert.rejects(reviewBySession({ run: bare, sessionId: "s-1", choice: { expiresAt: "2027-01-01T00:00:00Z" } }), stopsOn("owner-review.set-expiry"));
        await assert.rejects(reviewBySession({ run: bare, sessionId: "s-1", choice: { language: "fr" } }), stopsOn("owner-review.set-language"));
        await assert.rejects(reviewBySession({ run: runFor(origin), sessionId: "s-1", choice: { representativeSessions: ["grantor-1"] } }), stopsOn("owner-review.approve-as-grantor"));
      }));
  });

  describe("the decision and what the product retained", () => {
    it("hands back the product's own redirect, then reads the retained grant from the owner's listing", () =>
      withProduct({}, async (origin) => {
        const review = await reviewBySession({ run: runFor(origin), sessionId: "s-1" });
        assert.equal(await review.retained(), null, "nothing is retained before a decision");
        const finished = await review.finish("approve", review.revision);
        assert.equal(finished.status, 302);
        assert.equal(finished.headers.get("location"), "http://127.0.0.1:9/callback?code=c-1&state=s-1");
        const retained = await review.retained();
        assert.deepEqual(retained?.streams, [{ name: "notes", fields: ["id", "title"], instance_ids: ["inst-a"] }]);
        assert.equal(retained?.clientId, "client-1");
      }));

    it("reads a retained grant wider than the review as the product retained it", () =>
      withProduct({ retainedWidens: true }, async (origin) => {
        const review = await reviewBySession({ run: runFor(origin), sessionId: "s-1" });
        await review.finish("approve", review.revision);
        assert.deepEqual((await review.retained())?.streams[0]?.fields, ["id", "title", "body"]);
      }));

    it("hands back the product's refusal of a stale revision as it answered", () =>
      withProduct({}, async (origin) => {
        const review = await reviewBySession({ run: runFor(origin), sessionId: "s-1" });
        const refused = await review.finish("approve", "d-forged");
        assert.equal(refused.status, 409);
        assert.deepEqual(await refused.json(), { error: "stale_review" });
        assert.equal(await review.retained(), null);
      }));

    it("reads nothing retained when the kit declares no owner listing", () =>
      withProduct({}, async (origin) => {
        const review = await reviewBySession({ run: runFor(origin, { ownerGrants: undefined }), sessionId: "s-1" });
        await review.finish("approve", review.revision);
        assert.equal(await review.retained(), null);
      }));
  });
});
