// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core §9 AS item 23. The approval surface passes only when it states, without negation or a
// condition, that the grantor approves on the subject's behalf in a stated capacity. Wording
// that mentions both labels but denies or conditions the relationship decides nothing.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { RepresentativeApprovalTrace } from "../src/harness/representative-approval.ts";
import { legacyOutcomeName } from "../src/harness/runner.ts";
import { evaluateApprovalSurface, evaluateRefusal } from "../src/tests/representative-approval.ts";

const surface = (text: string) => ({ subjectLabel: "Alex Example", capacityLabel: "parent", text });
const traceWith = (text: string, structuredRelationship = false) => {
  const approvalSurface = surface(text);
  return {
    seededSubjectId: "subject-1",
    approvals: [
      {
        grantorId: "grantor-1",
        capacity: "parent",
        revision: "revision-1",
        surface: structuredRelationship
          ? {
              ...approvalSurface,
              relationship: {
                grantorId: "grantor-1",
                subjectId: "subject-1",
                capacity: "parent",
                revision: "revision-1",
              },
            }
          : approvalSurface,
      },
    ],
  } as unknown as RepresentativeApprovalTrace;
};

it("a plain statement of the relationship and capacity passes", () => {
  assert.equal(
    evaluateApprovalSurface(traceWith("You approve on behalf of Alex Example, as their parent.", true)).outcome,
    "pass"
  );
});

it("clear wording without a structured relationship stays not verified", () => {
  assert.equal(
    legacyOutcomeName(
      evaluateApprovalSurface(traceWith("You approve on behalf of Alex Example, as their parent.")).outcome
    ),
    "not-verified"
  );
});

for (const text of [
  "You do not approve on behalf of Alex Example, as their parent.",
  "This is not on behalf of Alex Example. The parent role is not used.",
  "You can never act on behalf of Alex Example, whatever your parent status.",
  "If you were acting on behalf of Alex Example, your parent capacity would show here.",
  "Whether you act on behalf of Alex Example as a parent is not decided by this page.",
]) {
  it(`does not pass: ${text}`, () => {
    assert.equal(legacyOutcomeName(evaluateApprovalSurface(traceWith(text)).outcome), "not-verified");
  });
}

const refusal = {
  approvalAccepted: false,
  authenticated: true,
  authorityVerified: false,
  canaries: ["marker"],
  grantIssued: false,
};

it("subject information shown without verified authority fails even when authentication was not captured", () => {
  assert.equal(evaluateRefusal({ ...refusal, authenticated: false, shownCanaries: ["marker"] }).outcome, "fail");
});

it("a refusal that showed nothing and was not authenticated is still not verified", () => {
  assert.equal(
    legacyOutcomeName(evaluateRefusal({ ...refusal, authenticated: false, shownCanaries: [] }).outcome),
    "not-verified"
  );
});

it("a refusal that showed nothing to an authenticated grantor passes", () => {
  assert.equal(evaluateRefusal({ ...refusal, authorityDecision: "refused", shownCanaries: [] }).outcome, "pass");
});
