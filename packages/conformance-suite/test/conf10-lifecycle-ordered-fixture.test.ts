// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { terminalGrantDigest, type TerminalOrderAnchor } from "../src/harness/terminal-order-receipt.ts";
import {
  inspectSyntheticClock, inspectSyntheticRecovery, inspectSyntheticTerminal,
  type ClockFixture, type RecoveryFixture, type TerminalFixture,
} from "./fixtures/conf10-lifecycle-ordered-receipts.ts";

const revision = "fixture-release-m";
const fakeClock = { release: revision, clock: "fictional-clock", capture: "fixture-observation" };
const observedClock = { declared: { ...fakeClock, kind: "movable" },
  earlier: { ...fakeClock, observer: "fixture-time-sampler", sequence: 1, instant: 120 },
  later: { ...fakeClock, observer: "fixture-time-sampler", sequence: 2, instant: 118 } } as const satisfies ClockFixture;

test("clock fixture separates a bound backward observation from silence or unsupported", () => {
  assert.equal(inspectSyntheticClock(observedClock), "fixture-observed");
  assert.equal(inspectSyntheticClock({ declared: observedClock.declared }), "missing");
  assert.equal(inspectSyntheticClock({ declared: { ...observedClock.declared, kind: "unsupported" } }), "unsupported-fixture");
  assert.equal(inspectSyntheticClock({ ...observedClock, later: { ...observedClock.later, release: "other" } }), "missing");
  assert.equal(inspectSyntheticClock({ ...observedClock, later: { ...observedClock.later, instant: 121 } }), "fixture-contradiction");
});

const anchor = { build: revision, log: "fixture-log", grantDigest: terminalGrantDigest("explicitly fictional"),
  eventAlias: "fixture-event", requestAlias: "fixture-request", operation: "owner-erasure" } as const satisfies TerminalOrderAnchor;
const currency = {
  ...anchor, stage: "currency-commit", witness: "fixture-commit-observer", durable: true, sequence: 2, immutable: true,
  transaction: "a".repeat(64), previousCurrency: "c".repeat(64), retainedCurrency: "d".repeat(64),
  previousRank: 1, retainedRank: 2,
} as const;
const acknowledgement = { ...anchor, stage: "acknowledgement", witness: "fixture-return-observer", durable: true,
  sequence: 3, immutable: true, transaction: "b".repeat(64) } as const;
const erasure = { anchor, witnessed: [currency, acknowledgement] } as const satisfies TerminalFixture;

test("pending currency and a late currency observation do not earn acknowledgement credit", () => {
  assert.equal(inspectSyntheticTerminal(erasure, anchor, "currency-before-ack"), "fixture-observed");
  assert.equal(inspectSyntheticTerminal({ ...erasure, witnessed: [{ ...currency, durable: false }, acknowledgement] },
    anchor, "currency-before-ack"), "missing");
  assert.equal(inspectSyntheticTerminal({ ...erasure, witnessed: [{ ...currency, sequence: 4 }, acknowledgement] },
    anchor, "currency-before-ack"), "fixture-contradiction");
  assert.equal(inspectSyntheticTerminal({ ...erasure, witnessed: [currency, { ...acknowledgement, witness: "fixture-commit-observer" }] },
    anchor, "currency-before-ack"), "missing");
});

test("an earlier or atomic durable disposition can match revocation, but pending and unrelated inputs cannot", () => {
  const revokeAnchor = { ...anchor, operation: "client-revocation", disposition: "retain" } as const;
  const disposition = { ...revokeAnchor, stage: "disposition-commit", witness: "fixture-commit-observer",
    durable: true, immutable: true, sequence: 5, transaction: "e".repeat(64) } as const;
  const revocation = { ...revokeAnchor, stage: "revocation-commit", witness: "fixture-commit-observer",
    durable: true, immutable: true, sequence: 6, transaction: "f".repeat(64) } as const;
  const observe = (witnessed: TerminalFixture["witnessed"]) =>
    inspectSyntheticTerminal({ anchor: revokeAnchor, witnessed }, revokeAnchor, "disposition-before-revocation");
  assert.equal(observe([disposition, revocation]), "fixture-observed");
  assert.equal(observe([disposition, { ...revocation, sequence: 5, transaction: "e".repeat(64) }]), "fixture-observed");
  assert.equal(observe([{ ...disposition, durable: false }, revocation]), "missing");
  assert.equal(observe([{ ...disposition, eventAlias: "other" }, revocation]), "missing");
  assert.equal(observe([{ ...disposition, sequence: 7 }, revocation]), "fixture-contradiction");
});

const before = { release: revision, fixture: "store-a", event: "fixture-event", sequence: 3,
  observation: "first", witness: "fixture-original-read" as const, storedDigest: "a".repeat(64) };
const recovery = { before, after: { ...before, sequence: 5, observation: "second", witness: "fixture-reopened-read" } } as const satisfies RecoveryFixture;
test("a reopened synthetic snapshot must independently recover the original exact record and bytes", () => {
  assert.equal(inspectSyntheticRecovery(recovery), "fixture-observed");
  assert.equal(inspectSyntheticRecovery({ before }), "missing");
  assert.equal(inspectSyntheticRecovery({ ...recovery, after: { ...recovery.after, observation: "first" } }), "missing");
  assert.equal(inspectSyntheticRecovery({ ...recovery, after: { ...recovery.after, fixture: "different" } }), "missing");
  assert.equal(inspectSyntheticRecovery({ ...recovery, after: { ...recovery.after, storedDigest: "c".repeat(64) } }),
    "fixture-contradiction");
});
