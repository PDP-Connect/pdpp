// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { judgeFrozenRoutes, judgeReferringRead, reviewResourceReadProvenance, type ReferringReadReceipt, type ResourceReadProvenance } from "../src/harness/resource-read-provenance.ts";

const key = { build: "pinned-build", role: "client", route: "sync", scopeDigest: "a".repeat(64), recordDigest: "b".repeat(64), snapshotDigest: "c".repeat(64) } as const;
const projectionRecords = [0, 1].map((index) => {
  const identity = { id: `synthetic-referrer-${index}`, instance_id: "synthetic-instance", stream: "referrers" };
  const expected = { ...identity,
    data: { label: `retained ${index}`, target: { source_id: "synthetic-source", stream: "targets", redacted: true } } };
  const recordDigest = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  return { recordDigest, referenceField: "target", expected, served: { ...expected, additional_envelope_member: true } };
});
const redacted = projectionRecords.map(({ recordDigest }) => recordDigest);
type Projection = NonNullable<ReferringReadReceipt["observed"]["projection"]>;
const projection: Projection = { provenance: "independent-expected-reference-projection", observationAlias: "seeded-projection",
  complete: true, records: projectionRecords };
const ref = {
  observed: { provenance: "independently-observed-redaction", key, sessionAlias: "fixture-session", observationAlias: "served-witness", complete: true, deletedPreviouslyVisibleTarget: true, servedRedactedRecords: redacted, projection },
  retained: { provenance: "independent-retained-set", key, sessionAlias: "fixture-session", observationAlias: "independent-retained-witness", complete: true, records: [...redacted].reverse() },
} as const;
const allConstraints = { stream: "a".repeat(64), instances: "b".repeat(64), fields: "c".repeat(64), requiredFields: "d".repeat(64),
  sortField: null, timeConstraint: null, resources: null } as const;
const sample = {
  request: { provenance: "independent-frozen-grant", key, grantDigest: "f".repeat(64), frozen: allConstraints },
  result: { provenance: "independent-routed-read", key, grantDigest: "f".repeat(64), applied: allConstraints },
} as const;
const inventory = { release: key.build, provenance: "release-approved-route-inventory", complete: true, supportedRoutes: ["sync"], samples: [sample] } as const satisfies ResourceReadProvenance["grants"];

test("the independent referring set is compared only for matching role, release, session and snapshot", () => {
  assert.equal(judgeReferringRead(ref).outcome, "pass");
  assert.equal(judgeReferringRead({ ...ref, retained: { ...ref.retained, records: [] } }).outcome, "fail");
  assert.equal(judgeReferringRead({ ...ref, retained: { ...ref.retained, key: { ...key, snapshotDigest: "f".repeat(64) } } }).outcome, "not-run");
  assert.equal(judgeReferringRead({ observed: ref.observed }).outcome, "not-run");
});

test("4.11-7 requires a preserved in-place redaction on the exact covered projection", () => {
  const { projection: _prior, ...observed } = ref.observed;
  const withProjection = (next: Projection | undefined) =>
    reviewResourceReadProvenance({ reference: { ...ref, observed: next ? { ...observed, projection: next } : observed } })["4.11-7"].outcome;
  const [first, second] = projectionRecords;
  assert.ok(first && second);
  assert.equal(withProjection(projection), "pass");
  assert.equal(withProjection(undefined), "not-run");
  assert.equal(withProjection({ ...projection, observationAlias: ref.observed.observationAlias }), "not-run");
  assert.equal(withProjection({ ...projection, complete: false }), "not-run");
  assert.equal(withProjection({ ...projection, records: [first] }), "not-run");
  assert.equal(withProjection({ ...projection, records: [{ ...first, recordDigest: "f".repeat(64) }, second] }), "not-run");
  const detached = { ...first.expected, id: "unrelated-referrer" };
  assert.equal(withProjection({ ...projection, records: [{ ...first, expected: detached, served: detached }, second] }), "not-run");

  for (const data of [
    { label: first.expected.data.label },
    { ...first.expected.data, target: { ...first.expected.data.target, record_id: "synthetic-target" } },
    { ...first.expected.data, label: "changed covered value" },
  ]) {
    const changed: Projection["records"][number] = { ...first, served: { ...first.served, data } };
    assert.equal(withProjection({ ...projection, records: [changed, second] }), "not-run");
  }
  const invalid = { ...first, expected: { ...first.expected, data: { ...first.expected.data,
    target: { ...first.expected.data.target, instance_id: "synthetic-target-instance" } } } };
  assert.equal(withProjection({ ...projection, records: [{ ...invalid, served: invalid.expected }, second] }), "not-run");
});

