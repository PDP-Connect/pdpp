// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { projectUuFixtureEvidence } from "../src/targets/uu-api-observer.ts";

const expected = {
  grantId: "fixture-grant",
  appId: "fixture-app",
  connectionId: "fixture-connection",
  sessionId: "fixture-session",
  readScope: "fixture-stream",
  actionAt: "2026-09-01T00:00:01.000Z",
};
const capture = (captured_at: string, grant: unknown) => ({
  grant_id: expected.grantId,
  app_id: expected.appId,
  connection_id: expected.connectionId,
  captured_at,
  grant,
});
const before = capture("2026-09-01T00:00:00.000Z", null);
const grant = {
  status: "active",
  disposition: null,
  source_kind: "connector",
  superseded: false,
  erasure_deadline_at: null,
  erasure_receipt_sent_at: null,
  erasure_completed_at: null,
  last_lifecycle_checked_at: null,
  updated_at: null,
  token_expires_at: null,
  unprojected: "synthetic-metadata",
};
const after = capture("2026-09-01T00:00:03.000Z", grant);
const audit = {
  connection_id: expected.connectionId,
  session_id: expected.sessionId,
  scope: expected.readScope,
  boundary: expected.actionAt,
  rows: [{ record_count: 3, created_at: "2026-09-01T00:00:02.000Z", unprojected: "synthetic-audit" }],
};

test("local evidence separates an absent grant from NULL fields and projects only allowed facts", () => {
  const out = projectUuFixtureEvidence(expected, before, after, audit);
  assert.equal(out.kind, "observed-local-facts");
  if (out.kind !== "observed-local-facts") return;
  assert.deepEqual(out.before, { kind: "absent" });
  assert.equal(out.after.kind, "present");
  if (out.after.kind !== "present") return;
  assert.equal(out.after.times.erasure_completed_at, null);
  assert.deepEqual(out.firstPageAudit, [{ record_count: 3, created_at: "2026-09-01T00:00:02.000Z" }]);
  assert.equal(JSON.stringify(out).includes("synthetic-"), false);
});

test("missing or mismatched case evidence cannot produce a local observation", () => {
  for (const invalid of [
    projectUuFixtureEvidence(expected, before, { ...after, app_id: "fixture-other" }, audit),
    projectUuFixtureEvidence(expected, before, { ...after, grant: undefined }, audit),
    projectUuFixtureEvidence(expected, before, after, { ...audit, session_id: "fixture-other" }),
    projectUuFixtureEvidence(expected, before, after, { ...audit, scope: "fixture-other" }),
    projectUuFixtureEvidence(expected, before, after, {
      ...audit,
      rows: [{ record_count: 3, created_at: before.captured_at }],
    }),
  ])
    assert.deepEqual(invalid, { kind: "not-verified" });
});

test("an empty audit remains an empty observation, not a nonuse verdict", () => {
  const out = projectUuFixtureEvidence(expected, before, after, { ...audit, rows: [] });
  assert.equal(out.kind, "observed-local-facts");
  if (out.kind === "observed-local-facts") assert.deepEqual(out.firstPageAudit, []);
});
