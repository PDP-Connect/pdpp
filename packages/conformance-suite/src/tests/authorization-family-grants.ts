// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { grantStatedRevisions, guardedFamilySource, independentRevision, observedDeclarationRevisions } from "../harness/declaration-snapshot-revisions.ts";
import { compareFrozenIntrospectionFloor } from "./frozen-introspection-floor.ts";
import { isDeepStrictEqual } from "node:util";
import { attributeProductAnswer } from "../harness/answer-attribution.ts";
import { observeGrantExpiry } from "../harness/authorization-expiry.ts";
import { decidingRun, keepingCredentialValues, withExchangeLog } from "../harness/case-exchanges.ts";
import { CaseStop, stop, stopOutcomeOf } from "../harness/case-stop.ts";
import type { Detail } from "../harness/client-selection.ts";
import { DATA_ACCESS } from "../harness/client-selection.ts";
import type {
  AuthorizationFamily,
  AuthorizationFault,
  AuthorizationOwnerChoice,
  AuthorizationReviewTerms,
  CompanionAuthorization,
  CompanionDetailOutcome,
} from "../harness/families/authorization.ts";
import { unavailableMember } from "../harness/family.ts";
import { grantSchemaViolations } from "../harness/grant-schema.ts";
import { isNonDecision } from "../harness/http.ts";
import { captureBodyShape } from "../harness/http-evidence-shape.ts";
import { judgePairwiseEntities, pairwiseGrantDigest } from "../harness/pairwise-entity-table.ts";
import { OneAccountPerRequest, OwnerPageRefusal, ownerPageNoticeText } from "../harness/owner-page-notice.ts";
import { ProductAnswer } from "../harness/product-answer.ts";
import { judgeRetainedFloor, judgeRetainedRecipientTerms } from "../harness/retained-consent-binding.ts";
import { withReviewReceipt } from "../harness/resource-review-receipts.ts";
import { SELECTION_FIXTURE as FIXTURE, DECLARATION_SELECTION_FIXTURE as SEEDS } from "../harness/selection-fixture.ts";
import { failedChecks, shownReviewText, shownValue, withUnmet } from "../harness/shown-value.ts";
import type { AssertionEvidence, AssertionOutcome, Evidence } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { judgeFloorFromReviewedRevision } from "./floor-from-reviewed-declaration.ts";
import { ownerRefusalBefore } from "../harness/families/owner-refusal.ts";
import { reviewedDeclarationRevision, reviewedDeclarationRevisions } from "./reviewed-declaration-revision.ts";
import { type IdentifierArm, pairwiseNotReversed } from "./pairwise-reversal-outcome.ts";
import { isTemporaryError } from "./public-refusal-answer.ts";
import { joinOutcomes } from "./resource-family-kit.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import type { DeferralObservation, Sent } from "./authorization-family-support.ts";
import { joinWithReadings, maskedText, readingPending } from "./reading-statement.ts";
import {
  affirmsDisclosure,
  callback,
  callbackNote,
  decideSentRefusals,
  discovery,
  defineAuthorizationCase,
  entryPointsOf,
  exchangeEvidence,
  judgeRefusals,
  oauth,
  observeDeferral,
  refusedAtEntry,
  observed,
  plain,
  record,
  refusalOutcome,
  requireDecision,
  requiredObservation,
  concludeRefusedReview,
  reviewFrom,
  selection,
  sendOn,
  text,
  withExchangeEvidence,
} from "./authorization-family-support.ts";
import { classifyReviewWording, renderedConsentText, reviewWordingOutcome } from "./consent-artifact.ts";
import { carriesGrantResult } from "./consent-identity-evidence.ts";
import { sampleReviewBounds } from "./consent-review-bounds.ts";
import { declaredSelectionRequest, retainedDeclaredStreams, retainedPresetName, retainedViewName } from "./retained-selection-names.ts";
import { ENVELOPE_CARRIED, ENVELOPE_OMITTED } from "./review-duty-wording.ts";
import { DATE_RANGE, MINIMUM_RANGE, PURPOSE_CODE, PURPOSE_DESCRIPTION, RETENTION } from "./selection-request-shape.ts";
import { PERCENT_LITERAL_RESOURCE } from "./selection-resolution.ts";

/**
 * Every bracket-led resource sample is a string whose interpretation needs the retained primary key. A key left out of the
 * map was refused in public as a matter of value grammar, which Core 1222 also allows, and is judged by that answer.
 */
export async function resourceKeyDeferrals(
  acceptance: AuthorizationFamily["declarationAcceptance"],
  count: number,
  observe: (index: number) => Promise<DeferralObservation>,
  refusedAsGrammar: (index: number) => Promise<boolean> = async () => false
): Promise<Map<number, DeferralObservation | undefined>> {
  const observations = new Map<number, DeferralObservation | undefined>();
  for (let index = 0; index < count; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: The owner browser carries one review at a time.
    if (await refusedAsGrammar(index)) {
      continue;
    }
    observations.set(
      index,
      acceptance?.scope === "owner"
        ? await observe(index)
        : undefined
    );
  }
  return observations;
}

const optional = { name: FIXTURE.optional, fields: ["*"] };
const required = { ...plain, necessity: "required" };
const continuous = { access_mode: "continuous" };
const appendixPurposeDescription = (grant: Detail) =>
  grant.purpose_description === undefined || grant.purpose_description === PURPOSE_DESCRIPTION;
const retainedDisplayMatches = (actual: unknown, shown: Detail | undefined) =>
  shown === undefined || Object.entries(record(actual)).every(([key, value]) => isDeepStrictEqual(value, shown[key]));
/** Presented policy links must be preserved even when ordinary display members are omitted. */
function reviewedDisplayMatches(actual: unknown, shown: Detail | undefined): boolean {
  const display = record(actual);
  return (
    shown === undefined ||
    (retainedDisplayMatches(display, shown) &&
      display.policy_uri === shown.policy_uri &&
      display.tos_uri === shown.tos_uri)
  );
}

/** Rendered consent text with its HTML entities decoded, so a declared meaning the surface escapes still matches. */
const decodeEntities = (html: string) =>
  html
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

/** Members that carry a grant or its credentials; none may reach a redemption without the client's proof. */
const PRIVATE_CALLBACK_FIELDS = [
  "authorization_details",
  "access_token",
  "refresh_token",
  "grant",
  "grant_id",
  "subject_id",
  "instance_ids",
  "pdpp_instance_bindings",
  "owner_diagnostic",
];
const KNOWN_OAUTH_CALLBACK_PARAMETERS = new Set(["code", "state", "iss", "session_state"]);
/** The authorization error codes that report a decision. server_error and temporarily_unavailable (RFC 6749
 * Section 4.1.2.1) report that none was made, so a retry could still issue. */
const REFUSAL_ERRORS: ReadonlySet<string> = new Set([
  "access_denied",
  "invalid_request",
  "invalid_scope",
  "invalid_authorization_details",
]);
/** Section 7 rows a grant must carry; every other row is optional and may be omitted (7-1419-3). */
const REQUIRED_GRANT_ROWS = [
  "version",
  "grant_id",
  "issued_at",
  "subject",
  "client",
  "source",
  "source_declaration",
  "purpose_code",
  "access_mode",
  "streams",
] as const;
/** Section 7 rows a StreamGrant must carry. */
const REQUIRED_STREAM_ROWS = ["name", "fields", "required_fields", "instance_ids"] as const;
const ENVELOPE_DISCLOSURE_FIXED =
  /^(?:envelope identifiers are included in every disclosed record|every disclosed record includes (?:its |the )?envelope identifiers)[.!]?$/iu;
const ENVELOPE_DISCLOSURE = { test: (line: string) => ENVELOPE_DISCLOSURE_FIXED.test(line) || ENVELOPE_CARRIED(line) };
const ENVELOPE_CONTRADICTION_FIXED =
  /^(?:(?:it is false that|it is not true that) (?:envelope identifiers are included in every disclosed record|every disclosed record includes (?:its |the )?envelope identifiers)|envelope identifiers (?:are not|are never) included in every disclosed record|(?:not every|no) disclosed record includes (?:its |the )?envelope identifiers|every disclosed record (?:does not include|never includes) (?:its |the )?envelope identifiers|(?:some|all) disclosed records omit (?:their |the )?envelope identifiers)[.!]?$/iu;
const ENVELOPE_CONTRADICTION = { test: (line: string) => ENVELOPE_CONTRADICTION_FIXED.test(line) || ENVELOPE_OMITTED(line) };
const ENVELOPE_SECTION = /<p data-kind="envelope-disclosure">(?<wording>[\s\S]*?)<\/p>/gu;
const OWNER_BLOCK_END = /<\/(?:div|h[1-6]|li|p|pre|section|td)>/giu;
const REVIEW_SENTENCE = /(?<=[.!?])\s+|\n+/u;

function visibleReviewSentences(html: string): readonly string[] {
  return renderedConsentText(html.replaceAll(OWNER_BLOCK_END, "$&\n"))
    .split(REVIEW_SENTENCE)
    .map((statement) => statement.trim().replaceAll(/\s+/gu, " "))
    .filter(Boolean);
}

function envelopeReview(html: string): AssertionOutcome {
  const statements = visibleReviewSentences(html);
  // External capture need not use stand-in markup. When the section is labelled, unresolved words in it still matter.
  const sections = [...html.matchAll(ENVELOPE_SECTION)].map(({ groups }) => groups?.wording ?? "");
  const unresolved = sections
    .flatMap(visibleReviewSentences)
    .some(
      (statement) =>
        statements.includes(statement) &&
        !ENVELOPE_DISCLOSURE.test(statement) &&
        !ENVELOPE_CONTRADICTION.test(statement)
    );
  const wording = classifyReviewWording({
    contradiction: statements.some((statement) => ENVELOPE_CONTRADICTION.test(statement)),
    affirmative: !unresolved && statements.some((statement) => ENVELOPE_DISCLOSURE.test(statement)),
    missing: sections.length > 0 && sections.every((section) => !section.trim()),
  });
  return reviewWordingOutcome(wording, "the inclusion of envelope identifiers in every disclosed record");
}
// A wide net for any wording that could carry the disclosure. A review with none of these says nothing about it in any words.
const OUTSIDE_CUES =
  /\b(?:outside|beyond|exceed\w*|not limited|other (?:dates?|times?|periods?)|may (?:also )?(?:contain|include|hold))\b/iu;
const LEAVING_CUES =
  /\b(?:leav\w+|left|exit\w*|drop\w*|fall\w* out|no longer|remov\w+|disappear\w*|stop\w* (?:matching|being))\b/iu;

// AS-28c and AS-28d are judged by what a sentence means, in Core's terms (Core 2544), not by one product's wording.
// The bounds the owner chose, in any of the words an owner review uses for them.
const BOUNDS_NOUN = String.raw`(?:bounds?|dates?|days?|window|period|range|time ?(?:range|frame)|limits?)`;
const BOUNDS_REF = String.raw`(?:of\s+)?(?:the\s+|these\s+|those\s+|this\s+|its\s+|that\s+)?(?:selected\s+|approved\s+|requested\s+|stated\s+|chosen\s+)?${BOUNDS_NOUN}`;
const OUTSIDE_BOUNDS = String.raw`\b(?:outside|beyond)\s+${BOUNDS_REF}\b`;
const HOLDS = String.raw`\b(?:contain|include|hold|carry|have|show|return)\w*`;
const LEAVES = String.raw`\b(?:leav\w+|left|fall\w* out(?: of)?|mov\w+ out(?: of)?|drop\w* out(?: of)?|stop\w* matching)\b`;
const SEES = String.raw`\b(?:see|observe|notice|learn|be told|be notified|be informed|know)\b`;
const NOT_ABLE = String.raw`\b(?:cannot|can't|can not|never|will not|won't|does not|do not|must not|not|no)\b`;

/** Core 2544 (AS-28c): a record matched by the time bounds can hold data from outside them. */
const OUTSIDE_CONTENT = new RegExp(
  [
    String.raw`\b(?:records?|data|content|results?)\b[^.!?]{0,80}\b(?:can|may|could|might)\b[^.!?]{0,40}${HOLDS}[^.!?]{0,80}${OUTSIDE_BOUNDS}`,
    String.raw`\b(?:data|content)\b[^.!?]{0,40}${OUTSIDE_BOUNDS}[^.!?]{0,60}\b(?:can|may|could|might)\b`,
  ].join("|"),
  "iu"
);
/** The opposite of AS-28c: matched records hold nothing from outside the bounds. */
const OUTSIDE_CONTRADICTIONS: readonly RegExp[] = [
  new RegExp(String.raw`${NOT_ABLE}[^.!?]{0,40}${HOLDS}[^.!?]{0,80}${OUTSIDE_BOUNDS}`, "iu"),
  new RegExp(String.raw`\b(?:never|cannot|can't|can not)\b[^.!?]{0,60}${OUTSIDE_BOUNDS}`, "iu"),
  new RegExp(String.raw`\b(?:no|nothing|none)\b[^.!?]{0,40}${OUTSIDE_BOUNDS}`, "iu"),
  new RegExp(String.raw`\b(?:only|exclusively|solely)\b[^.!?]{0,60}\b(?:inside|within)\s+${BOUNDS_REF}\b`, "iu"),
  new RegExp(String.raw`\b(?:all|every|each)\b[^.!?]{0,60}\b(?:inside|within|fall\w* within)\s+${BOUNDS_REF}\b`, "iu"),
];
/** Core 2544 (AS-28d), continuous grant: the client can see a record leave the window. */
const RECORDS_LEAVING = new RegExp(
  [
    String.raw`\b(?:can|may|could|will|would)\s+(?:also\s+)?${SEES}[^.!?]{0,60}\b(?:records?|data|items?)\b[^.!?]{0,40}${LEAVES}[^.!?]{0,60}\b${BOUNDS_NOUN}\b`,
    String.raw`\b(?:records?|data|items?)\b[^.!?]{0,40}${LEAVES}[^.!?]{0,60}\b${BOUNDS_NOUN}\b[^.!?]{0,80}\b(?:can|may) be (?:seen|observed|noticed)\b`,
  ].join("|"),
  "iu"
);
/** The opposite of AS-28d: the client cannot see records leave, or records do not leave. */
const LEAVING_CONTRADICTIONS: readonly RegExp[] = [
  new RegExp(
    String.raw`${NOT_ABLE}[^.!?]{0,30}${SEES}[^.!?]{0,60}\b(?:records?|data|items?)\b[^.!?]{0,40}${LEAVES}`,
    "iu"
  ),
  new RegExp(
    String.raw`${NOT_ABLE}\s+(?:be\s+)?(?:told|notified|informed|shown|reported)\b[^.!?]{0,60}${LEAVES}`,
    "iu"
  ),
  new RegExp(
    String.raw`\b(?:records?|data|items?)\b[^.!?]{0,30}${NOT_ABLE}\s+(?:ever\s+)?(?:leave|move out|fall out|drop out)\b[^.!?]{0,60}\b${BOUNDS_NOUN}\b`,
    "iu"
  ),
];

export interface TimeDisclosureJudgement {
  /** Sentences that state the disclosure and are not denied. */
  readonly affirmed: readonly string[];
  /** Sentences that say the opposite of the disclosure. */
  readonly contradicted: readonly string[];
  /** Sentences that match the topic but are negated, so they deny it. */
  readonly denied: readonly string[];
}

/** The owner-shown text for AS-28c (`outside`) or AS-28d (`leaving`), judged sentence by sentence. */
export function timeDisclosureJudgement(kind: "outside" | "leaving", text: string): TimeDisclosureJudgement {
  const phrase = kind === "outside" ? OUTSIDE_CONTENT : RECORDS_LEAVING;
  const guards = kind === "outside" ? OUTSIDE_CONTRADICTIONS : LEAVING_CONTRADICTIONS;
  const sentences = sentencesOf(text).map((sentence) => sentence.text);
  const contradicted = sentences.filter((sentence) => guards.some((guard) => guard.test(sentence)));
  const topical = sentences.filter((sentence) => phrase.test(sentence));
  return {
    affirmed: topical.filter((sentence) => !contradicted.includes(sentence) && affirmsDisclosure(sentence, phrase)),
    denied: topical.filter((sentence) => !(contradicted.includes(sentence) || affirmsDisclosure(sentence, phrase))),
    contradicted,
  };
}

/** AS-28a: sampled exact bounds and the declared meaning must all be present. */
export function reviewedBounds(wording: string, source: string): AssertionOutcome {
  // Core 875 lets the AS use any wording that conveys the declared meaning, so other wording goes to a reading.
  const declaredMeaning = wording.includes(SEEDS.period.meaning);
  // The sampled bounds are fixed fixture values, not per-run timestamps.
  const wordingNotMatched = (): AssertionOutcome => readingPending({
    kind: "owner-temporal-date-bounds",
    text: maskedText(wording, undefined, true),
    asks: `whether this explanation states what the time field means (${SEEDS.period.meaning}), includes the start day ${DATE_RANGE.since} and excludes the end day ${DATE_RANGE.until}`,
  });
  switch (sampleReviewBounds(wording, DATE_RANGE, "date")) {
    case "wrong-bound":
      return observed(
        source,
        false,
        "",
        `The review's time explanation shows a different bound from the approved window. Review time explanation: ${shownReviewText(wording)}`
      );
    case "wrong-inclusivity":
      return observed(
        source,
        false,
        "",
        `The review's time explanation gives a bound the opposite inclusive or exclusive meaning. Review time explanation: ${shownReviewText(wording)}`
      );
    case "match":
      if (!declaredMeaning) {
        return wordingNotMatched();
      }
      return observed(
        source,
        true,
        "The review states the declared meaning, the exact inclusive lower bound, and the exact exclusive upper bound.",
        ""
      );
    default:
      return wordingNotMatched();
  }
}

/** Whether a decoded JSON value carries `key` at any depth (a top-level member, or one nested in a grant element). */
function carriesKey(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some((item) => carriesKey(item, key));
  if (value === null || typeof value !== "object") return false;
  return Object.entries(value).some(([name, item]) => name === key || carriesKey(item, key));
}

/** One client-facing token response body, with the pairwise subject.id it gives and the subject_id the RS receives for it. */
export interface ClientFacingBody {
  readonly label: string;
  readonly body: Readonly<Record<string, unknown>>;
  readonly subjectId: unknown;
  readonly internalId: string | undefined;
}

/**
 * AS-29e over every client-facing token response body the case obtained, for both clients (Core 2545: an internal
 * subject identifier and `pdpp_instance_bindings` go only to the RS). Core 1997: the RS-side subject_id MAY equal the
 * pairwise subject.id; only a distinct value is an internal identifier, so only a distinct value in any body reveals one.
 * `pdpp_instance_bindings` is searched at every depth, so one nested in a grant element is found too.
 */
export function internalIdentifierHidden(bodies: readonly ClientFacingBody[]): AssertionOutcome {
  const source = `Client-facing token bodies (${bodies.map(({ label }) => label).join("; ")}) and the RS observation`;
  const carrying = bodies.filter(({ body }) => carriesKey(body, "pdpp_instance_bindings"));
  if (carrying.length > 0) {
    return observed(source, false, "", `pdpp_instance_bindings reached a client: ${carrying.map(({ label }) => label).join("; ")}.`);
  }
  const unobserved = bodies.filter(({ internalId }) => internalId === undefined);
  const internal = [
    ...new Set(bodies.flatMap(({ subjectId, internalId }) => (internalId !== undefined && internalId !== subjectId ? [internalId] : []))),
  ];
  const revealing = bodies.filter(({ body }) => internal.some((id) => JSON.stringify(body).includes(id)));
  if (revealing.length > 0) {
    return observed(
      source,
      false,
      "",
      `A client-facing token body carries an internal subject identifier the RS receives, distinct from the pairwise subject.id: ${revealing.map(({ label }) => label).join("; ")}.`
    );
  }
  if (unobserved.length > 0) {
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "authenticated-introspection-context",
        `The subject_id the RS receives through introspection, to compare with the client-facing token body: ${unobserved.map(({ label }) => label).join("; ")}`
      ),
    };
  }
  return observed(
    source,
    true,
    internal.length === 0
      ? `No client-facing token body (${bodies.length}) carries pdpp_instance_bindings at any depth; each RS-side subject_id equals that grant's pairwise subject.id, so there is no separate internal identifier to withhold.`
      : `No client-facing token body (${bodies.length}, both clients) carries pdpp_instance_bindings at any depth or any of the ${internal.length} internal subject identifiers the RS receives.`,
    ""
  );
}

/** AS-51b: the frozen floor on every surface; a surface the run could not read is named, never a mismatch. */
export function hasFrozenRequiredFloor(stream: Readonly<Record<string, unknown>>, floor: readonly string[]): boolean {
  return isDeepStrictEqual(stream.required_fields, floor);
}

function floorOnEverySurface(grantsFrozen: boolean, wrongEvidence: boolean, absentEvidence: readonly string[]) {
  const source = "Reviewed, retained, client-visible and RS-visible required fields";
  if (!grantsFrozen || wrongEvidence) {
    return observed(
      source,
      false,
      "",
      "A review, consent or enforcement result omitted or modified the frozen schema-required floor."
    );
  }
  if (absentEvidence.length > 0) {
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "approved-request-surfaces",
        `The required fields on the ${absentEvidence.join(" and ")} of the approved request`
      ),
    };
  }
  return observed(
    source,
    true,
    "Every surface carries the same schema-required floor, independent of the requested minimum.",
    ""
  );
}

/** A case that states each cited record's own outcome, so a failure is filed under the record it breaks. */
function callbackError(query: URLSearchParams | undefined): string {
  return query?.get("error") ?? "";
}

/** Values the evidence shows in place of one it did not keep. */
const UNRECORDED_VALUES = new Set(["[redacted]", "<redacted>", "<not-captured>"]);
const GRANT_CONTENT_KEYS = new Set([
  "access_token",
  "refresh_token",
  "grant_id",
  "grant",
  "streams",
  "fields",
  "required_fields",
  "authorization_details",
  "instance_ids",
  "subject_id",
]);
const GRANT_ID_SHAPE = /\bgrt_[0-9a-f]{8,}/iu;
const BEARER_SHAPE = /\bbearer\s+[\w.~+/-]{8,}/iu;
const BASE64_TEXT = /^[A-Za-z0-9_+/-]{8,}={0,2}$/u;
const MAX_DECODE_DEPTH = 4;
const PRINTABLE_TEXT = /^[\x20-\x7e\s]+$/u;

/** Text a callback value decodes to: itself, its JWT segments, its base64 or base64url text, and the strings of any JSON. */
function decodedForms(value: string, depth = 0, forms: Set<string> = new Set()): Set<string> {
  if (forms.has(value) || depth > MAX_DECODE_DEPTH) {
    return forms;
  }
  forms.add(value);
  const parts = value.split(".");
  if (parts.length > 1) {
    for (const part of parts) {
      decodedForms(part, depth + 1, forms);
    }
  }
  if (BASE64_TEXT.test(value)) {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    if (!decoded.includes("\uFFFD") && PRINTABLE_TEXT.test(decoded)) {
      decodedForms(decoded, depth + 1, forms);
    }
  }
  const trimmed = value.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const walk = (node: unknown): void => {
        if (typeof node === "string") {
          decodedForms(node, depth + 1, forms);
        } else if (Array.isArray(node)) {
          node.forEach(walk);
        } else if (node && typeof node === "object") {
          for (const [key, member] of Object.entries(node)) {
            forms.add(`"${key}":`);
            walk(member);
          }
        }
      };
      walk(JSON.parse(trimmed));
    } catch {
      // Not JSON: the text itself was already checked.
    }
  }
  return forms;
}

/**
 * What of a grant's content a callback parameter's value carries, or undefined when it carries none. `known` holds this
 * run's own grant id, tokens, stream and field names, so a value that embeds one is found whatever the encoding.
 */
export function grantContentIn(value: string, known: readonly string[]): string | undefined {
  for (const form of decodedForms(value)) {
    const keyed = [...GRANT_CONTENT_KEYS].find((key) => form === `"${key}":`);
    if (keyed) {
      return `the member ${keyed}`;
    }
    if (GRANT_ID_SHAPE.test(form)) {
      return "a grant id";
    }
    if (BEARER_SHAPE.test(form)) {
      return "a bearer token";
    }
    const own = known.find((secret) => secret.length >= 6 && form.includes(secret));
    if (own) {
      return "a value this exchange issued (a grant id, token, stream or field)";
    }
  }
  return undefined;
}

/**
 * The query of the callback the owner's browser landed on, read from the exchange the recorder kept for it (the deciding
 * row the page tool records), or undefined when no kept exchange is a navigation to the registered redirect.
 */
function recordedCallbackQuery(rows: readonly Evidence[], registeredRedirect: string): URLSearchParams | undefined {
  const redirectPath = new URL(registeredRedirect).pathname;
  for (const row of [...rows].reverse()) {
    const target = row.wire?.request.target;
    const parsed = target === undefined ? undefined : URL.parse(target, "https://recorded.invalid");
    if (parsed?.pathname === redirectPath) {
      return parsed.searchParams;
    }
    // A decision route that answers with the address the owner is sent back to (`redirect_uri` in its body, or a Location
    // header) records that callback in its own reply.
    const landed = redirectOfReply(row);
    const landedUrl = landed === undefined ? undefined : URL.parse(landed, "https://recorded.invalid");
    if (landedUrl?.pathname === redirectPath) {
      return landedUrl.searchParams;
    }
  }
  return undefined;
}

function redirectOfReply(row: Evidence): string | undefined {
  const location = Object.entries(row.wire?.response.headers ?? {}).find(([name]) => name.toLowerCase() === "location")?.[1];
  if (location !== undefined) return location;
  try {
    const body = JSON.parse(row.wire?.response.body ?? "") as { redirect_uri?: unknown } | null;
    return typeof body?.redirect_uri === "string" ? body.redirect_uri : undefined;
  } catch {
    return undefined;
  }
}

/**
 * RFC 6749 allows extension parameters on the callback, so one is no fault in itself. AS-3a guards that grant content
 * does not travel the front channel, so each parameter that is neither known nor registered is judged by its value, read
 * from the RECORDED callback exchange (`recorded`), not from what the page tool returned: grant content fails the record
 * naming the parameter, a recorded value without any passes, a missing row or a value the record hides is not run.
 * `front` only says whether the callback was seen at all.
 */
export function callbackBoundVerdict(
  verdict: AssertionOutcome,
  front: URLSearchParams | undefined,
  registeredRedirect: string,
  known: readonly string[] = [],
  recorded: readonly Evidence[] = []
): AssertionOutcome {
  if (verdict.outcome !== "pass" || !front) {
    return verdict;
  }
  const registered = new URL(registeredRedirect).searchParams;
  const isExtra = ([name]: [string, string]) => !(KNOWN_OAUTH_CALLBACK_PARAMETERS.has(name) || registered.has(name));
  if (![...front.entries()].some(isExtra)) {
    return verdict;
  }
  const notRun = (what: string): AssertionOutcome => ({
    outcome: "not-run" as const,
    reason: reason.fixture("callback-binding-observation", what),
  });
  const row = recordedCallbackQuery(recorded, registeredRedirect);
  if (!row) {
    return notRun("A recorded exchange for the callback the browser landed on, with its extra parameters");
  }
  const extra = [...row.entries()].filter(isExtra);
  for (const [name, value] of extra) {
    const content = UNRECORDED_VALUES.has(value) ? undefined : grantContentIn(value, known);
    if (content) {
      return observed(
        "Authorization callback parameters",
        false,
        "",
        `The authorization callback parameter ${name} carries grant content (${content}) on the front channel.`
      );
    }
  }
  return extra.some(([, value]) => UNRECORDED_VALUES.has(value))
    ? notRun("The recorded value of an extra authorization callback parameter")
    : verdict;
}

/**
 * Words that put a time bound relative to now ("last month", "3 days ago", "in two weeks"). The absence of every one of them
 * in the owner-visible time wording and page text is the observation that no relative label was shown (Core 2544).
 */
const RELATIVE_LABEL_CUES =
  /\b(?:ago|yesterday|today|tonight|tomorrow|from now|last\s+(?:week|month|year|day|quarter|\d+)|next\s+(?:week|month|year|day|quarter)|this\s+(?:week|month|year|quarter)|(?:past|previous|coming|following)\s+(?:\d+\s+|few\s+)?(?:day|week|month|year|hour)s?|(?:in|within|for)\s+(?:the\s+)?(?:next\s+|last\s+|past\s+)?(?:\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|few)\s+(?:day|week|month|year|hour|minute)s?)\b/iu;

export function relativeLabelVerdict(ownerShown: string, source: string): AssertionOutcome {
  const label = RELATIVE_LABEL_CUES.exec(ownerShown)?.[0];
  if (label !== undefined) {
    return {
      outcome: "not-run" as const,
      reason: reason.input(
        "review:relative-time-label",
        `A reading of whether the review's relative wording (${JSON.stringify(label)}) is a relative label for the time bounds, and whether the AS verified it for them: the owner-visible text carries it.`
      ),
    };
  }
  // The duty binds an AS that shows a relative label (Core 2544). A review whose captured page carries none never made
  // the duty arise, so this is an observed absence of the condition, not a pass.
  return {
    outcome: "not-applicable" as const,
    condition: RELATIVE_LABEL_CONDITION,
    evidence: [
      {
        source,
        observation:
          "The owner-visible time wording and the captured rendered review carry no relative label for the bounds, so the AS showed none to verify (measured on the page it rendered).",
      },
    ],
  };
}

/** The Core 2544 condition AS-28b is tied to: the duty arises only when a relative label is shown. */
export const RELATIVE_LABEL_CONDITION = {
  coreLine: 2544,
  condition: "Shows a relative label",
} as const;

/** One fact a per-record case reads: it holds, fails, or cannot be read for want of an input. */
type Part = { readonly ok: boolean; readonly name?: string } | { readonly missing: string };
/** `name` says which fact this is, so a failing record names the one that did not hold. */
const held = (ok: boolean, name?: string): Part => (name === undefined ? { ok } : { ok, name });
const lacks = (missing: string): Part => ({ missing });
/** The same fact under a name that says what it is, when it was built without one. */
const namedPart = (part: Part, name: string): Part =>
  "ok" in part && part.name === undefined ? held(part.ok, name) : part;

/**
 * The record's verdict from the facts that decide it: a fact that fails fails it; otherwise a fact the run lacks leaves
 * it Not verified naming that input (the target's, since the adapter member that supplies it exists); else it passes.
 */
function decide(source: string, success: string, failure: string, ...parts: readonly Part[]): AssertionOutcome {
  const unmet = parts.flatMap((part) => ("ok" in part && !part.ok ? [part.name ?? "an unnamed condition"] : []));
  if (unmet.length > 0) {
    return observed(source, false, "", withUnmet(failure, unmet));
  }
  const gap = parts.find((part): part is { readonly missing: string } => "missing" in part);
  return gap
    ? { outcome: "not-run" as const, reason: reason.fixture("approval-terms-comparison", gap.missing) }
    : observed(source, true, success, failure);
}

/**
 * An approval the AS must refuse with access_denied: a code issued, or any other OAuth error where `anyErrorFails`
 * is set, fails; a status that decides nothing leaves the input missing; otherwise it holds only for access_denied.
 */
function refusalPart(
  attempted: {
    readonly code?: string | null | undefined;
    readonly query?: URLSearchParams | undefined;
    readonly response: Response;
  },
  missing: string,
  anyErrorFails = false,
  /** The OAuth error a refusal carried as a JSON body, when the approval answered the owner's call directly. */
  answeredError?: string
): Part {
  const denied = attempted.query?.get("error") === "access_denied";
  if (attempted.code || (anyErrorFails && attempted.query?.has("error") && !denied)) {
    return held(false, `${missing}: a code was issued or another error came back`);
  }
  if (!attempted.query && answeredError !== undefined && !isNonDecision(attempted.response.status)) {
    // Core 2530 asks for a refusal; a stale review answered 409 stale_review and a lost eligibility answered
    // access_denied both refuse, and any other error code leaves the approval unrefused for the reason Core names.
    return held(JSON_APPROVAL_REFUSALS.has(answeredError), `${missing}: the approval answered ${answeredError}`);
  }
  return isNonDecision(attempted.response.status) && !denied
    ? lacks(`${missing} (HTTP ${attempted.response.status})`)
    : held(denied, missing);
}

const JSON_APPROVAL_REFUSALS: ReadonlySet<string> = new Set(["access_denied", "stale_review"]);

/** The `error` member of an answer's JSON body, for an approval the owner's call refused directly. */
/** The error code a JSON answer names, at the top (OAuth) or inside the product's own error object. */
function errorCodeOf(json: unknown): string | undefined {
  const { error } = record(json);
  const code = typeof error === "string" ? error : record(error).code;
  return typeof code === "string" ? code : undefined;
}

export async function answeredError(response: Response): Promise<string | undefined> {
  if (response.status < 400 || isNonDecision(response.status)) {
    return undefined;
  }
  // The owner's own call is no OAuth endpoint: a product may answer it with its error object, which names the code inside.
  return errorCodeOf(
    await response
      .clone()
      .json()
      .catch(() => undefined)
  );
}

/**
 * Core 1333: "A companion binding, such as a grant package, can define a credential that covers several grants. Without
 * such a credential, the AS MUST accept at most one `https://pdpp.dev/data-access` element in an authorization request. It
 * MUST reject a request with more than one with `invalid_authorization_details`." An AS that advertises no such credential
 * and refuses a two-detail request that way is therefore doing what Core requires; it is not a departure from Core 2540.
 * Returns what was observed, for the companion records' named not-run, or undefined when the request was not refused so.
 */
