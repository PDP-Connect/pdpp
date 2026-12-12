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
export type ShownDateCause =
  | "ps-date-not-utc"
  | "shown-date-mismatch"
  | "shown-date-moved-on-repeat"
  | "shown-date-without-server-date";

export type DeletionDateJudgement =
  | { readonly decided: false; readonly missing: string }
  | {
      readonly decided: true;
      readonly receiptBasis: readonly ReceiptBasisCause[];
      /**
       * A date was seen after the accepted receipt, on the server or the page. Without one, "no date before receipt"
       * cannot be told from a reader that never sees a date, so the receipt basis is not shown by this run.
       */
      readonly dateSeenAfterReceipt: boolean;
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
const UTC_INSTANT = /^(?<day>\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
/**
 * A deletion deadline in the entry's text: a form of "delete" followed, within the same clause, by "by", "due" or
 * "before" and a date. An ISO day is read; a date written with a month name is a deadline this reader cannot compare.
 * "Deletion is due 30 days after ..." names no date and is not a deadline.
 */
const DEADLINE = new RegExp(
  `\\bdelet(?:e|ed|ion)\\b[^.;·]{0,30}?\\b(?:by|due|before)\\s+(?:(?<iso>\\d{4}-\\d{2}-\\d{2})\\b|(?<named>\\d{1,2}\\s+${MONTH}|${MONTH}\\s+\\d{1,2}\\b))`,
  "giu"
);
const TAG_NAME = /^<(?<name>[a-zA-Z][\w-]*)/u;

function visibleText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/gu, "")
    .replace(/<(?<tag>script|style|template)\b[\s\S]*?<\/\k<tag>>/giu, " ")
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
 * pdpp-grants-screen.tsx), up to its matching close tag. The HTML is a browser serialisation, which always quotes
 * attributes with double quotes; the closing quote keeps grt_1 from matching grt_10.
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

/** What the grant's erasure entry tells the owner about the deletion deadline. */
export type ShownDeadline =
  | { readonly kind: "none" }
  | { readonly kind: "day"; readonly day: string }
  /** A deadline in a form this reader cannot compare (a month name, or two different days). */
  | { readonly kind: "unreadable"; readonly text: string };

/** The deadline the grant's erasure entry shows; undefined when the page has no erasure entry for the grant. */
export function shownDeadline(html: string, grantId: string): ShownDeadline | undefined {
  const block = erasureBlockText(html, grantId);
  if (block === undefined) {
    return undefined;
  }
  const found = [...block.matchAll(DEADLINE)];
  if (found.length === 0) {
    return { kind: "none" };
  }
  const days = new Set(found.map((match) => match.groups?.iso));
  const [day] = days;
  return days.size === 1 && day !== undefined
    ? { kind: "day", day }
    : { kind: "unreadable", text: found.map((match) => match[0]).join(" | ") };
}

/** The YYYY-MM-DD the owner is told the data must be deleted by, or undefined when the entry shows no readable day. */
export function shownDeletionDate(html: string, grantId: string): string | undefined {
  const shown = shownDeadline(html, grantId);
  return shown?.kind === "day" ? shown.day : undefined;
}

/** A UTC instant whose calendar day exists (2027-02-31 does not). */
function utcInstant(value: string): boolean {
  const day = UTC_INSTANT.exec(value)?.groups?.day;
  const at = Date.parse(value);
  return day !== undefined && Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === day;
}

/** Two server values name the same instant, or are both absent. "…00Z" and "…00.000Z" are the same instant. */
function sameInstant(a: string | undefined, b: string | undefined): boolean {
  return a === undefined || b === undefined
    ? a === b
    : Date.parse(a) === Date.parse(b) && Number.isFinite(Date.parse(a));
}

const MOMENTS = ["beforeReceipt", "afterReceipt", "afterRepeat"] as const;
const MOMENT_NAME = {
  beforeReceipt: "before any receipt",
  afterReceipt: "after the first receipt",
  afterRepeat: "after the repeated receipt",
};

