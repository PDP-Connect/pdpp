// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  judgeOrdinaryPushedConsent,
  type OrdinaryPushedConsentJoinSubject,
} from "../src/harness/ordinary-pushed-consent-receipt.ts";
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

test("Plan 12 C links the ordered synthetic join to the exact separate transported bytes", () => {
  const acceptanceFile = " \n" + JSON.stringify(accepted, null, 2) + "\n";
  const authenticationFile = JSON.stringify(authenticated) + "\n ";
  const resolutionFile = JSON.stringify(resolution, null, 4);
  const intake = intakeOrdinaryConsentArchive(subject, [resolutionFile, acceptanceFile, authenticationFile]);
  if (intake.status !== "synthetic-fixture") throw new Error("missing synthetic fixture");
  const source = (kind: string, order: number, input: string) => ({
    kind, order,
    byteLength: Buffer.byteLength(input, "utf8"),
    sha256: createHash("sha256").update(input, "utf8").digest("hex"),
  });
  assert.deepEqual(intake, {
    status: "synthetic-fixture",
    fixture: intake.fixture,
    sourceFiles: [
      source(accepted.kind, accepted.order, acceptanceFile),
      source(authenticated.kind, authenticated.order, authenticationFile),
      source(resolution.kind, resolution.order, resolutionFile),
    ],
  });
  assert.deepEqual(intake.fixture.subject, subject);
  assert.deepEqual(intake.fixture.receipt.events, [accepted, authenticated, resolution]);
});

test("Plan 12 C refuses inverted archived stages without replacing the historical contradiction judge", () => {
  const beforeAuthentication = { ...resolution, order: 2 };
  const afterResolution = { ...authenticated, order: 3 };
  const unordered = [accepted, afterResolution, beforeAuthentication] as const;
  assert.deepEqual(intakeOrdinaryConsentArchive(subject, bytes(...unordered)),
    { status: "missing", reason: "unbound-or-unordered-stages" });
  const contradiction = judgeOrdinaryPushedConsent({
    ...subject,
    provenance: "independent-authorized-pushed-capture",
    complete: true,
    events: [
      { kind: "pushed-request-accepted", order: 1, transactionAlias: subject.transactionAlias },
      { kind: "owner-authentication-confirmed", order: 3, transactionAlias: subject.transactionAlias },
      { kind: "owner-decision", order: 2, transactionAlias: subject.transactionAlias },
    ],
  }, subject);
  assert.equal(contradiction.outcome, "fail");
});