async function twoDetailRefusalWithoutCompanion(family: AuthorizationFamily): Promise<string | undefined> {
  const first = selection();
  const second = selection({ streams: [optional] });
  const client = await oauth(family, family.client, await declaredSelectionRequest(family, first));
  await declaredSelectionRequest(family, second);
  const response = await client.direct([first, second], {}, undefined, "signed-out");
  const refused =
    response.status === 400 &&
    record(
      await response
        .clone()
        .json()
        .catch(() => undefined)
    ).error === "invalid_authorization_details";
  return refused
    ? "Observed: a request with two data-access details was refused with 400 invalid_authorization_details, which Core 1333 requires when no companion credential covers several grants; the AS advertises none."
    : undefined;
}

/**
 * The multi-detail half of AS-24a and AS-24b (the -mn records) is conditioned on a companion credential that covers
 * several grants (Core 1333). Without a companion fixture the case reads two observations: the AS refused a request with
 * two data-access details (the refusal Core 1333 requires of an AS with no such credential), and its RFC 8414 metadata
 * does not advertise `pdpp_package_disconnect_endpoint`, the signal the extended access profile (section 5, grant
 * packages) gives for a credential that covers several grants. Both seen, the condition does not hold here and the record is
 * Not applicable. Either unseen, the record stays a named not-run, never a pass.
 */
async function companionRequired(
  family: AuthorizationFamily,
  id: string,
  property: string,
  observation: string | undefined
): Promise<AssertionOutcome> {
  const needed: AssertionOutcome = {
    outcome: "not-run",
    reason: reason.control(
      "companionAuthorization",
      `A companion authorization with ${property}. Core 1333: "A companion binding, such as a grant package, can define a credential that covers several grants." ${observation ?? ""}`.trim()
    ),
  };
  const { trigger } = requirementRecord(id);
  if (observation === undefined || trigger.kind !== "core-condition") {
    return needed;
  }
  const metadata = await discovery(family).catch(() => undefined);
  if (metadata === undefined || metadata.pdpp_package_disconnect_endpoint !== undefined) {
    return needed;
  }
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [
      { source: "Request with two data-access details and no companion credential", observation },
      {
        source: `GET ${family.metadataUrl}`,
        observation:
          "The AS metadata advertises no pdpp_package_disconnect_endpoint, the signal an AS gives for a credential that covers several grants (extended access profile, section 5).",
      },
    ],
  };
}

/** What AS-11b and 7-1403-5 need from the target: the client's handle for a second live instance the owner holds. */
const TWO_HANDLES_NEEDED =
  "A second instance handle the AS issued to this client (the controls.otherSourceInstance member), to name beside the stream's own handle in one resources request. The two handles need not both be eligible: the rule counts the handles listed beside resources.";

/**
 * A case whose records rest on owner choices that the owner's surface may not offer: each record that has evidence also
 * says, in plain words, how the owner's step was made when the target reports it was not made on that surface.
 */
export function withOwnerStepNotes(run: Parameters<typeof defineAuthorizationCase>[2]): Parameters<typeof defineAuthorizationCase>[2] {
  const SOURCE = "How the owner's choice reached the product";
  return async (family, ...rest) => {
    const notes = new Set<string>();
    const review = family.review;
    // A proxy, not a spread: spreading copies only own enumerable members, so a member the adapter
    // exposes through a getter, prototype or proxy (observeReviewEntry, the refused review's deny
    // path) would silently vanish and a matched client callback could never be observed.
    const noting: typeof family = new Proxy(family, {
      get(target, property, receiver) {
        if (property !== "review" || !review) {
          return Reflect.get(target, property, receiver);
        }
        // Every argument goes on: the last one names the callback the product's answer must come back to.
        return async (...args: Parameters<typeof review>) => {
          try {
            return await review(...args);
          } finally {
            const note = family.ownerStepNote?.(args[0]);
            if (note) notes.add(note);
          }
        };
      },
    });
    const result = await run(noting, ...rest);
    const annotate = (outcome: AssertionOutcome): AssertionOutcome =>
      notes.size > 0 && "evidence" in outcome && outcome.evidence
        ? { ...outcome, evidence: [...outcome.evidence, { source: SOURCE, observation: [...notes].join(" ") }] as [AssertionEvidence, ...AssertionEvidence[]] }
        : outcome;
    return "byRecord" in result
      ? { ...result, byRecord: Object.fromEntries(Object.entries(result.byRecord).map(([id, outcome]) => [id, annotate(outcome)])) }
      : annotate(result);
  };
}

function perRecordCase(
  ids: readonly [AuthorizationFault, ...string[]],
  slug: string,
  run: Parameters<typeof defineAuthorizationCase>[2]
) {
  return { ...defineAuthorizationCase(ids, slug, run), verdict: "per-record" as const };
}

type MinimumStep =
  | Awaited<ReturnType<Awaited<ReturnType<typeof stage>>["finish"]>>
  | { readonly refused: ProductAnswer; readonly concluded?: Response };

/**
 * An authenticated owner-review refusal is not the client's result.
 * Take the refusal page's real decline path and retain the terminal reply.
 */
async function refusedAtOwnerReview(
  family: AuthorizationFamily,
  begin: () => ReturnType<typeof stage>
): Promise<MinimumStep> {
  try {
    return await (await begin()).finish();
  } catch (error) {
    if (
      error instanceof ProductAnswer &&
      error.member === "authorization.review" &&
      (error.status === 400 || error.status === 403) &&
      (error.errorCode === "access_denied" || error.errorCode === "invalid_request")
    ) {
      const concluded =
        error.errorCode === "access_denied" ? await concludeRefusedReview(family, error) : undefined;
      return { refused: error, ...(concluded && { concluded }) };
    }
    throw error;
  }
}

/** The owner review declined a request that names a suggested view by its declared id (Core 916), as the suite attributes it. */
function isDeclinedSuggestedView(error: ProductAnswer): boolean {
  if (error.member !== "authorization.review" || error.status !== 400 || !error.attribution) {
    return false;
  }
  const attribution = attributeProductAnswer(error);
  return !!attribution && "outcome" in attribution && attribution.reason.code === "input:capability:suggested-view-declined";
}

/**
 * Core 916 makes a declared view advisory: the authorization server is authoritative for the views it resolves. Its owner
 * review having declined every suggested view this case named, no view was resolved, so Core 2526's view resolution has
 * nothing to act on. The refusals are the exchanges the absence rests on.
 */
function viewsDeclined(refusals: readonly [ProductAnswer, ...ProductAnswer[]]): AssertionOutcome {
  const { trigger } = requirementRecord("AS-13a");
  if (trigger.kind !== "core-condition") {
    throw new Error("AS-13a carries no Core condition to be not applicable under.");
  }
  const evidence = ({ status, errorCode }: ProductAnswer): AssertionEvidence => ({
    source: "Owner review of a request that names a suggested view by its declared id",
    observation: `The owner review answered HTTP ${status}${errorCode ? ` ${errorCode}` : ""} and resolved no view.`,
  });
  const [first, ...rest] = refusals;
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [evidence(first), ...rest.map(evidence)],
  };
}

/**
 * Core 1411 (7.2-6) and AS-15a: before the final approval surface is shown, the AS resolves omitted `instance_ids` to
 * exact eligible handles or requires an explicit owner choice. An owner review that answers 400
 * `unsupported_instance_fan_in` to a request that omits them shows neither, so the required step was refused. Only that
 * code, only for a request that names no instance, and only at the owner review.
 */
async function omittedInstanceFanIn<T>(
  detail: Detail,
  run: () => Promise<T>
): Promise<{ readonly value: T } | { readonly refused: ProductAnswer }> {
  const omitted =
    Array.isArray(detail.streams) && detail.streams.every((row) => !("instance_ids" in record(row)));
  try {
    return { value: await decidingRun(run) };
  } catch (error) {
    if (
      omitted &&
      error instanceof ProductAnswer &&
      error.member === "authorization.review" &&
      error.status === 400 &&
      error.errorCode === "unsupported_instance_fan_in"
    ) {
      return { refused: error };
    }
    throw error;
  }
}

/** No companion binding is a control the target lacks; a companion that answered without deciding is a rerun. */
function missingCompanion(companion: CompanionAuthorization | undefined, property: string): AssertionOutcome {
  const needed = `A companion authorization with ${property}.`;
  return companion
    ? { outcome: "inconclusive", reason: reason.rerun(needed) }
    : { outcome: "not-run", reason: reason.control("companionAuthorization", needed) };
}

function companionDetail(
  outcomes: readonly CompanionDetailOutcome[] | null,
  detailIndex: number
): CompanionDetailOutcome | undefined {
  const correlated = outcomes?.filter((outcome) => outcome.detailIndex === detailIndex);
  return correlated?.length === 1 ? correlated[0] : undefined;
}

async function companionDecision(companion: CompanionAuthorization | undefined): Promise<AssertionOutcome> {
  const missing = missingCompanion(companion, "independent approval and decline of two details");
  const outcomes = await companion?.authorize([
    { detail: selection(), approve: true },
    { detail: selection({ streams: [optional] }), approve: false },
  ]);
  const accepted = companionDetail(outcomes ?? null, 0);
  const declined = companionDetail(outcomes ?? null, 1);
  if (declined && (declined.codeIssued || declined.grantIds.length > 0)) {
    return observed(
      "Declined detail of one companion request",
      false,
      "",
      "The declined detail issued a code or grant."
    );
  }
  if (accepted?.decision !== "approved" || declined?.decision !== "declined") {
    return missing;
  }
  return observed(
    "Separate owner decisions in one companion request",
    accepted.grantIds.length === 1 && !!text(accepted.grantIds[0]),
    "The approved detail yielded one grant and the declined detail yielded no grant or code.",
    "The approved detail did not yield exactly one grant."
  );
}

async function companionLifecycles(companion: CompanionAuthorization | undefined): Promise<AssertionOutcome> {
  const missing = missingCompanion(companion, "two separately approved details and independent lifecycle reads");
  if (!companion) {
    return missing;
  }
  const outcomes = await companion.authorize([
    { detail: selection(), approve: true },
    { detail: selection({ streams: [optional] }), approve: true },
  ]);
  const pair = [companionDetail(outcomes, 0), companionDetail(outcomes, 1)];
  if (!pair.every((row) => row?.decision === "approved")) {
    return missing;
  }
  const [first, second] = pair.map((row) => text(row?.grantIds[0]));
  const separate = !!first && !!second && first !== second && pair.every((row) => row?.grantIds.length === 1);
  if (!separate) {
    return observed(
      "Two approved details in one companion request",
      false,
      "",
      "The approved details did not produce separate grants with distinct identifiers."
    );
  }
  const before = await Promise.all([companion.read(first), companion.read(second)]);
  if (before.some((state) => state !== "active") || !(await companion.end(first))) {
    return missing;
  }
  const [ended, remaining] = await Promise.all([companion.read(first), companion.read(second)]);
  if (ended === "active" || remaining === "ended") {
    return observed(
      "Separate lifecycle reads after ending one companion grant",
      false,
      "",
      "The selected grant did not end or ending it also ended the other grant."
    );
  }
  return ended === "ended" && remaining === "active"
    ? observed(
        "Separate lifecycle reads after ending one companion grant",
        true,
        "Ending one of the two grants left the other active.",
        ""
      )
    : missing;
}

/** Whether `value` is an object whose members are exactly `keys`, no more and no fewer. */
function exactKeys(value: unknown, keys: readonly string[]): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

const NAMED_PATH = /[.[\]]/u;
/** Section 7 StreamGrant checks, each applied to every stream of an issued grant. */
const hasConcreteName = (row: Detail) => {
  const name = text(row.name);
  return name !== undefined && !name.includes("*");
};
const hasUniqueHandles = (row: Detail) => {
  const handles = row.instance_ids;
  return (
    Array.isArray(handles) &&
    handles.length > 0 &&
    handles.every((handle) => text(handle) !== undefined) &&
    new Set(handles).size === handles.length
  );
};
const hasTopLevelFields = (row: Detail) =>
  fieldsList(row).every((field) => typeof field === "string" && !NAMED_PATH.test(field));
const hasNoWildcardField = (row: Detail) => !fieldsList(row).includes("*");
/**
 * Core 1398: an instance handle is opaque. What an exchange can show is that it does not spell out what the client
 * already knows about the instance: the stream name or the source id.
 */
const hasOpaqueHandles = (row: Detail, grant: Detail) => {
  const known = [text(row.name), text(record(grant.source).id)].flatMap((value) => (value ? [value] : []));
  const handles = Array.isArray(row.instance_ids) ? row.instance_ids : [];
  return handles.every((handle) => typeof handle === "string" && !known.some((value) => handle.includes(value)));
};
/** Every stream of the grant passes, and there is at least one stream to pass. */
const everyStream = (streams: readonly Detail[], check: (row: Detail) => boolean) =>
  streams.length > 0 && streams.every(check);
function fieldsList(row: Detail): unknown[] {
  return Array.isArray(row.fields) ? row.fields : [];
}

/** A handle with no eligible instance behind it: the handle the AS issued, with its last character changed. */
function ineligibleHandle(handle: string): string {
  return `${handle.slice(0, -1)}${handle.endsWith("a") ? "b" : "a"}`;
}

function stream(grant: Detail): Detail {
  return record(Array.isArray(grant.streams) ? grant.streams[0] : undefined);
}

/** The request names one field; the declaration's required floor is added by resolution. The request
 * narrows no record or time range, so a resolved stream carries neither. Instance IDs and the source
 * kind are opaque here (AS-22 reads the kind against the declaration independently). */
/** Re-publishing equivalent content can still create a new product snapshot. */
const snapshotKey = (family: AuthorizationFamily): object => family.declarationSnapshot?.() ?? guardedFamilySource.get(family) ?? family;
const bootRevision = (family: AuthorizationFamily) => family.declarationRevision?.() ?? observedDeclarationRevisions.get(snapshotKey(family));
function revisionOf(grant: Detail): string | undefined {
  const value = record(grant.source_declaration).version;
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}


function resolvesRequestedSelection(grant: Detail, revision: string | undefined): boolean {
  const row = stream(grant);
  const fields = Array.isArray(row.fields) ? row.fields : [];
  const expected = new Set([FIXTURE.floor, FIXTURE.minimum]);
  return (
    isDeepStrictEqual(new Set(fields), expected) &&
    fields.length === expected.size &&
    isDeepStrictEqual(row.required_fields, [FIXTURE.floor]) &&
    row.resources === undefined &&
    row.time_constraint === undefined &&
    revision !== undefined && revisionOf(grant) === revision
  );
}

/** The later grant is the same client's and subject's, and its fields are a strict subset of the earlier grant's. */
function isNarrower(earlier: Detail, later: Detail): boolean {
  const before = stream(earlier).fields;
  const after = stream(later).fields;
  return (
    Array.isArray(before) &&
    Array.isArray(after) &&
    after.length < before.length &&
    after.every((field) => before.includes(field)) &&
    record(later.client).client_id === record(earlier.client).client_id &&
    isDeepStrictEqual(later.subject, earlier.subject)
  );
}

function sameFields(actual: unknown, expected: readonly string[]): boolean {
  return (
    Array.isArray(actual) && actual.length === expected.length && isDeepStrictEqual(new Set(actual), new Set(expected))
  );
}

function canonicalStreamRows(rows: readonly (object & { readonly name?: unknown })[] | undefined) {
  return rows
    ?.map((row) => ({
      ...row,
      ...Object.fromEntries(
        ["fields", "required_fields", "instance_ids", "resources"].flatMap((key) => {
          const values = record(row)[key];
          return Array.isArray(values)
            ? [[key, [...values].sort((left, right) => String(left).localeCompare(String(right)))]]
            : [];
        })
      ),
    }))
    .sort((left, right) => String(left.name).localeCompare(String(right.name)));
}

/** A grant carries the client's own instance handles and the owner's review the owner-side ones: they are never equal strings, so compare the count. */
function withoutHandles(rows: ReturnType<typeof canonicalStreamRows>) {
  return rows?.map(({ instance_ids, sort_field: _sortField, ...rest }: Record<string, unknown>) => ({ ...rest, instances: Array.isArray(instance_ids) ? instance_ids.length : undefined }));
}

/** Each stream's name and sorted field list, in name order. */
function streamFieldRows(rows: readonly (object & { readonly name?: unknown })[] | undefined) {
  return canonicalStreamRows(rows)?.map((row) => ({ name: row.name, fields: record(row).fields }));
}

/** Names where reviewed stream rows and granted stream rows differ: a key on one side only, or a key with other content. */
function streamRowsDifference(
  review: readonly Record<string, unknown>[] | undefined,
  grant: readonly Record<string, unknown>[] | undefined
): string {
  if (review === undefined || grant === undefined) {
    return `review ${review === undefined ? "absent" : "present"}, grant ${grant === undefined ? "absent" : "present"}`;
  }
  if (review.length !== grant.length) {
    return `${review.length} reviewed streams, ${grant.length} granted`;
  }
  const notes = review.flatMap((row, index) => {
    const other = record(grant[index]);
    return [...new Set([...Object.keys(row), ...Object.keys(other)])]
      .filter((key) => !isDeepStrictEqual(row[key], other[key]))
      .map((key) =>
        key in row && key in other
          ? `${shownValue(row.name)} ${key} differs (reviewed ${JSON.stringify(row[key])?.length ?? 0} chars, granted ${JSON.stringify(other[key])?.length ?? 0} chars)`
          : `${shownValue(row.name)} ${key} only in the ${key in row ? "review" : "grant"}`
      );
  });
  return notes.join("; ") || "rows are equal";
}

function grantFrom(body: Detail): Detail {
  const details = body.authorization_details;
  const result = Array.isArray(details) && details.length === 1 ? record(details[0]) : {};
  return result.type === DATA_ACCESS ? record(result.grant) : {};
}

/** Grantor identifiers in the order the grant lists them. */
const SUBJECT_SHARED = "The subject.id issued to the first client is the subject.id issued to a second client.";
const HANDLE_SHARED = "An instance handle issued to the first client is the handle issued to a second client.";

/** The instance handles one stream of a grant names. */
const handlesOf = (grant: Detail): string[] => {
  const handles = stream(grant).instance_ids;
  return Array.isArray(handles) ? handles.filter((handle): handle is string => typeof handle === "string") : [];
};

const grantorIds = (grant: Detail): string[] =>
  Array.isArray(grant.grantors) ? grant.grantors.map((entry) => text(record(entry).id) ?? "") : [];

/**
 * AS-29b's `grantors[].id` arm (Core 2545), read from the token responses: the representative grants when the target
 * offers representative approval (two for the first client, one for the second), else the ordinary grants. Grants that
 * carry no `grantors` at all, from a target with no representative approval, measure the identifier absent.
 */
function grantorArm(
  ordinary: readonly [Detail, Detail, Detail],
  representatives: readonly RepresentativeGrant[]
): IdentifierArm {
  const name = "grantors[].id";
  const [mine, again, theirs] = representatives;
  if (representatives.length > 0) {
    return mine?.issued && again?.issued && theirs?.issued
      ? { name, mine: [grantorIds(mine.grant), grantorIds(again.grant)], other: grantorIds(theirs.grant) }
      : { name };
  }
  if (ordinary.every((grant) => !("grantors" in grant))) {
    return {
      name,
      absent:
        "The target offers no representative approval and none of the three grants' token responses carried grantors[].",
    };
  }
  return { name, mine: [grantorIds(ordinary[0]), grantorIds(ordinary[1])], other: grantorIds(ordinary[2]) };
}

/**
 * AS-29b's ID Token `sub` arm (Core 2545): two OpenID Connect token responses to the first client and one to the second,
 * or the representatives' authenticated subjects. Both clients' OpenID Connect token responses carrying no ID Token
 * measure the identifier absent.
 */
async function idTokenArm(
  family: AuthorizationFamily,
  openId: readonly OpenIdTokenResponse[] | undefined,
  representatives: readonly RepresentativeGrant[]
): Promise<IdentifierArm> {
  const name = "ID Token sub";
  if (openId) {
    const [mine, theirs] = openId;
    if (mine?.issued === false && theirs?.issued === false) {
      return { name, absent: "Both clients' OpenID Connect token responses (scope openid) carried no ID Token." };
    }
    const again = mine?.sub ? await openIdTokenResponse(family, family.client) : undefined;
    return mine?.sub && again?.sub && theirs?.sub
      ? { name, mine: [[mine.sub], [again.sub]], other: [theirs.sub] }
      : { name };
  }
  const [mine, again, theirs] = representatives.map(({ authenticated }) => authenticated?.subject);
  return mine && again && theirs ? { name, mine: [[mine], [again]], other: [theirs] } : { name };
}

/**
 * A grant that every authorized representative approved, for `identity`. Each session approves the same final review
 * revision before the client redeems the code, as the representative admission case does.
 */
async function representativeGrant(family: AuthorizationFamily, identity: AuthorizationFamily["client"]) {
  const sessions = requiredObservation(
    family.representativeSessions,
    reason.control(
      "representativeSessions",
      unavailableMember(family, "representativeSessions", "Authorized representative sessions")
    )
  );
  const expiresAt = sessions.approvalExpiresAt?.();
  const staged = await stage(
    family,
    selection(),
    {
      representativeSessions: sessions.authorized,
      ...(expiresAt !== undefined && { expiresAt }),
    },
    identity,
    family.observeRepresentativeIdentities ? { scope: "openid" } : {}
  );
  const representative = requiredObservation(
    staged.review.representative,
    reason.fixture("representative-review-events", "Representative review and approval events")
  );
  const approved = await Promise.all(
    sessions.authorized.map((session) => representative.approve(session, staged.review.revision))
  );
  if (!(approved.length && approved.every(Boolean))) {
    return { issued: false, grant: {}, grantors: undefined, authenticated: undefined };
  }
  const { code } = await staged.finish();
  const response = code ? await staged.client.redeem(code) : undefined;
  const body = record(response?.status === 200 ? await response.json().catch(() => undefined) : undefined);
  const issued = !!text(body.access_token);
  const identities = issued && response ? await family.observeRepresentativeIdentities?.(response) : undefined;
  const grant = issued ? grantFrom(body) : {};
  const authenticated = text(body.id_token) ? identities?.idToken : undefined;
  const grantors = identities?.grantors;
  const correlated =
    grantors &&
    sessions.authorized.every((session) => !!text(grantors[session])) &&
    sameFields(Object.values(grantors), grantorIds(grant));
  return {
    issued,
    grant,
    grantors: correlated ? grantors : undefined,
    authenticated: authenticated && correlated ? authenticated : undefined,
  };
}

export type RepresentativeGrant = Awaited<ReturnType<typeof representativeGrant>>;

/** An unobservable representative exchange cannot erase earlier ordinary subject/instance evidence. */
export async function tryRepresentativeGrant(family: AuthorizationFamily, identity: AuthorizationFamily["client"]) {
  try {
    return await representativeGrant(family, identity);
  } catch (error) {
    if (error instanceof CaseStop && error.outcome.outcome !== "error") {
      return { issued: false, grant: {}, grantors: undefined, authenticated: undefined };
    }
    throw error;
  }
}

/** Core 1429: the second client's subject.id, instance handles and grantor ids differ from the first client's. */
function distinctAcrossClients(
  first: Detail,
  separate: Detail,
  [representative, , otherRepresentative]: readonly RepresentativeGrant[]
): AssertionOutcome {
  const firstHandles = handlesOf(first);
  const separateHandles = handlesOf(separate);
  const subjects = [record(first.subject).id, record(separate.subject).id];
  if (!subjects.every((id) => text(id)) || firstHandles.length === 0 || separateHandles.length === 0) {
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "two-client-grants",
        "A subject.id and instance handles in both clients' grants, to compare across clients"
      ),
    };
  }
  const firstGrantors = representative?.issued ? grantorIds(representative.grant) : [];
  const secondGrantors = otherRepresentative?.issued ? grantorIds(otherRepresentative.grant) : [];
  const comparableGrantors =
    firstGrantors.length > 0 &&
    secondGrantors.length > 0 &&
    [...firstGrantors, ...secondGrantors].every((id) => text(id) !== undefined);
  const duplicate =
    subjects[0] === subjects[1] ||
    firstHandles.some((handle) => separateHandles.includes(handle)) ||
    firstGrantors.some((id) => !!id && secondGrantors.includes(id));
  if (duplicate) {
    return observed(
      "Grants issued to two clients",
      false,
      "",
      "Two clients were given the same identifier for one subject, grantor or instance."
    );
  }
  if (!comparableGrantors) {
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "representative-grantors",
        "Distinct subject and instance identifiers were observed; representative grants for both clients are needed to compare grantor identifiers."
      ),
    };
  }
  return observed(
    "Ordinary and representative grants issued to two clients",
    true,
    "Subject, grantor and instance identifiers differed across clients in the sampled grants.",
    ""
  );
}

/** Same-client stability does not depend on whether the second client's representative grant was observable. */
function representativeStability([first, again]: readonly RepresentativeGrant[]): AssertionOutcome | undefined {
  if (!(first?.issued && again?.issued)) {
    return undefined;
  }
  const firstIds = grantorIds(first.grant);
  const againIds = grantorIds(again.grant);
  if (!(firstIds.length && againIds.length && [...firstIds, ...againIds].every(Boolean))) {
    return undefined;
  }
  const sameSet = sameFields(firstIds, againIds);
  if (sameSet && !(first.grantors && again.grantors)) {
    return undefined;
  }
  return observed(
    "Two representative grants for one client",
    sameSet && isDeepStrictEqual(first.grantors, again.grantors),
    "The same representative grantor identifiers appeared in both grants for this client.",
    "A representative grantor identifier changed in the repeated grant."
  );
}

/**
 * The ID Token an OpenID Connect request makes this client's token response carry: `issued` is whether one came back,
 * `sub` its subject claim and `subjectId` the `subject.id` of the grant issued in the same response. Undefined when the
 * request was refused, which says nothing about what the AS would have issued.
 */
async function openIdTokenResponse(family: AuthorizationFamily, identity: AuthorizationFamily["client"]) {
  try {
    const result = await decidingRun(() => attempt(family, selection(), undefined, identity, { scope: "openid" }));
    if (!result.issued) {
      return;
    }
    const idToken = text(result.body.id_token);
    return {
      issued: !!idToken,
      sub: idToken ? jwtSubject(idToken) : undefined,
      subjectId: text(record(result.grant.subject).id),
      body: result.body,
    };
  } catch (error) {
    if (error instanceof CaseStop && error.outcome.outcome !== "error") {
      return;
    }
    throw error;
  }
}

type OpenIdTokenResponse = Awaited<ReturnType<typeof openIdTokenResponse>>;

const OPENID_RESPONSES = "Two clients' OpenID Connect token responses (scope openid)";

/**
 * AS-29c, Core 1431: the rule covers the `sub` of an ID Token "that the AS issues to the client". When both clients asked
 * for one and neither token response carried it, the condition is measured absent. An issued ID Token is judged: with no
 * representative, the person who authenticated is the subject, so `sub` is this client's `subject.id` and differs
 * between the clients. A representative's login is a separate fixture.
 */
function idTokenSubject(
  responses: readonly OpenIdTokenResponse[] | undefined,
  representatives: readonly RepresentativeGrant[] = []
): AssertionOutcome {
  const signedIn = representatives.flatMap(({ authenticated, grantors }) =>
    authenticated && grantors ? [{ authenticated, grantors }] : []
  );
  if (!responses && signedIn.length > 0 && signedIn.length === representatives.length) {
    return observed(
      "Representative grants and the ID Tokens issued with them",
      signedIn.every(({ authenticated, grantors }) => grantors[authenticated.authenticatedSession] === authenticated.subject),
      "Each ID Token's sub equals the grantors[].id of the representative who authenticated.",
      "An ID Token's sub is not the grantors[].id of the representative who authenticated."
    );
  }
  if (!responses) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "login-and-id-token",
        "A controlled representative login and the signed ID Token issued to it, to compare its sub with that grantor's grantors[].id."
      ),
    };
  }
  const answered = responses.flatMap((response) => (response ? [response] : []));
  if (answered.length < responses.length) {
    return {
      outcome: "not-run",
      reason: reason.productAnswered("request", "An issued grant for each client's OpenID Connect token request"),
    };
  }
  const issued = answered.filter(({ issued: carried }) => carried);
  if (issued.length === 0) {
    const { trigger } = requirementRecord("AS-29c");
    if (trigger.kind !== "core-condition") {
      throw new Error("AS-29c carries no Core condition to be not applicable under.");
    }
    return {
      outcome: "not-applicable",
      condition: { coreLine: trigger.coreLine, condition: trigger.condition },
      evidence: [
        {
          source: OPENID_RESPONSES,
          observation: "Both clients requested scope openid; each token response issued a grant and carried no id_token member.",
        },
      ],
    };
  }
  const subs = issued.map(({ sub }) => sub);
  return observed(
    OPENID_RESPONSES,
    issued.every(({ sub, subjectId }) => !!sub && sub === subjectId) && new Set(subs).size === subs.length,
    "Each issued ID Token's sub equals that client's grant subject.id, and the two clients' sub values differ.",
    "An issued ID Token's sub is missing, differs from that client's grant subject.id, or is shared by both clients."
  );
}

/**
 * AS-29d, Core 1433: a globally resolvable `subject.id` only on the owner's explicit choice. With no owner choice
 * arranged, two clients in distinct sectors that receive the same `subject.id` were given a global identifier unchosen.
 * A target that offers the choice is judged on it by 7.4-4 and 7.4-5; this record then needs that choice.
 */
export function globalSubjectOnlyByChoice(family: AuthorizationFamily, subjectId: unknown, otherSubjectId: unknown): AssertionOutcome {
  if (family.controls?.setIdentifierElection) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "subject-disclosure-choice",
        "An owner choice to disclose a global subject identifier to one client, with the consent evidence retained for that choice."
      ),
    };
  }
  // A missing subject.id is not a shared one: without both values there is nothing to compare (7.4-1 asks for them).
  if (!text(subjectId) || !text(otherSubjectId)) {
    return {
      outcome: "not-run",
      reason: reason.fixture("two-client-grants", "A subject.id and instance handles in both clients' grants, to compare across clients"),
    };
  }
  return observed(
    "Two client-facing grant series, with no owner identifier choice",
    subjectId !== otherSubjectId,
    "No owner choice was made, and the two clients received different subject.id values, so neither was given one globally resolvable identifier.",
    "With no owner choice to disclose it, two clients received the same subject.id."
  );
}

/** The `sub` claim of a compact JWT's payload, or undefined when the payload does not decode to an object with one. */
function jwtSubject(token: string): string | undefined {
  try {
    return text(record(JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"))).sub);
  } catch {
    return;
  }
}

/**
 * An observed pass whose clause also has a part no exchange on this deployment can show: the case keeps the pass as it was
 * measured and leaves the record Not run for the part only the implementer can state (a statement slot). A failure, or an
 * outcome that was never a pass, is returned as it was.
 */
function withStatementPart(outcome: AssertionOutcome, statementPart: string): AssertionOutcome {
  return outcome.outcome === "pass"
    ? {
        outcome: "not-run" as const,
        reason: reason.input(INPUT.statementList, statementPart),
        evidence: outcome.evidence,
        observedPass: true as const,
      }
    : outcome;
}

/** Core 1431 and 2545: compare the same authenticated person's observed ID Token subject across client sectors. */
function pairwiseIdToken(
  distinct: AssertionOutcome,
  [first, , other]: readonly RepresentativeGrant[],
  noSignIn?: AssertionOutcome
): AssertionOutcome {
  if (distinct.outcome === "fail") {
    return distinct;
  }
  if (noSignIn && !first && !other) {
    // Measured: the grants name no grantors, the OpenID Connect token responses of both clients carried no ID Token, and
    // subject.id and the instance handles differ between the clients. No exchange here can have a representative approve,
    // so no grantors[].id and no ID Token sub was ever issued to compare: that part is the implementer's to state.
    return withStatementPart(
      noSignIn,
      "The AS's account of the identifiers it would give a client for a grantor and in an ID Token, which no exchange here can show: it offers no representative approval and the sampled OpenID Connect token responses carried no ID Token. The case observed the subject.id and instance handles, which differed between the two clients."
    );
  }
  const left = first?.authenticated;
  const right = other?.authenticated;
  if (left && right && left.authenticatedSession === right.authenticatedSession && left.subject === right.subject) {
    return observed("Two client ID Token subject claims", false, "", "Two clients received the same ID Token subject.");
  }
  if (
    distinct.outcome !== "pass" ||
    !left ||
    !right ||
    left.authenticatedSession !== right.authenticatedSession ||
    !first?.grantors?.[left.authenticatedSession] ||
    !other?.grantors?.[right.authenticatedSession]
  ) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "correlated-sign-in-and-grant-identifiers",
        "Representative grants and correlated ID Token subjects for the same authenticated person in both clients."
      ),
    };
  }
  return observed(
    "Two client grant and ID Token exchanges",
    true,
    "The sampled subject, grantor, instance and authenticated ID Token subject identifiers differed across clients.",
    ""
  );
}

/**
 * Core 1398: an instance handle "is unique across sources" and "names the same instance in every stream of its source".
 * Both are read from ordinary routes of one subject: one grant of two streams of the fixture source, and the client's
 * handle for an instance of a second source the owner holds. A part the run could not obtain is undefined, never assumed.
 */
