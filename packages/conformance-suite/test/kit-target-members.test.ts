// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that supplies its own target module gets the same arrangement members the suite's generic target gets from
// the same kit, built by one function (`kitTargetMembers`).
//
// Protected risk: two builders of one member. A module that wires the grant, selection, declaration and record-fixture
// members itself drifts from the generic target: the same kit then judges a product by different requests depending on
// how the suite was started.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { kitTargetMembers } from "../src/harness/kit-target-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { RouteTemplate } from "../src/harness/kit/route-template.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";
import * as suite from "../src/index.ts";

const SOURCE = "https://fixture.invalid/source";
const ROUTES: Record<string, RouteTemplate> = {
  authorizeRequest: { method: "POST", url: "{as}/api/authorize", as: "none", body: { authorization_details: "{authorizationDetails}" }, returns: { sessionId: "$.session" } },
  reviewRead: { method: "GET", url: "{as}/api/review?session={sessionId}", as: "owner", returns: { reviewDigest: "$.digest", streams: "$.streams" } },
  reviewDecision: { method: "POST", url: "{as}/api/decide", as: "owner", body: { session: "{sessionId}", decision: "{decision}" } },
  tokenExchange: { method: "POST", url: "{as}/api/token", as: "none", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=authorization_code&code={code}&code_verifier={codeVerifier}" },
  declarationSubmit: { method: "POST", url: "{as}/api/declare", as: "owner", body: { declaration: "{declaration}" } },
};

function run(origin: string, routes: Readonly<Record<string, RouteTemplate>> = ROUTES): KitRun {
  return {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    parameters: {
      authorizationEntry: { flow: "api-approval", pkce: true },
      clients: [{ name: "client", registration: "preregistered", clientId: "client-1" }],
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER_TOKEN}" } },
      routes,
    },
    secrets: { OWNER_TOKEN: "owner-token" },
  };
}

const base = { targetId: "t", targetVersion: "1", baseUrl: "http://127.0.0.1:9", roles: ["authorization-server" as const], streams: [], capabilities: { incrementalSync: false, ownerTokens: false, selfExport: false, separatedDeployment: false, singleUseGrants: false, views: false } };

const parts = (kit: KitRun) => ({
  run: kit,
  client: () => Promise.resolve({ id: "client-1", redirectUri: "http://127.0.0.1:9/callback" }),
  session: () => Promise.resolve(undefined),
  sourceId: () => Promise.resolve(SOURCE),
  selectionSource: () => Promise.resolve({ instanceId: "inst-1" }),
  legacy: () => Promise.resolve(undefined),
});

const MEMBERS = [
  "issueGrant", "issueRefreshableGrant", "stageApproval", "reviewExchange", "reviewedStreams", "revokeGrant", "grantWithSchemaVersion",
  "submitDeclaration", "submitSelection", "submitRetentionSelection", "selectionFixture",
  "blobFixture", "exactInstantListFixture", "fieldRefusalFixture", "resourceReferenceFixture", "singleInstanceClientReadFixture", "singleInstanceOwnerReadFixture", "sparseProjectionFixture",
] as const;

