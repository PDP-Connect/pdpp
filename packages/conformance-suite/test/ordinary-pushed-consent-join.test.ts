// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  judgeOrdinaryPushedConsent,
  joinOrdinaryPushedConsent,
  type OrdinaryPushedConsentJoinSubject,
  type OrdinaryPushedConsentObservation,
} from "../src/harness/ordinary-pushed-consent-receipt.ts";

const subject = {
  releaseDigest: "a".repeat(64),
  logicalScopeDigest: "b".repeat(64),
  captureAlias: "sample-ordinary-flow",
  transactionAlias: "sample-transaction",
} satisfies OrdinaryPushedConsentJoinSubject;

// Separately authored synthetic facts. They do not represent target requests or an actual consent decision.
const accepted = {
  releaseDigest: "a".repeat(64),
  logicalScopeDigest: "b".repeat(64),
  captureAlias: "sample-ordinary-flow",
  transactionAlias: "sample-transaction",
  kind: "pushed-request-accepted",
  origin: { role: "par-acceptance", alias: "sample-acceptance-observer" },
  order: 3,
} as const satisfies OrdinaryPushedConsentObservation;
const authenticated = {
  releaseDigest: "a".repeat(64),
  logicalScopeDigest: "b".repeat(64),
  captureAlias: "sample-ordinary-flow",
  transactionAlias: "sample-transaction",
  kind: "owner-authentication-confirmed",
  origin: { role: "owner-authentication", alias: "sample-authentication-observer" },
  order: 5,
} as const satisfies OrdinaryPushedConsentObservation;
const resolved = {
  releaseDigest: "a".repeat(64),
  logicalScopeDigest: "b".repeat(64),
  captureAlias: "sample-ordinary-flow",
  transactionAlias: "sample-transaction",
  kind: "owner-decision",
  origin: { role: "owner-resolution", alias: "sample-resolution-observer" },
  order: 7,
} as const satisfies OrdinaryPushedConsentObservation;
const observations = [accepted, authenticated, resolved] as const;

test("independent ordinary observations join to the current passive fixture without changing archive verdicts", () => {
  const fixture = joinOrdinaryPushedConsent(subject, [resolved, accepted, authenticated]);
  assert.ok(fixture);
  assert.deepEqual(fixture.subject, subject);
  assert.deepEqual(fixture.receipt.events, observations);
  const observed = judgeOrdinaryPushedConsent(fixture.receipt, fixture.subject);
  assert.equal(observed.outcome, "pass");
  assert.doesNotMatch(JSON.stringify(observed), /sample-(?:transaction|ordinary-flow|.+-observer)/u);
});

test("no joined fixture exists for a missing stage or a different transaction, release, scope, or capture", () => {
  assert.equal(joinOrdinaryPushedConsent(undefined, observations), null);
  assert.equal(joinOrdinaryPushedConsent(subject, undefined), null);
  for (const evidence of [
    [accepted, resolved],
    [accepted, authenticated, authenticated],
    [accepted, authenticated, resolved, resolved],
    [accepted, authenticated, { ...resolved, transactionAlias: "another-transaction" }],
    [accepted, authenticated, { ...resolved, releaseDigest: "c".repeat(64) }],
    [accepted, authenticated, { ...resolved, logicalScopeDigest: "c".repeat(64) }],
    [accepted, authenticated, { ...resolved, captureAlias: "another-capture" }],
  ]) {
    assert.equal(joinOrdinaryPushedConsent(subject, evidence), null);
  }
});

test("ambiguous attribution and contradictory ordinal evidence never become decisions through this join", () => {
  for (const observation of [
    { ...resolved, origin: { ...resolved.origin, alias: authenticated.origin.alias } },
    { ...resolved, origin: authenticated.origin },
    { ...resolved, order: 4 },
    { ...resolved, order: authenticated.order },
    { ...resolved, order: Number.NaN },
  ]) {
    assert.equal(joinOrdinaryPushedConsent(subject, [accepted, authenticated, observation]), null);
  }
  assert.equal(joinOrdinaryPushedConsent(subject, [accepted, { ...authenticated, order: 2 }, resolved]), null);
});
