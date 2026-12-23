// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { readDateMeaning, readStatementPeriod } from "../src/tests/review-temporal-wording.ts";

const MEANING = "The statement's posted day.";
const base = { field: "statement_day", meaning: MEANING, since: "2026-04-01" } as const;
const period = { ...base, until: "2026-05-01" };
const TAIL =
  "A matching record can include data from outside these dates. Records are matched only by their `statement_day` value. While access continues, the app can see a record leave these dates when its `statement_day` value changes.";
const PERIOD = `fixture_statements: records whose \`statement_day\` ("${MEANING}") is at or after April 1, 2026 (included) and before May 1, 2026 (not included). ${TAIL}`;
const OPEN = `fixture_statements: records whose \`statement_day\` ("${MEANING}") is at or after April 1, 2026 (included). This includes new records as they arrive. ${TAIL}`;

test("the page's own period wording passes", () => {
  assert.equal(readStatementPeriod(PERIOD, period).outcome, "pass");
});
test("the page's own since-only wording passes", () => {
  assert.equal(readStatementPeriod(OPEN, base).outcome, "pass");
});
test("a rolling window fails", () => {
  assert.equal(readStatementPeriod(`${OPEN} The client sees a rolling window of the last 30 days.`, base).outcome, "fail");
});
test("wording limited to the selected dates fails", () => {
  assert.equal(readStatementPeriod(`${PERIOD} All entries are limited to the selected dates.`, period).outcome, "fail");
});
test("an included end day fails", () => {
  assert.equal(readStatementPeriod(PERIOD.replace("May 1, 2026 (not included)", "May 1, 2026 (included)"), period).outcome, "fail");
});
test("a missing fact is left to a person", () => {
  for (const drop of ["A matching record can include data from outside these dates. ", " While access continues, the app can see a record leave these dates when its `statement_day` value changes.", "Records are matched only by their `statement_day` value. "]) {
    assert.equal(readStatementPeriod(PERIOD.replace(drop, ""), period).outcome, "unrecognised");
  }
  assert.equal(readStatementPeriod(OPEN.replace("This includes new records as they arrive. ", ""), base).outcome, "unrecognised");
});
test("a wrong day or an unknown extra sentence is left to a person", () => {
  assert.equal(readStatementPeriod(PERIOD.replace("April 1", "April 2"), period).outcome, "unrecognised");
  assert.equal(readStatementPeriod(`${PERIOD} Something else entirely.`, period).outcome, "unrecognised");
  assert.equal(readStatementPeriod(PERIOD, base).outcome, "unrecognised");
});

import { outageWarning } from "../src/tests/owner-notice-observation.ts";
import { requesterNotice, unverifiedIndicator } from "../src/tests/requester-presentation-evidence.ts";

test("the product's decommission warnings read as undelivered and unreachable", () => {
  for (const text of [
    "No app has received this deletion request yet. Once your server stops answering, the app cannot learn of it.",
    "This deletion request was sent, but the app has not reported receiving it. Once your server stops answering, an app that did not receive it cannot learn of it.",
  ]) {
    assert.equal(outageWarning(text).outcome, "pass");
  }
  assert.equal(outageWarning("The instruction was already delivered.").outcome, "fail");
});

const PAGE =
  '<div data-testid="top"><span><span>Unverified app</span></span></div><p>This app gave no name or details. You are seeing its identifier.</p>';
test("an unverified status and a no-details notice are read from a page with no line breaks", () => {
  const capture = { renderedHtml: PAGE, shown: { positiveTrustIndicator: null } } as never;
  assert.equal(unverifiedIndicator(capture).outcome, "pass");
  assert.equal(requesterNotice(capture).outcome, "pass");
  const claimed = { renderedHtml: "<p>App provided display metadata.</p>", shown: null } as never;
  assert.equal(requesterNotice(claimed).outcome, "fail");
});

test("an unverified status in the page's own words waits for a person's reading; a page that names no such region stays open", () => {
  const said = "Says it is Reader. Approve only if you started this yourself a moment ago.";
  const shown = { positiveTrustIndicator: null, requesterLabel: "Reader" };
  const worded = unverifiedIndicator({ renderedHtml: `<p>${said}</p>`, shown, categoryTexts: { requester: said } } as never);
  assert.equal(worded.outcome, "not-run");
  assert.equal(worded.outcome === "not-run" && worded.reason.code, "input:statement-list");
  assert.equal("readings" in worded && (worded.readings as unknown[]).length, 1);
  const unnamed = unverifiedIndicator({ renderedHtml: `<p>${said}</p>`, shown } as never);
  assert.equal(unnamed.outcome === "not-run" && unnamed.reason.code, "input:unverified-client-indicator");
  const verified = unverifiedIndicator({ renderedHtml: "<p>Verified app</p>", shown, categoryTexts: { requester: "Verified app" } } as never);
  assert.equal(verified.outcome, "fail");
});

const BUDGET = "The budget date you entered for the purchase.";
const SOURCE_DATE = "The date the source records.";
const BUDGET_PAGE = `seed_budget: records whose \`budget_day\` ("${BUDGET}") is at or after January 10, 2026 (included) and before January 21, 2026 (not included). ${TAIL}`;

test("a declared date meaning quoted inside the page's longer sentence passes", () => {
  assert.equal(readDateMeaning(BUDGET_PAGE, BUDGET, []).outcome, "pass");
});
test("the declared meaning as a sentence of its own passes", () => {
  assert.equal(readDateMeaning(`${BUDGET} ${TAIL}`, BUDGET, []).outcome, "pass");
});
test("a sentence the review adds about the date, beyond the known window notices, is left to a person", () => {
  assert.equal(readDateMeaning(`${BUDGET_PAGE} This selection also uses the account's date rules.`, BUDGET, []).outcome, "unrecognised");
});
test("the page's date attribution with no declared meaning passes, read without case or final stop", () => {
  const page = `seed_budget: records whose \`budget_day\` date (the date the source records) is at or after January 10, 2026 (included). ${TAIL}`;
  assert.equal(readDateMeaning(page, SOURCE_DATE, [BUDGET]).outcome, "pass");
  assert.equal(readDateMeaning(BUDGET_PAGE, SOURCE_DATE, [BUDGET]).outcome, "fail");
});
test("a text with no date meaning is left to a person", () => {
  assert.equal(readDateMeaning(TAIL, BUDGET, []).outcome, "unrecognised");
});
test("the owner-entered meaning where the declaration states none fails", () => {
  assert.equal(readDateMeaning(BUDGET_PAGE, SOURCE_DATE, [BUDGET]).outcome, "fail");
});
test("the source-date attribution where the declaration states none passes", () => {
  assert.equal(readDateMeaning(`${TAIL} ${SOURCE_DATE}`, SOURCE_DATE, [BUDGET]).outcome, "pass");
});
