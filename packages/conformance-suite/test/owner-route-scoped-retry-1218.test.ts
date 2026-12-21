// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product whose owner credential only mints scoped credentials answers 401 to it on its owner routes. The suite asks
// the route once more under the credential minted for the case's source; and it carries an owner's narrowing by kind
// (`{ownerNarrowing}`) for a product whose decision takes it so.
//
// Protected risk: the retained-record read answers 401 ("an active owner token is required") and every case that
// compares an issued grant with what the owner approved ends in a verdict about the suite's own setup.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { narrowingByKind } from "../src/harness/journey/api-approval-review.ts";
import { type KitRun, routeContext } from "../src/harness/kit/kit-config.ts";
import { callRoute, type RouteTemplate } from "../src/harness/kit/route-template.ts";

async function product() {
  const seen: (string | undefined)[] = [];
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    request.resume();
    request.on("end", () => {
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (request.url === "/owner/token") return send(200, { access_token: "minted-for-source" });
      if (request.url?.startsWith("/consent")) {
        seen.push(request.headers.authorization);
        return request.headers.authorization === "Bearer minted-for-source" ? send(200, { grant_id: "g" }) : send(401, { error: "unauthorized" });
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

const MINT: RouteTemplate = { method: "POST", url: "{as}/owner/token", as: "owner", body: { source_id: "{sourceAlias}" }, returns: { token: "$.access_token" } };
const CONSENT: RouteTemplate = { method: "GET", url: "{as}/consent?grant_id={grantId}", as: "owner" };

const runFor = (origin: string): KitRun => ({
  bases: { as: origin, rs: origin, app: origin },
  multiInstance: false,
  parameters: {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    identities: { owner: { credential: "${OWNER_TOKEN}" } },
    routes: { ownerTokenMint: MINT },
    sourceAliases: { "https://fixture.invalid/source": "fixture/alias" },
  },
  secrets: { OWNER_TOKEN: "boot-token" },
});

describe("an owner route that refuses the owner's own credential", () => {
  it("is sent once more under the credential minted for the source, and that answer stands", async () => {
    const live = await product();
    try {
      const read = await callRoute(CONSENT, { as: live.origin, grantId: "g" }, routeContext(runFor(live.origin)));
      assert.equal(read.reply.status, 200);
      assert.deepEqual(live.seen, ["Bearer boot-token", "Bearer minted-for-source"]);
    } finally {
      await live.close();
    }
  });
});

describe("the owner's narrowing by kind", () => {
  it("names what the owner dropped, each kept stream's fields and each kept window", () => {
    assert.deepEqual(
      narrowingByKind({ a: null, b: { fields: ["id", "title"], timeRange: { since: "2026-01-01", until: "2026-02-01" } }, c: {} }),
      { declined_streams: ["a"], fields: { b: ["id", "title"] }, time_ranges: { b: { since: "2026-01-01", until: "2026-02-01" } } }
    );
  });
  it("leaves out a member the choice does not use", () => {
    assert.deepEqual(narrowingByKind({ b: { fields: ["id"] } }), { fields: { b: ["id"] } });
    assert.deepEqual(narrowingByKind({}), {});
  });
});

describe("a refusal the client's callback carried", () => {
  it("is read as the owner's terminal answer when the outcome names the callback address", async () => {
    const { reviewOutcome } = await import("../src/tests/selection-request-shape.ts");
    const outcome = {
      status: 302,
      body: { error: "access_denied", state: "s" },
      errorCode: "access_denied",
      redirect: { location: "http://127.0.0.1:1/callback?error=access_denied&state=s", registeredUri: "http://127.0.0.1:1/callback" },
    };
    const verdict = reviewOutcome({ outcome, issuance: [] } as never, { label: "a request" } as never);
    assert.equal(verdict.outcome, "pass");
  });
  it("asks for the operator's equivalence statement when the outcome names no callback address", async () => {
    const { reviewOutcome } = await import("../src/tests/selection-request-shape.ts");
    const outcome = { status: 302, body: { error: "access_denied" }, errorCode: "access_denied" };
    const verdict = reviewOutcome({ outcome, issuance: [] } as never, { label: "a request" } as never);
    assert.equal(verdict.outcome, "not-run");
    assert.match(JSON.stringify(verdict), /A signed operator statement that every supported entry point answers like an ordinary owner decline/u);
  });
});
