// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product whose owner routes sit behind a second service (Vana's Account in front of the Personal Server) reads the
// owner's own token from a header: the owner's browser holds it. A kit places `{ownerToken}` in that header and the
// suite mints the token, through the kit's `ownerTokenMint` route, with the credential the kit gave the owner.
//
// Protected risk: the suite reads the review with no token, the service answers 503 ("no personal server owner
// credential is available") and every case that reads a review ends inconclusive, whatever the product does.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { type KitRun, routeContext } from "../src/harness/kit/kit-config.ts";
import { callRoute, type RouteTemplate } from "../src/harness/kit/route-template.ts";
import { reviewContract3 } from "../src/run/intake-3.ts";

async function product(mintStatus = 200) {
  const seen = { mintBodies: [] as string[], mintAuth: [] as (string | undefined)[], reviewHeaders: [] as (string | undefined)[] };
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (request.url === "/owner/token") {
        seen.mintBodies.push(Buffer.concat(chunks).toString("utf8"));
        seen.mintAuth.push(request.headers.authorization);
        return mintStatus === 200 ? send(200, { access_token: "minted-for-source" }) : send(mintStatus, { error: "refused" });
      }
      if (request.url === "/review") {
        const token = request.headers["x-pdpp-owner-token"];
        seen.reviewHeaders.push(typeof token === "string" ? token : undefined);
        return typeof token === "string" ? send(200, { review: {} }) : send(503, { error: "transport_unavailable", error_description: "no personal server owner credential is available" });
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

const MINT: RouteTemplate = {
  method: "POST",
  url: "{as}/owner/token",
  as: "owner",
  body: { source_id: "{sourceAlias}", instance_id: "{instance}" },
  returns: { token: "$.access_token" },
};
const WITH_HEADER: RouteTemplate = { method: "GET", url: "{app}/review", as: "owner", headers: { "x-pdpp-owner-token": "{ownerToken}" } };
const WITHOUT_HEADER: RouteTemplate = { method: "GET", url: "{app}/review", as: "owner" };

function runFor(origin: string): KitRun {
  return {
    bases: { as: origin, rs: origin, app: origin },
    multiInstance: false,
    parameters: {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER_TOKEN}" } },
      routes: { ownerTokenMint: MINT },
      sourceAliases: { "https://fixture.invalid/source": "fixture/alias" },
    },
    secrets: { OWNER_TOKEN: "boot-token" },
  };
}

describe("an owner token the suite mints for a header the kit names", () => {
  it("is minted for the source, from the owner's credential, with no connection named, and sent in the header", async () => {
    const live = await product();
    try {
      const context = routeContext(runFor(live.origin));
      const read = await callRoute(WITH_HEADER, { app: live.origin }, context);
      assert.equal(read.reply.status, 200);
      assert.deepEqual(live.seen.reviewHeaders, ["minted-for-source"]);
      assert.deepEqual(live.seen.mintAuth, ["Bearer boot-token"]);
      assert.deepEqual(JSON.parse(live.seen.mintBodies[0] ?? "{}"), { source_id: "fixture/alias" });
    } finally {
      await live.close();
    }
  });

  it("names the source the case's values name, and is minted once for it", async () => {
    const live = await product();
    try {
      const context = routeContext(runFor(live.origin));
      await callRoute(WITH_HEADER, { app: live.origin, sourceAlias: "other/source" }, context);
      await callRoute(WITH_HEADER, { app: live.origin, sourceAlias: "other/source" }, context);
      assert.equal(live.seen.mintBodies.length, 1);
      assert.deepEqual(JSON.parse(live.seen.mintBodies[0] ?? "{}"), { source_id: "other/source" });
    } finally {
      await live.close();
    }
  });

  it("is not minted for a route that names no {ownerToken}: the product's 503 for the missing header is its answer", async () => {
    const live = await product();
    try {
      const read = await callRoute(WITHOUT_HEADER, { app: live.origin }, routeContext(runFor(live.origin)));
      assert.equal(read.reply.status, 503);
      assert.deepEqual(live.seen.mintBodies, []);
    } finally {
      await live.close();
    }
  });

  it("is the bearer itself for a route that sets ownerBearer, and the boot credential stays the bearer of the mint", async () => {
    const live = await product();
    try {
      const seenBearers: (string | undefined)[] = [];
      const route: RouteTemplate = { method: "GET", url: "{app}/list", as: "owner", ownerBearer: true };
      const probe = createServer((request, response) => {
        seenBearers.push(request.headers.authorization);
        response.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
      await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
      const origin = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`;
      try {
        const run = runFor(live.origin);
        const context = routeContext({ ...run, bases: { ...run.bases, app: origin } });
        // The origin of the list route is declared; the mint goes to the product, the list to the probe.
        await callRoute(route, { app: origin }, { ...context, origins: new Set([...context.origins, origin]) });
        assert.deepEqual(seenBearers, ["Bearer minted-for-source"]);
        assert.deepEqual(live.seen.mintAuth, ["Bearer boot-token"]);
        // The twin without the member sends the boot credential.
        await callRoute({ method: "GET", url: "{app}/list", as: "owner" }, { app: origin }, { ...context, origins: new Set([...context.origins, origin]) });
        assert.equal(seenBearers[1], "Bearer boot-token");
      } finally {
        probe.closeAllConnections();
        await new Promise<void>((resolve) => probe.close(() => resolve()));
      }
    } finally {
      await live.close();
    }
  });

  it("stops the case naming the mint route when the product refuses the mint, and sends no review", async () => {
    const live = await product(403);
    try {
      await assert.rejects(callRoute(WITH_HEADER, { app: live.origin }, routeContext(runFor(live.origin))), (error: unknown) => error instanceof CaseStop && /ownerTokenMint/u.test(JSON.stringify(error.outcome)));
      assert.deepEqual(live.seen.reviewHeaders, []);
    } finally {
      await live.close();
    }
  });
});

describe("intake of the owner credential a route header carries", () => {
  const declaration = JSON.parse(readFileSync(new URL("../examples/adapter-3/server/declaration.json", import.meta.url), "utf8"));
  const base = JSON.parse(readFileSync(new URL("../examples/adapter-3/server/parameters.json", import.meta.url), "utf8"));
  const refusals = (route: Record<string, unknown>) =>
    reviewContract3(declaration, { ...base, routes: { ...base.routes, reviewRead: route } }, {
      suitePin: "0000000000000000000000000000000000000001",
      probesWritten: new Set(),
      statementList: new Set(),
      isKitFile: () => true,
      resultSummaryError: () => undefined,
    }).refusals.join("\n");
  const read = { as: "owner", method: "GET", url: "{app}/api/consent/{sessionId}/review" };

  it("accepts ownerBearer on a route sent as owner and refuses it on any other", () => {
    assert.doesNotMatch(refusals({ ...read, ownerBearer: true }), /ownerBearer/u);
    assert.match(refusals({ ...read, as: "none", ownerBearer: true }), /ownerBearer/u);
  });

  it("accepts {ownerToken} in a header and refuses it anywhere else", () => {
    assert.doesNotMatch(refusals({ ...read, headers: { "x-owner-token": "{ownerToken}" } }), /ownerToken/u);
    assert.match(refusals({ ...read, url: "{app}/api/consent/{sessionId}/review?t={ownerToken}" }), /ownerToken/u);
  });
});
