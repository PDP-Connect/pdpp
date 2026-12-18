// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareClockCalibrationFixture, type FixtureClockAnchor, type FixtureClockReading,
} from "./fixtures/conf12-clock-provenance.ts";

const scope = {
  record: "7.14-1", release: "a".repeat(64), logicalScope: "b".repeat(64),
  run: "fixture-run", capture: "fixture-isolated-capture",
};
const wall = { domain: "wall", clock: "fixture-wall-clock", source: "fixture-wall-observer" } as const;
const monotonic = {
  domain: "monotonic", clock: "fixture-monotonic-clock", source: "fixture-independent-observer",
} as const;
const expected = { scope, wall, monotonic, before: "fixture-earlier", after: "fixture-later" };
const reading = (
  anchor: FixtureClockAnchor, marker: string, sequence: number, tick: number, uncertainty: number,
): FixtureClockReading => ({ ...anchor, scope, marker, sequence, tick, uncertainty });
const packet = {
  wall: {
    before: reading(wall, expected.before, 17, 40, 2),
    after: reading(wall, expected.after, 20, 31, 2),
  },
  monotonic: {
    before: reading(monotonic, expected.before, 62, 7, 1),
    after: reading(monotonic, expected.after, 64, 16, 1),
  },
};

test("7.14-1 fictional wall rollback is attributable only when the independent monotonic bands advance", () => {
  assert.deepEqual(compareClockCalibrationFixture(expected, packet), { status: "fixture-observed" });
  const contradictory = { ...packet,
    wall: { ...packet.wall, after: { ...packet.wall.after, tick: 49 } },
  };
  assert.deepEqual(compareClockCalibrationFixture(expected, contradictory), { status: "fixture-contradiction" });
  for (const tick of [36, 37]) {
    const overlapping = { ...packet, wall: { ...packet.wall, after: { ...packet.wall.after, tick } } };
    assert.deepEqual(compareClockCalibrationFixture(expected, overlapping),
      { status: "not-run", reason: "clock-bounds-overlap" });
  }
  const unprovedOrder = { ...packet, monotonic: {
    ...packet.monotonic, after: { ...packet.monotonic.after, tick: 9 },
  } };
  assert.deepEqual(compareClockCalibrationFixture(expected, unprovedOrder),
    { status: "not-run", reason: "monotonic-order-unproved" });
});

test("7.14-1 rejects neighboring cases, unsourced clocks, unbounded uncertainty and nonmatching run scope", () => {
  const missing = { status: "not-run", reason: "fixture-provenance-unbound" };
  assert.deepEqual(compareClockCalibrationFixture(expected, { wall: packet.wall }), missing);
  for (const [field, value] of [
    ["record", "7.14-1b"], ["release", "c".repeat(64)], ["logicalScope", "c".repeat(64)],
    ["capture", "fixture-other-capture"], ["run", "fixture-other-run"],
  ] as const) {
    const edited = { ...packet, monotonic: { ...packet.monotonic, after: {
      ...packet.monotonic.after, scope: { ...scope, [field]: value },
    } } };
    assert.deepEqual(compareClockCalibrationFixture(expected, edited), missing, field);
  }
  for (const edit of [
    { clock: "fixture-other-clock" }, { marker: expected.before }, { uncertainty: 20_000 },
    { sequence: packet.monotonic.before.sequence },
  ]) {
    const edited = { ...packet, monotonic: { ...packet.monotonic, after: { ...packet.monotonic.after, ...edit } } };
    assert.deepEqual(compareClockCalibrationFixture(expected, edited), missing);
  }
  const shared = { ...monotonic, source: wall.source };
  const sameWitness = { ...packet, monotonic: {
    before: { ...packet.monotonic.before, source: shared.source },
    after: { ...packet.monotonic.after, source: shared.source },
  } };
  assert.deepEqual(compareClockCalibrationFixture({ ...expected, monotonic: shared }, sameWitness), missing);
});