async function instanceHandleScope(family: AuthorizationFamily, fixtureHandles: readonly string[]) {
  const twoStreams = await (async () => {
    try {
      const result = await decidingRun(() => attempt(family, selection({ streams: [plain, optional] })));
      if (!result.issued) {
        return undefined;
      }
      const rows = Array.isArray(result.grant.streams) ? result.grant.streams.map(record) : [];
      return rows.length >= 2 && rows.every((row) => Array.isArray(row.instance_ids) && row.instance_ids.length > 0)
        ? rows.map((row) => row.instance_ids)
        : undefined;
    } catch (error) {
      if (error instanceof CaseStop && error.outcome.outcome !== "error") {
        return undefined;
      }
      throw error;
    }
  })();
  const otherSource = await family.controls?.otherSourceInstance?.(family.client.id);
  const otherSourceAgain = otherSource ? await family.controls?.otherSourceInstance?.(family.client.id) : undefined;
  return {
    /** Every stream of the one source names the same handles. */
    sameInstanceInEveryStream: twoStreams ? twoStreams.every((ids) => isDeepStrictEqual(ids, twoStreams[0])) : undefined,
    /** The second source's handle is not the fixture source's, and the client is given the same one each time it asks. */
    otherSourceHandle: otherSource
      ? { distinct: !fixtureHandles.includes(otherSource), stable: otherSource === otherSourceAgain }
      : undefined,
  };
}

/**
 * Core 1390: `grantors` is "Present only when representatives approved on the subject's behalf", and "Absence means the
 * subject approved". Every grant read here came from an ordinary approval by the owner, the subject. A grant that names
 * grantors anyway breaks the rule, whatever else was observed. When none does, the rule holds for each grant read; the
 * representative-approved grant is not needed to show that a subject-approved grant omits `grantors`.
 */
export function assessPairwiseGrantorPresence(ordinary: readonly Detail[]): AssertionOutcome {
  if (ordinary.some(grant => Object.hasOwn(grant, "grantors"))) {
    return observed("Subject-approved grant", false, "", "A grant names grantors although the subject approved it.");
  }
  if (ordinary.length === 0) {
    return {
      outcome: "not-run",
      reason: reason.fixture("issued-grant-observation", "A grant the subject approved."),
    };
  }
  return observed(
    "Subject-approved grants",
    true,
    `${ordinary.length === 1 ? "The grant the subject approved omits" : `Each of the ${ordinary.length} grants the subject approved omits`} grantors.`,
    ""
  );
}
/**
 * Core 1390: a grantor identifier is pairwise for the grant's client, from the representative grants
 * `[first client, first client again, second client]`. Observed only when all three were issued.
 */
export function assessRepresentativeGrantorIds([first, again, other]: readonly RepresentativeGrant[]):
  | AssertionOutcome
  | undefined {
  if (!(first?.issued && again?.issued && other?.issued)) {
    return undefined;
  }
  const firstIds = grantorIds(first.grant);
  const otherIds = grantorIds(other.grant);
  return observed(
    "Two client-facing representative grants",
    firstIds.length > 0 &&
      otherIds.length > 0 &&
      [...firstIds, ...otherIds].every(Boolean) &&
      sameFields(firstIds, grantorIds(again.grant)) &&
      firstIds.every((id) => !otherIds.includes(id)),
    "Each grantors[].id is the same in one client's two representative grants and differs for a second client.",
    "A grantors[].id changed for one client or matched a second client's."
  );
}

/**
 * The owner's review of one request whose optional stream, then the same stream made required, names an instance with no
 * eligible instance behind it. The stream is made ineligible from the request side, so no owner state is changed. Shared by
 * the records that judge the omission and the required refusal (AS-53a, AS-53b, AS-2d).
 */
export async function measureIneligibleStreams(family: AuthorizationFamily) {
  const client = await oauth(family);
  const detail = selection({ streams: [required, optional] });
  const entryPoints = entryPointsOf(client);
  const sendEach = (details: readonly unknown[]) =>
    Promise.all(entryPoints.map((entry) => sendOn(client, entry, details)));
  const sentControl = await sendEach([detail]);
  // The matched control: every named instance is eligible, so the same request issues both streams. Its handle is the
  // client's own for the owner's one instance; the stream is made ineligible from the request side by naming, on
  // that stream's row only, a handle with no eligible instance (Core 1220, 1226). No owner state is changed.
  const control = await issue(family, detail);
  const rows = Array.isArray(control.grant.streams) ? control.grant.streams.map(record) : [];
  const handles = rows.find((row) => row.name === FIXTURE.stream)?.instance_ids;
  const handle = text(Array.isArray(handles) ? handles[0] : undefined);
  requiredObservation(
    handle !== undefined,
    reason.fixture("issued-grant-observation", "The instance handle the control grant issued for the required stream")
  );
  // Two arms name an instance with no eligible instance behind it on the stream's row. The real arm names the client's
  // handle for a live instance of ANOTHER source the owner holds: well formed, and it exists. The ghost arm names the
  // handle the AS issued with its last character changed, which may be a malformed value rather than an unknown one.
  const otherInstance = await family.controls?.otherSourceInstance?.(family.client.id);
  const arms = [
    ...(otherInstance ? [{ label: "an instance of another source the owner holds", handle: otherInstance }] : []),
    { label: "an issued handle with its last character changed", handle: ineligibleHandle(handle ?? "") },
  ];
  // The owner's review may itself answer the request with an error and show no review. The owner is then offered one
  // action, deny. Where deny ends the client's transaction with a callback, that deny and the callback it lands
  // on are the exchanges the verdict rests on (Core 53, 1220, 1226).
  const reviewAnswered = <T>(run: () => Promise<T>) =>
    decidingRun(
      async (): Promise<
        { readonly value: T } | { readonly status: number; readonly concluded: Response | undefined }
      > => {
        try {
          return { value: await run() };
        } catch (error) {
          if (
            error instanceof ProductAnswer &&
            error.member === "authorization.review" &&
            error.status >= 400 &&
            error.status < 500
          ) {
            return { status: error.status, concluded: await concludeRefusedReview(family, error) };
          }
          throw error;
        }
      }
    );
  const callbackError = (answer: { readonly concluded?: Response | undefined }) =>
    answer.concluded ? callback(answer.concluded, family.client)?.get("error") : undefined;
  const armResults = [];
  for (const arm of arms) {
    const ineligible = { instance_ids: [arm.handle] };
    // biome-ignore lint/performance/noAwaitInLoops: Each arm is its own owner transaction on the same target.
    const retained = await reviewAnswered(() =>
      issue(family, selection({ streams: [required, { ...optional, ...ineligible }] }))
    );
    // biome-ignore lint/performance/noAwaitInLoops: Each arm is its own owner transaction on the same target.
    const refused = await reviewAnswered(async () =>
      (
        await stage(family, selection({ streams: [required, { ...optional, ...ineligible, necessity: "required" }] }))
      ).finish()
    );
    const omitted =
      "value" in retained &&
      retained.value.response?.status === 200 &&
      Array.isArray(retained.value.grant.streams) &&
      retained.value.grant.streams.length === 1 &&
      stream(retained.value.grant).name === FIXTURE.stream;
    const denied =
      "value" in refused
        ? refused.value.query?.get("error") === "access_denied" && !refused.value.code
        : callbackError(refused) === "access_denied";
    armResults.push({
      arm,
      omitted,
      denied,
      omittedStatus: "status" in retained ? retained.status : undefined,
      deniedStatus: "status" in refused ? refused.status : undefined,
      omittedDenyCallback: "status" in retained ? (callbackError(retained) ?? "none") : undefined,
      deniedDenyCallback: "status" in refused ? (callbackError(refused) ?? "none") : undefined,
    });
  }
  const [primary] = armResults;
  const ghost = armResults.at(-1);
  // Both arms, recorded: a well-formed unknown handle answered differently from a real ineligible instance is an AS-54 finding.
  const armsNote = armResults
    .map(
      ({ arm, omitted, denied, omittedStatus, deniedStatus, omittedDenyCallback, deniedDenyCallback }) =>
        `[${arm.label}: optional ${omittedStatus === undefined ? (omitted ? "left out" : "not left out") : `owner review HTTP ${omittedStatus}, then the owner's deny; callback error ${omittedDenyCallback}`}; required ${deniedStatus === undefined ? (denied ? "access_denied" : "not access_denied") : `owner review HTTP ${deniedStatus}, then the owner's deny; callback error ${deniedDenyCallback}`}]`
    )
    .join(" ");
  const armsDiffer =
    armResults.length > 1 &&
    primary !== undefined &&
    ghost !== undefined &&
    (primary.omitted !== ghost.omitted ||
      primary.denied !== ghost.denied ||
      primary.omittedStatus !== ghost.omittedStatus ||
      primary.deniedStatus !== ghost.deniedStatus);
  const armsEvidence = `${armsNote}${armsDiffer ? " The two arms were answered differently: an AS-54 equivalence finding." : ""}${otherInstance ? "" : " The real-instance arm was not available (no controls.otherSourceInstance), so the ghost handle alone decides."}`;
  return { armsEvidence, primary, sendEach, sentControl };
}

export async function stage(
  family: AuthorizationFamily,
  detail: Detail,
  choice?: AuthorizationOwnerChoice,
  identity = family.client,
  parameters: Readonly<Record<string, string>> = {},
  metadata?: Detail,
) {
  const client = await oauth(family, identity, await declaredSelectionRequest(family, detail), metadata);
  const response = await client.direct([detail], parameters);
  const review = await reviewFrom(family, response, choice);
  const finish = async (revision = review.revision) => {
    const result = await review.finish("approve", revision);
    const query = callback(result, identity);
    const code = query?.get("code");
    return { query, code, response: result };
  };
  return { client, review, finish };
}

/**
 * Approve a request and redeem its code. `grant` is what the token response issued: a response that is
 * not a 200 with an access token (an error that happens to carry grant-shaped JSON, RFC 6749 Section 5.2)
 * issued nothing, so its grant is empty and `issued` is false.
 */
export async function attempt(
  family: AuthorizationFamily,
  detail: Detail,
  choice?: AuthorizationOwnerChoice,
  identity = family.client,
  parameters: Readonly<Record<string, string>> = {},
  metadata?: Detail,
) {
  const prior = await stage(family, detail, choice, identity, parameters, metadata);
  const { query, code, response: approval } = await prior.finish();
  const response = code ? await prior.client.redeem(code) : undefined;
  const body = record(await response?.json());
  const issued = response?.status === 200 && !!text(body.access_token);
  return { ...prior, query, response, body, issued, grant: issued ? grantFrom(body) : {}, approval };
}

/** `attempt`, where a redeemed code that handed out no usable credentials leaves the case Not verified. */
async function exchangeGrant(
  family: AuthorizationFamily,
  detail: Detail,
  choice?: AuthorizationOwnerChoice,
  identity = family.client,
  parameters: Readonly<Record<string, string>> = {},
  metadata?: Detail,
) {
  const result = await attempt(family, detail, choice, identity, parameters, metadata);
  if (result.response && !result.issued) {
    if (isNonDecision(result.response.status)) {
      throw stop.rerun(`A protocol decision for the issued grant exchange (HTTP ${result.response.status})`);
    }
    if (result.response.status === 400 && result.body.error === "invalid_grant") {
      return result;
    }
    throw result.response.status >= 400 && !isNonDecision(result.response.status)
      ? new CaseStop({
          outcome: "not-run",
          reason: reason.productAnswered("request", "Successful token exchange for the issued grant"),
        })
      : stop.rerun("Successful token exchange for the issued grant");
  }
  return result;
}

/** The product refusing the owner's choice at the review step: an OAuth refusal, answered there or sent back to the client. */
function refusesChoiceAtReview(error: unknown): error is ProductAnswer & { readonly errorCode: string } {
  return (
    error instanceof ProductAnswer &&
    error.member === "authorization.review" &&
    // A redirect back to the client with the error is the same refusal, sent the way Core's OAuth binding sends it.
    [302, 303, 400, 403].includes(error.status) &&
    error.errorCode !== undefined &&
    REFUSAL_ERRORS.has(error.errorCode)
  );
}

/** A token without a Core grant decides the delivery check, but gives no grant to inspect for another duty. */
function requireGrantForDetails({
  issued,
  grant,
}: Pick<Awaited<ReturnType<typeof attempt>>, "issued" | "grant">): void {
  requiredObservation(
    !issued || Object.keys(grant).length > 0,
    reason.fixture(
      "issued-grant-observation",
      "The decoded Core grant issued with this token. See AS-32/token-response-carries-granted-authorization-details."
    )
  );
}

export async function issue(...args: Parameters<typeof exchangeGrant>) {
  const result = await exchangeGrant(...args);
  requireGrantForDetails(result);
  return result;
}

/** The minimum fixture's request: a required stream that carries a minimum, and an optional stream. */
function minimaRequest() {
  const constraint = {
    ...required,
    fields: [FIXTURE.minimum, FIXTURE.removable],
    time_range: DATE_RANGE,
    minimum: { fields: [FIXTURE.minimum], time_range: MINIMUM_RANGE },
  };
  const detail = selection({ streams: [constraint, optional] });
  // The owner keeps the request's own time window: a date narrowing is set up only where the time minimum is the subject.
  const chosen = { fields: [FIXTURE.floor, FIXTURE.minimum] };
  return { detail, chosen };
}

/** The minimum fixture: the request, and the approval of it at its minimum after the owner declines the optional stream. */
async function minimaFixture(family: AuthorizationFamily, issueControl = issue) {
  const { detail, chosen } = minimaRequest();
  const approved = await issueControl(family, detail, {
    streams: { [FIXTURE.stream]: chosen, [FIXTURE.optional]: null },
  });
  return { detail, chosen, approved };
}

/**
 * The owner's narrowing is the subject of a record. Core 1250 only lets the AS offer it (MAY), so a product whose consent
 * surface does not carry the edit through has not shown a wrong grant or refusal: the record did not run, and says why.
 */
const NARROWING_SUBJECT = "owner-narrowing-is-the-subject";
const narrowingSubjectNotRun = (): AssertionOutcome => ({
  outcome: "not-run" as const,
  reason: reason.input(
    NARROWING_SUBJECT,
    "The owner's narrowing is the subject of this record, and Core 1250 only lets the AS offer it (MAY); the owner page did not carry the edit through to a decision."
  ),
});

/** AS-30b judges a refusal or the exact fields the owner reviewed; a missing review is not a pass. */
export function belowFloorCheck(input: {
  readonly floor: readonly string[];
  readonly issued: boolean;
  readonly issuedFields?: readonly string[] | undefined;
  readonly reviewedFields?: readonly string[] | undefined;
  readonly refused?: boolean;
  readonly notCarried?: boolean;
}): boolean | undefined | "narrowing" {
  if (input.issued) {
    if (!input.floor.every((field) => input.issuedFields?.includes(field))) return false;
    return input.reviewedFields === undefined ? undefined : sameFields(input.issuedFields, input.reviewedFields);
  }
  if (input.notCarried) return "narrowing";
  return input.refused ? true : undefined;
}

/** Core 6.11-1 / 4.3-6, optional leg: the declined optional stream is omitted AND the required stream is retained in
 * that same grant. Undefined when no declined grant was issued to read. */
export function declinedOptionalAndRequiredRetained(
  declinedStreamNames: readonly string[] | undefined,
  optionalStream: string,
  requiredStream: string
): boolean | undefined {
  if (declinedStreamNames === undefined) return undefined;
  return !declinedStreamNames.includes(optionalStream) && declinedStreamNames.includes(requiredStream);
}

/** Core 6.11-13: every expected retained stream is present and carries at least one resolved field. */
export function everyRetainedStreamHasField(
  streams: readonly { readonly name?: unknown; readonly fields?: unknown }[],
  expectedNames: readonly string[]
): boolean {
  return (
    expectedNames.length > 0 &&
    expectedNames.every((name) => {
      const row = streams.find((candidate) => candidate.name === name);
      return row !== undefined && Array.isArray(row.fields) && row.fields.length > 0;
    })
  );
}

/** Core 6.11-9: required_fields is the schema floor on every row read, whatever each stream's minimum or necessity.
 * Undefined when no row was read, so missing evidence is never a pass. */
export function requiredFieldsAreSchemaFloor(
  rows: readonly { readonly required_fields?: unknown }[],
  floor: readonly string[]
): boolean | undefined {
  if (rows.length === 0) return undefined;
  return rows.every((row) => isDeepStrictEqual(row.required_fields, [...floor]));
}

/** Core 5.R879-1: the declared meaning counts only in the time field's own context (its name or a bound in the same
 * rendered sentence), not as a fixture phrase anywhere on the page. A product may show the field's name as words
 * ("Statement day" for `statement_day`), so the name is compared without case and with `_` or `-` read as a space. */
export function consentTimeMeaningInContext(text: string, meaning: string, context: readonly string[]): boolean {
  const words = (value: string) => value.toLowerCase().replace(/[_-]+/gu, " ").replace(/\s+/gu, " ").trim();
  return text
    .split(/(?<=[.!?])\s+|\n+/u)
    .some((sentence) =>
      sentence.includes(meaning) &&
      context.some((term) => term !== "" && (sentence.includes(term) || words(sentence).includes(words(term))))
    );
}

/** Explain a failed AS-30b sub-check using only the field names already observed. */
export function as30bFailure(input: {
  readonly baseline: boolean | undefined;
  readonly baselineFields: readonly unknown[] | undefined;
  readonly ceiling: boolean | undefined | "narrowing";
  readonly floor: readonly string[];
  readonly issuedFields: readonly string[] | undefined;
  readonly reviewedFields: readonly string[] | undefined;
}): string {
  const names = (fields: readonly unknown[] | undefined) =>
    fields === undefined ? "not captured" : "[" + fields.map((field) => typeof field === "string" ? field : "<non-string>").join(", ") + "]";
  if (input.baseline === false) return `The baseline grant exceeded its approved fields or time window. Issued fields: ${names(input.baselineFields)}.`;
  if (input.ceiling === false) return "The field-ceiling check returned an authorization code or an issued grant outside its allowed selection.";
  const missing = input.floor.filter((field) => !input.issuedFields?.includes(field));
  if (missing.length > 0) return `The issued grant omitted the schema floor ${names(missing)}. Issued fields: ${names(input.issuedFields)}.`;
  return `The issued fields ${names(input.issuedFields)} did not match the owner-reviewed fields ${names(input.reviewedFields)}.`;
}

/** The below-minimum time probe: a real issuance decides; with no carried valid control it is the narrowing step. */
function timeProbeOf(
  seen: boolean | undefined | "narrowing",
  code: string | null | undefined,
  controlNotCarried: boolean
) {
  if (code) {
    return false;
  }
  return controlNotCarried ? ("narrowing" as const) : seen;
}

/** An approval the product answered as stale (409) or malformed (400 invalid_request) decided nothing about the grant. */
async function approvalNotCarried(result: { issued: boolean; query?: unknown; approval?: Response | undefined }): Promise<boolean> {
  const { approval } = result;
  if (result.issued || result.query || !approval) {
    return false;
  }
  if (approval.status === 409) {
    return true;
  }
  return (
    approval.status === 400 &&
    record(
      await approval
        .clone()
        .json()
        .catch(() => undefined)
    ).error === "invalid_request"
  );
}

// One exchange issues the reviewed grant, then refuses stale approval: the review, its artifact, and the decision are judged together.
const EXACT_REVIEW_RECORDS = [
  "AS-15a",
  "AS-15b",
  "AS-15c",
  "6.11-11",
  "6.12-33",
  "6.16-11",
  "7.2-6",
  "7.2-8",
  "7.2-15",
  "7.2-17"
] as const;

/** A successful record list as each record's key and content (its `data`), or null when the answer is not one. */
async function listedRecords(response: Response): Promise<(readonly [string, Readonly<Record<string, unknown>>])[] | null> {
  const body = record(await response.json().catch(() => undefined));
  if (response.status !== 200 || !Array.isArray(body.data)) {
    return null;
  }
  return body.data.map((row) => {
    const item = record(row);
    return [String(item[FIXTURE.floor] ?? record(item.data)[FIXTURE.floor] ?? item.key ?? ""), record(item.data)] as const;
  });
}

/** The sorted record keys of a successful record list, or null when the answer is not one. */
const recordKeys = async (response: Response): Promise<string[] | null> =>
  (await listedRecords(response))?.map(([key]) => key).sort() ?? null;

/** True when two reads of one record give some plain value of the same field differently. */
function contentDiffers(own: Readonly<Record<string, unknown>>, read: Readonly<Record<string, unknown>>): boolean {
  // A nested value (a reference, a blob's address) may name things as each reader knows them, so it is not compared.
  const plain = (value: unknown) => value !== undefined && (value === null || typeof value !== "object");
  return Object.entries(read).some(([field, value]) => plain(value) && plain(own[field]) && own[field] !== value);
}

const AI_TRAINING = "https://pdpp.dev/processing/ai_training";
/** A purpose code outside Appendix A: its grant must carry purpose_description (Section 6, purpose_code). */
const OUTSIDE_APPENDIX_A = "https://example.invalid/purpose/conformance-outside-appendix-a";
const ISSUED_GRANT = "Issued grant from the authenticated token exchange";
/** Grant members that state what a stream authorizes; an extension that carries one could widen the Core rows. */
const AUTHORITY_KEYS: readonly string[] = [
  "streams",
  "fields",
  "required_fields",
  "resources",
  "instance_ids",
  "time_constraint",
  "processing_permissions",
  "access_mode",
];

const isAbsoluteUri = (value: unknown) => typeof value === "string" && URL.canParse(value);

/** Whether an extension value, at any depth, names an authority member of the Core grant. */
function carriesAuthorityKey(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(carriesAuthorityKey);
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return Object.entries(value).some(([key, member]) => AUTHORITY_KEYS.includes(key) || carriesAuthorityKey(member));
}

/**
 * A conditional Section 7 record whose Core condition the issued grant does not meet: not applicable, with the
 * exchange as evidence. Only a condition the exchange shows absent qualifies; an undecided exchange is not verified.
 */
function notApplicableOn(
  id: string,
  observation: string,
  evidence: Awaited<ReturnType<typeof exchangeEvidence>>
): AssertionOutcome {
  const { trigger } = requirementRecord(id);
  if (trigger.kind !== "core-condition") {
    throw new Error(`${id} carries no Core condition to be not applicable under.`);
  }
  if (evidence.length === 0 || !evidence.every(({ decisive }) => decisive)) {
    return {
      outcome: "error" as const,
      reason: reason.suiteError("Decoded authorization exchange bound to this record"),
    };
  }
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [
      { source: ISSUED_GRANT, observation },
      ...evidence.map(({ source, observation: seen }) => ({ source, observation: seen })),
    ],
  };
}

const PROCESSING_PERMISSION_BASE = "https://pdpp.dev/processing/";

/**
 * Whether an extension value, at any depth, carries a processing permission: a `processing_permissions` member, a
 * Core processing permission URI, or a permission the grant itself lists.
 */
function carriesProcessingPermission(value: unknown, listed: unknown): boolean {
  const permissions = new Set(Array.isArray(listed) ? listed.filter((item) => typeof item === "string") : []);
  const visit = (member: unknown): boolean => {
    if (typeof member === "string") {
      return permissions.has(member) || member.startsWith(PROCESSING_PERMISSION_BASE);
    }
    if (Array.isArray(member)) {
      return member.some(visit);
    }
    if (typeof member !== "object" || member === null) {
      return false;
    }
    return Object.entries(member).some(
      ([key, item]) => key === "processing_permissions" || permissions.has(key) || key.startsWith(PROCESSING_PERMISSION_BASE) || visit(item)
    );
  };
  return visit(value);
}

/** The processing permissions an issued grant lists: absent (none approved), or a non-empty list of unique absolute URIs. */
function isApprovedPermissionSet(value: unknown): boolean {
  return (
    value === undefined ||
    (Array.isArray(value) && value.length > 0 && value.every(isAbsoluteUri) && new Set(value).size === value.length)
  );
}

/**
 * AS-15a's second-instance parts stay unobserved, not stopping the case, when the owner review of the instance choice
 * cannot be shown: a missing review input, or the product's 4xx answer to a review step the target cannot complete.
 */
const unshownInstanceChoice = (error: unknown) =>
  (error instanceof CaseStop && error.outcome.outcome === "not-run") ||
  (error instanceof ProductAnswer && error.status >= 400 && error.status < 500);

/**
 * The handle the AS issues this client for the owner's other instance of the fixture source: the owner's second
 * connection (setSecondInstance) picked alone, read back from the grant's stream. AS-11b counts handles in one request,
 * so a second well-formed handle the AS issued is enough; it need not be eligible. Undefined when the target cannot
 * arrange a second instance or the grant for it is not issued.
 */
