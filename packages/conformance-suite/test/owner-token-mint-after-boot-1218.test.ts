// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that boots again inside a case (a stored-state fault, a restore, a moved clock) makes a new owner credential,
// and the run writes it to the instance's context file. Protected risk: the suite mints the owner's source token with
// the first boot's credential, the product answers 401, and every case after the boot stops at kit.ownerTokenMint.

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { type KitRun, routeContext } from "../src/harness/kit/kit-config.ts";
import { callRoute, type RouteTemplate } from "../src/harness/kit/route-template.ts";

const MINT: RouteTemplate = { method: "POST", url: "{as}/owner/token", as: "owner", body: { source_id: "{sourceAlias}" }, returns: { token: "$.access_token" } };
const READ: RouteTemplate = { method: "GET", url: "{app}/review", as: "owner", headers: { "x-pdpp-owner-token": "{ownerToken}" } };

describe("the owner token mint after the product booted again", () => {
  it("asks once more with the credential the run wrote for the new boot", async () => {
    const mintAuth: (string | undefined)[] = [];
    const server = createServer((request, response) => {
      request.resume();
      request.on("end", () => {
        if (request.url !== "/owner/token") {
          response.writeHead(200, { "content-type": "application/json" }).end("{}");
          return;
        }
        mintAuth.push(request.headers.authorization);
        const current = request.headers.authorization === "Bearer second-boot-token";
        response.writeHead(current ? 200 : 401, { "content-type": "application/json" }).end(JSON.stringify(current ? { access_token: "minted" } : { error: "refused" }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const contextFile = join(mkdtempSync(join(tmpdir(), "mint-boot-")), "context.json");
    writeFileSync(contextFile, JSON.stringify({ env: { OWNER_TOKEN: "second-boot-token" } }));
    const before = process.env.PDPP_RUN_CONTEXT;
    process.env.PDPP_RUN_CONTEXT = contextFile;
    try {
      const run: KitRun = {
        bases: { as: origin, rs: origin, app: origin },
        multiInstance: false,
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
        parameters: { identities: { owner: { credential: "${OWNER_TOKEN}" } }, routes: { ownerTokenMint: MINT }, sourceAliases: {} },
        secrets: { OWNER_TOKEN: "first-boot-token" },
      };
      const read = await callRoute(READ, { app: origin, sourceAlias: "a/source" }, routeContext(run));
      assert.equal(read.reply.status, 200);
      assert.deepEqual(mintAuth, ["Bearer first-boot-token", "Bearer second-boot-token"]);
    } finally {
      if (before === undefined) delete process.env.PDPP_RUN_CONTEXT;
      else process.env.PDPP_RUN_CONTEXT = before;
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
