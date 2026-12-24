// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { StructuredOwnerDeleteNotice } from "../harness/lifecycle-deployment.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { maskedText, readingPending } from "./reading-statement.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DURATION = /\b(?<number>\d+|one|two|thirty)[ -]?(?<unit>hours?|days?)\b|\bPT(?<iso>\d+)H\b/giu;
const WORD_NUMBERS: Readonly<Record<string, number>> = { one: 1, two: 2, thirty: 30 };
const DAILY = /\bdaily\b|every day|once (?:a|per) day/iu;
const FINAL_OUTAGE =
  /never (?:answers|responds|replies)|stops? (?:answering|responding) (?:for good|permanently)|shuts? down permanently|permanently stops answering/iu;
// Core 1574 and 2675: the warning says that once the AS stops answering, the client cannot learn of the delete.
const STOPS_ANSWERING = /stops? (?:answering|responding|replying)/iu;
const RETAIN = /\b(?:may|can) (?:keep|retain) (?:the|its) (?:data|copy)\b/iu;
const NO_AUTHORITY =
  /\b(?:gains? no (?:use or processing|processing or use) authority|(?:may|can)not (?:use or process|process or use))\b/iu;
const CONTRARY =
  /(?:need not|must not|should not) (?:stop using|delete)|(?:not all|only some) (?:covered |received )?data|(?:attempt|try) counts as (?:receipt|delivery)|(?:request|instruction) proves (?:remote )?deletion/iu;
const WRONG_PROCESSING =
  /\b(?:may|can) (?:keep using|keep processing|continue (?:using|processing)|use|process) (?:the|its) (?:data|copy)\b/iu;
const ALREADY_DELIVERED = /(?:instruction|request) (?:was|is) already delivered/iu;
// "No app has received this deletion request yet" and "the app has not reported receiving it" say the same as
// "not yet received".
const UNDELIVERED =
  /undelivered|not (?:yet )?(?:delivered|received)|still pending|\bno app has received\b|\bhas not (?:yet )?(?:reported )?receiv\w+|\bdid not receive\b/iu;
const CANNOT_DELIVER =
  /cannot (?:reach|learn|receive|deliver)|will (?:not|never) (?:reach|learn|receive|deliver)|no longer.*(?:deliver|receive)/iu;
