// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Test-fixture transport only. No clock, durable storage, issuer, product, packet exporter,
// or passive judge is called. Sequence, digest, and family facts are preserved for a later judge.
const schema = "pdpp-lifecycle-file-fixture/v1";
const domain = "bounded-fictional-ticks";
const stages = ["currency-commit", "outward-ack", "reopened-result", "disposition-conveyed", "family-revocation"] as const;
type Stage = (typeof stages)[number];

export interface LifecycleFileFixtureSubject {
  readonly release_sha256: string;
  readonly capture_alias: string;
  readonly family_alias: string;
  readonly log_alias: string;
  readonly clock_alias: string;
  readonly scope_sha256: string;
}

const pins = ["release_sha256", "capture_alias", "family_alias", "log_alias", "clock_alias", "scope_sha256"] as const;
const clockMembers = [...pins, "domain", "start_tick", "end_tick", "uncertainty_ticks"];
const baseMembers = [...pins, "stage", "state"];
const observationMembers = [
  ...baseMembers, "receipt_alias", "source_alias", "transaction_sha256", "sequence", "tick", "value_sha256", "after_receipt",
];

interface BoundedFixtureClock {
  readonly domain: typeof domain;
  readonly start_tick: number;
  readonly end_tick: number;
  readonly uncertainty_ticks: number;
}

interface RecordedFixtureStage {
  readonly stage: Stage;
  readonly state: "recorded-fixture";
  readonly receipt_alias: string;
  readonly source_alias: string;
  readonly transaction_sha256: string;
  readonly sequence: number;
  readonly tick: number;
  readonly value_sha256: string;
  readonly after_receipt: string | null;
}

type PendingState = "explicitly-unperformed" | "unsupported" | "absent";
type FixtureStage = RecordedFixtureStage | { readonly stage: Stage; readonly state: PendingState };
type FixtureJoin = "bound" | "upstream-missing" | "downstream-missing";
type MissingCode =
  | "invalid-expected-subject" | "malformed-fixture-file" | "clock-unbounded" | "invalid-stage-file"
  | "repeated-stage-or-receipt" | "receipt-lineage-unbound";

export type LifecycleFileFixture = {
  readonly status: "normalized-fixture";
  readonly subject: LifecycleFileFixtureSubject;
  readonly clock: BoundedFixtureClock;
  readonly stages: readonly FixtureStage[];
  readonly joins: Readonly<{ ack: FixtureJoin; reopen: FixtureJoin; revocation: FixtureJoin }>;
} | { readonly status: "missing"; readonly code: MissingCode }
  | { readonly status: "stale"; readonly code: "clock-binding-stale" | "stage-binding-stale" };

const atom = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(value);
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
const ordinal = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const named = (value: unknown): value is Stage => typeof value === "string" && stages.some((stage) => stage === value);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const shape = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const sameBinding = (value: Record<string, unknown>, expected: LifecycleFileFixtureSubject) =>
  pins.every((pin) => value[pin] === expected[pin]);
const miss = (code: MissingCode): LifecycleFileFixture => Object.freeze({ status: "missing", code });
const stale = (code: "clock-binding-stale" | "stage-binding-stale"): LifecycleFileFixture =>
  Object.freeze({ status: "stale", code });

function readClock(row: Record<string, unknown>): BoundedFixtureClock | null {
  if (row.domain !== domain || !ordinal(row.start_tick) || !ordinal(row.end_tick) ||
    !ordinal(row.uncertainty_ticks) || row.end_tick < row.start_tick || row.end_tick - row.start_tick > 60_000 ||
    row.uncertainty_ticks > row.end_tick - row.start_tick) return null;
  return Object.freeze({
    domain,
    start_tick: row.start_tick,
    end_tick: row.end_tick,
    uncertainty_ticks: row.uncertainty_ticks,
  });
}

