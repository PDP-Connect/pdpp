// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeletionDateRun } from "../src/tests/owner-deletion-date.ts";
import { erasureBlockText, judgeDeletionDate, shownDeletionDate } from "../src/tests/owner-deletion-date.ts";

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
    shownDate: { outcome: "fail", causes: ["shown-date-mismatch"] },
  });
});

test("a server date with a non-UTC offset fails the shown date even when the page copies its first ten characters", () => {
  const offset = "2027-01-11T04:30:00-05:00";
  const verdict = judgeDeletionDate({ ...clean(), ...after(offset, offset) });
  assert.deepEqual(verdict, {
    decided: true,
    receiptBasis: [],
    shownDate: { outcome: "fail", causes: ["ps-date-not-utc"] },
  });
});

test("a page that shows no date while the server sent one is a product finding, not a fail", () => {
  assert.deepEqual(judgeDeletionDate({ ...clean(), ...after(DUE, undefined) }), {
    decided: true,
    receiptBasis: [],
    shownDate: { outcome: "not-shown", ps: DUE },
  });
  assert.deepEqual(judgeDeletionDate({ ...clean(), ...after(undefined, undefined) }), {
    decided: true,
    receiptBasis: [],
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
    shownDate: { outcome: "fail", causes: ["shown-date-moved-on-repeat"] },
  });
});

test("without an accepted receipt or the pre-receipt entry there is nothing to judge", () => {
  const { firstReceipt: _, ...unreported } = clean();
  assert.equal(judgeDeletionDate(unreported).decided, false);
  assert.equal(judgeDeletionDate({ ...clean(), beforeReceipt: { html: page() } }).decided, false);
});