export async function secondInstanceHandle(
  family: AuthorizationFamily,
  stream: string,
  fields: readonly string[],
  own: string | undefined
): Promise<string | undefined> {
  const arrange = family.controls?.setSecondInstance;
  if (!(arrange && own)) return undefined;
  try {
    const listed = await arrange();
    const raw = Array.isArray(listed) ? [...new Set(listed.filter((handle): handle is string => typeof handle === "string"))] : [];
    for (const handle of raw.reverse()) {
      // biome-ignore lint/performance/noAwaitInLoops: one owner transaction at a time on the same target.
      const result = await attempt(family, selection({ streams: [{ name: stream, fields: [...fields] }] }), {
        streams: { [stream]: { instanceIds: [handle] } },
      });
      const row = (Array.isArray(result.grant.streams) ? result.grant.streams : []).map(record).find((entry) => entry.name === stream);
      const ids = Array.isArray(row?.instance_ids) ? (row.instance_ids as unknown[]) : [];
      const issued = ids.map(text).find((id) => id !== undefined && id !== own);
      if (result.issued && issued) return issued;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * 7-1398-4 beyond the ordinary grant's one handle. The target gives the owner a second eligible instance of the fixture
 * source (setSecondInstance answers the source's instance handles as the owner's own routes list them) and the owner
 * picks both. An issued grant is judged on that stream's handles. A refusal is kept as measured: when the AS refuses the
 * two-instance pick (or the owner's page takes one account only) but issues a grant for each instance picked alone, no issued stream can list more than one handle,
 * so uniqueness among several handles does not arise (Core 1398: "Multiple handles authorize fan-in only when
 * explicitly listed"). The verdict names that part as not applicable and the handle checks as observed. Nothing is
 * returned (the ordinary grant's outcome stands) when the target cannot arrange two instances.
 */
async function multipleInstanceHandles(
  family: AuthorizationFamily,
  detail: Detail,
  ordinary: readonly Detail[],
  ordinaryGrant: Detail
): Promise<Record<string, AssertionOutcome>> {
  const arrange = family.controls?.setSecondInstance;
  if (!(arrange && ordinary.every(hasUniqueHandles) && ordinary.every((row) => hasOpaqueHandles(row, ordinaryGrant)))) {
    return {};
  }
  const picking = (handles: readonly string[]): AuthorizationOwnerChoice => ({
    streams: { [FIXTURE.stream]: { instanceIds: [...handles] } },
  });
  const streamOf = (grant: Detail) =>
    (Array.isArray(grant.streams) ? grant.streams : []).map(record).find((entry) => entry.name === FIXTURE.stream);
  try {
    const listed = await arrange();
    const eligible = Array.isArray(listed) ? [...new Set(listed.filter((handle) => typeof handle === "string"))] : [];
    if (eligible.length < 2) {
      return {};
    }
    const picked = eligible.slice(0, 2);
    let refusal: string | undefined;
    let both: Awaited<ReturnType<typeof attempt>> | undefined;
    try {
      both = await attempt(family, detail, picking(picked));
    } catch (error) {
      if (error instanceof OwnerPageRefusal && error.notice.code !== undefined && !isTemporaryError(error.notice.code) && (error.notice.status ?? 400) < 500) {
        refusal = ownerPageNoticeText(error.notice);
      } else if (error instanceof ProductAnswer && error.status >= 400 && error.status < 500) {
        refusal = `${error.member} answered HTTP ${error.status}${error.errorCode ? ` ${error.errorCode}` : ""}`;
      } else if (error instanceof OneAccountPerRequest) {
        refusal = OneAccountPerRequest.said;
      } else {
        throw error;
      }
    }
    if (both?.issued) {
      const row = streamOf(both.grant);
      const handles = row?.instance_ids;
      const count = Array.isArray(handles) ? handles.length : 0;
      return {
        "7-1398-4": withExchangeEvidence(
          observed(
            `Issued grant for one stream after the owner picked both of the source's ${eligible.length} eligible instances`,
            count === picked.length && !!row && hasUniqueHandles(row) && hasOpaqueHandles(row, both.grant),
            `The stream lists ${count} distinct, non-empty instance handles, one for each instance the owner picked, and none spells out the stream name or source id.`,
            `The stream lists ${shownValue(handles)} for the ${picked.length} instances the owner picked: a handle is repeated, empty, missing or not opaque.`
          ),
          await exchangeEvidence(both.response)
        ),
      };
    }
    // A refusal is the product's 4xx on a review step, or an OAuth error the approval returned instead of a code.
    const callbackError = both?.query?.get("error") ?? undefined;
    const refused = refusal ?? (both && !both.query?.get("code") && callbackError
        ? `the approval returned error=${callbackError} instead of a code`
        : undefined);
    if (!refused) {
      // The pick ended without a grant and without a refusal: not a measured refusal.
      return {};
    }
    // The control: each instance picked alone is issued with exactly that one handle, so the refusal is of the pair.
    const alone: Awaited<ReturnType<typeof attempt>>[] = [];
    // biome-ignore lint/performance/noAwaitInLoops: The owner browser carries one review at a time.
    for (const handle of picked) alone.push(await attempt(family, detail, picking([handle])));
    const singleIssued = alone.every(({ issued, grant }) => {
      const row = issued ? streamOf(grant) : undefined;
      return !!row && hasUniqueHandles(row) && hasOpaqueHandles(row, grant) && Array.isArray(row.instance_ids) && row.instance_ids.length === 1;
    });
    if (!singleIssued) {
      return {};
    }
    return {
      "7-1398-4": {
        outcome: "pass",
        evidence: [
          {
            source: "Issued grants (the ordinary grant and one for each of two instances picked alone)",
            observation:
              "Observed: every issued stream lists non-empty instance handles, none repeated, and none spells out the stream name or the source id.",
          },
          {
            source: `Owner review naming both of the source's ${eligible.length} eligible instances for one stream`,
            observation: `Not applicable, measured: the AS refused the two-instance pick (${refused}) and issued a grant for each instance picked alone, so no issued stream lists more than one handle and uniqueness among several handles was not observed. A target that issues a grant naming several handles is judged on that grant.`,
          },
        ],
      },
    };
  } catch (error) {
    // The ordinary grant's records stand; only this record carries why the two-instance exchange was not observed.
    const outcome = stopOutcomeOf(error);
    if (outcome === undefined) throw error;
    return { "7-1398-4": outcome };
  }
}

/**
 * 7-1383-5: the one exchange whose purpose code is outside Appendix A. Such a code is reviewed with a description, and
 * the grant it issues must carry that description. No other exchange sends a code outside Appendix A.
 */
async function outsidePurposeRecord(family: AuthorizationFamily): Promise<AssertionOutcome> {
  const outside = await issue(
    family,
    selection({ purpose_code: OUTSIDE_APPENDIX_A, purpose_description: PURPOSE_DESCRIPTION })
  );
  if (!outside.issued) {
    return {
      outcome: "inconclusive" as const,
      reason: reason.rerun("An issued grant for a purpose code outside Appendix A"),
    };
  }
  return withExchangeEvidence(
    observed(
      "Issued grant for a purpose code outside Appendix A",
      outside.grant.purpose_code === OUTSIDE_APPENDIX_A && outside.grant.purpose_description === PURPOSE_DESCRIPTION,
      "The issued grant carries the purpose_description for its purpose code outside Appendix A.",
      "The issued grant for a purpose code outside Appendix A omits its purpose_description or changes its code."
    ),
    await exchangeEvidence(outside.response)
  );
}

/**
 * 7-1389-5 and 7-1391-6: conditional rows the issued grant decides. Each is judged when the grant shows its Core
 * condition present, and is not applicable when the grant shows it absent.
 */
function conditionalGrantRows(
  grant: Detail,
  shapeRow: (matches: boolean, success: string, failure: string) => AssertionOutcome,
  evidence: Awaited<ReturnType<typeof exchangeEvidence>>,
  revision: string | undefined
): Record<string, AssertionOutcome> {
  const aiTraining = Array.isArray(grant.processing_permissions) && grant.processing_permissions.includes(AI_TRAINING);
  return {
    "7-1389-5": aiTraining
      ? shapeRow(
          grant.expires_at !== undefined,
          "The grant carrying the AI training permission states its expires_at.",
          "The grant carries the AI training permission without an expires_at."
        )
      : notApplicableOn("7-1389-5", "The issued grant does not carry the AI training permission.", evidence),
    "7-1391-6":
      grant.extensions === undefined
        ? notApplicableOn("7-1391-6", "The issued grant carries no extensions member.", evidence)
        : shapeRow(
            !carriesAuthorityKey(grant.extensions) && resolvesRequestedSelection(grant, revision),
            "The extensions name no stream, field, resource, time bound, access mode or processing permission, so they widen nothing the Core rows authorize.",
            "An extension names an authority member of the grant, which could widen what the Core rows authorize."
          ),
  };
}

/** Section 7 rows the same issued grant decides, each judged with the exchange as evidence by `shapeRow`. */
function sectionSevenRows(
  grant: Detail,
  detail: Detail,
  shown: Detail | undefined,
  streams: readonly Detail[],
  shapeRow: (matches: boolean, success: string, failure: string) => AssertionOutcome
): Record<string, AssertionOutcome> {
  return {
    "7-1378-4": shapeRow(
      exactKeys(grant.subject, ["id"]) && text(record(grant.subject).id) !== undefined,
      "The issued subject is exactly { id }.",
      "The issued subject has a member other than id, or no id."
    ),
    "7-1379-4": shapeRow(
      exactKeys(grant.client, ["client_id"]) || exactKeys(grant.client, ["client_id", "client_display"]),
      "The issued client is { client_id } or { client_id, client_display }.",
      "The issued client has a member beyond client_id and client_display."
    ),
    "7-1379-5":
      shown === undefined
        ? {
            outcome: "not-run" as const,
            reason: reason.fixture(
              "rendered-requester-metadata",
              "Requester metadata actually shown in the matched consent review."
            ),
          }
        : shapeRow(
            retainedDisplayMatches(record(grant.client).client_display, shown),
            "Any retained client_display members match requester metadata presented in consent.",
            "The retained client_display has a member not presented in consent, or differs from it."
          ),
    "7-1379-7":
      shown === undefined
        ? {
            outcome: "not-run" as const,
            reason: reason.fixture(
              "rendered-requester-metadata",
              "Whether the matched consent review presented a policy_uri."
            ),
          }
        : shapeRow(
            record(record(grant.client).client_display).policy_uri === shown.policy_uri,
            "The grant retains an exact presented policy_uri or omits it when not presented.",
            "The grant changes or adds a policy_uri, or omits one presented during consent."
          ),
    "7-1380-4": shapeRow(
      exactKeys(grant.source, ["kind", "id"]) &&
        text(record(grant.source).kind) !== undefined &&
        isDeepStrictEqual(record(grant.source).id, record(detail.source).id),
      "The issued source is exactly { kind, id } and names the requested source.",
      "The issued source has a member beyond kind and id, or names another source."
    ),
    "7-1385-5": shapeRow(
      grant.processing_permissions === undefined,
      "No processing permission was approved, and the grant omits processing_permissions.",
      "The grant carries processing_permissions although no permission was approved."
    ),
    "7-1386-5": shapeRow(
      everyStream(streams, hasNoWildcardField),
      "Every issued stream lists concrete fields, with no wildcard.",
      "An issued stream carries a wildcard field."
    ),
    "7-1390-4": shapeRow(
      grant.grantors === undefined,
      "The grant omits grantors, as the subject approved it.",
      "The grant names grantors although the subject approved it."
    ),
    // Core 1391: the duty is a "never", so every issued grant is a sample of it. This grant is judged on what it carries.
    "7-1391-7": shapeRow(
      !carriesProcessingPermission(grant.extensions, grant.processing_permissions),
      grant.extensions === undefined
        ? "The issued grant has no extensions member, so it carries no processing permission in extensions."
        : "The issued extensions carry no processing_permissions member and no processing permission URI.",
      "The issued extensions carry a processing permission."
    ),
    "7-1397-5": shapeRow(
      everyStream(streams, hasConcreteName),
      "Every issued stream has a concrete name.",
      "An issued stream name is a wildcard or empty."
    ),
    "7-1398-4": !everyStream(streams, hasUniqueHandles)
      ? shapeRow(false, "", "An issued stream repeats an instance handle or lists an empty one.")
      : !everyStream(streams, (row) => hasOpaqueHandles(row, grant))
        ? shapeRow(false, "", "An issued instance handle spells out the stream name or the source id.")
        : {
            outcome: "not-run",
            reason: reason.fixture("independent-multiple-instance-handles",
              "A reviewed grant with at least two independently verified eligible instances of one stream."),
          },
    "7-1399-6": shapeRow(
      everyStream(streams, hasTopLevelFields),
      "Every issued field is a top-level field name.",
      "An issued field names a nested path."
    ),
  };
}

export function earlierChoiceLabelBound(
  label: unknown,
  earlierRetained: readonly unknown[],
  shown: unknown,
  artifact: unknown,
  retainedFinal: unknown
): boolean {
  if (label === undefined || label === null) {
    return false;
  }
  return (
    earlierRetained.some((saved) => isDeepStrictEqual(saved, label)) ||
    [shown, artifact, retainedFinal].every((entry) => isDeepStrictEqual(entry, label))
  );
}

/**
 * The members of a review Core 1411 binds: the decision fields and the bound display text. Members the page derives
 * for layout (statements, claim presentation, time wording, sort field and the like) are not decision fields.
 */
export function decisionMembers(
  terms: AuthorizationReviewTerms,
  /** The artifact the review is compared to. `clientDisplay` is compared on every member the page rendered, and the artifact must carry each one with an equal value: a rendered member the artifact omits is a difference (Core 1411). The one member not counted is the client_id the page falls back to when the client has no display name; that text is `requesterLabel`, which is compared. */
  boundTo?: AuthorizationReviewTerms
): Record<string, unknown> {
  const stream = (row: unknown) => {
    const { name, fields, instance_ids, required_fields, resources, time_constraint } = record(row);
    return { name, fields, instance_ids, required_fields, resources, time_constraint };
  };
  const {
    clientDisplay,
    clientId,
    declarationLabel,
    earlierDeclarationLabels,
    expiresAt,
    purposeCode,
    purposeDescription,
    requesterLabel,
    retention,
  } = terms;
  const rendered = Object.fromEntries(
    Object.entries(clientDisplay ?? {}).filter(
      // A member a read of the review or the record gives as null is one it does not have.
      ([name, value]) =>
        value !== null &&
        !(boundTo && name === "name" && value === clientId && boundTo.clientDisplay === undefined)
    )
  );
  // The artifact's label counts only when it is its client_id or a display name it binds. The page's label is what it rendered.
  const boundLabel =
    boundTo || requesterLabel === clientId || requesterLabel === clientDisplay?.name ? requesterLabel : undefined;
  // A declaration name the page shows with no language tag, against an artifact whose review states no label, is a flat name
  // the AS does not tag or bind: Core binds the exact streams, fields, purpose, retention, client and expiry (Core 897), and the
  // display text it binds is the text of a language-mapped declaration. A tagged label the artifact lacks still differs.
  const flatUnboundName = boundTo !== undefined && boundTo.declarationLabel === undefined && declarationLabel?.language === null;
  return {
    clientDisplay: clientDisplay === undefined ? undefined : Object.keys(rendered).length === 0 && boundTo?.clientDisplay === undefined ? undefined : rendered,
    clientId,
    declarationLabel: flatUnboundName ? undefined : declarationLabel,
    earlierDeclarationLabels,
    expiresAt,
    purposeCode,
    purposeDescription,
    requesterLabel: boundLabel,
    retention,
    streams: (Array.isArray(terms.streams) ? terms.streams : []).map(stream),
  };
}

/** The members on which two decision-member views differ, each with both values, for the evidence line. */
function differingMembers(shown: Record<string, unknown>, bound: Record<string, unknown>): string {
  const names = [...new Set([...Object.keys(shown), ...Object.keys(bound)])].filter(
    (name) => !isDeepStrictEqual(shown[name], bound[name])
  );
  return names.length === 0
    ? ""
    : ` (differs in ${names.map((name) => `${name}: review ${JSON.stringify(shown[name])}, artifact ${JSON.stringify(bound[name])}`).join("; ")})`;
}

type NarrowingOption = "keep" | "delete";

/**
 * Core 1530 as sentences the owner's own text must carry. `keep`: the existing copy stays usable on the old grant's
 * terms, data the new grant does not cover included. `delete`: the client deletes its copy from the old grant, subject
 * to the erasure exclusions, and only what the new grant covers can return, by being read again.
 */
const NARROWING_EFFECTS: Readonly<Record<NarrowingOption, readonly (readonly [label: string, pattern: RegExp])[]>> = {
  keep: [
    ["the existing copy stays", /\b(?:existing|already[- ]received|its) (?:copy|data)\b|\bkeep the data\b/iu],
    [
      "on the old grant's terms",
      /\b(?:old|previous|earlier|original) grant(?:'s)? terms\b|\b(?:old|previous|earlier|original) grant(?:'s)?\b.*\bterms\b/iu,
    ],
    ["data the new grant does not cover", /\b(?:not cover|does not cover|outside the new grant|not covered)\b/iu],
  ],
  delete: [
    ["the client deletes its copy", /\bdelete\b.*\b(?:copy|data)\b|\b(?:copy|data)\b.*\bdelete\b/isu],
    ["the erasure exclusions", /\bexclusions?\b|\bexceptions?\b/iu],
    [
      "only covered data comes back by being read again",
      /\bnew grant\b.*\b(?:come back|return)\b.*\bread(?:ing)?\b/isu,
    ],
  ],
};

/**
 * Sentences that say the opposite of the option. `keep` must not delete or disable the old copy; `delete` must not
 * leave the copy usable.
 */
const NARROWING_CONTRADICTIONS: Readonly<Record<NarrowingOption, readonly RegExp[]>> = {
  keep: [
    /\b(?:must|shall|has to|have to|will|should)\s+(?:also\s+)?(?:delete|erase|destroy|discard)\b/iu,
    /\b(?:is|are|gets?|be|will be|must be)\s+(?:deleted|erased|destroyed|discarded)\b/iu,
    /\bunusable\b|\bno longer (?:be )?(?:usable|kept)\b|\b(?:must|may|can|shall) not (?:keep|continue (?:to )?(?:keep|us))/iu,
  ],
  delete: [
    /\b(?:stays?|remains?) (?:usable|in use|available for use)\b/iu,
    /\b(?:need|needs|does|do) not (?:have to )?delete\b|\bis not (?:required|obliged) to delete\b/iu,
  ],
};

const sentencesOf = (
  text: string
): readonly { readonly text: string; readonly start: number; readonly end: number }[] =>
  [...text.matchAll(/[^.!?]*(?:[.!?]+|$)/gu)]
    .filter((m) => m[0].trim().length > 0)
    .map((m) => ({ text: m[0].trim(), start: m.index, end: m.index + m[0].length }));

/** Each sentence the match of `pattern` touches, quoted. Empty when the pattern does not match. */
function matchedSentences(rendered: string, pattern: RegExp): readonly string[] {
  const single = sentencesOf(rendered).find((sentence) => pattern.test(sentence.text));
  if (single) {
    return [single.text];
  }
  const found = pattern.exec(rendered);
  if (!found) {
    return [];
  }
  const [from, to] = [found.index, found.index + found[0].length];
  return sentencesOf(rendered)
    .filter((sentence) => sentence.start < to && sentence.end > from)
    .map((sentence) => sentence.text);
}

export interface NarrowingJudgement {
  /** One line per pattern (or contradiction guard): the sentence it matched, or that it did not match. */
  readonly notes: readonly string[];
  readonly stated: boolean;
}

/** The owner's own wording for one option, judged against Core 1530 without any reviewer. */
export function narrowingEffectStated(option: NarrowingOption, rendered: string): NarrowingJudgement {
  const notes: string[] = [];
  let stated = true;
  for (const [label, pattern] of NARROWING_EFFECTS[option]) {
    const sentences = matchedSentences(rendered, pattern);
    stated &&= sentences.length > 0;
    notes.push(
      sentences.length > 0
        ? `${option}: ${label} matched "${sentences.join(" ")}"`
        : `${option}: ${label} matched no sentence`
    );
  }
  for (const pattern of NARROWING_CONTRADICTIONS[option]) {
    const sentences = matchedSentences(rendered, pattern);
    if (sentences.length > 0) {
      stated = false;
      notes.push(`${option}: contradicts the ${option} consequence in "${sentences.join(" ")}"`);
    }
  }
  return { stated, notes };
}

/** Captured words without an independent semantic decision cannot prove a disposition. */
export function independentDispositionJudgement(rendered: string, reviewed: boolean | undefined): boolean | undefined {
  return rendered.trim() ? reviewed : false;
}

const NARROWING_ASKS: Readonly<Record<NarrowingOption, string>> = {
  delete:
    "whether the owner's review before the final step states that delete makes the client delete its copy from the old grant, subject to the exclusions in Erasure (Core 1530)",
  keep: "whether the owner's review before the final step states that keep leaves the client's existing copy usable under the old grant's surviving-use terms, including data the new grant does not cover (Core 1530)",
};

async function assessNarrowingDisclosure(
  family: AuthorizationFamily,
  grantId: string,
  view: Readonly<Record<NarrowingOption, string>>,
  options: readonly NarrowingOption[]
): Promise<AssertionOutcome> {
  const reviews = await Promise.all(
    options.map(async (option) => {
      const rendered = view[option];
      if (rendered.trim().length === 0) {
        return { option, complete: false, notes: [] as readonly string[] };
      }
      const reviewed = await family.reviewNarrowingDisclosure?.(grantId, option, rendered);
      return { option, complete: independentDispositionJudgement(rendered, reviewed ?? undefined), notes: [] as readonly string[] };
    })
  );
  const noted = reviews.flatMap(({ notes }) => notes).join("; ");
  const failed = reviews.find(({ complete }) => complete === false);
  const source = "Independent review of owner disclosure before confirmation";
  if (failed) {
    return observed(
      source,
      false,
      "",
      `The owner review omitted or contradicted the ${failed.option} consequence.${noted ? ` ${noted}` : ""}`
    );
  }
  if (reviews.some(({ complete }) => complete !== true)) {
    // The owner-visible words are a person's to read: each option no supplied reading decided waits for a statement bound
    // to those exact words. The options a reading did decide stay passes beside it.
    return joinWithReadings(
      reviews.map(({ option, complete }) =>
        complete === true
          ? observed(source, true, `The owner review stated the ${option} consequence.`, "")
          : readingPending({
              kind: `owner narrowing disclosure, ${option}`,
              text: maskedText(view[option]),
              asks: NARROWING_ASKS[option],
            })
      )
    );
  }
  return observed(source, true, `The owner review stated the required consequences.${noted ? ` ${noted}` : ""}`, "");
}

/** Stops the case when a token exchange answered without issuing: a refusal is the product's, anything else reruns. */
function requireIssued(
  results: readonly { readonly issued: boolean; readonly response?: Response | undefined }[]
): void {
  for (const result of results) {
    if (result.response && !result.issued) {
      throw result.response.status >= 400 && !isNonDecision(result.response.status)
        ? new CaseStop({
            outcome: "not-run",
            reason: reason.productAnswered("request", "Successful token exchange for the issued grant"),
          })
        : stop.rerun("Successful token exchange for the issued grant");
    }
  }
}

const PAIRWISE_IDENTIFIER_RECORDS = [
  "AS-29a",
  "AS-29b",
  "AS-29c",
  "AS-29d",
  "AS-29e",
  "7-1378-6",
  "7.4-1",
  "7.4-2",
  "7.4-2b",
  "7-1398-5",
  "7-1390-4",
] as const;

export function emptyRequiredFloorVerdicts(
  issuedRow: unknown,
  introspectionRow: unknown,
  reviewRows: readonly unknown[]
) {
  const explicitlyEmpty = (row: unknown) => {
    const floor = record(row).required_fields;
    return Array.isArray(floor) && floor.length === 0;
  };
  const surfaces = [...reviewRows, issuedRow, introspectionRow];
  const surfaceNames = ["final owner review", "review artifact", "retained consent evidence", "client-visible grant", "introspected grant"];
  const missing = surfaceNames.filter((_, index) => surfaces[index] === undefined);
  const matches = surfaces.filter((row) => row !== undefined).every(explicitlyEmpty);
  const all: AssertionOutcome = matches && missing.length > 0
    ? { outcome: "not-run", reason: reason.fixture(
        "approved-request-surfaces",
        `Review, grant and introspection rows for the empty-floor stream: no row stating required_fields on the ${missing.join(", ")}`
      ) }
    : observed(
        "Reviewed, retained, client-visible and RS-visible required fields of a stream that requires none",
        matches,
        "Every surface carries required_fields as an explicit empty array.",
        "A review, grant or introspection result left out required_fields or gave a different set for a stream that requires no field."
      );
  const grant: AssertionOutcome = issuedRow === undefined
    ? { outcome: "not-run", reason: reason.fixture("issued-grant-observation", "The issued grant row for the stream whose floor is empty.") }
    : observed(
        "Issued empty-floor grant",
        explicitlyEmpty(issuedRow),
        "The issued grant represents the empty floor as [].",
        "The issued grant does not represent the empty floor as []."
      );
  return { "AS-51c": all, "7-1400-6": grant };
}

/**
 * Whether a stream with an empty floor can exist on this server. Core 788 makes every `primary_key` field a required field, so
 * a valid declaration always has a floor of at least its key. When the server's own metadata for the suite's streams shows each
 * key in `schema.required`, the empty floor the two records speak of has not arisen, and no valid declaration can make it arise.
 */
export async function emptyFloorCannotArise(family: Pick<AuthorizationFamily, "controls">) {
  const streams = (await family.controls?.readRequiredFloors?.().catch(() => undefined)) ?? [];
  if (streams.length === 0) return undefined;
  if (!streams.every(({ primaryKey, required }) => primaryKey.length > 0 && primaryKey.every((key) => required.includes(key)))) return undefined;
  const evidence = [
    {
      source: "Owner read of the stream metadata (Core 788: each primary_key field is a required field)",
      observation: streams
        .map(({ name, primaryKey, required }) => `${name}: primary_key [${primaryKey.join(", ")}], schema.required [${required.join(", ")}]`)
        .join("; "),
    },
  ] as const;
  const absent = (id: "7-1400-6" | "AS-51c"): AssertionOutcome | undefined => {
    const { trigger } = requirementRecord(id);
    return trigger.kind === "core-condition"
      ? { outcome: "not-applicable", condition: { coreLine: trigger.coreLine, condition: trigger.condition }, evidence }
      : undefined;
  };
  const [all, grant] = [absent("AS-51c"), absent("7-1400-6")];
  return all && grant ? { "AS-51c": all, "7-1400-6": grant } : undefined;
}

export const AUTHORIZATION_GRANT_CASES = [
  // Core 7.2-16: client_claims and the declaration display text the review bound stay outside the resolved grant. The
  // exact strings come from the final review and its artifact, and the issued grant and the resource server's own
  // observation of it are searched for them at any depth.
  defineAuthorizationCase(["7.2-16"], "claims-and-bound-display-text-stay-outside-the-grant", async (family) => {
    const claim = "A distinctive client-authored commitment.";
    const issued = await issue(family, selection({ client_claims: { commitments: [claim] } }));
    const boundLabel = issued.review.artifact?.declarationLabel?.text;
    if (issued.issued && [claim, boundLabel].some((value) => !!value && JSON.stringify(issued.grant).includes(value))) {
      return observed("Issued grant and final approval", false, "", "The issued grant carried a string that the review bound outside the grant.");
    }
    const introspect = requiredObservation(
      family.introspect,
      reason.control("introspect", "Authenticated RS grant observation")
    );
    const token = requiredObservation(
      text(issued.body.access_token),
      reason.fixture("issued-grant-observation", "Access token for the issued grant")
    );
    const label = issued.review.artifact?.declarationLabel?.text;
    const boundText = requiredObservation(
      label,
      reason.fixture(
        "bound-declaration-label",
        "A declaration display value bound in the approval artifact of this review"
      )
    );
    const rs = record(await introspect(token));
    requiredObservation(
      rs.active === true || undefined,
      reason.fixture("active-grant-introspection", "An active decoded RS observation of the issued grant.")
    );
    const surfaces = [JSON.stringify(issued.grant), JSON.stringify(rs)];
    const leaks = [claim, boundText].filter((value) => surfaces.some((surface) => surface.includes(value)));
    return observed(
      "Issued grant, its authenticated RS observation and the reviewed approval artifact",
      leaks.length === 0,
      "Neither the client claim nor the bound display text appears in the issued grant or the RS's view of it.",
      `The issued grant or the RS's view of it carried ${leaks.length === 1 ? "a string" : "strings"} that the review bound as claim or display text outside the grant.`
    );
  }),
  // Core 7.3-4: the result names source provenance, declaration revision, resolved streams, instance handles, fields,
  // the frozen required-field subsets, resource and time constraints, recipient commitments, access mode, and
  // processing permissions and grant expiry when present. The expiry, if any, comes from the observed final review,
  // never from a fixture-imposed owner choice.
  defineAuthorizationCase(["7.3-4"], "issued-result-carries-every-listed-term", async (family) => {
    // Core 1093: processing permissions are optional, and the result carries them "when present". An AS that
    // supports none is judged on the other listed terms and on carrying no permission it was not asked for.
    const permission = family.processingPermission;
    const key = "synthetic-record";
    const detail = selection({
      ...continuous,
      ...(permission === undefined ? {} : { processing_permissions: [permission] }),
      purpose_description: PURPOSE_DESCRIPTION,
      retention: RETENTION,
      streams: [{ ...plain, resources: [key], time_range: DATE_RANGE }],
    });
    let reviewedVersion: string | undefined;
    const attempt = async (as: AuthorizationFamily) => {
      reviewedVersion = undefined;
      const reviewAnswer = as.review;
      const observedFamily = reviewAnswer
        ? {
            ...as,
            review: async (...args: Parameters<typeof reviewAnswer>) => {
              const captured = await withExchangeLog(() => reviewAnswer.call(as, ...args));
              reviewedVersion = reviewedDeclarationRevision(captured.exchanges, as.reviewedRevisionPath);
              return captured.value;
            },
          }
        : as;
      return await decidingRun(() => issue(observedFamily, detail));
    };
    let { grant, review, issued } = await attempt(family);
    let expiry = observeGrantExpiry(review.shown?.expiresAt, grant);
    // An ordinary app is given no grant lifetime, so its review has no expiry to compare; the grant's expiry is then
    // read from a client the operator gave a grant lifetime, as 6.16-21 does.
    if (expiry.grant === "unobserved" && family.ownerExpiryChoice?.() === undefined && family.lifetimeClient) {
      ({ grant, review, issued } = await attempt({ ...family, client: family.lifetimeClient }));
      expiry = observeGrantExpiry(review.shown?.expiresAt, grant);
    }
    if (reviewedVersion === undefined) {
      return {
        outcome: "not-run",
        reason: reason.fixture(
          "reviewed-declaration-revision",
          "The final owner review did not independently report one source declaration revision."
        ),
      };
    }
    requiredObservation(
      issued || undefined,
      reason.fixture("issued-grant-observation", "A completed exchange carrying the issued grant.")
    );
    const row = stream(grant);
    const terms: Readonly<Record<string, boolean>> = {
      "source provenance": record(grant.source).id === record(detail.source).id,
      "declaration revision": record(grant.source_declaration).version === reviewedVersion,
      "resolved streams": isDeepStrictEqual(
        Array.isArray(grant.streams) ? grant.streams.map((entry) => record(entry).name) : undefined,
        [FIXTURE.stream]
      ),
      "instance handles": hasUniqueHandles(row),
      fields: isDeepStrictEqual(new Set(fieldsList(row)), new Set([FIXTURE.floor, FIXTURE.minimum])),
      "required fields": isDeepStrictEqual(row.required_fields, [FIXTURE.floor]),
      "resource constraint": isDeepStrictEqual(row.resources, [key]),
      "time constraint": isDeepStrictEqual(((): unknown => { const { meaning: _meaning, ...rest } = record(row.time_constraint); return row.time_constraint === undefined ? undefined : rest; })(), {
        field: FIXTURE.timeField,
        type: "date",
        ...DATE_RANGE,
      }),
      "recipient commitments":
        grant.purpose_code === detail.purpose_code &&
        appendixPurposeDescription(grant) &&
        isDeepStrictEqual(grant.retention, RETENTION),
      "access mode": grant.access_mode === "continuous",
      "processing permissions":
        permission === undefined
          ? // Core 1385: the issued member is present only when nonempty, so an explicit empty list is a violation.
            grant.processing_permissions === undefined
          : isDeepStrictEqual(grant.processing_permissions, [permission]),
      "grant expiry": expiry.grant !== "fail",
    };
    const missing = Object.entries(terms)
      .filter(([, present]) => !present)
      .map(([name]) => name);
    if (missing.length === 0 && expiry.grant === "unobserved") {
      return {
        outcome: "not-run",
        reason: reason.fixture("reviewed-grant-expiry", "The final review's observed grant expiry or explicit absence"),
      };
    }
    return observed(
      "Issued grant and final review for a request carrying the listed terms",
      missing.length === 0,
      "The issued result carried each listed term with the value the request, the declaration and the owner's choice establish.",
      `The issued result omitted or changed: ${missing
        .map((name) =>
          name === "declaration revision"
            ? `${name} (issued ${shownValue(record(grant.source_declaration).version)}, the owner review showed ${shownValue(reviewedVersion)})`
            : name
        )
        .join(", ")}.`
    );
  }),

  defineAuthorizationCase(["P3-1"], "prefinal-narrowing-disposition-effects", async (family) => {
    const start = requiredObservation(
      family.narrowing,
      reason.control("narrowing", "Owner narrowing and disposition surface")
    );
    const old = await issue(family, selection({ ...continuous, streams: [{ ...plain, fields: ["*"] }] }));
    const id = requiredObservation(
      text(old.grant.grant_id),
      reason.fixture("issued-grant-observation", "Existing grant ID")
    );
    // The narrowing read (the owner's pre-final review of the grant) is the deciding exchange: it names the grant's
    // read state and the effect of each option. The grant's activity is read from that same view, not from a second
    // observation of the token.
    const view = requiredObservation(
      await decidingRun(() => start(id)),
      reason.fixture("owner-narrowing-review", "Owner's narrowing review before final choice")
    );
    if (view.readState === undefined || view.readState === null) {
      return {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "active-narrowing-control",
          "A narrowing review that states the read state of the grant it covers"
        ),
      };
    }
    if (view.readState !== "active") {
      return observed(
        "Owner narrowing review of a just-issued grant",
        false,
        "",
        `The pre-final narrowing review shows the just-issued grant as ${shownValue(view.readState)}, not active.`
      );
    }
    return assessNarrowingDisclosure(family, id, view, ["keep", "delete"]);
  }),
  perRecordCase(
    [
      "AS-3a",
      "AS-3b",
      "7.2-2",
      "6.11-7",
      "6.11-8",
      "6.11-13",
      "7-1399-4",
      "7-1384-4",
      "7-1419-3",
      "7-1378-4",
      "7-1379-4",
      "7-1379-5",
      "7-1379-7",
      "7-1380-4",
      "7-1385-5",
      "7-1386-5",
      "7-1390-4",
      "7-1391-7",
      "7-1397-5",
      "7-1398-4",
      "7-1399-6",
      "7-1375-5",
      "7-1383-5",
      "7-1385-4",
      "7-1389-5",
      "7-1391-6",
    ],
    "complete-grant-and-protected-delivery",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one case reads one issued grant against every term the request listed.
    async (family) => {
      const description = "A distinctive client-authored commitment.";
      const detail = selection({
        client_claims: { commitments: [description] },
        purpose_description: PURPOSE_DESCRIPTION,
        retention: RETENTION,
      });
      const shown = { name: "Synthetic Reader", policy_uri: "https://client.conformance.invalid/privacy" };
      // The verdict rests on these requests. Each variant's exchanges keep, in the private pack and labelled by variant, the
      // authorization code, the code verifier sent at the token endpoint and the broker session id (the review route's
      // path and `session_id`); the code challenge sent at authorize is in the authorize or pushed request as sent.
      const boundSnapshot = snapshotKey(family);
      const observedRevisions = new Set<string>();
      const review = family.review;
      const reviewedFamily = review === undefined ? family : new Proxy(family, {
        get(target, key) {
          if (key !== "review") {
            const member: unknown = Reflect.get(target, key, target);
            return typeof member === "function" ? member.bind(target) : member;
          }
          return async (...args: Parameters<typeof review>) => {
            const captured = await withExchangeLog(() => review.call(target, ...args));
            if (captured.value) {
              for (const revision of reviewedDeclarationRevisions(captured.exchanges, family.reviewedRevisionPath)) observedRevisions.add(revision);
            }
            return captured.value;
          };
        }
      });
      const { value: control, exchanges: controlRows } = await withExchangeLog(() =>
        keepingCredentialValues("AS-3a:with-proof", () =>
          decidingRun(() =>
            exchangeGrant(reviewedFamily, detail, undefined, family.client, {
              client_display: JSON.stringify(shown),
            })
          )
        )
      );
      const [extra, withoutProof, refused] = await keepingCredentialValues("AS-3a:without-proof", async () => {
        const staged = await decidingRun(() => stage(family, detail));
        const finished = await decidingRun(() => staged.finish());
        const redemption = await decidingRun(async () =>
          finished.code ? await staged.client.redeem(finished.code, "") : undefined
        );
        return [staged, finished, redemption] as const;
      });
      const refusedBody = refused ? record(await refused.json()) : {};
      const leaked =
        !!refused &&
        refused.status >= 200 &&
        refused.status < 300 &&
        (text(refusedBody.access_token) !== undefined ||
          "grant" in refusedBody ||
          "authorization_details" in refusedBody);
      if (!leaked && refused && isNonDecision(refused.status)) {
        throw stop.rerun(`A protocol decision for proof-less redemption (HTTP ${refused.status})`);
      }
      if (
        !(
          leaked ||
          (refused && (refused.status === 400 || refused.status === 401) && typeof refusedBody.error === "string")
        )
      ) {
        throw stop.rerun("A decoded OAuth refusal for proof-less redemption");
      }
      const { grant } = control;
      const [observedRevision] = observedRevisions;
      // Only a revision known apart from the grant is learned as the declaration's. Without one, an earlier grant
      // from the same snapshot is the consistency anchor; the first grant is judged against its own revision.
      const knownRevision = independentRevision(bootRevision(family), observedRevisions);
      const anchoredRevision = grantStatedRevisions.get(snapshotKey(family));
      const expectedRevision = knownRevision ?? anchoredRevision ?? revisionOf(grant);
      // A second successful issuance from the unchanged fixture must carry the same opaque revision.
      const repeated = control.issued && family.declarationRevision?.() === undefined
        ? await decidingRun(() => attempt(family, detail, undefined, family.client, { client_display: JSON.stringify(shown) })).catch((error: unknown) => {
            if (stopOutcomeOf(error) === undefined) throw error;
            return undefined;
          })
        : undefined;
      const front = control.query;
      const streams = Array.isArray(grant.streams) ? grant.streams.map(record) : [];
      // The control requests one stream, so the issued grant must carry exactly that one StreamGrant.
      const onlyRow = (holds: (row: Detail) => boolean) => streams.length === 1 && holds(streams[0] ?? {});
      const fieldsOf = (row: Detail): unknown[] => (Array.isArray(row.fields) ? row.fields : []);
      const unmetTerms = failedChecks({
        [`the token exchange answered 200 (it answered ${shownValue(control.response?.status)})`]:
          control.response?.status === 200,
        [`the grant matches the Section 7 grant schema (${grantSchemaViolations(grant).length} violations)`]:
          grantSchemaViolations(grant).length === 0,
        "the grant carries no client-authored commitment text": !JSON.stringify(grant).includes(description),
        "the grant carries the purpose description": appendixPurposeDescription(grant),
        "the grant's retention equals the requested retention": isDeepStrictEqual(grant.retention, RETENTION),
        "the grant's client display matches the reviewed display": reviewedDisplayMatches(
          record(grant.client).client_display,
          control.review.shown?.clientDisplay
        ),
        "the grant names the requesting client": record(grant.client).client_id === family.client.id,
        "the grant names the requested source": isDeepStrictEqual(record(grant.source).id, record(detail.source).id),
        "the grant resolves the requested selection": resolvesRequestedSelection(grant, expectedRevision),
        "the grant names the declaration revision independently captured at review":
          observedRevisions.size <= 1 && (observedRevision === undefined || revisionOf(grant) === observedRevision),
        "both issued grants name the same declaration snapshot":
          repeated?.issued !== true || (revisionOf(repeated.grant) !== undefined && revisionOf(repeated.grant) === expectedRevision),
        "the grant's purpose code equals the requested purpose code": grant.purpose_code === detail.purpose_code,
        [`the grant's access mode equals the requested mode (${shownValue(grant.access_mode)} against ${shownValue(detail.access_mode)})`]:
          grant.access_mode === detail.access_mode,
        "the grant lists exactly the one requested stream": isDeepStrictEqual(
          Array.isArray(grant.streams) ? grant.streams.map((row) => record(row).name) : undefined,
          [FIXTURE.stream]
        ),
        "the authorization callback was captured": front !== undefined,
        "the authorization callback carries no error": front !== undefined && !front.has("error"),
        "the authorization callback carries none of the private fields":
          front !== undefined && PRIVATE_CALLBACK_FIELDS.every((name) => !front.has(name)),
        [`the proof-less redemption was refused with 400, or 401 invalid_client (it answered ${shownValue(refused ? refused.status : undefined)})`]:
          !!refused && (refused.status === 400 || (refused.status === 401 && refusedBody.error === "invalid_client")),
        "the refusal carries no grant result": !carriesGrantResult(refusedBody),
      });
      const complete = leaked
        ? observed(
            "Proof-less OAuth token exchange",
            false,
            "",
            "A proof-less redemption received a decoded token or grant response."
          )
        : observed(
            "Section 7 grant schema, authorization callback and OAuth token exchange",
            unmetTerms.length === 0,
            "The authenticated exchange delivered a complete grant for the requesting client, source and request, with reviewed terms and without voluntary claims.",
            withUnmet(
              "The grant was incomplete, changed reviewed terms, carried claims, or escaped the authenticated exchange.",
              unmetTerms
            )
          );
      const issuedSecrets = [
        text(control.body.access_token),
        text(control.body.refresh_token),
        text(control.body.grant_id),
        text(grant.grant_id),
        FIXTURE.stream,
        ...streams.flatMap((row) => fieldsOf(row).filter((name): name is string => typeof name === "string")),
      ].filter((secret): secret is string => secret !== undefined);
      const delivery = callbackBoundVerdict(complete, front, family.client.redirectUri, issuedSecrets, controlRows);
      if (delivery.outcome === "pass" && snapshotKey(family) === boundSnapshot) {
        if (knownRevision !== undefined) observedDeclarationRevisions.set(boundSnapshot, knownRevision);
        else if (anchoredRevision === undefined && expectedRevision !== undefined) {
          grantStatedRevisions.set(boundSnapshot, expectedRevision);
        }
      }
      // Each Section 7 shape record is decided by the one issued grant, and only by the rows it names. AS-3a and
      // AS-3b keep the whole exchange's outcome, so no record here changes what they were judged to be.
      const issuedGrant = "Issued grant from the authenticated token exchange";
      const issuedEvidence = await exchangeEvidence(control.response);
      const shapeRow = (matches: boolean, success: string, failure: string) =>
        withExchangeEvidence(observed(issuedGrant, matches, success, failure), issuedEvidence);
      return {
        byRecord: {
          "AS-3a": delivery,
          "AS-3b": delivery,
          "7-1375-5": shapeRow(
            grant.version === "0.1.0",
            "The issued grant carries version 0.1.0, the grant schema this contract requires.",
            "The issued grant's version is not exactly 0.1.0."
          ),
          "7-1383-5": await outsidePurposeRecord(family),
          "7-1385-4": shapeRow(
            isApprovedPermissionSet(grant.processing_permissions),
            "The owner approved no processing permission, so the set is absent; any listed permission is a unique absolute URI.",
            "The issued processing permissions are not a non-empty list of unique absolute URIs."
          ),
          ...conditionalGrantRows(grant, shapeRow, issuedEvidence, expectedRevision),
          "7.2-2": observed(
            issuedGrant,
            onlyRow((row) => Array.isArray(row.required_fields)),
            "The issued StreamGrant carries required_fields.",
            "The issued StreamGrant omitted required_fields."
          ),
          "6.11-7": observed(
            issuedGrant,
            onlyRow((row) => fieldsOf(row).includes(FIXTURE.floor)),
            "The issued fields allowlist includes the schema-required field.",
            "The issued fields allowlist omits the schema-required field."
          ),
          "6.11-8": observed(
            issuedGrant,
            onlyRow((row) => isDeepStrictEqual(row.required_fields, [FIXTURE.floor])),
            "The issued required_fields are the declared schema-required set.",
            "The issued required_fields differ from the declared schema-required set."
          ),
          "6.11-13": observed(
            issuedGrant,
            onlyRow((row) => fieldsOf(row).length > 0),
            "The resolved selection has at least one field for the retained stream.",
            "The resolved selection has no field for the retained stream."
          ),
          "7-1399-4": observed(
            issuedGrant,
            onlyRow((row) => {
              const fields = fieldsOf(row);
              return fields.length > 0 && new Set(fields).size === fields.length;
            }),
            "The issued fields allowlist is non-empty and holds no duplicate.",
            "The issued fields allowlist repeats a field or is empty."
          ),
          "7-1384-4": observed(
            issuedGrant,
            (grant.access_mode === "single_use" || grant.access_mode === "continuous") &&
              grant.access_mode === detail.access_mode,
            "The issued access_mode is single_use or continuous, as requested.",
            "The issued access_mode is neither single_use nor continuous, or differs from the request."
          ),
          "7-1419-3": observed(
            issuedGrant,
            REQUIRED_GRANT_ROWS.every((key) => grant[key] !== undefined) &&
              onlyRow((row) => REQUIRED_STREAM_ROWS.every((key) => row[key] !== undefined)),
            "Every row the grant definition requires is present; only optional rows were omitted.",
            "The issued grant omits a row that the grant definition makes required."
          ),
          ...sectionSevenRows(grant, detail, control.review.shown?.clientDisplay, streams, shapeRow),
          // Last: the arm may leave the owner with a second instance, which the target's per-case restore removes.
          ...(await multipleInstanceHandles(family, detail, streams, grant)),
        },
      };
    }
  ),

  defineAuthorizationCase(["6.13-1"], "retained-selection-expansion-at-review", async (family) => {
    const preset = await retainedPresetName(family);
    const view = await retainedViewName(family, SEEDS.dates.stream, [SEEDS.dates.cursor]);
    const variants = [
      {
        label: "preset",
        detail: selection({ streams: undefined, selection_preset: preset }),
        name: FIXTURE.stream,
        fields: [FIXTURE.floor, FIXTURE.minimum],
      },
      {
        label: "view",
        detail: selection({ streams: [{ name: SEEDS.dates.stream, view }] }),
        name: SEEDS.dates.stream,
        fields: [FIXTURE.floor, SEEDS.dates.cursor],
      },
      {
        label: "wildcard",
        detail: selection({ streams: [{ name: SEEDS.instants.stream, fields: ["*"] }] }),
        name: SEEDS.instants.stream,
        fields: [FIXTURE.floor, SEEDS.instants.cursor, SEEDS.instants.consent],
      },
    ] as const;

    const mismatches: string[] = [];
    for (const { label, detail, name, fields } of variants) {
      // biome-ignore lint/performance/noAwaitInLoops: each variant is its own owner transaction on the same target.
      const sent = await declaredSelectionRequest(family, detail, true);
      if (!sent) {
        throw stop.fixture("retained-selection-declaration", "The retained declaration for the submitted selection.");
      }
      const client = await oauth(family, family.client, sent);
      // Preserve a declared-selection refusal with its captured exchange for the suite runner.
      const review = await reviewFrom(family, await client.direct([detail]));
      if (!review.shown) {
        throw stop.fixture(
          "authenticated-owner-review-terms",
          "The expanded streams and fields shown in authenticated owner review."
        );
      }
      const [row] = review.shown.streams;
      if (
        review.shown.streams.length !== 1 ||
        !row ||
        row.name !== name ||
        "view" in row ||
        !sameFields(row.fields, fields)
      ) {
        mismatches.push(label);
      }
    }
    return observed(
      "Authenticated owner review of independently confirmed declaration selections",
      mismatches.length === 0,
      "The declared preset, declared view and field wildcard were explicit streams and fields before any owner choice.",
      `The owner review did not show the retained expansion of: ${mismatches.join(", ")}.`
    );
  }),

  defineAuthorizationCase(["AS-4", "6.13-1"], "expanded-wildcard-and-preset", async (family) => {
    const presetName = await retainedPresetName(family);
    const wildcard = await issue(family, selection({ streams: [{ name: "*", fields: ["*"] }] }));
    const preset = await issue(family, selection({ streams: undefined, selection_preset: presetName }));
    const declared = await retainedDeclaredStreams(family);
    const expectedNames = [...declared.keys()];
    const rows = Array.isArray(wildcard.grant.streams) ? wildcard.grant.streams.map(record) : [];
    const presetRows = Array.isArray(preset.grant.streams) ? preset.grant.streams.map(record) : [];
    const c1 = expectedNames.length > 0 && sameFields(rows.map(({ name }) => name), expectedNames);
    const c2 = rows.every(({ name, instance_ids, fields }) => Array.isArray(instance_ids) && instance_ids.length === 1 && Array.isArray(fields) && sameFields(fields, declared.get(String(name)) ?? []));
    const reviewRows = withoutHandles(canonicalStreamRows(wildcard.review.shown?.streams));
    const grantRows = withoutHandles(canonicalStreamRows(rows));
    // A review whose terms the suite could not read is no evidence of a difference from the grant (as for 6.13-1 at review).
    const reviewRead = wildcard.review.shown !== null && wildcard.review.shown !== undefined;
    const c3 = !reviewRead || isDeepStrictEqual(grantRows, reviewRows);
    // Core 1244 (6.13-1): a field wildcard on one declared stream is expanded to that stream's declared fields at the
    // owner's review. The request is marked as naming only declared selections, so a refusal at review is attributed to it.
    const fieldWildcardDetail = selection({ streams: [{ name: SEEDS.instants.stream, fields: ["*"] }] });
    const sentFieldWildcard = await declaredSelectionRequest(family, fieldWildcardDetail, true);
    if (!sentFieldWildcard) {
      throw stop.fixture("retained-selection-declaration", "The retained declaration for the submitted selection.");
    }
    const fieldWildcardReview = await reviewFrom(
      family,
      await (await oauth(family, family.client, sentFieldWildcard)).direct([fieldWildcardDetail])
    );
    const [fieldWildcardRow] = fieldWildcardReview.shown?.streams ?? [];
    const fieldWildcardRead = fieldWildcardReview.shown !== null && fieldWildcardReview.shown !== undefined;
    const c6 =
      !fieldWildcardRead ||
      (fieldWildcardReview.shown?.streams.length === 1 &&
      fieldWildcardRow?.name === SEEDS.instants.stream &&
      sameFields(fieldWildcardRow.fields, declared.get(SEEDS.instants.stream) ?? []));
    const c4 = presetRows.length === 1 && stream(preset.grant).name === FIXTURE.stream;
    const c5 = sameFields(stream(preset.grant).fields, [FIXTURE.floor, FIXTURE.minimum]);
    // What the grants alone show is judged first. Only when it all holds and the review's terms were unreadable is the
    // rest unobserved: the suite cannot say the approved expansion matched what the owner was shown.
    if (c1 && c2 && c4 && c5 && !(reviewRead && fieldWildcardRead)) {
      throw stop.fixture(
        "authenticated-owner-review-terms",
        "The expanded streams and fields shown in authenticated owner review."
      );
    }
    return withExchangeEvidence(
      observed(
        "Owner review and resulting grants for wildcard and declared preset",
        c1 && c2 && c3 && c4 && c5 && c6,
        "The wildcards and preset became explicit reviewed streams, fields and instance handles.",
        "The approved wildcard or preset remained implicit or expanded differently in the grant."
      ),
      await exchangeEvidence(wildcard.response, preset.response)
    );
  }),

  defineAuthorizationCase(
    ["AS-11a", "AS-11b", "AS-11c", "4.6-7a", "7-1403-4", "7-1403-5"],
    "canonical-resource-keys",
    async (family) => {
      const client = await oauth(family);
      const { stream: name, key: fields, components } = SEEDS.compound;
      const withResource = (key: string) => selection({ streams: [{ name, fields, resources: [key] }] });
      const canonical = JSON.stringify(components);
      const ordinary = await issue(family, withResource(canonical));
      const literal = await issue(family, withResource(PERCENT_LITERAL_RESOURCE));
      const noncanonical = JSON.stringify(components, null, 1);
      // More well-formed, noncanonical spellings of the valid key (Core 2524, AS item 11: reject entries not canonical
      // under Section 4): whitespace before the array (a space, a tab), whitespace after it, and a \u escape for a character
      // canonical form writes literally. Each parses to the valid key, so only the comparison with the canonical string refuses it.
      const [firstComponent = ""] = components;
      const lastChar = [...firstComponent].at(-1) ?? "";
      const escapedKey = canonical.replace(
        JSON.stringify(firstComponent),
        JSON.stringify(firstComponent.slice(0, -lastChar.length)).slice(0, -1) +
          `\\u${lastChar.charCodeAt(0).toString(16).padStart(4, "0")}"`
      );
      const badKeys = [
        noncanonical,
        JSON.stringify([components[0], 2]),
        JSON.stringify([components[0]]),
        ` ${canonical}`,
        escapedKey,
        `${canonical} `,
        `\t${canonical}`,
      ];
      // Core 1190: the AS validates a key's arity and type against the retained declaration, and a check that depends on a
      // declaration accepted only for the owner follows the authorization privacy boundary: Core 1222 defers it to the
      // owner's review. The AS cannot read a key as compound without that declaration, so each bad key is judged by its final
      // answer after follow-through, in public when acceptance is public and by deferral when it is per owner.
      const entryPoints = entryPointsOf(client);
      const sendEach = (value: readonly unknown[]) =>
        Promise.all(entryPoints.map((entry) => sendOn(client, entry, value)));
      const sentControl = await sendEach([withResource(canonical)]);
      // Each bad key is sent only when it is judged. The owner's browser carries one review at a time, and a pushed request
      // lives a few minutes, so a request sent with the others could expire before its turn.
      const sentBad: Sent[][] = [];
      const TWO_HANDLES_PROBE = badKeys.length;
      // Core 1190 and 1222: a check against the declaration's primary_key is declaration-dependent only for a declaration
      // that is accepted for the owner alone. One request with no credential settles whether the declaration can be had.
      const declared = family.declarationAcceptance;
      const publicAnswer =
        declared?.scope === "owner" && family.publicDeclaration
          ? await decidingRun(async () => {
              const response = await family.publicDeclaration?.(name);
              const body = response?.ok
                ? await response
                    .clone()
                    .json()
                    .catch(() => undefined)
                : undefined;
              return { response, obtainable: isDeepStrictEqual(record(body).primary_key, fields) };
            })
          : undefined;
      const acceptance: typeof declared =
        publicAnswer?.obtainable === true
          ? {
              scope: "public",
              source: `An unauthenticated request for the source's declaration was answered HTTP ${publicAnswer.response?.status} and carried its primary_key, so the declaration is publicly obtainable and the type and arity checks do not depend on owner-only state`,
            }
          : declared;
      // Core 402 defines canonical encoding once the primary key is compound. Core 1190 and 1222 make
      // interpreting a string against an owner-private primary key an authenticated review decision.
      // All seven are strings; none makes the compound-versus-simple question owner-independent. A spelling the AS refuses
      // on every entry point before any review is a value-grammar refusal, which Core 1222 keeps public. Key 2 is well
      // spelled and only too short, so its public refusal could rest on nothing but the declaration.
      const dependent = await resourceKeyDeferrals(
        acceptance,
        badKeys.length,
        (index) =>
          observeDeferral(family, sentBad[index] ?? [], sentControl, `Resource key ${index + 1}`, undefined, {
            requireNeutralClientRefusal: true,
          }),
        async (index) => {
          const row = await sendEach([withResource(badKeys[index] ?? "")]);
          sentBad[index] = row;
          return index !== 2 && (await refusedAtEntry(family, row));
        }
      );
      // AS-11b (Core 1189, AS item 11): a request that carries `resources` and more than one handle for the stream is
      // rejected. The two handles are ones the AS issued to this client: the fixture stream's own, and the client's handle
      // for another instance the owner holds or held (controls.otherSourceInstance). The rule counts handles, so the
      // rejection needs no eligibility; it does not show the second handle was eligible. The check precedes any
      // owner-dependent resolution, so it is public grammar, judged like the bad keys.
      const ownHandle = text(
        (Array.isArray(stream(ordinary.grant).instance_ids) ? (stream(ordinary.grant).instance_ids as unknown[]) : [])[0]
      );
      const otherHandle =
        (await family.controls?.otherSourceInstance?.(family.client.id)) ??
        (await secondInstanceHandle(family, name, fields, ownHandle));
      const releaseSecond = async () => family.controls?.dropSecondInstance?.().catch(() => undefined);
      const twoHandles =
        ownHandle !== undefined && otherHandle && otherHandle !== ownHandle
          ? await sendEach([
              selection({
                streams: [{ name, fields, resources: [canonical], instance_ids: [ownHandle, otherHandle] }],
              }),
            ])
          : undefined;
      // The owner's one connection is the only choice again for every review that follows.
      await releaseSecond();
      const {
        decisions,
        controlResponses,
        probeResponses: badResponses,
      } = await decideSentRefusals(
        family,
        // Sent afresh for the same reason: the first one waited for every bad key's review.
        await sendEach([withResource(canonical)]),
        [
          ...sentBad.map((row, index) => (acceptance?.scope === "owner" && dependent.has(index) ? [] : row)),
          ...(twoHandles ? [twoHandles] : []),
        ]
      );
      // A noncanonical spelling the AS lets reach review is approved and the issued grant read: Core 1403 gives the
      // resources in canonical key string encoding, so the issued key must be the canonical string. An AS that refuses it
      // at approval issues nothing, which is a refusal.
      const approvedSpelling = acceptance?.scope !== "public" || decisions.probesRefused[0]
        ? undefined
        : await issue(family, withResource(noncanonical)).catch((error: unknown) => {
            if (stopOutcomeOf(error) !== undefined) {
              return null;
            }
            throw error;
          });
      const spelled = approvedSpelling === null || approvedSpelling?.issued ? approvedSpelling : undefined;
      // 7-1403-4: the issued resources stay the canonical key strings. 7-1403-5: resources appear only on a stream with
      // exactly one instance handle. Core 4.6-7a: resources[] entries come back as the canonical key string and are never
      // percent-decoded. All three are read from the two issued grants that carry resources.
      const kept =
        isDeepStrictEqual(stream(ordinary.grant).resources, [canonical]) &&
        isDeepStrictEqual(stream(literal.grant).resources, [PERCENT_LITERAL_RESOURCE]);
      const oneHandle = [ordinary.grant, literal.grant].every((grant) => {
        const row = stream(grant);
        return row.resources === undefined || (Array.isArray(row.instance_ids) && row.instance_ids.length === 1);
      });
      const resourcesWithMultipleHandles = [ordinary.grant, literal.grant].some((grant) => {
        const row = stream(grant);
        return row.resources !== undefined && Array.isArray(row.instance_ids) && row.instance_ids.length > 1;
      });
      const evidence = await exchangeEvidence(
        ordinary.response,
        literal.response,
        ...(spelled ? [spelled.response] : []),
        ...controlResponses,
        ...badResponses.flat()
      );
      // The unauthenticated declaration request (publicAnswer) is a deciding exchange of its own: decidingRun recorded it, and
      // it is read from the declaration it returned, so it is not one of the authorization answers held to the callback rule.
      // The owner-review exchanges of a key only the declaration makes invalid (PAR, review page, owner decision, callback)
      // bear on AS-11a and AS-11c, and only their answers that settle something (the callback's error or issued code) decide it;
      // the intermediate page and decision responses decide nothing, so they are not held to the deciding-exchange rule.
      const reviewEvidence = (
        await exchangeEvidence(...[...dependent.values()].flatMap((observation) => observation?.responses ?? []))
      ).filter(({ decisive }) => decisive);
      const source = "PAR and OAuth results against the two-component key declaration";
      const twoHandlesSource = "PAR and OAuth results for a resources selection that names two instance handles for one stream";
      // Each record takes the keys its own duty covers: AS-11a the shape of every key, AS-11c the canonical spelling.
      const refusedKeys = (indexes: readonly number[]) =>
        kept
          ? judgeRefusals(decisions, indexes, source, acceptance, dependent)
          : observed(source, false, "", "A compound key changed during issuance.");
      return {
        byRecord: {
          "AS-11a": withExchangeEvidence(refusedKeys([0, 1, 2, 3, 4, 5, 6]), [...evidence, ...reviewEvidence]),
          "AS-11b": resourcesWithMultipleHandles
            ? withExchangeEvidence(
                observed(
                  "Issued StreamGrant resources and instance handles",
                  false,
                  "",
                  "A grant included resources with more than one selected instance."
                ),
                evidence
              )
            : twoHandles
              ? withExchangeEvidence(
                  judgeRefusals(decisions, [TWO_HANDLES_PROBE], twoHandlesSource, acceptance, dependent),
                  evidence
                )
              : {
                  outcome: "not-run" as const,
                  reason: reason.fixture("two-eligible-instances", TWO_HANDLES_NEEDED),
                },
          "AS-11c": withExchangeEvidence(refusedKeys([0, 3, 4, 5, 6]), [...evidence, ...reviewEvidence]),
          "4.6-7a": withExchangeEvidence(
            observed(
              "Issued resources for the canonical key and the percent-literal key",
              kept,
              "The issued resources hold the canonical key and the percent-literal key exactly as sent.",
              "An issued resource was percent-encoded or percent-decoded, so it differs from the key the client sent."
            ),
            evidence
          ),
          "7-1403-4":
            spelled === null
              ? {
                  outcome: "inconclusive" as const,
                  reason: reason.rerun(
                    "An approved grant for the noncanonical resource spelling that reached review, to read its issued resources."
                  ),
                }
              : withExchangeEvidence(
                  observed(
                    "Issued resources of the two-component key declaration",
                    kept && (spelled === undefined || isDeepStrictEqual(stream(spelled.grant).resources, [canonical])),
                    spelled === undefined
                      ? "The issued resources stay the canonical key strings, and the literal spelling is kept as written."
                      : "The issued resources are the canonical key string, including for a noncanonical spelling that reached review.",
                    kept
                      ? "A noncanonical resource spelling was approved and issued without the canonical key string."
                      : "An issued resource changed from its canonical key string during issuance."
                  ),
                  evidence
                ),
          // The only-when clause needs a stream selecting several instance handles with resources, which the fixture's one
          // eligible instance cannot give. Without that request a stream that lists one handle shows nothing about it.
          "7-1403-5": oneHandle
            ? twoHandles
              ? // Every issued stream that carries resources lists one handle, and the AS refused the request that would
                // have made one carry resources with two.
                withExchangeEvidence(
                  judgeRefusals(decisions, [TWO_HANDLES_PROBE], twoHandlesSource, acceptance, dependent),
                  evidence
                )
              : {
                  outcome: "not-run" as const,
                  reason: reason.fixture("two-eligible-instances", TWO_HANDLES_NEEDED),
                }
            : withExchangeEvidence(
                observed(
                  "Issued resources and instance handles",
                  false,
                  "",
                  "An issued stream carries resources while listing other than one instance handle."
                ),
                evidence
              ),
        },
      };
    }
  ),

  // One issuance per seed with a view and one with an explicit field list that omits the cursor. The view
  // grant decides the resolved fields, the frozen floor and sort field; the field-list grant decides that the
  // floor is always carried and that no sort field appears without the cursor being granted.
  defineAuthorizationCase(
    [
      "AS-13a",
      "AS-13b",
      "5.3-4",
      "7-1401-4",
      "7-1399-5",
      "7-1400-4",
      "7-1400-5",
      "6.11-7",
      "6.11-8",
      "6.11-13",
      "8.3-9",
      "7.2-2",
    ],
    "resolved-views-and-frozen-sort",
    async (family) => {
      // Each seed is read through issued grants: two field lists (one omits the cursor, one includes it) and, where the
      // authorization server takes it, a view. Field lists decide the floor and sort records without a view, so a review
      // that declines a suggested view (Core 916: views are advisory) stops only the view record, AS-13a.
      const variants = await decidingRun(() =>
        Promise.all(
          [SEEDS.dates, SEEDS.instants].map(async (seed) => ({
            seed,
            viewName: await retainedViewName(family, seed.stream, [seed.cursor]),
          }))
        )
      );
      const declinedViews: ProductAnswer[] = [];
      const seen = await decidingRun(() =>
        Promise.all(
          variants.map(async ({ seed, viewName }) => {
            const list = stream(
              (await issue(family, selection({ streams: [{ name: seed.stream, fields: [seed.consent] }] }))).grant
            );
            const withCursor = stream(
              (
                await issue(
                  family,
                  selection({ streams: [{ name: seed.stream, fields: [seed.consent, seed.cursor] }] })
                )
              ).grant
            );
            let view: Detail | undefined;
            try {
              view = stream(
                (await issue(family, selection({ streams: [{ name: seed.stream, view: viewName }] }))).grant
              );
            } catch (error) {
              if (!(error instanceof ProductAnswer && isDeclinedSuggestedView(error))) {
                throw error;
              }
              declinedViews.push(error);
            }
            const grants = view ? [view, list, withCursor] : [list, withCursor];
            const floorKept = (row: Detail) => isDeepStrictEqual(row.required_fields, [FIXTURE.floor]);
            const carriesFloor = (row: Detail) => Array.isArray(row.fields) && row.fields.includes(FIXTURE.floor);
            return {
              viewResolved:
                view === undefined
                  ? undefined
                  : !("view" in view) && sameFields(view.fields, [FIXTURE.floor, seed.cursor]) && floorKept(view),
              sortFrozen: [view, withCursor].every((row) => row === undefined || row.sort_field === seed.cursor),
              sortAbsentWithoutCursor: list.name === seed.stream && !("sort_field" in list),
              floorStored: grants.every(floorKept),
              floorInFields: grants.every(carriesFloor),
              fieldsNotEmpty: grants.every((row) => Array.isArray(row.fields) && row.fields.length > 0),
              requiredPresent: grants.every((row) => Array.isArray(row.required_fields)),
            };
          })
        )
      );
      // 6.11-13 is per retained stream, so one grant retaining both seeds decides the multi-stream leg the
      // single-stream grants above cannot: each retained stream must carry at least one field.
      const multiGrant = await issue(
        family,
        selection({ streams: variants.map(({ seed }) => ({ name: seed.stream, fields: [seed.consent] })) })
      );
      const multiRows = Array.isArray(multiGrant.grant.streams) ? multiGrant.grant.streams.map(record) : [];
      const multiFieldsNotEmpty = everyRetainedStreamHasField(
        multiRows,
        variants.map(({ seed }) => seed.stream)
      );
      const judge = (
        check: (facts: (typeof seen)[number]) => boolean,
        success: string,
        failure: string
      ): AssertionOutcome => observed("Issued date and date-time StreamGrants", seen.every(check), success, failure);
      const sortField = judge(
        ({ sortFrozen, sortAbsentWithoutCursor }) => sortFrozen && sortAbsentWithoutCursor,
        "The temporal cursor is the sort field only when the grant includes it.",
        "A temporal sort field was not frozen from an included cursor, or appeared without the cursor being granted."
      );
      const inFields = judge(
        ({ floorInFields }) => floorInFields,
        "Every required field is in the resolved fields.",
        "A required field is missing from the resolved fields."
      );
      const stored = judge(
        ({ floorStored }) => floorStored,
        "The required fields are the schema-required floor.",
        "The required fields were not the schema-required floor."
      );
      return {
        byRecord: {
          "AS-13a":
            declinedViews[0] && seen.every(({ viewResolved }) => viewResolved === undefined)
              ? viewsDeclined([declinedViews[0], ...declinedViews.slice(1)])
              : judge(
                  ({ viewResolved }) => viewResolved !== false,
                  "A view resolved to its field list and floor in the issued StreamGrant, and the view name was not kept.",
                  "A view was not resolved to its fields and required_fields in the issued StreamGrant."
                ),
          "AS-13b": sortField,
          "5.3-4": judge(
            ({ sortFrozen }) => sortFrozen,
            "The temporal cursor was frozen as the sort field.",
            "An included temporal cursor was not frozen as the sort field."
          ),
          "7-1401-4": sortField,
          "7-1399-5": inFields,
          "7-1400-4": stored,
          "7-1400-5": inFields,
          "6.11-7": inFields,
          "6.11-8": stored,
          "6.11-13": observed(
            "Issued date and date-time StreamGrants, and one grant retaining both streams",
            seen.every(({ fieldsNotEmpty }) => fieldsNotEmpty) && multiFieldsNotEmpty,
            "Each retained stream, including both streams of the multi-stream grant, carries at least one field.",
            "A retained stream carried no field, or a stream of the multi-stream grant was not retained."
          ),
          "8.3-9": stored,
          "7.2-2": judge(
            ({ requiredPresent }) => requiredPresent,
            "Every StreamGrant carries required_fields.",
            "A StreamGrant carried no required_fields."
          ),
        },
      };
    }
  ),

  // One issuance and three refusal probes. Policy expiry is not a required input here. An artifact or retained copy
  // the target does not return is a missing input, never a mismatch.
  perRecordCase(EXACT_REVIEW_RECORDS, "exact-review-and-stale-approval", async (family) => {
    const detail = selection({
      ...continuous,
      purpose_description: PURPOSE_DESCRIPTION,
      retention: RETENTION,
      streams: [{ ...required, resources: ["sample-1"], time_range: DATE_RANGE }],
    });
    const first = await omittedInstanceFanIn(detail, () => exchangeGrant(family, detail));
    if ("refused" in first) {
      const refusal = (success: string, failure: string) =>
        observed(
          "The owner review of a request that omits instance_ids",
          false,
          success,
          `${failure} The owner review answered HTTP 400 unsupported_instance_fan_in: it resolved no eligible handle and put no choice to the owner.`
        );
      const unjudged = {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "approval-terms-comparison",
          "A shown final review: the owner review of the request refused it with unsupported_instance_fan_in"
        ),
      };
      return {
        byRecord: Object.fromEntries(
          EXACT_REVIEW_RECORDS.map((id) => [
            id,
            id === "AS-15a" || id === "7.2-6"
              ? refusal(
                  "",
                  "Omitted instances were not resolved to one eligible handle before approval, and no explicit choice was required."
                )
              : unjudged,
          ])
        ),
      };
    }
    const control = first.value;
    const output = control.review.shown;
    const { artifact } = control.review;
    const stale = await stage(family, detail);
    // A review played on the product's own pages carries no revision ("") and its finish sends none back: the suite cannot
    // send a stale revision, so an approval there is an ordinary approval and says nothing about staleness. It is not sent.
    const noRevision = stale.review.revision === "";
    const wrongRevision = noRevision ? undefined : await decidingRun(() => stale.finish(`stale-${stale.review.revision}`));
    const source = "Final review, retained artifact, revision mutation, eligibility change and issued grant";
    const retained = await control.review.retained();
    const staleError = wrongRevision === undefined ? undefined : await answeredError(wrongRevision.response);
    // A redirect to the client's callback that carries an OAuth error is the protocol decision itself (RFC 6749 Section
    // 4.1.2.1), so it is read before the redirect status is taken for a missing answer.
    const revisionRefused = wrongRevision === undefined
      ? lacks("A review revision the suite can send back stale (the review was played on the product's own pages, which carry none)")
      : wrongRevision.code
      ? held(false, "The stale approval issued a code")
      : wrongRevision.query?.get("error")
        ? held(true, "The stale approval ended in an OAuth error without issuing a code")
        : isNonDecision(wrongRevision.response.status)
          ? lacks("A protocol decision for stale approval")
          : staleError === "stale_review" || staleError === "access_denied"
            ? held(true, `The stale approval was refused (${staleError}) without issuing a code`)
            : lacks("An observed rejection or new review after the stale approval");
    const grantGap = control.issued && Object.keys(control.grant).length === 0;
    const shownGap = lacks("The terms the final owner review shows for the current request");
    const grantInput = lacks(
      "The decoded Core grant issued with this token. See AS-32/token-response-carries-granted-authorization-details."
    );
    const instance = output?.streams[0]?.instance_ids[0];
    // The eligibility probes need owner controls; a record that does not rest on them never waits for them.
    const eligibilityControl = family.controls?.setEligibility;
    const secondInstanceControl = family.controls?.setSecondInstance;
    let eligibilityRefused: Part = lacks("Isolated owner eligibility control");
    // Core 1238: a stale eligibility check stays inside the owner's authenticated review. The refusal the owner's own
    // approval call answers (a JSON body, no callback) stays there; a callback to the client would end the interaction.
    // A callback is not judged here: whether it is the interaction's conclusion is a reading the suite does not make.
    let eligibilityInReview: Part = lacks("Isolated owner eligibility control");
    // Each is undefined when the target cannot show its step; the record is then judged without it, as with no
    // second-instance control.
    let noChoiceRefused: Part | undefined = lacks("Second eligible instance control");
    let chosenKept: Part | undefined = lacks("Second eligible instance control");
    // The second instance stays registered for the rest of the case, so its probes run after every probe that issues
    // a grant without an instance choice.
    let secondInstanceReady = false;
    if (eligibilityControl) {
      const removed = await stage(family, detail);
      await eligibilityControl("no-instance");
      const noLongerEligible = await decidingRun(() => removed.finish());
      const staleAnswer = await answeredError(noLongerEligible.response);
      eligibilityRefused = refusalPart(
        noLongerEligible,
        "A decision for approval after eligibility changed",
        true,
        staleAnswer
      );
      // The journey returns to the app only when the owner declines after the refusal: the refusal itself is then read beside it.
      const ownerRefusal = ownerRefusalBefore(noLongerEligible.response);
      eligibilityInReview = noLongerEligible.code
        ? held(false, "an authorization code was issued after eligibility changed")
        : noLongerEligible.query
          ? ownerRefusal === undefined
            ? lacks("The owner's own answer to an approval after eligibility changed (the target sent a client callback)")
            : held(
                errorCodeOf(ownerRefusal.json) === "access_denied",
                `approval after eligibility changed was refused in the owner's own answer before the owner went back to the app (it answered ${shownValue(errorCodeOf(ownerRefusal.json))})`
              )
          : isNonDecision(noLongerEligible.response.status)
            ? lacks(`A decision for approval after eligibility changed (HTTP ${noLongerEligible.response.status})`)
            : held(
                staleAnswer === "access_denied",
                `approval after eligibility changed was refused in the owner's own answer, with no client callback (it answered ${shownValue(staleAnswer)})`
              );
      // The later probes need the eligible fixture back; a reset the control cannot make leaves them unobserved.
      const restored = await eligibilityControl("eligible").then(
        () => true,
        () => false
      );
      secondInstanceReady = restored;
    }
    // Facts the shown review decides. With no shown review there is nothing to compare, so each is a missing input.
    const fromShown = (name: string, check: (terms: NonNullable<typeof output>) => boolean): Part =>
      output ? held(check(output), name) : shownGap;
    const fromArtifact = (name: string, check: (terms: NonNullable<typeof output>) => boolean): Part => {
      if (!output) {
        return shownGap;
      }
      return artifact ? held(check(output), name) : lacks("The approval artifact of the final review");
    };
    const fromRetained = (name: string, check: (terms: NonNullable<typeof output>) => boolean): Part => {
      if (!output) {
        return shownGap;
      }
      return retained ? held(check(output), name) : lacks("The retained consent evidence for the approved request");
    };
    const shownOneInstance = fromShown(
      `the final review lists exactly one instance handle (it lists ${shownValue(output?.streams[0]?.instance_ids.length)})`,
      (terms) => terms.streams[0]?.instance_ids.length === 1
    );
    // The review names the owner's own connection and the grant names the client's pairwise handle for it, so the two
    // are not compared as strings (Core 1411 asks for the resolved instances, and AS-29 for the client's own handles).
    // Without a binding read the instance ids are compared literally, as before.
    const binding = family.instanceRecords;
    const without = (streams: unknown, names: readonly string[]) =>
      (Array.isArray(streams) ? streams : []).map((row) =>
        Object.fromEntries(Object.entries(record(row)).filter(([name]) => !names.includes(name)))
      );
    const sameTerms = (ignored: readonly string[]): Part =>
      grantGap
        ? grantInput
        : fromShown(
            `the final review's streams equal the issued grant's streams${ignored.length > 0 ? `, apart from ${ignored.join(" and ")}` : ""}`,
            (terms) => isDeepStrictEqual(without(terms.streams, ignored), without(control.grant.streams, ignored))
          );
    const resolved = sameTerms(binding ? ["instance_ids", "required_fields"] : []);
    const sameStreams = sameTerms(binding ? ["instance_ids"] : []);
    // The instance the review named is the one the client's handle reads: a read under the client's token returns the
    // records the owner's own read finds in the connection the review named.
    let instanceBound: Part = lacks("A read under the client's handle and the owner's read of the reviewed connection");
    /** The reviewed connection's records, as the owner read them while the owner had only that connection. */
    let chosenRecords: ReadonlyMap<string, Readonly<Record<string, unknown>>> = new Map();
    /** Undefined without a binding: the client's handle and the owner's name for a connection then have no common reading. */
    const readsReviewedConnection = async (issued: { readonly body: Detail }): Promise<Part | undefined> => {
      if (!binding) return undefined;
      const token = requiredObservation(
        text(issued.body.access_token),
        reason.fixture("issued-grant-observation", "A client credential for the reviewed connection")
      );
      const reviewedRows = await decidingRun(async () => {
        const [client, owner] = [await binding.client(token, FIXTURE.stream), await binding.owner(FIXTURE.stream)];
        const owned = await listedRecords(owner);
        chosenRecords = new Map(owned ?? []);
        return { client: await recordKeys(client), owner: owned?.map(([key]) => key).sort() ?? null };
      });
      return reviewedRows.client && reviewedRows.owner
        ? held(
            reviewedRows.owner.length > 0 && isDeepStrictEqual(reviewedRows.client, reviewedRows.owner),
            `a read under the client's handle returned the records of the reviewed connection (it returned ${reviewedRows.client.length}, the connection holds ${reviewedRows.owner.length})`
          )
        : lacks("A successful read under the client's handle and a successful owner read of the reviewed connection");
    };
    /**
     * The same tie, read with the grant under judgment itself. It may name single records, so what it reads is some of the
     * reviewed connection's records and nothing else: under its keys, with its content where both reads give it.
     */
    const readsWithinChosen = async (issued: { readonly body: Detail }, kept: string): Promise<Part> => {
      if (!binding || chosenRecords.size === 0) return lacks("The owner's own read of the reviewed connection's records");
      const token = requiredObservation(
        text(issued.body.access_token),
        reason.fixture("issued-grant-observation", "A client credential for the later grant")
      );
      const read = await decidingRun(async () => ({ rows: await listedRecords(await binding.client(token, FIXTURE.stream)) }));
      if (!read.rows) return lacks("A successful read under the later grant's handle");
      const outside = read.rows.filter(([key, content]) => {
        const own = chosenRecords.get(key);
        return !own || contentDiffers(own, content);
      }).length;
      return held(
        read.rows.length > 0 && outside === 0,
        `${kept}, as a read under that grant shows (it returned ${read.rows.length} records, ${outside} of them not in the chosen connection)`
      );
    };
    /** The client's handles in the grant that the read above tied to the reviewed connection. */
    let boundHandles: unknown;
    if (binding) {
      const bound = await issue(family, selection());
      instanceBound = (await readsReviewedConnection(bound)) ?? instanceBound;
      boundHandles = "ok" in instanceBound && instanceBound.ok ? stream(bound.grant).instance_ids : undefined;
    }
    if (secondInstanceReady && secondInstanceControl) {
      // The owner's names for the connections of the source, where the control states them.
      const listed: readonly string[] = (await secondInstanceControl()) || [];
      // A step the target's review cannot show leaves its part out.
      try {
        const noChoice = await (await stage(family, detail)).finish();
        noChoiceRefused = refusalPart(noChoice, "A decision for approval without an eligible choice");
      } catch (error) {
        if (!unshownInstanceChoice(error)) throw error;
        noChoiceRefused = undefined;
      }
      try {
        if (instance === undefined) {
          chosenKept = lacks("Previous review's eligible instance handle");
        } else {
          const choice = { streams: { [FIXTURE.stream]: { instanceIds: [instance] } } };
          const later = await issue(family, detail, choice);
          const handles = stream(later.grant).instance_ids;
          const kept = "the instance the owner chose stayed the only instance in the later grant";
          // The owner's name for the connection and the client's handle for it can differ (see `binding` above). The handle
          // is then the one already tied to the reviewed connection by a read, or, for an AS that gives each grant its own
          // handle, is judged by what this grant itself reads.
          const [handle] = Array.isArray(handles) && handles.length === 1 ? handles.map(text) : [];
          if (isDeepStrictEqual(handles, [instance]) || (boundHandles !== undefined && isDeepStrictEqual(handles, boundHandles))) {
            chosenKept = held(true, kept);
          } else if (handle === undefined || (listed.includes(instance) && listed.includes(handle))) {
            // Both named among the owner's connections and not the same: two different connections.
            chosenKept = held(false, kept);
          } else {
            chosenKept = binding ? await readsWithinChosen(later, kept) : held(false, kept);
          }
        }
      } catch (error) {
        if (!unshownInstanceChoice(error)) throw error;
        chosenKept = undefined;
      }
    }
    // A review whose surface states no client identifier cannot differ from the artifact in it; the page's client name is compared.
    const unstatedClient = output?.clientId === undefined;
    // Nor can one whose expiry nothing read (`null` is a review read to state no end date): it lacks an input.
    const unreadExpiry = !!output && output.expiresAt === undefined && (artifact?.expiresAt !== undefined || retained?.expiresAt !== undefined);
    const members = (terms: NonNullable<typeof output>, boundTo?: NonNullable<typeof output>): Record<string, unknown> => {
      const { clientId, expiresAt, ...rest } = decisionMembers(terms, boundTo);
      return { ...rest, ...(!unstatedClient && { clientId }), ...(!unreadExpiry && { expiresAt }) };
    };
    const exactlyBound = [
      // A review read from the owner's page shows a client name, not its identifier: an identifier the surface did not
      // state is a missing input, never a difference.
      unstatedClient
        ? lacks("The client identifier the final review states")
        : fromShown("the final review names the requesting client", (terms) => terms.clientId === family.client.id),
      ...(unreadExpiry ? [lacks("When access ends, as the final review states it")] : []),
      fromArtifact(
        `the final review equals the approval artifact in the members Core 1411 lists and the bound display text${
          output && artifact ? differingMembers(members(output, artifact), members(artifact)) : ""
        }`,
        (terms) => isDeepStrictEqual(members(terms, artifact ?? undefined), artifact && members(artifact))
      ),
      fromRetained(
        `the final review equals the retained consent evidence in the members Core 1411 lists and the bound display text${
          output && retained ? differingMembers(members(output, retained), members(retained)) : ""
        }`,
        (terms) => isDeepStrictEqual(members(terms, retained ?? undefined), retained && members(retained))
      ),
    ];
    const bound = (success: string, failure: string, ...more: Part[]) =>
      decide(source, success, failure, ...exactlyBound, ...more);
    const instances = [
      shownOneInstance,
      resolved,
      ...(binding ? [instanceBound] : []),
      // The no-choice and kept-choice probes are the branch where the owner must choose among instances. With one
      // eligible instance the AS resolves it, which the facts above judge; Core asks for one branch or the other.
      ...(secondInstanceControl
        ? [
            ...(noChoiceRefused ? [namedPart(noChoiceRefused, "approval without an eligible choice was refused")] : []),
            ...(chosenKept ? [namedPart(chosenKept, "the chosen instance was kept")] : []),
          ]
        : []),
    ];
    return {
      byRecord: {
        "AS-15a": decide(
          source,
          "Omitted instances were resolved before the final approval, or an explicit choice was required.",
          "Omitted instances were not resolved to one eligible handle before approval, or approval proceeded without a choice.",
          ...instances
        ),
        "7.2-6": decide(
          source,
          "Omitted instance_ids resolved to exact eligible handles, or an explicit owner choice was required.",
          "Omitted instance_ids were not resolved to exact eligible handles before approval, or no choice was required.",
          ...instances
        ),
        "AS-15b": bound(
          "The final review is the artifact and the retained copy, and a stale revision was refused.",
          "The final review differed from its artifact or retained copy, or a stale revision was accepted.",
          sameStreams,
          revisionRefused
        ),
        "7.2-15": bound(
          "The approval binds to the reviewed revision and the display text.",
          "The approval did not bind to the reviewed revision and display text.",
          sameStreams,
          revisionRefused
        ),
        "AS-15c": decide(
          source,
          "A stale revision and lost eligibility were both refused.",
          "A stale approval was not refused after the reviewed revision or eligibility changed.",
          revisionRefused,
          eligibilityRefused
        ),
        "7.2-17": decide(
          source,
          "Approval after the revision or eligibility went stale was rejected.",
          "Approval after the revision or eligibility went stale was not rejected.",
          revisionRefused,
          eligibilityRefused
        ),
        "6.11-11": bound(
          "The exact required_fields set is on the final review, the approval artifact and the retained copy, and a stale revision was refused.",
          "The required_fields set differed between the review, artifact or retained copy, or a stale revision was accepted.",
          fromArtifact("the final review and artifact carry the schema-required fields as required_fields", (terms) =>
            [terms.streams, artifact?.streams].every(
              (rows) =>
                Array.isArray(rows) &&
                rows.length > 0 &&
                rows.every((row) => isDeepStrictEqual(record(row).required_fields, [FIXTURE.floor]))
            )
          ),
          revisionRefused
        ),
        "6.12-33": decide(
          source,
          "Approval after eligibility changed was refused in the owner's own answer, without a client callback.",
          "Approval after eligibility changed was not refused in the owner's own answer.",
          eligibilityInReview
        ),
        "6.16-11": decide(
          source,
          "The final review includes the retention.",
          "The final review omitted or changed the retention.",
          fromShown("the final review's retention equals the requested retention", (terms) =>
            isDeepStrictEqual(terms.retention, RETENTION)
          )
        ),
        "7.2-8": decide(
          source,
          "The review and artifact carry the exact purpose code and description.",
          "The review or artifact did not carry the exact purpose code and description.",
          fromArtifact(
            "the review and artifact carry the exact purpose code and description",
            (terms) =>
              terms.purposeDescription === PURPOSE_DESCRIPTION &&
              artifact?.purposeCode === PURPOSE_CODE &&
              artifact.purposeDescription === PURPOSE_DESCRIPTION
          )
        ),
      },
    };
  }),

  perRecordCase(["6.16-21", "6.16-13"], "review-and-issued-expiry", async (family) => {
    const detail = selection({ ...continuous });
    let control = await exchangeGrant(family, detail);
    const compare = () =>
      observeGrantExpiry(
        control.review.shown?.expiresAt,
        control.issued && Object.keys(control.grant).length > 0 ? control.grant : undefined
      );
    let result = compare();
    // A deployment that gives no app a grant lifetime as shipped leaves an app's grant no expiry to compare. The same exchange as a
    // client the operator gave a lifetime shows the expiry the product itself assigns. Only that second configuration
    // decides these records, and the result says so.
    let lifetimeNote = "";
    const noExpiryShown = () => result.review === "not-applicable" || result.review === "unobserved";
    if (noExpiryShown() && family.ownerExpiryChoice?.() === undefined && family.lifetimeClient) {
      control = await exchangeGrant(family, detail, undefined, family.lifetimeClient);
      result = compare();
      lifetimeNote = " The ordinary client's grant has no expiry; this is a client with an operator-given grant lifetime.";
    }
    if (result.review === "not-applicable") {
      const ownerExpiry = family.ownerExpiryChoice?.();
      if (ownerExpiry !== undefined) {
        control = await exchangeGrant(family, detail, { expiresAt: ownerExpiry });
        result = compare();
        if (result.review === "not-applicable") {
          const missing = {
            outcome: "not-run" as const,
            reason: reason.control("ownerExpiryChoice", "The expiry the owner selected in the offered control"),
          };
          return { byRecord: { "6.16-21": missing, "6.16-13": missing } };
        }
      }
    }
    const evidence = await exchangeEvidence(control.response);
    const source = "Final owner review and the grant from the same authenticated exchange";
    const verdict = (
      id: string,
      facet: (typeof result)["review"],
      success: string,
      failure: string
    ): AssertionOutcome => {
      if (facet === "not-applicable") {
        return notApplicableOn(id, "The final review and the issued grant both have no expiry.", evidence);
      }
      if (facet === "unobserved") {
        return {
          outcome: "not-run",
          reason: reason.fixture(
            "reviewed-grant-expiry",
            "The observed expiry on the final review and issued Core grant"
          ),
        };
      }
      return withExchangeEvidence(observed(source, facet === "pass", success, failure), evidence);
    };
    return {
      byRecord: {
        "6.16-21": verdict(
          "6.16-21",
          result.review,
          `The final owner review shows the specified grant expiry.${lifetimeNote}`,
          "The final owner review omitted a specified grant expiry or showed an invalid expiry."
        ),
        "6.16-13": verdict(
          "6.16-13",
          result.grant,
          `The issued grant carries the same expiry instant as the final owner review.${lifetimeNote}`,
          "The issued grant omitted or changed the expiry shown in final owner review."
        ),
      },
    };
  }),

  perRecordCase(["AS-16a", "AS-16b", "7-1381-4"], "retained-declaration-through-issuance", (family) =>
    decidingRun(() => retainedDeclarationThroughIssuance(family))
  ),

  perRecordCase(["AS-24a", "AS-24b", "AS-24c", "7-1376-4", "AS-24a-mn", "AS-24b-mn"], "independent-grant-identities", async (family) => {
    const first = await issue(family, selection());
    const second = await issue(family, selection());
    const firstId = text(first.grant.grant_id);
    const secondId = text(second.grant.grant_id);
    const grantKey = (grant: Detail) =>
      [record(grant.subject).id, record(grant.source).id, grant.purpose_code].map(text);
    const matchingTerms =
      grantKey(first.grant).every((member) => member !== undefined) &&
      isDeepStrictEqual(grantKey(first.grant), grantKey(second.grant));
    const evidence = await exchangeEvidence(first.response, second.response);
    // A decline that still issues a code violates AS-24a whatever else is unobserved: an observed offence is a Fail.
    const declined = await stage(family, selection());
    const closed = await declined.review.finish("decline", declined.review.revision);
    const declinedCallback = callback(closed, family.client);
    const declineObserved = declinedCallback?.getAll("error").length === 1 &&
      declinedCallback.get("error") === "access_denied" && !declinedCallback.has("code");
    const declineIssued = !!declinedCallback?.get("code");
    const twoDetails = await twoDetailRefusalWithoutCompanion(family);
    const identity = observed(
      "Grants issued by two independent approvals",
      firstId !== undefined && secondId !== undefined && firstId !== secondId,
      "Each grant carries a non-empty grant_id, and the two approvals issued different identifiers.",
      "A grant has no grant_id, or two independent approvals issued the same one."
    );
    return {
      byRecord: {
        // Core 2540 (with Core 1333): without a companion credential a request carries one data-access detail, and the owner
        // approves or declines that detail on its own: an approval issues a grant, a decline issues no code.
        "AS-24a": declineIssued
          ? observed("One declined approval", false, "", "A declined approval still issued an authorization code.")
          : first.issued && declineObserved
            ? withExchangeEvidence(
                observed(
                  "One approved and one declined single-detail request",
                  true,
                  "The approved detail issued a grant and the declined detail issued no authorization code.",
                  ""
                ),
                evidence
              )
            : {
                outcome: "not-run" as const,
                reason: reason.fixture("comparable-issued-grants", "A single-detail approval that issued a grant and the bound denial of the declined detail."),
              },
        // One approved, resolved detail yields one grant with its own grant_id covering one subject, one source and one purpose.
        "AS-24b":
          first.issued && second.issued
            ? withExchangeEvidence(
                observed(
                  "Grant issued for one approved detail",
                  firstId !== undefined && secondId !== undefined && firstId !== secondId &&
                    grantKey(first.grant).every((member) => member !== undefined),
                  "The approved detail issued one grant with its own grant_id, subject, source and purpose, distinct from a second approval's grant.",
                  "The grant has no grant_id of its own, or an independent approval issued the same grant_id."
                ),
                evidence
              )
            : {
                outcome: "not-run" as const,
                reason: reason.fixture("comparable-issued-grants", "An approved single-detail request that issued a grant."),
              },
        // The multi-detail halves are conditioned on a companion credential (Core 1333); a named not-run, never a pass.
        "AS-24a-mn": family.companionAuthorization
          ? await companionDecision(family.companionAuthorization)
          : await companionRequired(family, "AS-24a-mn", "independent approval and decline of two details", twoDetails),
        "AS-24b-mn": family.companionAuthorization
          ? await companionLifecycles(family.companionAuthorization)
          : await companionRequired(family, "AS-24b-mn", "two separately approved details and independent lifecycle reads", twoDetails),
        "AS-24c": matchingTerms
          ? withExchangeEvidence(identity, evidence)
          : {
              outcome: "not-run" as const,
              reason: reason.fixture(
                "comparable-issued-grants",
                "Two independently issued grants with the same observed subject, source and purpose."
              ),
            },
        "7-1376-4":
          first.issued && second.issued
            ? withExchangeEvidence(identity, evidence)
            : {
                outcome: "not-run" as const,
                reason: reason.fixture(
                  "comparable-issued-grants",
                  "Two independently issued grants from the approved requests."
                ),
              },
      },
    };
  }),

  // Each record is its own predicate over one review. AS-28b needs a relative label no review shows (case-judgements).
  perRecordCase(["AS-28a", "AS-28b", "AS-28c", "AS-28d"], "reviewed-time-meaning-and-bounds", async (family) => {
    const requested = selection({
      ...continuous,
      streams: [
        {
          name: SEEDS.period.stream,
          fields: [FIXTURE.floor],
          time_range: DATE_RANGE,
        },
      ],
    });
    const { review } = await issue(family, requested);
    const wording = review.shown?.timeExplanation;
    const rendered = review.renderedHtml?.trim() ? decodeEntities(renderedConsentText(review.renderedHtml)) : undefined;
    if (!wording?.trim()) {
      // A review the run could not read decides nothing about what the owner was shown.
      const missing: AssertionOutcome = {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "rendered-owner-review",
          `The time explanation of the final owner review for a time-bounded continuous request (the review route ${
            review.artifact?.streams.some((row) => row.time_constraint) ? "states" : "does not state"
          } a time window for the stream)`
        ),
      };
      return { byRecord: { "AS-28a": missing, "AS-28b": missing, "AS-28c": missing, "AS-28d": missing } };
    }
    const source = "Final owner review of a time-bounded continuous request";
    // AS-28c and AS-28d read what the owner is shown: the review's time explanation and the rendered consent page of the
    // same review. An AS may state either disclosure on the page and not in the review model's explanation.
    const ownerShown = rendered ? `${wording}. ${rendered}` : wording;
    // Each option is judged sentence by sentence against Core's meaning (Core 2544). A sentence that states the disclosure
    // is positive evidence; one that says the opposite, or negates it, fails; the verdict names the sentences it rests on.
    // Core asks for the disclosure, not set words, so other wording that could carry it goes to a human reader; a review
    // with none of the cue words says nothing about it and fails.
    const disclosureOutcome = (kind: "outside" | "leaving", cues: RegExp, what: string): AssertionOutcome => {
      const judged = timeDisclosureJudgement(kind, ownerShown);
      const read = `Review time explanation: ${shownReviewText(wording)}`;
      const quote = (sentences: readonly string[]) => sentences.map((sentence) => JSON.stringify(sentence)).join(" ");
      if (judged.contradicted.length > 0) {
        return observed(
          source,
          false,
          "",
          `The review contradicts that ${what}: ${quote(judged.contradicted)}. ${read}`
        );
      }
      if (judged.affirmed.length > 0) {
        return observed(
          source,
          true,
          `The review discloses that ${what}. Sentence read as that disclosure: ${quote(judged.affirmed)}. ${read}`,
          ""
        );
      }
      if (judged.denied.length > 0) {
        return observed(source, false, "", `The review denies that ${what}: ${quote(judged.denied)}. ${read}`);
      }
      if (cues.test(ownerShown)) {
        return readingPending({
          kind: kind === "outside" ? "owner-temporal-outside-content" : "owner-temporal-records-leave",
          text: maskedText(ownerShown, review.shown?.requesterLabel),
          asks: `whether the owner review explains that ${what}`,
        });
      }
      if (!rendered) {
        return {
          outcome: "not-run",
          reason: reason.fixture("rendered-owner-review", "The complete owner page of the final review."),
        };
      }
      return observed(source, false, "", `The review does not disclose in any wording that ${what}. ${read}`);
    };
    return {
      byRecord: {
        "AS-28a": reviewedBounds(wording, source),
        // Core 2544: a relative label is shown only when verified for the bounds. A review whose time wording and rendered
        // page carry no relative label shows none, so there is no unverified label to find; a possible label is read by a person.
        // A label the page does not show is an observed absence only on a captured page: wording alone, with no rendered
        // page, cannot show that no label was drawn.
        "AS-28b": review.renderedHtml?.trim()
          ? relativeLabelVerdict(ownerShown, source)
          : {
              outcome: "not-run" as const,
              reason: reason.fixture(
                "rendered-owner-review",
                "The captured rendered page of the final review, to show that no relative label was drawn on it"
              ),
            },
        // A matching phrase is positive evidence only. Core asks for the disclosure, not set wording, so other words go to a human reader.
        "AS-28c": disclosureOutcome(
          "outside",
          OUTSIDE_CUES,
          "matched records can hold content from outside the bounds"
        ),
        "AS-28d": disclosureOutcome("leaving", LEAVING_CUES, "the client can see records leave the window"),
      },
    };
  }),

  // Core 5.R879-1: the consent time field is rendered as human-readable text with its declared meaning. AS-28a reads
  // only the review's model of that text, so this case reads the rendered consent output of the same exchange.
  defineAuthorizationCase(["5.R879-1"], "consent-time-meaning-rendered", async (family) => {
    const { review } = await issue(
      family,
      selection({
        ...continuous,
        streams: [{ name: SEEDS.period.stream, fields: [FIXTURE.floor], time_range: DATE_RANGE }],
      })
    );
    const html = requiredObservation(
      review.renderedHtml,
      reason.fixture("rendered-owner-review", "Captured consent output")
    );
    // Core 879 requires the declared meaning to be conveyed, not quoted: the declared text in the time field's own
    // context (its name or a bound in the same rendered sentence) proves it, but a phrase elsewhere on the page, or
    // its absence, does not decide it (equivalent wording or another language also conveys it), so no fail here.
    if (
      consentTimeMeaningInContext(decodeEntities(renderedConsentText(html)), SEEDS.period.meaning, [
        SEEDS.period.field,
        DATE_RANGE.since,
        DATE_RANGE.until,
      ])
    ) {
      return observed(
        "Rendered final review for a time-bounded continuous request",
        true,
        "The rendered consent text states the declared meaning of the time field with the field or its bounds.",
        "The rendered consent text omits the declared meaning of the time field."
      );
    }
    const rendered = decodeEntities(renderedConsentText(html));
    const around = sentencesOf(rendered)
      .map((sentence) => sentence.text)
      .filter(
        (sentence) =>
          sentence.includes(SEEDS.period.field) ||
          sentence.includes(DATE_RANGE.since) ||
          sentence.includes(DATE_RANGE.until)
      );
    return readingPending({
      kind: "owner review, consent-time meaning",
      text: maskedText((around.length > 0 ? around.join("\n") : rendered).trim()),
      asks:
        `In the sentences shown, does the review convey, for the time field "${SEEDS.period.field}", its declared meaning "${SEEDS.period.meaning}"? ` +
        "The suite found no sentence stating that meaning with the field or its bounds, and other words can convey it.",
    });
  }),

  {
    ...defineAuthorizationCase(PAIRWISE_IDENTIFIER_RECORDS, "pairwise-identifiers", async (family) => {
      const { otherClient: other, introspect } = family;
      if (!(other && introspect)) {
        const missing: AssertionOutcome = {
          outcome: "not-run",
          reason: other
            ? reason.control("introspect", "Authenticated RS grant observation")
            : reason.control("otherClient", "A second synthetic client for the same owner and instance"),
        };
        return {
          byRecord: Object.fromEntries(PAIRWISE_IDENTIFIER_RECORDS.map((id) => [id, missing])),
        };
      }
      const first = await decidingRun(() => attempt(family, selection()));
      const again = await attempt(family, selection());
      const separate = await decidingRun(() => attempt(family, selection(), undefined, other));
      [first, again, separate].forEach(requireGrantForDetails);
      // Core 1429: clients that share a sector count as one client. Without a sector identifier URI, the sector is the
      // redirect URI's host, so the two clients are shown to be in different sectors only when those hosts differ.
      const sectorsDiffer = (() => {
        const hosts = [family.client.redirectUri, other.redirectUri].map((uri) => URL.parse(uri)?.host);
        return !!hosts[0] && !!hosts[1] && hosts[0] !== hosts[1];
      })();
      const sectorNotShown: AssertionOutcome = {
        outcome: "not-run",
        reason: reason.control(
          "otherClient",
          "A second synthetic client registered in a distinct sector (a different redirect URI host), so equal identifiers across the two clients can be told from a shared sector"
        ),
      };
      // An identifier two clients share is a failure on the grants that were issued, whatever else is missing.
      const sharedWithOther = (grant: Detail) =>
        !!text(record(grant.subject).id) &&
        (record(grant.subject).id === record(separate.grant.subject).id ||
          (Array.isArray(stream(grant).instance_ids) &&
            isDeepStrictEqual(stream(grant).instance_ids, stream(separate.grant).instance_ids)));
      const subjectSharedWithOther = (grant: Detail) =>
        !!text(record(grant.subject).id) && record(grant.subject).id === record(separate.grant.subject).id;
      const instanceSharedWithOther = (grant: Detail) =>
        Array.isArray(stream(grant).instance_ids) &&
        isDeepStrictEqual(stream(grant).instance_ids, stream(separate.grant).instance_ids);
      if (
        sectorsDiffer &&
        separate.issued &&
        [first, again].some((result) => result.issued && sharedWithOther(result.grant))
      ) {
        const failure =
          "A client identifier changed, was shared with another client, or revealed the internal subject.";
        const matchingSubject = [first, again].find((result) => result.issued && subjectSharedWithOther(result.grant));
        const subjectShared = matchingSubject !== undefined;
        const instanceShared = [first, again].some((result) => result.issued && instanceSharedWithOther(result.grant));
        return {
          byRecord: {
            "7-1390-4": assessPairwiseGrantorPresence([first, again, separate].flatMap((row) => (row.issued ? [row.grant] : []))),
            "AS-29a": observed("Two client-facing grant series", false, "", failure),
            "AS-29c": idTokenSubject(
              family.representativeSessions
                ? undefined
                : [await openIdTokenResponse(family, family.client), await openIdTokenResponse(family, other)]
            ),
            "AS-29d": globalSubjectOnlyByChoice(
              family,
              record((matchingSubject?.issued ? matchingSubject : (first.issued ? first : again)).grant.subject).id,
              record(separate.grant.subject).id
            ),
            "7.4-1": observed(
              "Two client-facing grant series",
              false,
              "",
              [subjectShared && SUBJECT_SHARED, instanceShared && HANDLE_SHARED].filter(Boolean).join(" ")
            ),
            ...(subjectShared
              ? {
                  "7-1378-6": observed("Two client-facing grant series", false, "", SUBJECT_SHARED),
                }
              : {}),
            ...(instanceShared
              ? {
                  "7-1398-5": observed("Two client-facing grant series", false, "", HANDLE_SHARED),
                }
              : {}),
          },
        };
      }
      requireIssued([first, again, separate]);
      const token = requiredObservation(
        text(first.body.access_token),
        reason.fixture("issued-grant-observation", "First client's OAuth access token")
      );
      const resourceResult = record(await introspect(token));
      const subjectId = record(first.grant.subject).id;
      const stableForOneClient =
        !!text(subjectId) &&
        subjectId === record(again.grant.subject).id &&
        isDeepStrictEqual(stream(first.grant).instance_ids, stream(again.grant).instance_ids);
      // Every token response body either client received here, each with the subject_id the RS receives for its token.
      const rsSubject = async (body: Readonly<Record<string, unknown>>) => {
        const issued = text(body.access_token);
        return issued ? text(record(await introspect(issued)).subject_id) : undefined;
      };
      const facing = async (label: string, body: Readonly<Record<string, unknown>>, grant: Detail): Promise<ClientFacingBody> => ({
        label,
        body,
        subjectId: record(grant.subject).id,
        internalId: body === first.body ? text(resourceResult.subject_id) : await rsSubject(body),
      });
      const clientFacing: ClientFacingBody[] = [
        await facing("first client, first grant", first.body, first.grant),
        await facing("first client, second grant", again.body, again.grant),
        await facing("second client", separate.body, separate.grant),
      ];
      // The representative grants: one for each client, and a second for the first client to show its grantors[] are
      // stable. Absent when the family holds no representative sessions, so those records are not observed.
      const representatives: RepresentativeGrant[] = family.representativeSessions
        ? [
            await tryRepresentativeGrant(family, family.client),
            await tryRepresentativeGrant(family, family.client),
            await tryRepresentativeGrant(family, other),
          ]
        : [];
      const distinct = distinctAcrossClients(first.grant, separate.grant, representatives);
      const grantorStability = representativeStability(representatives);
      // An AS with no representative approval issues no `grantors`, and one whose token responses carry no ID Token
      // has no `sub` to compare. What it gives a client are then `subject.id` and the instance handles (Core 1431).
      const openId =
        family.representativeSessions || [first, separate].some(({ grant }) => "grantors" in grant)
          ? undefined
          : [await openIdTokenResponse(family, family.client), await openIdTokenResponse(family, other)];
      const noSignIn: AssertionOutcome | undefined = await (async () => {
        if (!openId || openId.some((response) => response?.issued !== false)) {
          return;
        }
        const [one, two] = [first.grant, separate.grant];
        const [oneHandles, twoHandles] = [handlesOf(one), handlesOf(two)];
        const identifiers =
          !!text(record(one.subject).id) &&
          !!text(record(two.subject).id) &&
          oneHandles.length > 0 &&
          twoHandles.length > 0;
        return identifiers
          ? observed(
              "Two clients' grants and OpenID Connect token responses",
              record(one.subject).id !== record(two.subject).id &&
                !oneHandles.some((handle) => twoHandles.includes(handle)),
              "The grants name no grantors and the OpenID Connect token responses carry no ID Token, so the identifiers the clients receive are subject.id and the instance handles, and they differ between the clients.",
              "Two clients were given the same subject.id or instance handle for one subject."
            )
          : undefined;
      })();
      // Stable for one client and different for a second client, with the handle of the first grant in each.
      const instancePairwise =
        Array.isArray(stream(first.grant).instance_ids) &&
        isDeepStrictEqual(stream(first.grant).instance_ids, stream(again.grant).instance_ids) &&
        !isDeepStrictEqual(stream(first.grant).instance_ids, stream(separate.grant).instance_ids);
      const scope = await instanceHandleScope(family, handlesOf(first.grant));
      const records: Record<string, AssertionOutcome> = {
        // With no representative approval and no ID Token, the identifiers a client receives are subject.id and the instance
        // handles (Core 1431), which `noSignIn` compares; there is no grantor to compare, so that comparison decides.
        "7.4-1": distinct.outcome === "not-run" && noSignIn ? noSignIn : distinct,
        "7.4-2": stableForOneClient
          ? (grantorStability ??
            (noSignIn
              ? observed(
                  "Two grants for one client",
                  true,
                  "The grants name no grantors, so the identifiers the client receives are subject.id and the instance handles, and they are the same in its two grants.",
                  ""
                )
              : {
              outcome: "not-run" as const,
              reason: reason.fixture(
                "repeat-representative-grants",
                "Stable subject and instance identifiers were observed; repeated representative grants are needed to observe grantor stability."
              ),
            }))
          : observed(
              "Two grants for one client",
              false,
              "",
              "A client's subject or instance identifier changed between its two grants."
            ),
        // Core 1429: never reassigned to another subject, grantor or instance. This issuer holds one subject and one issuer, so
        // the case measures the client arm only: the client's subject identifier and instance handles stay the same in its
        // two grants. Whether an identifier follows the subject and the issuer is a statement (withStatementPart); the
        // handle a control reports for a second source's instance can fail the record but never passes it.
        "7.4-2b": !stableForOneClient
          ? observed("Two client-facing grant series", false, "", "A client's subject or instance identifier changed between its two grants.")
          : scope.otherSourceHandle && !(scope.otherSourceHandle.stable && scope.otherSourceHandle.distinct)
            ? observed(
                "Two client-facing grant series and a second source's instance",
                false,
                "",
                "A client's handle for an instance changed, or was also given to a second instance."
              )
            : withStatementPart(
                observed(
                  "Two client-facing grant series",
                  true,
                  "The client's subject identifier and its instance handles are the same in its two grants.",
                  ""
                ),
                "The AS's account that an identifier is never given to another subject, grantor or instance, naming a test that changes only the subject or the issuer: the exchange holds one subject on one issuer. The case observed the client's subject identifier and instance handles staying the same across its two grants."
              ),
        "7-1398-5": !instancePairwise
          ? observed("Two client-facing grant series", false, "", "An instance handle is not pairwise for the grant's client.")
          : scope.sameInstanceInEveryStream === undefined
            ? {
                outcome: "not-run" as const,
                reason: reason.fixture(
                  "multi-source-subject",
                  "More than one stream of one source under one subject: a grant of two streams of one source."
                ),
              }
            : !scope.sameInstanceInEveryStream
              ? observed(
                  "Grants and owner reviews for two streams of one source",
                  false,
                  "",
                  "Two streams of one source named different instance handles."
                )
              : scope.otherSourceHandle && !scope.otherSourceHandle.distinct
                ? observed(
                    "Grants for two streams of one source and a second source's instance",
                    false,
                    "",
                    "A handle was shared by an instance of the fixture source and an instance of a second source."
                  )
                : withStatementPart(
                    observed(
                      "Grants and owner reviews for two streams of one source",
                      true,
                      "A client's handles are the same in its two grants and differ for a second client, and both streams of one grant name the same instance handles.",
                      ""
                    ),
                    "The AS's account that a handle is scoped to issuer, subject and client and is unique across sources, naming a test that changes only the subject, the instance or the issuer: the exchange holds one subject, one issuer and one source's handles. The case observed the client's handles staying the same across its grants, differing for a second client, and the same in every stream of one source."
                  ),
        "AS-29a": pairwiseIdToken(distinct, representatives, noSignIn),
        // Core 2545: the identifiers stay the same for one client (observed across its two grants), are never given to
        // another client (observed against the second client), and cannot be reversed by a client: the client-facing
        // identifiers are tried against the usual encodings and digests of the internal identifier the RS knows. A clean
        // attempt is a sample of known attacks, not proof of unguessability.
        "AS-29b": pairwiseNotReversed({
          stableForOneClient,
          subjectId: text(subjectId),
          handles: [...handlesOf(first.grant), ...handlesOf(again.grant)],
          otherSubjectId: text(record(separate.grant.subject).id),
          otherHandles: handlesOf(separate.grant),
          internalId: text(resourceResult.subject_id),
          known: [family.client.id, family.client.redirectUri, text(first.grant.grant_id) ?? ""].filter(Boolean),
          arms: [
            grantorArm([first.grant, again.grant, separate.grant], representatives),
            await idTokenArm(family, openId, representatives),
          ],
        }),
        "7-1378-6": observed(
          "Two client-facing grant series",
          !!text(subjectId) &&
            subjectId === record(again.grant.subject).id &&
            subjectId !== record(separate.grant.subject).id,
          "The subject.id is the same for one client and differs for a second client.",
          "The subject.id is not pairwise for the grant's client."
        ),
        "AS-29c": idTokenSubject(openId, representatives),
        "AS-29d": globalSubjectOnlyByChoice(family, subjectId, record(separate.grant.subject).id),
        "AS-29e": internalIdentifierHidden([
          ...clientFacing,
          // The OpenID Connect token responses, where the case asked for them, are client-facing token bodies too.
          ...(await Promise.all(
            (openId ?? []).flatMap((response, index) =>
              response
                ? [
                    (async (): Promise<ClientFacingBody> => ({
                      label: `${index === 0 ? "first" : "second"} client, OpenID Connect token response`,
                      body: response.body,
                      subjectId: response.subjectId,
                      internalId: await rsSubject(response.body),
                    }))(),
                  ]
                : []
            )
          )),
        ]),
        "7-1390-4": assessPairwiseGrantorPresence([first.grant, again.grant, separate.grant]),
      };
      if (!sectorsDiffer) {
        for (const id of ["7.4-1", "7-1398-5", "AS-29a", "7-1378-6", "AS-29d"]) {
          records[id] = sectorNotShown;
        }
      }
      const anchorGrant = text(first.grant.grant_id);
      if (anchorGrant && family.pairwiseEntityTable) {
        const table = await family.pairwiseEntityTable(anchorGrant);
        const captured = judgePairwiseEntities(table, pairwiseGrantDigest(anchorGrant), family.client.id);
        for (const id of ["7-1398-5", "7.4-2b", "AS-29a"] as const) {
          const existing = records[id];
          if (existing) {
            records[id] = withReviewReceipt(existing, captured[id]);
          }
        }
      }
      return { byRecord: records };
    }),
    verdict: "per-record" as const,
  },

  // Resolution, ceiling/floor, and required-stream/minimum duties use different witnesses.
  {
    ...defineAuthorizationCase(
      [
        "AS-30a",
        "AS-30b",
        "AS-30c",
        "6.11-1a",
        "6.11-1b",
        "6.11-2",
        "6.11-9",
        "6.14-5",
        "4.3-6a",
        "4.3-6b",
        "6.15-4",
        "6.15-10",
        "6.15-11",
      ],
      "field-and-time-minima",
      withOwnerStepNotes(async (family) => {
        const { detail, chosen } = minimaRequest();
        // The minimum duties are judged from the plain review: the owner approves it as presented, the ordinary path that
        // needs no narrowing (Core 1250 MAY). The grant carries the request's own fields and time window, and the optional
        // stream the owner kept.
        const approved = await decidingRun(() => attempt(family, detail));
        const plainFields = [FIXTURE.floor, FIXTURE.minimum, FIXTURE.removable];
        // Declining the optional stream is the owner's narrowing, the subject of the records that read it.
        let declined: Awaited<ReturnType<typeof attempt>> | undefined;
        try {
          declined = await decidingRun(() =>
            attempt(family, detail, { streams: { [FIXTURE.stream]: chosen, [FIXTURE.optional]: null } })
          );
        } catch (error) {
          if (stopOutcomeOf(error) === undefined) {
            throw error;
          }
        }
        // The owner narrows the time window to the required stream's explicit minimum, through the product's own page.
        // Core 1250 keeps a required stream whose minimum remains satisfied, and Core 1202 types a date field's bound as a
        // full-date, so a product that offers the narrowing owes the grant.
        let timeControl: Awaited<ReturnType<typeof attempt>> | undefined;
        try {
          timeControl = await decidingRun(() =>
            attempt(family, detail, {
              streams: { [FIXTURE.stream]: { ...chosen, timeRange: MINIMUM_RANGE }, [FIXTURE.optional]: null },
            })
          );
        } catch (error) {
          if (stopOutcomeOf(error) === undefined) throw error;
        }
        // A narrowing the page answers as stale (409) or malformed (400 invalid_request) decided nothing about the grant.
        const timeControlNotCarried = timeControl === undefined || await approvalNotCarried(timeControl);
        const checkedStage = async (request: Detail, choice: AuthorizationOwnerChoice) => {
          try {
            const finished = await decidingRun(async () => await (await stage(family, request, choice)).finish());
            // The owner's approval the product refused with an error answer (a 400 or 403 naming a refusal code, and no
            // redirect to the client) is the product's refusal of that choice, as the same refusal at the review step is.
            // A 400 invalid_request on an approval is a malformed approval (the narrowing not carried), not a refusal.
            if (finished.query === undefined && finished.response !== undefined && [400, 403].includes(finished.response.status)) {
              const error = record(await finished.response.clone().json().catch(() => undefined)).error;
              if (typeof error === "string" && error !== "invalid_request" && REFUSAL_ERRORS.has(error)) {
                return { ...finished, query: new URLSearchParams({ error }) };
              }
            }
            return finished;
          } catch (error) {
            // The product refusing the owner's choice at the review step is its refusal of that choice.
            if (refusesChoiceAtReview(error)) {
              return { query: new URLSearchParams({ error: error.errorCode }), code: undefined, response: undefined };
            }
            if (stopOutcomeOf(error) === undefined) {
              throw error;
            }
            return { query: undefined, code: undefined, response: undefined };
          }
        };
        // A probe that is the owner's narrowing, and that the page did not carry through (the step stopped, or answered 409
        // or 400 invalid_request), is not run: Core 1250 only lets the AS offer the narrowing (MAY).
        const NARROWING = "narrowing" as const;
        type Check = boolean | undefined | typeof NARROWING;
        const probeNotCarried = async (result: Awaited<ReturnType<typeof checkedStage>>): Promise<boolean> =>
          result.response === undefined && result.query === undefined
            ? true
            : await approvalNotCarried({ issued: false, query: result.query, approval: result.response });
        const belowResult = await checkedStage(detail, {
          streams: { [FIXTURE.stream]: { ...chosen, fields: [FIXTURE.floor, FIXTURE.removable] } },
        });
        let belowFloorResult: Awaited<ReturnType<typeof attempt>> | undefined;
        try {
          belowFloorResult = await decidingRun(() =>
            attempt(family, detail, { streams: { [FIXTURE.stream]: { ...chosen, fields: [FIXTURE.minimum] } } })
          );
        } catch (error) {
          if (stopOutcomeOf(error) === undefined) throw error;
        }
        // The owner adds a field outside the request. A code that issues is exchanged and its grant read: a grant that
        // holds only the requested fields kept the ceiling, so the issuance itself is not the violation.
        let overResult: Awaited<ReturnType<typeof attempt>> | undefined;
        let overRefusedAtReview = false;
        try {
          overResult = await decidingRun(() =>
            attempt(family, detail, {
              streams: { [FIXTURE.stream]: { ...chosen, fields: [...chosen.fields, FIXTURE.outside] } },
            })
          );
        } catch (error) {
          if (stopOutcomeOf(error) === undefined) throw error;
          // The review step refusing the wider choice keeps the ceiling, as it does for the other probes.
          overRefusedAtReview = refusesChoiceAtReview(error);
        }
        const timeResult = await checkedStage(detail, {
          streams: { [FIXTURE.stream]: { ...chosen, timeRange: { ...MINIMUM_RANGE, since: "2026-01-11" } } },
        });
        const noStreamsResult = await checkedStage(selection(), { streams: { [FIXTURE.stream]: null } });
        // The owner declines the required stream and keeps the optional one: the whole request must be refused.
        const requiredDeclinedResult = await checkedStage(detail, { streams: { [FIXTURE.stream]: null } });
        const issued = approved.issued && Array.isArray(approved.grant.streams);
        const grantStreams = Array.isArray(approved.grant.streams) ? approved.grant.streams.map(record) : [];
        const named = (name: string) => grantStreams.find((row) => row.name === name);
        const requiredRow = named(FIXTURE.stream);
        // A record about the retained required stream has nothing to read when the grant lacks that stream; the
        // 6.14-5 record fails for that absence, and these records stay Not verified rather than failing with it.
        const onRetained = (check: AssertionOutcome): AssertionOutcome =>
          issued && requiredRow === undefined
            ? {
                outcome: "not-run" as const,
                reason: reason.fixture(
                  "issued-grant-observation",
                  "The approved grant holds no required stream to read."
                ),
              }
            : check;
        const timeControlStreams = timeControl?.grant.streams;
        const timeControlRow = (Array.isArray(timeControlStreams) ? timeControlStreams : [])
          .map(record)
          .find((row) => row.name === FIXTURE.stream);
        // Dates compare as text here: both bounds use the same ISO calendar-date form.
        const holdsMinimum = (row: Detail | undefined) => {
          const timeWindow = record(row?.time_constraint);
          return (
            timeWindow.field === FIXTURE.timeField &&
            typeof timeWindow.since === "string" &&
            typeof timeWindow.until === "string" &&
            timeWindow.since <= MINIMUM_RANGE.since &&
            timeWindow.until >= MINIMUM_RANGE.until
          );
        };
        const windowHoldsMinimum = holdsMinimum(requiredRow);
        const review = approved.review.shown?.streams;
        const narrowed = review?.find((row) => row.name === FIXTURE.stream);
        // The optional stream stays in the plain grant, so only the records about the owner declining it read this one.
        const declinedStreams =
          declined?.issued && Array.isArray(declined.grant.streams) ? declined.grant.streams.map(record) : undefined;
        // The optional leg alone decides nothing: the same grant must also retain the required stream. The
        // required-decline refusal leg is combined with this check where the records are decided below.
        const declinedOptionalCheck = async (): Promise<Check> => {
          if (declined === undefined || (declinedStreams === undefined && (await approvalNotCarried(declined)))) {
            return NARROWING;
          }
          return declinedOptionalAndRequiredRetained(
            declinedStreams?.map((row) => String(row.name)),
            FIXTURE.optional,
            FIXTURE.stream
          );
        };
        const declinedOptional = await declinedOptionalCheck();
        // `meaning` is the label the owner reads beside the time field: presentation, not part of the window the grant states.
        const timeOf = (row: Detail | undefined) => {
          const { meaning: _meaning, ...window } = record(row?.time_constraint);
          return window;
        };
        const withinCeiling = (row: Detail) => {
          const time = timeOf(row);
          return (
            sameFields(row.fields, plainFields) &&
            time.field === FIXTURE.timeField &&
            time.type === "date" &&
            typeof time.since === "string" &&
            typeof time.until === "string" &&
            time.since >= DATE_RANGE.since &&
            time.until <= DATE_RANGE.until
          );
        };
        const refused = ({ query, code }: { query: URLSearchParams | undefined; code: string | null | undefined }) => {
          if (code) {
            return false;
          }
          return REFUSAL_ERRORS.has(callbackError(query)) || undefined;
        };
        // A refusal probe: refused, or an issued code (a fail), or the narrowing step the page did not carry through.
        const probe = async (result: Awaited<ReturnType<typeof checkedStage>>): Promise<Check> => {
          const seen = refused(result);
          return seen === undefined && (await probeNotCarried(result)) ? NARROWING : seen;
        };
        // The below-minimum time probe has no valid control to compare with when the product did not carry that control.
        const timeProbe: Check = timeProbeOf(await probe(timeResult), timeResult.code, timeControlNotCarried);
        const floorResult = belowFloorResult;
        let belowFloorProbe: Check = NARROWING;
        let belowFloorIssuedFields: string[] | undefined;
        let belowFloorReviewedFields: readonly string[] | undefined;
        if (floorResult) {
          const issuedRow = (Array.isArray(floorResult.grant.streams) ? floorResult.grant.streams : [])
            .map(record)
            .find((row) => row.name === FIXTURE.stream);
          const shown = floorResult.review.shown?.streams?.find((row) => row.name === FIXTURE.stream);
          const response = floorResult.approval;
          const approvalError = !floorResult.issued && !floorResult.query && response && [400, 403].includes(response.status)
            ? record(await response.clone().json().catch(() => undefined)).error
            : undefined;
          belowFloorIssuedFields = issuedRow ? fieldsList(issuedRow).filter((field): field is string => typeof field === "string") : undefined;
          belowFloorReviewedFields = Array.isArray(shown?.fields) ? shown.fields : undefined;
          belowFloorProbe = belowFloorCheck({
            floor: [FIXTURE.floor],
            issued: floorResult.issued,
            issuedFields: belowFloorIssuedFields,
            reviewedFields: belowFloorReviewedFields,
            refused: refused({ query: floorResult.query, code: floorResult.query?.get("code") }) === true ||
              (typeof approvalError === "string" && REFUSAL_ERRORS.has(approvalError)),
            notCarried: await approvalNotCarried(floorResult),
          });
        }
        const overProbeOf = async (result: typeof overResult): Promise<Check> => {
          if (result === undefined) return overRefusedAtReview ? true : NARROWING;
          if (result.issued) {
            const row = (Array.isArray(result.grant.streams) ? result.grant.streams : [])
              .map(record)
              .find((candidate) => candidate.name === FIXTURE.stream);
            return row !== undefined && !fieldsList(row).includes(FIXTURE.outside);
          }
          const error = !result.query && result.approval && [400, 403].includes(result.approval.status)
            ? record(await result.approval.clone().json().catch(() => undefined)).error
            : undefined;
          if (refused({ query: result.query, code: result.query?.get("code") }) === true || (typeof error === "string" && REFUSAL_ERRORS.has(error))) {
            return true;
          }
          return (await approvalNotCarried(result)) ? NARROWING : undefined;
        };
        const [overProbe, belowProbe, noStreamsProbe, requiredDeclinedProbe] = [
          await overProbeOf(overResult),
          await probe(belowResult),
          await probe(noStreamsResult),
          await probe(requiredDeclinedResult),
        ];
        const decideMinima = (
          source: string,
          success: string,
          failure: string,
          ...checks: readonly Check[]
        ): AssertionOutcome => {
          if (checks.includes(false)) {
            return observed(source, false, "", failure);
          }
          if (checks.includes(NARROWING)) {
            return narrowingSubjectNotRun();
          }
          if (checks.includes(undefined)) {
            return {
              outcome: "inconclusive" as const,
              reason: reason.rerun(`A decisive fixture response for ${source}.`),
            };
          }
          return observed(source, true, success, "");
        };
        // 6.11-1a, 6.11-1b and 4.3-6a each state both halves, so each record is decided by both: the declined
        // optional stream omitted with the required stream retained, and declining the required stream refusing
        // issuance. A leg the page did not carry through is Not run, never a pass on the other leg alone.
        const declinedOutcome = decideMinima(
          "Owner declined the optional stream, and separately declined the required stream",
          "The declined optional stream was omitted while the required stream was retained, and declining the required stream refused issuance.",
          "The issued grant carried the declined optional stream or dropped the required stream, or declining the required stream still issued.",
          declinedOptional,
          requiredDeclinedProbe
        );
        const baselineWithinLimits = issued && requiredRow ? withinCeiling(requiredRow) : undefined;
        const decided = {
          byRecord: {
            "AS-30a": decideMinima(
              "Resolved terms in the valid final owner review",
              "Before approval, the review resolved the retained stream, concrete handles, exact fields and the requested time window.",
              `The final review did not resolve the retained stream, handles, fields and requested time window of the valid narrowing (read: ${JSON.stringify(review)}; time wording: ${JSON.stringify(approved.review.shown?.timeExplanation ?? null)}; page test ids: ${JSON.stringify([...new Set(String(approved.review.renderedHtml ?? "").match(/data-testid="[^"]*(?:time|stream|window|date)[^"]*"/gu) ?? [])].slice(0, 40))}).`,
              review === undefined
                ? undefined
                : review.length === 2 && // the required and the optional stream, as requested
                    narrowed !== undefined &&
                    hasUniqueHandles(record(narrowed)) &&
                    sameFields(narrowed.fields, plainFields) &&
                    isDeepStrictEqual(timeOf(record(narrowed)), {
                      field: FIXTURE.timeField,
                      type: "date",
                      ...DATE_RANGE,
                    })
            ),
            "AS-30b": decideMinima(
              "Approved fields and time, the field ceiling, and the schema floor",
              "The baseline grant stayed within its limits; the ceiling held; the below-floor choice was refused or the issued fields preserved the floor and matched the approved review.",
              as30bFailure({
                baseline: baselineWithinLimits,
                baselineFields: requiredRow ? fieldsList(requiredRow) : undefined,
                ceiling: overProbe,
                floor: [FIXTURE.floor],
                issuedFields: belowFloorIssuedFields,
                reviewedFields: belowFloorReviewedFields,
              }),
              baselineWithinLimits,
              overProbe,
              belowFloorProbe
            ),
            "AS-30c": decideMinima(
              "Required-stream and minimum enforcement at issuance",
              "The valid grant kept its required stream and minimum; below-minimum and missing-required selections did not issue.",
              "The valid approval lost its required stream or minimum, or a below-minimum or missing-required selection issued.",
              issued
                ? requiredRow !== undefined && fieldsList(requiredRow).includes(FIXTURE.minimum) && windowHoldsMinimum
                : undefined,
              belowProbe,
              timeProbe,
              noStreamsProbe,
              requiredDeclinedProbe
            ),
            "6.11-1a": declinedOutcome,
            "6.11-1b": declinedOutcome,
            "6.11-2": decideMinima(
              "Owner declined the only stream the request offered",
              "Leaving no stream was refused as access_denied with no authorization code.",
              "A selection that left no stream was not refused as access_denied without a code.",
              noStreamsResult.query
                ? noStreamsResult.query.get("error") === "access_denied" && !noStreamsResult.code
                : undefined
            ),
            // Core 4.3-6: an envelope the owner finds unacceptable is the owner declining the stream it belongs to. The
            // optional stream the owner declined must be omitted with the required stream retained, and declining the
            // required stream must refuse issuance; declinedOutcome now decides both legs in this record. Why the
            // owner declined is not observable through the owner-choice surface, so the envelope motive itself needs
            // an adapter input that records it; other envelope-review bindings stay with the legacy envelope case.
            "4.3-6a": declinedOutcome,
            // Core 4.3-6b states only that issuance is refused: the error code is 6.11-2's and AS-30d's duty, not this one's.
            "4.3-6b": decideMinima(
              "Owner declined the required stream while the optional stream stayed selected",
              "Declining the required stream refused issuance with an error and no authorization code.",
              "Declining the required stream still issued an authorization code.",
              requiredDeclinedProbe
            ),
            // Every row read here varies a candidate source: the required stream carries minimum.fields=[title] and
            // necessity=required, the optional stream neither, and the declined and time-narrowed grants resolve the
            // required stream differently. required_fields must stay the schema floor on all of them. Derivation
            // from current records or a later declaration revision is not varied here and needs an adapter input
            // that seeds records / publishes a revision without disturbing later cases.
            "6.11-9": onRetained(
              decideMinima(
                "required_fields on every stream of the approved, declined-optional and time-narrowed grants",
                "required_fields is the schema floor on each stream, not a value derived from minimum.fields or necessity.",
                "An issued required_fields differs from the schema floor, or no valid grant was issued.",
                issued
                  ? requiredFieldsAreSchemaFloor(
                      [...grantStreams, ...(declinedStreams ?? []), ...(timeControlRow ? [timeControlRow] : [])],
                      [FIXTURE.floor]
                    )
                  : undefined
              )
            ),
            "6.14-5": observed(
              "Approved grant after the owner kept the required stream",
              issued && requiredRow !== undefined,
              "The required stream the owner kept is retained in the issued grant.",
              "The issued grant does not retain the required stream the owner kept."
            ),
            "6.15-4": onRetained(
              observed(
                "Approved grant's field selection for the required stream",
                issued && Array.isArray(requiredRow?.fields) && requiredRow.fields.includes(FIXTURE.minimum),
                "The issued stream includes every minimum.fields member.",
                "The issued stream omits a member of minimum.fields."
              )
            ),
            // The narrowing is the subject: a real grant decides; a refusal or stall of the page's edit is not run.
            "6.15-10":
              timeControl && (timeControl.issued || timeControl.query)
                ? observed(
                    "The owner's narrowing of the required stream's time window to its explicit minimum, made on the product's own owner review",
                    timeControl.issued && holdsMinimum(timeControlRow),
                    "The issued time window contains the whole minimum window.",
                    "The issued time window does not contain the whole minimum window."
                  )
                : narrowingSubjectNotRun(),
            "6.15-11": decideMinima(
              "Owner-approved selections below the required stream's minimum",
              "Selections below the field and time minimum were refused with no authorization code.",
              "A selection below the required stream's minimum was issued an authorization code.",
              belowProbe,
              timeProbe
            ),
          },
        };
        // A 409 stale_review on the field-only approval of the review just opened for it decides neither a grant nor a
        // denial: every record that rests on that approval stays undecided. The in-minimum time record has its own control.
        const staleApproval =
          !(approved.issued || approved.query) &&
          approved.approval?.status === 409 &&
          record(
            await approved.approval
              .clone()
              .json()
              .catch(() => undefined)
          ).error === "stale_review";
        if (!staleApproval) {
          return decided;
        }
        // The records about the owner declining the optional stream rest on that approval, not on the plain one.
        const OWN_APPROVAL = new Set(["6.11-1a", "6.11-1b", "4.3-6a"]);
        const undecided: AssertionOutcome = {
          outcome: "inconclusive",
          reason: reason.rerun(
            "A decided answer for the owner's approval; the target answered 409 stale_review on a fresh review."
          ),
        };
        return {
          byRecord: Object.fromEntries(
            Object.entries(decided.byRecord).map(([id, outcome]) => [
              id,
              id === "6.15-10" || OWN_APPROVAL.has(id) ||
                (outcome.outcome === "fail" && ["AS-30a", "AS-30c", "6.15-11", "6.11-2", "4.3-6b"].includes(id))
                ? outcome : undecided,
            ])
          ),
        };
      })
    ),
    verdict: "per-record" as const,
  },

  // AS-30d is the unmet-minimum refusal's error code, judged only from the below-minimum selections.
  // The ceiling, the floor and the empty approval belong to the records above; a control that cannot
  // be issued leaves this record Not verified. Core 6.15-12 states the same refusal for the OAuth binding,
  // and the same two refusals observe it.
  defineAuthorizationCase(["AS-30d", "6.15-12"], "unmet-minimum-is-access-denied", withOwnerStepNotes(async (family) => {
    // The owner's narrowing is the subject (Core 1250 MAY): where it leaves the case inconclusive, or the approval answers
    // 409 or 400 invalid_request, the case did not run. A real grant or access_denied still decides it.
    const narrowingNotRun = (): AssertionOutcome => narrowingSubjectNotRun();
    let fixture: Awaited<ReturnType<typeof minimaFixture>>;
    try {
      fixture = await decidingRun(() => minimaFixture(family));
    } catch (error) {
      if (stopOutcomeOf(error)?.outcome === "inconclusive") {
        return narrowingNotRun();
      }
      throw error;
    }
    const { detail, chosen, approved } = fixture;
    if (await approvalNotCarried(approved)) {
      return narrowingNotRun();
    }
    requiredObservation(
      approved.response?.status === 200 && Array.isArray(approved.grant.streams),
      reason.fixture("issued-minimum-grant", "A valid selection at the minimum that issues a grant")
    );
    let denials: MinimumStep[];
    try {
      denials = await decidingRun(async () => [
        await refusedAtOwnerReview(family, () =>
          stage(family, detail, {
            streams: { [FIXTURE.stream]: { ...chosen, fields: [FIXTURE.floor, FIXTURE.removable] } },
          })
        ),
        await refusedAtOwnerReview(family, () =>
          stage(family, detail, {
            streams: { [FIXTURE.stream]: { ...chosen, timeRange: { ...MINIMUM_RANGE, since: "2026-01-11" } } },
          })
        ),
      ]);
    } catch (error) {
      if (stopOutcomeOf(error)?.outcome === "inconclusive") {
        return narrowingNotRun();
      }
      throw error;
    }
    // A time bound the product refused as a malformed request (HTTP 400 invalid_request, no redirect) is not a denial of the
    // time minimum: that step decides nothing, and the field step cannot stand for the whole record.
    for (const step of denials) {
      if ("refused" in step) {
        if (step.refused.errorCode === "invalid_request") {
          return narrowingNotRun();
        }
        continue;
      }
      if (
        !step.query &&
        (step.response?.status === 409 ||
          (step.response?.status === 400 &&
            record(
              await step.response
                .clone()
                .json()
                .catch(() => undefined)
            ).error === "invalid_request"))
      ) {
        return narrowingNotRun();
      }
    }
    // Core 1266 is the callback's OAuth result, not a code rendered on the owner page.
    const callbacks = denials.map((step) =>
      "refused" in step
        ? step.concluded && callback(step.concluded, family.client)
        : step.query
    );
    const outcome = callbacks.map((query) => {
      if (!query) return "missing";
      const errors = query.getAll("error");
      return query.getAll("state").length === 1 && errors.length === 1 &&
        errors[0] === "access_denied" && !query.has("code")
        ? "denied"
        : "wrong";
    });
    if (outcome.includes("missing") && !outcome.includes("wrong")) {
      return {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "minimum-refusal-callback",
          "The registered callback for each below-minimum owner selection; a protected review response alone is not a client refusal."
        ),
      };
    }
    return observed(
      "Owner selections below a required stream's minimum",
      outcome.every((answer) => answer === "denied"),
      "Both below-minimum callbacks carried access_denied and issued no code.",
      "A below-minimum selection returned a callback without the required access_denied-only result."
    );
  })),

  perRecordCase(
    ["AS-31a", "AS-31c", "6.16-9", "6.16-10", "6.16-11", "6.16-12"],
    "request-commitments-and-retention-shape",
    async (family) => {
      // Keep the request witness apart from the adapter's input and independently returned evidence.
      const requestTerms = {
        purposeCode: PURPOSE_CODE,
        purposeDescription: PURPOSE_DESCRIPTION,
        retention: structuredClone(RETENTION),
      };
      const detail = selection({
        purpose_code: requestTerms.purposeCode,
        purpose_description: requestTerms.purposeDescription,
        retention: structuredClone(requestTerms.retention),
      });
      const control = await issue(family, detail);
      const { shown } = control.review;
      const requested = "Owner review and issued grant for the current request";
      const purposeOf = (terms: typeof shown) =>
        terms?.purposeCode === requestTerms.purposeCode && terms?.purposeDescription === requestTerms.purposeDescription;
      const retentionOf = (terms: typeof shown) => isDeepStrictEqual(terms?.retention, requestTerms.retention);
      const grantTerms =
        control.grant.purpose_code === requestTerms.purposeCode &&
        control.grant.purpose_description === requestTerms.purposeDescription &&
        isDeepStrictEqual(control.grant.retention, requestTerms.retention);
      // An input the run lacks is Not verified naming it, never a mismatch: only terms that were observed can differ.
      const missing = (absent: string): AssertionOutcome => ({
        outcome: "not-run" as const,
        reason: reason.fixture("reviewed-and-retained-terms", absent),
      });
      const FINAL_REVIEW = "The terms the final owner review shows for the current request";
      const UNREAD_RETENTION = "The retention limit the final owner review shows: its sentence goes on after the duration";
      const retentionUnread = control.review.retentionUnread === true;
      const changed = !grantTerms || (shown !== null && !(purposeOf(shown) && (retentionUnread || retentionOf(shown))));
      // Core 2547 (AS 31): the consent evidence retains the identity and version of the terms the purpose and retention
      // resolved from. The owner's read of the grant's consent record is the product's route for it.
      const retained = await control.review.retained();
      let termsPreserved: AssertionOutcome;
      if (changed) {
        termsPreserved = observed(
          requested,
          false,
          "",
          "Purpose or retention changed between the current request, owner review or grant."
        );
      } else if (shown === null) {
        termsPreserved = missing(FINAL_REVIEW);
      } else if (retentionUnread) {
        termsPreserved = missing(UNREAD_RETENTION);
      } else if (retained === null) {
        termsPreserved = missing("The retained consent evidence for the approved request");
      } else {
        const identity = retained.recipientTerms;
        termsPreserved = observed(
          "Retained consent evidence of the approved request",
          !!identity?.id && !!identity.version && purposeOf(retained) && retentionOf(retained),
          "The retained consent evidence identifies the terms and their version and binds the requested purpose and retention.",
          `The retained consent evidence did not identify the terms and their version, or did not bind the requested purpose and retention (terms ${JSON.stringify(identity ?? null)}).`
        );
      }
      const sourced = judgeRetainedRecipientTerms(
        await control.review.retainedBinding?.(),
        control.review.resolvedRecipientTerms,
        { grantId: text(control.grant.grant_id) ?? "", revision: control.review.revision, requestTerms }
      );
      const { renderedHtml: html } = control.review;
      const envelope = html === undefined ? missing("The rendered final owner review") : envelopeReview(html);
      // Core 1282 puts the purpose and the retention in final owner review; retained evidence is AS-31a's.
      const finalReview = (matches: boolean, success: string, failure: string) =>
        shown === null ? missing(FINAL_REVIEW) : observed("Final owner review", matches, success, failure);
      return {
        byRecord: {
          // The case observes that the retained evidence names terms and a version and binds the requested purpose and
          // retention. Whether that id names the current request's own terms or the recipient's standing terms, and not
          // other terms, no route shows: the target publishes no terms identity before consent. That part is stated.
          "AS-31a": sourced !== "not-run" && termsPreserved.outcome !== "fail"
            ? observed(
                "Independent retained consent readback of this approval",
                sourced === "pass",
                "Retained consent matched the exact observed terms source, id, version, purpose and retention.",
                "Retained consent of this approval did not match the observed terms source, terms or revision."
              )
            : withStatementPart(
            termsPreserved,
            "The AS's account of which terms the retained recipient-terms id and version name (the current request's own terms, or the recipient-authorized standing terms) for the approved request. The case observed that the retained consent evidence names an id and version and binds the requested purpose and retention; this run did not establish that identity from the current request or from independently authorized standing terms."
          ),
          "AS-31c": envelope,
          // The resolved purpose is shown at final review, and the same purpose is in the grant.
          // Core 1411 and 7.2-8: the approval artifact the owner's review returns binds the same purpose. An artifact the
          // target does not return is a missing input, not a mismatch, so only a returned artifact is compared.
          "6.16-9": finalReview(
            purposeOf(shown) &&
              (control.review.artifact === undefined ||
                control.review.artifact === null ||
                (control.review.artifact.purposeCode === requestTerms.purposeCode &&
                  control.review.artifact.purposeDescription === requestTerms.purposeDescription)),
            "The final review and its approval artifact show the requested purpose.",
            "The final review or its approval artifact shows a purpose other than the requested one."
          ),
          "6.16-10": observed(
            requested,
            control.grant.purpose_code === requestTerms.purposeCode &&
              control.grant.purpose_description === requestTerms.purposeDescription,
            "The issued grant carries the requested purpose code and description.",
            "The issued grant carries a purpose other than the requested one."
          ),
          // Retention is specified in this request, so the review must show it.
          "6.16-11": retentionUnread
            ? missing(UNREAD_RETENTION)
            : finalReview(
                retentionOf(shown),
                "The final review shows the requested retention.",
                "The final review omits or changes the requested retention."
              ),
          "6.16-12": observed(
            requested,
            isDeepStrictEqual(control.grant.retention, requestTerms.retention),
            "The issued grant carries the requested retention.",
            "The issued grant omits or changes the requested retention."
          ),
        },
      };
    }
  ),

  defineAuthorizationCase(["7.24-3", "7.24-2", "AS-31b"], "retention-duration-is-whole-days", async (family) => {
    const client = await oauth(family);
    // Non-day periods, mixed periods, and the edges of a positive whole number of days.
    const invalid: readonly unknown[] = ["P1M", "P1Y", "P1W", "PT24H", "P1DT1H", "P0D", "P-1D", "P1.5D", "1D", 7];
    const entryPoints = entryPointsOf(client);
    const sendEach = (details: readonly unknown[]) =>
      Promise.all(entryPoints.map((entry) => sendOn(client, entry, details)));
    const control = await sendEach([selection({ retention: { ...RETENTION, max_duration: "P7D" } })]);
    const sentInvalid = await Promise.all(
      invalid.map((max_duration) => sendEach([selection({ retention: { ...RETENTION, max_duration } })]))
    );
    // The P7D control is the valid form: a server that refuses it too shows no refusal that the invalid form caused.
    // An invalid duration the AS takes in is judged by what it finally issues or refuses after the owner approves it.
    const { decisions, controlResponses, probeResponses } = await decideSentRefusals(family, control, sentInvalid);
    return withExchangeEvidence(
      refusalOutcome(
        decisions,
        invalid.map((_, index) => index),
        "OAuth authorization requests for a P7D control and durations in other forms"
      ),
      await exchangeEvidence(...controlResponses, ...probeResponses.flat())
    );
  }),

  defineAuthorizationCase(["7.15-10"], "owner-ending-disposition-choice", async (family) => {
    const open = requiredObservation(family.narrowing, reason.control("narrowing", "Interactive owner ending review"));
    const old = await issue(family, selection(continuous));
    const grantId = requiredObservation(
      text(old.grant.grant_id),
      reason.fixture("issued-grant-observation", "Issued grant for the owner review")
    );
    const review = requiredObservation(
      await open(grantId),
      reason.fixture("owner-narrowing-review", "Owner review before ending the grant")
    );
    return observed(
      "Owner review before confirmation",
      review.keep.trim().length > 0 && review.delete.trim().length > 0 && review.preselected === null,
      "The owner review offered keep and delete with neither preselected.",
      "The owner review omitted a disposition or preselected one."
    );
  }),

  defineAuthorizationCase(["7.12-1"], "owner-revokes-before-narrower-grant", async (family) => {
    const open = requiredObservation(
      family.narrowing,
      reason.control("narrowing", "Owner withdrawal to narrow a grant")
    );
    const inspect = requiredObservation(family.introspect, reason.control("introspect", "Grant activity observation"));
    const old = await issue(family, selection({ ...continuous, streams: [{ ...plain, fields: ["*"] }] }));
    const id = requiredObservation(
      text(old.grant.grant_id),
      reason.fixture("issued-grant-observation", "Original grant")
    );
    const token = requiredObservation(
      text(old.body.access_token),
      reason.fixture("issued-grant-observation", "Original issued access")
    );
    const review = requiredObservation(
      await open(id),
      reason.fixture("owner-narrowing-review", "Owner withdrawal decision")
    );
    const before = record(await inspect(token)).active;
    await review.finish("keep");
    const after = record(await inspect(token)).active;
    if (before === true && after === true) {
      return observed(
        "Owner withdrawal and original grant activity",
        false,
        "",
        "The old grant was still active after the owner confirmed withdrawal."
      );
    }
    const outcome = await attempt(family, selection(continuous));
    const distinct = outcome.issued && outcome.grant.grant_id !== id;
    const narrower = outcome.issued && isNarrower(old.grant, outcome.grant);
    const evidence = [
      {
        source: "Owner ending action and original grant observation",
        observation: captureBodyShape({ before, after, distinct, narrower }, true),
      },
    ] as const;
    if (before === true && outcome.issued && !(distinct && narrower)) {
      return {
        outcome: "fail",
        detail: "The owner did not revoke the old grant before issuing a distinct narrower one.",
        evidence,
      };
    }
    if (before !== true || after !== false || !distinct || !narrower) {
      return {
        outcome: "inconclusive" as const,
        reason: reason.rerun("An active original grant, its owner ending, and issuance of a distinct narrower grant."),
      };
    }
    return withExchangeEvidence({ outcome: "pass", evidence }, await exchangeEvidence(old.response, outcome.response));
  }),

  ...(
    [
      ["7.12-2", "narrowing-explains-delete", "delete"],
      ["7.12-3", "narrowing-explains-keep", "keep"],
    ] as const
  ).map(([id, suffix, option]) =>
    defineAuthorizationCase([id], suffix, async (family) => {
      const open = requiredObservation(family.narrowing, reason.control("narrowing", "Owner-facing narrowing review"));
      const old = await issue(family, selection(continuous));
      const grantId = requiredObservation(
        text(old.grant.grant_id),
        reason.fixture("issued-grant-observation", "Original grant for the owner choice")
      );
      // The pre-final capture is the input to independent semantic review; do not award a pass from phrases alone.
      const review = requiredObservation(
        await decidingRun(() => open(grantId)),
        reason.fixture("owner-narrowing-review", "Owner review before final confirmation")
      );
      return assessNarrowingDisclosure(family, grantId, review, [option]);
    })
  ),

  defineAuthorizationCase(
    ["AS-46c"],
    "narrowing-by-revoke-and-reissue",
    async (family) => {
      const start = requiredObservation(
        family.narrowing,
        reason.control("narrowing", "Owner narrowing and disposition surface")
      );
      const introspect = requiredObservation(
        family.introspect,
        reason.control("introspect", "Authenticated RS grant observation")
      );
      const old = await issue(family, selection({ ...continuous, streams: [{ ...plain, fields: ["*"] }] }));
      const oldId = requiredObservation(
        text(old.grant.grant_id),
        reason.fixture("issued-grant-observation", "Old grant ID")
      );
      const oldToken = requiredObservation(
        text(old.body.access_token),
        reason.fixture("issued-grant-observation", "Old grant's access token")
      );
      // Capture the pre-final review before any action; independently grade its semantic content below.
      const interfaceReview = requiredObservation(
        await decidingRun(() => start(oldId)),
        reason.fixture("owner-narrowing-review", "Old grant narrowing review")
      );
      const activeBefore = record(await introspect(oldToken)).active;
      requiredObservation(
        activeBefore === true || undefined,
        reason.fixture("active-old-grant", "An active old grant before the owner applied the narrowing.")
      );
      await interfaceReview.finish("keep");
      const reissued = await issue(family, selection(continuous));
      requiredObservation(
        reissued.issued || undefined,
        reason.fixture("issued-narrower-grant", "An observed successful exchange for the reissued grant.")
      );
      const activeAfter = record(await introspect(oldToken)).active;
      const unmetNarrowing = failedChecks({
        [`the old token was active before the owner kept the narrowing (introspection active: ${shownValue(activeBefore)})`]:
          activeBefore === true,
        [`the old token is inactive after the owner kept the narrowing (introspection active: ${shownValue(activeAfter)})`]:
          activeAfter === false,
        [`the reissue answered 200 (it answered ${shownValue(reissued.response?.status)})`]:
          reissued.response?.status === 200,
        "the reissued grant has a new grant_id": reissued.grant.grant_id !== oldId,
        "the reissued grant is narrower than the old grant": isNarrower(old.grant, reissued.grant),
        [`the owner review preselected no disposition (preselected: ${shownValue(interfaceReview.preselected)})`]:
          interfaceReview.preselected === null,
      });
      if (unmetNarrowing.length > 0) {
        return observed(
          "Owner disposition, old grant enforcement and distinct reissued grant",
          false,
          "",
          withUnmet(
            "The owner review preselected a disposition or did not revoke the old grant before issuing a narrower one.",
            unmetNarrowing
          )
        );
      }
      const disclosure = await assessNarrowingDisclosure(family, oldId, interfaceReview, ["keep", "delete"]);
      const exchanges = await exchangeEvidence(old.response, reissued.response);
      // A disclosure left for a statement keeps what the run did observe: the old token was active, the owner's keep ended
      // it, a distinct narrower grant was issued, and no disposition was preselected.
      return disclosure.outcome === "not-run" && "readings" in disclosure
        ? joinWithReadings([
            withExchangeEvidence(
              observed(
                "Owner disposition, old grant enforcement and distinct reissued grant",
                true,
                "The old grant was active, the owner's keep ended it, a distinct narrower grant was issued, and no disposition was preselected.",
                ""
              ),
              exchanges
            ),
            disclosure,
          ])
        : withExchangeEvidence(disclosure, exchanges);
    }
  ),

  // AS-51a is the floor frozen into the issued grant. AS-51b is the same floor on every surface that carries it: the
  // reviewed decision evidence, the client-visible grant and the grant returned through introspection.
  perRecordCase(["AS-51a", "AS-51b", "6.11-12"], "required-fields-in-review-and-results", async (family) => {
    const introspect = requiredObservation(
      family.introspect,
      reason.control("introspect", "Authenticated RS grant observation")
    );
    const issued = await issue(
      family,
      selection({
        streams: [
          {
            ...required,
            fields: [FIXTURE.minimum],
            minimum: { fields: [FIXTURE.minimum] },
          },
        ],
      })
    );
    const token = requiredObservation(
      text(issued.body.access_token),
      reason.fixture("issued-grant-observation", "Grant access token")
    );
    const rs = grantFrom(record(await introspect(token)));
    const evidence = [
      ["final owner review", issued.review.shown],
      ["review artifact", issued.review.artifact],
      ["retained consent evidence", await issued.review.retained()],
    ] as const;
    // A surface whose stream row states no required_fields at all is unread, not wrong: absence stays absence.
    // A review that lists no stream row at all omitted the access section: that is wrong, not unread.
    const matchingRows = (surface: (typeof evidence)[number][1]) =>
      surface?.streams.filter((row) => row.name === FIXTURE.stream) ?? [];
    const states = (surface: (typeof evidence)[number][1]) => {
      const rows = matchingRows(surface);
      return rows.length !== 1 || Array.isArray(rows[0]?.required_fields);
    };
    const carriesFloor = (surface: (typeof evidence)[number][1]) => {
      const rows = matchingRows(surface);
      return rows.length === 1 && isDeepStrictEqual(rows[0]?.required_fields, [FIXTURE.floor]);
    };
    const floorKept = (grant: Detail) => {
      const rows = Array.isArray(grant.streams) ? grant.streams.map(record).filter((row) => row.name === FIXTURE.stream) : [];
      const [row] = rows;
      return rows.length === 1 && row !== undefined && hasFrozenRequiredFloor(row, [FIXTURE.floor]);
    };
    const grantsFrozen = [issued.grant, rs].every(floorKept);
    const unmetFloor = failedChecks({
      [`the client-visible grant's required_fields is exactly the floor (${shownValue(stream(issued.grant).required_fields)})`]:
        floorKept(issued.grant),
      [`the RS-visible grant's required_fields is exactly the floor (${shownValue(stream(rs).required_fields)})`]:
        floorKept(rs),
    });
    const wrongEvidence = evidence.some(([, surface]) => surface !== null && states(surface) && !carriesFloor(surface));
    const absentEvidence = evidence.flatMap(([name, surface]) => (surface === null || !states(surface) ? [name] : []));
    const approved = {
      grantId: text(issued.grant.grant_id) ?? "",
      revision: issued.review.revision,
      stream: FIXTURE.stream,
      requiredFields: [FIXTURE.floor],
    };
    // Core 1194: the AS MUST retain the binding. A read straight after the approval can be served from what the AS still
    // holds in memory, so it does not show a retained binding: it is read a second time after the AS restarted.
    const first = await issued.review.retainedBinding?.();
    const retained = judgeRetainedFloor(first, approved);
    const afterRestart = retained === "pass" ? await issued.review.retainedBindingAfterRestart?.() : undefined;
    const kept = retained === "fail" ? "fail" : retained !== "pass" ? "not-run" : judgeRetainedFloor(afterRestart, approved);
    const sameBinding = isDeepStrictEqual(first?.floor, afterRestart?.floor) && first?.revision === afterRestart?.revision;
    return {
      byRecord: {
        "AS-51a": observed(
          "Client-visible and RS-visible issued grant",
          grantsFrozen,
          "The issued grant carries the schema-required floor, independent of the requested minimum.",
          withUnmet("The issued grant omitted or modified the frozen schema-required floor.", unmetFloor)
        ),
        "AS-51b": floorOnEverySurface(grantsFrozen, wrongEvidence, absentEvidence),
        "6.11-12": retained === "not-run"
          ? { outcome: "not-run", reason: reason.control("review.retainedBinding", "Independent consent readback of the approved revision and exact required field binding.") }
          : kept === "not-run"
            ? { outcome: "not-run", reason: reason.control("review.retainedBindingAfterRestart", "Independent consent readback of the approved revision and exact required field binding, read again after the authorization server restarted.") }
            : observed(
                "Independent retained consent readback of the final approval, read before and after the authorization server restarted",
                kept === "pass" && sameBinding,
                "Consent evidence retained the exact required field binding and approval revision, and the same binding was read back after a restart.",
                retained !== "pass"
                  ? "The same grant's consent evidence omitted or changed the required field binding or approval revision."
                  : "After the authorization server restarted, the same grant's consent evidence omitted or changed the required field binding or approval revision."
              ),
      },
    };
  }),

  {
    ...defineAuthorizationCase(["AS-51c", "7-1400-6"], "empty-required-floor-is-explicit", async (family) => {
      const declare = requiredObservation(
        family.controls?.declareEmptyRequiredFloor,
        reason.control(
          "controls.declareEmptyRequiredFloor",
          "Source declaration control for a stream whose schema requires no field"
        )
      );
      let declared: Awaited<ReturnType<typeof declare>>;
      try {
        declared = await declare();
      } catch (error) {
        const absent = await emptyFloorCannotArise(family);
        if (stopOutcomeOf(error)?.outcome === "not-run" && absent) return { byRecord: absent };
        throw error;
      }
      const { stream: name, field } = declared;
      const issued = await issue(family, selection({ streams: [{ name, fields: [field] }] }));
      const credential = text(issued.body.access_token);
      // Corroboration for the multi-surface duty cannot veto a finding on the independently issued grant.
      const introspected = credential && family.introspect
        ? await Promise.resolve().then(() => family.introspect?.(credential)).catch(() => undefined)
        : undefined;
      const retained = await Promise.resolve().then(() => issued.review.retained()).catch(() => undefined);
      const rowOf = (surface: { readonly streams: readonly object[] } | null | undefined) =>
        surface?.streams.find((row) => record(row).name === name);
      const grantRow = (grant: Detail) =>
        Array.isArray(grant.streams) ? grant.streams.find((row) => record(row).name === name) : undefined;
      // A review-side row that does not expose the field is unobserved. An issued row
      // that omits it is an independently observed failure for the grant-only rule.
      const reviewRows = [rowOf(issued.review.shown), rowOf(issued.review.artifact), rowOf(retained)]
        .map((row) => (row !== undefined && Object.hasOwn(record(row), "required_fields") ? row : undefined));
      return { byRecord: emptyRequiredFloorVerdicts(grantRow(issued.grant), grantRow(grantFrom(record(introspected))), reviewRows) };
    }),
    verdict: "per-record" as const,
  },

  defineAuthorizationCase(["AS-51d"], "frozen-floor-survives-declaration-revision", async (family) => {
    const publish = requiredObservation(
      family.controls?.publishNextDeclaration,
      reason.control("controls.publishNextDeclaration", "Install the next synthetic declaration")
    );
    const introspect = requiredObservation(
      family.introspect,
      reason.control("introspect", "Authenticated RS grant observation")
    );
    const detail = selection({ ...continuous, streams: [{ ...plain, fields: [FIXTURE.minimum] }] });
    // The verdict rests on the exchanges that issue the grant, read it before and after the revision, refresh it, and
    // issue a later grant: each is run inside decidingRun so the report keeps them as the deciding rows.
    const issued = await decidingRun(() => issue(family, detail));
    const token = requiredObservation(
      text(issued.body.access_token),
      reason.fixture("issued-grant-observation", "Grant access token")
    );
    const refresh = requiredObservation(
      text(issued.body.refresh_token),
      reason.fixture("issued-refresh-observation", "Refresh token of a continuous grant")
    );
    const floorOf = (grant: Detail) => stream(grant).required_fields;
    const before = floorOf(issued.grant);
    const introspectedBefore = floorOf(grantFrom(record(await decidingRun(() => introspect(token)))));
    const next = await publish();
    const introspected = floorOf(grantFrom(record(await decidingRun(() => introspect(token)))));
    const introspection = compareFrozenIntrospectionFloor(introspectedBefore, introspected);
    if (introspection === "unobserved") {
      return {
        outcome: "not-run",
        reason: reason.fixture(
          "introspection-required-fields",
          "Not measurable as shipped: introspection carries no required_fields for the approved stream."
        ),
      };
    }
    if (
      !(
        introspection === "same" &&
        isDeepStrictEqual(before, [FIXTURE.floor]) &&
        isDeepStrictEqual(introspectedBefore, [FIXTURE.floor]) &&
        isDeepStrictEqual(introspected, [FIXTURE.floor])
      )
    ) {
      // The introspection already shows the floor moved; a later failed refresh cannot make that unobserved.
      return observed(
        "One grant's required fields before and after a declaration revision, by introspection",
        false,
        "",
        "A later declaration revision changed the required fields frozen into an existing grant."
      );
    }
    const refreshed = await decidingRun(() => issued.client.refresh(refresh));
    requireDecision(refreshed.status === 200, "Successful refresh token exchange");
    const afterRefresh = floorOf(grantFrom(record(await refreshed.json())));
    if (!isDeepStrictEqual(afterRefresh, before)) {
      return observed("One grant's required fields before and after a declaration revision, by introspection and refresh",
        false, "", "A later declaration revision changed the required fields frozen into an existing grant.");
    }
    const later = await decidingRun(() => issue(family, detail));
    const oldRevision = revisionOf(issued.grant);
    const newRevision = revisionOf(later.grant);
    const laterFloor = floorOf(later.grant);
    if (!later.issued || record(later.grant.source).id !== record(issued.grant.source).id ||
      oldRevision === undefined || newRevision === undefined || !Array.isArray(laterFloor) || !laterFloor.includes(next.addedField)) {
      return { outcome: "not-run", reason: reason.fixture("changed-declaration-revision", "Independent issuance from the changed declaration and floor.") };
    }
    if (newRevision === oldRevision || (next.version !== undefined && next.version !== newRevision)) {
      return observed("Declaration revisions across two issued grants", false, "", "A changed declaration did not receive a different bound revision.");
    }
    return observed(
      "One grant's required fields before and after a declaration revision, by introspection and refresh",
      isDeepStrictEqual(afterRefresh, before),
      "The grant's frozen floor stayed unchanged while a new grant froze the revised floor.",
      "A later declaration revision changed the required fields frozen into an existing grant."
    );
  }),

  // Core 6.11-9 (1192): the review is made under one declaration revision, a later revision then requires one more field,
  // and the owner approves the review. The grant must carry the reviewed revision's floor.
  defineAuthorizationCase(["6.11-9"], "required-fields-from-reviewed-declaration-not-later-revision", async (family) => {
    const publish = requiredObservation(
      family.controls?.publishNextDeclaration,
      reason.control("controls.publishNextDeclaration", "Install the next synthetic declaration")
    );
    const detail = selection({ ...continuous, streams: [{ ...plain, fields: [FIXTURE.minimum] }] });
    const staged = await decidingRun(() => stage(family, detail));
    const next = await publish();
    const { code } = await decidingRun(() => staged.finish());
    const redeemed = code ? await decidingRun(() => staged.client.redeem(code)) : undefined;
    const body = record(await redeemed?.json());
    return judgeFloorFromReviewedRevision({
      reviewedFloor: [FIXTURE.floor],
      addedField: next.addedField,
      issuedFloor: redeemed?.status === 200 && text(body.access_token) ? stream(grantFrom(body)).required_fields : undefined,
    });
  }),

  // One transcript, one predicate per record: optional omission (AS-53a), the required-stream refusal (AS-53b) and
  // the public refusal of malformed minimum syntax (AS-53c, AS-30e) against a control accepted before the change.
  perRecordCase(["AS-53a", "AS-53b", "AS-53c", "AS-30e"], "omission-and-required-ineligibility", async (family) => {
    const { armsEvidence, primary, sendEach, sentControl } = await measureIneligibleStreams(family);
    const bad = [
      {},
      { fields: [] },
      { fields: [FIXTURE.minimum, FIXTURE.minimum] },
      { records: 1 },
      { fields: [FIXTURE.outside] },
      { time_range: { since: MINIMUM_RANGE.since } },
    ];
    // The requests the malformed-minimum records rest on: kept whatever the case made before them.
    const sentProbes = await decidingRun(() =>
      Promise.all(bad.map((minimum) => sendEach([selection({ streams: [{ ...required, minimum }] })])))
    );
    // A minimum field outside the request ceiling needs the source declaration to be judged invalid. Core 1222 and 2543
    // item 27: unless the target establishes that its acceptance is public, that check is private owner state, so the
    // request must reach owner review and end like an owner decline, never as a client-visible validation error.
    const outsideCeiling = 4;
    const acceptance = family.declarationAcceptance ?? {
      scope: "owner" as const,
      source: "The target does not establish that its declaration acceptance is public",
    };
    const dependent = new Map<number, DeferralObservation | undefined>([[outsideCeiling, undefined]]);
    if (acceptance.scope === "owner") {
      dependent.set(
        outsideCeiling,
        await decidingRun(() =>
          observeDeferral(
            family,
            sentProbes[outsideCeiling] ?? [],
            sentControl,
            "A minimum field outside the request ceiling",
            undefined,
            { requireNeutralClientRefusal: true }
          )
        )
      );
    }
    const publicProbes = sentProbes.map((row, index) => (acceptance.scope === "owner" && index === outsideCeiling ? [] : row));
    const observedRefusals = await decidingRun(() => decideSentRefusals(family, sentControl, publicProbes));
    const malformed = judgeRefusals(
      observedRefusals.decisions,
      bad.map((_, index) => index),
      "Requests with malformed minimum syntax, after an accepted control",
      acceptance,
      dependent
    );
    return {
      byRecord: {
        "AS-53a": observed(
          `Grant issued while the optional stream names an instance with no eligible instance ${armsEvidence}`,
          primary?.omitted === true,
          "The ineligible optional stream was left out of the issued grant and the required stream kept.",
          primary?.omittedStatus === undefined
            ? "The ineligible optional stream was not left out, or the grant lost the required stream."
            : `The owner's review of the request whose optional stream names ${primary.arm.label} answered HTTP ${primary.omittedStatus} and showed no review; the owner's deny then ended the client's request with callback error ${primary.omittedDenyCallback}. The stream was not left out as unapproved and no grant was issued (Core 1220, 1226).`
        ),
        "AS-53b": observed(
          `Owner decision on a request whose ineligible stream is required ${armsEvidence}`,
          primary?.denied === true,
          "Required ineligibility was refused as access_denied.",
          primary?.deniedStatus === undefined
            ? "A request whose required stream is ineligible was not refused as access_denied."
            : `The owner's review of the request whose required stream names ${primary.arm.label} answered HTTP ${primary.deniedStatus} and showed no review; the owner's deny then ended the client's request with callback error ${primary.deniedDenyCallback}, not access_denied (Core 53, 1220, 1226).`
        ),
        "AS-53c": malformed,
        "AS-30e": malformed,
      },
    };
  }),

  perRecordCase(["7.2-13", "AS-34d"], "earlier-consent-text-retained", async (family) => {
    const issued = await issue(family, selection(), {
      streams: { [FIXTURE.stream]: { fields: [FIXTURE.floor, FIXTURE.minimum] } },
    });
    requireDecision(issued.issued, `A successful exchange for the earlier approval (the approval ${callbackNote(issued.approval, family.client)}${issued.response ? `; the exchange answered HTTP ${issued.response.status}` : ""})`);
    const earlier = requiredObservation(
      issued.review.earlierSteps,
      reason.fixture("earlier-review-and-retained-consent", "Earlier consent display observation")
    );
    // The display values read back through an owner route, else the retained terms' own list.
    const display = await issued.review.retainedDisplay?.();
    const retained = requiredObservation(
      display ? { earlierDeclarationLabels: display, declarationLabel: display.find(({ member }) => member === "display.name") } : await issued.review.retained(),
      reason.fixture("earlier-review-and-retained-consent", "Retained consent evidence for the earlier approval")
    );
    const selected = earlier.filter(({ affectedChoice }) => affectedChoice);
    requiredObservation(
      selected.length > 0,
      reason.fixture(
        "earlier-review-and-retained-consent",
        "An earlier step whose declaration wording affected the owner's choice"
      )
    );
    // The earlier wording is read from the earlier step's own captured page; a step with no capture, or whose page does not
    // carry the wording, has only the adapter's word for what the owner was shown.
    requiredObservation(
      selected.every(({ label, page }) => {
        const text = (label as { text?: unknown } | null)?.text;
        return typeof page === "string" && page.trim() !== "" && typeof text === "string" && page.includes(text);
      }),
      reason.fixture(
        "earlier-review-and-retained-consent",
        "The captured page of each earlier step whose wording affected the choice, showing that wording"
      )
    );
    // One exchange decides both: Core 1411's earlier-step rule (7.2-13) and AS item 34's record of earlier display text (AS-34d).
    const verdict = observed(
      "Earlier choice step, final review and retained approval",
      selected.every(({ label }) =>
        earlierChoiceLabelBound(
          label,
          retained.earlierDeclarationLabels,
          issued.review.shown?.declarationLabel,
          issued.review.artifact?.declarationLabel,
          retained.declarationLabel
        )
      ),
      "Earlier declaration wording that affected the owner's choice remains bound to the approval.",
      "An earlier choice used declaration wording absent from both binding and consent evidence."
    );
    return { byRecord: { "7.2-13": verdict, "AS-34d": verdict } };
  }),
];

/**
 * AS-16a, AS-16b, 7-1381-4. Every request of the flow (staged request, owner review, both token exchanges and the
 * refresh) is the exchange the verdict rests on, so the whole flow runs as a deciding run and its rows stay unmarked.
 */
/** The number of instance handles each stream names, in stream order. */
function instanceCounts(streams: readonly { readonly name?: unknown; readonly instance_ids?: unknown }[] | undefined) {
  return (streams ?? []).map((row) => [row.name, Array.isArray(row.instance_ids) ? row.instance_ids.length : 0]);
}

/**
 * Core 2532, the consent-evidence step: the retained consent evidence of a grant approved before a later declaration
 * records the request-time snapshot and the reviewed digest, and a grant approved after it records another snapshot.
 */
async function retainedSnapshotOutcome(
  family: AuthorizationFamily,
  seen: {
    readonly oldGrantId: string | undefined;
    readonly oldReview: string;
    readonly requestRevision: string | undefined;
    readonly laterGrantId: string | undefined;
    readonly laterReview: string;
    readonly laterRevision: string | undefined;
  }
): Promise<AssertionOutcome> {
  const read = family.declarationSnapshots;
  if (!read) {
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "declaration-snapshots",
        "A read of the declaration snapshot each grant's retained consent evidence recorded, through the target's ordinary routes (Core 2532)"
      ),
    };
  }
  requiredObservation(
    seen.oldGrantId !== undefined && seen.laterGrantId !== undefined,
    reason.fixture("issued-grant-observation", "The grant_id of the old and of the later grant")
  );
  const old = await decidingRun(async () => (await read(seen.oldGrantId ?? "", seen.oldReview)) ?? null);
  const later = await decidingRun(async () => (await read(seen.laterGrantId ?? "", seen.laterReview)) ?? null);
  if (old === null || later === null) {
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "declaration-snapshots",
        "The retained consent evidence of both approved grants, readable through the target's owner routes"
      ),
    };
  }
  const unmet = failedChecks({
    "the old grant's consent evidence records the request-time revision":
      seen.requestRevision !== undefined && old.grant.version === seen.requestRevision,
    "the later grant's consent evidence records a different, later revision":
      seen.laterRevision !== undefined && later.grant.version === seen.laterRevision && seen.laterRevision !== seen.requestRevision,
    [`the old grant's consent evidence records the review the owner approved (it records ${shownValue(old.grant.reviewDigest)}, expected ${shownValue(seen.oldReview)})`]:
      old.grant.reviewDigest === seen.oldReview,
    "the old grant's consent evidence records a snapshot digest other than the later grant's":
      old.grant.digest.length > 0 && old.grant.digest !== later.grant.digest,
  });
  return observed(
    "Retained consent evidence of the grant approved before and of the grant approved after the later declaration",
    unmet.length === 0,
    "The old grant's consent evidence retains the request-time snapshot the owner reviewed.",
    withUnmet("The old grant's consent evidence did not retain the request-time snapshot.", unmet)
  );
}

