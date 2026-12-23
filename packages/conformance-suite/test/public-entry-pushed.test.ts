// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The signed-out entry capture a pushed-request kit gives the AS-52 public-capability case.
// Protected risk: the case read "No public entry" on a pushed-request product whose kit lists the owner's instances; or the
// connection was left removed; or the suite answered for the product (a product whose entry tells whether the owner holds a
// connection must still fail).

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { pushedSelectionMembers } from "../src/harness/families/flip-auth-pushed-selection.ts";
import type { PushedOwner } from "../src/harness/families/flip-auth-pushed-approval.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { parametersFor, runFor } from "./fixtures/kit-stand-in.ts";

async function product(telling: boolean) {
  const held = new Set<string>(["selection:owner"]);
  const retired = new Set<string>();
  const server = createServer((incoming, outgoing) => {
    incoming.resume();
    incoming.on("end", () => {
      const url = new URL(incoming.url ?? "/", "http://x");
      const handle = decodeURIComponent(url.pathname.split("/").at(-1) ?? "");
      const json = (status: number, value: unknown) => outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (url.pathname === "/par") return json(201, { request_uri: "urn:req:1", expires_in: 60 });
      if (url.pathname === "/consent") return outgoing.writeHead(telling && held.size === 0 ? 404 : 200).end("<html>consent</html>");
      if (url.pathname === "/connections" && incoming.method === "GET") return json(200, { connections: [...held].map((connection_id) => ({ connection_id })) });
      if (url.pathname.startsWith("/connections/") && incoming.method === "PUT") {
        if (retired.has(handle)) return json(409, {});
        held.add(handle);
        return json(201, {});
      }
      if (url.pathname.startsWith("/connections/") && incoming.method === "DELETE") {
        retired.add(handle);
        held.delete(handle);
        return outgoing.writeHead(204).end();
      }
      return json(200, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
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
      instanceRemoval: "retires-handle",
      routes: {
        pushedRequest: { method: "POST", url: "{app}/par", as: "none", body: { authorization_details: "{authorizationDetails}" } },
        instanceRegister: { method: "PUT", url: "{rs}/connections/{instanceId}", as: "owner", body: { source_id: "{sourceAlias}" } },
        instanceDisconnect: { method: "DELETE", url: "{rs}/connections/{instanceId}", as: "owner" },
        instanceList: { method: "GET", url: "{rs}/connections?source_id={sourceAlias}", as: "owner", returns: { instanceIds: "$.connections[*].connection_id" } },
        ingest: { method: "POST", url: "{rs}/ingest?stream={stream}&instance={instance}", as: "owner", body: { records: "{records}" } },
      },
    },
  } as unknown as KitRun;
  return { run, held, close: () => { server.closeAllConnections(); return new Promise<void>((resolve) => server.close(() => resolve())); } };
}

const owner = (origin: string): PushedOwner =>
  ({ client: () => ({ id: "c1", redirectUri: "http://127.0.0.1:9/cb" }), ownerSession: async () => ({ cookie: "k=v", origin }) }) as unknown as PushedOwner;

async function entryOf(p: Awaited<ReturnType<typeof product>>) {
  const one = owner(p.run.bases.app ?? "");
  const fixture = await pushedSelectionMembers({ run: p.run, owner: async () => one, sourceId: async () => "src", selectionSource: async () => ({ instanceId: "inst" }) as never })?.selectionFixture();
  return fixture?.publicEntry;
}

describe("the public entry of a pushed-request product", () => {
  it("reads the instances the owner may read and the signed-out answers in both states, then leaves the connection back", async () => {
    const p = await product(false);
    try {
      const publicEntry = await entryOf(p);
      assert.ok(publicEntry);
      const connected = await publicEntry(true);
      assert.deepEqual(connected?.eligibleInstances, ["selection:owner"]);
      assert.equal(connected?.preAuthentication?.length, 2);
      assert.equal(connected?.control?.length, 2);
      const removed = await publicEntry(false);
      assert.deepEqual(removed?.eligibleInstances, []);
      assert.equal(removed?.preAuthentication?.[1]?.status, 200);
      assert.equal(p.held.size, 1, "the removed state is left again, under a new handle");
    } finally {
      await p.close();
    }
  });

  it("records a product whose signed-out answer tells whether the owner holds a connection as it answered (broken twin)", async () => {
    const p = await product(true);
    try {
      const removed = await (await entryOf(p))?.(false);
      assert.equal(removed?.preAuthentication?.[1]?.status, 404);
    } finally {
      await p.close();
    }
  });

  it("gives no public entry when the kit lists no instances", async () => {
    const p = await product(false);
    try {
      const { instanceList: _gone, ...routes } = p.run.parameters.routes ?? {};
      const bare = { ...p.run, parameters: { ...p.run.parameters, routes } } as KitRun;
      assert.equal(await entryOf({ ...p, run: bare }), undefined);
    } finally {
      await p.close();
    }
  });
});
