// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The recovery probe lists the grants a client holds from the owner's grant list (the kit's ownerGrants route, `returns.grants`).
// Protected risk: a kit whose route returns only grant ids makes the suite guess; it must stop naming the missing declaration,
// and a list holding another client's grants must not be counted for this client.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { grantsOfClient } from "../src/harness/families/flip-life-recovery-probe.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

async function withList(body: unknown, returns: Record<string, string>, check: (inventory: ReturnType<typeof grantsOfClient>) => Promise<void>) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const base = runFor(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const route = { method: "GET", url: "{as}/grants", as: "owner", returns } as const;
    const run: KitRun = { ...base, parameters: { ...base.parameters, routes: { ...base.parameters.routes, ownerGrants: route } } };
    await check(grantsOfClient(run, route));
  } finally {
    server.close();
  }
}

describe("recovery inventory", () => {
  it("lists only the grants of the named client", async () => {
    const body = { grants: [{ grant_id: "g1", client_id: "a" }, { grant_id: "g2", client_id: "b" }, { grant_id: "g3", client_id: "a" }] };
    await withList(body, { grants: "$.grants[*]" }, async (inventory) => {
      assert.deepEqual(await inventory("owner", "a"), ["g1", "g3"]);
    });
  });

  it("stops naming the declaration when the route returns no grant rows (broken twin)", async () => {
    await withList({ grants: [] }, { grantIds: "$.grants[*].grant_id" }, async (inventory) => {
      await assert.rejects(inventory("owner", "a"), (error: unknown) => error instanceof CaseStop && /returns\.grants/u.test(JSON.stringify(error.outcome)));
    });
  });
});
