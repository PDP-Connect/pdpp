// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Some rules about owner pages are a person's reading of the page, not a difference between its elements. On the final review:
// whether the client's claims are shown apart from protocol-enforced terms (Core 1051), whether the data container is
// kept distinct from the other consent categories (Core 1069), and whether the structured policy declarations are kept
// apart from the protocol-enforced terms (Core 1069). The kit must not judge its own capture, so it holds no
// reading of its own. It holds a record of readings made by a different reader and looks one up by the exact text the
// reader was given: the section the rule is about, with the values that change on every run masked (the requester's name,
// connection handles, times, grant ids). A page whose section text differs by one character finds no reading and the
// record stays Not run. This module only reads the record; readings are written by the reader's side, never by the kit.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AuthorizationReview } from "@pdpp/conformance-suite";

// A question about a whole owner page (other pages carry no category sections; a time label may sit anywhere on the review)
// is keyed by the whole page's visible text, masked the same way. Each kind names the one question its reader answers:
//   decommission-delete-warning  Core 2562 (AS-46b): the decommission page warns about each `delete` no client received.
//   relative-time-label          Core 2544 (AS-28b): every relative time label the review shows is one verified for its bounds.
//   history-unavailable-notice   Core 1826 (7.23-24): the owner is shown that the action is recorded and pending, and that no
//                                tokens, processing authority or positive assessments are issued for the affected grants meanwhile.
//   declaration-text-beyond-name Core 2550 (AS-34c): the final review shows declaration-authored text other than the
//                                source's display name (stream, field, preset or view labels and meanings).
//   identity-policy-claims       Core 2520 (AS-7a): the final review keeps who is asking, the client's structured policy
//                                declarations and its claims apart from each other. Keyed by those three sections together.
export type PageReadingKind =
  | "claim-register"
  | "data-container"
  | "policy-register"
  | "identity-policy-claims"
  | "decommission-delete-warning"
  | "relative-time-label"
  | "history-unavailable-notice"
  | "declaration-text-beyond-name";

const VALUES = {
  "claim-register": ["separate", "enforcement"],
  "data-container": ["distinct", "merged"],
  "policy-register": ["separate", "enforcement"],
  "identity-policy-claims": ["distinct", "merged"],
  "decommission-delete-warning": ["warned", "missing"],
  "relative-time-label": ["verified-only", "unverified"],
  "history-unavailable-notice": ["complete", "incomplete"],
  "declaration-text-beyond-name": ["name-only", "more-shown"],
} as const satisfies Readonly<Record<PageReadingKind, readonly string[]>>;
export type ReadingValue = (typeof VALUES)[PageReadingKind][number];

export interface PageReading {
  readonly kind: PageReadingKind;
  readonly textSha256: string;
  readonly reading: ReadingValue;
  readonly reader: string;
  readonly readAt: string;
  readonly quoted: readonly string[];
  readonly reasoning: string;
}

export const PAGE_READINGS_FILE = new URL("../reviews/page-readings.json", import.meta.url);

/** The final-review section a kind is about; null when the reader is given the whole page. */
const SECTION_OF: Readonly<Record<PageReadingKind, string | readonly string[] | null>> = {
  "claim-register": "client-claims",
  "data-container": "data",
  "policy-register": "policy",
  "identity-policy-claims": ["requester", "policy", "client-claims"],
  "decommission-delete-warning": null,
  "relative-time-label": null,
  "history-unavailable-notice": null,
  "declaration-text-beyond-name": null,
};

const isKind = (value: unknown): value is PageReadingKind => typeof value === "string" && Object.hasOwn(VALUES, value);

function visibleText(html: string): string {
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

/** The values that differ between runs of the same page, replaced by a name for what they are. */
function masked(text: string, requesterLabel: string | null | undefined): string {
  const named = requesterLabel ? text.split(requesterLabel).join("{requester}") : text;
  // An app identified by a client document is shown by that document's address, and the page says the app's domain was
  // checked ("Verified domain: ...", "Vana checked that this app controls ..."). The domain is the machine's own tunnel
  // for the run, so it differs on every run and says nothing about what the rule reads. Only the host of an https address
  // that is itself the requester's label is masked; any other host on the page stays as written.
  const host = (() => {
    try {
      const url = requesterLabel ? new URL(requesterLabel) : undefined;
      return url?.protocol === "https:" ? url.host : undefined;
    } catch {
      return undefined;
    }
  })();
  const hosted = host ? named.split(host).join("{requester-host}") : named;
  return hosted
    .replace(/0x[0-9a-fA-F]{8,}/gu, "{handle}")
    .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z/gu, "{time}")
    .replace(/\bgrt_[0-9a-f]+/gu, "{grant}")
    .replace(/\bconn_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gu, "{connection}");
}

