// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An identity client asks with the redirect address the product registered for it.
// Protected risk: AS-7 pushed the identity client with the suite's own listener address, the product refused the push,
// and the case ended "The valid selection produced no decoded owner-review decision".

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { pushedSelectionMembers } from "../src/harness/families/flip-auth-pushed-selection.ts";
import type { PushedOwner } from "../src/harness/families/flip-auth-pushed-approval.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const REGISTERED = "https://app.example.com/callback";

describe("the push of an identity client", () => {
  it("carries the redirect address registered for that client, not the suite listener", async () => {
    const seen: { client_id: string; redirect_uri: string }[] = [];
    const server = createServer((incoming, outgoing) => {
      let body = "";
      incoming.on("data", (chunk) => { body += chunk; });
      incoming.on("end", () => {
        seen.push(JSON.parse(body));
        outgoing.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "invalid_request" }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const base = runFor(origin);
      const run: KitRun = {
        ...base,
        bases: { ...base.bases, app: origin },
        parameters: {
          ...base.parameters,
          authorizationEntry: { flow: "pushed-authorization-request" } as never,
          identityClients: [{ state: "named", clientId: "identity_named", redirectUri: REGISTERED } as never],
          routes: { ...base.parameters.routes, pushedRequest: { method: "POST", url: "{app}/par", as: "none", body: { client_id: "{clientId}", redirect_uri: "{redirectUri}" } } },
        },
      };
      const one = { client: () => ({ id: "c1", redirectUri: "http://127.0.0.1:9/callback" }) } as unknown as PushedOwner;
      const fixture = await pushedSelectionMembers({ run, owner: async () => one, sourceId: async () => "src", selectionSource: async () => ({ instanceId: "inst" }) as never })?.selectionFixture();
      await fixture?.submit([], { clientId: "identity_named" });
      await fixture?.submit([]);
      assert.deepEqual(seen.map(({ client_id, redirect_uri }) => [client_id, redirect_uri]), [["identity_named", REGISTERED], ["c1", "http://127.0.0.1:9/callback"]]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
