// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { CoreReportVersionMismatch, parseReport } from "./report.ts";

const PRIVATE = /shareable/u;
const VERSION = /different suite/u;
const INVALID_REVISION = /missing a valid suite or Core digest/u;
const ROLE = /unknown Core role/u;
const CASE = /selected case/u;
const DUPLICATE_ROLE = /duplicate Core role/u;
const TARGET_VERSION = /reported target version digest/u;
const REVIEW_IDENTITY = /reported deployment and adapter fixture digests/u;
const UNKNOWN_CLAUSE = /MUST clause outside its declared plan/u;
const BAD_READINESS = /invalid evidence readiness/u;
const NO_CASES = /no case results/u;
const CONTRADICTORY_COUNTS = /readiness counts contradict/u;
const digest = "a".repeat(64);
const roles = {
  "resource-server": {
    cases: { "RS-2/example": "Suite-authored assertion", "RS-2/other": "Other assertion" },
    clauses: {
      "4.2-1": { statement: "Canonical requirement", line: 312, applicability: "always" },
      "8.3-8": {
        statement: "Canonical separated-deployment requirement",
        line: 1989,
        applicability: "the deployment separates AS and RS",
        procedure: "separated-introspection",
      },
    },
  },
};
const input = {
  disclosure: "shareable",
  reportVersion: "3",
  suite: { sha256: digest },
  spec: { sha256: digest },
  run: { selectedCaseId: "RS-2/example" },
  target: { id: `sha256:${digest}`, version: `sha256:${digest}`, roles: ["resource-server"] },
  requirements: [
    { cases: [{ caseId: "RS-2/example", outcome: "fail", assertion: "Untrusted report copy", httpStatuses: [200] }] },
  ],
  clauseCases: [],
  summary: {
    incompleteMustClauses: [{ clauseId: "8.3-8", result: "not-run", text: "untrusted explanation" }],
    failedMustClauses: ["4.2-1"],
  },
  evidenceReadiness: [{ role: "resource-server", tested: 0, reviewed: 0, pending: 1, failed: 1, notApplicable: 0 }],
};

test("report import preserves the selected case and displays the canonical assertion", () => {
  const parsed = parseReport(input, digest, digest, roles);
  assert.deepEqual(parsed.cases, [
    { id: "RS-2/example", outcome: "fail", assertion: "Suite-authored assertion", statuses: [200] },
  ]);
  assert.equal(parsed.missing, 1);
  assert.equal(parsed.selected, "RS-2/example");
  assert.deepEqual(parsed.caseCounts, {
    passed: 0,
    failed: 1,
    warning: 0,
    inconclusive: 0,
    notRun: 0,
    error: 0,
    notApplicable: 0,
  });
});

test("rejects a clean-looking role report with no case results", () => {
  assert.throws(
    () =>
      parseReport(
        {
          ...input,
          run: {},
          requirements: [{ cases: [] }],
          summary: { failedMustClauses: [], incompleteMustClauses: [] },
          evidenceReadiness: [
            { role: "resource-server", tested: 2, reviewed: 0, pending: 0, failed: 0, notApplicable: 0 },
          ],
        },
        digest,
        digest,
        roles
      ),
    NO_CASES
  );
});

test("keeps each explicit inconclusive outcome distinct from missing cases", () => {
  const outcomes = ["pass", "fail", "inconclusive", "not-run", "not-run", "error", "error", "error", "warning"];
  const cases = outcomes.map((outcome, index) => ({ caseId: `RS-2/outcome-${index}`, outcome }));
  const plans = {
    "resource-server": {
      ...roles["resource-server"],
      cases: Object.fromEntries([...cases.map(({ caseId }) => [caseId, caseId]), ["RS-2/omitted", "Unreported"]]),
    },
  };
  const parsed = parseReport({ ...input, run: {}, requirements: [{ cases }] }, digest, digest, plans);
  assert.deepEqual(parsed.caseCounts, {
    passed: 1,
    failed: 1,
    warning: 1,
    inconclusive: 1,
    notRun: 2,
    error: 3,
    notApplicable: 0,
  });
  assert.equal(parsed.missing, 1);
});

test("pending and failed obligations use canonical clauses and retain separate role evidence", () => {
  const result = parseReport(input, digest, digest, roles);
  assert.deepEqual(result.openClauses, [
    { id: "4.2-1", outcome: "fail", ...roles["resource-server"].clauses["4.2-1"] },
    { id: "8.3-8", outcome: "not-run", ...roles["resource-server"].clauses["8.3-8"] },
  ]);
  assert.deepEqual(result.readiness, input.evidenceReadiness);
});

