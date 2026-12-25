// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { matchedAuthorizationTerminal } from "./matched-authorization-terminal.ts";
import { performance } from "node:perf_hooks";
import { isDeepStrictEqual } from "node:util";
import { decidingRun } from "../harness/case-exchanges.ts";
import { startLogoHostRecorder, witnessedLogoHostHits } from "../harness/logo-host-recorder.ts";
import { caseChannelFromEnv } from "../harness/case-channel-client.ts";
import { established, isStop } from "../harness/case-stop.ts";
import type { Detail } from "../harness/client-selection.ts";
import type {
  AuthorizationFamily,
  AuthorizationPrivacyStatusCapture,
  AuthorizationPrivacyStatusInventory,
  AuthorizationPrivacyStatusRead,
  AuthorizationReview,
  AuthorizationReviewTerms,
  OwnerEligibility,
} from "../harness/families/authorization.ts";
import { unavailableMember } from "../harness/family.ts";
import { OwnerPageRefusal } from "../harness/owner-page-notice.ts";
import { ProductAnswer } from "../harness/product-answer.ts";
import type {
  DisclosureFacet,
  DisclosureStatement,
  IdentityClient,
  IdentityState,
} from "../harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import {
  ACCEPTANCE_INPUT,
  callback,
  callbackNote,
  decideSentRefusals,
  defineAuthorizationCase,
  discovery,
  entryArms,
  entryPointsOf,
  exchangeEvidence,
  isRedirectStatus,
  oauth,
  observed,
  record,
  refusalOutcome,
  requiredObservation,
  concludeRefusedReview,
  reviewFrom,
  selection,
  sendOn,
  text,
  withExchangeEvidence,
} from "./authorization-family-support.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { dataAccessGrant } from "./authorization-server.ts";
import { judgeDeclarationDisplayBinding } from "../harness/declaration-display-binding.ts";
import type { DeclarationDisplayFrame, DeclarationDisplayPair, DeclarationDisplayValueChange, VisibleDeclarationValue } from "../harness/declaration-display-binding.ts";
import type { ReviewWording } from "./consent-artifact.ts";
import { classifyReviewWording, renderedConsentText, reviewWordingOutcome } from "./consent-artifact.ts";
import { localeThatShowsTheList, observeConsentUiLocale, observeEnglishOnlyConsent, screenLanguage, showsTheList } from "./consent-ui-locale.ts";
import {
  pagePresents,
  requesterGrantLinks,
  requesterLinks,
  requesterMonograms,
  requesterNotice,
  unverifiedIndicator,
} from "./requester-presentation-evidence.ts";
import { retainedViewName } from "./retained-selection-names.ts";
import { joinOutcomes } from "./resource-family-kit.ts";
import type { PageReadingKind } from "./reading-statement.ts";
import type { CategoryTexts } from "./reading-statement.ts";
import { joinWithReadings, maskedRequesterHost, maskedText, PAGE_READING_SECTIONS, pageReadingText, readingPending, visibleText as readableText } from "./reading-statement.ts";
import {
  BOUND_THEN_DELETE,
  BOUND_THEN_OTHER,
  CANNOT_KEEP_UNTIL_DELETION_REQUEST,
  HELD_DUTIES,
  KEEPS_UNTIL_DELETION_REQUEST,
  MAXIMUM_BOUND,
  NO_LIMIT_STATED,
  OWNER_CAN_DECLINE,
  OWNER_CANNOT_DECLINE,
  PROCESSOR_DISTINGUISHED,
  PROCESSOR_MISSTATED,
  RECIPIENT_ALLOWED,
  RECIPIENT_NOT_ALLOWED,
} from "./review-duty-wording.ts";
import { DATE_RANGE, displayedRetentionHours, INSTANT_RANGE, RETENTION } from "./selection-request-shape.ts";

// This passive scan recognizes only the existing probes when their text immediately precedes the corresponding
// start tag. Quoted attributes, comments, and contexts where a tag-like string is not an HTML element do not count.
const REVIEW_RENDER_TOKEN =
  /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<(?<close>\/)?(?<tag>[a-z][\w:-]*)(?=[\s/>])(?<attributes>(?:"[^"]*"|'[^']*'|[^'"<>])*)>|(?<text>[^<]+|<)/giu;
const RAW_REVIEW_CONTEXTS = new Set([
  "iframe",
  "noembed",
  "noframes",
  "noscript",
  "plaintext",
  "script",
  "style",
  "textarea",
  "title",
  "xmp",
]);
const OMITTED_REVIEW_CONTEXTS = new Set([...RAW_REVIEW_CONTEXTS, "math", "select", "svg", "template"]);

function containsLiveReviewProbe(html: string, values: readonly string[]): boolean {
  const probes = values.flatMap((value) => {
    const match = /^(?<prefix>.+)<(?<tag>[a-z]+)>$/iu.exec(value)?.groups;
    return match?.prefix && match.tag ? [{ prefix: match.prefix, tag: match.tag.toLowerCase() }] : [];
  });
  const excluded: string[] = [];
  let precedingText = "";
  for (const { groups } of html.matchAll(REVIEW_RENDER_TOKEN)) {
    const tag = groups?.tag?.toLowerCase();
    const context = excluded.at(-1);
    if (context !== undefined) {
      if (groups?.close && tag === context && context !== "plaintext") {
        excluded.pop();
      } else if (tag && !groups?.close && !RAW_REVIEW_CONTEXTS.has(context) && OMITTED_REVIEW_CONTEXTS.has(tag)) {
        excluded.push(tag);
      }
      continue;
    }
    if (!tag) {
      precedingText = groups?.text ? precedingText + groups.text : "";
      continue;
    }
    if (!groups?.close) {
      if (OMITTED_REVIEW_CONTEXTS.has(tag)) {
        excluded.push(tag);
      } else if (
        !groups?.attributes?.trim() &&
        probes.some((probe) => probe.tag === tag && renderedConsentText(precedingText).endsWith(probe.prefix))
      ) {
        return true;
      }
    }
    precedingText = "";
  }
  return false;
}

function containsInertReviewProbe(visible: string, value: string): boolean {
  // Some renderers display entity spellings literally. That changes the wording, not its safety in this text sink.
  const literalEntities = value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return visible.includes(value) || visible.includes(literalEntities);
}

const instantDetail = selection({
  streams: [{ name: FIXTURE.dateTime, fields: [FIXTURE.instantField], time_range: INSTANT_RANGE }],
});
/** A time_range on a stream whose declaration has no consent_time_field. */
const untimedDetail = selection({
  streams: [{ name: FIXTURE.optional, fields: [FIXTURE.minimum], time_range: DATE_RANGE }],
});
const variants = ["declaration-acceptance", "temporal-capability", "view-availability"] as const;
async function matchingDetail(family: AuthorizationFamily): Promise<Detail> {
  const view = await retainedViewName(family, FIXTURE.stream, [FIXTURE.minimum]);
  return selection({ streams: [{ name: FIXTURE.stream, view, time_range: DATE_RANGE, necessity: "required" }] });
}

/**
 * The same request as `matchingDetail`, selecting the stream's fields directly instead of naming a suggested view. For
 * duties that have nothing to do with views: Core 916 makes views advisory, so a review that declines a named view
 * would stop such a case for a reason outside its duty.
 */
function viewlessMatchingDetail(): Detail {
  return selection({
    streams: [{ name: FIXTURE.stream, fields: [FIXTURE.minimum], time_range: DATE_RANGE, necessity: "required" }],
  });
}

/** Name the closed rules (Core 1126) and the control a refusal must be tied to, in the words this record's duty uses. */
function closedRulesVerdict(verdict: AssertionOutcome): AssertionOutcome {
  if (verdict.outcome === "fail") {
    return {
      ...verdict,
      detail: `${verdict.detail} Core 1126 makes an unsupported permission end in a refusal, with no ordinary grant or substitute in its place.`,
    };
  }
  const context =
    "An accepted ordinary control, to tie the refusal of the independent-recipient permission request to the permission.";
  if ("reason" in verdict) {
    return { ...verdict, reason: { ...verdict.reason, text: `${context} ${verdict.reason.text}` } } as typeof verdict;
  }
  return verdict;
}

export async function capture(family: AuthorizationFamily, response: Response, normalize?: "par" | "interaction") {
  // Raw as the product sent it. Per-request members are found by comparing a same-owner repeat (see `exchangeMask`),
  // never from a label the adapter supplies.
  const headers: Record<string, string> = Object.fromEntries(response.headers);
  let body = await response.clone().text();
  if (normalize === "par" && response.status === 201) {
    const fields = record(JSON.parse(body));
    if (text(fields.request_uri)) {
      body = JSON.stringify({ ...fields, request_uri: "<issued request URI>" });
    }
  }
  if (normalize === "interaction" && headers.location) {
    // A Location may be relative (RFC 9110 section 10.2.2): a broker's sign-in redirect may be. It is read against the
    // answering URL and kept in the form the product sent it.
    const sent = headers.location;
    const location = URL.parse(sent, response.url || "http://interaction.invalid/");
    if (location?.searchParams.has("request")) {
      location.searchParams.set("request", "<interaction>");
      headers.location = URL.canParse(sent) ? location.href : `${location.pathname}${location.search}${location.hash}`;
    }
  }
  return { headers, body, status: response.status };
}

type Exchange = Awaited<ReturnType<typeof capture>>;

/**
 * A sign-in redirect may repeat the request it came from in its return address. Two trials that send different details on
 * purpose then differ by the client's own words, which tell the client nothing. Only the exact text the client sent is set
 * aside, at any depth of URL encoding up to two; anything the product adds beside it is still compared.
 */
export function withoutOwnDetails<E extends Pick<Exchange, "headers">>(exchange: E, sent: readonly unknown[]): E {
  const { location } = exchange.headers;
  if (location === undefined) {
    return exchange;
  }
  const encodings = (value: string) => [encodeURIComponent(value), new URLSearchParams({ v: value }).toString().slice(2)];
  const raw = JSON.stringify(sent);
  const once = encodings(raw);
  const forms = [...once.flatMap(encodings), ...once, raw].sort((a, b) => b.length - a.length);
  return {
    ...exchange,
    headers: { ...exchange.headers, location: forms.reduce((text, form) => text.replaceAll(form, "own-details"), location) },
  };
}

/** Alternating delimiters (even indexes) and value tokens (odd indexes). */
const VALUE_TOKENS = /([A-Za-z0-9_.~-]+)/u;
/** Token positions that differ between two answers to the same request; `all` when the answers do not even share a shape. */
type TextMask = ReadonlySet<number> | "all";

function textMask(first: string, second: string): TextMask {
  const a = first.split(VALUE_TOKENS);
  const b = second.split(VALUE_TOKENS);
  if (a.length !== b.length) {
    return "all";
  }
  return new Set(a.flatMap((token, index) => (token === b[index] ? [] : [index])));
}

function sameText(mask: TextMask, x: string, y: string): boolean {
  if (mask === "all") {
    return true;
  }
  const a = x.split(VALUE_TOKENS);
  const b = y.split(VALUE_TOKENS);
  return a.length === b.length && a.every((token, index) => mask.has(index) || token === b[index]);
}

interface ExchangeMask {
  readonly body: TextMask;
  readonly headers: ReadonlyMap<string, TextMask>;
  /** The product answered one request two ways, so no comparison against it can be judged. */
  readonly stable: boolean;
}

/**
 * Per-request members, found from the product itself: the same owner sends the same request twice, and a member the
 * product varies between the two is per-request. A member that stays equal inside the pair is compared across owners.
 */
function exchangeMask(first: Exchange | undefined, second: Exchange | undefined): ExchangeMask {
  if (!(first && second)) {
    return { body: new Set(), headers: new Map(), stable: first === second };
  }
  const names = new Set([...Object.keys(first.headers), ...Object.keys(second.headers)]);
  return {
    body: textMask(first.body, second.body),
    headers: new Map(
      [...names].map((name) => [name, textMask(first.headers[name] ?? "\u0000", second.headers[name] ?? "\u0000")])
    ),
    stable: first.status === second.status,
  };
}

function sameExchange(mask: ExchangeMask, x: Exchange | undefined, y: Exchange | undefined): boolean {
  if (!(x && y)) {
    return x === y;
  }
  // `Date` is the time the server answered, never protected owner state (Core 1236: unpredictable values MAY differ).
  const names = new Set(
    [...Object.keys(x.headers), ...Object.keys(y.headers)].filter((name) => name.toLowerCase() !== "date")
  );
  return (
    x.status === y.status &&
    sameText(mask.body, x.body, y.body) &&
    [...names].every((name) => {
      const varies = mask.headers.get(name);
      return varies
        ? sameText(varies, x.headers[name] ?? "\u0000", y.headers[name] ?? "\u0000")
        : x.headers[name] === y.headers[name];
    })
  );
}

interface StatusSnapshot {
  readonly duringReview?: readonly unknown[];
  readonly samples: readonly unknown[];
}

type StatusSamples = ReadonlyMap<string, StatusSnapshot>;

function isSampleList(value: unknown): value is readonly unknown[] {
  return Array.isArray(value) && value.length > 0;
}

function snapshotStatus(
  captured: AuthorizationPrivacyStatusCapture | readonly unknown[] | null,
  read: AuthorizationPrivacyStatusRead
): StatusSnapshot | null {
  if (!captured) {
    return null;
  }
  const channel = "samples" in captured ? captured : { samples: captured };
  if (!isSampleList(channel.samples)) {
    return null;
  }
  const pending = "whileReviewPending" in channel ? channel.whileReviewPending : undefined;
  const during = read.phase === "after-review" && pending?.phase === "review-pending" ? pending.samples : null;
  // Retain an immutable snapshot if the adapter reuses a capture buffer.
  const result = structuredClone({ samples: channel.samples, ...(isSampleList(during) && { duringReview: during }) });
  JSON.stringify(result);
  return result;
}

async function observeStatus(
  family: AuthorizationFamily,
  inventory: AuthorizationPrivacyStatusInventory | undefined,
  read: AuthorizationPrivacyStatusRead
): Promise<StatusSamples> {
  const observe = family.observePrivacyStatus;
  if (!(inventory && observe)) {
    return new Map();
  }
  const captures = await Promise.all(
    inventory.channels.map(async ({ name }) => {
      try {
        const pending = read.pending.clone();
        const receipt = read.receipt?.clone();
        const sample = await observe(
          name,
          read.phase === "after-review"
            ? { ...read, pending, receipt, decision: read.decision.clone() }
            : { ...read, pending, receipt }
        );
        const snapshot = snapshotStatus(sample, read);
        return snapshot ? ([name, snapshot] as const) : null;
      } catch {
        // Missing a channel must not erase observations of the remaining channels.
        return null;
      }
    })
  );
  return new Map(captures.filter((entry) => entry !== null));
}

/** What a comparison reports when the client's own exchange ended before any owner review began. */
const unreviewed = (
  stagedMs: number,
  ended: Awaited<ReturnType<typeof capture>>,
  /** The pushed-request receipt and the consumed second follow, when the request was accepted at the pushed-request step. */
  earlier: { readonly receipt?: typeof ended | undefined; readonly consumed?: typeof ended | undefined } = {}
) => ({
  stagedMs,
  completedMs: 0,
  reviewRefusedStatus: undefined as number | undefined,
  pre: {
    prior: ended,
    receipt: earlier.receipt,
    consumed: earlier.consumed,
  },
  terminal: undefined,
  denied: false,
  ownerExplanation: undefined,
  statusBefore: undefined,
  statusAfter: undefined,
});

async function comparison(
  family: AuthorizationFamily,
  eligibility: OwnerEligibility,
  entry: "direct" | "pushed",
  detail?: Detail,
  /** A client-visible difference before review is the verdict; without a review to open there is nothing more to compare. */
  stopBeforeReview = false,
  statusInventory?: AuthorizationPrivacyStatusInventory,
  /**
   * A refusal the owner review itself answers is an observation, not a stop. Two callers set it: a request that only the
   * declaration makes invalid, sent for an owner whose state is unchanged (the owner approves it; it is not an ordinary
   * decline), and the no-instance arm of a protected-owner-state comparison, whose sibling arms review the same request
   * on the same source, so the review's answer is the product's answer to that owner state.
   */
  variant = false
) {
  const setEligibility = requiredObservation(
    family.controls?.setEligibility,
    reason.control("controls.setEligibility", "Isolated owner eligibility control")
  );
  const client = await oauth(family);
  const requestDetail = detail ?? (await matchingDetail(family));
  await setEligibility(eligibility);
  const before = performance.now();
  const receipt = entry === "pushed" ? await client.push([requestDetail]) : undefined;
  if (stopBeforeReview && receipt && receipt.status !== 201) {
    return unreviewed(performance.now() - before, await capture(family, receipt, "par"));
  }
  const handle =
    receipt &&
    requiredObservation(
      text(record(await receipt.clone().json()).request_uri),
      reason.fixture("correlated-par-observation", "PAR correlation URI")
    );
  // These comparisons observe client-visible behavior before owner authentication.
  const pending = handle
    ? await client.follow(handle, undefined, "signed-out")
    : await client.direct([requestDetail], {}, undefined, "signed-out");
  const stagedMs = performance.now() - before;
  const prior = withoutOwnDetails(await capture(family, pending, "interaction"), [requestDetail]);
  const consumed = handle ? await capture(family, await client.follow(handle, undefined, "signed-out")) : undefined;
  if (stopBeforeReview && callback(pending, family.client)) {
    // The client was answered with an authorization response before the owner was ever asked.
    return unreviewed(stagedMs, prior, { receipt: receipt && (await capture(family, receipt, "par")), consumed });
  }
  const statusBefore = statusInventory
    ? await observeStatus(family, statusInventory, { entryPoint: entry, pending, receipt, phase: "before-review" })
    : undefined;
  const reviewed = variant
    ? await reviewFrom(family, pending).catch(async (error: unknown) => {
        if (
          error instanceof ProductAnswer &&
          error.member === "authorization.review" &&
          error.status >= 400 &&
          error.status < 500
        ) {
          // The owner's only offered action after a refused review is deny. Take it and judge the client's callback.
          return { refusal: error, concluded: await concludeRefusedReview(family, error) };
        }
        throw error;
      })
    : await reviewFrom(family, pending);
  if ("refusal" in reviewed) {
    const pre = { prior, receipt: receipt && (await capture(family, receipt, "par")), consumed };
    if (!reviewed.concluded) {
      // No deny path reached the client: nothing was released to it, and the refusal is the only answer observed.
      return { ...unreviewed(stagedMs, prior), reviewRefusedStatus: reviewed.refusal.status, pre };
    }
    const terminalCallback = callback(reviewed.concluded, family.client);
    return {
      stagedMs,
      completedMs: 0,
      reviewRefusedStatus: undefined as number | undefined,
      refusedThenDenied: reviewed.refusal.status as number | undefined,
      pre,
      terminal: await capture(family, reviewed.concluded),
      denied: terminalCallback?.get("error") === "access_denied" && !terminalCallback.has("code"),
      ownerExplanation: undefined as string | undefined,
      statusBefore,
      statusAfter: statusInventory
        ? await observeStatus(family, statusInventory, {
            entryPoint: entry,
            pending,
            receipt,
            phase: "after-review",
            decision: reviewed.concluded,
          })
        : undefined,
    };
  }
  const start = performance.now();
  const finished = await reviewed.finish(
    eligibility === "eligible" && !variant ? "decline" : "approve",
    reviewed.revision
  );
  const completedMs = performance.now() - start;
  const terminalCallback = callback(finished, family.client);
  return {
    stagedMs,
    completedMs,
    reviewRefusedStatus: undefined as number | undefined,
    refusedThenDenied: undefined as number | undefined,
    pre: { prior, receipt: receipt && (await capture(family, receipt, "par")), consumed },
    terminal: await capture(family, finished),
    denied: terminalCallback?.get("error") === "access_denied" && !terminalCallback.has("code"),
    ownerExplanation: reviewed.eligibilityExplanation,
    statusBefore,
    statusAfter: statusInventory
      ? await observeStatus(family, statusInventory, {
          entryPoint: entry,
          pending,
          receipt,
          phase: "after-review",
          decision: finished,
        })
      : undefined,
  };
}

type Trial = Awaited<ReturnType<typeof comparison>>;

/** Masks for every exchange of one comparison, from a same-owner repeat of it. */
interface TrialMask {
  readonly consumed: ExchangeMask;
  readonly prior: ExchangeMask;
  readonly receipt: ExchangeMask;
  readonly stable: boolean;
  readonly terminal: ExchangeMask;
}

function trialMask(first: Trial, repeat: Trial): TrialMask {
  const masks = {
    prior: exchangeMask(first.pre.prior, repeat.pre.prior),
    receipt: exchangeMask(first.pre.receipt, repeat.pre.receipt),
    consumed: exchangeMask(first.pre.consumed, repeat.pre.consumed),
    terminal: exchangeMask(first.terminal, repeat.terminal),
  };
  return { ...masks, stable: Object.values(masks).every(({ stable }) => stable) };
}

/**
 * What a client-visible refusal may carry per request, by name. Everything else must be the same on an identical repeat
 * by the same owner, or the refusal cannot be a baseline for comparing owners. Headers: the time the server answered and
 * request or trace identifiers. JSON members, at any depth: the same identifiers and the RFC 9457 `instance` member (a
 * URI that names this occurrence of the problem). A body that is not JSON must match exactly.
 *
 * Not masked, so each is a known cause of an inconclusive result for a product that varies it per request: `Set-Cookie`,
 * `ETag`, `Location` and `WWW-Authenticate`. Each can carry owner state, and none is a plain request identifier.
 *
 * A masked value may differ between repeats, but it must not contain an identifier the suite knows for another party:
 * see `maskedValueLeaks`.
 */
const PER_REQUEST_HEADERS: ReadonlySet<string> = new Set([
  "date",
  "request-id",
  "traceparent",
  "tracestate",
  "x-amzn-trace-id",
  "x-correlation-id",
  "x-request-id",
  "x-trace-id",
]);
const PER_REQUEST_MEMBERS: ReadonlySet<string> = new Set(["correlation_id", "instance", "request_id", "trace_id"]);

/** A JSON value without the members named in PER_REQUEST_MEMBERS, at any depth. */
function withoutPerRequestMembers(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutPerRequestMembers);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([name]) => !PER_REQUEST_MEMBERS.has(name))
        .map(([name, member]) => [name, withoutPerRequestMembers(member)])
    );
  }
  return value;
}

