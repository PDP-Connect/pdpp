// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that started again (a restore, a stored-state fault) holds a new owner credential and refuses the first boot's.
// The mint of a source credential asks once more with the run's current private values, as the owner-token route does.
//
// Protected risk: every case after a restart in the same run stops on a refused owner credential (HTTP 401) instead of being measured.

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { mintedOwner } from "../src/harness/seed/minted-owner.ts";

describe("a source credential minted after the product started again", () => {
  it("uses the current boot's owner credential when the first one is refused", async () => {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(String(req.headers.authorization));
      if (req.headers.authorization !== "Bearer second-boot") {
        res.writeHead(401).end("{}");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: "minted-for-source" }));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const file = join(mkdtempSync(join(tmpdir(), "mint-refresh-")), "context.json");
    writeFileSync(file, JSON.stringify({ values: {}, env: { OWNER_TOKEN: "second-boot" } }));
    const previous = process.env.PDPP_RUN_CONTEXT;
    process.env.PDPP_RUN_CONTEXT = file;
    try {
      const secrets: Record<string, string> = { OWNER_TOKEN: "first-boot" };
      const run = {
        bases: { as: origin },
        multiInstance: false,
        secrets,
        parameters: {
          routes: {
            instanceRegister: { method: "PUT", url: "{as}/instances/{instanceId}", as: "owner" },
            ownerTokenMint: { method: "POST", url: "{as}/owner-token", as: "owner", body: {}, returns: { token: "$.access_token" } },
          },
        },
      } as unknown as KitRun;
      const credentials = Object.defineProperty({}, "owner", { enumerable: true, get: () => secrets.OWNER_TOKEN });
      const context = { credentials, origins: new Set([origin]), secrets };
      const minted = mintedOwner(run, context as never, { as: origin, source: "s", sourceAlias: "a" } as never);
      assert.ok(minted);
      assert.equal(await minted.reader(), "minted-for-source");
      assert.deepEqual(seen, ["Bearer first-boot", "Bearer second-boot"]);
    } finally {
      if (previous === undefined) delete process.env.PDPP_RUN_CONTEXT;
      else process.env.PDPP_RUN_CONTEXT = previous;
      server.close();
    }
  });
});
