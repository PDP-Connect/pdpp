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
import { stagedCodeMembers } from "../src/harness/families/flip-life-members.ts";
import { historyNotCurrent, ownerProofRoute, reestablishHistory } from "../src/harness/kit/history-recovery.ts";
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

it("a staged single-use code's second redemption is sent again after the owner has re-established a not-current history", async () => {
  const state = { value: true };
  const p = await product(state);
  try {
    const answers = [{ status: 200, body: { access_token: "t" } }, { status: 503, body: { error: "temporarily_unavailable" } }, { status: 400, body: { error: "invalid_grant" } }];
    const sent: number[] = [];
    const members = stagedCodeMembers(async () => ({ attempt: async () => { sent.push(sent.length); return answers[Math.min(sent.length - 1, 2)] as never; } }) as never, p.run);
    const redeem = (await members.stageSingleUseCode?.()) as () => Promise<{ status: number }>;
    assert.equal((await redeem()).status, 200);
    state.value = false;
    assert.equal((await redeem()).status, 400);
    assert.equal(sent.length, 3);
    assert.equal(state.value, true);
  } finally {
    await p.close();
  }
});

it("a first redemption refused with 503 is not recovered or sent again", async () => {
  const p = await product({ value: false });
  try {
    let sent = 0;
    const members = stagedCodeMembers(async () => ({ attempt: async () => { sent += 1; return { status: 503, body: { error: "temporarily_unavailable" } } as never; } }) as never, p.run);
    const redeem = (await members.stageSingleUseCode?.()) as () => Promise<{ status: number }>;
    assert.equal((await redeem()).status, 503);
    assert.equal(sent, 1);
  } finally {
    await p.close();
  }
});

it("opens the owner's page once more after the recovery only when the page showed no review and the history was not current", async () => {
  const { openRecovering } = await import("../src/harness/kit/history-recovery.ts");
  const stuck = { outcome: { kind: "stuck" } };
  const shown = { outcome: { kind: "awaiting-decision" } };
  const state = { value: false };
  const p = await product(state);
  try {
    let opens = 0;
    assert.equal(await openRecovering(p.run, async () => (++opens === 1 ? stuck : shown)), shown);
    assert.equal(opens, 2);
    assert.equal(state.value, true);
    // History now current: a stuck page is the first opening as it came.
    opens = 0;
    assert.equal(await openRecovering(p.run, async () => { opens++; return stuck; }), stuck);
    assert.equal(opens, 1);
    // A page that showed a review is never reopened.
    state.value = false;
    opens = 0;
    assert.equal(await openRecovering(p.run, async () => { opens++; return shown; }), shown);
    assert.equal(opens, 1);
    assert.equal(state.value, false);
  } finally {
    await p.close();
  }
});

it("the owner's grant list proves access after a restart only for a product that states it detects no restore", async () => {
  const p = await product({ value: true });
  try {
    const list: RouteTemplate = { method: "GET", url: "{as}/grants", as: "owner" };
    const proofOf = (parameters: Partial<KitRun["parameters"]>) => ownerProofRoute({ ...p.run, parameters: { ...p.run.parameters, ...parameters } });
    assert.equal(proofOf({ routes: { ownerGrants: list }, detectedRestorePaths: [] }), "ownerGrants");
    assert.equal(proofOf({ routes: { ownerGrants: list } }), undefined);
    assert.equal(proofOf({ routes: { ownerGrants: list }, detectedRestorePaths: ["backup"] }), undefined);
    assert.equal(proofOf({ routes: { ownerGrants: list, lifecycleHistory: HISTORY }, detectedRestorePaths: [] }), "lifecycleHistory");
    assert.equal(proofOf({ routes: { ownerGrants: { ...list, as: "operator" } }, detectedRestorePaths: [] }), undefined);
  } finally {
    await p.close();
  }
});
