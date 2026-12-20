// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product whose review route reads the owner's choice from its query (`field[stream]=`, `since[stream]=`, `decline[stream]=`)
// and whose decision route takes the choice in its body digests the review it was read with. A decision that carries a choice
// against the digest of the unnarrowed review is refused 409 `stale_review`: the suite reads the review again with the
// choice (kit `reviewRead` names `{ownerReviewQuery}`) and decides with that digest.
// Protected risk: every narrowing case ends 409 `stale_review` and the suite judges the product for its own wrong digest.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { decideOnRoute } from "../src/harness/families/flip-auth-review-capture.ts";
import { ownerChoiceValues, ownerReviewQuery } from "../src/harness/journey/api-approval-review.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { RouteTemplate } from "../src/harness/kit/route-template.ts";

const READ: RouteTemplate = { method: "GET", url: "{app}/review/{sessionId}?{ownerReviewQuery}", as: "owner", returns: { reviewDigest: "$.digest" } };
const DECIDE: RouteTemplate = {
  method: "POST",
  url: "{app}/review/{sessionId}/{decision}",
  as: "owner",
  body: { review_digest: "{reviewDigest?}", owner_choices: "{ownerChoicesJson?}" },
  returns: { redirectUri: "$.redirect_uri" },
};

async function product() {
  const reads: string[] = [];
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    let body = "";
    request.on("data", (chunk) => {
      body += String(chunk);
    });
    request.on("end", () => {
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      const url = new URL(request.url ?? "/", "http://x");
      if (request.method === "GET") {
        reads.push(url.search);
        // The digest of the review as it is read: it differs when the choice is in the query.
        return send(200, { digest: url.searchParams.has("field[items]") ? "narrowed" : "plain" });
      }
      const sent = JSON.parse(body) as { review_digest?: string; owner_choices?: string };
      if (sent.owner_choices !== undefined && sent.review_digest !== "narrowed") return send(409, { error: "stale_review" });
      return send(200, { redirect_uri: "https://client.invalid/cb?code=c" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    reads,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const runFor = (origin: string, read: RouteTemplate): KitRun => ({
  bases: { as: origin, rs: origin, app: origin },
  multiInstance: false,
  parameters: {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    identities: { owner: { credential: "${OWNER_TOKEN}" } },
    routes: { reviewRead: read, reviewDecision: DECIDE },
  },
  secrets: { OWNER_TOKEN: "boot-token" },
});

const streams = { items: { fields: ["id", "title"], timeRange: { since: "2025-01-01T00:00:00Z" } }, notes: null };
const owner = { ownerSession: async () => undefined } as never;
const read = { sessionId: "s1", revision: "plain" };

describe("the owner's choice as the review route's query", () => {
  it("names each kept field, each window end and each dropped stream", () => {
    assert.equal(
      ownerReviewQuery(streams),
      "field%5Bitems%5D=id&field%5Bitems%5D=title&since%5Bitems%5D=2025-01-01T00%3A00%3A00Z&decline%5Bnotes%5D=1"
    );
  });
  it("is carried in the owner's choice values, so a kit that names it can send a narrowing", () => {
    const { origin } = { origin: "http://127.0.0.1:1" };
    const values = ownerChoiceValues(runFor(origin, READ), { streams });
    assert.equal(values.ownerReviewQuery, ownerReviewQuery(streams));
  });
});

describe("the owner's proposed retention", () => {
  const retention = { max_duration: "P7D", on_expiry: "delete" } as const;
  it("is on the review read's query and in the decision's owner conditions, when the decision route names {ownerConditions}", () => {
    assert.equal(ownerReviewQuery({}, retention), "retention_max_duration=P7D&retention_on_expiry=delete");
    const run = runFor("http://127.0.0.1:1", READ);
    const withRoute: KitRun = { ...run, parameters: { ...run.parameters, routes: { ...run.parameters.routes, reviewDecision: { ...DECIDE, body: { owner_conditions: "{ownerConditions?}" } } } } };
    const values = ownerChoiceValues(withRoute, { retention });
    assert.deepEqual(values.ownerConditions, { retention });
    assert.equal(values.ownerReviewQuery, "retention_max_duration=P7D&retention_on_expiry=delete");
  });
  it("stops when the routes cannot carry it", () => {
    assert.throws(() => ownerChoiceValues(runFor("http://127.0.0.1:1", READ), { retention }));
  });
});

describe("a decision that carries the owner's choice", () => {
  it("is sent with the digest of the review read with that choice", async () => {
    const stand = await product();
    try {
      const run = runFor(stand.origin, READ);
      const answered = await decideOnRoute(run, owner, read, "approve", ownerChoiceValues(run, { streams: { items: { fields: ["id"] } } }));
      assert.equal(answered?.reply.reply.status, 200);
      assert.ok(stand.reads.some((query) => query.includes("field%5Bitems%5D=id")));
    } finally {
      await stand.close();
    }
  });
  it("is refused as the product refuses it when the kit's review route does not carry the choice (broken twin)", async () => {
    const stand = await product();
    try {
      const run = runFor(stand.origin, { ...READ, url: "{app}/review/{sessionId}" });
      const answered = await decideOnRoute(run, owner, read, "approve", ownerChoiceValues(run, { streams: { items: { fields: ["id"] } } }));
      assert.equal(answered?.reply.reply.status, 409);
    } finally {
      await stand.close();
    }
  });
});