test("unstated routes and mixed releases stay unresolved; a deciding constraint mismatch fails", () => {
  assert.equal(judgeFrozenRoutes(inventory).outcome, "pass");
  assert.equal(judgeFrozenRoutes({ ...inventory, supportedRoutes: ["sync", "detail"] }).outcome, "not-run");
  assert.equal(judgeFrozenRoutes({ ...inventory, samples: [{ ...sample, result: { ...sample.result, key: { ...key, build: "old" } } }] }).outcome, "not-run");
  const { sortField: _omitted, ...incomplete } = allConstraints;
  assert.equal(judgeFrozenRoutes({ ...inventory, samples: [{ ...sample, result: { ...sample.result, applied: incomplete } }] }).outcome, "not-run");
  assert.equal(judgeFrozenRoutes({ ...inventory, samples: [{ ...sample, result: { ...sample.result, applied: { ...allConstraints, sortField: "a".repeat(64) } } }] }).outcome, "fail");
});

test("reply-only evidence and a replayed observation cannot close 4.11-7 or RS-2a", () => {
  const none = reviewResourceReadProvenance(undefined);
  assert.equal(none["4.11-7"].outcome, "not-run");
  assert.equal(none["RS-2a"].outcome, "not-run");
  const sameObservation = { ...ref, retained: { ...ref.retained, observationAlias: ref.observed.observationAlias } };
  assert.equal(reviewResourceReadProvenance({ reference: sameObservation, grants: inventory })["4.11-7"].outcome, "not-run");
  const crossed = { ...inventory, samples: [{ ...sample, result: { ...sample.result, key: { ...key, scopeDigest: "1".repeat(64) } } }] };
  assert.equal(reviewResourceReadProvenance({ reference: ref, grants: crossed })["RS-2a"].outcome, "not-run");
  const exact = reviewResourceReadProvenance({ reference: ref, grants: inventory });
  assert.equal(exact["4.11-7"].outcome, "pass");
  assert.equal(exact["RS-2a"].outcome, "pass");
});

test("RS-2a requires a consistent frozen context for the same grant and stream across routes", () => {
  const detailKey = { ...key, route: "detail" };
  const detail = {
    request: { ...sample.request, key: detailKey },
    result: { ...sample.result, key: detailKey },
  };
  const both = { ...inventory, supportedRoutes: ["sync", "detail"], samples: [sample, detail] };
  assert.equal(judgeFrozenRoutes(both).outcome, "pass");

  const different = { ...allConstraints, requiredFields: "1".repeat(64) };
  const inconsistent = {
    request: { ...detail.request, frozen: different },
    result: { ...detail.result, applied: different },
  };
  assert.equal(judgeFrozenRoutes({ ...both, samples: [sample, inconsistent] }).outcome, "not-run");

  const grantDigest = "2".repeat(64);
  const anotherGrant = {
    request: { ...inconsistent.request, grantDigest },
    result: { ...inconsistent.result, grantDigest },
  };
  assert.equal(judgeFrozenRoutes({ ...both, samples: [sample, anotherGrant] }).outcome, "pass");

  const differentStream = { ...different, stream: "3".repeat(64) };
  const anotherStream = {
    request: { ...detail.request, frozen: differentStream },
    result: { ...detail.result, applied: differentStream },
  };
  assert.equal(judgeFrozenRoutes({ ...both, samples: [sample, anotherStream] }).outcome, "pass");
});
