// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { requesterDisplayVerdict, unapprovedLogoOnEitherPage, unapprovedLogoVerdict } from "../src/tests/authorization-family-review.ts";
import { witnessedLogoHostHits } from "../src/harness/logo-host-recorder.ts";

const logo = "https://fixture.invalid/logo.png";
const page = "<p>Application name</p>";
const trace = { complete: true, logoPolicy: "denied" as const, requestedUrls: [], visibleIconUrl: null };

test("an address the page only mentions is not a logo it showed, and one its markup would load leaves the check open", () => {
  for (const mention of [`<!-- <img src="${logo}"> -->`, `<p>${logo}</p>`, `<a href="${logo}">the app's logo file</a>`, `<template><img src="${logo}"></template>`]) {
    assert.equal(unapprovedLogoVerdict(page + mention, logo, trace).outcome, "pass", mention);
  }
  for (const loads of [`<img loading="lazy" src="${logo}">`, `<img alt="a > b" data-src='${logo}'>`, `<source srcset="${logo} 2x">`, `<div style="background:url(${logo})"></div>`, `<style>.i{background:url(${logo})}</style>`, `<link rel="icon" href="${logo}">`, `<svg><image href="${logo}"/></svg>`]) {
    assert.equal(unapprovedLogoVerdict(page + loads, logo, trace).outcome, "not-run", loads);
  }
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
  assert.equal(requesterDisplayVerdict(embedded, logo, { ...trace, complete: false }, []).outcome, "not-run");
  assert.equal(requesterDisplayVerdict(embedded, logo, trace, []).outcome, "pass");
  assert.equal(requesterDisplayVerdict(page, logo, trace, []).outcome, "pass");
  assert.equal(requesterDisplayVerdict(embedded, logo, { ...trace, requestedUrls: [logo] }, []).outcome, "fail");
  assert.equal(requesterDisplayVerdict(embedded, logo, { ...trace, visibleIconUrl: logo }, []).outcome, "fail");
});

test("an approved copy counts when the page draws it by its path and the browser requested it", () => {
  const copy = "https://owner.invalid/logos/1?w=64&v=2";
  const shown = { ...trace, logoPolicy: "approved-proxied" as const, requestedUrls: [copy], visibleIconUrl: copy };
  assert.equal(unapprovedLogoVerdict('<img src="/logos/1?w=64&amp;v=2">', logo, shown).outcome, "pass");
  assert.equal(unapprovedLogoVerdict(page, logo, shown).outcome, "not-run");
  assert.equal(unapprovedLogoVerdict('<img src="/logos/1?w=64&amp;v=2">', logo, { ...shown, logoPolicy: "denied" }).outcome, "not-run");
});

test("a server's own monogram image under a denied policy is not a failure, and the client's logo with a new query is", () => {
  const monogram = { ...trace, requestedUrls: ["https://owner.invalid/monogram/A.svg"], visibleIconUrl: "https://owner.invalid/monogram/A.svg" };
  assert.equal(unapprovedLogoVerdict('<img src="/monogram/A.svg">', logo, monogram).outcome, "not-run");
  assert.equal(unapprovedLogoVerdict('<img src="/monogram/A.svg">', logo, monogram, 0).outcome, "pass");
  assert.equal(unapprovedLogoVerdict('<img src="/monogram/A.svg">', logo, monogram,
    witnessedLogoHostHits("same", "same", 0)).outcome, "pass");
  assert.equal(unapprovedLogoVerdict('<img src="/monogram/A.svg">', logo, monogram,
    witnessedLogoHostHits("same", "changed", 0)).outcome, "not-run");
  assert.equal(unapprovedLogoVerdict(page, logo, trace,
    witnessedLogoHostHits(undefined, undefined, 0)).outcome, "pass", "no image shown: the browser trace settles it");
  assert.equal(unapprovedLogoVerdict(page, logo, trace,
    witnessedLogoHostHits("same", "same", 1)).outcome, "fail");
  assert.equal(unapprovedLogoVerdict(page, logo, { ...trace, requestedUrls: [logo] },
    witnessedLogoHostHits(undefined, undefined, 0)).outcome, "fail");
  assert.equal(requesterDisplayVerdict(page, logo, trace, []).outcome, "pass");
  assert.equal(unapprovedLogoVerdict('<img src="/monogram/A.svg">', logo, monogram, 1).outcome, "fail");
  assert.equal(unapprovedLogoVerdict('<img src="/monogram/A.svg">', logo, { ...monogram, complete: false }, 0).outcome, "not-run");
  assert.notEqual(requesterDisplayVerdict('<img src="/monogram/A.svg">', logo, monogram, []).outcome, "fail");
  assert.equal(unapprovedLogoVerdict(page, logo, { ...trace, requestedUrls: [`${logo}?w=64`] }).outcome, "fail");
  assert.equal(unapprovedLogoVerdict(page, logo, { ...trace, visibleIconUrl: `${logo}?w=64` }).outcome, "fail");
  // A logo told apart by its query is not every address under the same path, nor is one at the root of its origin.
  assert.notEqual(unapprovedLogoVerdict(page, `${logo}?id=1`, { ...trace, requestedUrls: [`${logo}?id=2`] }).outcome, "fail");
  assert.notEqual(unapprovedLogoVerdict(page, "https://fixture.invalid/", { ...trace, requestedUrls: ["https://fixture.invalid/?a=1"] }).outcome, "fail");
});

test("a violation on either consent page decides, and the second page only settles what the first leaves open", () => {
  const clean = unapprovedLogoVerdict(page, logo, trace);
  const violation = unapprovedLogoVerdict(page, logo, { ...trace, requestedUrls: [logo] });
  const open = unapprovedLogoVerdict(page, logo, undefined);
  assert.deepEqual([clean.outcome, violation.outcome, open.outcome], ["pass", "fail", "not-run"]);
  assert.equal(unapprovedLogoOnEitherPage(violation, clean).outcome, "fail");
  assert.equal(unapprovedLogoOnEitherPage(clean, violation).outcome, "fail");
  assert.equal(unapprovedLogoOnEitherPage(open, violation).outcome, "fail");
  assert.equal(unapprovedLogoOnEitherPage(open, clean).outcome, "pass");
  assert.equal(unapprovedLogoOnEitherPage(clean, open).outcome, "pass");
  assert.equal(unapprovedLogoOnEitherPage(clean, undefined).outcome, "pass");
});