test("refuses reported failed clauses with no corresponding role failures", () => {
  assert.throws(
    () =>
      parseReport(
        { ...input, evidenceReadiness: [{ ...input.evidenceReadiness[0], tested: 1, failed: 0 }] },
        digest,
        digest,
        roles
      ),
    CONTRADICTORY_COUNTS
  );
});

test("refuses role counts that claim pending evidence without a reported open clause", () => {
  assert.throws(
    () =>
      parseReport({ ...input, summary: { failedMustClauses: [], incompleteMustClauses: [] } }, digest, digest, roles),
    CONTRADICTORY_COUNTS
  );
});

test("refuses a clause outside the locked role and readiness counts that drop obligations", () => {
  assert.throws(
    () =>
      parseReport({ ...input, summary: { ...input.summary, failedMustClauses: ["7.99-99"] } }, digest, digest, roles),
    UNKNOWN_CLAUSE
  );
  assert.throws(
    () =>
      parseReport(
        { ...input, evidenceReadiness: [{ ...input.evidenceReadiness[0], pending: 0 }] },
        digest,
        digest,
        roles
      ),
    BAD_READINESS
  );
});

test("report import refuses private, stale and inconsistent artifacts", () => {
  assert.throws(() => parseReport({ ...input, disclosure: "private-diagnostics" }, digest, digest, roles), PRIVATE);
  assert.throws(() => parseReport(input, "b".repeat(64), digest, roles), VERSION);
  assert.throws(
    () => parseReport({ ...input, target: { ...input.target, roles: ["client"] } }, digest, digest, roles),
    ROLE
  );
  assert.throws(() => parseReport({ ...input, run: { selectedCaseId: "RS-2/other" } }, digest, digest, roles), CASE);
});

test("shareable reports reject duplicate roles", () => {
  assert.throws(
    () =>
      parseReport(
        { ...input, target: { ...input.target, roles: ["resource-server", "resource-server"] } },
        digest,
        digest,
        roles
      ),
    DUPLICATE_ROLE
  );
});

test("shareable reports reject a plain target version", () => {
  assert.throws(
    () => parseReport({ ...input, target: { ...input.target, version: "dev" } }, digest, digest, roles),
    TARGET_VERSION
  );
});

test("shareable reports keep the reported version and both review identity pins when present", () => {
  const reviewIdentity = { deploymentSha256: "b".repeat(64), adapterFixtureSha256: "c".repeat(64) };
  const before = parseReport({ ...input, target: { ...input.target, reviewIdentity } }, digest, digest, roles);
  const after = parseReport(
    {
      ...input,
      requirements: [{ cases: [{ caseId: "RS-2/example", outcome: "pass", httpStatuses: [200] }] }],
      target: { ...input.target, version: `sha256:${"d".repeat(64)}` },
    },
    digest,
    digest,
    roles
  );
  assert.equal(before.target, after.target, "the reported target identifier may be shared");
  assert.equal(before.targetVersion, input.target.version);
  assert.equal(after.targetVersion, `sha256:${"d".repeat(64)}`);
  assert.deepEqual(before.reviewIdentity, reviewIdentity);
  assert.equal(after.reviewIdentity, undefined);
  assert.deepEqual([before.cases[0]?.outcome, after.cases[0]?.outcome], ["fail", "pass"]);
  assert.throws(
    () =>
      parseReport(
        { ...input, target: { ...input.target, reviewIdentity: { ...reviewIdentity, deploymentSha256: "local" } } },
        digest,
        digest,
        roles
      ),
    REVIEW_IDENTITY
  );
});

test("reports why an older Core report cannot be opened while a matching report remains readable", () => {
  const otherDigest = "b".repeat(64);
  const mismatches = [
    [{ ...input, suite: { sha256: otherDigest } }, "This report uses a different suite revision."],
    [{ ...input, spec: { sha256: otherDigest } }, "This report uses a different Core revision."],
    [
      { ...input, suite: { sha256: otherDigest }, spec: { sha256: otherDigest } },
      "This report uses different suite and Core revisions.",
    ],
    [{ ...input, reportVersion: "1" }, "This report uses report format 1. This page opens format 3."],
    [{ ...input, reportVersion: "2" }, "This report uses report format 2. This page opens format 3."],
  ] as const;
  for (const [report, message] of mismatches) {
    assert.throws(
      () => parseReport(report, digest, digest, roles),
      (error) => {
        assert.ok(error instanceof CoreReportVersionMismatch);
        assert.equal(error.message, message);
        return true;
      }
    );
  }
  assert.throws(() => parseReport({ ...input, suite: { sha256: "invalid" } }, digest, digest, roles), INVALID_REVISION);
  assert.equal(parseReport(input, digest, digest, roles).selected, "RS-2/example");
});