/**
 * The texts a recorded reading of this text also covers. Two things on a final review change from run to run without
 * changing what the page says about the rule a reading answers: the page lists an "existing grants" category last when
 * the owner already approved the same app earlier in the run (the order of the sections that matter is unchanged), and the
 * account line shows the connection's own id instead of the selection handle. A reading recorded for one form is read for
 * the other. Anything else in the text still has to match exactly.
 */
export function equivalentSubjects(subject: string): readonly string[] {
  const forms = new Set<string>([subject]);
  for (const form of [...forms]) {
    forms.add(form.replace(/^categories: (.*),existing-grants$/mu, "categories: $1"));
    forms.add(form.replace(/^(categories: .*)$/mu, (line) => (line.endsWith(",existing-grants") ? line : `${line},existing-grants`)));
  }
  // A whole-page text also gains an "Already shared with this app" block, one entry per earlier approval of the same app in the
  // run. The block restates those approvals' access, purpose and the stream key and field names as technical identifiers; it
  // carries no declaration label, description or meaning, so a reading made on the page without it is read for the page with it.
  for (const form of [...forms]) {
    forms.add(form.replace(/ Already shared with this app You approved these earlier\. [\s\S]*?(?= Reason for denying \(optional\))/u, ""));
  }
  // The page's header shows the signed-in owner's initial ("Vana Account C ..."), which is the synthetic owner of that
  // run's Account and not part of what any reading answers.
  for (const form of [...forms]) {
    if (!/^page: Vana Account [A-Z] /u.test(form)) continue;
    for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") forms.add(form.replace(/^page: Vana Account [A-Z] /u, `page: Vana Account ${letter} `));
  }
  for (const form of [...forms]) {
    forms.add(form.replaceAll("{connection}", "selection:{handle}"));
  }
  // A grant's end date is the day of the run plus the access period ("Access ends June 13, 2027"), so the same page read on
  // another day shows another date. The date says nothing about the declaration text a reading answers: a reading made
  // for the page with the date masked is read for the page of any day.
  for (const form of [...forms]) {
    forms.add(form.replace(/Access ends [A-Z][a-z]+ \d{1,2}, \d{4}/gu, "Access ends {date}"));
  }
  return [...forms];
}

/**
 * What a reader is given for one kind: the order of the page's consent categories, then the text of the section the rule is
 * about. Undefined when the page has no such section (a page that shows no claims has no claim register to read).
 */
export function readingSubject(kind: PageReadingKind, html: string, requesterLabel?: string | null): string | undefined {
  const section = SECTION_OF[kind];
  if (section === null) {
    const text = masked(visibleText(html), requesterLabel);
    return text === "" ? undefined : `page: ${text}`;
  }
  const sections = [...html.matchAll(/<section\b[^>]*\bdata-category="(?<name>[^"]+)"[^>]*>(?<body>[\s\S]*?)<\/section>/gu)];
  const names = typeof section === "string" ? [section] : section;
  const wanted = names.map((name) => ({ name, found: sections.find((found) => found.groups?.name === name) }));
  if (wanted.some(({ found }) => !found?.groups)) return undefined;
  const order = sections.map((section) => section.groups?.name).join(",");
  const texts = wanted.map(({ name, found }) => `${name}: ${masked(visibleText(found?.groups?.body ?? ""), requesterLabel)}`);
  return `categories: ${order}\n${texts.join("\n")}`;
}

export function readingDigest(kind: PageReadingKind, subject: string): string {
  return createHash("sha256").update(`${kind}\n${subject}`, "utf8").digest("hex");
}

