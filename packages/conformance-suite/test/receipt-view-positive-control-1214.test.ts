// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// S10-revocation-15 (the AS records no first receipt from a request that reports no choice time) was decided from the
// "reports none" arm alone, so an owner view that can never show a receipt passed it. The same case's "reports a time"
// arm is the positive control: the rule now stands only where the view does show the reported receipt.

import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { OwnerReceiptView, TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const receiptCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.startsWith("P4-3/"));
const FIXED_NOW = Date.parse("2026-12-01T00:00:00Z");
const CHOICE_LEAD_MS = 30_000;
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

/** The record outcomes when the owner's view answers the first (reported) read with `first` and the second with `second`. */
async function outcomes(first: OwnerReceiptView | null, second: OwnerReceiptView | null) {
  assert.ok(receiptCase);
  const peer = await startClientFixture();
  mock.timers.enable({ apis: ["Date"], now: FIXED_NOW });
  try {
    let reads = 0;
    const family: TokenLifecycleFamily = {
      ...peer.tokenLifecycle,
      observeOwnerReceiptView: () => {
        reads += 1;
        return Promise.resolve(reads === 1 ? first : second);
      },
    };
    const results = await runFamilyAssertions(receiptCase, { families: { tokens: family } });
    return Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@").at(-1) ?? "", outcome]));
  } finally {
    mock.timers.reset();
    await peer.close();
  }
}

const reported: OwnerReceiptView = {
  stage: "receipt-reported",
  receiptAt: FIXED_NOW - CHOICE_LEAD_MS,
  deletionDate: FIXED_NOW - CHOICE_LEAD_MS + THIRTY_DAYS,
};
const accepted: OwnerReceiptView = { stage: "requested" };

test("a view that shows the reported receipt and no receipt for the unreported request passes", async () => {
  const got = await outcomes(reported, accepted);
  assert.equal(got["P4-3"], "pass", JSON.stringify(got));
  assert.equal(got["S10-revocation-15"], "pass", JSON.stringify(got));
});

test("a view that never shows a receipt does not pass S10-revocation-15", async () => {
  const got = await outcomes(accepted, accepted);
  assert.equal(got["P4-3"], "fail", JSON.stringify(got));
  assert.notEqual(got["S10-revocation-15"], "pass", JSON.stringify(got));
});
