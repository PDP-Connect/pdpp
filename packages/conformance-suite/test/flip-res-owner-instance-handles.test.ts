// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { ownerDeleteUndo, ownerInstanceControl } from "../src/harness/families/flip-res-owner-instance.ts";
import { selectionRegistrationHandle } from "../src/harness/families/authorization-kit-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";

const SOURCE = "fixture";
const STORED = ["served-first", "served-second"] as const;
const WRITE = ["write-first", "write-second"] as const;

it("reuses the original fixture handle for a restorable connection", () => {
  const run: KitRun = {
    bases: { as: "http://127.0.0.1:1", rs: "http://127.0.0.1:1" },
    secrets: {},
    multiInstance: true,
    parameters: { instanceRemoval: "restorable", connectionAliases: { [SOURCE]: { first: WRITE[0], second: WRITE[1] } } },
  };
  assert.equal(selectionRegistrationHandle(run, SOURCE, WRITE[0], "fresh", false), WRITE[0]);
  assert.equal(selectionRegistrationHandle(run, SOURCE, WRITE[0], "fresh", true), WRITE[1]);
  const retired: KitRun = { ...run, parameters: { ...run.parameters, instanceRemoval: "retires-handle" } };
  assert.equal(selectionRegistrationHandle(retired, SOURCE, WRITE[0], "fresh", false), "fresh");
  const unbound: KitRun = { ...run, parameters: {} };
  assert.equal(selectionRegistrationHandle(unbound, SOURCE, WRITE[0], "fresh", false), WRITE[0]);
  assert.equal(selectionRegistrationHandle(unbound, SOURCE, WRITE[0], "fresh", true), "fresh");
});

async function checkRoutes(aliases: boolean, minted = false) {
  const calls: { path: string; body: unknown }[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const path = req.url ?? "";
      calls.push({ path, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      if (path === "/mint") {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ writer: "synthetic-writer" }));
      } else {
        res.writeHead(204).end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const instance = { write: "{instance}", served: "{instanceId}" };
    const run: KitRun = {
      bases: { as: origin, rs: origin },
      secrets: {},
      multiInstance: true,
      parameters: {
        ...(aliases && { connectionAliases: { [SOURCE]: { first: WRITE[0], second: WRITE[1] } } }),
        routes: {
          instanceDisconnect: { method: "POST", as: "none", url: "{rs}/disconnect", body: instance },
          instanceRegister: { method: "POST", as: "none", url: "{rs}/register", body: instance },
          ingest: { method: "POST", as: "none", url: "{rs}/ingest", body: { ...instance, records: "{records}" } },
          ...(minted && {
            ownerTokenMint: {
              method: "POST",
              as: "none",
              url: "{as}/mint",
              body: instance,
              returns: { token: "$.writer" },
            },
          }),
        },
      },
    };
    const control = ownerInstanceControl({
      run,
      originals: new Map(STORED.map((served) => [[served, "notes", "n1"].join("\u0000"), { owner: served }])),
      sourceId: SOURCE,
      sourceAlias: "fixture-source",
      storedInstances: STORED,
    });
    assert.ok(control);
    for (const served of STORED) {
      assert.equal((await control.disconnectOwnerInstance(served)).status, 204);
      await control.restore();
      assert.equal(control.owed(), undefined);
    }
    const expected = STORED.flatMap((served, i) => {
      const routed = { write: aliases ? WRITE[i] : served, served };
      const mint = { path: "/mint", body: { write: served, served } };
      return [
        ...(minted ? [mint] : []),
        { path: "/disconnect", body: routed },
        { path: "/register", body: routed },
        ...(minted ? [mint] : []),
        {
          path: "/ingest",
          body: { ...routed, records: [{ id: "n1", key: "n1", emittedAt: "2026-03-01T00:00:00Z", data: { owner: served } }] },
        },
      ];
    });
    assert.deepEqual(calls, expected);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

it("deletes through the route the kit names for it, and puts the connection back from the whole store", async () => {
  const calls: string[] = [];
  const server = createServer((req, res) => {
    calls.push(req.url ?? "");
    res.writeHead(204).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const rs = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const route = (path: string) => ({ method: "POST" as const, as: "none" as const, url: `{rs}/${path}/{instance}` });
    const run: KitRun = {
      bases: { as: rs, rs }, secrets: {}, multiInstance: true,
      parameters: { routes: { instanceDisconnect: route("disconnect"), instanceDelete: route("delete"), instanceRegister: route("register"), ingest: route("ingest") } },
    };
    const store = { capture: async () => { calls.push("capture"); return "copy-1"; }, restore: async (copy: string) => void calls.push(`restore ${copy}`) };
    const options = { run, originals: new Map(), sourceId: SOURCE, sourceAlias: SOURCE, storedInstances: STORED };
    assert.equal(ownerInstanceControl(options), undefined, "a deletion the suite cannot undo is not offered");
    const control = ownerInstanceControl({ ...options, wholeStore: () => store as never });
    assert.ok(control);
    assert.equal(control.removalDeletes, true);
    await control.disconnectOwnerInstance(STORED[1]);
    await control.restore();
    assert.deepEqual(calls, ["capture", `/delete/${STORED[1]}`, "restore copy-1"]);
    assert.equal(control.owed(), undefined);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("sends the first and second write aliases to disconnect, register and ingest but keeps their served IDs", async () => {
  await checkRoutes(true);
});

it("continues sending the served handle to all owner-instance routes without aliases", async () => {
  await checkRoutes(false);
});

it("maps alternate registration through the minted-owner path without remapping the mint", async () => {
  await checkRoutes(true, true);
});

it("puts the store back after an owner delete, and still owes it when the restore failed", async () => {
  const calls: string[] = [];
  let broken = true;
  const undo = ownerDeleteUndo(() => ({
    capture: () => Promise.resolve(calls.push("capture")).then(() => "copy-1"),
    restore: (copy) => {
      calls.push(`restore ${copy}`);
      return broken ? Promise.reject(new Error("the server did not start")) : Promise.resolve();
    },
  }));
  assert.equal(undo.owed(), undefined, "nothing is owed before a delete");
  await undo.beforeOwnerDelete();
  await undo.beforeOwnerDelete();
  assert.deepEqual(calls, ["capture"], "the copy is taken before the first delete, not after it");
  await assert.rejects(async () => undo.owed()?.());
  assert.ok(undo.owed(), "a restore that failed is still owed");
  broken = false;
  await undo.owed()?.();
  assert.equal(undo.owed(), undefined);
  await undo.restore();
  assert.deepEqual(calls, ["capture", "restore copy-1", "restore copy-1"]);
});

it("owes nothing after an owner delete when the run offers no whole-store backup", async () => {
  const undo = ownerDeleteUndo(() => undefined);
  await undo.beforeOwnerDelete();
  assert.equal(undo.owed(), undefined);
});
