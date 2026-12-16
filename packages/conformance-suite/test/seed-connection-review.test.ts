// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The review fixes to the kit's connection handle and the suite's own connection setup, one small test each: an alias
// may not name a credential (M1), the alias and the contract share one placeholder pattern (M2), an empty alias is
// refused (M3), a 2xx mint with no token is a kit fault (M5), and the minted credential's writer never renews (M7b).
//
// Protected risk: a credential sent as a connection handle; a handle the suite fills differently from the intake
// check; a product blamed for a kit's mapping; an owner re-signed in and the same minted credential sent twice.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { connectionOf, type KitRun, validateKit } from "../src/harness/kit/kit-config.ts";
import type { RouteContext, RouteTemplate } from "../src/harness/kit/route-template.ts";
import { sourceCredential } from "../src/harness/seed/source-connection.ts";

const SOURCE = "https://fixture.invalid/owner-alternate-source";

function kit(connectionAliases: Record<string, string>, secrets: Record<string, string> = {}): KitRun {
  return {
    bases: { as: "https://as.invalid", rs: "https://rs.invalid" },
    multiInstance: false,
    parameters: {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER_TOKEN}" } },
      connectionAliases,
    },
    secrets,
  };
}

it("M1: refuses a connection alias that names an identity's credential value", () => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a launcher value as ${NAME}.
  assert.throws(() => validateKit(kit({ [SOURCE]: "c-${OWNER_TOKEN}" })), /a credential value/u);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a launcher value as ${NAME}.
  assert.doesNotThrow(() => validateKit(kit({ [SOURCE]: "c-${OWNER_ADDRESS}" })));
});

it("M2: fills only the contract's launcher-value pattern in a connection alias", () => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a launcher value as ${NAME}.
  assert.equal(connectionOf(kit({ [SOURCE]: "c-${OWNER_ADDRESS}" }, { OWNER_ADDRESS: "0xowner" }), SOURCE, "suite"), "c-0xowner");
  // A name outside the pattern is not a launcher value, even when the launcher has one by that name.
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a launcher value as ${NAME}.
  assert.equal(connectionOf(kit({ [SOURCE]: "c-${lower_name}" }, { lower_name: "x" }), SOURCE, "suite"), undefined);
  assert.equal(connectionOf(kit({}), SOURCE, "suite"), "suite");
});

it("M3: refuses an empty connection alias", () => {
  assert.throws(() => validateKit(kit({ [SOURCE]: "" })), /is empty/u);
});

const ROUTES: { readonly instanceRegister: RouteTemplate; readonly ownerTokenMint: RouteTemplate } = {
  instanceRegister: { method: "PUT", url: "{rs}/api/connections/{instanceId}", as: "owner", body: { source: "{sourceAlias}" } },
  ownerTokenMint: { method: "POST", url: "{as}/api/owner-token", as: "owner", body: { instance: "{instanceId}" }, returns: { token: "$.access_token" } },
};

async function stand(mintReply: unknown) {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    seen.push(`${request.method} ${request.url} ${request.headers.authorization === "Bearer minted" ? "minted" : "owner"}`);
    request.resume();
    request.on("end", () => {
      if (request.url === "/api/owner-token") response.writeHead(200).end(JSON.stringify(mintReply));
      else if (request.headers.authorization === "Bearer minted") response.writeHead(401).end('{"error":"invalid_token"}');
      else response.writeHead(201).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    seen,
    values: { as: origin, rs: origin, sourceAlias: "fixture", instance: "c-1", instanceId: "c-1" },
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const contextFor = (origin: string, renew?: RouteContext["renew"]): RouteContext => ({
  credentials: { owner: "owner-credential" },
  origins: new Set([origin]),
  secrets: {},
  ...(renew && { renew }),
});

it("M5: a mint the product answers 2xx with no token in the mapping is a kit fault, and nothing is registered", async () => {
  const fake = await stand({ issued: true });
  try {
    await assert.rejects(sourceCredential(ROUTES, fake.values, contextFor(fake.origin), "mint-first"), /found nothing in the product's well-formed reply/u);
    assert.deepEqual(fake.seen, ["POST /api/owner-token owner"]);
  } finally {
    await fake.close();
  }
});

it("M7b: a registration refused 401 under the minted credential is not renewed or sent again", async () => {
  const fake = await stand({ access_token: "minted" });
  let renewed = 0;
  try {
    const outcome = await sourceCredential(
      ROUTES,
      fake.values,
      contextFor(fake.origin, () => {
        renewed += 1;
        return Promise.resolve(true);
      }),
      "mint-first"
    );
    assert.ok("refused" in outcome);
    assert.equal(outcome.refused.step, "register");
    assert.equal(outcome.refused.status, 401);
    assert.equal(renewed, 0);
    assert.deepEqual(fake.seen, ["POST /api/owner-token owner", "PUT /api/connections/c-1 minted"]);
  } finally {
    await fake.close();
  }
});
