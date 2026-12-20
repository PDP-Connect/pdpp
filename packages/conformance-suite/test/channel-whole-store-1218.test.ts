// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The whole-store copy and restore of the run's throwaway product, made through the run's case channel and given to the record
// fixtures (Core 315, 601, 2599).
//
// Protected risk: 4.4-7 (unavailable history refuses the original checkpoint) ends "not run" on every kit run because the
// fixture carries no whole-store member; or a copy is taken while the product still runs, or a restore leaves the product stopped.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseChannelAbilities, CaseChannelClient } from "../src/harness/case-channel-client.ts";
import { channelWholeStore } from "../src/harness/run-lifecycle-deployment.ts";

const abilities = (over: Partial<CaseChannelAbilities> = {}): CaseChannelAbilities => ({ crash: true, startAgain: true, stopProduct: true, state: true, clock: false, lifetimes: false, secondInstance: false, fault: false, ...over });

function channel(log: string[]): CaseChannelClient {
  return {
    stopProduct: async () => { log.push("stop"); return { clean: true }; },
    crash: async () => { log.push("crash"); return { killed: 1 }; },
    startAgain: async () => void log.push("start"),
    saveState: async () => { log.push("save"); return "copy-1"; },
    restoreState: async (handle: string) => void log.push(`restore:${handle}`),
  } as unknown as CaseChannelClient;
}

test("a copy is taken from the stopped product and the product is started again; a restore puts the copy back before the start", async () => {
  const log: string[] = [];
  const store = channelWholeStore(channel(log), abilities());
  assert.ok(store);
  const handle = await store.capture();
  assert.equal(handle, "copy-1");
  await store.restore(handle);
  assert.deepEqual(log, ["stop", "save", "start", "stop", "restore:copy-1", "start"]);
});

test("a run that offers no state copy or no start again gives no whole-store member; without a clean stop the product is crashed", async () => {
  assert.equal(channelWholeStore(channel([]), abilities({ state: false })), undefined);
  assert.equal(channelWholeStore(channel([]), abilities({ startAgain: false })), undefined);
  const log: string[] = [];
  await channelWholeStore(channel(log), abilities({ stopProduct: false }))?.capture();
  assert.deepEqual(log, ["crash", "save", "start"]);
});
