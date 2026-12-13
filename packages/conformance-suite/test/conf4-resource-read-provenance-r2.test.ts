// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { judgeFrozenRoutes, judgeReferringRead, reviewResourceReadProvenance, type ResourceReadProvenance } from "../src/harness/resource-read-provenance.ts";

const key = { build: "pinned-build", role: "client", route: "sync", scopeDigest: "a".repeat(64), recordDigest: "b".repeat(64), snapshotDigest: "c".repeat(64) } as const;
const redacted = ["d".repeat(64), "e".repeat(64)];
const ref = {
  observed: { provenance: "independently-observed-redaction", key, sessionAlias: "fixture-session", observationAlias: "served-witness", complete: true, deletedPreviouslyVisibleTarget: true, servedRedactedRecords: redacted },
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
