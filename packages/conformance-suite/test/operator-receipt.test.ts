// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { operatorDiagnosticControl, parseOperatorReceipt } from "../src/harness/case-channel-client.ts";

test("receipt parser accepts only the typed redacted shape for the asked request", () => {
  const ok = parseOperatorReceipt(JSON.stringify({ requestId: "r1", kind: "internal-fault", interval: { from: 1, to: 2 }, captured: true, storageFault: true, raw: "secret line" }), "r1", "internal-fault");
  assert.deepEqual(ok, { requestId: "r1", kind: "internal-fault", interval: { from: 1, to: 2 }, captured: true, storageFault: true });
  assert.equal(parseOperatorReceipt("raw log line with a credential", "r1", "internal-fault"), null);
  assert.equal(parseOperatorReceipt(JSON.stringify({ requestId: "other", kind: "internal-fault", interval: {}, captured: true }), "r1", "internal-fault"), null);
  const reports = parseOperatorReceipt(JSON.stringify({ requestId: "r2", kind: "invalid-stored-time", interval: { from: null, to: null }, captured: true, reports: [{ stream: "s", id: "i", field: "f" }, { stream: 1 }] }), "r2", "invalid-stored-time");
  assert.deepEqual(reports?.reports, [{ stream: "s", id: "i", field: "f" }]);
});

test("control calls the declared faults through the case channel", async () => {
  const calls: unknown[] = [];
  const channel = { fault: async (name: string, arg?: string) => { calls.push([name, arg]); return JSON.stringify({ requestId: "r1", kind: "internal-fault", interval: { from: 1, to: 2 }, captured: true, storageFault: false }); } };
  const control = operatorDiagnosticControl(channel as never);
  assert.equal((await control.receipt("internal-fault", "r1", 1, 2))?.storageFault, false);
  await control.failNextRecordLookup();
  await control.repairRecordStore();
  assert.deepEqual(calls.map((c) => (c as string[])[0]), ["operator-receipt", "record-store-fault", "record-store-repair"]);
});
