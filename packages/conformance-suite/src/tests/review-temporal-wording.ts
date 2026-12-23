// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Reading an owner review's explanation of a statement period by what it says (Core 5.6-5, 5.6-6, 5.6-10 to 5.6-12).
// Core 5.R879 lets the AS use any phrasing, so the suite does not ask for one sentence. It asks for each fact the duty
// names: the bound and which end it includes, that a matched record can hold data from outside the bound, which value
// was matched, that records can leave the window, and for a since-only grant that new records arrive. Wording that
// states a fact wrongly (a rolling window, "limited to the selected dates", an end that is included) fails. Wording the
// reader does not recognise is never a failure: the caller leaves it to a person.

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
] as const;

const MONTH_NAME = MONTHS.join("|");
const ISO_DAY = /\b(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})\b/gu;
const US_DAY = new RegExp(`\\b(?<name>${MONTH_NAME})\\s+(?<day>\\d{1,2}),?\\s+(?<year>\\d{4})\\b`, "giu");
const DAY_FIRST = new RegExp(`\\b(?<day>\\d{1,2})\\s+(?<name>${MONTH_NAME})\\s+(?<year>\\d{4})\\b`, "giu");

const pad = (value: string | number) => String(value).padStart(2, "0");

/** Every calendar day a sentence names, as ISO days, with where each one ends in the sentence. */
function daysIn(sentence: string): readonly { readonly day: string; readonly end: number }[] {
  const found: { day: string; end: number }[] = [];
  for (const { groups, index, 0: whole } of sentence.matchAll(ISO_DAY)) {
    found.push({ day: `${groups?.year}-${groups?.month}-${groups?.day}`, end: (index ?? 0) + whole.length });
  }
  for (const pattern of [US_DAY, DAY_FIRST]) {
    for (const { groups, index, 0: whole } of sentence.matchAll(pattern)) {
      const month = MONTHS.indexOf((groups?.name ?? "").toLowerCase() as (typeof MONTHS)[number]) + 1;
      found.push({ day: `${groups?.year}-${pad(month)}-${pad(groups?.day ?? "")}`, end: (index ?? 0) + whole.length });
    }
  }
  return found;
}

const sentencesOf = (text: string): string[] =>
  text
    .split(/\n+/u)
    .flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z])/u))
    .map((sentence) => sentence.trim())
    .filter(Boolean);

const ROLLING = /\brolling\b|\b(?:last|past|previous) \d+ (?:days?|weeks?|months?)\b/iu;
const LIMITED_INSIDE =
  /\b(?:limited|restricted|confined) to\b[^.]*\b(?:dates|bounds?|window|range|period)\b|\bonly (?:data|records?|entries|statements) (?:from )?(?:within|inside)\b|\bnever (?:includes?|contains?) [^.]*\boutside\b/iu;
const CONTENT_OUTSIDE = /\b(?:can|may|might|could) (?:also )?(?:include|contain|hold|have)\b[^.]*\boutside\b/iu;
const LEAVE_WINDOW = /\bsees? (?:a |the )?(?:record|records|statement|statements)\b[^.]*\bleave\b[^.]*\bwhen\b[^.]*\bchang/iu;
const NEW_ARRIVALS = /\bnew (?:records?|statements?|data|entries)\b[^.]*\barriv|\bas (?:they|new records) arrive\b/iu;
const FROM_START = /\b(?:at or after|on or after|from|since|starting|beginning)\b/iu;
const START_INCLUDED = /\b(?:at or after|on or after)\b|\(included\)|\binclusive\b|\bincluded\b/iu;
const END_BEFORE = /\bbefore\b|\(not included\)|\bexclusive\b|\bexcluding\b|\bup to\b|\buntil\b/iu;
const END_INCLUDED = /\bthrough\b|\binclusive\b|\bincluding\b|\(included\)/iu;

export interface StatementPeriod {
  /** The declared field the period matches on. */
  readonly field: string;
  /** The declaration's own meaning of that field. */
  readonly meaning: string;
  /** First day, inclusive (ISO). */
  readonly since: string;
  /** Last day, exclusive (ISO); absent for a since-only grant. */
  readonly until?: string;
}

export type TemporalReading =
  | { readonly outcome: "pass" }
  | { readonly outcome: "fail"; readonly detail: string }
  | { readonly outcome: "unrecognised" };

/**
 * Read an owner review's period explanation by meaning. `unrecognised` means a person has to read it: a fact is missing,
 * or a sentence says something this reader does not know. It is never a failure.
 */
