// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";

function obj(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * Compare independently seeded visible rows against one already captured read.
 * Core permits unknown envelope members, not arbitrary changes to granted data.
 */
export function adjudicateRetainedProjection(
  seeded: readonly unknown[],
  observed: unknown
): "matched" | "mismatch" | "fixture-incomplete" {
  const expected = seeded.map(obj);
  if (expected.length === 0 || expected.some((row) =>
    !row || typeof row.id !== "string" || row.id.length === 0 ||
    typeof row.instance_id !== "string" || row.instance_id.length === 0 ||
    !obj(row.data) || (row.stream !== undefined && typeof row.stream !== "string")
  )) return "fixture-incomplete";
  if (!Array.isArray(observed) || observed.length !== expected.length) return "mismatch";
  const remaining = observed.map(obj);
  for (const want of expected) {
    if (!want) return "fixture-incomplete";
    const candidates = remaining.filter((got) => got && got.id === want.id &&
      got.instance_id === want.instance_id && (want.stream === undefined || got.stream === want.stream));
    const [got] = candidates;
    if (candidates.length !== 1 || !got ||
        !Object.entries(want).every(([key, value]) => Object.hasOwn(got, key) && isDeepStrictEqual(got[key], value))) {
      return "mismatch";
    }
    remaining.splice(remaining.indexOf(got), 1);
  }
  return "matched";
}
