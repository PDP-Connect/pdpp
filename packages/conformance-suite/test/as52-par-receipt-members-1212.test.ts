// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// 6.12-24 (Core 1232): acceptance of a pushed request must not assert that an owner can approve it. The AS-52 pushed
// case reads every member of both accepted receipts, so its pass decides the record instead of standing as a suite gap.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationPrivacyTranscript } from "../src/harness/adapter.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES } from "../src/tests/authorization-review-privacy.ts";

const CASE_ID = "AS-52/pushed-request-captures-are-owner-independent";
const scenario = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ caseId }) => caseId === CASE_ID);
assert.ok(scenario);

const receipt = (uri: string, extra: Record<string, unknown> = {}): AuthorizationPrivacyTranscript => ({
  status: 201,
  headers: { "content-type": "application/json" },
  body: { request_uri: `urn:ietf:params:oauth:request_uri:${uri}`, expires_in: 60, ...extra },
  transactionStates: [],
});

const run = (eligible: AuthorizationPrivacyTranscript, ineligible: AuthorizationPrivacyTranscript) =>
  scenario.run({
    adapter: { authorizationPrivacyFixture: () => Promise.resolve({ pushed: { eligible, ineligible } }) },
  } as unknown as CaseContext);

test("two receipts with only request_uri and expires_in pass", async () => {
  assert.equal((await run(receipt("abcdefgh"), receipt("ijklmnop"))).outcome, "pass");
});

test("a receipt member outside RFC 9126 is left Not run for a reading, naming the member, never passed", async () => {
  const claim = { owner_can_approve: true };
  const verdict = await run(receipt("abcdefgh", claim), receipt("ijklmnop", claim));
  assert.equal(verdict.outcome, "not-run");
  assert.match(JSON.stringify(verdict), /review:par-receipt-members/u);
  assert.match(JSON.stringify(verdict), /owner_can_approve/u);
});

test("6.12-24 is decided by the case's own verdict, not held as a distinct suite gap", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const entry = plan.entries.find(({ record }) => record.id === "6.12-24");
  assert.ok(entry?.kind === "cases");
  const item = entry.cases.find(({ legacy }) => legacy?.caseId === CASE_ID);
  assert.ok(item?.legacy);
  assert.equal(item.legacy.partial, undefined);
});