function readStage(row: Record<string, unknown>, clock: BoundedFixtureClock): FixtureStage | null {
  const stage = row.stage;
  if (!named(stage)) return null;
  if (row.state === "explicitly-unperformed" || row.state === "unsupported") {
    return shape(row, baseMembers) ? Object.freeze({ stage, state: row.state }) : null;
  }
  if (
    row.state !== "recorded-fixture" || !shape(row, observationMembers) ||
    !atom(row.receipt_alias) || !atom(row.source_alias) || !digest(row.transaction_sha256) ||
    !ordinal(row.sequence) || !ordinal(row.tick) || row.tick < clock.start_tick || row.tick > clock.end_tick ||
    !digest(row.value_sha256) || !(row.after_receipt === null || atom(row.after_receipt))
  ) return null;
  const initial = stage === "currency-commit" || stage === "disposition-conveyed";
  if ((row.after_receipt === null) !== initial) return null;
  return Object.freeze({
    stage,
    state: "recorded-fixture",
    receipt_alias: row.receipt_alias,
    source_alias: row.source_alias,
    transaction_sha256: row.transaction_sha256,
    sequence: row.sequence,
    tick: row.tick,
    value_sha256: row.value_sha256,
    after_receipt: row.after_receipt,
  });
}

export function readLifecycleReceiptFixture(
  approvedFileText: string,
  expected: LifecycleFileFixtureSubject,
): LifecycleFileFixture {
  if (
    !digest(expected?.release_sha256) || !atom(expected.capture_alias) || !atom(expected.family_alias) ||
    !atom(expected.log_alias) || !atom(expected.clock_alias) || !digest(expected.scope_sha256)
  ) return miss("invalid-expected-subject");
  if (typeof approvedFileText !== "string" || approvedFileText.length > 16_384) return miss("malformed-fixture-file");
  let packet: unknown;
  try {
    packet = JSON.parse(approvedFileText) as unknown;
  } catch {
    return miss("malformed-fixture-file");
  }
  if (
    !record(packet) || !shape(packet, ["schema", "clock", "stages"]) || packet.schema !== schema ||
    !Array.isArray(packet.stages) || packet.stages.length > stages.length ||
    JSON.stringify(packet) !== approvedFileText.replace(/\s/gu, "")
  ) return miss("malformed-fixture-file");
  if (!record(packet.clock) || !shape(packet.clock, clockMembers)) return miss("clock-unbounded");
  if (!sameBinding(packet.clock, expected)) return stale("clock-binding-stale");
  const clock = readClock(packet.clock);
  if (clock === null) return miss("clock-unbounded");

  const byStage = new Map<Stage, FixtureStage>();
  const receipts = new Set<string>();
  for (const value of packet.stages) {
    if (!record(value)) return miss("invalid-stage-file");
    if (!sameBinding(value, expected)) return stale("stage-binding-stale");
    const step = readStage(value, clock);
    if (step === null) return miss("invalid-stage-file");
    if (byStage.has(step.stage)) return miss("repeated-stage-or-receipt");
    if (step.state === "recorded-fixture") {
      if (receipts.has(step.receipt_alias)) return miss("repeated-stage-or-receipt");
      receipts.add(step.receipt_alias);
    }
    byStage.set(step.stage, step);
  }

  function join(up: Stage, down: Stage): FixtureJoin | null {
    const before = byStage.get(up);
    const after = byStage.get(down);
    if (after?.state !== "recorded-fixture") return "downstream-missing";
    if (before?.state !== "recorded-fixture") return "upstream-missing";
    return after.after_receipt === before.receipt_alias ? "bound" : null;
  }
  const ack = join("currency-commit", "outward-ack");
  const reopen = join("outward-ack", "reopened-result");
  const revocation = join("disposition-conveyed", "family-revocation");
  if (ack === null || reopen === null || revocation === null) return miss("receipt-lineage-unbound");
  const subject: LifecycleFileFixtureSubject = Object.freeze({
    release_sha256: expected.release_sha256,
    capture_alias: expected.capture_alias,
    family_alias: expected.family_alias,
    log_alias: expected.log_alias,
    clock_alias: expected.clock_alias,
    scope_sha256: expected.scope_sha256,
  });
  const output = stages.map((stage): FixtureStage => byStage.get(stage) ?? Object.freeze({ stage, state: "absent" }));
  // A bound reference is not a durable commit assertion. Keep ordinals and values unchanged
  // even when they would disagree under an independently supplied lifecycle judge.
  return Object.freeze({
    status: "normalized-fixture",
    subject,
    clock,
    stages: Object.freeze(output),
    joins: Object.freeze({ ack, reopen, revocation }),
  });
}