export function readStatementPeriod(text: string, period: StatementPeriod): TemporalReading {
  const sentences = sentencesOf(text);
  const facts = new Set<string>();
  const known = new Set<string>();
  const mark = (sentence: string, fact: string) => {
    facts.add(fact);
    known.add(sentence);
  };
  for (const sentence of sentences) {
    if (ROLLING.test(sentence)) {
      return { outcome: "fail", detail: "The owner review describes the grant as a rolling window." };
    }
    if (LIMITED_INSIDE.test(sentence)) {
      return { outcome: "fail", detail: "The owner review presents the grant as limited to data inside the bounds." };
    }
    const days = daysIn(sentence);
    const start = days.find(({ day }) => day === period.since);
    if (start && FROM_START.test(sentence) && START_INCLUDED.test(sentence)) {
      mark(sentence, "start");
      const end = period.until === undefined ? undefined : days.find(({ day }) => day === period.until);
      if (period.until !== undefined) {
        if (end && END_BEFORE.test(sentence)) {
          const tail = sentence.slice(end.end, end.end + 16);
          const head = sentence.slice(Math.max(0, end.end - 40), end.end);
          if (END_INCLUDED.test(tail) || /\bthrough\b|\binclusive\b/iu.test(head)) {
            return { outcome: "fail", detail: "The owner review includes the end day that the grant excludes." };
          }
          facts.add("end");
        }
      } else if (days.some(({ day }) => day !== period.since)) {
        // A since-only grant that names another day describes a different window.
        return { outcome: "unrecognised" };
      }
    }
    if (CONTENT_OUTSIDE.test(sentence)) {
      mark(sentence, "outside");
    }
    if (
      new RegExp(`\\bmatch(?:ed|es)?\\b[^.]*${period.field.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "iu").test(
        sentence
      )
    ) {
      mark(sentence, "matched");
    }
    if (LEAVE_WINDOW.test(sentence)) {
      mark(sentence, "leave");
    }
    if (period.until === undefined && NEW_ARRIVALS.test(sentence)) {
      mark(sentence, "arrivals");
    }
  }
  if (text.includes(period.meaning)) {
    facts.add("meaning");
  }
  const required =
    period.until === undefined
      ? ["start", "outside", "matched", "leave", "arrivals", "meaning"]
      : ["start", "end", "outside", "matched", "leave", "meaning"];
  const meaningSentence = sentences.filter((sentence) => sentence.includes(period.meaning));
  for (const sentence of meaningSentence) {
    known.add(sentence);
  }
  return required.every((fact) => facts.has(fact)) && sentences.every((sentence) => known.has(sentence))
    ? { outcome: "pass" }
    : { outcome: "unrecognised" };
}

/** Sentences the owner review adds around a date bound that are other duties' (bounds, content, leaving the window). */
const KNOWN_TIME_SENTENCES: readonly RegExp[] = [
  /^A matching record can include data from outside these dates\.$/u,
  /^Records are matched only by their `[^`]+` value\.$/u,
  /^While access continues, the app can see a record leave these dates when its `[^`]+` value changes\.$/u,
  /^This includes new records as they arrive\.$/u,
  // The same duties in other words: the bounds, what is left out, and leaving the window. None says whose day it is.
  /^From [A-Z][a-z]+\s\d{1,2}, \d{4} \(included\) up to [A-Z][a-z]+\s\d{1,2}, \d{4} \(not included\)\.$/u,
  /^Records without a date are not included\.$/u,
  /^The app can see when a record leaves these dates because its own date changed\.$/u,
];

const plain = (text: string) => text.toLowerCase().replace(/[.\s]+$/u, "");

/**
 * Read an owner review's explanation for the statement of whose day a date is (Core 5.6-9). The duty names one fact,
 * the field's declared meaning (or, with none declared, that the date is the one the source records). The review may
 * quote it inside a longer sentence about the bounds, as the page does. Every other sentence must be one of the known
 * disclosures about the window; any other sentence may say something else about the date, so the text goes to a
 * person. A text that carries a wrong meaning fails.
 */
export function readDateMeaning(
  text: string,
  meaning: string,
  wrongMeanings: readonly string[]
): TemporalReading {
  const said = plain(text);
  if (wrongMeanings.some((wrong) => said.includes(plain(wrong)))) {
    return { outcome: "fail", detail: "The owner review gave a date meaning other than the one the declaration states." };
  }
  const sentences = text.split(/(?<=\.)\s+(?=[A-Z`])/u).map((sentence) => sentence.trim());
  const stated = sentences.filter((sentence) => plain(sentence).includes(plain(meaning)));
  const others = sentences.filter((sentence) => !stated.includes(sentence));
  return stated.length > 0 && others.every((sentence) => KNOWN_TIME_SENTENCES.some((known) => known.test(sentence)))
    ? { outcome: "pass" }
    : { outcome: "unrecognised" };
}
