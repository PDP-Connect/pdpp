// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Section 9 C4.owner-deletion-date on the owner's own page. After an erasure instruction is delivered and before any
// received report, the owner display shows no receipt-based deletion date (7.18-30); once the client reports receipt,
// a date the display shows is measured from the reported first receipt (7-1654-1, a MAY). The adapter returns the page
// the owner sees and the Personal Server's `deletion_due_by` exactly as served; this module judges them. It reads exact
// strings only. Whether the page tells stop-use apart from deletion is a separate reader's recorded reading.

/** One moment of the run: the server's owner-view value and the owner's page read at the same time. */
export interface DeletionDateCapture {
  /** The owner's page as rendered (DOM serialisation or server HTML). */
  readonly html: string;
  /** The grant's `deletion_due_by` in the server's owner answer, exactly as served; absent when not sent. */
  readonly ps?: string;
}

export interface DeletionDateRun {
  /** After the first received report. */
  readonly afterReceipt: DeletionDateCapture;
  /** After the client reports receipt again with a later `reported_at`. The first receipt stands, so nothing may move. */
  readonly afterRepeat: DeletionDateCapture;
  /** Delivered to the client, no received report yet. */
  readonly beforeReceipt: DeletionDateCapture;
  /** The `reported_at` of the client's first received report, when the server accepted it. */
  readonly firstReceipt?: string;
  readonly grantId: string;
}

/** Departures from 7.18-30: a deadline the server or page shows that is not measured from the first reported receipt. */
export type ReceiptBasisCause =
  | "ps-date-before-receipt"
  | "shown-date-before-receipt"
  | "ps-date-not-from-receipt"
  | "ps-date-moved-on-repeat";

/** Departures from 7-1654-1: the date the page shows is not the server's date for that receipt. */
export type ShownDateCause = "ps-date-not-utc" | "shown-date-mismatch" | "shown-date-moved-on-repeat";

export type DeletionDateJudgement =
  | { readonly decided: false; readonly missing: string }
  | {
      readonly decided: true;
      readonly receiptBasis: readonly ReceiptBasisCause[];
      readonly shownDate:
        | { readonly outcome: "pass"; readonly shown: string; readonly ps: string }
        | { readonly outcome: "fail"; readonly causes: readonly ShownDateCause[] }
        /** The server sent a date and the page shows none: the MAY is not used; a product finding, not a fail. */
        | { readonly outcome: "not-shown"; readonly ps: string }
        /** The server sent no date after an accepted receipt, so there is nothing to compare the page with. */
        | { readonly outcome: "no-server-date" };
    };

/** Core 1556: the longest time from a client's first authenticated receipt of an instruction to the end of deletion. */
export const DELETION_BOUND_MS = 30 * 24 * 60 * 60 * 1000;
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;
const SHOWN_DATE = /must be deleted by (?<day>\d{4}-\d{2}-\d{2})\b/u;
const TAG_NAME = /^<(?<name>[a-zA-Z][\w-]*)/u;

function visibleText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/gu, "")
    .replace(/<(?:script|style)\b[\s\S]*?<\/(?:script|style)>/gu, " ")
    .replace(/<[^>]*>/gu, " ")
    .replace(/&amp;/gu, "&")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&#39;|&apos;/gu, "'")
    .replace(/&middot;|&#183;/gu, "·")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * The visible text of one grant's erasure block on Account's /apps page, or undefined when the page shows none for
 * that grant. The block is the element carrying `data-testid="pdpp-grant-erasure-<grantId>"` (unity-surfaces
 * pdpp-grants-screen.tsx), up to its matching close tag.
 */
export function erasureBlockText(html: string, grantId: string): string | undefined {
  const at = html.indexOf(`data-testid="pdpp-grant-erasure-${grantId}"`);
  if (at < 0) {
    return undefined;
  }
  const open = html.lastIndexOf("<", at);
  const name = open < 0 ? undefined : TAG_NAME.exec(html.slice(open))?.groups?.name;
  if (name === undefined) {
    return undefined;
  }
  const tags = new RegExp(`<(/?)${name}\\b[^>]*>`, "gu");
  tags.lastIndex = open;
  let depth = 0;
  for (let tag = tags.exec(html); tag !== null; tag = tags.exec(html)) {
    if (tag[1] === "/") {
      depth -= 1;
    } else if (!tag[0].endsWith("/>")) {
      depth += 1;
    }
    if (depth === 0) {
      return visibleText(html.slice(open, tag.index + tag[0].length));
    }
  }
  return undefined;
}

/** The YYYY-MM-DD the owner is told the data must be deleted by, or undefined when the page shows none for the grant. */
export function shownDeletionDate(html: string, grantId: string): string | undefined {
  const block = erasureBlockText(html, grantId);
  return block === undefined ? undefined : SHOWN_DATE.exec(block)?.groups?.day;
}

/**
 * Judge one run. Before receipt neither the server nor the page carries a date. After it, the server's date is the
 * first reported receipt plus the deletion bound, and a repeated report moves it nowhere. The page shows the date
 * part without converting zones, so the server's value must be a UTC instant and the page must show exactly its first
 * ten characters, before and after the repeat.
 */
export function judgeDeletionDate(run: DeletionDateRun): DeletionDateJudgement {
  if (run.firstReceipt === undefined || !Number.isFinite(Date.parse(run.firstReceipt))) {
    return {
      decided: false,
      missing: "An accepted received report from the client for the grant, with its reported_at.",
    };
  }
  if (erasureBlockText(run.beforeReceipt.html, run.grantId) === undefined) {
    return {
      decided: false,
      missing: "The owner page's erasure entry for the grant after delivery and before any receipt.",
    };
  }
  const receiptBasis: ReceiptBasisCause[] = [];
  if (run.beforeReceipt.ps !== undefined) {
    receiptBasis.push("ps-date-before-receipt");
  }
  if (shownDeletionDate(run.beforeReceipt.html, run.grantId) !== undefined) {
    receiptBasis.push("shown-date-before-receipt");
  }
  const { ps } = run.afterReceipt;
  if (ps !== undefined && Date.parse(ps) !== Date.parse(run.firstReceipt) + DELETION_BOUND_MS) {
    receiptBasis.push("ps-date-not-from-receipt");
  }
  if (run.afterRepeat.ps !== ps) {
    receiptBasis.push("ps-date-moved-on-repeat");
  }

  if (ps === undefined) {
    return { decided: true, receiptBasis, shownDate: { outcome: "no-server-date" } };
  }
  const shown = shownDeletionDate(run.afterReceipt.html, run.grantId);
  const causes: ShownDateCause[] = [];
  if (!UTC_INSTANT.test(ps)) {
    causes.push("ps-date-not-utc");
  }
  if (shown !== undefined && shown !== ps.slice(0, 10)) {
    causes.push("shown-date-mismatch");
  }
  if (shownDeletionDate(run.afterRepeat.html, run.grantId) !== shown) {
    causes.push("shown-date-moved-on-repeat");
  }
  if (causes.length > 0) {
    return { decided: true, receiptBasis, shownDate: { outcome: "fail", causes } };
  }
  if (shown === undefined) {
    return { decided: true, receiptBasis, shownDate: { outcome: "not-shown", ps } };
  }
  return { decided: true, receiptBasis, shownDate: { outcome: "pass", shown, ps } };
}
