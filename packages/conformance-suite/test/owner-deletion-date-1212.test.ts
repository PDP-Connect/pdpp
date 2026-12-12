// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeletionDateRun } from "../src/tests/owner-deletion-date.ts";
import {
  erasureBlockText,
  judgeDeletionDate,
  shownDeadline,
  shownDeletionDate,
} from "../src/tests/owner-deletion-date.ts";

const GRANT = "grt_0a1b2c";
const OTHER = "grt_ffff00";

// As Account 683e4de58 renders a grant row on /apps (pdpp-grants-screen.tsx:579-597): the erasure block is a div holding
// the summary paragraph, with the date only when the Personal Server sent one, and the statements list.
const block = (grantId: string, summary: string, due?: string) =>
  `<div data-testid="pdpp-grant-erasure-${grantId}"><p>Deletion request: ${summary}` +
  `${due ? `<!-- --> · must be deleted by <!-- -->${due.slice(0, 10)}` : ""}</p>` +
  `<ul class="unity-card-subtitle"><li>The app must stop using the data by 2026-12-14.</li><li>Deletion is due 30 days after the app reports receipt.</li></ul></div>`;

const page = (...rows: string[]) =>
  `<main><div data-testid="pdpp-grants-list-src"><ul>${rows.map((row) => `<li>${row}</li>`).join("")}</ul></div></main>`;

const SENT_ENTRY = /^Deletion request: sent on 2026-12-12; no receipt reported The app must stop/u;
const RECEIPT = "2026-12-12T09:30:00.000Z";
const DUE = "2027-01-11T09:30:00.000Z";
const SENT = "sent on 2026-12-12; no receipt reported";
const RECEIVED = "receipt reported on 2026-12-12";

const clean = (): DeletionDateRun => ({
  grantId: GRANT,
  beforeReceipt: { html: page(block(GRANT, SENT), block(OTHER, RECEIVED, "2026-01-01T00:00:00Z")) },
  firstReceipt: RECEIPT,
  afterReceipt: { ps: DUE, html: page(block(GRANT, RECEIVED, DUE)) },
  afterRepeat: { ps: DUE, html: page(block(GRANT, RECEIVED, DUE)) },
});

const after = (ps: string | undefined, due: string | undefined) => ({
  afterReceipt: { ...(ps && { ps }), html: page(block(GRANT, RECEIVED, due)) },
  afterRepeat: { ...(ps && { ps }), html: page(block(GRANT, RECEIVED, due)) },
});

test("the erasure block is read for its own grant only, to its matching close tag", () => {
  const html = page(block(GRANT, SENT), block(OTHER, RECEIVED, DUE));
  assert.equal(shownDeletionDate(html, GRANT), undefined);
  assert.equal(shownDeletionDate(html, OTHER), "2027-01-11");
  assert.match(erasureBlockText(html, GRANT) ?? "", SENT_ENTRY);
  assert.equal(erasureBlockText(html, "grt_absent"), undefined);
});

test("no date before receipt, then the receipt-based date shown exactly and unchanged on repeat, passes", () => {
  assert.deepEqual(judgeDeletionDate(clean()), {
    decided: true,
    receiptBasis: [],
    dateSeenAfterReceipt: true,
    shownDate: { outcome: "pass", shown: "2027-01-11", ps: DUE },
  });
});

test("a date before any receipt departs from the receipt basis, by the server and by the page each", () => {
  const verdict = judgeDeletionDate({ ...clean(), beforeReceipt: { ps: DUE, html: page(block(GRANT, SENT, DUE)) } });
  assert.deepEqual(verdict.decided && verdict.receiptBasis, ["ps-date-before-receipt", "shown-date-before-receipt"]);
});

test("a server date not 30 days after the first reported receipt departs from the receipt basis", () => {
  const accepted = "2027-01-11T09:29:00.000Z";
  const verdict = judgeDeletionDate({ ...clean(), ...after(accepted, accepted) });
  assert.deepEqual(verdict.decided && verdict.receiptBasis, ["ps-date-not-from-receipt"]);
  assert.equal(verdict.decided && verdict.shownDate.outcome, "pass");
});

test("a page that shows another day than the server sent fails the shown date as a mismatch", () => {
  const verdict = judgeDeletionDate({
    ...clean(),
    afterReceipt: { ps: DUE, html: page(block(GRANT, RECEIVED, "2027-01-12T00:00:00.000Z")) },
    afterRepeat: { ps: DUE, html: page(block(GRANT, RECEIVED, "2027-01-12T00:00:00.000Z")) },
  });
  assert.deepEqual(verdict, {
    decided: true,
    receiptBasis: [],
    dateSeenAfterReceipt: true,
    shownDate: { outcome: "fail", causes: ["shown-date-mismatch"] },
  });
});

test("a server date with a non-UTC offset fails the shown date even when the page copies its first ten characters", () => {
  const offset = "2027-01-11T04:30:00-05:00";
  const verdict = judgeDeletionDate({ ...clean(), ...after(offset, offset) });
  assert.deepEqual(verdict, {
    decided: true,
    receiptBasis: [],
    dateSeenAfterReceipt: true,
    shownDate: { outcome: "fail", causes: ["ps-date-not-utc"] },
  });
});

