// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { observeGrantExpiry } from "../src/harness/authorization-expiry.ts";
import { issueFixtureExpiry, selectFixtureExpiry } from "../src/harness/standins/authorization-expiry.ts";

const CLOCK = Date.parse("2026-12-01T12:00:00.000Z");
const POLICY_ONLY = { policyExpiry: true, offersOwnerExpiry: false };
const EXPIRY = "2026-12-01T13:00:00.000Z";

test("policy expiry agrees with the issued grant without any owner input", () => {
  const selected = selectFixtureExpiry(CLOCK, POLICY_ONLY, undefined);
  assert.equal(selected?.expiry, EXPIRY);
  assert.equal(selectFixtureExpiry(CLOCK, POLICY_ONLY, EXPIRY), null);
  assert.deepEqual(observeGrantExpiry(EXPIRY, { expires_at: issueFixtureExpiry(selected?.expiry) }), {
    review: "pass",
    grant: "pass",
  });
});

test("an exact issuance-side expiry fault fails the grant facet, not the visible-review facet", () => {
  const selected = selectFixtureExpiry(CLOCK, POLICY_ONLY, undefined);
  assert.deepEqual(observeGrantExpiry(EXPIRY, { expires_at: issueFixtureExpiry(selected?.expiry, "6.16-13") }), {
    review: "pass",
    grant: "fail",
  });
  assert.deepEqual(observeGrantExpiry(EXPIRY, { expires_at: issueFixtureExpiry(selected?.expiry, "7.3-4") }), {
    review: "pass",
    grant: "fail",
  });
});

test("a grant expiry without a shown expiry fails the review facet", () => {
  assert.deepEqual(observeGrantExpiry(null, { expires_at: EXPIRY }), { review: "fail", grant: "unobserved" });
});

test("only two observed absences establish that the conditional duty does not apply", () => {
  assert.deepEqual(observeGrantExpiry(null, {}), { review: "not-applicable", grant: "not-applicable" });
  assert.deepEqual(observeGrantExpiry(undefined, {}), { review: "unobserved", grant: "unobserved" });
  assert.deepEqual(observeGrantExpiry(EXPIRY, undefined), { review: "unobserved", grant: "unobserved" });
  assert.deepEqual(observeGrantExpiry(null, { expires_at: null }), { review: "unobserved", grant: "unobserved" });
});

test("same instant in another offset passes; invalid terms are not an absence", () => {
  assert.deepEqual(observeGrantExpiry("2026-12-01T08:00:00-05:00", { expires_at: EXPIRY }), {
    review: "pass",
    grant: "pass",
  });
  assert.deepEqual(observeGrantExpiry(EXPIRY, { expires_at: null }), { review: "pass", grant: "fail" });
});

test("an offered owner choice and an explicit representative fixture choice are preserved", () => {
  assert.equal(selectFixtureExpiry(CLOCK, { offersOwnerExpiry: true }, EXPIRY)?.expiry, EXPIRY);
  assert.equal(selectFixtureExpiry(CLOCK, POLICY_ONLY, EXPIRY, true)?.expiry, EXPIRY);
  assert.equal(selectFixtureExpiry(CLOCK, { offersOwnerExpiry: false }, undefined)?.expiry, undefined);
});
