// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  judgeOrdinaryPushedConsent,
  type OrdinaryPushedConsentReceipt,
} from "../src/harness/ordinary-pushed-consent-receipt.ts";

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
