// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import * as provenance from "../src/harness/resource-read-provenance.ts";
import * as receipts from "../src/harness/resource-review-receipts.ts";
import { LEGACY_RECORD_CASES } from "../src/tests/case-judgements.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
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

test("the report assigns the two reference receipts separately from standalone replay", () => {
  assert.equal(LEGACY_RECORD_CASES["4.11-7"]?.caseIds[0], "RS-23/redacted-reference-redelivered-after-target-deletion");
  assert.equal(LEGACY_RECORD_CASES["4.11-2"]?.caseIds[0], "RS-23/owner-scope-controls-target-resolution-without-client-grant");
  assert.equal(LEGACY_RECORD_CASES["4.11-8"], undefined);
  const evidence = [{ request: { method: "GET", url: "http://fixture.invalid/fixture", headers: {} }, response: { status: 200, headers: {}, body: "{}" } }];
  const replay = { outcome: "pass", evidence, byRecord: { "RS-23c": { outcome: "pass", evidence } } } as const;
  const pending = receipts.withReferenceReviewReceipt("4.11-7", replay);
  assert.equal(pending.outcome, "pass");
  assert.equal(pending.byRecord?.["RS-23c"], replay.byRecord["RS-23c"]);
  assert.equal(pending.byRecord?.["4.11-7"]?.outcome, "not-run");
  const proven = provenance.judgeCapturedReferringRead(ref, "served-witness", projectionRecords.map(({ served }) => served));
  const withoutExchange = receipts.withReferenceReviewReceipt("4.11-7", { outcome: "pass" }, proven);
  assert.equal(withoutExchange.byRecord?.["4.11-7"]?.outcome, "not-run");
  const noExchangeRecord = withoutExchange.byRecord?.["4.11-7"];
  assert.ok(noExchangeRecord);
  assert.equal("observedPass" in noExchangeRecord, false);
  const attached = receipts.withReferenceReviewReceipt("4.11-7", replay, proven);
  assert.equal(attached.byRecord?.["4.11-7"]?.outcome, "pass");
  assert.equal(attached.byRecord?.["4.11-8"], undefined);
  assert.equal(attached.byRecord?.["RS-23c"], replay.byRecord["RS-23c"]);
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const caseId = "RS-23/redacted-reference-redelivered-after-target-deletion";
  const result = { caseId, requirementId: "RS-23", assertion: "Synthetic captured replay", ...attached };
  const rows = legacyAssertionResults(plan, [result]);
  assert.equal(rows.find((row) => row.caseId === caseId + "@4.11-7")?.outcome, "pass");
  assert.equal(rows.find((row) => row.caseId === caseId + "@RS-23c")?.outcome, "pass");
  assert.equal(rows.find((row) => row.caseId === caseId + "@4.11-8")?.outcome, "pass");
  const withoutReceipt = legacyAssertionResults(plan, [{ ...result, ...pending }]);
  assert.equal(withoutReceipt.find((row) => row.caseId === caseId + "@4.11-7")?.outcome, "not-run");
  assert.equal(withoutReceipt.find((row) => row.caseId === caseId + "@4.11-8")?.outcome, "pass");
  const failed = { outcome: "fail", detail: "Synthetic replay failed." } as const;
  assert.equal(receipts.withReferenceReviewReceipt("4.11-7", failed, proven).outcome, "fail");
  assert.equal(receipts.withReferenceReviewReceipt("4.11-7", failed, proven).byRecord?.["4.11-7"]?.outcome, "fail");
});

test("4.11-7 requires the independently attributed receipt to match the captured served rows", () => {
  const rows = projectionRecords.map(({ served }) => served);
  assert.equal(provenance.judgeCapturedReferringRead(ref, "served-witness", rows).outcome, "pass");
  assert.equal(provenance.judgeCapturedReferringRead(ref, "unrelated-capture", rows).outcome, "not-run");
  assert.equal(provenance.judgeCapturedReferringRead(ref, "served-witness", rows.slice(1)).outcome, "not-run");
  assert.equal(provenance.judgeCapturedReferringRead(ref, "served-witness", [{ ...rows[0], data: {} }, ...rows.slice(1)]).outcome, "not-run");
  assert.equal(provenance.judgeCapturedReferringRead({
    ...ref,
    retained: { ...ref.retained, key: { ...key, snapshotDigest: "1".repeat(64) } },
  }, "served-witness", rows).outcome, "not-run");
});

const dimensions = ["subject", "source", "connection", "operation"] as const;
const ownerScope = { subject: "1".repeat(64), source: "2".repeat(64), connection: "3".repeat(64), operation: "4".repeat(64) };
const ownerKey = { ...key, role: "owner", route: "owner-reference-detail" } as const;
const ownerLegs = dimensions.map((dimension, i) => ({
  dimension,
  allowed: {
    key: { ...ownerKey, scopeDigest: "a".repeat(64) },
    observationAlias: dimension + "-allowed", scope: ownerScope, reference: "resolved",
  },
  excluded: {
    key: { ...ownerKey, scopeDigest: String(i + 5).repeat(64) },
    observationAlias: dimension + "-excluded", scope: { ...ownerScope, [dimension]: "f".repeat(64) }, reference: "redacted",
  },
} as const));
const ownerReceipt = {
  provenance: "independent-authorized-owner-scope",
  complete: true,
  legs: ownerLegs,
  grantDecision: {
    provenance: "independent-owner-authorization-decision",
    observationAlias: "grant-decision-audit",
    build: ownerKey.build,
    route: ownerKey.route,
    recordDigest: ownerKey.recordDigest,
    snapshotDigest: ownerKey.snapshotDigest,
    complete: true,
    observedAliases: ownerLegs.flatMap(({ allowed, excluded }) => [allowed.observationAlias, excluded.observationAlias]),
    clientGrantRequired: false,
    clientGrantSynthesized: false,
  },
} as const;
const ownerWitness = { allowed: "subject-allowed", excluded: "subject-excluded" };

test("4.11-2 requires all independent dimensions and a separate no-client-grant decision", () => {
  const judge = provenance.judgeCapturedOwnerScope;
  assert.equal(judge(ownerReceipt, ownerWitness).outcome, "pass");
  assert.equal(judge(undefined, ownerWitness).outcome, "not-run");
  assert.equal(judge({ ...ownerReceipt, legs: ownerLegs.slice(1) }, ownerWitness).outcome, "not-run");
  const { grantDecision: _missingDecision, ...withoutDecision } = ownerReceipt;
  assert.equal(judge(withoutDecision, ownerWitness).outcome, "not-run");
  assert.equal(judge({ ...ownerReceipt, grantDecision: { ...ownerReceipt.grantDecision, snapshotDigest: "0".repeat(64) } }, ownerWitness).outcome, "not-run");
  assert.equal(judge(ownerReceipt, { ...ownerWitness, excluded: "unrelated-capture" }).outcome, "not-run");
  assert.equal(judge({
    ...ownerReceipt,
    grantDecision: { ...ownerReceipt.grantDecision, observationAlias: "subject-allowed" },
  }, ownerWitness).outcome, "not-run");
  assert.equal(judge({
    ...ownerReceipt,
    grantDecision: { ...ownerReceipt.grantDecision, clientGrantSynthesized: true },
  }, ownerWitness).outcome, "fail");
});