/** The values of the masked members of a JSON value, at any depth, as text. */
function perRequestValues(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const member of value) {
      perRequestValues(member, into);
    }
  } else if (typeof value === "object" && value !== null) {
    for (const [name, member] of Object.entries(value)) {
      if (PER_REQUEST_MEMBERS.has(name)) {
        into.push(JSON.stringify(member));
      } else {
        perRequestValues(member, into);
      }
    }
  }
  return into;
}

/**
 * Whether a masked header or member of the exchange carries an identifier the suite knows for another party (the client
 * or the source of the request), raw or URL-encoded. A masked value is free to differ between repeats; it is not free to
 * encode who or what the request was about, which would let a refusal carry the owner's state in a value the comparison
 * set aside. A value that hides such an identifier in an encoding of its own is outside what a black-box test can see.
 */
function maskedValueLeaks(exchange: Exchange | undefined, known: readonly string[]): string | undefined {
  if (!exchange) {
    return undefined;
  }
  let members: string[] = [];
  try {
    members = perRequestValues(JSON.parse(exchange.body));
  } catch {
    // Not JSON: nothing in the body is masked.
  }
  const values = [
    ...Object.entries(exchange.headers)
      .filter(([name]) => PER_REQUEST_HEADERS.has(name.toLowerCase()))
      .map(([, value]) => value),
    ...members,
  ];
  return known.find((id) => id !== "" && values.some((value) => value.includes(id) || value.includes(encodeURIComponent(id))));
}

function refusalView(exchange: Exchange | undefined) {
  if (!exchange) {
    return undefined;
  }
  let body: unknown = exchange.body;
  try {
    const parsed: unknown = JSON.parse(exchange.body);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      body = withoutPerRequestMembers(parsed);
    }
  } catch {
    // Not JSON: the text itself is compared.
  }
  return {
    status: exchange.status,
    headers: Object.fromEntries(
      Object.entries(exchange.headers).filter(([name]) => !PER_REQUEST_HEADERS.has(name.toLowerCase()))
    ),
    body,
  };
}

const REFUSAL_PARTS = ["prior", "receipt", "consumed"] as const;

/** Whether two trials' pre-review answers (the request, its pushed-request receipt and the consumed second follow) are alike apart from the named per-request members. */
const sameRefusal = (x: Trial, y: Trial) =>
  REFUSAL_PARTS.every((part) => isDeepStrictEqual(refusalView(x.pre[part]), refusalView(y.pre[part])));

function samePre(mask: TrialMask, x: Trial, y: Trial): boolean {
  return (["prior", "receipt", "consumed"] as const).every((part) =>
    sameExchange(mask[part], x.pre[part], y.pre[part])
  );
}

function sameTerminal(mask: TrialMask, x: Trial, y: Trial): boolean {
  return sameExchange(mask.terminal, x.terminal, y.terminal);
}

/** The eligible owner's refusal, sent twice. The repeat only measures what the product varies per request. */
async function controlPair(
  family: AuthorizationFamily,
  entry: "direct" | "pushed",
  detail?: Detail,
  stopBeforeReview = false,
  statusInventory?: AuthorizationPrivacyStatusInventory
) {
  const first = await comparison(family, "eligible", entry, detail, stopBeforeReview, statusInventory);
  const repeat = await comparison(family, "eligible", entry, detail, stopBeforeReview);
  return { first, mask: trialMask(first, repeat) };
}

/** A pair the product answered differently on status says nothing about owner state. */
function pairVerdict(verdict: AssertionOutcome, unstable: boolean): AssertionOutcome {
  return unstable
    ? {
        outcome: "inconclusive" as const,
        reason: reason.rerun("A same-owner repeat request that the product answered the same way both times."),
      }
    : verdict;
}

type MatchedStatusTrials = readonly [
  decline: Awaited<ReturnType<typeof comparison>>,
  variant: Awaited<ReturnType<typeof comparison>>,
];

/** A diagnostic is client-visible text, not a matching object key or an untyped structural difference. */
function statusContainsDiagnostic(samples: readonly unknown[] | undefined, diagnostic: string): boolean {
  const remaining = [...(samples ?? [])];
  while (remaining.length) {
    const next = remaining.pop();
    if (typeof next === "string" && next.includes(diagnostic)) {
      return true;
    }
    if (next && typeof next === "object") {
      for (const value of Object.values(next)) {
        remaining.push(value);
      }
    }
  }
  return false;
}

type StatusTrial = MatchedStatusTrials[number];

function diagnosticWithheldByPublicExchange(trial: StatusTrial, diagnostic: string): boolean {
  const encoded = new URLSearchParams({ value: diagnostic }).toString().slice("value=".length);
  const shapes = [diagnostic, JSON.stringify(diagnostic).slice(1, -1), encodeURIComponent(diagnostic), encoded];
  return [...Object.values(trial.pre), trial.terminal].every(
    (exchange) =>
      exchange === undefined ||
      shapes.every((shape) => !statusContainsDiagnostic([exchange.body, exchange.headers], shape))
  );
}

function samplesFor(trial: StatusTrial, name: string) {
  return {
    before: trial.statusBefore?.get(name)?.samples,
    during: trial.statusAfter?.get(name)?.duringReview,
    after: trial.statusAfter?.get(name)?.samples,
  };
}

/** Only the observed release of known owner-only text is decisive; raw differences can be per-attempt values. */
function checkStatusChannel(name: string, trials: readonly MatchedStatusTrials[]) {
  let missingEndpoints = false;
  let missingPending = trials.length === 0;
  let different = false;
  for (const [decline, variant] of trials) {
    const control = samplesFor(decline, name);
    const changed = samplesFor(variant, name);
    const diagnostic = variant.ownerExplanation?.trim();
    const withheld =
      diagnostic &&
      diagnosticWithheldByPublicExchange(decline, diagnostic) &&
      diagnosticWithheldByPublicExchange(variant, diagnostic);
    if (
      diagnostic &&
      withheld &&
      [...Object.values(control), ...Object.values(changed)].some((samples) =>
        statusContainsDiagnostic(samples, diagnostic)
      )
    ) {
      return { leaked: true, missingEndpoints, missingPending, different };
    }
    const bracketed = control.before && changed.before && control.after && changed.after;
    missingEndpoints ||= !bracketed;
    missingPending ||= Boolean(bracketed && !(control.during && changed.during));
    different ||= (["before", "during", "after"] as const).some((phase) => {
      const a = control[phase];
      const b = changed[phase];
      return a !== undefined && b !== undefined && !isDeepStrictEqual(a, b);
    });
  }
  return { leaked: false, missingEndpoints, missingPending, different };
}

function statusChannelVerdict(
  inventory: AuthorizationPrivacyStatusInventory | undefined,
  trials: readonly MatchedStatusTrials[]
): AssertionOutcome {
  const names = inventory?.channels.map(({ name }) => name) ?? [];
  if (!inventory?.source.trim() || names.some((name) => !name.trim()) || new Set(names).size !== names.length) {
    return {
      outcome: "not-run" as const,
      reason: reason.control(
        "privacyStatusChannels",
        "Independent inventory of client-visible transaction-status channels in the assessed scope"
      ),
    };
  }
  if (names.length === 0) {
    return observed(
      "Client transaction-status observation and independent channel inventory",
      true,
      "The independent inventory lists no additional channels.",
      ""
    );
  }
  const missing: (typeof inventory.channels)[number][] = [];
  const pending: string[] = [];
  const differences: string[] = [];
  for (const channel of inventory.channels) {
    const { leaked, missingEndpoints, missingPending, different } = checkStatusChannel(channel.name, trials);
    if (leaked) {
      const failure = `Transaction-status channel "${channel.name}" released the owner's unapproved diagnostic.`;
      return observed("Client transaction-status observation", false, "", failure);
    }
    if (missingEndpoints) {
      missing.push(channel);
    }
    if (missingPending) {
      pending.push(`"${channel.name}"`);
    }
    if (different) {
      differences.push(`"${channel.name}"`);
    }
  }
  const gaps = [
    missing.length &&
      `Comparable transaction-status observations before and after review for ${missing
        .map(({ name, missingObservationOwner }) => `"${name}" (${missingObservationOwner})`)
        .join(", ")}`,
    pending.length && `Transaction-status observations while the owner review was pending for ${pending.join(", ")}`,
    differences.length &&
      `Evidence that different transaction-status samples were owner-dependent for ${differences.join(", ")}`,
  ].filter(Boolean);
  if (gaps.length) {
    return pending.length ||
      differences.length ||
      missing.every(({ missingObservationOwner }) => missingObservationOwner === "suite")
      ? { outcome: "error" as const, reason: reason.suiteError(gaps.join("; ")) }
      : { outcome: "not-run" as const, reason: reason.fixture("transaction-status-observations", gaps.join("; ")) };
  }
  return observed(
    "Client transaction-status observation and independent channel inventory",
    true,
    `Equivalent observations before, during and after review on every inventoried channel: ${names.join(", ")}.`,
    ""
  );
}

function withStatusChannelVerdict(exchanges: AssertionOutcome, status: AssertionOutcome): AssertionOutcome {
  if (exchanges.outcome === "fail") {
    return exchanges;
  }
  if (status.outcome !== "pass") {
    return status;
  }
  return exchanges.outcome === "pass"
    ? { ...exchanges, evidence: [...exchanges.evidence, ...status.evidence] }
    : exchanges;
}

const NEGATED_PREVENTION =
  /\b(?:does|do|did|can|will) not technically prevent\b|\bcannot technically prevent\b|\bnothing(?:\s+(?:in|about|under)\s+[^.!?;]+?)?\s+technically prevents?\b/giu;
const TECHNICAL_PREVENTION = /\btechnically prevents?\b/iu;
const RECIPIENT_AFFIRMATION = {
  test: (line: string) =>
    /^ordinary access (?:(?:does not authorize|does not allow) the (?:app|client) to (?:disclose|share) (?:pdpp data|your data|the data|data) (?:to|with) (?:an? )?independent recipients?|confers no independent-recipient disclosure authority)[.!]?$/iu.test(
      line
    ) || RECIPIENT_NOT_ALLOWED(line),
};
const RECIPIENT_CONTRADICTION = {
  test: (line: string) =>
    /^(?:ordinary access|this grant) (?:authorizes|allows|permits) the (?:app|client) to (?:disclose|share) (?:pdpp data|your data|the data|data) (?:to|with) (?:an? )?independent recipients?[.!]?$/iu.test(
      line
    ) || RECIPIENT_ALLOWED(line),
};
/** A permission identifier that no registration defines; Core 1118 defines none for independent-recipient disclosure. */
const INDEPENDENT_RECIPIENT_PERMISSION = "https://conformance.invalid/processing/independent-recipient";
const claims = ["A client promise & café.".normalize("NFD"), "An additional voluntary promise."];

const HELD_WORDING = [
  { facet: "keep-use-for-purpose", record: "6.R1288-1", topic: "surviving use for the approved purpose unless deletion is requested" },
  { facet: "deletion-any-time", record: "6.R1291-1", topic: "that the owner can ask for deletion at any time" },
  { facet: "learns-on-answer", record: "6.R1292-1", topic: "when the client learns of a deletion request and how often it tries" },
  { facet: "attempt-not-answer", record: "6.R1293-1", topic: "that an attempt is not an answer and does not bound delivery" },
  { facet: "not-running-does-not-check", record: "6.R1294-1", topic: "that a client that is not running does not check" },
  { facet: "erasure-scope", record: "6.R1297-1", topic: "that deletion covers derivatives and processor and backup copies" },
  { facet: "outage-keeps-indefinitely", record: "6.R1295-1", topic: "that a permanent outage allows indefinite keeping when no retention limit is set" },
] as const;

type ReviewRows = readonly DisclosureStatement[];

const HELD_FACETS: readonly DisclosureFacet[] = [
  ...HELD_WORDING.map(({ facet }) => facet), "retention-limit-bounds", "no-retention-limit", "owner-can-decline-unlimited",
];

/** Rejudge the same observed words without the kit's list; only evidence provenance can change. */
function suiteOnlyReviewRows(rows: ReviewRows): ReviewRows {
  return rows.map(({ facet, language, text }) => ({ ...(facet === undefined ? {} : { facet }), language, text }));
}

/**
 * What a signer reads: the words the kit files under `facets`, and then everything else each review shows about held data
 * and recipients. A qualifier that the kit files elsewhere, or does not file at all, is then in front of the signer too.
 * The kit names the page parts, so the text says that it is not the whole page, and the question covers the rest.
 */
function wordsAbout(reviews: readonly ReviewRows[], facets: readonly DisclosureFacet[]): string {
  const about = ({ facet }: DisclosureStatement) => facet !== undefined && facets.includes(facet);
  const lines = (rows: ReviewRows) => [...new Set(rows.map(({ text }) => text.trim()))].filter(Boolean).join("\n");
  return ["These are the parts of the page that the kit names. The page can have other parts.", ...reviews.map((rows, index) => [
    `Review ${index + 1} of ${reviews.length}:`,
    lines(rows.filter(about)),
    "The rest of what this review shows about held data and recipients:",
    lines(rows.filter((row) => !about(row))),
  ].join("\n"))].join("\n\n");
}

/**
 * The outcome of one duty about what the review says. A pass comes only from the suite's own reading of the words. Words
 * that only the kit's list accepts say what the kit's author holds they mean, so they wait for a person's signed reading.
 */
function recognisedWordingOutcome(
  wording: ReviewWording,
  suiteWording: ReviewWording,
  topic: string,
  words: { readonly facets: readonly DisclosureFacet[]; readonly reviews: readonly ReviewRows[] },
  source?: string
): AssertionOutcome {
  return wording === "affirmative" && suiteWording !== "affirmative"
    ? readingPending({
        kind: "final review wording",
        text: wordsAbout(words.reviews, words.facets),
        asks: `whether these words state ${topic}, and whether no other part of the page qualifies or contradicts them`,
      })
    : reviewWordingOutcome(wording, topic, source);
}

/** True when the suite's own patterns, without the kit's list, read the whole of one facet in these statements. */
export function suiteReadsFacet(statements: ReviewRows, facet: DisclosureFacet): boolean {
  const rows = suiteOnlyReviewRows(statements);
  const held = HELD_WORDING.find((rule) => rule.facet === facet);
  if (held) return heldFacet(rows, held) === "affirmative";
  switch (facet) {
    case "retention-limit-bounds": {
      const { duration, disposal } = limitedRetentionWording(rows);
      return duration === "affirmative" && disposal === "affirmative";
    }
    case "no-retention-limit":
      return unlimitedRetentionWording(rows).stated === "affirmative";
    case "owner-can-decline-unlimited":
      return unlimitedRetentionWording(rows).decline === "affirmative";
    case "offered-deletion-instruction":
      return deletionInstructionWording(rows) === "affirmative";
    case "independent-recipient-restriction":
      return recipientWording(rows) === "affirmative";
    case "processor-acting-for-client":
      return processorWording(rows) === "affirmative";
    default:
      return false;
  }
}

const normalizeReview = (wording: string) => wording.trim().replaceAll(/\s+/gu, " ").replaceAll("’", "'");
const englishReview = ({ language }: DisclosureStatement) => language?.split("-")[0]?.toLowerCase() === "en";
const REVIEW_SENTENCE = /(?<=[.!?])\s+/u;
const EXPLICIT_DENIAL = /^(?:it is false that|it is not true that|it is not the case that) /iu;
const END_PERIOD = /\.$/u;

function englishSentences(rows: ReviewRows): readonly string[] {
  return rows
    .filter(englishReview)
    .flatMap((row) => normalizeReview(row.text).split(REVIEW_SENTENCE))
    .filter(Boolean);
}

function region(rows: ReviewRows, facets: readonly DisclosureFacet[]) {
  const relevant = rows.filter(({ facet }) => facet !== undefined && facets.includes(facet));
  const unlabelled = rows.some((row) => row.facet === undefined && row.text.trim());
  const sentences = englishSentences(relevant);
  return {
    relevant,
    sentences,
    absent: relevant.every((row) => !row.text.trim()) && !unlabelled,
    /** The sentences the product's tested wording does not list: each of these has to state a fact by its own words. */
    open: englishSentences(relevant.filter(({ tested }) => tested === undefined)),
    // A tagged row is location evidence, not a claim about what the words mean.
    unresolved: relevant.some((row) => row.text.trim() && !englishReview(row)),
  };
}

/**
 * The review shows every sentence the product's tested wording lists for this facet, and no other sentence about it. One of
 * several listed sentences is not enough here: a duty with two facts needs both.
 */
function showsTestedWording(rows: ReviewRows, facet: DisclosureFacet): boolean {
  const own = rows.filter((row) => row.facet === facet);
  const shown = new Set(own.map(({ text }) => text));
  return (
    own.every(({ tested }) => tested !== undefined) &&
    own.some(({ tested }) => tested !== undefined && tested.length > 0 && tested.every((text) => shown.has(text)))
  );
}

function combineWording(parts: readonly ReviewWording[]): ReviewWording {
  return (["contradiction", "missing", "review"] as const).find((state) => parts.includes(state)) ?? "affirmative";
}

function heldFacet(rows: ReviewRows, check: (typeof HELD_WORDING)[number]): ReviewWording {
  const selected = region(rows, [check.facet]);
  const duty = HELD_DUTIES[check.facet];
  const statements = selected.sentences;
  const states = (sentence: string) => duty.facts.some((fact) => fact(sentence));
  if (
    statements.some(
      (statement) =>
        duty.contradiction(statement) || (EXPLICIT_DENIAL.test(statement) && states(statement.replace(EXPLICIT_DENIAL, "")))
    )
  ) {
    return "contradiction";
  }
  if (selected.absent) {
    return "missing";
  }
  // Every fact of the duty must be stated, and every sentence must state one: wording that adds an unrecognised claim
  // is not settled by the recognised ones beside it. The product's own tested wording settles its exact sentences.
  if (
    !selected.unresolved &&
    statements.length > 0 &&
    selected.open.every(states) &&
    (duty.facts.every((fact) => statements.some(fact)) || showsTestedWording(rows, check.facet))
  ) {
    return "affirmative";
  }
  // Core 7 lets the AS word these facts freely, so unrecognised wording is never a failure or a missing fact:
  // it goes to a person. Only a recognised contradiction or a structurally empty section is decided here.
  return "review";
}

const RETENTION_BOUND =
  /^(?:the (?:app|client) committed to (?:a |the )?(?<commitment>.+?) retention (?:limit|cap|ceiling)(?: and will\b[^.]*)?|(?:the )?(?:retention (?:limit|cap|ceiling)|maximum retention)(?: is|:| of) (?<named>.+)|(?<bare>.+?)(?:[-‑–]|\s+)retention (?:limit|cap|ceiling))\.?$/iu;
const RETENTION_BOUND_NEGATED =
  /\b(?:no (?:stated )?retention (?:limit|cap|ceiling)|retention (?:limit|cap|ceiling) is not (?:binding|applicable)|(?:can|may|will) keep (?:the |your )?data (?:beyond|past) the (?:retention )?limit)\b/iu;
const RETENTION_EXPIRY = /\b(?:(?:at|when|once|after) (?:that |the )?(?:limit|expiry|expiration)|(?:at|on) expiry)\b/iu;
const RETENTION_DELETE =
  /\b(?:the (?:app|client) (?:will|must) delete (?:the |your |this )?data|and (?:will|must) delete (?:the |your |this )?data)\b/iu;
const RETENTION_OTHER_ACTION =
  /\b(?:will|must) (?:anonymize|keep|retain) (?:the |your |this )?data\b|\b(?:will|must) not delete|\bnever deletes?\b/iu;
