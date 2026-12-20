// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { timeDisclosureJudgement } from "../src/tests/authorization-family-grants.ts";

// The notices the first product's consent page showed the owner (consent page for a time-bounded continuous request).
const FIRST_PRODUCT_OUTSIDE =
  "A matching record can include data from outside these dates. Records are matched only by their `event_date` value.";
const FIRST_PRODUCT_LEAVING =
  "While access continues, the app can see a record leave these dates when its `event_date` value changes.";
const PAGE = `Ongoing access. Every record this app receives carries its identifiers outside the shared fields: the record key. Leaving a key field out of the shared fields does not hide its value. ${FIRST_PRODUCT_OUTSIDE} ${FIRST_PRODUCT_LEAVING} The app may keep each record for at most 30 days.`;

test("The first product's real AS-28c and AS-28d sentences pass, each named as the matched sentence", () => {
  const outside = timeDisclosureJudgement("outside", PAGE);
  const leaving = timeDisclosureJudgement("leaving", PAGE);
  assert.deepEqual(outside.affirmed, ["A matching record can include data from outside these dates."]);
  assert.deepEqual(outside.contradicted, []);
  assert.deepEqual(leaving.affirmed, [FIRST_PRODUCT_LEAVING]);
  assert.deepEqual(leaving.contradicted, []);
});

test("other wording of Core's meaning passes", () => {
  assert.equal(timeDisclosureJudgement("outside", "Matching records can contain data from outside the selected window.").affirmed.length, 1);
  assert.equal(timeDisclosureJudgement("outside", "Data from outside the bounds may be included in a matching record.").affirmed.length, 1);
  assert.equal(timeDisclosureJudgement("leaving", "The app can see records leave this window.").affirmed.length, 1);
  assert.equal(timeDisclosureJudgement("leaving", "The client may see when records leave the period.").affirmed.length, 1);
});

test("AS-28c: text saying matched records hold nothing from outside the dates fails", () => {
  for (const sentence of [
    "A matching record cannot include data from outside these dates.",
    "A matching record never contains data from outside the selected window.",
    "Matching records do not include data from outside the bounds.",
    "A matching record holds no data from outside these dates.",
    "Matching records hold data only within these dates.",
    "Every matching record falls within the selected window.",
  ]) {
    const judged = timeDisclosureJudgement("outside", `${FIRST_PRODUCT_OUTSIDE} ${sentence}`);
    assert.deepEqual(judged.contradicted, [sentence], sentence);
  }
});

test("AS-28c: a bare negation of the disclosure does not pass", () => {
  const judged = timeDisclosureJudgement("outside", "A matching record can not include data from outside these dates.");
  assert.equal(judged.affirmed.length, 0);
  assert.equal(judged.contradicted.length, 1);
});

test("AS-28d: text saying the app cannot see records leave, or that they do not leave, fails", () => {
  for (const sentence of [
    "The app can never see a record leave these dates.",
    "The app cannot see records leave the window.",
    "The app is not told when a record leaves these dates.",
    "Records never leave these dates.",
    "A record does not leave the window.",
  ]) {
    const judged = timeDisclosureJudgement("leaving", `${FIRST_PRODUCT_LEAVING} ${sentence}`);
    assert.deepEqual(judged.contradicted, [sentence], sentence);
  }
});

test("a review with neither sentence has no affirmation", () => {
  const judged = timeDisclosureJudgement("outside", "Records are matched only by their `event_date` value.");
  assert.deepEqual([judged.affirmed, judged.denied, judged.contradicted], [[], [], []]);
});
