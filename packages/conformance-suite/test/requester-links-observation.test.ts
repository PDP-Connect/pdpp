// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { retainedLinksVerdict } from "../src/tests/authorization-family-review.ts";

test("requester links: a nameless control must independently show neither link", () => {
  const offered = { policy_uri: "https://client.invalid/privacy", tos_uri: "https://client.invalid/terms" };
  const args = {
    html: "<main>Final review</main>",
    supplied: offered,
    shownLinks: offered,
    retainedDisplay: offered,
    absentDisplay: {},
    absentShownDisplay: undefined,
  };
  assert.equal(retainedLinksVerdict(args).outcome, "not-run");
  assert.equal(retainedLinksVerdict({ ...args, absentLinks: { policy_uri: null } }).outcome, "not-run");
  const control = { ...args, absentLinks: { policy_uri: null, tos_uri: null } } as const;
  assert.equal(retainedLinksVerdict(control).outcome, "pass");
  assert.equal(retainedLinksVerdict({ ...control, absentDisplay: { tos_uri: offered.tos_uri } }).outcome, "fail");
  assert.equal(retainedLinksVerdict({ ...control, shownLinks: { ...offered, tos_uri: null } }).outcome, "not-run");
});
