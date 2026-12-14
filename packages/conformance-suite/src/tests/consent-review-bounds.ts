// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConsentTimeFormat } from "../source/consent-time.ts";
import { compareConsentTimes } from "../source/consent-time.ts";

const MONTH =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[.]?";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ISO_DAY = String.raw`\d{4}-\d{2}-\d{2}`;
const WRITTEN_DAY = String.raw`(?:${MONTH}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+${MONTH}\s+\d{4})`;
const CLOCK = String.raw`(?:[01]\d|2[0-3]):[0-5]\d(?::(?:[0-5]\d|60)(?:\.\d+)?)?`;
const OFFSET = String.raw`[+-](?:[01]\d|2[0-3]):[0-5]\d`;
const WRITTEN_ZONE = String.raw`(?:UTC(?:${OFFSET})?|GMT|Z|${OFFSET})`;
const ISO_INSTANT = String.raw`${ISO_DAY}T${CLOCK}(?:Z|${OFFSET})`;
const DATE_CLOCK_SEPARATOR = String.raw`(?:\s*,\s*|\s+)(?:at\s+)?`;
const DATE_FIRST = String.raw`${WRITTEN_DAY}${DATE_CLOCK_SEPARATOR}${CLOCK}\s+${WRITTEN_ZONE}`;
const TIME_FIRST = String.raw`${CLOCK}\s+${WRITTEN_ZONE}\s+on\s+${WRITTEN_DAY}`;
const TIME_TOKEN = new RegExp(
  String.raw`(?<![\p{L}\p{N}/.:-])(?:${ISO_INSTANT}|${DATE_FIRST}|${TIME_FIRST}|${ISO_DAY}|${WRITTEN_DAY})(?![\p{L}\p{N}/:-])`,
  "giu"
);

const isoDate = new RegExp(`^${ISO_DAY}$`, "u");
const monthFirst = new RegExp(String.raw`^(?<month>${MONTH})\s+(?<day>\d{1,2}),?\s+(?<year>\d{4})$`, "iu");
const dayFirst = new RegExp(String.raw`^(?<day>\d{1,2})\s+(?<month>${MONTH})\s+(?<year>\d{4})$`, "iu");
const isoInstant = new RegExp(String.raw`^(?<day>${ISO_DAY})T(?<clock>${CLOCK})(?<zone>Z|${OFFSET})$`, "iu");
const dateFirst = new RegExp(
  String.raw`^(?<day>${WRITTEN_DAY})${DATE_CLOCK_SEPARATOR}(?<clock>${CLOCK})\s+(?<zone>${WRITTEN_ZONE})$`,
  "iu"
);
const timeFirst = new RegExp(
  String.raw`^(?<clock>${CLOCK})\s+(?<zone>${WRITTEN_ZONE})\s+on\s+(?<day>${WRITTEN_DAY})$`,
  "iu"
);

function calendarDate(value: string): string | undefined {
  if (isoDate.test(value)) {
    return value;
  }
  const parts = (monthFirst.exec(value) ?? dayFirst.exec(value))?.groups;
  if (!parts) {
    return;
  }
  const { month, day, year } = parts;
  const number = MONTHS.indexOf((month ?? "").slice(0, 3).toLowerCase()) + 1;
  return number && day && year ? `${year}-${String(number).padStart(2, "0")}-${day.padStart(2, "0")}` : undefined;
}

function normalizedBound(value: string, format: ConsentTimeFormat): string | undefined {
  if (format === "date") {
    return calendarDate(value);
  }
  const parts = (isoInstant.exec(value) ?? dateFirst.exec(value) ?? timeFirst.exec(value))?.groups;
  const { day, clock, zone } = parts ?? {};
  const date = day && calendarDate(day);
  if (!(date && clock && zone)) {
    return;
  }
  const time = clock.length === 5 ? `${clock}:00` : clock;
  const offset = /^(?:UTC|GMT|Z)$/iu.test(zone) ? "Z" : zone.replace(/^UTC/iu, "");
  return `${date}T${time}${offset}`;
}

