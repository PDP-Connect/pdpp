// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Every authorization case judges a request by the server's final answer. A server that answers with a sign-in step or a
// pushed-request receipt and decides only afterwards (Core 1218, 1222; RFC 9126 §2.1) is judged by what it finally does
// once the owner has signed in and approved: a code correlated to this attempt is an acceptance, invalid_authorization_details
// is the required refusal, any other final error is a refusal of the wrong kind, and a transaction that cannot be finished
// decides nothing. These tests replay the audit's proofs of the raw first-answer sites (K2, K6).

import assert from "node:assert/strict";
import { test } from "node:test";
import { family, reason, recordsOf, TARGET_CAUSE } from "./declaration-deferral-kit.ts";
import { signInThenDecide } from "./final-answer-kit.ts";

const CORRELATED_CODE = /correlated authorization code/u;
const PURPOSE = "AS-6a/authorization-family-extension-purpose";
const PROCESSING = "AS-14a/authorization-family-closed-processing-permissions";
const REGISTRY_PURPOSE = "purposes/reading-list";

const lacksDescription = (details: string) =>
  details.includes(REGISTRY_PURPOSE) &&
  (!details.includes("purpose_description") || details.includes('"purpose_description":" "'));
const completePurpose = (details: string) => details.includes(REGISTRY_PURPOSE) && !lacksDescription(details);
const unsupportedPermission = (details: string) =>
  details.includes("processing_permissions") && !details.includes('"processing_permissions":[]');

const DESCRIPTION_RECORDS = ["AS-6b", "6.R1090-5a", "6.R1090-5b"] as const;
const PURPOSE_ACCEPTANCE_RECORDS = ["AS-6a", "6.R1090-4", "6.R1090-6", "SA-1", "SA-1b"] as const;
const PERMISSION_RECORDS = ["AS-14a", "6.8-1"] as const;

test("an AS that issues a code for a request without its description after sign-in fails AS-6b, 6.R1090-5a and 6.R1090-5b", async () => {
  const records = await recordsOf(PURPOSE, signInThenDecide(family(), lacksDescription, "code"));
  for (const id of DESCRIPTION_RECORDS) {
    assert.equal(records[id]?.outcome, "fail", `${id}: ${reason(records[id])}`);
    assert.match(reason(records[id]), CORRELATED_CODE);
  }
});

test("a sign-in step the suite cannot finish leaves AS-6b, 6.R1090-5a and 6.R1090-5b Not verified, the target's to supply, never Fail", async () => {
  const records = await recordsOf(PURPOSE, signInThenDecide(family(), lacksDescription, "stuck"));
  for (const id of DESCRIPTION_RECORDS) {
    assert.equal(records[id]?.outcome, "not-verified", `${id}: ${reason(records[id])}`);
    assert.match(reason(records[id]), TARGET_CAUSE);
  }
});

test("an AS that refuses a missing description after sign-in is not failed for the redirect or the receipt", async () => {
  const records = await recordsOf(PURPOSE, signInThenDecide(family(), lacksDescription, "refuse"));
  for (const id of DESCRIPTION_RECORDS) {
    assert.notEqual(records[id]?.outcome, "fail", `${id}: ${reason(records[id])}`);
  }
});

for (const after of ["refuse", "stuck"] as const) {
  test(`a permission check decided only after sign-in does not fail AS-14a or 6.8-1 on the redirect or the receipt (${after})`, async () => {
    const records = await recordsOf(PROCESSING, signInThenDecide(family(), unsupportedPermission, after));
    for (const id of PERMISSION_RECORDS) {
      assert.equal(records[id]?.outcome, after === "refuse" ? "pass" : "not-verified", `${id}: ${reason(records[id])}`);
    }
    if (after === "stuck") {
      assert.equal(records["6.8-2"]?.outcome, "not-verified", reason(records["6.8-2"]));
    }
  });
}

test("an AS that issues a code for an unsupported permission after sign-in fails AS-14a, 6.8-1 and 6.8-2", async () => {
  const records = await recordsOf(PROCESSING, signInThenDecide(family(), unsupportedPermission, "code"));
  for (const id of [...PERMISSION_RECORDS, "6.8-2"]) {
    assert.equal(records[id]?.outcome, "fail", `${id}: ${reason(records[id])}`);
  }
});

test("a bare redirect to sign-in is not an acceptance: AS-6a, 6.R1090-4, 6.R1090-6, SA-1 and SA-1b read Not verified", async () => {
  // Core 1218 lets an AS validate after sign-in, so a redirect shows the detail was not rejected only once it is finished.
  const bare = signInThenDecide(family({ pushedRequests: false }), () => true, "stuck");
  const records = await recordsOf(PURPOSE, bare);
  for (const id of PURPOSE_ACCEPTANCE_RECORDS) {
    assert.equal(records[id]?.outcome, "not-verified", `${id}: ${reason(records[id])}`);
    assert.match(reason(records[id]), TARGET_CAUSE);
  }
});

test("an AS that rejects the purpose after sign-in no longer passes the purpose records on a bare redirect", async () => {
  const records = await recordsOf(PURPOSE, signInThenDecide(family(), completePurpose, "refuse-registry"));
  for (const id of PURPOSE_ACCEPTANCE_RECORDS) {
    assert.equal(records[id]?.outcome, "fail", `${id}: ${reason(records[id])}`);
  }
});

test("a refusal of the purpose with no registry reason may be the AS's own policy: Not verified, not Fail", async () => {
  const records = await recordsOf(PURPOSE, signInThenDecide(family(), completePurpose, "refuse"));
  for (const id of PURPOSE_ACCEPTANCE_RECORDS) {
    assert.equal(records[id]?.outcome, "not-verified", `${id}: ${reason(records[id])}`);
  }
});

test("an AS that issues a code for the complete purpose once the owner signs in and approves passes the purpose records", async () => {
  const records = await recordsOf(PURPOSE, signInThenDecide(family(), completePurpose, "code"));
  for (const id of PURPOSE_ACCEPTANCE_RECORDS) {
    assert.notEqual(records[id]?.outcome, "fail", `${id}: ${reason(records[id])}`);
    assert.notEqual(records[id]?.outcome, "not-verified", `${id}: ${reason(records[id])}`);
  }
});

// The retention-duration case (7.24-3, 7.24-2) sends an invalid duration beside a P7D control. A server that takes the
// invalid one in and decides after sign-in is judged by that final answer, not by the receipt or the redirect (K3).
const RETENTION = "7.24-3/authorization-family-retention-duration-is-whole-days";
const invalidDuration = (details: string) => details.includes("max_duration") && !details.includes('"P7D"');

for (const after of ["refuse", "stuck", "code"] as const) {
  test(`an invalid retention duration decided only after sign-in (${after}) is judged by the final answer`, async () => {
    const records = await recordsOf(RETENTION, signInThenDecide(family(), invalidDuration, after));
    const expected = { refuse: "pass", stuck: "not-verified", code: "fail" }[after];
    assert.equal(records["7.24-3"]?.outcome, expected, reason(records["7.24-3"]));
  });
}
