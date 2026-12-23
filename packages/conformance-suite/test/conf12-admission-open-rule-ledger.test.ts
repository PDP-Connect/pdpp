// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { RecordedRerunIdentity } from "../src/report/rerun-plan.ts";
import {
  alignOpenRuleFixture,
  type AdmissionFixtureRow,
  type ReportFixtureRow,
  type RuleFixtureKey,
} from "./fixtures/conf12-admission-open-rule-ledger.ts";

const sameRelease: RecordedRerunIdentity = {
  roles: ["authorization-server", "resource-server"],
  suiteSha256: "a".repeat(64),
  specSha256: "b".repeat(64),
  configurationSha256: "c".repeat(64),
  targetId: "fictional-assessed-release",
  targetVersion: "fixture-1",
};

const k = {
  record: "8.17-9", caseKind: "family", caseId: "fixture/version-route",
  role: "resource-server", profile: "separated-fixture",
} as const satisfies RuleFixtureKey;
const report = (key: RuleFixtureKey, outcome: ReportFixtureRow["outcome"], identity = sameRelease): ReportFixtureRow =>
  ({ ...key, identity, outcome });
const admission = (
  key: RuleFixtureKey,
  disposition: AdmissionFixtureRow["disposition"],
  identity = sameRelease,
): AdmissionFixtureRow => ({ ...key, identity, disposition });

test("a foreign role, profile, case or configuration cannot replace a retained fixture failure", () => {
  const expected = [k];
  const result = alignOpenRuleFixture(sameRelease, expected, [
    report(k, "fail"),
    report({ ...k, role: "authorization-server" }, "pass"),
    report({ ...k, profile: "other-fixture" }, "pass"),
    report({ ...k, caseId: "fixture/other-route" }, "pass"),
    report(k, "pass", { ...sameRelease, configurationSha256: "d".repeat(64) }),
  ], []);
  assert.deepEqual(result, [{
    key: k, report: { state: "observed", outcome: "fail" }, admissions: { state: "missing" },
  }]);
});

test("duplicated proof stays ambiguous and preserves observed fixture failure", () => {
  const result = alignOpenRuleFixture(sameRelease, [k], [
    report(k, "fail"), report(k, "pass"),
  ], [admission(k, "admitted"), admission(k, "admitted")]);
  assert.deepEqual(result, [{
    key: k, report: { state: "ambiguous", sawFailure: true }, admissions: { state: "ambiguous" },
  }]);
  assert.deepEqual(alignOpenRuleFixture(sameRelease, [k], [
    report(k, "pass"), report(k, "pass"),
  ], [admission(k, "admitted"), admission(k, "incomplete")]), [{
    key: k, report: { state: "ambiguous", sawFailure: false }, admissions: { state: "ambiguous" },
  }]);
});

test("report Not run and admissions-only rows are separate source observations", () => {
  const reportOnly = { ...k, record: "AS-39", caseId: "fixture/longer-interval" };
  const admissionOnly = { ...k, record: "8.L2498c", caseId: "fixture/contract-inventory" };
  const both = { ...k, record: "8.L2370a", caseId: "fixture/blob-observation" };
  assert.deepEqual(alignOpenRuleFixture(sameRelease, [reportOnly, admissionOnly, both], [
    report(reportOnly, "not-run"), report(both, "pass"),
  ], [admission(admissionOnly, "incomplete"), admission(both, "admitted")]), [
    { key: reportOnly, report: { state: "observed", outcome: "not-run" }, admissions: { state: "missing" } },
    { key: admissionOnly, report: { state: "missing" }, admissions: { state: "observed", disposition: "incomplete" } },
    { key: both, report: { state: "observed", outcome: "pass" }, admissions: { state: "observed", disposition: "admitted" } },
  ]);
});

test("family and legacy cases with equal names are distinct and unknown expected inventory refuses", () => {
  const legacy = { ...k, caseKind: "legacy" } as const satisfies RuleFixtureKey;
  assert.deepEqual(alignOpenRuleFixture(sameRelease, [k, legacy], [report(legacy, "fail")], [
    admission(k, "admitted"),
    admission(legacy, "admitted", { ...sameRelease, roles: ["resource-server"] }),
  ]), [
    { key: k, report: { state: "missing" }, admissions: { state: "observed", disposition: "admitted" } },
    { key: legacy, report: { state: "observed", outcome: "fail" }, admissions: { state: "missing" } },
  ]);
  assert.throws(() => alignOpenRuleFixture(sameRelease, [k, k], [], []), /duplicate fixture inventory key/u);
});