describe("kitTargetMembers", () => {
  it("is exported for a product's target module", () => {
    assert.equal(typeof (suite as Record<string, unknown>).kitTargetMembers, "function");
  });

  it("gives a target module the members the generic target gets from the same kit", () => {
    const kit = run("http://127.0.0.1:9");
    const built = kitTargetMembers(parts(kit));
    const generic = new HttpTargetAdapter({ ...base, kit }) as unknown as Record<string, unknown>;
    // The generic target answers issueGrant and revokeGrant itself first (a minted grant, an endpoint) and the kit's
    // routes after; every other member is the factory's.
    const wired = MEMBERS.filter((name) => typeof generic[name] === "function");
    const given = MEMBERS.filter((name) => typeof (built as Record<string, unknown>)[name] === "function");
    assert.deepEqual(given.filter((name) => name !== "revokeGrant" && name !== "grantWithSchemaVersion"), wired.filter((name) => name !== "revokeGrant" && name !== "grantWithSchemaVersion"));
    assert.ok(given.includes("stageApproval") && given.includes("submitSelection") && given.includes("submitDeclaration") && given.includes("blobFixture"));
  });

  it("offers the owner-credential exchange for the second-subject leg only where the kit mints and registers", async () => {
    const asked: string[] = [];
    const server = createServer((request, response) => {
      asked.push(`${request.method} ${request.url}`);
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: "minted" }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const without = kitTargetMembers(parts(run(origin))) as Record<string, unknown>;
      assert.equal(without.ownerSubjectExchange, undefined);
      const kit = run(origin, {
        ...ROUTES,
        ownerTokenMint: { method: "POST", url: "{as}/owner/token", as: "owner", body: { source_id: "{sourceAlias}" }, returns: { token: "$.access_token" } },
        instanceRegister: { method: "PUT", url: "{as}/connections/{instanceId}", as: "owner", body: {} },
      });
      const built = kitTargetMembers(parts(kit));
      assert.equal(typeof built.ownerSubjectExchange, "function");
      await built.ownerSubjectExchange?.();
      assert.ok(asked.some((line) => line.startsWith("POST /owner/token")), asked.join("; "));
      // A mint route that names a subject offers a second one: the exchange does not stand for its absence.
      const naming = kitTargetMembers(parts(run(origin, {
        ...ROUTES,
        ownerTokenMint: { method: "POST", url: "{as}/owner/token", as: "owner", body: { source_id: "{sourceAlias}", subject: "{subjectId}" }, returns: { token: "$.access_token" } },
        instanceRegister: { method: "PUT", url: "{as}/connections/{instanceId}", as: "owner", body: {} },
      })));
      await assert.rejects(() => naming.ownerSubjectExchange?.() ?? Promise.resolve(), /names a subject/u);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("leaves out the members whose routes the kit does not declare", () => {
    const { authorizeRequest: _gone, ...rest } = ROUTES;
    const built = kitTargetMembers(parts(run("http://127.0.0.1:9", rest))) as Record<string, unknown>;
    assert.equal(built.stageApproval, undefined);
    assert.equal(built.submitSelection, undefined);
    assert.equal(typeof built.submitDeclaration, "function");
  });

  it("answers a selection request with the product's reply as received, and the generic target offers the member too", async () => {
    const seen: string[] = [];
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        seen.push(Buffer.concat(chunks).toString("utf8"));
        response.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ session: "s-1" }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const kit = run(origin);
      const viaFactory = kitTargetMembers(parts(kit));
      const viaTarget = new HttpTargetAdapter({ ...base, baseUrl: origin, kit });
      const asked = { streams: [{ name: "notes" }] };
      const direct = await viaFactory.submitSelection?.(asked);
      assert.equal(direct?.status, 201);
      assert.equal(typeof viaTarget.submitSelection, "function");
      assert.equal(seen.length, 1);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("the view evolution member", () => {
});

describe("after the run starts the instance again", () => {
  it("the kit's secrets take the values the new start gave (the owner's page session is new on every start)", async () => {
    class Probe extends HttpTargetAdapter {
      refresh() {
        return this.afterProductRestart();
      }
    }
    const kit = run("http://127.0.0.1:9");
    const target = new Probe({ ...base, baseUrl: "http://127.0.0.1:9", kit });
    const folder = mkdtempSync(join(tmpdir(), "restart-context-"));
    const file = join(folder, "context.json");
    writeFileSync(file, JSON.stringify({ env: { OWNER_TOKEN: "owner-token", ACCOUNT_SESSION: "session-after-restart" } }));
    const before = process.env.PDPP_RUN_CONTEXT;
    process.env.PDPP_RUN_CONTEXT = file;
    try {
      assert.equal(kit.secrets.ACCOUNT_SESSION, undefined);
      await target.refresh();
      assert.deepEqual({ ...kit.secrets }, { OWNER_TOKEN: "owner-token", ACCOUNT_SESSION: "session-after-restart" });
    } finally {
      if (before === undefined) delete process.env.PDPP_RUN_CONTEXT;
      else process.env.PDPP_RUN_CONTEXT = before;
    }
  });
  it("with no runner context it adopts from the launcher env file, and with neither it fails adoption", async () => {
    class Probe extends HttpTargetAdapter {
      refresh() {
        return this.afterProductRestart();
      }
    }
    const kit = run("http://127.0.0.1:9");
    const target = new Probe({ ...base, baseUrl: "http://127.0.0.1:9", kit });
    const folder = mkdtempSync(join(tmpdir(), "restart-env-"));
    const envFile = join(folder, "env.json");
    writeFileSync(envFile, JSON.stringify({ OWNER_TOKEN: "owner-token-after-restart" }));
    const beforeContext = process.env.PDPP_RUN_CONTEXT;
    const beforeEnv = process.env.PDPP_ENV_FILE;
    delete process.env.PDPP_RUN_CONTEXT;
    process.env.PDPP_ENV_FILE = envFile;
    try {
      await target.refresh();
      assert.equal(kit.secrets.OWNER_TOKEN, "owner-token-after-restart", "the no-context kit adopted the new boot");
      delete process.env.PDPP_ENV_FILE;
      await assert.rejects(target.refresh(), /neither a private product context nor a launcher env file/u,
        "adoption with no snapshot source is a failure, not a quiet success on the old boot");
    } finally {
      if (beforeContext === undefined) delete process.env.PDPP_RUN_CONTEXT;
      else process.env.PDPP_RUN_CONTEXT = beforeContext;
      if (beforeEnv === undefined) delete process.env.PDPP_ENV_FILE;
      else process.env.PDPP_ENV_FILE = beforeEnv;
    }
  });
});
