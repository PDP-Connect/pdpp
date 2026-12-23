// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SelectionOutcome } from "../src/harness/adapter.ts";
import { MULTI_INSTANCE_CASES } from "../src/tests/multi-instance.ts";
import { VIEW_CASES } from "../src/tests/views.ts";

test("the unknown-view oracle accepts a recorded client refusal, not an owner-route redirect hint", async () => {
  const candidate = VIEW_CASES.find(({ caseId }) => caseId === "AS-13/unrecognized-view-uri-treated-as-opaque");
  assert.ok(candidate);
  const recorded = { registeredUri: "https://fixture.invalid/cb", location: "https://fixture.invalid/cb?state=synthetic&error=invalid_authorization_details" };
  const assess = async (outcome: SelectionOutcome) => candidate.run({ adapter: {
    selectionFixture: async () => ({ submit: async () => ({ outcome: { status: 201 }, choose: async () => ({ refusal: { outcome } }) }) }),
  } } as never);
  assert.equal((await assess({ status: 302, redirect: recorded })).outcome, "pass");
  assert.equal((await assess({ status: 302, redirect: { ...recorded, provenance: "owner-route" } })).outcome, "inconclusive");
  assert.equal((await assess({ status: 302 })).outcome, "inconclusive");
});

test("the fan-in case names its missing grant if the selection answered without refusal", async () => {
  const candidate = MULTI_INSTANCE_CASES.find(({ caseId }) => caseId === "RS-23/single-record-needs-explicit-instance-for-fan-in");
  assert.ok(candidate);
  const response = { request: { method: "GET", url: "https://fixture.invalid/read" }, response: { status: 200 } };
  const list = { grantIds: [], evidence: response };
  const outcome = await candidate.run({ adapter: {
    issueMultiInstanceGrant: async () => null,
    fanInSelectionAttempt: async () => ({ refusal: response, grantsBefore: list, grantsAfter: list, instanceIds: ["one", "two"], stream: "sample" }),
  } } as never);
  assert.equal(outcome.outcome, "not-run");
  if (outcome.outcome === "not-run") assert.equal(outcome.reason.code, "fixture:issued-fan-in-grant");
  // The same accepted request, refused on the owner's page with a client error, is a refusal; one with no status is not a decision.
  const shown = (refusedOnPage: Record<string, unknown>) => candidate.run({ adapter: {
    issueMultiInstanceGrant: async () => null,
    fanInSelectionAttempt: async () => ({ refusal: response, refusedOnPage: { via: "owner-page", ...refusedOnPage }, grantsBefore: list, grantsAfter: list, instanceIds: ["one", "two"], stream: "sample" }),
  } } as never);
  assert.equal((await shown({ stage: "review", kind: "http", status: 400, code: "invalid_request" })).outcome, "not-applicable");
  assert.equal((await shown({})).outcome, "inconclusive");
  // A refusal sent back to the app by redirect is decided by the error it carried, not by the redirect's status.
  const sentBack = (status: number, refusedWith?: string) => candidate.run({ adapter: {
    issueMultiInstanceGrant: async () => null,
    fanInSelectionAttempt: async () => ({ refusal: { ...response, response: { status } }, ...(refusedWith && { refusedWith }), grantsBefore: list, grantsAfter: list, instanceIds: ["one", "two"], stream: "sample" }),
  } } as never);
  assert.equal((await sentBack(302, "invalid_authorization_details")).outcome, "not-applicable");
  assert.equal((await sentBack(302, "temporarily_unavailable")).outcome, "inconclusive");
  assert.equal((await sentBack(302)).outcome, "inconclusive");
});
