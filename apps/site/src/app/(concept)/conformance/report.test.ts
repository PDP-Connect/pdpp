// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReport } from "./report.ts";

const PRIVATE = /shareable/u;
const VERSION = /different suite/u;
const ROLE = /unknown Core role/u;
const CASE = /selected case/u;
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
  target: { id: `sha256:${digest}`, roles: ["resource-server"] },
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
