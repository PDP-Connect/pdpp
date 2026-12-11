// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { unapprovedLogoVerdict } from "../src/tests/authorization-family-review.ts";

const logo = "https://fixture.invalid/logo.png";
const page = "<p>Application name</p>";
const trace = { complete: true, logoPolicy: "denied" as const, requestedUrls: [], visibleIconUrl: null };

test("an HTML mention by itself does not decide whether the owner saw the logo", () => {
  assert.equal(unapprovedLogoVerdict(page + `<!-- ${logo} -->`, logo, trace).outcome, "not-run");
  assert.equal(unapprovedLogoVerdict(page, logo, undefined).outcome, "not-run");
});

test("the complete trace distinguishes ordinary markup from observed display or a request", () => {
  assert.equal(unapprovedLogoVerdict(page, logo, trace).outcome, "pass");
  assert.equal(unapprovedLogoVerdict(page, logo, { ...trace, visibleIconUrl: logo }).outcome, "fail");
  assert.equal(unapprovedLogoVerdict(page, logo, { ...trace, requestedUrls: [logo] }).outcome, "fail");
});
