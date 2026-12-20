// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { ownerGrantsListing } from "../src/harness/seed/consent-readback.ts";

it("reads the owner's grant listing for the source the owner is read for", async () => {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(request.url ?? "");
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ grants: [] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
  const run = {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    parameters: {
      addresses: { authorizationServer: origin, resourceServer: origin },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER_TOKEN}" } },
      routes: { ownerGrants: { method: "GET", url: "{as}/grants?source={sourceAlias}", as: "owner" } },
    },
    secrets: { OWNER_TOKEN: "owner-token" },
  } as unknown as KitRun;
  try {
    await ownerGrantsListing(run, undefined, "selection-alias");
    assert.deepEqual(asked, ["/grants?source=selection-alias"]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
