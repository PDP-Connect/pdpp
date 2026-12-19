// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product restored from a backup refuses the owner's pages until the owner re-establishes its history. The suite reads
// the owner's history and, only when it is not current, takes the owner's declared recovery.
//
// Protected risk: every case that opens an owner page after a restore ends in "the kit's pages failed" instead of a verdict.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { historyNotCurrent, reestablishHistory } from "../src/harness/kit/history-recovery.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { RouteTemplate } from "../src/harness/kit/route-template.ts";

const HISTORY: RouteTemplate = { method: "GET", url: "{as}/history", as: "owner" };
const REESTABLISH: RouteTemplate = { method: "POST", url: "{as}/reestablish", as: "owner" };

async function product(current: { value: boolean }) {
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (request.url === "/history") return send(200, { current: current.value });
      if (request.url === "/reestablish") {
        current.value = true;
        return send(200, { current: true });
      }
      return send(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const run: KitRun = {
    bases: { as: origin, rs: origin, app: origin },
    multiInstance: false,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    parameters: { identities: { owner: { credential: "${OWNER_TOKEN}" } }, routes: { lifecycleHistory: HISTORY, lifecycleReestablish: REESTABLISH }, sourceAliases: { "https://fixture.invalid/source": "fixture/alias" } },
    secrets: { OWNER_TOKEN: "boot-token" },
  };
  return { run, close: () => { server.closeAllConnections(); return new Promise<void>((resolve) => server.close(() => resolve())); } };
}

it("reads a history that is not current, recovers it, and then reads it current", async () => {
  const state = { value: false };
  const p = await product(state);
  try {
    assert.equal(await historyNotCurrent(p.run), true);
    assert.equal(await reestablishHistory(p.run), true);
    assert.equal(await historyNotCurrent(p.run), false);
  } finally {
    await p.close();
  }
});

it("reads a current history as nothing to recover", async () => {
  const p = await product({ value: true });
  try {
    assert.equal(await historyNotCurrent(p.run), false);
  } finally {
    await p.close();
  }
});

it("a kit that declares no history routes has no state to recover", async () => {
  const p = await product({ value: false });
  try {
    const bare: KitRun = { ...p.run, parameters: { ...p.run.parameters, routes: {} } };
    assert.equal(await historyNotCurrent(bare), false);
    assert.equal(await reestablishHistory(bare), false);
  } finally {
    await p.close();
  }
});
