// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The ending interfaces a kit declares (`ownerEndings`): each is a surface of its own identity that sends the owner's
// choices as given, and the inventory the suite serves is exactly the declared list.
//
// Protected risk: Core 7.15-9b / AS-41a ends "not run, captured inventory" on every kit run, because the suite served no
// inventory; or a surface holds back or adds a choice the case did not give, so the product is never asked.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { ENDING_INVENTORY_URL, ownerHistoryFromKit } from "../src/harness/families/flip-owner-lifecycle.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

async function product(options: { readonly postStatus?: number; readonly offerStatus?: number; readonly unlisted?: string } = {}) {
  const seen: { method: string | undefined; url: string | undefined; body: string }[] = [];
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk) => {
      body += chunk;
    });
    incoming.on("end", () => {
      seen.push({ method: incoming.method, url: incoming.url, body });
      const url = incoming.url ?? "";
      const json = url.startsWith("/owner/grants/affected")
        ? { grants: [{ grant_id: "g1", effect: "end" }, { grant_id: "g2", effect: "end" }, { grant_id: "old", effect: "record" }] }
        : url.startsWith("/owner/decommission") && incoming.method === "GET"
          ? { grants: [{ grant_id: "g1", client_id: "c1" }, { grant_id: "g2", client_id: "c1" }, { grant_id: "x", client_id: "other" }, { grant_id: "y", client_id: "other", disposition: "keep" }] }
          : options.unlisted !== undefined && url.startsWith("/owner/decommission/confirm")
            ? { missing: ["g1", "g2", "x", options.unlisted].filter((id) => !(id in (JSON.parse(body) as { dispositions: object }).dispositions)) }
            : {};
      const undecided = "missing" in json ? json.missing?.length : undefined;
      outgoing.writeHead(url.startsWith("/owner/grants/affected") ? (options.offerStatus ?? 200) : incoming.method === "GET" || undecided === 0 ? 200 : (options.postStatus ?? 400), { "content-type": "application/json" }).end(JSON.stringify(json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = runFor(origin);
  const revision = "a".repeat(40);
  const evidence = { test: "t.test.ts", name: "the pinned test" } as const;
  const declared = [
    { id: "ps-owner-grants-end", kind: "programmatic", route: "POST /pdpp/v1/owner/grants/end", source: "s", use: "builtin-programmatic" },
    { id: "ps-revoke", kind: "programmatic", route: "POST /pdpp/v1/revoke", source: "s", use: "revoke" },
    { id: "ps-decommission-confirm", kind: "programmatic", route: "POST /pdpp/v1/owner/decommission/confirm", source: "s", use: "decommission" },
    { id: "ps-owner-review", kind: "interactive", route: "GET /pdpp/v1/owner/grants/affected", source: "s", use: "builtin-interactive" },
    { id: "account-end-grants", kind: "programmatic", route: "POST /api/pdpp-grants/end", source: "s", use: "account" },
  ] as const;
  const parameters = {
    ...base.parameters,
    subject: { pins: { product: revision } },
    ownerEndings: { evidence, interfaces: declared, separate: [{ route: "POST /pdpp/v1/token/revoke", source: "s", why: "The client revokes its own token with no owner present." }] },
    routes: {
      ...base.parameters.routes,
      grantEnd: { method: "POST", url: "{as}/revoke", as: "owner" },
      ownerClientEnd: { method: "POST", url: "{as}/owner/grants/end", as: "owner", body: { client_id: "{client.id}", dispositions: "{dispositions}" } },
      ownerClientOffer: { method: "GET", url: "{as}/owner/grants/affected?client_id={client.id}", as: "owner" },
      ownerDecommission: { method: "GET", url: "{as}/owner/decommission", as: "owner" },
      ownerRevoke: { method: "POST", url: "{as}/revoke", as: "owner", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_id={grantId}&disposition={disposition}" },
      ownerRevokeNoChoice: { method: "POST", url: "{as}/revoke", as: "owner", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_id={grantId}" },
      decommissionConfirm: { method: "POST", url: "{as}/owner/decommission/confirm", as: "owner", body: { dispositions: "{dispositions}" } },
      accountEnd: { method: "POST", url: "{as}/api/pdpp-grants/end", as: "owner", body: { action: "{action}", grant_ids: "{grantIds?}", client_id: "{client.id?}", action_id: "{actionId}", dispositions: "{dispositions}" } },
    },
  } satisfies KitRun["parameters"] & { readonly subject: { readonly pins: { readonly product: string } } };
  const run: KitRun = {
    ...base,
    parameters,
    endingInventoryTest: { ...evidence, product: revision, status: "pass", outputSha256: "b".repeat(64) },
  };
  const parts = { run, readRepoFile: (path: string) => (path === "t.test.ts" ? 'test("the pinned test"' : path === "s" ? "x" : undefined), metadataUrl: `${origin}/.well-known/oauth-authorization-server`, queryBase: origin };
  return { parts, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("the owner-ending interfaces a kit declares", () => {
  it("serves the declared list as the inventory, bound to its own address, and gives a surface per entry", async () => {
    const p = await product();
    try {
      const history = ownerHistoryFromKit(p.parts, {});
      assert.deepEqual(history.endingSurfaces.map(({ id, kind }) => [id, kind]), [
        ["ps-owner-grants-end", "programmatic"],
        ["ps-revoke", "programmatic"],
        ["ps-decommission-confirm", "programmatic"],
        ["ps-owner-review", "interactive"],
        ["account-end-grants", "programmatic"],
      ]);
      assert.equal(history.captures?.endpoints.inventory, ENDING_INVENTORY_URL);
      // Each surface's capture is bound to the route it sends to: the case's client scope goes to the client-ending route.
      const addressOf = (id: string) => history.endingSurfaces.find((surface) => surface.id === id)?.endpoint;
      assert.equal(addressOf("ps-owner-grants-end"), `${p.parts.run.bases.as}/owner/grants/end`);
      assert.equal(addressOf("ps-revoke"), `${p.parts.run.bases.as}/revoke`);
      assert.equal(addressOf("ps-decommission-confirm"), `${p.parts.run.bases.as}/owner/decommission/confirm`);
      assert.equal(addressOf("account-end-grants"), `${p.parts.run.bases.as}/api/pdpp-grants/end`);
      const inventory = await history.captures?.endingInventory?.();
      assert.equal(inventory?.status, 200);
      const body = inventory?.json as { interfaces: { id: string }[]; separate: unknown[]; test_run: unknown };
      assert.deepEqual(body.test_run, p.parts.run.endingInventoryTest);
      assert.equal(body.interfaces.length, 5);
      assert.equal(body.separate.length, 1);
    } finally {
      await p.close();
    }
  });

  it("refuses an inventory whose evidence is not in the product's checkout, and says why (broken twin: the same list with its test found)", async () => {
    const p = await product();
    try {
      const without = (read: (path: string) => string | undefined) => ownerHistoryFromKit({ ...p.parts, readRepoFile: read }, {});
      for (const [read, wanted] of [
        [() => undefined, /t\.test\.ts that pins the inventory is not in the product's checkout/u],
        [(path: string) => (path === "t.test.ts" ? "no such name" : "x"), /holds no test named "the pinned test"/u],
        [(path: string) => (path === "t.test.ts" ? 'test("the pinned test"' : undefined), /source s of POST .* is not in the product's checkout/u],
      ] as const) {
        const history = without(read);
        assert.throws(() => history.captures?.endingInventory?.(), wanted);
      }
      const { endingInventoryTest: _unexecuted, ...runWithoutReceipt } = p.parts.run;
      const noReceipt = ownerHistoryFromKit({ ...p.parts, run: runWithoutReceipt }, {});
      assert.throws(() => noReceipt.captures?.endingInventory?.(), /no executed inventory test was recorded/u);
      assert.equal((await ownerHistoryFromKit(p.parts, {}).captures?.endingInventory?.())?.status, 200);
    } finally {
      await p.close();
    }
  });

  it("serves no inventory when the kit declares none, and the two built-in surfaces stand alone", async () => {
    const p = await product();
    try {
      const { ownerEndings: _removed, ...parameters } = p.parts.run.parameters;
      const history = ownerHistoryFromKit({ ...p.parts, run: { ...p.parts.run, parameters } }, {});
      assert.equal(history.captures?.endingInventory, undefined);
      assert.equal(history.captures?.endpoints.inventory, undefined);
    } finally {
      await p.close();
    }
  });

  it("sends the revoke route one grant at a time, and holds back a grant with a choice while another has none (broken twin: all sent when all have one)", async () => {
    const p = await product();
    try {
      const revoke = ownerHistoryFromKit(p.parts, {}).endingSurfaces.find(({ id }) => id === "ps-revoke");
      assert.ok(revoke);
      await revoke.submit({ clientId: "c1" }, { g1: "keep" });
      // g1 has a choice and is held back; g2 has none and is sent with no disposition; the earlier-ended grant is not in scope.
      assert.deepEqual(p.seen.filter(({ method }) => method === "POST").map(({ body }) => body), ["grant_id=g2"]);
      p.seen.length = 0;
      await revoke.submit({ clientId: "c1" }, { g1: "keep", g2: "delete" });
      assert.deepEqual(p.seen.filter(({ method }) => method === "POST").map(({ body }) => body), ["grant_id=g1&disposition=keep", "grant_id=g2&disposition=delete"]);
    } finally {
      await p.close();
    }
  });

  it("hands back an acceptance when a grant with no choice was accepted, not another grant's refusal (broken twin: first refusal masks it)", async () => {
    const p = await product({ postStatus: 200 });
    try {
      const revoke = ownerHistoryFromKit(p.parts, {}).endingSurfaces.find(({ id }) => id === "ps-revoke");
      assert.ok(revoke);
      const reply = await revoke.submit({ clientId: "c1" }, {});
      assert.equal(reply.status, 200);
    } finally {
      await p.close();
    }
  });

  it("stops, rather than sending the case's choices alone, when the read of the client's earlier grants fails", async () => {
    const p = await product({ offerStatus: 500 });
    try {
      const ending = ownerHistoryFromKit(p.parts, {}).endingSurfaces.find(({ id }) => id === "ps-owner-grants-end");
      assert.ok(ending);
      await assert.rejects(ending.submit({ clientId: "c1" }, { g1: "keep" }), /owner's own read of the client's grants/);
      assert.equal(p.seen.some(({ method }) => method === "POST"), false);
    } finally {
      await p.close();
    }
  });

  it("keeps the other clients' grants in a decommission, and sends the scope's choices as given", async () => {
    const p = await product();
    try {
      const confirm = ownerHistoryFromKit(p.parts, {}).endingSurfaces.find(({ id }) => id === "ps-decommission-confirm");
      assert.ok(confirm);
      const reply = await confirm.submit({ clientId: "c1" }, { g1: "keep" });
      assert.equal(reply.status, 400);
      const sent = p.seen.find(({ method }) => method === "POST");
      // x has no choice yet and is kept; y already has one; g2 stays missing so the product is asked whether it refuses.
      assert.deepEqual(JSON.parse(sent?.body ?? "{}"), { dispositions: { x: "keep", g1: "keep" } });
    } finally {
      await p.close();
    }
  });

  it("keeps a grant only the refusal names, and never fills in a choice for the scope's own grants", async () => {
    const p = await product({ unlisted: "z" });
    try {
      const confirm = ownerHistoryFromKit(p.parts, {}).endingSurfaces.find(({ id }) => id === "ps-decommission-confirm");
      assert.ok(confirm);
      const sent = () => p.seen.filter(({ method }) => method === "POST").map(({ body }) => (JSON.parse(body) as { dispositions: unknown }).dispositions);
      assert.equal((await confirm.submit({ clientId: "c1" }, { g1: "keep", g2: "delete" })).status, 200);
      assert.deepEqual(sent(), [{ x: "keep", g1: "keep", g2: "delete" }, { z: "keep", x: "keep", g1: "keep", g2: "delete" }]);
      assert.equal((await confirm.submit({ clientId: "c1" }, { g1: "keep" })).status, 400);
      assert.deepEqual(sent().at(-1), { z: "keep", x: "keep", g1: "keep" });
    } finally {
      await p.close();
    }
  });

  it("sends the owner app's route the action, the scope and an action id, with earlier endings kept", async () => {
    const p = await product();
    try {
      const account = ownerHistoryFromKit(p.parts, {}).endingSurfaces.find(({ id }) => id === "account-end-grants");
      assert.ok(account);
      await account.submit({ clientId: "c1" }, { g1: "keep" });
      await account.submit({ grantId: "g9" }, {});
      const [client, grant] = p.seen.filter(({ method }) => method === "POST").map(({ body }) => JSON.parse(body) as Record<string, unknown>);
      assert.equal(client?.action, "disconnect_client");
      assert.equal(client?.client_id, "c1");
      assert.deepEqual(client?.dispositions, { old: "keep", g1: "keep" });
      assert.match(String(client?.action_id), /^act_/u);
      assert.equal(grant?.action, "revoke");
      assert.deepEqual(grant?.grant_ids, ["g9"]);
      assert.equal(grant?.client_id, undefined);
    } finally {
      await p.close();
    }
  });
});

describe("decoders for the ending answers", () => {
  it("reads completeness and each grant's stage from an ending answer, and the outcome from the owner-facing service route", async () => {
    const { decodeOwnerView } = await import("../src/harness/owner-view-decoder.ts");
    const ending = {
      url: "https://as.test/revoke",
      top: { complete: "result.complete" },
      grants: { path: "result.grants", facts: { grantId: "grant_id", stage: "state" } },
    };
    const decoded = decodeOwnerView(ending, { result: { complete: true, grants: [{ grant_id: "g1", state: "ended" }] } });
    assert.deepEqual(decoded.missing, []);
    assert.deepEqual(decoded.json, { complete: true, grants: [{ grantId: "g1", stage: "ended" }] });
    const account = decodeOwnerView({ url: "https://app.test/api/pdpp-grants/end", top: { outcome: "outcome" } }, { outcome: "ended" });
    assert.deepEqual(account.json, { outcome: "ended" });
    const broken = decodeOwnerView(ending, { result: {} });
    assert.notDeepEqual(broken.missing, []);
  });
});