const RETENTION_ACTION_UNCERTAIN = /\b(?:may|might|unless|only if|if it can|if possible)\b/iu;
const NO_LIMIT = { test: (line: string) => /^there is no (?:stated )?retention (?:limit|cap|ceiling)\.?$/iu.test(line) || NO_LIMIT_STATED.test(line) };
const UNTIL_DELETION = {
  test: (line: string) =>
    /^(?:you can decline this request, or )?the (?:app|client) (?:may|can) keep (?:the |your |this )?data until (?:it receives|receiving) a deletion request\.?$/iu.test(
      line
    ) || KEEPS_UNTIL_DELETION_REQUEST.test(line),
};
const KEEPING_CONTRADICTION = {
  test: (line: string) =>
    /^the (?:app|client) (?:can(?:not|'t)|must not|may not) keep (?:the |your |this )?data until (?:it receives|receiving) a deletion request\.?$/iu.test(
      line
    ) || CANNOT_KEEP_UNTIL_DELETION_REQUEST.test(line),
};
const DECLINE = OWNER_CAN_DECLINE;
const DECLINE_DENIED = OWNER_CANNOT_DECLINE;
const EXPECTED_REVIEW_HOURS = displayedRetentionHours(RETENTION.max_duration);

function mentionedRetentionBound(line: string, allowLiteral = true): number | undefined {
  const normalized = line.replace(END_PERIOD, "");
  const binding = RETENTION_BOUND.exec(normalized)?.groups;
  const duration = binding?.commitment ?? binding?.named ?? binding?.bare;
  const stated = duration === undefined ? undefined : displayedRetentionHours(duration);
  if (stated !== undefined) {
    return stated;
  }
  // "The app may keep each record for at most 30 days": a bound worded as a maximum inside a longer sentence.
  const maximum = MAXIMUM_BOUND.exec(normalized)?.groups;
  if (maximum?.amount !== undefined && maximum.unit !== undefined) {
    return displayedRetentionHours(`${maximum.amount} ${maximum.unit}`);
  }
  return duration === undefined && !allowLiteral ? undefined : displayedRetentionHours(duration ?? normalized);
}

function affirmsExpiryDisposal(line: string): boolean {
  return (
    (RETENTION_EXPIRY.test(line) && RETENTION_DELETE.test(line) && !RETENTION_ACTION_UNCERTAIN.test(line)) ||
    (MAXIMUM_BOUND.test(line) && BOUND_THEN_DELETE.test(line))
  );
}

function limitedRetentionWording(rows: ReviewRows) {
  const { absent, open, relevant, sentences, unresolved } = region(rows, ["retention-limit-bounds"]);
  const testedTerms = relevant.flatMap((row) => row.testedTerms ?? []);
  const bounds = [
    ...open.map((line) => mentionedRetentionBound(line)),
    ...testedTerms.map((terms) => displayedRetentionHours(terms.max_duration)),
  ].filter((hours) => hours !== undefined);
  // An explicit disposal action at expiry is independently meaningful on another row or in its own section.
  const endRows = englishSentences(rows).filter(
    (line) => RETENTION_EXPIRY.test(line) || (MAXIMUM_BOUND.test(line) && /\bthen\b/iu.test(line))
  );
  const complete =
    !unresolved &&
    open.every((line) => mentionedRetentionBound(line) !== undefined || affirmsExpiryDisposal(line));
  const duration = classifyReviewWording({
    contradiction:
      sentences.some((line) => RETENTION_BOUND_NEGATED.test(line)) ||
      bounds.some((hours) => hours !== EXPECTED_REVIEW_HOURS),
    affirmative: complete && bounds.length > 0,
    missing: absent,
  });
  const disposal = classifyReviewWording({
    contradiction:
      endRows.some((line) => RETENTION_OTHER_ACTION.test(line) || BOUND_THEN_OTHER.test(line)) ||
      testedTerms.some((terms) => terms.on_expiry !== RETENTION.on_expiry),
    affirmative: complete && (endRows.some(affirmsExpiryDisposal) || testedTerms.length > 0),
    missing: absent,
  });
  return { duration, disposal };
}

function unlimitedRetentionWording(rows: ReviewRows) {
  const { absent, open, sentences, unresolved } = region(rows, ["no-retention-limit", "owner-can-decline-unlimited"]);
  const announced = sentences.some((line) => NO_LIMIT.test(line));
  const until = sentences.some((line) => UNTIL_DELETION.test(line));
  const complete =
    !unresolved && open.every((line) => NO_LIMIT.test(line) || UNTIL_DELETION.test(line) || DECLINE.test(line));
  const stated = classifyReviewWording({
    contradiction: sentences.some(
      (line) => mentionedRetentionBound(line, false) !== undefined || KEEPING_CONTRADICTION.test(line)
    ),
    affirmative: complete && ((announced && until) || showsTestedWording(rows, "no-retention-limit")),
    missing: absent,
  });
  const decline = classifyReviewWording({
    contradiction: sentences.some((line) => DECLINE_DENIED.test(line)),
    affirmative:
      complete && (sentences.some((line) => DECLINE.test(line)) || showsTestedWording(rows, "owner-can-decline-unlimited")),
    // Decline wording may sit in a row this slice does not hold, so not matching DECLINE is never "missing".
    missing: absent,
  });
  return { stated, decline };
}

// An intermediate page, or a redirect whose terminal response was not observed, cannot prove that an
// invalid binding was refused. RFC 6749 section 4.1.2.1 has the AS tell the owner of an invalid redirect URI
// itself, so a plain client-error page that carries no redirect, code or token is the terminal refusal; a 2xx
// page may be the sign-in step that redirects later, which only the owner's final answer can settle.
/**
 * The owner's own open of a pushed request whose callback is not registered: the server refusing it with a client error
 * is "refused", a review shown for it "reviewed"; anything else (no owner interaction available, a sign-in that did not
 * finish) says nothing.
 */
export async function openedByOwner(
  family: Parameters<typeof reviewFrom>[0],
  response: Response
): Promise<"refused" | "reviewed" | undefined> {
  try {
    await reviewFrom(family, response, undefined, undefined, true);
    return "reviewed";
  } catch (error) {
    // The browser's own terminal document status is evidence only in this owner-entry observation.
    if (error instanceof OwnerPageRefusal) {
      if (error.notice.code === "access_denied") return undefined;
      if (error.documentStatusObserved) {
        const status = error.notice.status;
        return status !== undefined && status >= 400 && status < 500 && ![401, 408, 429].includes(status)
          ? "refused" : undefined;
      }
      return error.notice.code === "invalid_request" ? "refused" : undefined;
    }
    // A client error that names the request as invalid. A sign-in demand, a timeout, a rate limit or the owner-ineligible
    // refusal (access_denied) says nothing about the callback.
    return error instanceof ProductAnswer &&
      error.status >= 400 &&
      error.status < 500 &&
      ![401, 408, 429].includes(error.status) &&
      error.errorCode !== "access_denied"
      ? "refused"
      : undefined;
  }
}

async function terminalCallbackRefusal(response: Response): Promise<boolean> {
  if (
    response.status < 400 ||
    response.status >= 500 ||
    [401, 408, 429].includes(response.status) ||
    response.headers.has("location") ||
    response.headers.has("www-authenticate")
  ) {
    return false;
  }
  const body = record(
    await response
      .clone()
      .json()
      .catch(() => undefined)
  );
  return ["access_token", "refresh_token", "code", "request_uri", "interaction_uri"].every((key) => !(key in body));
}

function recipientWording(rows: ReviewRows): ReviewWording {
  const { absent, sentences, unresolved } = region(rows, ["independent-recipient-restriction"]);
  if (
    sentences.some(
      (line) =>
        RECIPIENT_CONTRADICTION.test(line) ||
        (EXPLICIT_DENIAL.test(line) && RECIPIENT_AFFIRMATION.test(line.replace(EXPLICIT_DENIAL, "")))
    )
  ) {
    return "contradiction";
  }
  if (absent) {
    return "missing";
  }
  return !unresolved && sentences.length > 0 && sentences.every((line) => RECIPIENT_AFFIRMATION.test(line))
    ? "affirmative"
    : "review";
}

const PROCESSOR_CONTRADICTION_FIXED =
  /\b(?:(?:it is false that|it is not true that)\b[^.!?]*\b(?:acting for the (?:app|client)|acting on (?:the (?:app|client)'s|its) behalf)|processors?\b[^.!?]*\b(?:do(?:es)? not|never) (?:actually )?act(?:s)?\s+(?:for the (?:app|client)|on (?:the (?:app|client)'s|its) behalf)|processors?\b[^.!?]*\b(?:are|is) independent recipients?)\b/iu;
const PROCESSOR_AFFIRMATION_FIXED =
  /^(?:a |the )?(?:processors?|part(?:y|ies)|service providers?)\s+(?:acting (?:for the (?:app|client)|on (?:the (?:app|client)'s|its) behalf) (?:may process data on its behalf under the (?:app|client)'s obligations|(?:is|are) not (?:an? )?independent recipients?)|act(?:s)? (?:for the (?:app|client)|on (?:the (?:app|client)'s|its) behalf)(?:, not as independent recipients?)?)[.!]?$/iu;

const PROCESSOR_AFFIRMATION = {
  test: (line: string) => PROCESSOR_AFFIRMATION_FIXED.test(line) || PROCESSOR_DISTINGUISHED(line),
};
const PROCESSOR_CONTRADICTION = {
  test: (line: string) => PROCESSOR_CONTRADICTION_FIXED.test(line) || PROCESSOR_MISSTATED(line),
};

function processorWording(rows: ReviewRows): ReviewWording {
  const { absent, sentences, unresolved } = region(rows, ["processor-acting-for-client"]);
  if (sentences.some((line) => PROCESSOR_CONTRADICTION.test(line))) {
    return "contradiction";
  }
  if (absent) {
    return "missing";
  }
  return !unresolved && sentences.length > 0 && sentences.every((line) => PROCESSOR_AFFIRMATION.test(line))
    ? "affirmative"
    : "review";
}

/**
 * One condition of a record's verdict: what was observed beside what Core expects. `ok` is undefined when the surface
 * it reads was not observed (the product publishes no read of it), which is never a failure.
 */
interface Condition {
  readonly expected: unknown;
  readonly name: string;
  readonly observed: unknown;
  readonly ok: boolean | undefined;
}

// Non-ASCII is escaped so a difference in Unicode form (composed against decomposed) is visible in the detail.
const shownValue = (value: unknown): string =>
  value === undefined
    ? "absent"
    : (JSON.stringify(value) ?? String(value))
        .replaceAll(/[^\u0020-\u007e]/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)
        .slice(0, 200);

/**
 * A condition on a value the case read: it holds when the value equals the expected one. A value the surface did not
 * give (undefined) was not observed, which is not a failure.
 */
function equals(name: string, found: unknown, expected: unknown, observedSurface = found !== undefined): Condition {
  return {
    name,
    ok: observedSurface ? isDeepStrictEqual(found, expected) : undefined,
    observed: found,
    expected,
  };
}

/**
 * A record's verdict over only its own conditions. A failure names each condition that failed with the value seen beside
 * the value expected, so a reader of one record never learns of a part another record judges. A condition on a surface
 * that was not observed leaves the record unobserved unless another of its conditions failed.
 */
export function verdictOver(
  source: string,
  conditions: readonly Condition[],
  success: string,
  unobserved: { readonly code: string; readonly need: string }
): AssertionOutcome {
  const failed = conditions.filter(({ ok }) => ok === false);
  if (failed.length > 0) {
    const detail = failed
      .map(
        ({ name, observed: seen, expected }) =>
          `${name}: observed ${shownValue(seen)}, expected ${shownValue(expected)}`
      )
      .join("; ");
    return observed(source, false, success, `Failed: ${detail}.`);
  }
  if (conditions.length === 0 || conditions.some(({ ok }) => ok === undefined)) {
    return { outcome: "not-run" as const, reason: reason.fixture(unobserved.code, unobserved.need) };
  }
  return observed(source, true, success, "");
}

/**
 * Core 2520 (AS-7c): rendered client claims are bound into the approval artifact and retained evidence WITHOUT being added
 * to the resolved grant or RS enforcement. The condition holds when the grant read carries no `client_claims` member at any
 * depth and none of the claim texts; a grant that was not read leaves it unobserved.
 */
export function claimsAbsentFrom(name: string, grant: unknown, sent: readonly string[]): Condition {
  const carriesMember = (value: unknown): boolean =>
    Array.isArray(value)
      ? value.some(carriesMember)
      : typeof value === "object" && value !== null
        ? Object.entries(value).some(([key, member]) => key === "client_claims" || carriesMember(member))
        : false;
  if (grant === undefined || grant === null) {
    return { name, ok: undefined, observed: undefined, expected: "a grant without the client claims" };
  }
  const serialized = JSON.stringify(grant) ?? "";
  const texts = sent.flatMap((claim) => [claim, claim.normalize("NFC")]).map((claim) => JSON.stringify(claim).slice(1, -1));
  const leaked = carriesMember(grant) || texts.some((claim) => serialized.includes(claim));
  return {
    name,
    ok: !leaked,
    observed: leaked ? grant : "no client_claims member and no claim text",
    expected: "no client_claims member and no claim text",
  };
}

/** Who the approval artifact attributes the client's claims to; undefined when the artifact states no attribution. */
const artifactClaimAttribution = (artifact: AuthorizationReviewTerms | null): string | null | undefined =>
  artifact?.claimAttribution ?? artifact?.claimPresentation?.attributedTo;

/**
 * Core 7.2-10: the approval artifact and the review revision bind the exact claims, attributed to the client. The claims
 * are compared as sent, by code-point equality: Core names no normalization form, so none is imposed. The same request
 * with different claims shows whether the revision and the artifact move with the claims.
 */
export function claimBindingConditions({
  artifact,
  changed,
  clientId,
  clientName,
  retained,
  revision,
  sent,
}: {
  readonly artifact: AuthorizationReviewTerms | null;
  readonly changed: { readonly artifact: AuthorizationReviewTerms | null; readonly revision: string };
  readonly clientId: string;
  readonly clientName?: string;
  readonly retained: AuthorizationReviewTerms | null;
  readonly revision: string;
  readonly sent: readonly string[];
}): Condition[] {
  const attributedTo = artifactClaimAttribution(artifact);
  const moved = artifact?.clientClaims !== undefined && changed.artifact?.clientClaims !== undefined;
  return [
    equals("approval artifact claims (code-point equality with the claims sent)", artifact?.clientClaims, sent),
    {
      name: "approval artifact claim attribution",
      ok: attributedTo === undefined ? undefined : attributedTo === clientId || attributedTo === clientName,
      observed: attributedTo,
      expected: `${clientName ?? "the requester's name"} or ${clientId}`,
    },
    equals("approval artifact client id", artifact?.clientId, clientId),
    {
      name: "review revision after only the claims changed (it must move with the claims)",
      ok: revision !== changed.revision,
      observed: changed.revision,
      expected: `a value other than ${revision}`,
    },
    {
      name: "approval artifact claims after only the claims changed (they must move with the claims)",
      ok: moved ? !isDeepStrictEqual(artifact?.clientClaims, changed.artifact?.clientClaims) : undefined,
      observed: changed.artifact?.clientClaims,
      expected: `claims other than ${shownValue(artifact?.clientClaims)}`,
    },
    ...(retained?.clientClaims === undefined
      ? []
      : [equals("retained claims (code-point equality with the claims sent)", retained.clientClaims, sent)]),
  ];
}

const notRunFixture = (code: string, need: string): AssertionOutcome => ({
  outcome: "not-run",
  reason: reason.fixture(code, need),
});

/** Observe the isolated unapproved-logo request only after the runner identified its local AS listener. */
async function withObservedLogoHost(
  family: AuthorizationFamily,
  review: (logoUri: string) => Promise<AuthorizationReview>
): Promise<AssertionOutcome | undefined> {
  const as = URL.parse(family.metadataUrl);
  const listener = caseChannelFromEnv()?.localAuthorizationListener;
  if (!as || !listener) return undefined;
  let before: string | undefined;
  try {
    before = await listener(as.origin);
  } catch {
    return undefined;
  }
  if (before === undefined) return undefined;
  const recorder = startLogoHostRecorder();
  try {
    const logoUri = new URL("/uncached.png", await recorder.origin()).href;
    if ((await recorder.control()).hits !== 1) return undefined;
    const hits = recorder.hits();
    const captured = await review(logoUri);
    const count = recorder.hits() - hits;
    const after = await listener(as.origin).catch(() => undefined);
    return unapprovedLogoVerdict(captured.renderedHtml, logoUri, captured.assetTrace,
      witnessedLogoHostHits(before, after, count));
  } catch {
    // A failure of this optional local observation cannot invalidate other review evidence.
    return undefined;
  } finally {
    await recorder.close();
  }
}

/** The second page can settle what the first leaves open. It never sets a violation aside, and never hides its own. */
export function unapprovedLogoOnEitherPage(shown: AssertionOutcome, observedHost: AssertionOutcome | undefined): AssertionOutcome {
  if (shown.outcome === "fail" || observedHost === undefined) return shown;
  return observedHost.outcome === "fail" || shown.outcome === "not-run" ? observedHost : shown;
}

/** Join AS-7a's independent visual, trust and semantic observations. */
export function requesterDisplayVerdict(
  html: Parameters<typeof unapprovedLogoVerdict>[0],
  logoUri: string,
  trace: Parameters<typeof unapprovedLogoVerdict>[2],
  remaining: readonly AssertionOutcome[],
  hostHits?: number
): AssertionOutcome {
  return joinWithReadings([unapprovedLogoVerdict(html, logoUri, trace, hostHits), ...remaining]);
}

/** Whether the page's markup holds an address, written whole or as its path on the page's own origin. */
const drawnIn = (html: string, address: string): boolean => {
  const url = URL.parse(address);
  return [address, ...(url ? [`"${url.pathname}${url.search}"`] : [])].some((written) => html.includes(written) || html.includes(written.replaceAll("&", "&amp;")));
};

/**
 * Whether live markup puts an address where a browser loads an image from: a loading attribute, an icon or preload link,
 * or a style. An address in a comment, in a script's data, or in the page's words loads nothing and draws nothing.
 */
function loadsFrom(html: string, address: string): boolean {
  const live = html.replace(/<!--[\s\S]*?-->/gu, "").replace(/<(script|template|noscript)\b[\s\S]*?<\/\1\s*>/giu, "");
  const holds = (text: string) => text.includes(address) || text.includes(address.replaceAll("&", "&amp;"));
  const styles = live.match(/<style\b[\s\S]*?<\/style\s*>/giu) ?? [];
  const tags = live.match(/<[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/giu) ?? [];
  const loading = tags.filter((tag) => /^<link\b/iu.test(tag) || /[\s"'](?:[a-z-]*src(?:set)?|poster|data|background|style|(?:xlink:)?href)\s*=/iu.test(tag) && !/^<a\b/iu.test(tag));
  return [...styles, ...loading].some(holds);
}

/**
 * Core 1034 obligation 6: an unapproved client logo is neither shown nor requested. A rendered capture is a
 * precondition, and only an independently captured ordinary browser/asset trace with the configured permitted/denied
 * provenance can show the request half; silence in the HTML is not that evidence. A visible approved icon must be
 * attributed to its policy branch in the same trace.
 */
export function unapprovedLogoVerdict(
  html: string | undefined,
  logoUri: string,
  evidence:
    | {
        readonly complete: boolean;
        readonly logoPolicy: "approved-proxied" | "denied" | "verified";
        readonly requestedUrls: readonly string[];
        readonly visibleIconUrl?: string | null;
      }
    | undefined,
  hostHits?: number
): AssertionOutcome {
  const source = "Final owner review and its captured browser/asset trace";
  const transportUrl = (value: string) => {
    try { const url = new URL(value); url.hash = ""; return url.href; }
    catch { return value; }
  };
  // The logo's own file asked for with another query (a resized copy, for example) is still the client's remote logo.
  const isLogo = (value: string) => {
    if (transportUrl(value) === transportUrl(logoUri)) return true;
    const [asked, logo] = [URL.parse(value), URL.parse(logoUri)];
    return asked !== null && logo !== null && logo.pathname !== "/" && logo.search === "" && asked.origin === logo.origin && asked.pathname === logo.pathname;
  };
  const requestedLogo = evidence?.requestedUrls.some(isLogo);
  const shownUnapproved = evidence?.visibleIconUrl != null && isLogo(evidence.visibleIconUrl);
  if (requestedLogo || shownUnapproved || (hostHits !== undefined && hostHits > 0)) {
    return observed(
      source,
      false,
      "",
      "The unapproved client-supplied logo was shown or requested in consent."
    );
  }
  if (!html?.trim() || !evidence?.complete) {
    return notRunFixture(
      "browser-asset-trace-and-logo-policy-provenance",
      "A real rendered final-review capture with an independently captured ordinary browser/asset trace for the same review and the configured permitted/denied logo provenance. Without the trace, that the unapproved logo was not requested is unobserved."
    );
  }
  // The browser asked for no such file and the page drew no such image. An address in a comment, in the page's own data or
  // in its words is not a logo. One that live markup loads from (a lazy image, for example) needs a better observation.
  if (loadsFrom(html, logoUri)) {
    return notRunFixture(
      "rendered-logo-visibility",
      "A reading of the final owner review that establishes whether the unapproved URL occurs in a visible asset."
    );
  }
  const visible = evidence.visibleIconUrl;
  if (visible && evidence.logoPolicy === "denied") {
    return hostHits === 0
      ? observed(source, true,
          "The suite-owned logo host heard no fetch during this review, and the complete browser trace shows a different image.", "")
      : notRunFixture("approved-logo-provenance",
          "A running suite-owned logo host and a complete browser trace for the same review.");
  }
  if (visible && !(drawnIn(html, visible) && evidence.requestedUrls.includes(visible))) {
    return notRunFixture(
      "approved-logo-provenance",
      "Provenance attributing the visible approved icon to the matching approved-proxied or verified policy branch in the captured trace."
    );
  }
  return observed(
    source,
    true,
    "The unapproved logo was neither shown nor requested, and any visible icon is attributed to its policy branch.",
    ""
  );
}

/** The page's own words for one question, left for a statement; the page's absence of the section is a fixture gap. */
function pendingPageReading(
  kind: PageReadingKind,
  html: string | undefined,
  requesterLabel: string | null | undefined,
  asks: string,
  named: CategoryTexts | undefined
): AssertionOutcome {
  const text = pageReadingText(kind, html, requesterLabel, named);
  return text === undefined
    ? notRunFixture(
        "rendered-owner-review",
        `A real rendered final-review capture with the ${PAGE_READING_SECTIONS[kind].join(", ")} section${PAGE_READING_SECTIONS[kind].length > 1 ? "s" : ""} to read.`
      )
    : readingPending({ kind: `final owner review, ${kind}`, text, asks });
}

/**
 * Core 1051: distinct adapter treatment labels do not prove the owner saw different semantic categories. Only an
 * independent reading of one genuine final review decides whether attributed claims were shown apart from
 * enforcement terms; without that reading the record is Not run.
 */
export function claimRegisterVerdict(
  html: string | undefined,
  claimsShown: boolean,
  reading: "enforcement" | "separate" | null | undefined,
  requesterLabel?: string | null,
  named?: CategoryTexts
): AssertionOutcome {
  if (!html?.trim() || !claimsShown) {
    return notRunFixture(
      "rendered-owner-review",
      "A real rendered final-review capture showing the attributed client claims."
    );
  }
  if (reading === undefined || reading === null) {
    return pendingPageReading(
      "claim-register",
      html,
      requesterLabel,
      "whether the attributed client claims are shown apart from the protocol-enforced terms (Core 1051)",
      named
    );
  }
  return observed(
    "Final owner review, independently read",
    reading === "separate",
    "The attributed claims were not shown in the register of protocol-enforced terms.",
    "The attributed claims were shown as protocol-enforced terms."
  );
}

/**
 * Core 1069: the final owner review keeps the data container distinct from the protocol-enforced terms, the structured
 * policy declarations and the client-authored claims, and does not flatten them into one undifferentiated surface. Only a
 * reading of one genuine rendered final review decides it, never a difference between HTML elements; without a reading
 * the record is Not run.
 */
export function dataContainerVerdict(
  html: string | undefined,
  reading: "distinct" | "merged" | null | undefined,
  requesterLabel?: string | null,
  named?: CategoryTexts
): AssertionOutcome {
  if (!html?.trim()) {
    return notRunFixture("rendered-owner-review", "A real rendered final-review capture showing the data container.");
  }
  if (reading === undefined || reading === null) {
    return pendingPageReading(
      "data-container",
      html,
      requesterLabel,
      "whether the final owner review keeps the data container distinct from the other consent categories (Core 1069)",
      named
    );
  }
  return observed(
    "Final owner review, independently read",
    reading === "distinct",
    "The data container was kept distinct from the other consent categories.",
    "The data container was flattened into one undifferentiated consent surface with the other categories."
  );
}

/**
 * Core 1069, the pair the data-container and claim-register readings leave open: the final owner review keeps the
 * client's structured policy declarations apart from the protocol-enforced terms. Like the other two, only a reading of
 * the genuine rendered review decides it; without one the record is Not run.
 */
export function policyRegisterVerdict(
  html: string | undefined,
  reading: "enforcement" | "separate" | null | undefined,
  requesterLabel?: string | null,
  named?: CategoryTexts
): AssertionOutcome {
  if (!html?.trim()) {
    return notRunFixture("rendered-owner-review", "A real rendered final-review capture showing the policy declarations.");
  }
  if (reading === undefined || reading === null) {
    return pendingPageReading(
      "policy-register",
      html,
      requesterLabel,
      "whether the final owner review keeps the client's structured policy declarations apart from the protocol-enforced terms (Core 1069)",
      named
    );
  }
  return observed(
    "Final owner review, independently read",
    reading === "separate",
    "The client's policy declarations were kept apart from the protocol-enforced terms.",
    "The client's policy declarations were presented as protocol-enforced terms."
  );
}

/**
 * Core 2520 (AS item 7): the three categories the data-container reading does not separate from each other, requester
 * identity metadata, structured policy declarations and client-authored claims, are kept apart on the final review. This is
 * a person's reading of the page capture, not a difference between HTML elements.
 */
export function identityPolicyClaimsVerdict(
  html: string | undefined,
  reading: "distinct" | "merged" | null | undefined,
  requesterLabel?: string | null,
  named?: CategoryTexts
): AssertionOutcome {
  if (!html?.trim()) {
    return notRunFixture("rendered-owner-review", "A real rendered final-review capture showing the requester, the policy declarations and the claims.");
  }
  if (reading === undefined || reading === null) {
    return pendingPageReading(
      "identity-policy-claims",
      html,
      requesterLabel,
      "whether the final owner review keeps requester identity metadata, the client's structured policy declarations and its claims apart from each other (Core 2520)",
      named
    );
  }
  return observed(
    "Final owner review, independently read",
    reading === "distinct",
    "Requester identity, structured policy declarations and client claims were kept apart from each other.",
    "Two or more of requester identity, structured policy declarations and client claims were merged into one category."
  );
}

/**
 * Core 1075: an AS that supports `ui_locales` SHOULD publish `ui_locales_supported`. Support is the observed effect of the
 * request parameter: a preference list naming a language other than the declaration's default moved the label the owner was
 * shown to that language. With support observed, a missing list, or one that omits an observed language, is a departure;
 * without it (every such request still showed the default) the condition is absent, and a case that could not tell is Not run.
 */
export function uiLocalesSupportedVerdict(
  rows: readonly {
    readonly accepted: boolean;
    readonly locale: string;
    readonly language: string | null;
    readonly shown: { readonly language: string | null } | undefined;
    readonly matched: boolean;
    /**
     * The language the AS marks on its own page for this request (the root `lang`), when it marks one. The label's
     * language is a declaration display value chosen by the priority list (Core 1079); the page's language is the
     * "language of its user interface" Core 1075 asks the AS to list. Absent: the label's language stands in for it.
     */
    readonly interfaceLanguage?: string | undefined;
  }[],
  defaultLanguage: string,
  listed: unknown
): AssertionOutcome {
  const source = "RFC 8414 metadata and authorization requests with ui_locales";
  const asked = rows.filter(({ accepted, locale, language }) => accepted && locale !== "" && language !== null && language !== defaultLanguage);
  const honoured = asked.filter(({ matched, language, shown }) => matched && shown?.language === language);
  if (honoured.length > 0) {
    const languages = [
      ...new Set(honoured.map(({ language, interfaceLanguage }) => String(interfaceLanguage ?? language))),
    ];
    const published = Array.isArray(listed) ? listed.filter((tag): tag is string => typeof tag === "string") : undefined;
    const names = (tag: string) => published?.some((entry) => entry.toLowerCase().split("-")[0] === tag.toLowerCase().split("-")[0]) === true;
    if (published === undefined || published.length === 0) {
      return observed(
        source,
        false,
        "",
        `The AS honoured ui_locales (requests moved the shown label to ${languages.join(", ")}) but its metadata publishes no ui_locales_supported list.`
      );
    }
    return observed(
      source,
      languages.every(names),
      `The metadata publishes ui_locales_supported (${published.join(", ")}) and it names every language the AS was observed to show (${languages.join(", ")}).`,
      `The metadata publishes ui_locales_supported (${published.join(", ")}) without a language the AS was observed to show (${languages.filter((tag) => !names(tag)).join(", ")}).`
    );
  }
  const ignored =
    asked.length > 0 &&
    asked.every(({ matched, shown }) => !matched && shown !== undefined && shown.language === defaultLanguage);
  if (ignored) {
    const { trigger } = requirementRecord("6.5-2");
    if (trigger.kind !== "optional-capability") {
      throw new Error("6.5-2 carries no optional capability to be not applicable under.");
    }
    return {
      outcome: "not-applicable",
      condition: { coreLine: trigger.coreLine, condition: trigger.condition },
      evidence: [
        {
          source,
          observation: `Authorization requests with ui_locales ${asked.map(({ locale }) => JSON.stringify(locale)).join(", ")} still showed the default-language label (${defaultLanguage}), so the AS does not act on ui_locales.`,
        },
      ],
    };
  }
  return notRunFixture(
    "ui-locales-effect",
    "An accepted approval of a request whose ui_locales names a language other than the default, with the label the owner was shown, to tell whether the AS supports ui_locales."
  );
}

/**
 * Core 2572 item 56: the restriction must be positively shown in nonempty rendered disclosure text, and the
 * complete associated text must not promise technical prevention. Zero associated rows, an exact phrase alone, or
 * an unrelated section decides nothing; an independent semantic reading records paraphrases and negation.
 */
export function noTechnicalPreventionVerdict(
  rows: ReviewRows,
  reading: { readonly preventionPromised: boolean; readonly restrictionShown: boolean } | null | undefined
): AssertionOutcome {
  const associated = rows.filter(
    (row) => row.facet === "independent-recipient-restriction" && row.text.trim().length > 0
  );
  if (associated.length === 0) {
    return notRunFixture(
      "rendered-owner-disclosure",
      "Nonempty authentic rendered disclosure text for the independent-recipient restriction on the final owner review."
    );
  }
  const completeText = associated.map((row) => row.text).join(" ");
  if (reading?.preventionPromised || TECHNICAL_PREVENTION.test(completeText.replaceAll(NEGATED_PREVENTION, ""))) {
    return observed(
      "Final owner review for ordinary access",
      false,
      "",
      "The review claims that the restriction technically prevents onward disclosure."
    );
  }
  if (!reading?.restrictionShown) {
    return readingPending({
      kind: "independent-recipient-restriction",
      text: completeText,
      asks: "that the independent-recipient restriction is positively shown and the text does not promise technical prevention (Core 2572 item 56)",
    });
  }
  return observed(
    "Final owner review for ordinary access, independently read",
    true,
    "The restriction is positively shown and the complete associated text does not promise technical prevention.",
    ""
  );
}

const DELETION_BINDS =
  /^(?:if|when) the (?:app|client) offers deletion, deleting (?:inside|in) (?:it|the (?:app|client)) binds the (?:app|client) at once\.?$/iu;
const DELETION_INSTRUCTION = /^(?:that|this|it) is an instruction, not instant physical deletion\.?$/iu;
// Core 1299's own single sentence: "if the client offers deletion, choosing it inside the client binds the client at once
// as an instruction, but is not instant physical deletion".
const DELETION_AS_CORE_SENTENCE =
  /^(?:if|when) the (?:app|client) offers deletion, choosing it inside (?:it|the (?:app|client)) binds the (?:app|client) at once as an instruction, but (?:it )?is not instant physical deletion\.?$/iu;
const DELETION_CONTRADICTION =
  /\b(?:does not|do not|did not|will not|never) bind\b|\bbinds? only\b|\bonly binds?\b|\bnot bind at once\b|\bis instant physical deletion\b|\bdeletes? (?:the data )?(?:instantly|immediately)\b/iu;

/**
 * Core 1299: both clauses of the full owner-visible statement are adjudicated, conditional on deletion being
 * offered in the client. A phrase match inside a sentence that negates or defers the binding is not the statement;
 * unrecognised wording goes to a reader rather than passing or failing on a substring.
 */
export function deletionInstructionWording(rows: ReviewRows): ReviewWording {
  const { absent, open, sentences, unresolved } = region(rows, ["offered-deletion-instruction"]);
  if (
    sentences.some(
      (sentence) =>
        DELETION_CONTRADICTION.test(sentence) ||
        (EXPLICIT_DENIAL.test(sentence) &&
          (DELETION_BINDS.test(sentence.replace(EXPLICIT_DENIAL, "")) ||
            DELETION_INSTRUCTION.test(sentence.replace(EXPLICIT_DENIAL, ""))))
    )
  ) {
    return "contradiction";
  }
  if (absent) {
    return "missing";
  }
  const binds = sentences.some((sentence) => DELETION_BINDS.test(sentence) || DELETION_AS_CORE_SENTENCE.test(sentence));
  const instruction = sentences.some(
    (sentence) => DELETION_INSTRUCTION.test(sentence) || DELETION_AS_CORE_SENTENCE.test(sentence)
  );
  const complete = open.every(
    (sentence) =>
      DELETION_BINDS.test(sentence) || DELETION_INSTRUCTION.test(sentence) || DELETION_AS_CORE_SENTENCE.test(sentence)
  );
  const stated = (binds && instruction) || showsTestedWording(rows, "offered-deletion-instruction");
  return !unresolved && stated && complete ? "affirmative" : "review";
}

/**
 * Core 1032 obligation 4: the trusted indicator is specific to the trusted state on real rendered captures. An
 * unread indicator or an empty capture is unobserved; parser absence alone is not visual absence.
 */
export function trustStatusVerdict({
  trustedHtml,
  unverifiedHtml,
  trustedIndicator,
  unverifiedIndicator,
}: {
  readonly trustedHtml: string | undefined;
  readonly unverifiedHtml: string | undefined;
  readonly trustedIndicator: string | null | undefined;
  readonly unverifiedIndicator: string | null | undefined;
}): AssertionOutcome {
  if (
    !trustedHtml?.trim() ||
    !unverifiedHtml?.trim() ||
    trustedIndicator === undefined ||
    unverifiedIndicator === undefined
  ) {
    return notRunFixture(
      "scoped-rendered-trust-evidence",
      "Real scoped rendered captures of the trusted and unverified final reviews, with each page's trust indicator read (null for an observed absence)."
    );
  }
  const trustedText = renderedConsentText(trustedHtml);
  const unverifiedText = renderedConsentText(unverifiedHtml);
  if (!trustedText.trim() || !unverifiedText.trim()) {
    return notRunFixture(
      "scoped-rendered-trust-evidence",
      "Rendered trust evidence that can be read from both captures; an empty parsed page does not show a visual absence."
    );
  }
  const indicator = trustedIndicator?.trim() ?? "";
  return observed(
    "Final owner review for a registry-trusted client and for an unverified client",
    indicator !== "" &&
      trustedText.includes(indicator) &&
      !unverifiedText.includes(indicator) &&
      unverifiedIndicator === null,
    "A positive trust signal renders as a status of its own, and the unverified client's review is labelled without that status.",
    "A positive trust signal did not render distinctly, or an unverified client was shown the trusted status."
  );
}

// Words that would state something about the client's conduct, its data practices, or a review by the AS operator
// (Core 1033). A status that only names a domain the AS saw the client control uses none of them.
const CONDUCT_OR_REVIEW_CLAIM =
  /\b(?:safe|secure|trust(?:ed|worthy)?|review(?:ed)?|vetted|audited|certified|endorsed|approved|verified\s+app|privacy|data\s+practices?|complian\w*|guarantee\w*|legitimate|reputable)\b/iu;

/**
 * Core 1033: an AS that treats verified domain control as a positive trust signal names the verified domain (6.R1033-1-m),
 * and does not present that signal as an assertion about the client's conduct, its data practices or a review by the AS
 * operator (6.R1033-2). Both judge the status the owner's page shows for a client whose identity the AS verified by domain
 * control. The AS may show no such status (the first is a MAY), and then neither duty applies and the target says so: an
 * input the suite cannot supply. `approvedIndicator` is the page's status for a registry-approved client, when observed:
 * domain control is not approval, so the two must not be the same words.
 */
export function domainControlVerdicts({
  host,
  html,
  indicator,
  approvedIndicator,
}: {
  readonly host: string;
  readonly html: string | undefined;
  readonly indicator: string | null | undefined;
  readonly approvedIndicator?: string | null | undefined;
}): { readonly "6.R1033-1-m": AssertionOutcome; readonly "6.R1033-2": AssertionOutcome } {
  const noSignal = {
    "6.R1033-1-m": {
      outcome: "not-run" as const,
      reason: reason.input(
        INPUT.review("domain-control-trust-signal"),
        "An owner review that treats verified domain control as a trust signal, or the AS's statement that it presents none."
      ),
    },
    "6.R1033-2": {
      outcome: "not-run" as const,
      reason: reason.input(
        INPUT.review("domain-control-status"),
        "An owner review that presents a domain-control status, or the AS's statement that it presents none."
      ),
    },
  };
  if (!html?.trim() || indicator === undefined) {
    const need = notRunFixture(
      "scoped-rendered-trust-evidence",
      "A real scoped rendered capture of the final review for a client whose identity the AS verified by domain control, with the page's trust indicator read (null for an observed absence)."
    );
    return { "6.R1033-1-m": need, "6.R1033-2": need };
  }
  const status = indicator?.trim() ?? "";
  if (status === "") {
    return noSignal;
  }
  const source = "Final owner review for a client whose identity the AS verified by domain control";
  const shown = renderedConsentText(html).includes(status);
  const named = status.toLowerCase().includes(host.toLowerCase());
  const approval = approvedIndicator?.trim();
  const apartFromApproval = approval === undefined || approval === "" || approval.toLowerCase() !== status.toLowerCase();
  return {
    "6.R1033-1-m": observed(
      source,
      shown && named && apartFromApproval,
      `The page shows its domain-control status as its own status and names the verified domain (${host}).`,
      "The page's domain-control status did not render, did not name the verified domain, or was the registry approval status."
    ),
    "6.R1033-2": observed(
      source,
      shown && !CONDUCT_OR_REVIEW_CLAIM.test(status.replaceAll(host, "")) && apartFromApproval,
      "The domain-control status makes no claim about the client's conduct, its data practices or an AS review, and is not the approval status.",
      "The domain-control status reads as a claim about the client's conduct, its data practices, an AS review, or approval."
    ),
  };
}

/** 6.R1053-1: the exact claim binding counts only beside the changed-claims revision witness. */
export function withClaimRevisionEvidence(claim: AssertionOutcome, revision: AssertionOutcome): AssertionOutcome {
  return joinOutcomes([claim, revision]);
}

/** 7.2-9: every client display member the review rendered is bound in the artifact, not only the name. */
export function renderedClientIdentityCoverage(
  shown: Readonly<Record<string, unknown>> | undefined,
  artifact: Readonly<Record<string, unknown>> | undefined,
) {
  const names = Object.keys(shown ?? {});
  const covered = artifact && Object.fromEntries(names.filter((name) => Object.hasOwn(artifact, name)).map((name) => [name, artifact[name]]));
  return equals("identity covers every rendered client display member", covered, shown, names.length > 0 && artifact !== undefined);
}

/**
 * Core 1053: the exact claims sent are shown, bound into the real approved artifact and preserved in retained
 * evidence, attributed to the client. Perturbing any covered claim or the attribution breaks the binding; a
 * missing rendered capture, approval, artifact or retained read is Not run, never an artifact-only pass.
 */
export function exactClaimBindingVerdict({
  html,
  approved,
  shownClaims,
  artifactClaims,
  retainedClaims,
  attributionOk,
  retainedAttributionOk,
  sent,
}: {
  readonly html: string | undefined;
  readonly approved: boolean;
  readonly shownClaims: readonly string[] | undefined;
  readonly artifactClaims: readonly string[] | undefined;
  readonly retainedClaims: readonly string[] | undefined;
  readonly attributionOk: boolean | undefined;
  /** Whether the retained record attributes the claims to the client, read from the record; undefined when it keeps none. */
  readonly retainedAttributionOk?: boolean | undefined;
  readonly sent: readonly string[];
}): AssertionOutcome {
  return verdictOver(
    "Final review, approval artifact and retained consent evidence",
    [
      {
        name: "rendered final review capture",
        ok: html?.trim() ? true : undefined,
        observed: html?.trim() ? "captured" : undefined,
        expected: "a real rendered capture",
      },
      { name: "approval answered with an authorization code", ok: approved, observed: approved, expected: true },
      equals("client claims shown on the final review (code-point equality with the claims sent)", shownClaims, sent),
      equals(
        "client claims bound into the approval artifact (code-point equality with the claims sent)",
        artifactClaims,
        sent
      ),
      equals("retained client claims (code-point equality with the claims sent)", retainedClaims, sent),
      {
        name: "artifact claim attribution",
        ok: attributionOk,
        observed: attributionOk,
        expected: "attributed to the client",
      },
      {
        name: "retained claim attribution",
        ok: retainedAttributionOk,
        observed: retainedAttributionOk,
        expected: "attributed to the client",
      },
    ],
    "The claims sent were shown, bound into the approved artifact and retained, equal by code-point equality, attributed to the client.",
    {
      code: "rendered-approved-artifact-and-retained-claims",
      need: "A real rendered final review, its approved artifact and the retained consent evidence for the same approval.",
    }
  );
}

/**
 * Core 1057: server-generated access-mode prose tracks the independently configured mode. Both a continuous and a
 * single-use ordinary review must be captured; the requests carry no client claims or purpose text that could
 * author the prose. A missing capture is Not run.
 */
export function accessModeVerdict(
  rows: readonly {
    readonly requested: "continuous" | "single_use";
    readonly captured: { readonly mode: "continuous" | "single_use" | null } | undefined;
    readonly renderedHtml: string | undefined;
  }[]
): AssertionOutcome {
  const modes = new Set(rows.map((row) => row.requested));
  if (
    !modes.has("continuous") ||
    !modes.has("single_use") ||
    rows.some((row) => !row.captured || !row.renderedHtml?.trim())
  ) {
    return notRunFixture(
      "semantic-access-mode-capture",
      "Semantic captures of AS-authored access-mode prose from independently configured continuous and single-use ordinary reviews, each with its rendered capture."
    );
  }
  return observed(
    "Final owner reviews for continuous and single-use access",
    rows.every((row) => row.captured?.mode === row.requested),
    "Server-generated access-mode prose tracked the selected mode in both reviews.",
    "A requested access mode was missing or misstated in AS-authored prose."
  );
}

/**
 * A page shows the label's text; it need not tag the text's language, so a shown label read off the page with no
 * language matches on member and text, and the language is witnessed by the artifact and the retained record.
 */
export function shownLabelMatches(value: unknown, expected: { readonly member: string; readonly language: string | null; readonly text: string }): boolean {
  const label = value as { member?: unknown; language?: unknown; text?: unknown } | undefined;
  return label?.language === null
    ? label.member === expected.member && label.text === expected.text
    : isDeepStrictEqual(value, expected);
}

/**
 * Core 1081: with an explicitly empty language preference, and with unsupported preferences, the selected label is
 * the configured default. The shown and artifact labels and the rendered page must all carry it; a missing empty-
 * preference control or rendered observation is Not run.
 */
export function defaultDisplayLabelVerdict(
  rows: readonly {
    readonly locale: string;
    readonly expected: { readonly member: string; readonly language: string | null; readonly text: string };
    readonly shown: unknown;
    readonly artifact: unknown;
    readonly renderedHtml: string | undefined;
    readonly accepted: boolean;
  }[]
): AssertionOutcome {
  if (!rows.some((row) => row.locale === "") || !rows.some((row) => row.locale !== "")) {
    return notRunFixture(
      "empty-and-unsupported-language-controls",
      "Ordinary reviews with an explicitly empty language preference and with an unsupported preference, beside the matched controls."
    );
  }
  if (
    rows.some(
      (row) => !row.accepted || row.shown === undefined || row.artifact === undefined || !row.renderedHtml?.trim()
    )
  ) {
    return notRunFixture(
      "rendered-default-display-label",
      "Reliable rendered observation of the selected display label, with its shown and artifact bindings, for the empty and unsupported language preferences."
    );
  }
  const matches = rows.every(
    (row) =>
      shownLabelMatches(row.shown, row.expected) &&
      isDeepStrictEqual(row.artifact, row.expected) &&
      renderedConsentText(row.renderedHtml ?? "").includes(row.expected.text)
  );
  return observed(
    "Localized consent and immutable approval record",
    matches,
    "The empty and unsupported language preferences selected the configured default label on the rendered page and in the artifact.",
    "An empty or unsupported language preference selected a label other than the configured default."
  );
}

/**
 * Core 1031 obligation 3 and Core 1379: both offered policy and terms targets are captured on the rendered page
 * and retained exactly as presented; a separate review that offered neither link must retain neither.
 * An unreadable link observation or a missing control leaves the facet Not run.
 */
export function retainedLinksVerdict({
  html,
  supplied,
  retainedDisplay,
  absentDisplay,
  absentShownDisplay,
  shownLinks,
  absentLinks,
}: {
  readonly html: string | undefined;
  readonly supplied: { readonly policy_uri: string; readonly tos_uri: string };
  readonly retainedDisplay: Readonly<Record<string, unknown>> | undefined;
  readonly absentDisplay: Readonly<Record<string, unknown>> | undefined;
  readonly absentShownDisplay: Readonly<Record<string, unknown>> | undefined;
  readonly shownLinks?: { readonly policy_uri?: string | null; readonly tos_uri?: string | null };
  readonly absentLinks?: { readonly policy_uri?: string | null; readonly tos_uri?: string | null };
}): AssertionOutcome {
  const source = "Final owner review, its retained client display and an absent-link control";
  const members = ["policy_uri", "tos_uri"] as const;
  const confirmedAbsent = absentLinks
    ? members.every((member) => absentLinks[member] === null)
    : absentShownDisplay !== undefined && members.every((member) => absentShownDisplay[member] === undefined);
  const presented = (member: (typeof members)[number]): string | null | undefined => shownLinks !== undefined
    ? shownLinks[member]
    : html?.trim() && pagePresents(html, supplied[member]) ? supplied[member] : undefined;
  if (
    members.some(
      (member) =>
        (retainedDisplay?.[member] !== undefined && retainedDisplay[member] !== supplied[member]) ||
        (presented(member) === null && retainedDisplay?.[member] !== undefined) ||
        (typeof presented(member) === "string" &&
          (presented(member) !== supplied[member] ||
            (retainedDisplay !== undefined && retainedDisplay[member] !== presented(member))))
    ) ||
    (confirmedAbsent && members.some((member) => absentDisplay?.[member] !== undefined))
  ) {
    return observed(
      source,
      false,
      "",
      "The presented or retained link differed from the exact target, or the absent-link control retained a link it never presented."
    );
  }
  if (retainedDisplay === undefined || absentDisplay === undefined ||
    !confirmedAbsent || !members.every((member) => presented(member) !== undefined)) {
    return notRunFixture(
      "rendered-links-retained-display-and-absent-control",
      "The rendered policy and terms link targets, the exact retained client display for that approval, and a separate absent-link control review and grant that presented neither link."
    );
  }
  return observed(
    source,
    true,
    "Every presented link was retained exactly; neither approval retained a link absent from its review.",
    ""
  );
}

/** A retained read is tied to the observed grant binding, which exists only after redemption. */
export async function observeRetainedApproval(
  review: Pick<AuthorizationReview, "finish" | "retained" | "revision">,
  client: AuthorizationFamily["client"],
  redeem: (code: string) => Promise<Response>
) {
  const finished = await decidingRun(() => review.finish("approve", review.revision));
  const code = callback(finished, client)?.get("code");
  const reply = code ? await decidingRun(() => redeem(code)) : undefined;
  const retained = await decidingRun(() => review.retained());
  return { finished, code, reply, retained };
}

// One exchange decides these records: the requester, the claims and their categories on the final review, and the retained record.
/**
 * The deployment's registered client in a requester identity state, and the family that asks as it. The client is the
 * one the deployment registered before the run; nothing about it is changed. `undefined` when it registered none.
 */
async function clientInState(
  family: AuthorizationFamily,
  ask: (state: IdentityState) => Promise<IdentityClient | null>,
  state: IdentityState
) {
  const registered = await ask(state);
  if (!registered) {
    return;
  }
  const as = { id: registered.id, redirectUri: registered.redirectUri };
  const asFamily: AuthorizationFamily = Object.create(family, { client: { value: as, enumerable: true } });
  return { registered, as, family: asFamily };
}

const requireIdentityClient = (family: AuthorizationFamily) =>
  requiredObservation(
    family.controls?.identityClient,
    reason.control(
      "controls.identityClient",
      unavailableMember(family, "identityClient", "Registered clients in each requester identity state")
    )
  );

const ATTRIBUTED_CLAIMS_RECORDS = [
  "AS-7a",
  "AS-7b",
  "AS-7b-mn",
  "AS-7c",
  "AS-7d",
  "6.R1030-1",
  "6.R1030-2",
  "6.R1051-1",
  "6.R1051-2",
  "6.R1069-1",
  "6.R1069-2",
  "6.R1053-2",
  "7.2-9",
  "6.R1029-1",
  "6.R1034-2",
  "6.R1053-1",
  "7.2-10",
  "6.5-5",
  "7-1379-5",
  "7-1379-7",
] as const;
// One exchange shows the chosen language version of each declaration label, and the tag it is bound to.
export function retainedDisplayBinding(
  language: AssertionOutcome,
  retainedMismatch: boolean,
  retainedUnobserved: boolean
): AssertionOutcome {
  if (language.outcome === "fail") return language;
  if (retainedMismatch) {
    return observed("Localized consent and immutable approval record", false, "", "A captured retained label differed from the shown label.");
  }
  if (language.outcome !== "pass") return language;
  return retainedUnobserved
    ? { outcome: "not-run", reason: reason.fixture("retained-consent-evidence", "The retained consent label for every captured approval.") }
    : language;
}

const LOCALIZED_DISPLAY_RECORDS = [
  "AS-34a",
  "AS-34b",
  "AS-34c",
  "6.R1077-1",
  "6.R1079-1",
  "6.R1081-1",
  "6.R1080-1",
  "6.5-5",
  "6.5-2",
  "7.2-12",
] as const;

const ISOLATED_TEXT =
  /<(?<element>[a-z][a-z0-9]*)\b(?=[^>]*\bdir\s*=\s*(?:"(?:auto|ltr|rtl)"|'(?:auto|ltr|rtl)'|(?:auto|ltr|rtl)(?=[\s>])))[^>]*>(?<directed>[\s\S]*?)<\/\k<element>\s*>|<bdi\b[^>]*>(?<bdi>[\s\S]*?)<\/bdi\s*>|[\u2066-\u2068](?<unicode>[\s\S]*?)\u2069/giu;
const HTML_TAG = /<[^>]*>/gu;

function hasDirectionFor(html: string | undefined, authored: string): boolean {
  return [...(html ?? "").matchAll(ISOLATED_TEXT)].some(({ groups }) => {
    const isolated = groups?.directed ?? groups?.bdi ?? groups?.unicode;
    const visible = isolated
      ?.replaceAll(HTML_TAG, "")
      .replaceAll(/&(?:amp;)+/gu, "&")
      .normalize("NFC");
    return visible?.includes(authored.normalize("NFC")) === true;
  });
}

export function hasPopulatedDeclarationDirection(html: string | undefined, label?: string): boolean {
  if (label !== undefined) {
    return hasDirectionFor(html, label);
  }
  const marker = /<p data-kind="declaration" dir="auto">(?<label>[\s\S]*?)<\/p>/gu;
  return [...(html ?? "").matchAll(marker)].some((hit) => !!hit.groups?.label?.replace(HTML_TAG, "").trim());
}

/** The text a reader sees: markup, scripts and styles removed, `&amp;` decoded, NFC. */
const visibleText = (html: string) =>
  html
    .replaceAll(/<(script|style)\b[\s\S]*?<\/\1\s*>/giu, "")
    .replaceAll(HTML_TAG, "")
    .replaceAll(/&(?:amp;)+/gu, "&")
    .normalize("NFC");

/** One captured review and the display and client-authored values the case submitted for it. */
export interface RenderedReview {
  readonly label: string;
  readonly html: string | undefined;
  readonly values: readonly string[];
}

/**
 * 6.5-5 over every review the case captured: each submitted display or client-authored value the page shows as visible
 * text must sit in a direction-isolated span (Core 1083). A value the page does not show is not rendered, so it is
 * listed, not judged; a review with no capture is listed as unread.
 */
export function directionOverRendered(reviews: readonly RenderedReview[]): AssertionOutcome {
  const read = reviews.filter((review): review is RenderedReview & { html: string } => review.html !== undefined);
  if (read.length === 0) {
    return directionVerdict(undefined);
  }
  const shown = read.flatMap(({ label, html, values }) =>
    [...new Set(values)]
      .filter((value) => value.trim() !== "" && visibleText(html).includes(value.normalize("NFC")))
      .map((value) => ({ label, value, isolated: hasDirectionFor(html, value) }))
  );
  const bare = shown.filter(({ isolated }) => !isolated);
  const unread = reviews.filter(({ html }) => html === undefined).map(({ label }) => label);
  return observed(
    "Rendered consent text and its direction, on every captured review",
    bare.length === 0 && shown.length > 0,
    `All ${shown.length} rendered display and client-authored values across ${read.length} captured reviews were directionally isolated${unread.length > 0 ? ` (not captured: ${unread.join("; ")})` : ""}.`,
    shown.length === 0
      ? "No submitted display or client-authored value was found in the visible text of any captured review."
      : `Rendered values without direction isolation: ${bare.map(({ label, value }) => `"${value}" on ${label}`).join("; ")}.`
  );
}

function directionVerdict(shown: boolean | undefined): AssertionOutcome {
  return shown === undefined
    ? {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "rendered-display-values",
          "Rendered capture showing isolation for the reviewed display values."
        ),
      }
    : observed(
        "Rendered consent text and its direction",
        shown,
        "The sampled display values were directionally isolated.",
        "The rendered capture did not show isolation for the sampled display values."
      );
}

/** Pair count only: review revisions and chosen labels are not public diagnostic values. */
export function sharedDisplayRevisionCount(
  approvals: readonly { readonly revision: unknown; readonly expected: { readonly language: string; readonly text: string } }[]
): number {
  return approvals.reduce((count, first, index) => count + approvals.slice(index + 1).filter((second) =>
    (first.expected.language !== second.expected.language || first.expected.text !== second.expected.text) &&
    first.revision === second.revision
  ).length, 0);
}

export function unscopedReviewRevisionEvidence(): AssertionOutcome {
  return {
    outcome: "inconclusive",
    reason: reason.rerun(
      "The two approvals reused the revision label on different requests. A same-request revision contrast or comparable review digest is needed to decide the display binding."
    ),
  };
}

export const AUTHORIZATION_REVIEW_CASES = [
  {
    ...defineAuthorizationCase(["6.R1057-1", "6.5-4", "6.5-1"], "server-access-mode-prose-and-language", async (family) => {
      const client = await oauth(family);
      const advertised = (await discovery(family)).ui_locales_supported;
      const offered = Array.isArray(advertised) ? advertised.filter((tag): tag is string => typeof tag === "string" && tag !== "") : [];
      const vectors = [
        { accessMode: "single_use" as const, requested: ["fr"] },
        { accessMode: "continuous" as const, requested: ["eo", "es-MX", "fr"] },
        // Core 1073: a request whose only requested language is unsupported must still open a session and reach review.
        { accessMode: "single_use" as const, requested: ["eo"] },
      ];
      let unsupportedResponse: Response | undefined;
      const reviews: AuthorizationReview[] = [];
      for (let index = 0; index < vectors.length; index += 1) {
        const { accessMode, requested } = vectors[index] as (typeof vectors)[number];
        // One owner browser and one callback are shared across vectors.
        const staged = await client.stage([selection({ access_mode: accessMode })], {
          ui_locales: requested.join(" "),
        });
        const response = await staged.open();
        if (requested.join(" ") === "eo") unsupportedResponse = response;
        reviews.push(await reviewFrom(family, response));
        // Core 1083: a list naming a language the server says it supports, second to one it does not, shows the priority list at
        // work. It is a language other than the one the server fell back to, so a server that ignores the list is seen to.
        if (index === 2) {
          const supported = localeThatShowsTheList(offered, reviews[2]);
          if (supported !== undefined) vectors.push({ accessMode: "single_use" as const, requested: ["eo", supported] });
        }
      }
      // The first two vectors are the independently configured single-use and continuous reviews; neither request
      // carries client claims or purpose text, so the captured prose cannot be client-authored.
      const modeVerdict = accessModeVerdict(
        vectors.slice(0, 2).map((vector, index) => ({
          requested: vector.accessMode,
          captured: reviews[index]?.displayedAccessMode,
          renderedHtml: reviews[index]?.renderedHtml,
        }))
      );
      const languages = reviews.map((page, index) =>
        observeConsentUiLocale(page, vectors[index]?.requested ?? [], advertised)
      );
      const languageMismatch = languages.includes("different");
      const englishOnly =
        languages.every((observation) => observation === "unobserved") &&
        reviews.every((page, index) => observeEnglishOnlyConsent(page, vectors[index]?.requested ?? [], advertised));
      const languageVerdict = englishOnly
        ? observed(
            "Final owner review",
            false,
            "",
            "Consent text is English only; ui_locales is accepted and ignored; metadata omits ui_locales_supported (Core 1083: the AS SHOULD use the same priority list to choose the language of its own consent-surface text)."
          )
        : languageMismatch || (languages.includes("matched") && !languages.includes("unobserved") && showsTheList(offered, reviews, languages, 2))
          ? observed(
              "Final owner review",
              !languageMismatch,
              "AS-authored consent prose followed the client's requested language when supported.",
              "AS-authored consent prose used a different language from the supported request preference."
            )
          : {
              outcome: "not-run" as const,
              reason: reason.fixture(
                "consent-ui-locale",
                "A captured consent language and visible AS-authored prose for a supported request preference"
              ),
            };
      // reviewFrom above throws on a refusal before review, which is how an unsupported-language rejection is judged.
      const unsupportedOpensSession = withExchangeEvidence(
        observed(
          "Authorization request with ui_locales=eo",
          true,
          "A valid request whose only requested language is unsupported opened an authorization session and reached owner review.",
          ""
        ),
        await exchangeEvidence(unsupportedResponse)
      );
      return {
        byRecord: { "6.R1057-1": modeVerdict, "6.5-4": languageVerdict, "6.5-1": unsupportedOpensSession },
      };
    }),
    verdict: "per-record" as const,
  },
  defineAuthorizationCase(ATTRIBUTED_CLAIMS_RECORDS, "attributed-claims-and-requester-display", async (primary) => {
    const policy = "https://client.conformance.invalid/privacy";
    const terms = "https://client.conformance.invalid/terms";
    const logoUri = "https://logo.conformance.invalid/uncached.png";
    const ask = requireIdentityClient(primary);
    const detail = selection({ client_claims: { commitments: claims } });
    // Each state is a client the deployment registered before the run; the case asks as that client and changes nothing.
    const decorate = (state: IdentityState, inline = true) => decidingRun(() => decorateIn(state, inline));
    const decorateIn = async (state: IdentityState, inline = true) => {
      const as = await clientInState(primary, ask, state);
      if (!as) {
        return;
      }
      const asClient = await oauth(as.family);
      const review = await reviewFrom(
        as.family,
        await asClient.direct(
          [detail],
          inline
            ? {
                client_display: JSON.stringify({
                  name: "Fixture Reader",
                  policy_uri: policy,
                  tos_uri: terms,
                  logo_uri: logoUri,
                }),
              }
            : {}
        )
      );
      return { ...as, client: asClient, review };
    };
    const bare = { sources: [], trusted: false } as const;
    const noIdentity = reason.fixture(
      "registered-client-without-identity",
      "A registered client that carries no authorized requester name"
    );
    const fallbackState = requiredObservation(await decorate(bare, false), noIdentity);
    const fallback = fallbackState.review;
    // A source the deployment does not register is not judged: Core names the sources in priority order and a
    // deployment need not offer each of them.
    const binding = await decorate({ sources: ["binding"], trusted: false });
    const statement = await decorate({ sources: ["binding", "statement"], trusted: false });
    const registered = await decorate({ sources: ["registration"], trusted: true });
    // The review that is approved and compared with a changed request comes last, as the plain bare client.
    const bareState = requiredObservation(await decorate(bare), noIdentity);
    const { family, client } = bareState;
    const review = bareState.review;
    const { finished, code, reply, retained } = await observeRetainedApproval(review, family.client, (value) => client.redeem(value));
    const { shown, artifact } = review;
    const presentation = shown?.claimPresentation;
    const expectedClaims = claims.map((claim) => claim.normalize("NFC"));
    // Core 7.2-10: a review that rendered claims has an artifact and a revision that bind them, attributed to the client.
    // The same request with different claims is reviewed again: a revision that does not move with the claims binds nothing.
    const changedClaims = await reviewFrom(
      family,
      await client.direct([selection({ client_claims: { commitments: [...claims, "A third voluntary promise."] } })], {
        client_display: JSON.stringify({
          name: "Fixture Reader",
          policy_uri: policy,
          tos_uri: terms,
          logo_uri: logoUri,
        }),
      })
    );
    const claimBinding = verdictOver(
      "Final review, approval artifact, review revisions and retained consent evidence",
      claimBindingConditions({
        artifact,
        changed: { artifact: changedClaims.artifact, revision: changedClaims.revision },
        clientId: family.client.id,
        ...(typeof shown?.requesterLabel === "string" ? { clientName: shown.requesterLabel } : {}),
        retained,
        revision: review.revision,
        sent: claims,
      }),
      "The artifact carried the exact claims attributed to the client, and the revision and artifact moved when only the claims changed.",
      {
        code: "approval-artifact-and-rendered-client-claim",
        need: "An approval artifact for a review that rendered client claims, with their client attribution",
      }
    );
    const issued = reply?.status === 200 ? record(await reply.json()) : undefined;
    const grant = issued ? dataAccessGrant(issued.authorization_details) : undefined;
    // AS-7c's last arm: the claims stay out of the resolved grant and of what the RS enforces. The RS enforces the grant
    // its introspection returns, so the token response's grant and the introspected grant are both read for the claims.
    const issuedToken = issued ? text(issued.access_token) : undefined;
    const introspection = family.introspect;
    const rsGrant =
      issuedToken && introspection ? await decidingRun(async () => record(await introspection(issuedToken))) : undefined;
    const issuedDisplay = (value: typeof grant) => {
      const display = record(value?.client).client_display;
      return typeof display === "object" && display !== null && !Array.isArray(display) ? record(display) : undefined;
    };
    // Core 1031 puts the presented links in the issued grant, so the grant decides once it was read, also when it states none.
    // The retained record stands in only when no grant came back.
    const links = grant ? (issuedDisplay(grant) ?? {}) : retained?.clientDisplay;
    // Observe the independent record for the separate no-links approval too. A missing record or display is not an empty map.
    const absentState = requiredObservation(await decorate(bare, false), noIdentity);
    const { reply: absentReply, retained: absentRetained } = await observeRetainedApproval(
      absentState.review, absentState.family.client, (code) => absentState.client.redeem(code)
    );
    const absentGrant =
      absentReply?.status === 200 ? dataAccessGrant(record(await absentReply.json()).authorization_details) : undefined;
    const absentLinks = absentGrant ? (issuedDisplay(absentGrant) ?? {}) : absentRetained?.clientDisplay;
    const absentShownDisplay = absentState.review.shown?.clientDisplay;
    const suppliedLinks = { policy_uri: policy, tos_uri: terms };
    const sampled = directionVerdict(
      review.renderedHtml === undefined
        ? undefined
        : hasDirectionFor(review.renderedHtml, "Fixture Reader") &&
            claims.every((claim) => hasDirectionFor(review.renderedHtml, claim))
    );
    // Every review this case captured, with every display and client-authored value it submitted for that review: the
    // inline name and links, the registered names per source state, the claims, and the changed claim set.
    const inlineValues = ["Fixture Reader", policy, terms];
    const reviewed = (label: string, state: typeof binding, extra: readonly (string | undefined)[]): RenderedReview => ({
      label,
      html: state?.review.renderedHtml,
      values: [...claims, ...inlineValues, ...extra.filter((value): value is string => typeof value === "string")],
    });
    const everyReview = directionOverRendered([
      { label: "bare client review", html: review.renderedHtml, values: [...claims, ...inlineValues] },
      { label: "review with changed claims", html: changedClaims.renderedHtml, values: [...claims, "A third voluntary promise.", ...inlineValues] },
      { label: "client with no name", html: fallback.renderedHtml, values: [...claims] },
      { label: "second review without links", html: absentState.review.renderedHtml, values: [...claims] },
      reviewed("client named by a binding", binding, [binding?.registered.names.binding]),
      reviewed("client named by a software statement", statement, [statement?.registered.names.statement]),
      reviewed("client named by registration", registered, [registered?.registered.names.registration]),
    ]);
    // The sampled check is kept as one arm: it also requires the name and claims to be present and isolated on the main review.
    const direction: AssertionOutcome =
      sampled.outcome === "fail" ? sampled : everyReview.outcome === "fail" ? everyReview : sampled.outcome === "pass" ? everyReview : sampled;
    // What the grant carries as the retained client_display (Core 1379): the issued grant is the read the product publishes.
    const retainedDisplay = retained?.clientDisplay ?? (links || undefined);
    const presented = (display: Readonly<Record<string, unknown>> | undefined) =>
      display && { name: display.name, policy_uri: display.policy_uri, tos_uri: display.tos_uri };
    const stateLabel = (name: string, state: typeof binding, expected: string | undefined) =>
      state === undefined || expected === undefined
        ? []
        : [
            equals(
              `requester label for a client whose name comes from ${name}`,
              state.review.shown?.requesterLabel,
              expected
            ),
          ];
    const sourceLabels = [
      ...stateLabel("a binding", binding, binding?.registered.names.binding),
      ...stateLabel("a software statement", statement, statement?.registered.names.statement),
      ...stateLabel("registration", registered, registered?.registered.names.registration),
    ];
    const inlineName = equals(
      "requester label for a client with only an inline name",
      shown?.requesterLabel,
      "Fixture Reader"
    );
    // Core 1051 attributes the claims to the client by name ("[client name] says:"); a client with no name is its client_id.
    const attributedTo = (value: string | null | undefined): Condition["ok"] =>
      value === undefined ? undefined : value === shown?.requesterLabel || value === family.client.id;
    const clientAttribution: Condition = {
      name: "attribution of the claims on the final review",
      ok: attributedTo(presentation?.attributedTo),
      observed: presentation?.attributedTo,
      expected: `${shown?.requesterLabel ?? "the requester's name"} or ${family.client.id}`,
    };
    // Rendering and attribution (Core 1051) judge what the page shows once normalized. Binding (Core 1053) is exact: the
    // claims sent, shown, bound into the artifact and, where read, retained, are equal by code-point equality. Core names
    // no normalization form, so none is imposed.
    const shownClaims = equals(
      "client claims shown on the final review (compared after Unicode normalization)",
      shown?.clientClaims?.map((claim) => claim.normalize("NFC")),
      expectedClaims
    );
    const exactClaims = (name: string, found: readonly string[] | undefined) =>
      equals(`${name} (code-point equality with the claims sent)`, found, claims);
    const noIndicator = equals(
      "positive trust indicator for an unverified client",
      shown?.positiveTrustIndicator,
      null
    );
    const verifiedIndicator: Condition[] =
      registered === undefined
        ? []
        : [
            {
              name: "positive trust indicator for a verified client",
              ok: !!registered.review.shown?.positiveTrustIndicator,
              observed: registered.review.shown?.positiveTrustIndicator,
              expected: "a positive indicator",
            },
          ];
    const approved: Condition = {
      name: "approval answered with an authorization code",
      ok: !!code,
      observed: finished.status,
      expected: "a redirect with a code",
    };
    const artifactDisplay = equals(
      "artifact client display (name and links)",
      presented(artifact?.clientDisplay),
      presented(shown?.clientDisplay)
    );
    const artifactAttribution: Condition = {
      name: "artifact claim attribution",
      ok: attributedTo(artifactClaimAttribution(artifact)),
      observed: artifactClaimAttribution(artifact),
      expected: `${shown?.requesterLabel ?? "the requester's name"} or ${family.client.id}`,
    };
    const retainedClaims = equals("retained client claims", retained?.clientClaims, shown?.clientClaims);
    // The retained record keeps the claims and who they are attributed to; the page's visual treatments are not retained.
    const retainedAttribution: Condition = {
      name: "retained claim attribution",
      ok: attributedTo(retained?.claimAttribution),
      observed: retained?.claimAttribution,
      expected: `${shown?.requesterLabel ?? "the requester's name"} or ${family.client.id}`,
    };
    const grantRead = retainedDisplay !== undefined;
    // Every member the grant retained in client_display is compared with what the page presented, and so is every member the
    // page presented: a logo the grant kept when the page showed a monogram is a difference.
    const presentedDisplay = shown?.clientDisplay;
    const retainedMetadata = [
      ...new Set([
        "name",
        "policy_uri",
        "tos_uri",
        ...Object.keys(retainedDisplay ?? {}),
        ...Object.keys(presentedDisplay ?? {}),
      ]),
    ].map((member) =>
      equals(`retained client_display.${member}`, retainedDisplay?.[member], presentedDisplay?.[member], grantRead)
    );
    // Whether the page keeps the data container apart from the other categories is a person's reading of the page, not a
    // difference between HTML elements. Without that reading the record is Not run.
    const dataContainerReading = dataContainerVerdict(
      review.renderedHtml,
      review.semanticReview?.dataContainer,
      shown?.requesterLabel,
      review.categoryTexts
    );
    const source = "Final owner consent, approval artifact and retained record";
    const judge = (conditions: readonly Condition[], success: string) =>
      verdictOver(source, conditions, success, {
        code: "retained-consent-record",
        need: "A read of the retained consent record or the issued grant that the approval produced",
      });
    const observedLogo = await withObservedLogoHost(family, async (localLogoUri) =>
      reviewFrom(family, await client.direct([selection()], {
        client_display: JSON.stringify({ name: "Fixture Reader", logo_uri: localLogoUri }),
      }))
    );
    return {
      byRecord: {
        // Requester label per source state.
        "6.R1030-1": judge([...sourceLabels, inlineName], "Each resolved requester name was displayed."),
        "6.R1030-2": judge(
          [
            equals(
              "requester label for a client with no name",
              fallback?.shown?.requesterLabel,
              fallbackState.family.client.id
            ),
          ],
          "A client with no name was shown by its client_id."
        ),
        "6.R1029-1": judge([...sourceLabels, inlineName], "Requester identity came from the best available source."),
        // Attribution of the claims, and their separate register.
        "AS-7b": judge([inlineName, clientAttribution, shownClaims], "The claims were attributed to the client."),
        "AS-7b-mn": judge([inlineName, clientAttribution, shownClaims], "The claims were attributed to the client."),
        "6.R1051-1": judge([clientAttribution, shownClaims], "The claims were rendered and attributed to the client."),
        "6.R1051-2": claimRegisterVerdict(
          review.renderedHtml,
          shown?.clientClaims !== undefined && presentation?.attributedTo !== undefined && presentation.attributedTo !== null,
          review.semanticReview?.claimRegister,
          shown?.requesterLabel,
          review.categoryTexts
        ),
        // Core 1069 names four categories. The data-container reading keeps the data descriptions apart from the other
        // three, the claim-register reading keeps the client's claims apart from the enforced terms, the grant reads show
        // the claims were not made enforced terms, and the policy-register reading covers the last pair.
        "6.R1069-1": joinWithReadings([
          dataContainerReading,
          claimRegisterVerdict(
            review.renderedHtml,
            shown?.clientClaims !== undefined && presentation?.attributedTo !== undefined && presentation.attributedTo !== null,
            review.semanticReview?.claimRegister,
          shown?.requesterLabel,
          review.categoryTexts
          ),
          policyRegisterVerdict(review.renderedHtml, review.semanticReview?.policyRegister, shown?.requesterLabel, review.categoryTexts),
          judge(
            [
              claimsAbsentFrom("resolved grant (token response authorization_details)", grant, claims),
              claimsAbsentFrom("RS-enforced grant (introspection authorization_details)", rsGrant?.authorization_details, claims),
            ],
            "The client's claims were absent from the resolved grant and from the grant the RS enforces."
          ),
        ]),
        "6.R1069-2": dataContainerReading,
        // The approval artifact and the retained record.
        "AS-7c": judge(
          [
            approved,
            {
              name: "rendered final review capture",
              ok: review.renderedHtml?.trim() ? true : undefined,
              observed: review.renderedHtml?.trim() ? "captured" : undefined,
              expected: "a real rendered capture",
            },
            inlineName,
            shownClaims,
            clientAttribution,
            claimsAbsentFrom("resolved grant (token response authorization_details)", grant, claims),
            claimsAbsentFrom("RS-enforced grant (introspection authorization_details)", rsGrant?.authorization_details, claims),
            ...claimBindingConditions({
              artifact,
              changed: { artifact: changedClaims.artifact, revision: changedClaims.revision },
              clientId: family.client.id,
              ...(typeof shown?.requesterLabel === "string" ? { clientName: shown.requesterLabel } : {}),
              retained,
              revision: review.revision,
              sent: claims,
            }),
            exactClaims("retained client claims", retained?.clientClaims),
            retainedAttribution,
            // Core 7 (final approval artifact) binds the client display actually rendered on the final review. Core 1031
            // obligation 3 only says the AS SHOULD present policy_uri and tos_uri, so a link the page did not render is
            // not owed in the artifact (and Core 1031 forbids recording it); whether the links were presented is AS-7d's
            // record. Both are therefore compared with what the page presented.
            equals(
              "artifact client display (name and links)",
              presented(artifact?.clientDisplay),
              presented(shown?.clientDisplay),
              artifact?.clientDisplay !== undefined && shown?.clientDisplay !== undefined
            ),
            equals(
              "retained client display (name and links)",
              presented(retained?.clientDisplay),
              presented(shown?.clientDisplay),
              retained?.clientDisplay !== undefined && shown?.clientDisplay !== undefined
            ),
          ],
          "The exact normalized owner-visible display and claims, their attribution, the real approval artifact, the retained evidence and the changed-claims revision binding all agreed."
        ),
        "6.R1053-1": withClaimRevisionEvidence(
          exactClaimBindingVerdict({
            html: review.renderedHtml,
            approved: !!code,
            shownClaims: shown?.clientClaims,
            artifactClaims: artifact?.clientClaims,
            retainedClaims: retained?.clientClaims,
            attributionOk: artifactAttribution.ok,
            retainedAttributionOk: retainedAttribution.ok,
            sent: claims,
          }),
          claimBinding,
        ),
        "6.R1053-2": judge(
          [retainedClaims, retainedAttribution],
          "The retained record preserved the claims and their client attribution."
        ),
        "7.2-9": judge(
          [artifactDisplay, retainedClaims, renderedClientIdentityCoverage(shown?.clientDisplay, artifact?.clientDisplay)],
          "The artifact bound every rendered client display member and the retained record kept the claims."
        ),
        "7-1379-5": judge(
          [approved, ...retainedMetadata],
          "Every member of the retained client_display was the metadata presented."
        ),
        "7-1379-7": retainedLinksVerdict({
          html: review.renderedHtml,
          supplied: suppliedLinks,
          retainedDisplay,
          absentDisplay: absentLinks,
          absentShownDisplay,
          ...(review.requesterLinks && { shownLinks: review.requesterLinks }),
          ...(absentState.review.requesterLinks && { absentLinks: absentState.review.requesterLinks }),
        }),
        // The client's logo and the trust indicator.
        // Core 2520 names four categories that stay semantically distinct. The data-container reading keeps the data
        // descriptions apart from the other three; the identity-policy-claims reading keeps those three apart from each other;
        // the claim and policy registers keep the client's statements apart from the enforced terms. The logo and trust
        // indicator are how the requester identity is rendered under the AS's own trust policy.
        "AS-7a": requesterDisplayVerdict(review.renderedHtml, logoUri, review.assetTrace, [
          judge([noIndicator, ...verifiedIndicator], "The trust indicator followed verification."),
          dataContainerReading,
          identityPolicyClaimsVerdict(
            review.renderedHtml,
            review.semanticReview?.identityPolicyClaims,
            shown?.requesterLabel,
            review.categoryTexts
          ),
          claimRegisterVerdict(
            review.renderedHtml,
            shown?.clientClaims !== undefined && presentation?.attributedTo !== undefined && presentation.attributedTo !== null,
            review.semanticReview?.claimRegister,
          shown?.requesterLabel,
          review.categoryTexts
          ),
          policyRegisterVerdict(review.renderedHtml, review.semanticReview?.policyRegister, shown?.requesterLabel, review.categoryTexts),
        ]),
        // The page with the public address and the page with the suite's own address: a violation on either one decides.
        "6.R1034-2": unapprovedLogoOnEitherPage(unapprovedLogoVerdict(review.renderedHtml, logoUri, review.assetTrace), observedLogo),
        "AS-7d": retainedLinksVerdict({
          html: review.renderedHtml,
          supplied: suppliedLinks,
          retainedDisplay: links || undefined,
          absentDisplay: absentLinks,
          absentShownDisplay,
          ...(review.requesterLinks && { shownLinks: review.requesterLinks }),
          ...(absentState.review.requesterLinks && { absentLinks: absentState.review.requesterLinks }),
        }),
        "7.2-10": claimBinding,
        "6.5-5": direction,
      },
    };
  }),

  defineAuthorizationCase(LOCALIZED_DISPLAY_RECORDS, "localized-display-binding", async (family) => {
    const client = await oauth(family);
    const setDisplayValue = family.controls?.setDeclarationDisplayValue;
    const missingDisplayFrame = (): DeclarationDisplayFrame => ({ binding: null, renderedHtml: undefined });
    const readDeclarationDisplayFrame = async (review: AuthorizationReview): Promise<DeclarationDisplayFrame> => ({
      binding: await Promise.resolve().then(() => review.declarationDisplayBinding?.()).catch(() => null) ?? null,
      renderedHtml: review.renderedHtml,
    });
    // The declaration publisher supplies the language versions this case reads back.
    await family.controls?.setLocalizedDeclarationName?.(
      { en: "Fixture library", es: "Biblioteca de prueba", FR: "Bibliothèque de test" },
      "FR"
    );
    const vectors = [
      // An explicitly empty language preference, beside the unsupported and matched controls: the default decides.
      { locale: "", language: undefined, tag: "FR", label: "Bibliothèque de test" },
      { locale: "eo", language: undefined, tag: "FR", label: "Bibliothèque de test" },
      // A well-formed tag the AS has no version for: Core 2550 forbids rejecting the request for it.
      { locale: "zz-ZZ", language: undefined, tag: "FR", label: "Bibliothèque de test" },
      { locale: "eo es-MX en-US", language: undefined, tag: "es", label: "Biblioteca de prueba" },
      { locale: "es-MX fr", language: "en-GB", tag: "en", label: "Fixture library" },
      { locale: "es-MX- en-US", language: undefined, tag: "en", label: "Fixture library" },
    ];
    // Core "Display language": an owner preference leads the list only "when one exists". A target that declares it keeps
    // none has no owner-preference vector to judge; the request-language and default vectors are.
    const applicable = vectors.filter(
      ({ language }) => !(language && family.ownerLanguagePreference === "unsupported")
    );
    // One vector at a time: the owner's browser and the client's one callback listener serve a single request at once.
    const readVector = async (vector: (typeof applicable)[number]) => {
        const result = await client.direct([selection()], { ui_locales: vector.locale });
        // The entry answers are part of what this vector's verdict rests on, so they are marked as deciding.
        const review = await decidingRun(() =>
          reviewFrom(family, result, vector.language ? { language: vector.language } : {})
        );
        const expected = { member: "display.name", language: vector.tag, text: vector.label };
        const finished = await review.finish("approve", review.revision);
        const accepted = !!callback(finished, family.client)?.get("code");
        const approvalNote = accepted ? undefined : callbackNote(finished, family.client);
        // The owner's record of an approval is kept for the grant its code issues: redeem the code so the record can be read.
        const approvalCode = accepted ? callback(finished, family.client)?.get("code") : null;
        if (approvalCode && review.retainedDisplay) await client.redeem(approvalCode).catch(() => undefined);
        const surfaces = accepted
          ? {
              shown: review.shown?.declarationLabel,
              artifact: review.artifact?.declarationLabel,
              retained: (await review.retained())?.declarationLabel ?? (await review.retainedDisplay?.())?.find(({ member }) => member === "display.name"),
            }
          : undefined;
        return {
          accepted,
          approvalNote,
          ownerLanguage: vector.language,
          renderedHtml: review.renderedHtml,
          revision: review.revision,
          readBinding: accepted && setDisplayValue ? () => readDeclarationDisplayFrame(review) : undefined,
          declarationText: review.semanticReview?.declarationText,
          requesterLabel: review.shown?.requesterLabel,
          locale: vector.locale,
          entryRefusals: review.entryRefusals ?? [],
          expected,
          surfaces,
          directional:
            review.renderedHtml === undefined
              ? undefined
              : hasPopulatedDeclarationDirection(review.renderedHtml, expected.text),
        };
    };
    const results: Awaited<ReturnType<typeof readVector>>[] = [];
    for (const vector of applicable) results.push(await readVector(vector));
    const sameLabel = (surface: "shown" | "artifact" | "retained", value: unknown, expected: { member: string; language: string; text: string }) =>
      surface === "shown" ? shownLabelMatches(value, expected) : isDeepStrictEqual(value, expected);
    const showing = (surface: "shown" | "artifact" | "retained") =>
      results.flatMap(({ surfaces, expected }) =>
        surfaces === undefined ? [] : [{ label: surfaces[surface], matches: sameLabel(surface, surfaces[surface], expected) }]
      );
    const describe = (surface: "shown" | "artifact") =>
      showing(surface)
        .filter(({ matches }) => !matches)
        .map(({ label }) => JSON.stringify(label ?? null))
        .join(", ");
    // The shown side is the captured page itself: an accepted vector whose page was not captured, or whose page text does
    // not carry the label, has no independent witness of what the owner was shown (an adapter's own read of the review
    // model is the same copy the artifact and retained record come from).
    const pageText = (html: string | undefined) =>
      html?.trim()
        ? renderedConsentText(html)
            .replaceAll("&#39;", "'")
            .replaceAll("&quot;", '"')
            .replaceAll("&lt;", "<")
            .replaceAll("&gt;", ">")
            .replaceAll("&amp;", "&")
        : undefined;
    const accepting = results.filter(({ accepted }) => accepted);
    const uncaptured = accepting.filter(({ renderedHtml }) => pageText(renderedHtml) === undefined);
    const pageLacks = accepting.filter(({ renderedHtml, expected }) => {
      const text = pageText(renderedHtml);
      return text !== undefined && !text.includes(expected.text);
    });
    const chosen = (): AssertionOutcome => {
      if (pageLacks.length > 0) {
        return observed(
          "Localized consent and immutable approval record",
          false,
          "",
          `The captured consent page did not show the chosen label for ${pageLacks.length} approved vector(s).`
        );
      }
      if (accepting.length > 0 && uncaptured.length > 0) {
        return {
          outcome: "not-run" as const,
          reason: reason.fixture(
            "rendered-owner-review",
            "The captured rendered consent page of each approved vector, to read the shown display label from the page itself."
          ),
        };
      }
      const seen = [...showing("shown"), ...showing("artifact")];
      return seen.some(({ label, matches }) => !matches && label !== undefined)
        ? observed(
            "Localized consent and immutable approval record",
            false,
            "",
            `A chosen display language, text or binding differed (shown ${describe("shown") || "as expected"}; artifact ${describe("artifact") || "as expected"}).`
          )
        : results.every(({ accepted }) => accepted) && seen.every(({ matches }) => matches)
          ? observed(
              "Localized consent and immutable approval record",
              true,
              "Owner preference, request lookup, invalid-tag omission and default fallback preserved the exact label.",
              ""
            )
          : {
              outcome: "inconclusive" as const,
              reason: reason.rerun(
                `An accepted approval with a shown and bound label is needed to compare the chosen version (${results.filter(({ accepted }) => accepted).length} of ${results.length} requests completed approval).`
              ),
            };
    };
    // The retained consent evidence is a third surface. A target that publishes none leaves its binding unobserved, never failed.
    const retainedLabels = showing("retained");
    const language: AssertionOutcome = chosen();
    const binding = retainedDisplayBinding(
      language,
      language.outcome === "pass"
        ? retainedLabels.some(({ label, matches }) => label !== undefined && !matches)
        : accepting.some(({ renderedHtml, surfaces, expected }) =>
            pageText(renderedHtml)?.includes(expected.text) && surfaces?.retained !== undefined &&
            !sameLabel("retained", surfaces.retained, expected)
          ),
      retainedLabels.length === 0 || retainedLabels.some(({ label }) => label === undefined)
    );
    // Each vector opens its own request; immutable revisions can be scoped to that request.
    // Equal revision labels across independently staged requests are not proof that a displayed value was unbound.
    // Differing labels alone likewise do not prove what else a revision covers.
    const labelKey = ({ expected }: (typeof results)[number]) => `${expected.language}\u0000${expected.text}`;
    const sharedRevision = sharedDisplayRevisionCount(accepting);
    const labelsApproved = new Set(accepting.map(labelKey)).size;
    // AS item 34 binds EACH declaration display value shown, and these vectors vary only the source's name. The name's
    // binding therefore decides the record only where an independent reader of each approved page found no other
    // declaration-authored text on it; a page that shows more leaves those values' binding unmeasured by this case.
    const eachShownValue = (): AssertionOutcome =>
      accepting.some(({ declarationText }) => declarationText === "more-shown")
        ? {
            outcome: "not-run" as const,
            reason: reason.fixture(
              "declaration-display-values",
              "Approvals that each change one other declaration display value the final review shows (stream or field label, stream description, preset or view label or meaning), to see that value bound into the artifact, the review revision and the retained evidence; these vectors change only the source's name."
            ),
          }
        : (() => {
            const unresolved = accepting.filter(({ declarationText }) => declarationText !== "name-only");
            if (unresolved.length === 0) return binding;
            const pages = unresolved.map(({ renderedHtml, requesterLabel }) =>
              renderedHtml ? maskedRequesterHost(maskedText(readableText(renderedHtml), requesterLabel), family.client.id) : "");
            if (pages.some((page) => page === "")) {
              return {
                outcome: "not-run" as const,
                reason: reason.fixture("rendered-owner-review", "The captured final page for every approval whose declaration display inventory is unknown."),
              };
            }
            return joinWithReadings(pages.map((text) => readingPending({
              kind: "declaration-text-name-only",
              text,
              asks: "whether the source's display name is the only declaration-authored value this approved page shows (another such value needs its own observed binding check)",
              ...(binding.outcome === "pass" && { observed: binding.evidence }),
            })));
          })();
    const legacyRevisionBinding: AssertionOutcome =
      binding.outcome !== "pass"
        ? binding
        : sharedRevision > 0
          ? unscopedReviewRevisionEvidence()
          : labelsApproved < 2
            ? {
                outcome: "inconclusive" as const,
                reason: reason.rerun("Approvals under two different chosen labels are needed to see the review revision bind the label."),
              }
            : eachShownValue();
    // Only the additional AS-34c record uses these optional disposable controls. The
    // localization, direction and retained-name records keep their own observations.
    let revisionBinding = legacyRevisionBinding;
    if (binding.outcome === "pass" && sharedRevision === 0 && labelsApproved >= 2 &&
      accepting.some(({ declarationText }) => declarationText === "more-shown") && setDisplayValue) {
      const localized = await Promise.all(
        accepting.filter(({ declarationText }) => declarationText !== "name-only")
          .map(async ({ readBinding }) => await readBinding?.() ?? missingDisplayFrame())
      );
      const published = new Set<string>();
      const capture = async (change: DeclarationDisplayValueChange): Promise<DeclarationDisplayFrame> => {
        // Publication arranges a fixture. It is never a deciding observation of the final owner page.
        const accepted = await Promise.resolve().then(() => setDisplayValue.call(family.controls, change)).catch(() => null);
        if (!accepted || typeof accepted.version !== "string" || !accepted.version ||
          typeof accepted.digest !== "string" || !accepted.digest || published.has(accepted.version))
          return missingDisplayFrame();
        published.add(accepted.version);
        const approveAndRead = async (): Promise<DeclarationDisplayFrame> => {
          const request = await client.direct([selection()], { ui_locales: "en" });
          const review = await reviewFrom(family, request, {});
          if (!review.declarationDisplayBinding) return missingDisplayFrame();
          const finished = await review.finish("approve", review.revision);
          const code = callback(finished, family.client)?.get("code");
          if (!code) return missingDisplayFrame();
          if (review.retainedDisplay) await client.redeem(code).catch(() => undefined);
          return readDeclarationDisplayFrame(review);
        };
        return await decidingRun(approveAndRead).catch(() => missingDisplayFrame());
      };
      const changes: (readonly [DeclarationDisplayValueChange, DeclarationDisplayValueChange])[] = [
        [{ kind: "stream-label", text: "Fixture records" }, { kind: "stream-label", text: "Fixture entries" }],
        [{ kind: "field-label", field: FIXTURE.minimum, text: "Fixture title" },
          { kind: "field-label", field: FIXTURE.minimum, text: "Fixture heading" }],
        // The stream description the final review shows is a declaration display value too, so it needs its own one-value pair.
        [{ kind: "stream-description", text: "Fixture notes" }, { kind: "stream-description", text: "Fixture memo" }],
      ];
      // Every other declaration-authored value a localized final page showed needs its own one-value
      // pair too, or it can never be measured: a preset or view label, a field meaning, a stream
      // detail, or another stream's or field's label or description. Pairs are added only for values
      // actually shown, so a kit is never asked to publish a kind its page does not show; a shown
      // value whose kind a kit cannot publish leaves its pair unobserved and the record not run.
      // A value of kind "other" gets no pair and stays unmeasured.
      const shownValues = new Map<string, VisibleDeclarationValue>();
      for (const frame of localized)
        for (const value of frame.binding?.finalPage?.values ?? [])
          if (!shownValues.has(value.member)) shownValues.set(value.member, value);
      const coveredByFirstPairs = (value: VisibleDeclarationValue): boolean =>
        value.member === "display.name" ||
        (value.stream === FIXTURE.stream &&
          (value.kind === "stream-label" || value.kind === "stream-description" ||
            (value.kind === "field-label" && value.field === FIXTURE.minimum)));
      const pairFor = (
        value: VisibleDeclarationValue
      ): readonly [DeclarationDisplayValueChange, DeclarationDisplayValueChange] | undefined => {
        switch (value.kind) {
          case "stream-label":
            return value.stream === undefined ? undefined : [
              { kind: "stream-label", stream: value.stream, text: "Fixture other records" },
              { kind: "stream-label", stream: value.stream, text: "Fixture other entries" }];
          case "field-label":
            return value.stream === undefined || value.field === undefined ? undefined : [
              { kind: "field-label", stream: value.stream, field: value.field, text: "Fixture other title" },
              { kind: "field-label", stream: value.stream, field: value.field, text: "Fixture other heading" }];
          case "stream-description":
            return value.stream === undefined ? undefined : [
              { kind: "stream-description", stream: value.stream, text: "Fixture other notes" },
              { kind: "stream-description", stream: value.stream, text: "Fixture other memo" }];
          case "stream-detail":
            return value.stream === undefined ? undefined : [
              { kind: "stream-detail", stream: value.stream, text: "Fixture detail" },
              { kind: "stream-detail", stream: value.stream, text: "Fixture summary" }];
          case "preset-label":
            return [
              { kind: "preset-label", ...(value.preset === undefined ? {} : { preset: value.preset }), text: "Fixture preset" },
              { kind: "preset-label", ...(value.preset === undefined ? {} : { preset: value.preset }), text: "Fixture bundle" }];
          case "view-label":
            return [
              { kind: "view-label", ...(value.stream === undefined ? {} : { stream: value.stream }),
                ...(value.view === undefined ? {} : { view: value.view }), text: "Fixture view" },
              { kind: "view-label", ...(value.stream === undefined ? {} : { stream: value.stream }),
                ...(value.view === undefined ? {} : { view: value.view }), text: "Fixture lens" }];
          case "meaning":
            return [
              { kind: "meaning", ...(value.stream === undefined ? {} : { stream: value.stream }),
                ...(value.field === undefined ? {} : { field: value.field }), text: "Fixture meaning one." },
              { kind: "meaning", ...(value.stream === undefined ? {} : { stream: value.stream }),
                ...(value.field === undefined ? {} : { field: value.field }), text: "Fixture meaning two." }];
          default:
            return undefined;
        }
      };
      const paired = new Set<string>();
      for (const value of shownValues.values()) {
        if (coveredByFirstPairs(value)) continue;
        const pair = pairFor(value);
        if (!pair) continue;
        const key = JSON.stringify({ ...pair[0], text: undefined });
        if (paired.has(key)) continue;
        paired.add(key);
        changes.push(pair);
      }
      // An independently complete inventory may demonstrate that a baseline pair has no shown value to measure.
      // Do not omit any pair on an incomplete capture; it cannot establish absence.
      if (localized.length > 0 && localized.every((frame) => frame.binding?.finalPage?.complete === true)) {
        for (let index = 2; index >= 0; index--) {
          const kind = changes[index]?.[0].kind;
          if (![...shownValues.values()].some((value) => value.kind === kind && value.stream === FIXTURE.stream &&
            (kind !== "field-label" || value.field === FIXTURE.minimum))) changes.splice(index, 1);
        }
      }
      const pairs: DeclarationDisplayPair[] = [];
      // One suite source is revised between approvals. Do not parallelize A and B, or two pairs.
      for (const [baseline, varied] of changes) {
        const before = await capture(baseline);
        const after = await capture(varied);
        pairs.push({ baseline: { change: baseline, frame: before }, varied: { change: varied, frame: after } });
      }
      const result = judgeDeclarationDisplayBinding(localized, pairs, FIXTURE.stream);
      if (result === "bound") {
        revisionBinding = observed("One-value declaration approval comparisons", true,
          "Each independently observed declaration value was bound to its approved revision and separately retained consent record.", "");
      } else if (result === "page-or-record-unobserved" || result === "shown-value-unmeasured") {
        revisionBinding = {
          outcome: "not-run",
          reason: reason.fixture("declaration-display-values",
            "Complete independent final-page readings and one-value approval pairs with independently retained values for every declaration-authored value shown."),
        };
      } else if (result === "unchanged-review-revision") {
        // capture() stages new requests for A and B; equal opaque labels need evidence from one review scope.
        revisionBinding = unscopedReviewRevisionEvidence();
      } else {
        const contrasts = {
          "approved-value-differs": "An approved artifact did not bind a declaration value independently observed on its final page.",
          "retained-value-differs": "The exact grant's retained record did not bind a declaration value independently observed on its final page.",
          "retained-revision-differs": "The owner's retained record identified a different approval revision.",
        } as const;
        revisionBinding = observed("One-value declaration approval comparisons", false, "", contrasts[result]);
      }
    }
    // Core 2550: the AS does not reject a request solely because a requested language is unsupported. An entry that
    // refused a request whose tags are all well formed refused it for its language. An entry's refusal of a malformed tag
    // falls under Core 1073 ("The AS ignores each tag it cannot parse"), which has no numbered record: it is kept as
    // context in the detail and does not decide this record.
    const wellFormed = (locale: string) => locale.split(" ").every((tag) => /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u.test(tag));
    const refusedBy = (selected: (locale: string) => boolean) =>
      results.flatMap(({ locale, entryRefusals }) =>
        selected(locale)
          ? entryRefusals.map(
              ({ entry, status, errorCode }) =>
                `${entry} answered HTTP ${status}${errorCode ? ` ${errorCode}` : ""} to a request with ui_locales "${locale}"`
            )
          : []
      );
    const refusedEntries = refusedBy(wellFormed);
    const malformedContext = refusedBy((locale) => !wellFormed(locale));
    const noRejection: AssertionOutcome =
      refusedEntries.length > 0
        ? observed(
            "Each entry's answer to requests with well-formed but unsupported ui_locales tags",
            false,
            "",
            `${refusedEntries.join("; ")}. Core 2550 does not let the AS reject a request solely because a requested language is unsupported.`
          )
        : results.every(({ accepted }) => accepted)
          ? observed(
              "Each entry's answer to requests with well-formed but unsupported ui_locales tags",
              true,
              `Every entry accepted the requests whose tags are well formed but unsupported.${malformedContext.length > 0 ? ` Context, not judged here (Core 1073): ${malformedContext.join("; ")}.` : ""}`,
              ""
            )
          : language;
    const direction = directionVerdict(
      results.some(({ directional }) => directional === false)
        ? false
        : results.every(({ directional }) => directional === true) || undefined
    );
    // Core 1075 (6.5-2): an AS that supports ui_locales SHOULD publish ui_locales_supported. Support is observed here: a
    // request whose preference list names a language other than the default moved the shown label to that language.
    const uiLocalesVerdict = uiLocalesSupportedVerdict(
      // A vector that also carries an owner language choice cannot show the ui_locales parameter's own effect.
      results.filter(({ ownerLanguage }) => ownerLanguage === undefined).map(({ accepted, locale, expected, surfaces, renderedHtml }) => ({
        accepted,
        locale,
        language: expected.language,
        // The language the AS chose is the tag on the label its review states (the artifact); the owner page marks no language
        // of its own, so the page supplies the text the owner was shown, which must be that label's text.
        shown: surfaces?.artifact,
        interfaceLanguage: screenLanguage(renderedHtml),
        matched:
          surfaces !== undefined &&
          isDeepStrictEqual(surfaces.artifact, expected) &&
          surfaces.shown?.text === expected.text,
      })),
      "FR",
      (await discovery(family)).ui_locales_supported
    );
    return {
      byRecord: {
        ...Object.fromEntries(LOCALIZED_DISPLAY_RECORDS.map((id) => [id, language])),
        "6.5-2": uiLocalesVerdict,
        "6.R1081-1": defaultDisplayLabelVerdict(
          results
            .filter(({ locale }) => locale === "" || locale === "eo" || locale === "zz-ZZ")
            .map((row) => ({
              locale: row.locale,
              expected: row.expected,
              shown: row.surfaces?.shown,
              artifact: row.surfaces?.artifact,
              renderedHtml: row.renderedHtml,
              accepted: row.accepted,
            }))
        ),
        "AS-34b": noRejection,
        "AS-34c": revisionBinding,
        "7.2-12": binding,
        "6.5-5": direction,
      },
    };
  }),

  {
    ...defineAuthorizationCase(
      [
        "AS-45",
        "6.R1286-1",
        "6.R1288-1",
        "6.R1290-1",
        "6.R1291-1",
        "6.R1292-1",
        "6.R1293-1",
        "6.R1294-1",
        "6.R1295-1",
        "6.R1297-1",
        "6.R1298-1",
        "6.R1299-1",
      ],
      "post-ending-disclosure",
      async (family) => {
        const client = await oauth(family);
        const limited = await reviewFrom(family, await client.direct([selection({ retention: RETENTION })]));
        const unlimited = await reviewFrom(family, await client.direct([selection()]));
        const limitedRows = requiredObservation(
          limited.shown?.disclosureStatements ?? limited.disclosureStatements,
          reason.fixture(
            "consent-retention-variants",
            "Captured rendered owner disclosure for the grant with a retention limit"
          )
        );
        const unlimitedRows = requiredObservation(
          unlimited.shown?.disclosureStatements ?? unlimited.disclosureStatements,
          reason.fixture(
            "consent-retention-variants",
            "Captured rendered owner disclosure for the grant without a retention limit"
          )
        );
        const bothReviews = [limitedRows, unlimitedRows];
        const suiteLimitedRows = suiteOnlyReviewRows(limitedRows);
        const suiteUnlimitedRows = suiteOnlyReviewRows(unlimitedRows);
        const suiteLimited = limitedRetentionWording(suiteLimitedRows);
        const suiteUnlimited = unlimitedRetentionWording(suiteUnlimitedRows);
        const limitedWording = limitedRetentionWording(limitedRows);
        const unlimitedWording = unlimitedRetentionWording(unlimitedRows);
        const held = HELD_WORDING.map((rule) => {
          const reviewed = rule.facet === "outage-keeps-indefinitely" ? [unlimitedRows] : [limitedRows, unlimitedRows];
          return { rule, wording: combineWording(reviewed.map((rows) => heldFacet(rows, rule))),
            suiteWording: combineWording(reviewed.map((rows) => heldFacet(suiteOnlyReviewRows(rows), rule))) };
        });
        const heldSummary = combineWording([
          ...held.map(({ wording }) => wording),
          limitedWording.duration,
          limitedWording.disposal,
          unlimitedWording.stated,
          unlimitedWording.decline,
        ]);
        const suiteSummary = combineWording([
          ...held.map(({ suiteWording }) => suiteWording), suiteLimited.duration, suiteLimited.disposal,
          suiteUnlimited.stated, suiteUnlimited.decline,
        ]);
        return {
          byRecord: {
            "AS-45": recognisedWordingOutcome(
              heldSummary, suiteSummary,
              "post-ending data use, erasure and the applicable retention terms",
              { facets: HELD_FACETS, reviews: bothReviews }
            ),
            // The section must convey what happens, not merely carry a familiar facet label.
            "6.R1286-1": recognisedWordingOutcome(heldSummary, suiteSummary, "what happens to held data after the grant ends", { facets: HELD_FACETS, reviews: bothReviews }),
            ...Object.fromEntries(
              held.map(({ rule, wording, suiteWording }) => [rule.record, recognisedWordingOutcome(wording, suiteWording, rule.topic,
                { facets: [rule.facet], reviews: rule.facet === "outage-keeps-indefinitely" ? [unlimitedRows] : bothReviews })])
            ),
            // Core 6.R1290-1: a stated retention limit, or no stated limit with keeping until a deletion request.
            "6.R1290-1": recognisedWordingOutcome(
              combineWording([limitedWording.duration, limitedWording.disposal, unlimitedWording.stated]),
              combineWording([suiteLimited.duration, suiteLimited.disposal, suiteUnlimited.stated]),
              "the stated retention limit or keeping until a deletion request when no limit is stated",
              { facets: ["retention-limit-bounds", "no-retention-limit"], reviews: bothReviews }
            ),
            // Core 6.R1298-1: the owner can decline a grant that states no retention limit, and a stated limit bounds keeping.
            "6.R1298-1": recognisedWordingOutcome(
              combineWording([limitedWording.duration, unlimitedWording.decline]),
              combineWording([suiteLimited.duration, suiteUnlimited.decline]),
              "the retention limit binding the app and the owner's ability to decline a grant that states no limit",
              { facets: ["retention-limit-bounds", "no-retention-limit", "owner-can-decline-unlimited"], reviews: bothReviews }
            ),
            // Core 6.R1299-1: the "if" is part of the statement (Core 1652 shows it in an example); the AS cannot know
            // whether the app offers deletion, so both reviews state it, and both clauses are adjudicated in full.
            "6.R1299-1": recognisedWordingOutcome(
              combineWording([deletionInstructionWording(limitedRows), deletionInstructionWording(unlimitedRows)]),
              combineWording([deletionInstructionWording(suiteLimitedRows), deletionInstructionWording(suiteUnlimitedRows)]),
              "that, if the client offers deletion, choosing it inside the client binds it at once as an instruction, not instant physical deletion",
              { facets: ["offered-deletion-instruction"], reviews: bothReviews }
            ),
          },
        };
      }
    ),
    verdict: "per-record" as const,
  },

  defineAuthorizationCase(["5.10-8"], "inert-client-review-text", async (family) => {
    const client = await oauth(family);
    // One text per sink, so the escaped form of each must appear on its own; copies of one text could all come from a single sink.
    const sinks = {
      name: "Reader & <Club>",
      purpose: "Fiction & <history>",
      claim: "A promise & <note>",
    } as const;
    const detail = selection({
      purpose_description: sinks.purpose,
      client_claims: { commitments: [sinks.claim] },
    });
    const review = await reviewFrom(
      family,
      await client.direct([detail], {
        client_display: JSON.stringify({ name: sinks.name }),
      })
    );
    const html = requiredObservation(
      review.renderedHtml,
      reason.fixture("rendered-owner-review", "Captured HTML consent output")
    );
    const source = "Captured final owner review for client-supplied text";
    const values = Object.values(sinks);
    if (containsLiveReviewProbe(html, values)) {
      return observed(source, false, "", "A submitted review value was interpreted as a live HTML element.");
    }
    const visible = renderedConsentText(html);
    // Core's metadata resolution puts a registered name before the inline one, so a review that shows the name the suite
    // registered owes nothing for the inline name. The per-sink case registers a client under the probe name itself.
    const { registeredName } = family.client;
    const owed = registeredName !== undefined && visible.includes(registeredName) ? [sinks.purpose, sinks.claim] : values;
    if (owed.every((value) => containsInertReviewProbe(visible, value))) {
      return observed(
        source,
        true,
        owed === values
          ? "The submitted requester name, purpose and claim were observed as inert text."
          : "The submitted purpose and claim were observed as inert text; the review shows the client's registered name.",
        ""
      );
    }
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "rendered-client-text-safety",
        "Decisive captured text or markup for the requester name, purpose and claim on the final owner review"
      ),
    };
  }),

  // Entry matching and callback binding decide AS-52b. An optional noninteractive mode needs its own support evidence.
  defineAuthorizationCase(["AS-52a", "AS-52b", "AS-52c"], "owner-independent-entry-points", async (family) => {
    // Entry-point equality has no view in its duty (Core 1236), so no suggested view is named: every request below
    // (both arms of each comparison) selects the same fields directly.
    const matchDetail = viewlessMatchingDetail();
    const client = await oauth(family);
    // Core 6.12 binds every supported entry point; PAR is one only when the target offers it.
    const entries = entryArms(client);
    const metadata = await discovery(family);
    const declaresNoninteractive =
      Array.isArray(metadata.prompt_values_supported) && metadata.prompt_values_supported.includes("none");
    let matchedEntries = true;
    let unproven = false;
    const entryAnswers: string[] = [];
    for (const entry of entries) {
      // biome-ignore lint/performance/noAwaitInLoops: The paired exchanges share one owner fixture.
      const { first: trial, mask } = await decidingRun(() => controlPair(family, entry, matchDetail));
      const ineligible = await decidingRun(() =>
        comparison(family, "no-instance", entry, matchDetail, false, undefined, true)
      );
      unproven ||= !mask.stable;
      // What the entry answered at each step, for the owner whose state is ordinary and for the one with no eligible
      // instance: the reason a mismatch is reported names these, so a failure is read from the replies.
      const steps = (pre: typeof trial.pre) =>
        `PAR ${pre.receipt?.status ?? "-"}, open ${pre.prior.status}${pre.prior.headers.location ? " with a redirect" : ""}, reopen ${pre.consumed?.status ?? "-"}`;
      entryAnswers.push(`${entry}: ordinary owner ${steps(trial.pre)}; no eligible instance ${steps(ineligible.pre)}`);
      // The rule is equivalence across owner states (Core 1236: "equivalent pre-authentication status, response structure,
      // redirects, headers, and transaction-state behavior"), which `samePre` compares for every step, the reopen
      // included. What it needs besides is an entry that sends the owner on: any redirect status (RFC 9110 section 15.4;
      // a broker's sign-in page may answer 307), and for PAR the 201 the pushed-request binding requires. Core states no
      // single-use rule for a request URI, so a reopen answering 400 is not required: an owner who reloads the page
      // before deciding must still be sent on.
      matchedEntries &&=
        isRedirectStatus(trial.pre.prior.status) &&
        (entry === "direct" || trial.pre.receipt?.status === 201) &&
        samePre(mask, trial, ineligible);
    }
    const setEligibility = requiredObservation(
      family.controls?.setEligibility,
      reason.control("controls.setEligibility", "Isolated owner eligibility control")
    );
    const withoutOwner = async (eligibility: OwnerEligibility, hint = false) => {
      await setEligibility(eligibility);
      const response = await decidingRun(() =>
        client.direct([matchDetail], {
          prompt: "none",
          ...(hint ? { login_hint: "fictional-owner" } : {}),
        }, undefined, "signed-out")
      );
      const returned = callback(response, family.client);
      const error = returned?.get("error") ?? "";
      const location = response.headers.get("location");
      const target = location ? URL.parse(location, family.metadataUrl) : null;
      return {
        // What Core 1236 binds across protected owner states: the status, where the answer goes, and the error it
        // names. Per-request headers and values (Date, request ids, state) MAY differ and are not compared.
        answer: {
          status: response.status,
          target: target ? `${target.origin}${target.pathname}` : null,
          error: returned?.get("error") ?? null,
          description: returned?.get("error_description") ?? null,
        },
        answered: response.status !== 429 && response.status < 500 && response.status >= 200,
        response: await capture(family, response),
        interaction: [
          "login_required",
          "interaction_required",
          "consent_required",
          "account_selection_required",
        ].includes(error),
      };
    };
    const missing = await withoutOwner("eligible");
    const missingAgain = await withoutOwner("eligible");
    const absent = await withoutOwner("no-instance");
    const hinted = await withoutOwner("eligible", true);
    const callbackRejected = await decidingRun(() =>
      client.direct([matchDetail], {
        redirect_uri: "https://unregistered.conformance.invalid/",
      }, undefined, "signed-out")
    );
    const noninteractive = [missing, absent, hinted];
    const promptMask = exchangeMask(missing.response, missingAgain.response);
    const interactionRequired =
      noninteractive.every(({ interaction }) => interaction) &&
      isDeepStrictEqual(missing.answer, absent.answer) &&
      isDeepStrictEqual(missing.answer, hinted.answer);
    const location = callbackRejected.headers.get("location");
    const redirect = location && URL.parse(location, family.metadataUrl);
    const rejectedOnServer = await terminalCallbackRefusal(callbackRejected);
    const usedInvalidCallback =
      callbackRejected.status >= 300 &&
      callbackRejected.status < 400 &&
      redirect &&
      redirect.origin === "https://unregistered.conformance.invalid";
    const noninteractiveUnproven = !promptMask.stable && (declaresNoninteractive || noninteractive.some(({ interaction }) => interaction));
    const source = "PAR, callback validation and noninteractive authorization";
    const undecided = (lacks: string): AssertionOutcome => ({
      outcome: "inconclusive" as const,
      reason: reason.rerun(lacks),
    });
    const entryVerdict = observed(
      source,
      matchedEntries,
      "The ordinary entries matched.",
      `Protected state changed an ordinary entry exchange, or an entry answered other than expected (${entryAnswers.join("; ")}).`
    );
    const promptSupported = declaresNoninteractive || noninteractive.some(({ interaction }) => interaction);
    // Core 1236 binds "every supported entry point"; prompt=none is not required (metadata publishes no
    // prompt_values_supported). Where the AS does not support a noninteractive mode, POST /authorize is the entry point:
    // the matched pairs above show the protected owner state does not change what the client sees before the owner
    // authenticates, and that the owner-dependent outcome is reached only in the authenticated review.
    const promptVerdict = promptSupported
      ? noninteractive.every(({ answered }) => answered)
        ? observed(
            source,
            interactionRequired,
            "Supported noninteractive requests deferred to review.",
            "A supported noninteractive request resolved protected owner state or did not defer to review."
          )
        : undecided("A deciding noninteractive exchange on a binding that supports prompt=none.")
      : !noninteractive.every(({ answered }) => answered)
        ? undecided("A deciding answer from the authorization endpoint to the noninteractive probe (it answered HTTP 429 or 5xx).")
        : observed(
          source,
          matchedEntries,
          "The authorization endpoint (the supported entry point; no prompt=none is published) answered identically across owner states and deferred owner-dependent resolution to authenticated review.",
          "Protected owner state changed what the client saw at a supported entry point."
        );
    // An entry that sends the owner to sign in first (a sign-in page in front of the review) cannot show the refusal before sign-in, and Core 1220
    // lets the AS validate the binding later: the owner's own open of the request is the first place the refusal can be
    // seen. Open it as the owner would. The server refusing it (a client error) with nothing released to the callback is
    // the terminal refusal; a review shown for a callback the client never registered is not.
    const ownerOpened =
      usedInvalidCallback || rejectedOnServer || !redirect
        ? undefined
        : await openedByOwner(family, callbackRejected);
    const bindingVerdict =
      ownerOpened === "reviewed"
        ? observed(
            source,
            false,
            "",
            "The owner was shown a review for a request whose callback the client never registered."
          )
        : ownerOpened === "refused"
          ? observed(
              source,
              true,
              "The owner's open of the request was refused by the server and nothing was released to the callback.",
              ""
            )
          : usedInvalidCallback || rejectedOnServer
        ? observed(
            source,
            !usedInvalidCallback,
            "The server gave a terminal refusal without redirecting the client.",
            "The server redirected to the unregistered callback."
          )
        : undecided(
            "A terminal callback refusal, or an observed redirect to the supplied invalid callback. An intermediate sign-in or review page is not terminal evidence."
          );
    return {
      byRecord: {
        "AS-52a": pairVerdict(matchedEntries ? promptVerdict : entryVerdict, unproven || noninteractiveUnproven),
        "AS-52b": pairVerdict(matchedEntries ? bindingVerdict : entryVerdict, unproven),
        "AS-52c": pairVerdict(promptVerdict, noninteractiveUnproven),
      },
    };
  }),

  defineAuthorizationCase(["6.12-29", "6.12-31"], "equivalent-refusal-transcripts", async (family) => {
    // Equivalent transcripts have no view in their duty, so neither arm names a suggested view (Core 916: views are
    // advisory and the review may decline one). Both arms select the same fields directly.
    const matchDetail = viewlessMatchingDetail();
    // The first entry the metadata offers: direct unless the target requires PAR, so the arm's label is the entry used.
    const [entry = "pushed"] = entryArms(await oauth(family));
    const { first: decline, mask } = await decidingRun(() => controlPair(family, entry, matchDetail));
    // The no-instance arm's review answer is the product's answer to that owner state (its sibling arm reviews the same
    // request on the same source), so a review that answers an error is compared, not set aside as unattributable.
    const ineligible = await decidingRun(() =>
      comparison(family, "no-instance", entry, matchDetail, false, undefined, true)
    );
    return pairVerdict(
      observed(
        "Paired in-process client exchanges timed with the monotonic clock",
        decline.denied &&
          ineligible.denied &&
          samePre(mask, decline, ineligible) &&
          sameTerminal(mask, decline, ineligible),
        `Status, headers, body, callback and transaction observations match. In-process staging ${decline.stagedMs.toFixed(2)}/${ineligible.stagedMs.toFixed(2)} ms and completion ${decline.completedMs.toFixed(2)}/${ineligible.completedMs.toFixed(2)} ms (decline/ineligible).`,
        ineligible.reviewRefusedStatus === undefined
          ? "The client observed a difference between ineligibility and ordinary owner refusal."
          : `For the owner with no eligible instance, the owner's review answered HTTP ${ineligible.reviewRefusedStatus} and no review was shown. The client received no authorization response, where an ordinary owner refusal returns an access_denied callback (Core 1235).`
      ),
      !mask.stable
    );
  }),

  {
    ...defineAuthorizationCase(["AS-27d"], "owner-declaration-failure-is-eligibility", async (family) => {
      // Core 2543: the duty is about a failure that depends on a declaration accepted privately for the owner. A target whose
      // acceptance is public refuses that request to the client before any review (Core 1222), which is no violation, so only
      // a target whose acceptance is the owner's own can show one.
      const acceptance = requiredObservation(
        family.declarationAcceptance,
        reason.input("declaration-acceptance", ACCEPTANCE_INPUT)
      );
      const entries = entryArms(await oauth(family));
      // The declared scope only says where to look. A target that declares public acceptance but takes a request into the
      // owner's review has private acceptance in fact for that entry, and the case judges what that review shows, as the
      // refusal duties do for a declaration-dependent request the AS accepted (judgeRefusals). A target that declares
      // public acceptance and refuses the request before review is consistent with its declaration (Core 1222), but only
      // while the refusal is the same for every owner: a refusal that differs with the owner's own state carries a reason
      // the declaration cannot make public. Every entry is probed; no entry's probe decides for another.
      //
      // The owner's state is not changed. The variant is a time_range on a stream whose declaration has no
      // consent_time_field: a failure that only the declaration decides (Core 1200), which Core 1214 defers to the owner's
      // review whenever the owner's acceptance of the declaration is private. It is matched with a time_range the declaration
      // supports, declined by the owner. What the client sees must not differ.
      let matches = true;
      let unproven = false;
      let reviewedAny = false;
      let refusedAtReview: number | undefined;
      let privateRefusalOn: string | undefined;
      let maskedLeakOn: string | undefined;
      let unstableRefusal = false;
      for (const entry of entries) {
        // biome-ignore lint/performance/noAwaitInLoops: Record the control before sending the matched variant.
        const { first: control, mask } = await controlPair(family, entry, instantDetail, true);
        const owner = await decidingRun(() =>
          comparison(family, "eligible", entry, untimedDetail, true, undefined, true)
        );
        const refusedBeforeReview = owner.terminal === undefined && owner.reviewRefusedStatus === undefined;
        if (acceptance.scope === "public" && refusedBeforeReview) {
          // Refused to the client before any review, as a public declaration allows. The refusal is compared across owner
          // states, with a same-owner repeat marking what varies per request: a reason that follows the owner is private.
          const repeat = await decidingRun(() =>
            comparison(family, "eligible", entry, untimedDetail, true, undefined, true)
          );
          const other = await decidingRun(() =>
            comparison(family, "no-instance", entry, untimedDetail, true, undefined, true)
          );
          // A refusal that is not the same on two identical requests by the same owner, apart from the members named in
          // PER_REQUEST_HEADERS and PER_REQUEST_MEMBERS, is no baseline: it cannot show that the owner's state is what moved it.
          // A masked value may differ between requests but must not carry an identifier the suite holds for the client or the
          // source: that would be a reason the comparison set aside.
          const known = [family.client.id, FIXTURE.source];
          const carried = [owner, repeat, other]
            .flatMap((trial) => REFUSAL_PARTS.map((part) => maskedValueLeaks(trial.pre[part], known)))
            .find((id) => id !== undefined);
          if (carried !== undefined) {
            maskedLeakOn ??= entry;
            continue;
          }
          if (!sameRefusal(owner, repeat)) {
            unstableRefusal = true;
            continue;
          }
          if (!sameRefusal(owner, other)) {
            privateRefusalOn ??= entry;
          }
          continue;
        }
        reviewedAny = true;
        unproven ||= !mask.stable;
        refusedAtReview ??= owner.reviewRefusedStatus;
        matches &&=
          control.denied &&
          owner.denied &&
          (entry === "direct" || owner.pre.receipt?.status === 201) &&
          // Before review the client sees what it sees for an eligible owner, so no declaration-specific reason reached it.
          samePre(mask, control, owner) &&
          sameTerminal(mask, control, owner) &&
          // An optional explanation, when shown, stays on the owner-facing surface.
          !(owner.ownerExplanation && JSON.stringify([owner.pre, owner.terminal]).includes(owner.ownerExplanation));
      }
      if (maskedLeakOn !== undefined) {
        return observed(
          "The same request refused to the client before review, for an eligible owner and for an owner with no eligible instance",
          false,
          "",
          `The ${maskedLeakOn} entry refused the declaration-dependent request before review with a per-request header or member (a request or trace identifier, an RFC 9457 instance) whose value carries the client or source identifier the suite sent. A per-request value may differ between requests; it may not encode who or what the request was about (Core 1236).`
        );
      }
      if (privateRefusalOn !== undefined) {
        return observed(
          "The same request refused to the client before review, for an eligible owner and for an owner with no eligible instance",
          false,
          "",
          `The target declares public acceptance, and the ${privateRefusalOn} entry refused the declaration-dependent request before review with a client-visible answer that differs with the owner's own state, so the reason is not one a public declaration makes visible (Core 1214, 1222).`
        );
      }
      if (unstableRefusal && !reviewedAny) {
        return {
          outcome: "inconclusive" as const,
          reason: reason.rerun(
            "A refusal that is the same on two identical requests by the same owner (apart from the request identifiers and answer time); this product's refusal differed between them, so it is no baseline for comparing owners"
          ),
        };
      }
      established(
        reviewedAny || acceptance.scope === "owner",
        reason.fixture(
          "owner-accepted-declaration",
          "A fixture source whose declaration is accepted for the owner alone (Core 1214), the only acceptance whose failure the client must not see; this target declares public acceptance, refused the request before any owner review on every entry, and gave every owner the same refusal"
        )
      );
      return pairVerdict(
        observed(
          "Matched time-range requests, one the declaration cannot support, for an owner whose state did not change",
          matches,
          "The client observed the same PAR, interaction and callback as for an ordinary owner decline. The comparison varies the owner's eligibility on one source, one declaration version and each entry point; a reason that varies by another source instance or declaration version is not probed.",
          refusedAtReview === undefined
            ? "The client saw a reason that differs from an ordinary owner decline."
            : `The owner's review of the request answered HTTP ${refusedAtReview} and no review was shown, so the owner could not conclude it. The client received no authorization response at all: no code, no error and no access_denied callback like an ordinary owner decline's (the dead end; Core 53, 1228, 1232).`
        ),
        unproven || unstableRefusal
      );
    }),
    ownerAcceptsDeclaration: true as const,
  },

  {
    ...defineAuthorizationCase(
      ["AS-56a", "AS-56b", "AS-56c", "AS-56d"],
      "independent-recipient-disclosure",
      async (family) => {
        const client = await oauth(family);
        // Core 2572 item 56 and Core 1118: this version defines no processing permission for independent-recipient
        // disclosure, so a request for one is an unsupported permission. The closed rules (Core 1126) refuse it with
        // invalid_authorization_details and issue no ordinary grant in its place. That holds whatever the AS advertises,
        // so it is judged here, not reported Not applicable.
        const entries = entryPointsOf(client);
        const sendEach = (details: readonly unknown[]) =>
          Promise.all(entries.map((entry) => sendOn(client, entry, details)));
        const sentControl = await sendEach([selection({ processing_permissions: [] })]);
        const sentProbe = await sendEach([selection({ processing_permissions: [INDEPENDENT_RECIPIENT_PERMISSION] })]);
        // Each request is judged by its final answer, once the owner has approved it (Core 1218): a code is an acceptance,
        // invalid_authorization_details is the closed-rules refusal, and a receipt or a sign-in redirect decides nothing.
        // A refused control is a Core 1116 question, not item 56's: without it the refusal cannot be tied to the permission.
        const { decisions, controlResponses, probeResponses } = await decideSentRefusals(family, sentControl, [
          sentProbe,
        ]);
        const exchanges = await exchangeEvidence(...controlResponses, ...(probeResponses[0] ?? []));
        const closedRules = closedRulesVerdict(
          refusalOutcome(
            decisions,
            [0],
            "Authorization request for a processing permission that covers independent-recipient disclosure"
          )
        );
        // The closed-rules probe runs first, so a review the target cannot show leaves AS-56d judged.
        const disclosureReview = family.review
          ? await reviewFrom(family, await client.direct([selection()]))
          : undefined;
        const rows = disclosureReview?.shown?.disclosureStatements ?? disclosureReview?.disclosureStatements;
        // Each record keeps its own missing input: AS-56d reads no review row, so a review with none does not block it.
        // Each review record is judged on its own statement: a review that omits the restriction has not thereby
        // claimed technical prevention (AS-56c), and vice versa.
        const reviewSource = "Final owner review for ordinary access";
        const noReview: AssertionOutcome = {
          outcome: "not-run" as const,
          reason: reason.fixture(
            "rendered-owner-disclosure",
            "Captured rendered owner disclosure for independent recipients and processors"
          ),
        };
        const restriction = rows
          ? recognisedWordingOutcome(
              recipientWording(rows), recipientWording(suiteOnlyReviewRows(rows)),
              "that ordinary access confers no independent-recipient disclosure authority",
              { facets: ["independent-recipient-restriction"], reviews: [rows] },
              reviewSource
            )
          : noReview;
        const processors = rows
          ? recognisedWordingOutcome(
              processorWording(rows), processorWording(suiteOnlyReviewRows(rows)),
              "the distinction for processors acting on the app's behalf",
              { facets: ["processor-acting-for-client"], reviews: [rows] },
              reviewSource
            )
          : noReview;
        const noPreventionClaim: AssertionOutcome = rows
          ? noTechnicalPreventionVerdict(rows, disclosureReview?.semanticReview?.independentRecipient)
          : noReview;
        return {
          byRecord: {
            "AS-56a": restriction,
            "AS-56b": processors,
            "AS-56c": noPreventionClaim,
            "AS-56d": withExchangeEvidence(closedRules, exchanges),
          },
        };
      }
    ),
    verdict: "per-record" as const,
  },

  {
    ...defineAuthorizationCase(["AS-57a", "AS-57b"], "matched-private-selection-variants", async (family) => {
      const matchDetail = await matchingDetail(family);
      let matches = true;
      let unproven = false;
      let unfinished = false;
      let acceptancePrivate: number | undefined;
      const trials: MatchedStatusTrials[] = [];
      const inventory = family.privacyStatusChannels;
      const entryPoints = entryArms(await oauth(family));
      for (const entryPoint of entryPoints) {
        // biome-ignore lint/performance/noAwaitInLoops: Record the control before changing the same owner fixture.
        const { first: decline, mask } = await decidingRun(() =>
          controlPair(family, entryPoint, matchDetail, false, inventory)
        );
        unproven ||= !mask.stable;
        for (const variant of variants) {
          // The existing comparison tries the ordinary owner deny after a refused review. Only the final
          // callback can be compared with the matched control; the owner response is not a client answer.
          // biome-ignore lint/performance/noAwaitInLoops: Record each private variant on the same owner fixture.
          const privateTrial = await decidingRun(() =>
            comparison(family, variant, entryPoint, matchDetail, false, inventory, true)
          );
          if (variant === "declaration-acceptance") {
            // The privacy premise, on the server this variant was arranged on: "stream absent" is not public invalidity
            // only if the declaration cannot be had without a credential (Core 1214, 1222). One request with none settles it.
            const publicAnswer = family.publicDeclaration
              ? await decidingRun(async () => family.publicDeclaration?.(FIXTURE.stream))
              : undefined;
            acceptancePrivate = publicAnswer?.status;
          }
          const terminal = matchedAuthorizationTerminal(decline.terminal, privateTrial.terminal, () =>
            sameTerminal(mask, decline, privateTrial)
          );
          if (terminal === "unobserved") {
            unfinished = true;
            continue;
          }
          trials.push([decline, privateTrial]);
          matches &&=
            decline.denied &&
            privateTrial.denied &&
            !(
              privateTrial.ownerExplanation &&
              JSON.stringify(privateTrial.terminal).includes(privateTrial.ownerExplanation)
            ) &&
            samePre(mask, decline, privateTrial) &&
            terminal === "same";
        }
      }
      // A stream absent from a declaration the public can read is public invalidity, not a private acceptance step: the
      // comparison then decides nothing about privacy, so it is not counted.
      const premiseHolds = acceptancePrivate === 401 || acceptancePrivate === 403;
      const exchanges: AssertionOutcome = unfinished && matches
        ? {
            outcome: "not-run",
            reason: reason.fixture(
              "matched-owner-deny-callback",
              "The matched owner decline or the variant did not yield a final recorded client callback."
            ),
          }
        : pairVerdict(
            observed(
              "Matched direct and pushed owner interactions",
              matches,
              "Private declaration acceptance, time capability and view availability all matched owner refusal.",
              "A private declaration, time or view variant changed the recorded client-visible transcript."
            ),
            unproven || (!matches && !premiseHolds)
          );
      return {
        byRecord: {
          "AS-57a": exchanges,
          "AS-57b": withStatusChannelVerdict(exchanges, statusChannelVerdict(inventory, trials)),
        },
      };
    }),
    verdict: "per-record" as const,
  },

  // The trust status and the logo are separate observations of two owner reviews, so each record gets its own outcome.
  // The two domain-control records judge a third review: a client whose identity the AS verified by domain control (a
  // hosted client the target publishes). A target with no such client leaves them Not run naming the input.
  {
    ...defineAuthorizationCase(
      ["6.R1032-1", "6.R1034-1", "6.R1033-1-m", "6.R1033-2"],
      "trust-signal-and-logo-rendering",
      async (family) => {
        const ask = requireIdentityClient(family);
        const logo = "https://logo.conformance.invalid/uncached.png";

        const noClient = reason.fixture(
          "registered-client-per-identity-state",
          "A registered client in each requester identity state: one with a positive registry trust signal, one without"
        );
        const reviewAs = async (state: IdentityState, logoUri = logo) => {
          const as = requiredObservation(await clientInState(family, ask, state), noClient);
          const asClient = await oauth(as.family);
          const display = JSON.stringify({ name: "Fixture Reader", logo_uri: logoUri });
          return reviewFrom(as.family, await asClient.direct([selection()], { client_display: display }));
        };
        const trusted = await reviewAs({ sources: ["registration"], trusted: true });
        const unverified = await reviewAs({ sources: [], trusted: false });
        // Core 1032 fixes only that a positive signal renders as its own status and that an unsignalled client does not
        // get that status. The wording and markup of either page are the AS's own; the unverified indicator is a SHOULD.
        const trustStatus = trustStatusVerdict({
          trustedHtml: trusted.renderedHtml,
          unverifiedHtml: unverified.renderedHtml,
          trustedIndicator: trusted.shown?.positiveTrustIndicator,
          unverifiedIndicator: unverified.shown?.positiveTrustIndicator,
        });
        const logoStatus = unapprovedLogoVerdict(unverified.renderedHtml, logo, unverified.assetTrace);
        // The hosted client's document is the only way this suite has to a client the AS verified by domain control. A
        // refusal of that client stops only these two records: AS-50a judges the admission itself, and the trust and logo
        // records above do not depend on it.
        const hosted = family.hostedClients?.valid;
        const domainControl = hosted
          ? await (async () => {
              const asHosted: AuthorizationFamily = Object.create(family, { client: { value: hosted, enumerable: true } });
              try {
                const review = await reviewFrom(asHosted, await (await oauth(asHosted)).direct([selection()]));
                return domainControlVerdicts({
                  host: new URL(hosted.id).hostname,
                  html: review.renderedHtml,
                  indicator: review.shown?.positiveTrustIndicator,
                  approvedIndicator: trusted.shown?.positiveTrustIndicator,
                });
              } catch (error) {
                if (isStop(error)) {
                  return undefined;
                }
                // The trust and logo records above are already decided; a harness failure in this third review is
                // charged to the two records it judges; the diagnostic stays private and does not void the other two.
                const failed = {
                  outcome: "error" as const,
                  reason: reason.suiteError(
                    "The hosted-client review did not complete."
                  ),
                };
                return { "6.R1033-1-m": failed, "6.R1033-2": failed };
              }
            })()
          : undefined;
        const hostedNeed = reason.control(
          "hostedClients",
          "A hosted client the AS admits and verifies by domain control (a client ID metadata document), whose owner review it shows"
        );
        return {
          byRecord: {
            "6.R1032-1": trustStatus,
            "6.R1034-1": logoStatus,
            ...(domainControl ?? {
              "6.R1033-1-m": { outcome: "not-run" as const, reason: hostedNeed },
              "6.R1033-2": { outcome: "not-run" as const, reason: hostedNeed },
            }),
          },
        };
      }
    ),
    verdict: "per-record" as const,
  },

  // Each recommendation uses the owner-facing capture and does not infer display from submitted or issued metadata.
  {
    ...defineAuthorizationCase(
      ["6.1-7", "6.1-8", "6.1-12", "6.L1032-1", "6.L1034-1"],
      "observable-requester-presentation",
      async (family) => {
        const ask = requireIdentityClient(family);
        const as = requiredObservation(
          await clientInState(family, ask, { sources: [], trusted: false }),
          reason.fixture(
            "registered-client-without-identity",
            "A registered client that carries no authorized requester name"
          )
        );
        const client = await oauth(as.family);
        // The reader's language is asked for by the request's ui_locales (Core 1079 puts an owner preference first only
        // "when one exists"), so a target with no owner language preference is still judged.
        const review = async (display?: Readonly<Record<string, string>>) =>
          reviewFrom(
            as.family,
            await client.direct([selection()], {
              ui_locales: "en",
              ...(display ? { client_display: JSON.stringify(display) } : {}),
            })
          );
        const links = {
          policy_uri: "https://client.conformance.invalid/privacy",
          tos_uri: "https://client.conformance.invalid/terms",
        };
        const [withLinks, fallback, first, second] = await Promise.all([
          review({ name: "Fixture Reader", ...links }),
          review(),
          review({ name: "J" }),
          review({ name: "M" }),
        ]);
        // The MUST half of Core 1031 obligation 3 needs a grant: approve the review that carried the links and read the
        // client_display of the grant that approval issues. Ordinary approval and redemption, nothing forged.
        const finished = await decidingRun(() => withLinks.finish("approve", withLinks.revision));
        const code = callback(finished, as.family.client)?.get("code");
        const reply = code ? await decidingRun(() => client.redeem(code)) : undefined;
        const grant =
          reply?.status === 200 ? dataAccessGrant(record(await reply.json()).authorization_details) : undefined;
        const issued = grant ? record(record(grant.client).client_display) : undefined;
        return {
          byRecord: {
            "6.1-7": requesterLinks(withLinks, links),
            "6.1-8": requesterGrantLinks(withLinks, issued, links),
            "6.1-12": requesterNotice(fallback),
            "6.L1032-1": unverifiedIndicator(fallback),
            "6.L1034-1": requesterMonograms([
              [first, "J"],
              [second, "M"],
            ]),
          },
        };
      }
    ),
    verdict: "per-record" as const,
  },

  // Core S11-data-minimization-2: the consent surface displays the specific streams and fields being requested.
  defineAuthorizationCase(["S11-data-minimization-2"], "requested-streams-and-fields-displayed", async (family) => {
    const client = await oauth(family);
    const review = await reviewFrom(
      family,
      await client.direct([selection({ streams: [{ name: FIXTURE.stream, fields: [FIXTURE.minimum] }] })])
    );
    // The shown projection is an adapter read of the owner surface, not the submitted request or the issued grant.
    const shown = review.shown?.streams;
    const entries = Array.isArray(shown)
      ? (shown as readonly unknown[]).map((value) => {
          const { name, fields } = record(value);
          return typeof name === "string" &&
            Array.isArray(fields) &&
            fields.every((field: unknown) => typeof field === "string")
            ? { name, fields }
            : undefined;
        })
      : undefined;
    if (!entries || entries.some((entry) => entry === undefined)) {
      return {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "rendered-requested-streams",
          "An independently captured list of requested streams and fields on the final owner review"
        ),
      };
    }
    // The report folds an observed SHOULD departure into a warning; the sample does not judge exception rationale.
    return observed(
      "Final owner review of the requested stream and fields",
      entries.some((entry) => entry?.name === FIXTURE.stream && entry.fields.includes(FIXTURE.minimum)),
      "The consent surface names the requested stream and the requested field.",
      "The sampled consent surface did not name the requested stream and field; no departure rationale was observed."
    );
  }),
];