const STOP_USE = /\bstop\b|stop-use/iu;
const DELETION = /\bdelete\b|deletion/iu;
const SECTIONS = [
  /(?:all|every) (?:covered |received )?data|all data received/iu,
  /derivatives?/iu,
  /(?:model|training) examples/iu,
  /copies/iu,
  /backups/iu,
  /legally required|legal obligations?/iu,
  /learned parameters/iu,
  /non-identifiable|no longer identifiable/iu,
  /independently acquired|acquired independently/iu,
  /while (?:it )?(?:runs|running|operating)/iu,
  /approved purpose/iu,
  /retention (?:ceiling|limit)|retain until/iu,
  /indefinitely|no time limit/iu,
  /as soon as practicable|as soon as (?:reasonably )?(?:possible|feasible)/iu,
  /effective (?:time|date|event)/iu,
  /at once|immediately/iu,
  /earlier|whichever (?:comes|is) first/iu,
  /first authenticated receipt|first receives? (?:an |the )?authenticated/iu,
  /duties of conforming clients|conforming clients must/iu,
  /not proof|does not prove/iu,
] as const;
const ANSWER_ONLY = /(?:only when|until).*(?:answer|responds?)/iu;
const NOT_RECEIPT = /(?:attempt|try).*(?:is not|does not count as|isn't).*(?:answer|receipt|delivery)/iu;
const NO_MAXIMUM = /no maximum (?:delivery )?delay|no upper (?:limit|bound) on (?:the )?(?:delivery )?delay/iu;
const WRONG_WINDOW = /\b(?:within|by)\s+/iu;

function absent(): AssertionOutcome {
  return {
    outcome: "not-run",
    reason: reason.input(INPUT.review("owner-notice"), "Owner notice needs review of the captured page."),
  };
}

function decided(matches: boolean, text: string): AssertionOutcome {
  const evidence = [{ source: "Captured owner notice", observation: text }] as const;
  return matches ? { outcome: "pass", evidence } : { outcome: "fail", detail: text, evidence };
}

function durations(text: string): readonly number[] {
  return [...text.matchAll(DURATION)].flatMap(({ groups }) => {
    if (groups?.iso) {
      return [Number(groups.iso) * HOUR];
    }
    const amount = groups?.number?.toLowerCase();
    return amount
      ? [(WORD_NUMBERS[amount] ?? Number(amount)) * (groups?.unit?.toLowerCase().startsWith("d") ? DAY : HOUR)]
      : [];
  });
}

const DUTY = new RegExp(`${STOP_USE.source}|${DELETION.source}`, "giu");

/**
 * The parts of a section that speak of one duty. One sentence can state both ("must stop using it as soon as it can and
 * delete it within 30 days"), so each duty's words run from its verb to the other duty's, and a period belongs only to
 * the duty whose words hold it. Words before the first duty belong to that duty; a section that names neither is one part.
 */
function wordsAbout(text: string, pattern: RegExp): string {
  const verbs = [...text.matchAll(DUTY)];
  if (verbs.length === 0) return text;
  return text
    .split(/(?<=[.!?])\s+|\n+/u)
    .flatMap((sentence) => {
      const found = [...sentence.matchAll(DUTY)];
      return found.map(({ index, 0: verb }, at) =>
        pattern.test(verb) ? sentence.slice(at === 0 ? 0 : index, found[at + 1]?.index) : ""
      );
    })
    .join("\n");
}

function durationFact(
  entries: readonly (readonly [string, string])[],
  pattern: RegExp,
  expected: number,
  structured?: number
): boolean | undefined {
  const noted = entries.filter(([label, text]) => pattern.test(label) || pattern.test(text));
  const values = [...new Set(noted.flatMap(([, text]) => durations(text)))];
  const stated = [...new Set(noted.flatMap(([, text]) => durations(wordsAbout(text, pattern))))];
  // An independently normalized fact can resolve the amount in unfamiliar wording,
  // but cannot overrule an explicitly contradictory amount for the same duty.
  if (stated.length === 1 && !stated.includes(expected) && noted.some(([, text]) => WRONG_WINDOW.test(text))) {
    return false;
  }
  // The duty's own period decides when it has one; a period elsewhere in the section is the other duty's.
  const period = stated.length > 0 ? stated : values;
  return structured === undefined ? period.includes(expected) || undefined : structured === expected;
}

function offTrack(facts: StructuredOwnerDeleteNotice | null | undefined, grantId: string): boolean {
  return (
    facts?.grantId === grantId &&
    (facts.attemptCountsAsDelivery === true ||
      typeof facts.maximumDeliveryDelayMs === "number" ||
      (Number.isFinite(facts.attemptIntervalMs) && facts.attemptIntervalMs !== DAY) ||
      facts.learnsAfter === "delivery-attempt")
  );
}

export function deleteNotice(
  value: unknown,
  grantId: string,
  normalized?: StructuredOwnerDeleteNotice | null
): AssertionOutcome {
  if (!(value && typeof value === "object" && !Array.isArray(value))) {
    return absent();
  }
  const lines = Object.entries(value).flatMap(([name, part]) => {
    if (typeof part === "string") {
      return [[name, part] as const];
    }
    return Array.isArray(part) ? [[name, part.filter((item) => typeof item === "string").join("\n")] as const] : [];
  });
  if (lines.length === 0 || lines.some(([, part]) => part.trim() === "")) {
    return decided(false, "An observed owner delete section is empty.");
  }
  const rendered = lines.map(([, text]) => text).join("\n");
  const facts = normalized?.grantId === grantId ? normalized : undefined;
  if (CONTRARY.test(rendered) || offTrack(facts, grantId)) {
    return decided(false, "A captured owner notice contradicts the scope, delivery or deletion duty in Core 1652.");
  }
  const stop = durationFact(lines, STOP_USE, 2 * DAY, facts?.stopUseBoundMs);
  const deletion = durationFact(lines, DELETION, 30 * DAY, facts?.deletionBoundMs);
  if (stop === false || deletion === false) {
    return decided(false, "A captured owner notice states a contradictory stop-use or deletion period.");
  }
  const observedDelivery = facts
    ? facts.learnsAfter === "lifecycle-answer" && facts.attemptsWhile === "running-and-holding"
    : ANSWER_ONLY.test(rendered) &&
      NOT_RECEIPT.test(rendered) &&
      NO_MAXIMUM.test(rendered) &&
      (DAILY.test(rendered) || durations(rendered).includes(DAY));
  const observedOutage =
    facts?.onPermanentOutage === "ordinary-purpose-use-until-retention-ceiling-or-indefinitely" ||
    FINAL_OUTAGE.test(rendered);
  return stop && deletion && observedDelivery && observedOutage && SECTIONS.every((test) => test.test(rendered))
    ? decided(
        true,
        "The captured owner notice covers the applicable scope, exceptions, delivery, outage and time bounds in Core 1652."
      )
    : pendingDeleteNotice(rendered);
}

/**
 * The words the check could not match to Core 1652 are left for a person's statement, bound to those exact words. The
 * check has no say over what such words mean; a contradiction or a contrary period it found has already failed.
 */
function pendingDeleteNotice(rendered: string): AssertionOutcome {
  return readingPending({
    kind: "owner delete notice",
    text: maskedText(rendered),
    asks: "whether the notice states what Core 1652 (Erasure) requires for delete: the scope and exceptions, the delivery and outage consequences and the time bounds",
  });
}

/** The owner's delete words as `deleteNotice` reads them: each section's text, one line per part, in the order shown. */
function renderedDeleteNotice(value: unknown): string | undefined {
  if (!(value && typeof value === "object" && !Array.isArray(value))) {
    return undefined;
  }
  const parts = Object.values(value).flatMap((part) =>
    typeof part === "string" ? [part] : Array.isArray(part) ? [part.filter((item) => typeof item === "string").join("\n")] : []
  );
  return parts.length > 0 && parts.every((part) => part.trim() !== "") ? parts.join("\n") : undefined;
}

/**
 * A recorded independent reading of the exact words shown. The suite does not take a verdict on trust: the reading must
 * be keyed by sha256 of the exact text the case judged (no normalisation), and must name a reader that is not the
 * target's own kit. A reading that fails either test is no reading, and the words stay Not run.
 */
export interface OwnerNoticeReading {
  readonly verdict: boolean;
  /** sha256 (hex) of the exact rendered text the reader judged. */
  readonly textSha256: string;
  /** The reader's identity, as recorded; never the kit author. */
  readonly reviewer: string;
}

// "kit" alone, or one word then "kit" ("the kit", "conformance kit", "<product> kit"): the target's own kit, not a reader.
const KIT_AUTHOR = /^\s*(?:(?:\p{L}[\p{L}\p{N}_-]*\s+)?kit|self|none|unknown|n\/a)\b/iu;

export function ownerNoticeTextDigest(renderedText: string): string {
  return createHash("sha256").update(renderedText, "utf8").digest("hex");
}

function standingReading(reading: unknown, text: string): OwnerNoticeReading | null {
  if (!(reading && typeof reading === "object")) {
    return null;
  }
  const { verdict, textSha256, reviewer } = reading as Partial<OwnerNoticeReading>;
  return typeof verdict === "boolean" &&
    textSha256 === ownerNoticeTextDigest(text) &&
    typeof reviewer === "string" &&
    reviewer.trim() !== "" &&
    !KIT_AUTHOR.test(reviewer)
    ? { verdict, textSha256, reviewer }
    : null;
}

/**
 * `deleteNotice`, then an independent reading of the exact words when the case's own check could not match them to
 * Core 1652. The reading decides only what the check left Not run: a contradiction or a contrary period the check
 * found still fails, and words with no standing reading (none, a bare boolean, one keyed to other words, or one with
 * no independent reader) stay Not run.
 */
export async function deleteNoticeReviewed(
  value: unknown,
  grantId: string,
  normalized?: StructuredOwnerDeleteNotice | null,
  review?: (grantId: string, renderedText: string) => Promise<OwnerNoticeReading | null>
): Promise<AssertionOutcome> {
  const own = deleteNotice(value, grantId, normalized);
  const text = renderedDeleteNotice(value);
  if (own.outcome !== "not-run" || !review || text === undefined) {
    return own;
  }
  const reading = standingReading(await review(grantId, text), text);
  if (reading === null) {
    return own;
  }
  const evidence = [
    {
      source: `Independent reading of the captured owner delete notice by ${reading.reviewer}`,
      observation: text,
    },
  ] as const;
  return reading.verdict
    ? { outcome: "pass", evidence }
    : {
        outcome: "fail",
        detail: "An independent reading found that the captured owner delete notice omits or contradicts a statement Core 1652 requires.",
        evidence,
      };
}

export function processingOutageNotice(
  value: unknown,
  grantId: string,
  facts?: StructuredOwnerDeleteNotice | null
): AssertionOutcome {
  const text = typeof value === "string" ? value.trim() : undefined;
  if (text === "" || (text && FINAL_OUTAGE.test(text) && WRONG_PROCESSING.test(text))) {
    return decided(false, "The captured processing outage section is empty or grants the app use it must not gain.");
  }
  if (facts?.grantId === grantId && facts.onPermanentOutage === "retain-without-use-or-processing") {
    return decided(
      true,
      "The captured outage notice allows retaining the data but no new use or processing authority."
    );
  }
  if (text && FINAL_OUTAGE.test(text) && RETAIN.test(text) && NO_AUTHORITY.test(text)) {
    return decided(
      true,
      "The captured outage notice allows retaining the data but no new use or processing authority."
    );
  }
  return absent();
}

export function outageWarning(value: unknown): AssertionOutcome {
  if (typeof value !== "string") {
    return absent();
  }
  if (value.trim() === "" || ALREADY_DELIVERED.test(value)) {
    return decided(false, "The captured decommission warning is empty or contradicts delivery evidence.");
  }
  return UNDELIVERED.test(value) &&
    CANNOT_DELIVER.test(value) &&
    (FINAL_OUTAGE.test(value) || STOPS_ANSWERING.test(value))
    ? decided(true, "Undelivered instructions may never arrive if the server stops answering for good.")
    : absent();
}
