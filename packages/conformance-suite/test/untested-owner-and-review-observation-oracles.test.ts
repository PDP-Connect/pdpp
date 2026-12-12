// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Test-only witness contracts. No product requests are made. These reduce the
// observations a measured case would have to bind, not coverage for a deployment.

import assert from "node:assert/strict";
import { test } from "node:test";

type Verdict = "pass" | "fail" | "not-applicable" | "not-run";
type ListObservation = { status: number; code?: string; ids?: readonly string[] };
const sameIds = (a: readonly string[], b: readonly string[]) => {
  const right = [...b].sort();
  return a.length === right.length && [...a].sort().every((value, i) => value === right[i]);
};
const unsupported = (reply: ListObservation, codes: readonly string[] = ["invalid_request"]) =>
  reply.status === 400 && reply.code !== undefined && codes.includes(reply.code);
const observes = (reply: ListObservation, ids: readonly string[]) =>
  reply.status === 200 && reply.ids !== undefined && sameIds(reply.ids, ids);
const isInterrupted = (reply: ListObservation) =>
  reply.status === 0 || reply.status === 408 || reply.status === 429 || reply.status >= 500;

interface SeededOwnerRow { id: string; category: string; ordinal: number }
function judgeOptionalOwnerFilters(
  seed: readonly SeededOwnerRow[],
  baseline: ListObservation,
  exact: ListObservation,
  range: ListObservation,
  category: string,
  bounds: readonly [number, number]
): Verdict {
  const all = seed.map((r) => r.id);
  const eq = seed.filter((r) => r.category === category).map((r) => r.id);
  const inclusiveExclusive = seed.filter((r) => r.ordinal >= bounds[0] && r.ordinal < bounds[1]).map((r) => r.id);
  if (new Set(all).size !== all.length || !observes(baseline, all) ||
      eq.length === 0 || eq.length === all.length ||
      inclusiveExclusive.length === 0 || inclusiveExclusive.length === all.length) return "not-run";
  if ([exact, range].some(({ status }) => status >= 500)) return "fail";
  if ([exact, range].some(isInterrupted)) return "not-run";
  const a = unsupported(exact), b = unsupported(range);
  if ((!a && !observes(exact, eq)) || (!b && !observes(range, inclusiveExclusive))) return "fail";
  return a && b ? "not-applicable" : a || b ? "not-run" : "pass";
}

type ExpandedReply = ListObservation & {
  children?: readonly { childId: string; instance: string }[];
};
function judgeOwnerExpansion(
  observed: ExpandedReply,
  expected: readonly { childId: string; instance: string }[],
  requestedLimit: number,
): Verdict {
  if (requestedLimit < 1 || expected.length === 0 || expected.length > requestedLimit ||
      isInterrupted(observed)) return "not-run";
  if (unsupported(observed, ["invalid_expand", "invalid_request"])) return "not-applicable";
  if (observed.status !== 200 || observed.children === undefined) return "fail";
  const key = ({ childId, instance }: typeof expected[number]) => JSON.stringify([childId, instance]);
  return sameIds(observed.children.map(key), expected.map(key)) ? "pass" : "fail";
}

type NarrowingWitness = {
  readonly oldGrantEndedWithDelete: boolean;
  readonly newGrantApproved: boolean;
  readonly oldCopyDeleted: boolean;
  readonly reacquired: "none" | "within-new-grant" | "outside-new-grant" | "unobserved";
};
function judgeNarrowing(witness: NarrowingWitness | undefined): Verdict {
  if (!witness) return "not-run";
  if (!witness.oldGrantEndedWithDelete || !witness.newGrantApproved || !witness.oldCopyDeleted ||
      witness.reacquired === "outside-new-grant") return "fail";
  return witness.reacquired === "unobserved" ? "not-run" : "pass";
}

type ScopeReceipt = { grantId: string; revision: string; fields: readonly string[]; ids: readonly string[] };
function judgeOwnerFilterIndependence(
  owner: ListObservation,
  expectedSubset: readonly string[],
  before: ScopeReceipt | undefined,
  after: ScopeReceipt | undefined,
): Verdict {
  if (!before || !after || before.ids.length === 0 || isInterrupted(owner)) return "not-run";
  if (!unsupported(owner) && !observes(owner, expectedSubset)) return "fail";
  if (before.grantId !== after.grantId || before.revision !== after.revision ||
      !sameIds(before.fields, after.fields) || !sameIds(before.ids, after.ids)) return "fail";
  return "pass";
}