test("a page that shows no date while the server sent one is a product finding, not a fail", () => {
  assert.deepEqual(judgeDeletionDate({ ...clean(), ...after(DUE, undefined) }), {
    decided: true,
    receiptBasis: [],
    dateSeenAfterReceipt: true,
    shownDate: { outcome: "not-shown", ps: DUE },
  });
  // No date anywhere after receipt: the run cannot show its reader would see one, so "none before receipt" proves nothing.
  assert.deepEqual(judgeDeletionDate({ ...clean(), ...after(undefined, undefined) }), {
    decided: true,
    receiptBasis: [],
    dateSeenAfterReceipt: false,
    shownDate: { outcome: "no-server-date" },
  });
});

test("a repeated receipt that moves the date departs on each side that moved", () => {
  const later = "2027-01-12T10:00:00.000Z";
  const verdict = judgeDeletionDate({
    ...clean(),
    afterRepeat: { ps: later, html: page(block(GRANT, RECEIVED, later)) },
  });
  assert.deepEqual(verdict, {
    decided: true,
    receiptBasis: ["ps-date-moved-on-repeat"],
    dateSeenAfterReceipt: true,
    shownDate: { outcome: "fail", causes: ["shown-date-moved-on-repeat"] },
  });
});

test("without an accepted receipt or the pre-receipt entry there is nothing to judge", () => {
  const { firstReceipt: _, ...unreported } = clean();
  assert.equal(judgeDeletionDate(unreported).decided, false);
  assert.equal(judgeDeletionDate({ ...clean(), beforeReceipt: { html: page() } }).decided, false);
});

// Review conf-c4date2-suite-read-1212 (Muse): each case below passed or read not-shown before the fix.

test("every read must show the grant's erasure entry: a blank or other grant's page after receipt decides nothing", () => {
  const blank = { ps: DUE, html: "" };
  const other = { ps: DUE, html: page(block(OTHER, RECEIVED, DUE)) };
  assert.equal(judgeDeletionDate({ ...clean(), afterReceipt: blank }).decided, false);
  assert.equal(judgeDeletionDate({ ...clean(), afterRepeat: other }).decided, false);
});

test("with no server date, a page date that appears or moves still fails the shown date", () => {
  const verdict = judgeDeletionDate({
    ...clean(),
    afterReceipt: { html: page(block(GRANT, RECEIVED, "2099-01-01T00:00:00Z")) },
    afterRepeat: { html: page(block(GRANT, RECEIVED, "2099-01-02T00:00:00Z")) },
  });
  assert.deepEqual(verdict.decided && verdict.shownDate, {
    outcome: "fail",
    causes: ["shown-date-without-server-date", "shown-date-moved-on-repeat"],
  });
});

test("other phrasings of the deadline are read, and a date this reader cannot compare decides nothing", () => {
  const entry = (text: string) => `<div data-testid="pdpp-grant-erasure-${GRANT}"><p>${text}</p></div>`;
  assert.deepEqual(shownDeadline(entry("Deletion due 2027-01-11."), GRANT), { kind: "day", day: "2027-01-11" });
  assert.deepEqual(shownDeadline(entry("Delete before 2027-01-11"), GRANT), { kind: "day", day: "2027-01-11" });
  assert.equal(shownDeadline(entry("Must be deleted by 11 January 2027"), GRANT)?.kind, "unreadable");
  assert.equal(shownDeadline(entry("deletion due Jan 11, 2027"), GRANT)?.kind, "unreadable");
  // The statements Account shows on every entry name no date, and the sent-on date is not a deadline.
  assert.deepEqual(
    shownDeadline(
      entry("Deletion request: sent on 2026-12-12. Deletion is due 30 days after the app reports receipt."),
      GRANT
    ),
    { kind: "none" }
  );
  const named = { ps: DUE, html: page(entry("Must be deleted by 11 January 2027")) };
  assert.equal(judgeDeletionDate({ ...clean(), afterReceipt: named, afterRepeat: named }).decided, false);
  const before = judgeDeletionDate({
    ...clean(),
    beforeReceipt: { html: page(entry("Must be deleted by 11 January 2027")) },
  });
  assert.deepEqual(before.decided && before.receiptBasis, ["shown-date-before-receipt"]);
});

test("template text is not shown text, and grt_1 does not read grt_10's entry", () => {
  const html = `<div data-testid="pdpp-grant-erasure-grt_10"><p>must be deleted by 2027-01-11</p></div>`;
  assert.equal(erasureBlockText(html, "grt_1"), undefined);
  const hidden = `<div data-testid="pdpp-grant-erasure-${GRANT}"><p>sent</p><template><p>must be deleted by 2027-01-11</p></template></div>`;
  assert.deepEqual(shownDeadline(hidden, GRANT), { kind: "none" });
});

test("the same instant written two ways has not moved, and an impossible day is not a UTC instant", () => {
  const verdict = judgeDeletionDate({
    ...clean(),
    afterRepeat: { ps: "2027-01-11T09:30:00Z", html: page(block(GRANT, RECEIVED, DUE)) },
  });
  assert.deepEqual(verdict.decided && verdict.receiptBasis, []);
  const impossible = "2027-02-31T00:00:00Z";
  const bad = judgeDeletionDate({ ...clean(), ...after(impossible, impossible) });
  assert.ok(bad.decided && bad.shownDate.outcome === "fail" && bad.shownDate.causes.includes("ps-date-not-utc"));
});
