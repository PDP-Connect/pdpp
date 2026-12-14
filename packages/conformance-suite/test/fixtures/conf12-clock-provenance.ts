// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { inspectSyntheticClock } from "./conf10-lifecycle-ordered-receipts.ts";

interface FixtureRun {
  readonly record: string;
  readonly release: string;
  readonly logicalScope: string;
  readonly run: string;
  readonly capture: string;
}
export interface FixtureClockAnchor {
  readonly domain: "wall" | "monotonic";
  readonly clock: string;
  readonly source: string;
}
export interface FixtureClockReading extends FixtureClockAnchor {
  readonly scope: FixtureRun;
  readonly marker: string;
  readonly sequence: number;
  readonly tick: number;
  readonly uncertainty: number;
}
interface FixtureCalibration {
  readonly scope: FixtureRun;
  readonly wall: FixtureClockAnchor;
  readonly monotonic: FixtureClockAnchor;
  readonly before: string;
  readonly after: string;
}
interface Readings {
  readonly before: FixtureClockReading;
  readonly after: FixtureClockReading;
}
type CalibrationObservation =
  | { readonly status: "fixture-observed" | "fixture-contradiction" }
  | { readonly status: "not-run"; readonly reason:
    "fixture-provenance-unbound" | "clock-bounds-overlap" | "monotonic-order-unproved" };

const alias = (s: string) => /^fixture-[a-z0-9-]{1,80}$/u.test(s);
const hex = (s: string) => /^[0-9a-f]{64}$/u.test(s);
const sameRun = (a: FixtureRun, b: FixtureRun) =>
  a.record === b.record && a.release === b.release && a.logicalScope === b.logicalScope &&
  a.run === b.run && a.capture === b.capture;
const integer = (n: number) => Number.isSafeInteger(n) && n >= 0;
const lower = (reading: FixtureClockReading) => reading.tick - reading.uncertainty;
const upper = (reading: FixtureClockReading) => reading.tick + reading.uncertainty;

function bound(
  expected: FixtureCalibration, anchor: FixtureClockAnchor, pair: Readings | undefined,
): pair is Readings {
  return !!pair && ([expected.before, expected.after] as const).every((marker, i) => {
    const reading = i === 0 ? pair.before : pair.after;
    return sameRun(reading.scope, expected.scope) &&
      reading.domain === anchor.domain && reading.clock === anchor.clock && reading.source === anchor.source &&
      reading.marker === marker && integer(reading.sequence) && integer(reading.tick) &&
      integer(reading.uncertainty) && lower(reading) >= 0 && upper(reading) <= 10_000;
  }) && pair.before.sequence < pair.after.sequence;
}

/** 7.14-1 fixture calibration only. Clock-domain values never order each other; only the marker pair joins them. */
export function compareClockCalibrationFixture(
  expected: FixtureCalibration,
  packet: { readonly wall?: Readings; readonly monotonic?: Readings },
): CalibrationObservation {
  const { scope, wall, monotonic } = expected;
  if (scope.record !== "7.14-1" || !hex(scope.release) || !hex(scope.logicalScope) ||
      ![scope.run, scope.capture, wall.clock, wall.source, monotonic.clock, monotonic.source,
        expected.before, expected.after].every(alias) ||
      expected.before === expected.after || wall.domain !== "wall" || monotonic.domain !== "monotonic" ||
      wall.source === monotonic.source || wall.clock === monotonic.clock ||
      !bound(expected, wall, packet.wall) || !bound(expected, monotonic, packet.monotonic)) {
    return { status: "not-run", reason: "fixture-provenance-unbound" };
  }
  if (upper(packet.monotonic.before) >= lower(packet.monotonic.after)) {
    return { status: "not-run", reason: "monotonic-order-unproved" };
  }
  const earlier = packet.wall.before;
  const later = packet.wall.after;
  if (upper(later) >= lower(earlier) && upper(earlier) >= lower(later)) {
    return { status: "not-run", reason: "clock-bounds-overlap" };
  }

  // The landed point observer is consulted only after two independently attributed bands are comparable.
  const context = { release: scope.release, clock: wall.clock, capture: scope.capture };
  const observation = inspectSyntheticClock({
    declared: { ...context, kind: "movable" },
    earlier: { ...context, observer: "fixture-time-sampler", sequence: earlier.sequence, instant: earlier.tick },
    later: { ...context, observer: "fixture-time-sampler", sequence: later.sequence, instant: later.tick },
  });
  return observation === "fixture-observed" || observation === "fixture-contradiction"
    ? { status: observation }
    : { status: "not-run", reason: "fixture-provenance-unbound" };
}
