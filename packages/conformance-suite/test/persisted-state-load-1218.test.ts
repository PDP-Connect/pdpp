// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `loadAuthorizationState` through the launcher's stored-state faults. Protected risk: a start that ends for any reason
// credited as the product's refusal of the persisted state, or a state the suite cannot make written anyway.

import assert from "node:assert/strict";
import test from "node:test";
import type { CaseChannelClient } from "../src/harness/case-channel-client.ts";
import { missingBindingLoader, persistedStateLoader } from "../src/harness/seed/persisted-state-load.ts";

function channel(start: { started: true } | { started: false; diagnostic: string }) {
  const calls: string[] = [];
  const client = {
    abilities: async () => ({ fault: true }),
    stopProduct: async () => { calls.push("stop"); return { clean: true }; },
    fault: async (name: string) => { calls.push(`fault ${name}`); return ""; },
    startAgainMayRefuse: async () => { calls.push("start"); return start; },
  } as unknown as CaseChannelClient;
  return { calls, load: persistedStateLoader(() => client) };
}

test("a version no build supports: the store is damaged while stopped, and the product's own diagnostic is the refusal", async () => {
  const { calls, load } = channel({ started: false, diagnostic: "noise\noperator-diagnostic: state version 999 cannot be validated" });
  assert.deepEqual(await load({ version: "unsupported", grants: [] }), { refusedToServe: true, diagnostic: "state version 999 cannot be validated" });
  assert.deepEqual(calls, ["stop", "fault store-version-unsupported", "start"]);
});

test("a malformed state and a clean one name their own faults, and a product that comes up accepted the state", async () => {
  const a = channel({ started: true });
  assert.equal(await a.load({ version: "0.1", grants: "malformed" }), true);
  assert.deepEqual(a.calls, ["stop", "fault store-shape-malformed", "start"]);
  const b = channel({ started: true });
  assert.equal(await b.load({ version: "0.1", grants: [] }), true);
  assert.deepEqual(b.calls, ["stop", "fault store-emptied", "start"]);
});

test("broken twin: a start that ends with no diagnostic from the product is not a refusal, and grants cannot be written", async () => {
  await assert.rejects(() => channel({ started: false, diagnostic: "port in use" }).load({ version: "unsupported", grants: [] }), /diagnostic/u);
  await assert.rejects(() => channel({ started: true }).load({ version: "0.1", grants: [{ id: "g" }] }), /cannot write grants/u);
});

test("a missing client binding is made by the launcher on the stopped store, and a refusal is read from the product's own line", async () => {
  const calls: string[] = [];
  const channel = {
    abilities: async () => ({ fault: true }),
    stopProduct: async () => void calls.push("stop"),
    fault: async (name: string, argument?: string) => void calls.push(`fault ${name} ${argument}`),
    startAgainMayRefuse: async () => ({ started: false, diagnostic: "noise\noperator-diagnostic: grant g1 has no client\n" }),
  } as unknown as CaseChannelClient;
  assert.deepEqual(await missingBindingLoader(() => channel)("g1"), { refusedToServe: true, diagnostic: "grant g1 has no client" });
  assert.deepEqual(calls, ["stop", "fault store-binding-absent g1"]);
});
