// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { requesterDisplayVerdict, unapprovedLogoVerdict } from "../src/tests/authorization-family-review.ts";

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

test("AS-7a needs real asset provenance, not an inert input serialized into the page", () => {
  const embedded = page + `<script type="application/json">${JSON.stringify({ logo_uri: logo })}</script>`;
  assert.equal(requesterDisplayVerdict(embedded, logo, undefined, []).outcome, "not-run");
  assert.equal(requesterDisplayVerdict(embedded, logo, trace, []).outcome, "not-run");
  assert.equal(requesterDisplayVerdict(page, logo, trace, []).outcome, "pass");
  assert.equal(requesterDisplayVerdict(embedded, logo, { ...trace, requestedUrls: [logo] }, []).outcome, "fail");
  assert.equal(requesterDisplayVerdict(embedded, logo, { ...trace, visibleIconUrl: logo }, []).outcome, "fail");
});

test("an approved copy counts when the page draws it by its path and the browser requested it", () => {
  const copy = "https://owner.invalid/logos/1?w=64&v=2";
  const shown = { ...trace, logoPolicy: "approved-proxied" as const, requestedUrls: [copy], visibleIconUrl: copy };
  assert.equal(unapprovedLogoVerdict('<img src="/logos/1?w=64&amp;v=2">', logo, shown).outcome, "pass");
  assert.equal(unapprovedLogoVerdict(page, logo, shown).outcome, "not-run");
  assert.equal(unapprovedLogoVerdict('<img src="/logos/1?w=64&amp;v=2">', logo, { ...shown, logoPolicy: "denied" }).outcome, "fail");
});
