// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How a case leaves a reading for a signed statement. Some Core duties ask the product to "state", "describe" or "show
// apart" something, and no field of any reply decides whether its words do that. A case that has the product's exact
// words and no machine decision for them returns a pending reading: the part the run observed stays as measured
// (`observedPass`), the words go into `readings` with their digest, and the record waits for a statement. A statement
// closes it only for those exact words (report/attestation.ts). Nothing here reads the words for a verdict.

import type { CaseVerdict } from "../harness/runner.ts";
import type { AssertionOutcome, Evidence as CapturedExchange } from "../report/result.ts";
import type { ReadingToSign } from "../report/readings.ts";
import { readingOf } from "../report/readings.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { joinOutcomes } from "./resource-family-kit.ts";

type NotRun = Extract<AssertionOutcome, { outcome: "not-run"; reason: Reason<NeedCode> }>;
type Evidence = NonNullable<NotRun["evidence"]>;

/** The values that differ between runs of the same words, replaced by a name for what they are. */
export function maskedText(text: string, requesterLabel?: string | null, keepTimes = false): string {
  const named = requesterLabel ? text.split(requesterLabel).join("{requester}") : text;
  const dated = keepTimes ? named : named.replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z/gu, "{time}");
  return dated
    .replace(/0x[0-9a-fA-F]{8,}/gu, "{handle}")
    .replace(/\bgrt_[0-9a-zA-Z]+/gu, "{grant}")
    .replace(/\bconn_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gu, "{connection}");
}

/**
 * `text` with the host of the requester's own address named for what it is. An identifier document served for one run
 * has a new host every time, and a page that shows the verified domain repeats it.
 */
export function maskedRequesterHost(text: string, clientId: string): string {
  const host = URL.canParse(clientId) ? new URL(clientId).host : "";
  return host ? text.split(host).join("{requester-host}") : text;
}

/** The words a person would see in a page: no markup, one space between words. */
export function visibleText(html: string): string {
  return html
    .replace(/<(?:script|style)\b[\s\S]*?<\/(?:script|style)>/gu, " ")
    .replace(/<[^>]*>/gu, " ")
    .replace(/&amp;/gu, "&")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&#39;|&apos;/gu, "'")
    .replace(/\s+/gu, " ")
    .trim();
}

/** The final-review sections a page reading is about (`data-category` of each section). */
export const PAGE_READING_SECTIONS = {
  "claim-register": ["client-claims"],
  "data-container": ["data"],
  "policy-register": ["policy"],
  "requester-status": ["requester"],
  "identity-policy-claims": ["requester", "policy", "client-claims"],
} as const;
export type PageReadingKind = keyof typeof PAGE_READING_SECTIONS;
/** The visible words of each consent category, read from the regions a kit names (`category.data`, `category.policy`, ...). */
export type CategoryTexts = Readonly<Record<string, string>>;

/**
 * The words a signer reads for one page question: the order of the page's consent categories, then the text of each
 * section the question is about, with the values that change on every run masked. Undefined when the page has no such
 * section (a page that shows no claims has no claim register to read).
 *
 * Two things on a final review change from run to run without changing what the page says about the question: the
 * page lists an "existing grants" category last when the owner already approved the same app earlier in the run, and
 * the account line shows the connection's own id instead of the selection handle. Both are written the same way here, so
 * a statement about one form is a statement about the other.
 */
export function pageReadingText(
  kind: PageReadingKind,
  html: string | undefined,
  requesterLabel?: string | null,
  named?: CategoryTexts
): string | undefined {
  if (!html?.trim()) {
    return undefined;
  }
  // A kit that names the page's category regions decides where each category is; the page needs no markup of the suite's.
  if (named !== undefined) {
    const names: readonly string[] = PAGE_READING_SECTIONS[kind];
    return names.every((name) => named[name]?.trim())
      ? names.map((name) => `${name}: ${maskedText(named[name] ?? "", requesterLabel)}`).join("\n").replaceAll("selection:{handle}", "{connection}")
      : undefined;
  }
  const sections = [
    ...html.matchAll(/<section\b[^>]*\bdata-category="(?<name>[^"]+)"[^>]*>(?<body>[\s\S]*?)<\/section>/gu),
  ];
  const wanted = PAGE_READING_SECTIONS[kind].map((name) => ({
    name,
    found: sections.find((candidate) => candidate.groups?.name === name),
  }));
  if (wanted.some(({ found }) => !found?.groups)) {
    return undefined;
  }
  const order = sections
    .map((section) => section.groups?.name)
    .filter((name) => name !== "existing-grants")
    .join(",");
  const texts = wanted.map(
    ({ name, found }) => `${name}: ${maskedText(visibleText(found?.groups?.body ?? ""), requesterLabel)}`
  );
  return `categories: ${order}\n${texts.join("\n").replaceAll("selection:{handle}", "{connection}")}`;
}