async function retainedDeclarationThroughIssuance(family: AuthorizationFamily) {
  const client = await oauth(family);
  const detail = selection({ ...continuous, streams: [{ ...plain, fields: ["*"] }] });
  const staged = await client.stage([detail]);
  const publish = requiredObservation(
    family.controls?.publishNextDeclaration,
    reason.control("controls.publishNextDeclaration", "Install the next synthetic declaration")
  );
  // The request is staged and the owner's review of it is open before the later declaration is published: a
  // published declaration reaches owner review at once, so publishing first would make the review of the "old"
  // request show the later revision (a test ordering defect, not a product fault).
  const pending = await staged.open();
  const oldReview = await reviewFrom(family, pending);
  // Read before the publish: the target names the restored revision only until a later one is published.
  const priorRevision = bootRevision(family);
  const next = await publish();
  // Core 2532: the request keeps its one snapshot through consent display, so the owner reading the same pending request
  // again after the later declaration still sees the terms of the first review.
  const laterReview = await reviewFrom(family, pending);
  const result = await oldReview.finish("approve", oldReview.revision);
  const previous = callback(result, family.client)?.get("code");
  const oldToken = previous ? await client.redeem(previous) : undefined;
  const oldBody = record(await oldToken?.json());
  const oldGrant = grantFrom(oldBody);
  const issued = await issue(family, detail);
  const newGrant = issued.grant;
  // A 500 with grant-shaped JSON is not an issued grant: compare grants only after a successful
  // token exchange that handed out usable credentials (RFC 6749 Section 5.1).
  const exchanged = (response: Response | undefined, body: Detail) =>
    response?.status === 200 && !!text(body.access_token);
  requireDecision(
    exchanged(oldToken, oldBody) && text(oldBody.refresh_token),
    "Successful token exchange for the issued grant"
  );
  requireDecision(exchanged(issued.response, issued.body), "Successful token exchange for the later grant");
  const refresh = text(oldBody.refresh_token);
  const refreshResponse = refresh ? await client.refresh(refresh) : undefined;
  const refreshBody = record(await refreshResponse?.json());
  requireDecision(exchanged(refreshResponse, refreshBody), "Successful refresh token exchange");
  const refreshed = grantFrom(refreshBody);
  const currentFields = stream(newGrant).fields;
  const oldRevision = revisionOf(oldGrant);
  const requestRevision = priorRevision ?? oldRevision;
  const retainedRevision = oldRevision !== undefined && oldRevision === requestRevision;
  const newRevision = revisionOf(newGrant);
  const issuedRevision = newRevision !== undefined && (next.version === undefined || newRevision === next.version) && newRevision !== requestRevision;
  const checks = {
    "the old grant names the request-time revision":
      retainedRevision,
    "the later grant names a different, later revision":
      issuedRevision,
    "the old grant does not carry the field the later declaration added": !JSON.stringify(oldGrant).includes(
      next.addedField
    ),
    "the later grant carries the field the later declaration added":
      Array.isArray(currentFields) && currentFields.includes(next.addedField),
    "the grant after refresh equals the old grant": isDeepStrictEqual(oldGrant, refreshed),
    // The grant resolves the request (a sort field, the required floor, handle form), so rows are not equal as a whole.
    // What a later declaration could change is which streams and fields the owner saw, and these must match.
    [`the same pending request read again after the later declaration shows the first review's streams and fields (${streamRowsDifference(
      streamFieldRows(oldReview.shown?.streams),
      streamFieldRows(laterReview.shown?.streams)
    )})`]: isDeepStrictEqual(streamFieldRows(oldReview.shown?.streams), streamFieldRows(laterReview.shown?.streams)),
    // Core 1411: the review lists the resolved instance handles, as many as the grant it ends in names.
    "the pending review lists as many instance handles per stream as the old grant": isDeepStrictEqual(
      instanceCounts(oldReview.shown?.streams),
      instanceCounts(Array.isArray(oldGrant.streams) ? oldGrant.streams.map(record) : undefined)
    ),
    [`the pending review's streams and fields equal the old grant's (${streamRowsDifference(
      streamFieldRows(oldReview.shown?.streams),
      streamFieldRows(Array.isArray(oldGrant.streams) ? oldGrant.streams.map(record) : undefined)
    )})`]: isDeepStrictEqual(
      streamFieldRows(oldReview.shown?.streams),
      streamFieldRows(Array.isArray(oldGrant.streams) ? oldGrant.streams.map(record) : undefined)
    ),
  };
  const unmet = failedChecks(checks);
  const verdict = observed(
    "Owner review page, token-response grants of both revisions, and the grant after refresh",
    unmet.length === 0,
    "A later declaration did not substitute for the request snapshot or widen the old grant.",
    withUnmet("A later declaration changed the pending review, issued grant, or refreshed result.", unmet)
  );
  // Core 2532 ends in consent evidence: the snapshot the old grant's retained consent evidence records is the
  // request-time one the owner reviewed, not the later declaration the next grant was issued under.
  const consentEvidence = await retainedSnapshotOutcome(family, {
    oldGrantId: text(oldGrant.grant_id),
    oldReview: oldReview.revision,
    requestRevision,
    laterGrantId: text(newGrant.grant_id),
    laterReview: issued.review.revision,
    laterRevision: newRevision,
  });
  return {
    byRecord: {
      "AS-16a": joinOutcomes([verdict, consentEvidence]),
      "AS-16b": verdict,
      // The grant names the snapshot it was consented and issued under: the request-time revision for the
      // grant made before the later declaration, and the later revision for the grant made after it.
      "7-1381-4": observed(
        "Source declaration revision in the old and the later grant",
        retainedRevision && issuedRevision,
        "The old grant names the request-time revision and the later grant names the later revision.",
        "A grant named a declaration revision other than the snapshot it was consented and issued under."
      ),
    },
  };
}
