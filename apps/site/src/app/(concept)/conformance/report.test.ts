// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReport } from "./report.ts";

const PRIVATE = /shareable/u;
const VERSION = /different suite/u;
const ROLE = /unknown Core role/u;
const CASE = /selected case/u;
const DUPLICATE_ROLE = /duplicate Core role/u;
const TARGET_VERSION = /reported target version digest/u;
const REVIEW_IDENTITY = /reported deployment and adapter fixture digests/u;
const digest = "a".repeat(64);
const roles = {
  "resource-server": { cases: { "RS-2/example": "Suite-authored assertion", "RS-2/other": "Other assertion" } },
};
const input = {
  disclosure: "shareable",
  reportVersion: "2",
  suite: { sha256: digest },
  spec: { sha256: digest },
  run: { selectedCaseId: "RS-2/example" },
  target: { id: `sha256:${digest}`, version: `sha256:${digest}`, roles: ["resource-server"] },
  requirements: [
    { cases: [{ caseId: "RS-2/example", outcome: "fail", assertion: "Untrusted report copy", httpStatuses: [200] }] },
  ],
  clauseCases: [],
  summary: { incompleteMustClauses: [{ result: "partial" }] },
  evidenceReadiness: [],
};

test("report import preserves the selected case and displays the canonical assertion", () => {
  const parsed = parseReport(input, digest, digest, roles);
  assert.deepEqual(parsed.cases, [
    { id: "RS-2/example", outcome: "fail", assertion: "Suite-authored assertion", statuses: [200] },
  ]);
  assert.equal(parsed.missing, 1);
  assert.equal(parsed.selected, "RS-2/example");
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