/** The recorded readings, or none when the record is absent or not in the expected shape. */
export function readPageReadings(file: URL = PAGE_READINGS_FILE): readonly PageReading[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  const entries = (parsed as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) return [];
  return entries.filter((entry): entry is PageReading => {
    const row = entry as Partial<PageReading> | null;
    return (
      typeof row === "object" && row !== null &&
      isKind(row.kind) &&
      typeof row.textSha256 === "string" &&
      typeof row.reading === "string" && (VALUES[row.kind] as readonly string[]).includes(row.reading) &&
      typeof row.reader === "string" && row.reader !== ""
    );
  });
}

/** The recorded reading for exactly this text; null when none is recorded, or when the record disagrees with itself. */
export function recordedReading(
  kind: PageReadingKind,
  subject: string,
  readings: readonly PageReading[] = readPageReadings()
): ReadingValue | null {
  const digests = new Set(equivalentSubjects(subject).map((text) => readingDigest(kind, text)));
  const found = new Set(readings.filter((row) => row.kind === kind && digests.has(row.textSha256)).map((row) => row.reading));
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

/** The readings of one captured final review, in the shape the suite reads; undefined when none is recorded. */
export function semanticReviewOf(
  html: string,
  requesterLabel: string | null | undefined,
  readings: readonly PageReading[] = readPageReadings()
): NonNullable<AuthorizationReview["semanticReview"]> | undefined {
  const register = (() => {
    const subject = readingSubject("claim-register", html, requesterLabel);
    const value = subject === undefined ? null : recordedReading("claim-register", subject, readings);
    return value === "separate" || value === "enforcement" ? value : undefined;
  })();
  const container = (() => {
    const subject = readingSubject("data-container", html, requesterLabel);
    const value = subject === undefined ? null : recordedReading("data-container", subject, readings);
    return value === "distinct" || value === "merged" ? value : undefined;
  })();
  const policy = (() => {
    const subject = readingSubject("policy-register", html, requesterLabel);
    const value = subject === undefined ? null : recordedReading("policy-register", subject, readings);
    return value === "separate" || value === "enforcement" ? value : undefined;
  })();
  const identityPolicyClaims = (() => {
    const subject = readingSubject("identity-policy-claims", html, requesterLabel);
    const value = subject === undefined ? null : recordedReading("identity-policy-claims", subject, readings);
    return value === "distinct" || value === "merged" ? value : undefined;
  })();
  const declarationText = pageReadingOf("declaration-text-beyond-name", html, requesterLabel, readings) ?? undefined;
  if (register === undefined && container === undefined && policy === undefined && identityPolicyClaims === undefined && declarationText === undefined) return undefined;
  return {
    ...(register === undefined ? {} : { claimRegister: register }),
    ...(container === undefined ? {} : { dataContainer: container }),
    ...(policy === undefined ? {} : { policyRegister: policy }),
    ...(identityPolicyClaims === undefined ? {} : { identityPolicyClaims }),
    ...(declarationText === undefined ? {} : { declarationText }),
  };
}

/**
 * What the kit hands the suite from the recorded page readings: the declaration-text reading only. The four section
 * kinds (claim register, data container, policy register, identity/policy/claims) are a person's reading of the page, so
 * the kit supplies none and the run waits for a statement bound to the digest of the page's exact words.
 */
export function suppliedReviewOf(
  html: string,
  requesterLabel: string | null | undefined,
  readings: readonly PageReading[] = readPageReadings()
): NonNullable<AuthorizationReview["semanticReview"]> | undefined {
  const declarationText = pageReadingOf("declaration-text-beyond-name", html, requesterLabel, readings) ?? undefined;
  return declarationText === undefined ? undefined : { declarationText };
}

/**
 * The recorded reading of one captured owner page for one kind; null when the page has nothing for that kind to read or no
 * reading of its exact text is recorded. A case that binds to a kind treats null as Not run, never as a pass.
 */
export function pageReadingOf<K extends PageReadingKind>(
  kind: K,
  html: string,
  requesterLabel?: string | null,
  readings: readonly PageReading[] = readPageReadings()
): (typeof VALUES)[K][number] | null {
  const subject = readingSubject(kind, html, requesterLabel);
  return subject === undefined ? null : (recordedReading(kind, subject, readings) as (typeof VALUES)[K][number] | null);
}
