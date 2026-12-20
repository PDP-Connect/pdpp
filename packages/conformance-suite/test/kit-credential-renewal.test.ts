// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product's owner credential may expire during a run (one reference product issues 15-minute owner tokens). An actor
// the kit lets sign in by route gets its credential from the product's `signIn` route when it has none, and once more
// when the product answers 401. The renewed credential only arranges the request: the product's second answer stands,
// whatever it is.
//
// Protected risk: a long run that turns every later case into an error because the owner token expired; and the
// opposite, a suite that retries until a product says yes, so a refusal is never seen.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { type KitIdentity, type KitRun, routeContext } from "../src/harness/kit/kit-config.ts";
import { callRoute, type RouteTemplate } from "../src/harness/kit/route-template.ts";

interface Behaviour {
  /** The sign-in route hands back the credential it handed back last time, expired or not. */
  reissuesStale?: boolean;
}

async function product(behaviour: Behaviour = {}) {
  const seen = { signIns: [] as string[], reads: 0 };
  let issued = 0;
  let valid = "";
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (request.url === "/signin" && request.method === "POST") {
        seen.signIns.push(Buffer.concat(chunks).toString("utf8"));
        if (!(behaviour.reissuesStale && issued > 0)) {
          issued += 1;
          valid = `owner-${issued}`;
        }
        return send(200, { session: `owner-${issued}` });
      }
      if (request.url === "/grants") {
        seen.reads += 1;
        return request.headers.authorization === `Bearer ${valid}` && valid !== "" ? send(200, { data: [] }) : send(401, { error: "invalid_token" });
      }
      return send(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    seen,
    /** Every credential issued so far stops working. */
    expire: () => {
      valid = "expired";
    },
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const GRANTS: RouteTemplate = { method: "GET", url: "{as}/grants", as: "owner" };

function runFor(origin: string, owner: KitIdentity): KitRun {
  return {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    parameters: {
      identities: { owner },
      routes: { signIn: { method: "POST", url: "{as}/signin", as: "none", body: { email: "{actor.login}", code: "{actor.secret}" }, returns: { session: "$.session" } }, ownerGrants: GRANTS },
    },
    secrets: { OWNER_CODE: "fixture-code", OWNER_TOKEN: "static-token" },
  };
}

// biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
const signsInByRoute = { signIn: "route" as const, login: "owner@example.test", secret: "${OWNER_CODE}" };

describe("an owner credential that expires during a run", () => {
  it("is fetched by the sign-in route when the run has none, and fetched again once when the product answers 401", async () => {
    const live = await product();
    try {
      const context = routeContext(runFor(live.origin, signsInByRoute));
      assert.equal((await callRoute(GRANTS, { as: live.origin }, context)).reply.status, 200);
      assert.equal(live.seen.signIns.length, 1);
      assert.match(live.seen.signIns[0] ?? "", /fixture-code/u, "the sign-in sent the actor's own secret");
      live.expire();
      assert.equal((await callRoute(GRANTS, { as: live.origin }, context)).reply.status, 200);
      assert.equal(live.seen.signIns.length, 2);
      assert.equal(live.seen.reads, 3, "one refused read, one renewed read, after the first");
    } finally {
      await live.close();
    }
  });

  it("is renewed only once: when the renewed credential is refused too, the product's 401 stands", async () => {
    const live = await product({ reissuesStale: true });
    try {
      const context = routeContext(runFor(live.origin, signsInByRoute));
      assert.equal((await callRoute(GRANTS, { as: live.origin }, context)).reply.status, 200);
      live.expire();
      assert.equal((await callRoute(GRANTS, { as: live.origin }, context)).reply.status, 401);
      assert.equal(live.seen.signIns.length, 2);
      assert.equal(live.seen.reads, 3);
    } finally {
      await live.close();
    }
  });

  it("is not renewed when the kit gives a fixed credential and no sign-in: the 401 is the product's answer", async () => {
    const live = await product();
    try {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      const context = routeContext(runFor(live.origin, { credential: "${OWNER_TOKEN}" }));
      assert.equal((await callRoute(GRANTS, { as: live.origin }, context)).reply.status, 401);
      assert.deepEqual(live.seen.signIns, []);
      assert.equal(live.seen.reads, 1);
    } finally {
      await live.close();
    }
  });

  it("stops the case naming the missing credential when the kit gives neither a credential nor a sign-in", async () => {
    const live = await product();
    try {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      const context = routeContext(runFor(live.origin, { signIn: "page", login: "owner@example.test", secret: "${OWNER_CODE}" }));
      await assert.rejects(callRoute(GRANTS, { as: live.origin }, context), (error: unknown) => error instanceof CaseStop && /identities\.owner/u.test(JSON.stringify(error.outcome)));
      assert.equal(live.seen.reads, 0);
    } finally {
      await live.close();
    }
  });
});
