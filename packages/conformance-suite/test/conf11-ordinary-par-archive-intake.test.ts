// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { OrdinaryPushedConsentJoinSubject } from "../src/harness/ordinary-pushed-consent-receipt.ts";
import { intakeOrdinaryConsentArchive } from "./fixtures/conf11-ordinary-par-archive-intake.ts";

const subject = {
  releaseDigest: "a".repeat(64),
  logicalScopeDigest: "b".repeat(64),
  transactionAlias: "fictional-transaction",
  captureAlias: "fictional-capture",
} satisfies OrdinaryPushedConsentJoinSubject;
const accepted = {
  ...subject, kind: "pushed-request-accepted",
  origin: { alias: "fictional-par-observer", role: "par-acceptance" }, order: 1,
};
const authenticated = {
  ...subject, kind: "owner-authentication-confirmed",
  origin: { alias: "fictional-authentication-observer", role: "owner-authentication" }, order: 2,
};
const resolution = {
  ...subject, kind: "owner-decision",
  origin: { alias: "fictional-resolution-observer", role: "owner-resolution" }, order: 3,
};
const bytes = (...records: unknown[]) => records.map(record => JSON.stringify(record));

test("Plan 11 C file-only intake keeps the exact independently attributed observations", () => {
  const result = intakeOrdinaryConsentArchive(subject, bytes(resolution, accepted, authenticated));
  assert.equal(result.status, "synthetic-fixture");
  if (result.status !== "synthetic-fixture") throw new Error("missing fixture");
  assert.deepEqual(result.fixture.subject, subject);
  assert.deepEqual(result.fixture.receipt.events, [accepted, authenticated, resolution]);
});

test("Plan 11 C file-only intake never substitutes a stage or stale evidence", () => {
  assert.deepEqual(intakeOrdinaryConsentArchive(subject, bytes(accepted)), { status: "missing", reason: "stage-count" });
  for (const record of [
    { ...resolution, releaseDigest: "c".repeat(64) },
    { ...resolution, logicalScopeDigest: "c".repeat(64) },
    { ...resolution, captureAlias: "fictional-other-capture" },
    { ...resolution, transactionAlias: "fictional-other-transaction" },
    { ...resolution, order: 2 },
    { ...resolution, origin: { ...resolution.origin, alias: authenticated.origin.alias } },
  ]) {
    assert.deepEqual(intakeOrdinaryConsentArchive(subject, bytes(accepted, authenticated, record)),
      { status: "missing", reason: "unbound-or-unordered-stages" });
  }
});

test("Plan 11 C requires three bounded redacted JSON records, not a verdict envelope", () => {
  for (const malformed of ["{", "null", "[]", " ".repeat(8193), JSON.stringify({ ...resolution, passed: true })]) {
    assert.deepEqual(intakeOrdinaryConsentArchive(subject, [...bytes(accepted, authenticated), malformed]),
      { status: "missing", reason: "malformed-record" });
  }
});
