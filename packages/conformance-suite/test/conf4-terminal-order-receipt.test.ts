// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { judgeTerminalOrder, terminalGrantDigest, type TerminalOrderReceipt } from "../src/harness/terminal-order-receipt.ts";

const anchor = {
  build: "pinned-test-build", log: "durable-log", grantDigest: terminalGrantDigest("fixture"),
  eventAlias: "terminal-a", requestAlias: "request-a", operation: "client-revocation", disposition: "delete",
} as const;
const step = (stage: TerminalOrderReceipt["steps"][number]["stage"], sequence: number, tx: string) =>
  ({ ...anchor, stage, sequence, transaction: tx.repeat(64), immutable: true as const });
const write = { ...step("currency-commit", 4, "a"), previousCurrency: "c".repeat(64), retainedCurrency: "d".repeat(64), previousRank: 3, retainedRank: 4 };
const ack = step("acknowledgement", 5, "b");
const base = { anchor, provenance: "independent-immutable-order-capture", steps: [write, ack] } as const;

test("currency is advanced durably before acknowledgement of the exact event", () => {
  assert.equal(judgeTerminalOrder(base, anchor, "currency-before-ack"), "pass");
  assert.equal(judgeTerminalOrder({ ...base, steps: [ack, { ...write, retainedRank: 2 }] }, anchor, "currency-before-ack"), "fail");
  assert.equal(judgeTerminalOrder({ ...base, steps: [ack, { ...write, sequence: 6 }] }, anchor, "currency-before-ack"), "fail");
  assert.equal(judgeTerminalOrder({ ...base, steps: [ack] }, anchor, "currency-before-ack"), "not-run");
  assert.equal(judgeTerminalOrder({ ...base, steps: [ack, { ...write, eventAlias: "other" }] }, anchor, "currency-before-ack"), "not-run");
});

test("conveyed disposition belongs to this revocation and has an earlier or atomic commit", () => {
  const revoke = step("revocation-commit", 8, "b");
  const disp = step("disposition-commit", 7, "a");
  const judge = (...steps: TerminalOrderReceipt["steps"]) => judgeTerminalOrder({ ...base, steps }, anchor, "disposition-before-revocation");
  assert.equal(judge(disp, revoke), "pass");
  assert.equal(judge(step("disposition-commit", 8, "b"), revoke), "pass");
  assert.equal(judge({ ...disp, sequence: 9 }, revoke), "fail");
  assert.equal(judge({ ...disp, requestAlias: "other" }, revoke), "not-run");
  assert.equal(judge({ ...disp, disposition: "retain" }, revoke), "fail");
});

test("fixture-only wall time cannot make an incoherent commit position observed", () => {
  const disposition = step("disposition-commit", 7, "a");
  const revocation = step("revocation-commit", 8, "b");
  const judge = (...steps: TerminalOrderReceipt["steps"]) => {
    const fixturePacket = {
      ...base,
      fixtureOnly: true,
      // These inert UTC clock bands overlap, and are not an order oracle.
      timestampFixture: [
        { stage: "disposition-commit", at: "2031-01-01T00:00:00.010Z", uncertaintyMs: 25 },
        { stage: "revocation-commit", at: "2031-01-01T00:00:00.012Z", uncertaintyMs: 25 },
      ],
      steps,
    };
    return judgeTerminalOrder(fixturePacket, anchor, "disposition-before-revocation");
  };

  assert.equal(judge(disposition, revocation), "pass");
  assert.equal(judge({ ...disposition, sequence: revocation.sequence, transaction: revocation.transaction }, revocation), "pass");
  assert.equal(judge({ ...disposition, transaction: revocation.transaction }, revocation), "not-run");
  assert.equal(judge({ ...disposition, sequence: revocation.sequence }, revocation), "not-run");
  assert.equal(judge({ ...disposition, sequence: 9 }, revocation), "fail");
  assert.equal(judge(disposition), "not-run");
});

test("fixture-only rows with blank lineage are not attributable", () => {
  for (const field of ["build", "log", "eventAlias", "requestAlias"] as const) {
    const incomplete = { ...anchor, [field]: " " };
    const fixturePacket = {
      ...base,
      fixtureOnly: true,
      anchor: incomplete,
      steps: base.steps.map((row) => ({ ...row, [field]: " " })),
    };
    assert.equal(judgeTerminalOrder(fixturePacket, incomplete, "currency-before-ack"), "not-run", field);
  }
});
