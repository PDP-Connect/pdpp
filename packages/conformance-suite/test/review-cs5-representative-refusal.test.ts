// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RepresentativeRefusalTrace } from "../src/harness/representative-approval.ts";
import { legacyOutcomeName } from "../src/harness/runner.ts";
import { evaluateRefusal } from "../src/tests/representative-approval.ts";

const trace = (change: Partial<RepresentativeRefusalTrace>): RepresentativeRefusalTrace => ({
  authenticated: true,
  authorityVerified: false,
  canaries: ["canary-record-title"],
  shownCanaries: [],
  approvalAccepted: false,
  grantIssued: false,
  ...change,
});

test("AS-23 refusal: a shown subject marker fails even when the control metadata is missing", () => {
  assert.equal(
    evaluateRefusal(trace({ authenticated: false, shownCanaries: ["canary-record-title"] })).outcome,
    "fail"
  );
  assert.equal(evaluateRefusal(trace({ canaries: [], shownCanaries: ["canary-record-title"] })).outcome, "fail");
});

test("AS-23 refusal: an authorized grantor seeing markers is not a failure", () => {
  assert.equal(
    legacyOutcomeName(
      evaluateRefusal(trace({ authorityVerified: true, shownCanaries: ["canary-record-title"] })).outcome
    ),
    "not-verified"
  );
});
