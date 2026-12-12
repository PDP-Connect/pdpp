// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2736 lets an access token have no expiration and then requires the token response to omit expires_in. A product
// may declare that its tokens always expire, which makes S10-token-security-8 Not applicable. A recorded reply that
// shows a token with no expiry contradicts that declaration and fails the record; without the declaration the same reply
// is the record's own condition holding, judged by its duty, never a failure on that ground.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

const RECORD = requirementRecord("S10-token-security-8");
const { trigger } = RECORD;
assert.ok(trigger.kind === "core-condition");
const CONDITION = { coreLine: trigger.coreLine, condition: trigger.condition };
const CASE = "AS-35/token-family-continuous-token-finite-expiration@S10-token-security-8";
const subject = { id: "as", version: "1", limits: [] };
const suite = { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) };
const ALWAYS_EXPIRE = {
  inapplicable: [
    {
      recordId: RECORD.id,
      condition: CONDITION,
      evidence: [{ source: "the maker's declaration", observation: "Every access token the product issues expires." }] as const,
    },
  ],
};

/** The token response omitted expires_in and introspection omitted exp: no expiry, both omissions as Core requires. */
const noExpiryReply: AssertionResult = {
  caseId: CASE,
  outcome: "pass",
  evidence: [
    {
      source: "POST token endpoint (authorization code)",
      observation: "HTTP 200; Decoded object reply; access_token=present; expires_in=absent.",
    },
  ],
  triggerHeld: CONDITION,
};

const expiryReply: AssertionResult = {
  caseId: CASE,
  outcome: "not-applicable",
  condition: CONDITION,
  evidence: [
    {
      source: "POST token endpoint (authorization code)",
      observation: "HTTP 200; Decoded object reply; access_token=present; expires_in=present.",
    },
  ],
};

function row(result: AssertionResult, declarations?: typeof ALWAYS_EXPIRE) {
  const plan = buildAssessmentPlan({
    roles: [RECORD.role],
    cases: [{ caseId: CASE, requirement: RECORD }],
    records: [RECORD],
    ...(declarations && { declarations }),
  });
  const report = assessPlan({ subject, plan, results: [result], suite });
  return report.records.find(({ record }) => record.id === RECORD.id);
}

test("S10-token-security-8: a reply with no expiry fails the record when the target declares every token expires", () => {
  const declared = row(noExpiryReply, ALWAYS_EXPIRE);
  assert.ok(declared?.state === "selected" && declared.verdict === "fail", JSON.stringify(declared));
  assert.match(JSON.stringify(declared.reasons), /declares that S10-token-security-8 does not apply/u);
});

test("S10-token-security-8: without the declaration a reply with no expiry is never a failure on that ground", () => {
  const undeclared = row(noExpiryReply);
  assert.ok(undeclared?.state === "selected" && undeclared.verdict === "pass", JSON.stringify(undeclared));
});

test("S10-token-security-8: a reply with expiry leaves the declared record Not applicable by observation", () => {
  const declared = row(expiryReply, ALWAYS_EXPIRE);
  assert.ok(
    declared?.state === "not-applicable" && "shownBy" in declared.basis && declared.basis.shownBy === "observation",
    JSON.stringify(declared)
  );
});
