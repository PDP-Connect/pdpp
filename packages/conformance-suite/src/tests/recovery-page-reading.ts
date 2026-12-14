// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1806 (7.22-6): before approval the recovery review MUST show the client, source, purpose and issue date of each
// grant. When the owner reads the review on a page, the case judges that page's words, as an owner would understand
// them, against what the server holds:
//   - the source is shown by name, and the name must be the one the server's own record gives for the source id
//     (GET /pdpp/v1/owner/sources). No name is taken from the page's own catalogue or from this suite.
//   - the issue date is shown in a long form ("December 14, 2026"). It must be the same instant as the server's
//     `issued_at` once parsed. Zone rule: a date or time on the page is read as UTC, the zone the page states its dates in
//     (Account formats them with timeZone "UTC"); the server's instant is compared in UTC. A page that shows only a day
//     is compared by that day; one that also shows a time is compared to the minute (to the second when it shows seconds).
//   - the client is shown by the name the server's review gives it, else by its id.
//   - the purpose is shown as the server's description; a bare purpose code may be shown as its last path segment in words.

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

export interface PageGrantRow {
  /** The text after "Granted ", as the page shows it. */
  readonly granted: string;
  readonly purpose: string;
  /** The row's title line: the source as the page names it. */
  readonly source: string;
}

export interface RecoveryPageReading {
  /** The app as the page names it, from its "<name> asks to report ..." line. */
  readonly requester: string | undefined;
  readonly rows: readonly PageGrantRow[];
}

/** The page's lines as an owner reads them: a grant is a title line followed by "<purpose> · Granted <date>". */
export function readRecoveryPage(lines: readonly string[]): RecoveryPageReading {
  const text = lines.map((line) => line.trim()).filter(Boolean);
  const requester = text
    .map((line) => /^(.*?) asks to report on data it already holds\.?$/u.exec(line)?.[1])
    .find((name) => name !== undefined);
  const rows = text.flatMap((line, index) => {
    const match = /^(.*) · Granted (.+)$/u.exec(line);
    const source = text[index - 1];
    return match?.[1] !== undefined && match[2] !== undefined && source !== undefined
      ? [{ source, purpose: match[1], granted: match[2] }]
      : [];
  });
  return { requester, rows };
}

/** True when the page's long-form date (and time, when shown) is the server's instant, read in UTC. */
export function sameInstantAsShown(shown: string, issuedAt: unknown): boolean {
  if (typeof issuedAt !== "string") {
    return false;
  }
  const instant = new Date(issuedAt);
  if (Number.isNaN(instant.getTime())) {
    return false;
  }
  const match =
    /^([A-Za-z]+) (\d{1,2}), (\d{4})(?:,? (?:at )?(\d{1,2}):(\d{2})(?::(\d{2}))?(?: ?([AaPp][Mm]))?(?: (UTC|GMT))?)?$/u.exec(
      shown.trim()
    );
  if (!match) {
    return false;
  }
  const [, month, day, year, hour, minute, second, meridiem] = match;
  const monthIndex = MONTHS.indexOf((month ?? "").toLowerCase());
  if (monthIndex < 0) {
    return false;
  }
  if (
    instant.getUTCFullYear() !== Number(year) ||
    instant.getUTCMonth() !== monthIndex ||
    instant.getUTCDate() !== Number(day)
  ) {
    return false;
  }
  if (hour === undefined || minute === undefined) {
    return true;
  }
  let hours = Number(hour);
  if (meridiem) {
    hours = (hours % 12) + (meridiem.toLowerCase() === "pm" ? 12 : 0);
  }
  return (
    instant.getUTCHours() === hours &&
    instant.getUTCMinutes() === Number(minute) &&
    (second === undefined || instant.getUTCSeconds() === Number(second))
  );
}

const words = (value: string): string => value.replace(/[_-]+/gu, " ").trim().toLowerCase();

/** The purpose as the server states it, or its code's last path segment in words. */
export function purposeShown(purpose: unknown, shown: string): boolean {
  if (typeof purpose !== "string") {
    return false;
  }
  if (shown === purpose) {
    return true;
  }
  const last = purpose.split("/").filter(Boolean).pop();
  return /^[a-z]+:\/\//iu.test(purpose) && last !== undefined && words(shown) === words(last);
}

/** The name the server's own record gives for a source id; undefined when it gives none. */
export function recordedSourceName(sources: unknown, sourceId: unknown): string | undefined {
  const list = (sources as { sources?: unknown } | null | undefined)?.sources;
  if (!Array.isArray(list)) {
    return undefined;
  }
  const entry = list.find((candidate) => (candidate as { source_id?: unknown } | null)?.source_id === sourceId) as
    | { display_name?: unknown }
    | undefined;
  return typeof entry?.display_name === "string" && entry.display_name !== "" ? entry.display_name : undefined;
}

export interface ExpectedGrantFacts {
  /** The client as the server's review names it: its display name, else its id. */
  readonly clientShown: string;
  readonly grantId: string;
  readonly issuedAt: unknown;
  readonly purpose: unknown;
  readonly sourceId: unknown;
}

/**
 * The facts of one grant the page does not show, in the page's own terms. `unrecorded` is set when the server's record
 * gives the source no name, so what the page calls it cannot be checked (the case does not decide).
 */
export function pageFactsMissing(
  page: RecoveryPageReading,
  sources: unknown,
  grant: ExpectedGrantFacts
): { readonly missing: string[]; readonly unrecorded: boolean } {
  const name = recordedSourceName(sources, grant.sourceId);
  if (name === undefined) {
    return { missing: [], unrecorded: true };
  }
  const missing: string[] = [];
  if (page.requester !== grant.clientShown) {
    missing.push("client");
  }
  const named = page.rows.filter((row) => row.source === name);
  if (named.length === 0) {
    return { missing: [...missing, "source"], unrecorded: false };
  }
  const purposed = named.filter((row) => purposeShown(grant.purpose, row.purpose));
  if (purposed.length === 0) {
    missing.push("purpose");
  }
  if (!(purposed.length === 0 ? named : purposed).some((row) => sameInstantAsShown(row.granted, grant.issuedAt))) {
    missing.push("issue date");
  }
  return { missing, unrecorded: false };
}
