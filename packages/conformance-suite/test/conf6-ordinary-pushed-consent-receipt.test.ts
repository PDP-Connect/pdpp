// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  judgeOrdinaryPushedConsent,
  type OrdinaryPushedConsentReceipt,
} from "../src/harness/ordinary-pushed-consent-receipt.ts";
import * as boundary from "../src/harness/ordinary-pushed-consent-receipt.ts";

const subject = { releaseDigest: "a".repeat(64), transactionAlias: "ordinary-fixture-a" };
const [accepted, owner, decision] = [
  { transactionAlias: subject.transactionAlias, kind: "pushed-request-accepted", order: 4 },
  { transactionAlias: subject.transactionAlias, kind: "owner-authentication-confirmed", order: 8 },
  { transactionAlias: subject.transactionAlias, kind: "owner-decision", order: 12 },
] as const;
const receipt = {
  ...subject, provenance: "independent-authorized-pushed-capture", complete: true,
  events: [accepted, owner, decision],
} as const satisfies OrdinaryPushedConsentReceipt;

test("an ordinary pushed receipt and signed-in decision correlate on the same transaction", () => {
  const result = judgeOrdinaryPushedConsent(receipt, subject);
  assert.equal(result.outcome, "pass");
  assert.doesNotMatch(JSON.stringify(result), /ordinary-fixture-a/u);
});

test("an accepted receipt alone, an incomplete observation, and unrelated evidence leave coverage open", () => {
  for (const captured of [
    undefined,
    { ...receipt, events: [accepted] },
    { ...receipt, complete: false },
    { ...receipt, releaseDigest: "b".repeat(64) },
    { ...receipt, events: [accepted, { ...owner, transactionAlias: "foreign" }, decision] },
    { ...receipt, events: [accepted, { ...owner, order: accepted.order }, decision] },
    { ...receipt, events: [accepted, owner, { ...owner, order: 13 }] },
    { ...receipt, events: [accepted, null, decision] } as unknown as OrdinaryPushedConsentReceipt,
  ]) {
    assert.equal(judgeOrdinaryPushedConsent(captured, subject).outcome, "not-run");
  }
});

test("a complete same-transaction trace must put separate authentication before the owner decision", () => {
  assert.equal(judgeOrdinaryPushedConsent({ ...receipt, events: [accepted, owner, { ...decision, order: 6 }] }, subject).outcome, "fail");
});

function pinnedBoundaryFixture() {
  const scope = { ...subject, logicalScopeDigest: "b".repeat(64), captureAlias: "synthetic-boundary" };
  const chosen = { entryAlias: "entry-p", routedFormAlias: "form-a" };
  const inventory = {
    releaseDigest: scope.releaseDigest,
    logicalScopeDigest: scope.logicalScopeDigest,
    observerAlias: "independent-inventory",
    provenance: "independent-authorization-entry-inventory",
    complete: true,
    entries: [
      { ...chosen, binding: "pushed", support: "supported" },
      { entryAlias: "entry-i", routedFormAlias: "form-b", binding: "interactive", support: "supported" },
      { entryAlias: "entry-n", routedFormAlias: "form-c", binding: "noninteractive", support: "explicitly-unsupported" },
    ],
  } as const satisfies boundary.PassiveConsentEntryInventory;
  const inventoryDigest = boundary.fingerprintConsentEntryInventory(inventory);
  assert.ok(inventoryDigest);
  const pin = { ...scope, ...chosen, inventoryDigest, inventoryObserverAlias: inventory.observerAlias };
  const capture = {
    provenance: "independent-authorization-boundary-sequence",
    complete: true,
    stages: [
      { ...scope, kind: "pushed-request-accepted", order: 4,
        origin: { alias: "observer-accepted", role: "par-acceptance" } },
      { ...scope, kind: "owner-authentication-confirmed", order: 8,
        origin: { alias: "observer-confirmed", role: "owner-authentication" } },
      { ...scope, kind: "owner-decision", order: 12,
        origin: { alias: "observer-decision", role: "owner-resolution" } },
    ],
    boundary: [
      { ...scope, ...chosen, kind: "deferred-protected-validation", order: 2,
        actorContext: "client-before-owner-review", origin: { alias: "observer-deferred", role: "public-validation-observer" } },
      { ...scope, ...chosen, kind: "authenticated-protected-validation", order: 9, actorContext: "authenticated-owner-review",
        origin: { alias: "observer-validation", role: "authenticated-validation-observer" } },
      { ...scope, ...chosen, kind: "first-owner-eligibility-resolution", order: 10, actorContext: "authenticated-owner-review",
        origin: { alias: "observer-eligibility", role: "eligibility-boundary-observer" } },
    ],
  } as const satisfies boundary.PassivePushedBoundaryCapture;
  return { inventory, pin, capture };
}

