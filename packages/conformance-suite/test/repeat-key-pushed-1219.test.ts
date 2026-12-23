// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Equal repeat keys on `selectionFixture.submit` send the same request body in fresh transactions (the product's digest of
// the body is then equal, which 6.15-18 compares); different keys, and no key, send a new state and challenge each time.
//
// Protected risk: 6.15-18 ends "Requires distinct observed grants linked to the same exact submitted request" because every
// submission carried a new state, so the product's request digests never matched.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { PushedOwner } from "../src/harness/families/flip-auth-pushed-approval.ts";
import { pushedSelectionMembers } from "../src/harness/families/flip-auth-pushed-selection.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { parametersFor, runFor } from "./fixtures/kit-stand-in.ts";

describe("repeat keys on a pushed selection submission", () => {
  it("send one body for one key and a new body for another key or none", async () => {
    const bodies: string[] = [];
    const server = createServer((incoming, outgoing) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        const json = (status: number, value: unknown) => outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
        if (incoming.url === "/connections?source_id=https%3A%2F%2Fpdpp-conformance.invalid%2Fsource%2Fselection") return json(200, { connections: [{ connection_id: "selection:owner" }] });
        if (incoming.url === "/par") {
          bodies.push(Buffer.concat(chunks).toString("utf8"));
          return json(201, { request_uri: "urn:req:1", expires_in: 60 });
        }
        return json(200, {});
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const base = runFor(origin);
      const run = {
        ...base,
        bases: { ...base.bases, app: origin, rs: origin, as: origin },
        multiInstance: true,
        secrets: { ...base.secrets, OWNER: "owner-token" },
        parameters: {
          ...parametersFor(),
          ...base.parameters,
          authorizationEntry: { flow: "pushed-authorization-request" } as never,
          addresses: { ...base.parameters.addresses, consentEntry: "{app}/consent?request_uri={requestUri}" },
          // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
          identities: { owner: { credential: "${OWNER}" } },
          sourceAliases: { "https://pdpp-conformance.invalid/source/selection": "https://pdpp-conformance.invalid/source/selection" },
          connectionAliases: { "https://pdpp-conformance.invalid/source/selection": "selection:owner" },
          passive: { instanceIdPrefix: "conn_" },
          routes: {
            pushedRequest: { method: "POST", url: "{app}/par", as: "none", body: { authorization_details: "{authorizationDetails}", state: "{state}", code_challenge: "{codeChallenge}" } },
            instanceRegister: { method: "PUT", url: "{rs}/connections/{instanceId}", as: "owner", body: { source_id: "{sourceAlias}" } },
            instanceDisconnect: { method: "DELETE", url: "{rs}/connections/{instanceId}", as: "owner" },
            instanceList: { method: "GET", url: "{rs}/connections?source_id={sourceAlias}", as: "owner", returns: { instanceIds: "$.connections[*].connection_id" } },
            ingest: { method: "POST", url: "{rs}/ingest?stream={stream}&instance={instance}", as: "owner", body: { records: "{records}" } },
          },
        },
      } as unknown as KitRun;
      const owner = {
        client: () => ({ id: "c1", redirectUri: "http://127.0.0.1:9/cb" }),
        ownerSession: async () => undefined,
        openReview: async () => ({ outcome: { kind: "stuck", captures: [], url: "u", reason: "no page" }, arrivedBefore: 0 }),
        shownRefusal: async () => undefined,
        lastArrival: () => undefined,
      } as unknown as PushedOwner;
      const fixture = await pushedSelectionMembers({ run, owner: async () => owner, sourceId: async () => "src", selectionSource: async () => ({ instanceId: "inst" }) as never })?.selectionFixture();
      assert.ok(fixture);
      const details = [{ type: "https://pdpp.dev/data-access", streams: [{ name: "s" }] }];
      await fixture.submit(details, { repeatKey: "k" });
      await fixture.submit(details, { repeatKey: "k" });
      await fixture.submit(details, { repeatKey: "other" });
      await fixture.submit(details);
      assert.equal(bodies.length, 4);
      assert.equal(bodies[0], bodies[1], "equal keys send the same body");
      assert.notEqual(bodies[0], bodies[2]);
      assert.notEqual(bodies[0], bodies[3]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