/**
 * Judge one run. Before receipt neither the server nor the page carries a date. After it, the server's date is the
 * first reported receipt plus the deletion bound, and a repeated report moves it nowhere. The page shows the date
 * part without converting zones, so the server's value must be a UTC instant and the page must show exactly its first
 * ten characters, before and after the repeat. Every read must show the grant's erasure entry, in a form this reader
 * can compare; otherwise nothing is decided.
 */
export function judgeDeletionDate(run: DeletionDateRun): DeletionDateJudgement {
  if (run.firstReceipt === undefined || !Number.isFinite(Date.parse(run.firstReceipt))) {
    return {
      decided: false,
      missing: "An accepted received report from the client for the grant, with its reported_at.",
    };
  }
  const deadlines = readDeadlines(run);
  if ("missing" in deadlines) {
    return { decided: false, missing: deadlines.missing };
  }
  const { ps } = run.afterReceipt;
  const shown = dayOf(deadlines.afterReceipt);
  const receiptBasis = receiptBasisCauses(run, run.firstReceipt, deadlines.beforeReceipt);
  const causes = shownDateCauses(ps, shown, dayOf(deadlines.afterRepeat));
  const judged = {
    decided: true as const,
    receiptBasis,
    dateSeenAfterReceipt: ps !== undefined || shown !== undefined,
  };
  if (causes.length > 0) {
    return { ...judged, shownDate: { outcome: "fail", causes } };
  }
  if (ps === undefined) {
    return { ...judged, shownDate: { outcome: "no-server-date" } };
  }
  if (shown === undefined) {
    return { ...judged, shownDate: { outcome: "not-shown", ps } };
  }
  return { ...judged, shownDate: { outcome: "pass", shown, ps } };
}

type Moment = (typeof MOMENTS)[number];

/** Each read's deadline, or what is missing: an entry absent at any moment, or an unreadable date after receipt. */
function readDeadlines(run: DeletionDateRun): Record<Moment, ShownDeadline> | { readonly missing: string } {
  const deadlines: Partial<Record<Moment, ShownDeadline>> = {};
  for (const moment of MOMENTS) {
    const shown = shownDeadline(run[moment].html, run.grantId);
    if (shown === undefined) {
      return { missing: `The owner page's erasure entry for the grant ${MOMENT_NAME[moment]}.` };
    }
    if (shown.kind === "unreadable" && moment !== "beforeReceipt") {
      return {
        missing: `A deletion date on the owner page ${MOMENT_NAME[moment]} in a form this suite compares (it shows "${shown.text}").`,
      };
    }
    deadlines[moment] = shown;
  }
  return deadlines as Record<Moment, ShownDeadline>;
}

const dayOf = (shown: ShownDeadline) => (shown.kind === "day" ? shown.day : undefined);

function receiptBasisCauses(run: DeletionDateRun, firstReceipt: string, before: ShownDeadline): ReceiptBasisCause[] {
  const causes: ReceiptBasisCause[] = [];
  if (run.beforeReceipt.ps !== undefined) {
    causes.push("ps-date-before-receipt");
  }
  if (before.kind !== "none") {
    causes.push("shown-date-before-receipt");
  }
  const { ps } = run.afterReceipt;
  if (ps !== undefined && Date.parse(ps) !== Date.parse(firstReceipt) + DELETION_BOUND_MS) {
    causes.push("ps-date-not-from-receipt");
  }
  if (!sameInstant(run.afterRepeat.ps, ps)) {
    causes.push("ps-date-moved-on-repeat");
  }
  return causes;
}

function shownDateCauses(
  ps: string | undefined,
  shown: string | undefined,
  repeated: string | undefined
): ShownDateCause[] {
  const causes: ShownDateCause[] = [];
  if (ps !== undefined && !utcInstant(ps)) {
    causes.push("ps-date-not-utc");
  }
  if (shown !== undefined && ps === undefined) {
    causes.push("shown-date-without-server-date");
  } else if (shown !== undefined && shown !== ps?.slice(0, 10)) {
    causes.push("shown-date-mismatch");
  }
  if (repeated !== shown) {
    causes.push("shown-date-moved-on-repeat");
  }
  return causes;
}
