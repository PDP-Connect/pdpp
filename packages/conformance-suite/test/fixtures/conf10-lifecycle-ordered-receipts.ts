// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import {
  judgeTerminalOrder, type TerminalOrderAnchor, type TerminalOrderReceipt,
} from "../../src/harness/terminal-order-receipt.ts";

// In-memory fixture observations only. There are no operating-system, product or effect controls here.
type Observation = "fixture-observed" | "fixture-contradiction" | "unsupported-fixture" | "missing";
type ClockAnchor = { readonly release: string; readonly clock: string; readonly capture: string };
type FakeSample = ClockAnchor & {
  readonly observer: "fixture-time-sampler";
  readonly sequence: number;
  readonly instant: number;
};

export interface ClockFixture {
  readonly declared?: ClockAnchor & { readonly kind: "movable" | "unsupported" };
  readonly earlier?: FakeSample;
  readonly later?: FakeSample;
}

function sameClock(a: ClockAnchor, b: ClockAnchor): boolean {
  return a.release.length > 0 && a.release === b.release &&
    a.clock.length > 0 && a.clock === b.clock && a.capture.length > 0 && a.capture === b.capture;
}

export function inspectSyntheticClock({ declared, earlier, later }: ClockFixture): Observation {
  if (!declared || !sameClock(declared, declared)) {
    return "missing";
  }
  if (declared.kind === "unsupported") {
    return earlier || later ? "missing" : "unsupported-fixture";
  }
  if (!earlier || !later || !sameClock(declared, earlier) || !sameClock(declared, later) ||
      earlier.observer !== "fixture-time-sampler" || later.observer !== "fixture-time-sampler" ||
      ![earlier.sequence, later.sequence, earlier.instant, later.instant].every(Number.isSafeInteger) ||
      earlier.sequence < 0 || later.sequence <= earlier.sequence) {
    return "missing";
  }
  return later.instant < earlier.instant ? "fixture-observed" : "fixture-contradiction";
}

type WitnessedStep = TerminalOrderReceipt["steps"][number] & {
  readonly witness: "fixture-commit-observer" | "fixture-return-observer";
  readonly durable: boolean;
};

export interface TerminalFixture {
  readonly anchor: TerminalOrderAnchor;
  readonly witnessed: readonly WitnessedStep[];
}

function matches(a: TerminalOrderAnchor, b: TerminalOrderAnchor): boolean {
  return a.build.length > 0 && a.build === b.build && a.log.length > 0 && a.log === b.log &&
    a.grantDigest === b.grantDigest && a.eventAlias.length > 0 && a.eventAlias === b.eventAlias &&
    a.requestAlias.length > 0 && a.requestAlias === b.requestAlias && a.operation === b.operation;
}

export function inspectSyntheticTerminal(
  fixture: TerminalFixture,
  expected: TerminalOrderAnchor,
  selected: "currency-before-ack" | "disposition-before-revocation"
): Observation {
  if (!matches(fixture.anchor, expected)) {
    return "missing";
  }
  const stages = selected === "currency-before-ack"
    ? ["currency-commit", "acknowledgement"]
    : ["disposition-commit", "revocation-commit"];
  const steps = fixture.witnessed.filter((step) => stages.includes(step.stage) && matches(step, expected));
  if (steps.length !== stages.length || stages.some((stage) => steps.filter((step) => step.stage === stage).length !== 1) ||
      steps.some((step) => !step.durable || step.witness !==
        (step.stage === "acknowledgement" ? "fixture-return-observer" : "fixture-commit-observer"))) {
    return "missing";
  }
  const result = judgeTerminalOrder({
    anchor: fixture.anchor, provenance: "independent-immutable-order-capture", steps,
  }, expected, selected);
  return result === "pass" ? "fixture-observed" : result === "fail" ? "fixture-contradiction" : "missing";
}

type RecoveryRead = {
  readonly release: string;
  readonly fixture: string;
  readonly event: string;
  readonly sequence: number;
  readonly observation: string;
  readonly storedDigest: string;
};

export interface RecoveryFixture {
  readonly before?: RecoveryRead & { readonly witness: "fixture-original-read" };
  readonly after?: RecoveryRead & { readonly witness: "fixture-reopened-read" };
}

export function inspectSyntheticRecovery({ before, after }: RecoveryFixture): Observation {
  if (!before || !after || before.witness !== "fixture-original-read" || after.witness !== "fixture-reopened-read" ||
      !before.release || before.release !== after.release || !before.fixture || before.fixture !== after.fixture ||
      !before.event || before.event !== after.event || !before.observation || !after.observation ||
      before.observation === after.observation || !Number.isSafeInteger(before.sequence) ||
      !Number.isSafeInteger(after.sequence) || before.sequence < 0 || before.sequence >= after.sequence ||
      ![before.storedDigest, after.storedDigest].every((digest) => /^[0-9a-f]{64}$/u.test(digest))) {
    return "missing";
  }
  return before.storedDigest === after.storedDigest ? "fixture-observed" : "fixture-contradiction";
}