type TemporalReading = {
  stream: string; fieldMeaning: string; lowerBound: string;
  includesLowerBound: boolean; language?: string;
};
function judgeDeclaredTimeMeaning(observed: TemporalReading | undefined): Verdict {
  if (!observed) return "not-run";
  const nanos = observed.lowerBound.match(/\.([0-9]+)/u)?.[1] ?? "";
  const absolute = /(?:Z|[+-][0-9]{2}:[0-9]{2})$/iu.test(observed.lowerBound);
  return observed.stream === "playlists" && observed.fieldMeaning === "creation-time" &&
    absolute && !/[^0]/u.test(nanos.slice(3)) && observed.includesLowerBound &&
    Date.parse(observed.lowerBound) === Date.UTC(2026, 0, 1) ? "pass" : "fail";
}

const seed = [
  { id: "blue-note", category: "blue", ordinal: 10 },
  { id: "green-note", category: "green", ordinal: 15 },
  { id: "last-note", category: "green", ordinal: 20 },
];
const list = (...ids: string[]): ListObservation => ({ status: 200, ids });
const noFilter = { status: 400, code: "invalid_request" };
test("8.12-34: an observed exact and range filter compare to independent seed membership", () => {
  const decide = (a: ListObservation, b: ListObservation) =>
    judgeOptionalOwnerFilters(seed, list("blue-note", "green-note", "last-note"), a, b, "blue", [10, 20]);
  assert.equal(decide(list("blue-note"), list("blue-note", "green-note")), "pass");
  assert.equal(decide(noFilter, noFilter), "not-applicable");
  assert.equal(decide(noFilter, list("blue-note", "green-note")), "not-run");
  assert.equal(decide(list("blue-note", "green-note"), list("blue-note", "green-note")), "fail");
  assert.equal(decide({ status: 503 }, list("blue-note", "green-note")), "fail");
});
test("8.12-35: the observed expansion must carry the expected within-instance children and respect its limit", () => {
  const expected = [{ childId: "note", instance: "owner-connection" }];
  assert.equal(judgeOwnerExpansion({ status: 200, children: expected }, expected, 1), "pass");
  assert.equal(judgeOwnerExpansion({ status: 400, code: "invalid_expand" }, expected, 1), "not-applicable");
  assert.equal(judgeOwnerExpansion({ status: 200, ids: ["parent"] }, expected, 1), "fail");
  assert.equal(judgeOwnerExpansion({ status: 200, children: [...expected, ...expected] }, expected, 1), "fail");
});
test("P3-5: an independently witnessed choice not to reacquire does not fail narrowing", () => {
  const evidence = { oldGrantEndedWithDelete: true, newGrantApproved: true, oldCopyDeleted: true, reacquired: "none" } as const;
  assert.equal(judgeNarrowing(evidence), "pass");
  assert.equal(judgeNarrowing({ ...evidence, oldCopyDeleted: false }), "fail");
  assert.equal(judgeNarrowing({ ...evidence, reacquired: "unobserved" }), "not-run");
});
test("S12-predicate-based-grant-scoping-1: the owner view cannot change the same observed grant or client result", () => {
  const before = { grantId: "ordinary", revision: "r1", fields: ["id", "title"], ids: ["one", "two"] };
  assert.equal(judgeOwnerFilterIndependence(list("one"), ["one"], before, before), "pass");
  assert.equal(judgeOwnerFilterIndependence(noFilter, ["one"], before, before), "pass");
  assert.equal(judgeOwnerFilterIndependence(list("one"), ["one"], before, { ...before, ids: ["one"] }), "fail");
  assert.equal(judgeOwnerFilterIndependence(list("one"), ["one"], before, undefined), "not-run");
});
test("5.R879-2: the independent semantic reading is bound to the stream, direction and exact instant, not phrasing", () => {
  const canonical = { stream: "playlists", fieldMeaning: "creation-time", includesLowerBound: true,
    lowerBound: "2026-01-01T00:00:00Z", language: "en" };
  assert.equal(judgeDeclaredTimeMeaning(canonical), "pass");
  assert.equal(judgeDeclaredTimeMeaning({ ...canonical, language: "es", lowerBound: "2025-12-31T18:00:00-06:00" }), "pass");
  assert.equal(judgeDeclaredTimeMeaning({ ...canonical, fieldMeaning: "raw-field-only" }), "fail");
  assert.equal(judgeDeclaredTimeMeaning({ ...canonical, includesLowerBound: false }), "fail");
  assert.equal(judgeDeclaredTimeMeaning(undefined), "not-run");
});