type Bound = "since" | "until";
type Inclusivity = "inclusive" | "exclusive";
type Cue = { readonly bound: Bound; readonly meaning?: Inclusivity };
const PREFIX =
  /\b(?:at or after|on or after|at or before|on or before|up to\s*\(not including\)|since|from|until|after|before|up to)\s*$/iu;
const SUFFIX = /^\s*\((?<meaning>inclusive|included|exclusive|excluded|not included|not including)\)/iu;

function explicitCue(phrase: string): Cue {
  if (phrase.endsWith("or after")) {
    return { bound: "since", meaning: "inclusive" };
  }
  if (phrase.endsWith("or before")) {
    return { bound: "until", meaning: "inclusive" };
  }
  if (phrase === "after") {
    return { bound: "since", meaning: "exclusive" };
  }
  if (phrase === "before" || phrase.endsWith("(not including)")) {
    return { bound: "until", meaning: "exclusive" };
  }
  return { bound: phrase === "since" || phrase === "from" ? "since" : "until" };
}

function explicitSuffix(after: string): Inclusivity | undefined {
  const suffix = SUFFIX.exec(after)?.groups?.meaning?.toLowerCase();
  if (suffix === undefined) {
    return;
  }
  return suffix === "inclusive" || suffix === "included" ? "inclusive" : "exclusive";
}

export type ReviewBoundFinding = "match" | "wrong-bound" | "wrong-inclusivity" | "unknown";

/** Core 879, 1185–1186, 2544: compare the exact sampled terms of the rendered window, not a date elsewhere on the page. */
export function sampleReviewBounds(
  wording: string,
  bounds: { readonly since: string; readonly until: string },
  format: ConsentTimeFormat
): ReviewBoundFinding {
  const found = new Set<Bound>();
  const text = wording.replaceAll(/\s+/gu, " ");
  for (const match of text.matchAll(TIME_TOKEN)) {
    const index = match.index;
    if (index === undefined) {
      continue;
    }
    const end = index + match[0].length;
    const before = text.slice(Math.max(0, index - 96), index);
    const after = text.slice(end, end + 64);
    // Do not mistake the date portion of an unrecognized written instant for a calendar date.
    if (
      format === "date" &&
      (/^(?:\s*,\s*|\s+)(?:at\s+)?\d{1,2}:\d{2}/u.test(after) ||
        /\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s+\S+)?\s+on\s*$/iu.test(before))
    ) {
      continue;
    }
    const prefix = PREFIX.exec(before);
    if (prefix && /\b(?:not|never)\s*(?:exactly\s*)?$/iu.test(before.slice(0, prefix.index))) {
      continue;
    }
    const value = normalizedBound(match[0], format);
    const since = compareConsentTimes(value, bounds.since, format);
    const until = compareConsentTimes(value, bounds.until, format);
    if (since === undefined || until === undefined) {
      continue;
    }
    const cue = prefix && explicitCue(prefix[0].trim().toLowerCase());
    const suffix = explicitSuffix(after);
    // Keep the old bare parenthesized sample, but only for an exact known bound. A different date
    // is a contradiction where the wording identifies it as a particular bound.
    const bound = cue?.bound ?? (suffix && (since === 0 ? "since" : until === 0 ? "until" : undefined));
    if (!bound) {
      continue;
    }
    if ((bound === "since" ? since : until) !== 0) {
      return "wrong-bound";
    }
    const expected = bound === "since" ? "inclusive" : "exclusive";
    if ((cue?.meaning && cue.meaning !== expected) || (suffix && suffix !== expected)) {
      return "wrong-inclusivity";
    }
    if (cue?.meaning || suffix) {
      found.add(bound);
    }
  }
  return found.has("since") && found.has("until") ? "match" : "unknown";
}