/**
 * The record's observed part stays as measured and the words wait for a statement. `observed` is what the case already
 * passed for the record, if anything; the capture itself is always named, so the pass the statement leaves alone is
 * a real observation.
 */
export function readingPending(input: {
  readonly kind: string;
  readonly text: string;
  readonly asks: string;
  readonly observed?: Evidence;
}): NotRun {
  const reading = readingOf(input.kind, input.text, input.asks);
  return {
    outcome: "not-run",
    reason: reason.input(
      INPUT.statementList,
      `A signed statement of a person's reading of the captured ${input.kind}: ${input.asks}`
    ),
    evidence: [
      ...(input.observed ?? []),
      {
        source: `Captured ${input.kind}`,
        observation: `${input.text.length} characters of the product's own text, digest ${reading.sha256}`,
      },
    ],
    observedPass: true,
    readings: [reading],
  };
}

/**
 * The same for a case that returns one `CaseVerdict` and cites the exchanges it captured. `why` says what stopped the
 * machine decision. Several texts of one review wait together.
 */
export function caseReading(
  texts: readonly { readonly kind: string; readonly text: string; readonly asks: string }[],
  options: { readonly observed?: readonly CapturedExchange[]; readonly why?: string } = {}
): Extract<CaseVerdict, { outcome: "not-run" }> & { readonly readings: readonly ReadingToSign[] } {
  const readings = texts.map(({ kind, text, asks }) => readingOf(kind, text, asks));
  const asked = `A signed statement of a person's reading of the captured ${[...new Set(texts.map(({ kind }) => kind))].join(", ")}: ${[...new Set(texts.map(({ asks }) => asks))].join("; ")}`;
  return {
    outcome: "not-run",
    reason: reason.input(INPUT.statementList, options.why ? `${options.why} ${asked}` : asked),
    ...(options.observed && { evidence: options.observed }),
    observedPass: true,
    readings,
  };
}

export const waitsForReading = (part: AssertionOutcome): part is NotRun & { readings: readonly ReadingToSign[] } =>
  part.outcome === "not-run" && "readings" in part && (part.readings?.length ?? 0) > 0;

/**
 * `joinOutcomes` for parts of which some wait for a reading. A failure or another stop in any other part stands and
 * the readings wait behind it (they come up on the run where it is gone). When the rest passed, the record waits for
 * every reading and keeps the passes as measured.
 */
export function joinWithReadings(parts: readonly AssertionOutcome[]): AssertionOutcome {
  const pending = parts.filter(waitsForReading);
  if (pending.length === 0) {
    return joinOutcomes(parts);
  }
  const rest = parts.filter((part) => !waitsForReading(part));
  if (rest.some((part) => part.outcome !== "pass")) {
    return joinOutcomes(rest);
  }
  const readings = [...new Map(pending.flatMap((part) => part.readings).map((r) => [r.sha256, r])).values()];
  const evidence = [
    ...rest.flatMap((part) => (part.outcome === "pass" ? part.evidence : [])),
    ...pending.flatMap((part) => part.evidence ?? []),
  ];
  return {
    outcome: "not-run",
    reason: reason.input(
      INPUT.statementList,
      `A signed statement of a person's reading of the captured text: ${readings.map(({ asks }) => asks).join("; ")}`
    ),
    evidence,
    observedPass: true,
    readings,
  };
}

/**
 * The same outcome for a record that is not the one the words belong to: a record other than the one that asks about the
 * words must not carry their reading, so it stays Not run for a reader as before.
 */
export function withoutReading(part: AssertionOutcome, review: string, text: string): AssertionOutcome {
  return waitsForReading(part) ? { outcome: "not-run", reason: reason.input(INPUT.review(review), text) } : part;
}