test("passive PAR recorder preserves exact inventory and admits only the independently observed pushed entry", () => {
  const { inventory, pin, capture } = pinnedBoundaryFixture();
  const result = boundary.recordPassivePushedBoundary(pin, inventory, capture);
  assert.deepEqual(result, {
    status: "ready-for-authorized-assessment",
    coverage: "one-ordinary-pushed-entry",
    otherSupportedEntryCount: 1,
    explicitlyUnsupportedEntryCount: 1,
    order: { deferred: 2, pushedAcceptance: 4, ownerAuthentication: 8, authenticatedValidation: 9,
      firstOwnerEligibility: 10, ownerDecision: 12 },
  });
  assert.equal(boundary.fingerprintConsentEntryInventory({ ...inventory, entries: [...inventory.entries].reverse() }),
    pin.inventoryDigest);
  assert.doesNotMatch(JSON.stringify(result), /ordinary-fixture-a|observer-|entry-[pin]/u);
});

test("passive PAR inventory cannot infer unsupported forms or substitute a foreign routed form", () => {
  const { inventory, pin, capture } = pinnedBoundaryFixture();
  const [pushed, interactive, unsupported] = inventory.entries;
  for (const unbound of [
    { ...inventory, complete: false },
    { ...inventory, observerAlias: "another-inventory" },
    { ...inventory, logicalScopeDigest: "c".repeat(64) },
    { ...inventory, entries: [pushed, interactive] },
    { ...inventory, entries: [pushed, interactive, { ...unsupported, support: "supported" as const }] },
    { ...inventory, entries: [pushed, interactive, unsupported, pushed] },
  ]) {
    assert.deepEqual(boundary.recordPassivePushedBoundary(pin, unbound, capture),
      { status: "not-run", reason: "unbound-inventory" });
  }
  assert.deepEqual(boundary.recordPassivePushedBoundary({ ...pin, routedFormAlias: "unlisted-form" }, inventory, capture),
    { status: "not-run", reason: "uncatalogued-pushed-entry" });
});

test("passive PAR recorder rejects unbound role, scope, actor, and incomplete observation metadata", () => {
  const { inventory, pin, capture } = pinnedBoundaryFixture();
  const [defer, validation, first] = capture.boundary;
  for (const invalid of [
    { ...capture, complete: false },
    { ...capture, boundary: [defer, first] },
    { ...capture, boundary: [defer, validation, { ...first, transactionAlias: "different-transaction" }] },
    { ...capture, boundary: [defer, validation, { ...first, logicalScopeDigest: "c".repeat(64) }] },
    { ...capture, boundary: [defer, validation, { ...first, releaseDigest: "c".repeat(64) }] },
    { ...capture, boundary: [defer, validation, { ...first, routedFormAlias: "different-form" }] },
    { ...capture, boundary: [defer, validation, { ...first, actorContext: "client-before-owner-review" as const }] },
    { ...capture, boundary: [defer, validation,
      { ...first, origin: { ...first.origin, role: validation.origin.role } }] },
    { ...capture, boundary: [defer, validation, { ...first, origin: { ...first.origin, alias: "observer-confirmed" } }] },
    { ...capture, boundary: [defer, validation, { ...first, order: validation.order }] },
  ]) {
    assert.deepEqual(boundary.recordPassivePushedBoundary(pin, inventory, invalid),
      { status: "not-run", reason: "unbound-boundary" });
  }
  assert.deepEqual(boundary.recordPassivePushedBoundary(pin, inventory, { ...capture, stages: capture.stages.slice(0, 2) }),
    { status: "not-run", reason: "unbound-ordinary-stages" });
  assert.deepEqual(boundary.recordPassivePushedBoundary(pin, inventory,
    { ...capture, boundary: [defer, validation, { ...first, order: 7 }] }),
    { status: "not-run", reason: "sequence-not-established" });
});
