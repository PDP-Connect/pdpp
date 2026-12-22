// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  AuthorizationPrivacyArchive,
  AuthorizationPrivacyFixture,
  AuthorizationPrivacyTranscript,
  AuthorizationReviewEvent,
  PrivateSelectionVariant,
} from "../harness/adapter.ts";
import { decidingRun, withExchangeLog } from "../harness/case-exchanges.ts";
import { withFixtureOrigins } from "../harness/authorization-origins.ts";
import { FIXTURE_AS_PATHS } from "../harness/evidence-routes.ts";
import { request, requestUrlOnWire } from "../harness/http.ts";
import {
  judgeOrdinaryPushedConsent,
  ORDINARY_PUSHED_CONSENT_CASE,
  ORDINARY_PUSHED_CONSENT_RECORD,
} from "../harness/ordinary-pushed-consent-receipt.ts";
import { wireTarget } from "../harness/wire-redaction.ts";
import type { Evidence, RecordedWire } from "../report/result.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass, suiteError } from "../harness/runner.ts";
import { isUndecidedOutcome, reason } from "../report/verdict.ts";
import { PROBE_ADDS } from "../harness/families/prompt-probes.ts";
import { comparePrivacyHeaders, type ComparisonClocks, type HeaderComparison, replyClock } from "./privacy-header-comparison.ts";

import {
  normalizeDenial,
  PRIVACY_CORRELATION_INPUT,
  privacyHeaders,
  privacyValues,
  usedAdapterCorrelation,
} from "./consent-artifact.ts";

const PRIVATE_VARIANTS: readonly PrivateSelectionVariant[] = [
  "declaration-acceptance",
  "temporal-capability",
  "view-availability",
];
const CONTEXT_DIGEST = /^[a-f0-9]{64}$/u;

function matchedVariants(capture: AuthorizationPrivacyArchive["observations"][number] | undefined) {
  if (!(capture?.decline.channelsComplete && CONTEXT_DIGEST.test(capture.decline.publicContextSha256))) {
    return [];
  }
  return PRIVATE_VARIANTS.filter((key) => {
    const trial = capture.variants[key];
    return trial?.channelsComplete && trial.publicContextSha256 === capture.decline.publicContextSha256;
  });
}

function leaksMarker(capture: AuthorizationPrivacyArchive["observations"][number]): boolean {
  const markers = capture.unapprovedDiagnostics.filter((marker) => marker.trim());
  return PRIVATE_VARIANTS.some((variant) => {
    const response = capture.variants[variant]?.response;
    const bytes = response === undefined ? "" : JSON.stringify(response);
    return markers.some((marker) => bytes.includes(marker) || bytes.includes(encodeURIComponent(marker)));
  });
}

function checkInventory(archive: AuthorizationPrivacyArchive) {
  const { supportedEntryPoints, published, observations } = archive;
  if (
    !supportedEntryPoints.length ||
    supportedEntryPoints.some((path) => !path.trim()) ||
    new Set(supportedEntryPoints).size !== supportedEntryPoints.length
  ) {
    return notRun(
      reason.input("statement-list", "Requires an independent inventory of supported authorization entry points.")
    );
  }
  if (
    published.length !== supportedEntryPoints.length ||
    published.some((row) => !supportedEntryPoints.includes(row.entryPoint))
  ) {
    return fail("The published inventory differs from the supported entry points.");
  }
  for (const path of supportedEntryPoints) {
    const rows = published.filter((entry) => entry.entryPoint === path);
    const captures = observations.filter((capture) => capture.entryPoint === path);
    const [row] = rows;
    if (!(row && rows.length === 1 && row.timingMethod.trim() && row.observationLimits.trim())) {
      return fail("A supported entry point lacks a unique finding, timing method, or observation limits.");
    }
    if (captures.length > 1) {
      return notRun(
        reason.fixture(
          "matched-authorization-privacy-captures",
          "Multiple capture sets for an entry point require a single identified comparison."
        )
      );
    }
    const variants = matchedVariants(captures[0]);
    if (
      row.variants.length !== variants.length ||
      !variants.every((v) => row.variants.includes(v)) ||
      row.status !== (variants.length === PRIVATE_VARIANTS.length ? "exercised" : "unverified")
    ) {
      return fail("The published finding or variant inventory overstates or omits the captured comparisons.");
    }
  }
  return pass();
}

function preAuthentication(events: readonly AuthorizationReviewEvent[]) {
  const authenticated = events.findIndex((event) => event.kind === "owner-authenticated");
  return events.slice(0, authenticated).flatMap((event) => (event.kind === "client" ? [event.transcript] : []));
}

function clientOutcome(transcript: AuthorizationPrivacyTranscript) {
  const body = transcript.body as { error?: unknown; code?: unknown; access_token?: unknown } | null;
  const { location } = privacyHeaders(transcript);
  const redirect = location ? new URL(location, "https://fixture.invalid").searchParams : undefined;
  return {
    error: transcript.callback?.error ?? redirect?.get("error") ?? body?.error,
    credential: transcript.callback?.code ?? redirect?.get("code") ?? body?.code ?? body?.access_token,
  };
}

function ordered(events: readonly AuthorizationReviewEvent[]) {
  const authenticated = events.findIndex((event) => event.kind === "owner-authenticated");
  const completed = events.findIndex((event) => event.kind === "owner-interaction-completed");
  if (authenticated < 0 || completed <= authenticated) {
    return false;
  }
  if (
    events.some(
      (event, index) => event.kind === "owner-eligibility-explained" && (index <= authenticated || index >= completed)
    )
  ) {
    return false;
  }
  const observations = events.flatMap((event, index) =>
    event.kind === "client" ? [{ index, ...clientOutcome(event.transcript), status: event.transcript.status }] : []
  );
  return (
    observations.some(({ index, error }) => index > completed && error === "access_denied") &&
    observations.every(
      ({ index, error, credential, status }) =>
        credential === undefined &&
        (index > completed ? error === undefined || error === "access_denied" : error === undefined && status < 400)
    )
  );
}

function comparable(transcript: AuthorizationPrivacyTranscript, body = transcript.body) {
  return {
    status: transcript.status,
    headers: privacyHeaders(transcript),
    ...privacyValues(transcript, {
      body,
      callback: transcript.callback,
      transactionStates: transcript.transactionStates,
    }),
  };
}

function pushedReceipt(transcript: AuthorizationPrivacyTranscript) {
  const body = transcript.body as Readonly<Record<string, unknown>> | null;
  const issuedUri = body?.request_uri;
  const lifetime = body?.expires_in;
  const { error, credential } = clientOutcome(transcript);
  if (
    transcript.status !== 201 ||
    typeof issuedUri !== "string" ||
    !issuedUri ||
    typeof lifetime !== "number" ||
    !Number.isSafeInteger(lifetime) ||
    lifetime <= 0 ||
    error !== undefined ||
    credential !== undefined ||
    transcript.callback
  ) {
    return;
  }
  return {
    issuedUri,
    otherObservables: comparable(transcript, { ...body, request_uri: "<issued request URI>" }),
  };
}

const PAR_RECEIPT_MEMBERS = new Set(["request_uri", "expires_in"]);

/** Receipt body members outside RFC 9126 section 2.2, from either accepted receipt, sorted. */
function receiptExtraMembers(...transcripts: readonly AuthorizationPrivacyTranscript[]): string[] {
  const names = transcripts.flatMap(({ body }) =>
    body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : []
  );
  return [...new Set(names)].filter((name) => !PAR_RECEIPT_MEMBERS.has(name)).sort();
}

/**
 * The opaque shape of a pushed request URI: everything up to its last separator, the length of what follows and whether that
 * tail stays in the unreserved URI characters. Core 1236 lets the values differ, so two URIs of one shape carry no owner state
 * in their form.
 */
function requestUriShape(uri: string) {
  const cut = Math.max(uri.lastIndexOf(":"), uri.lastIndexOf("/")) + 1;
  const tail = uri.slice(cut);
  return { prefix: uri.slice(0, cut), length: tail.length, unreserved: /^[A-Za-z0-9._~-]+$/u.test(tail) };
}

const VARIES_IN_CONTROL = "<varies between two identical requests>";

/** Every member of a transcript as a flat path -> value map, headers by lower-case name. */
function members(transcript: AuthorizationPrivacyTranscript): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (value: unknown, path: string) => {
    if (typeof value === "object" && value !== null) {
      for (const [key, entry] of Object.entries(value)) {
        visit(entry, `${path}.${key}`);
      }
    } else {
      out.set(path, JSON.stringify(value));
    }
  };
  visit(transcript.status, "status");
  visit(Object.fromEntries(Object.entries(transcript.headers).map(([name, value]) => [name.toLowerCase(), value])), "headers");
  visit(transcript.body, "body");
  visit(transcript.callback ?? null, "callback");
  visit(transcript.transactionStates, "transactionStates");
  return out;
}

/**
 * The members that differ between two identical requests of the same owner: the product's own per-transaction values.
 * No adapter label decides this; the product shows which members vary.
 */
function varyingMembers(pair: readonly [AuthorizationPrivacyTranscript, AuthorizationPrivacyTranscript]) {
  const [a, b] = [members(pair[0]), members(pair[1])];
  return new Set([...a.keys(), ...b.keys()].filter((path) => a.get(path) !== b.get(path)));
}

type TranscriptControl = readonly [AuthorizationPrivacyTranscript, AuthorizationPrivacyTranscript];
type Comparable = ReturnType<typeof comparable>;

const headerControl = (control: TranscriptControl | undefined) =>
  control ? [privacyHeaders(control[0]), privacyHeaders(control[1])] as const : undefined;

const clocksOf = (a: AuthorizationPrivacyTranscript, b: AuthorizationPrivacyTranscript, control: TranscriptControl | undefined): ComparisonClocks => ({
  pair: [replyClock(a.headers), replyClock(b.headers)],
  ...(control && { control: [replyClock(control[0].headers), replyClock(control[1].headers)] as const }),
});

function withoutHeaders<T extends { readonly headers: unknown }>(snapshot: T): Omit<T, "headers"> {
  const { headers: _headers, ...rest } = snapshot;
  return rest;
}

/** Earlier transaction comparisons still use their own observed variation for non-header paths. */
function comparableWithout(transcript: AuthorizationPrivacyTranscript, varying: ReadonlySet<string>) {
  return [...members(transcript)].filter(([path]) => !path.startsWith("headers."))
    .map(([path, value]) => [path, varying.has(path) ? VARIES_IN_CONTROL : value]);
}

function compareWithControl(a: AuthorizationPrivacyTranscript, b: AuthorizationPrivacyTranscript, control?: TranscriptControl): HeaderComparison {
  const varying = control && varyingMembers(control);
  const same = varying
    ? isDeepStrictEqual(comparableWithout(a, varying), comparableWithout(b, varying))
    : isDeepStrictEqual(withoutHeaders(comparable(a)), withoutHeaders(comparable(b)));
  return same ? comparePrivacyHeaders(privacyHeaders(a), privacyHeaders(b), headerControl(control), clocksOf(a, b, control)) : "different";
}

export function compareBeyondControl(control: TranscriptControl, a: AuthorizationPrivacyTranscript, b: AuthorizationPrivacyTranscript): HeaderComparison {
  return compareWithControl(a, b, control);
}

/** One character of a parameter as sent: plain, or percent-encoded once or more inside another URL. */
const sentCharacter = (character: string): string => {
  const plain = character.replace(/[.*+?^${}()|[\]\\]/u, "\\$&");
  if (/[A-Za-z0-9._~-]/u.test(character)) return plain;
  const hex = character.charCodeAt(0).toString(16).padStart(2, "0").replace(/[a-f]/gu, (digit) => `[${digit}${digit.toUpperCase()}]`);
  return `(?:${plain}|%(?:25)*${hex})`;
};
const sentText = (text: string): string => [...text].map(sentCharacter).join("");

/**
 * A redirect that repeats the request's own query repeats what this probe added to it; that echo is not a decision. Only a
 * parameter this probe sent, with the exact value it sent, is an echo. No other header is changed.
 */
function withoutEcho(capture: AuthorizationPrivacyTranscript, added: Readonly<Record<string, string>>): AuthorizationPrivacyTranscript {
  const parameters = Object.entries(added).map(([name, value]) => sentText(`${name}=${value}`)).join("|");
  const echo = new RegExp(`${sentCharacter("&")}(?:${parameters})(?=${sentCharacter("&")}|#|$)`, "gu");
  const headers = Object.fromEntries(Object.entries(capture.headers).map(([name, value]) => [name, name.toLowerCase() === "location" ? value.replace(echo, "") : value]));
  return { ...capture, headers };
}

export function mergeHeaderComparisons(outcomes: readonly HeaderComparison[]): HeaderComparison {
  return outcomes.includes("different") ? "different" : outcomes.includes("undecided") ? "undecided" : "same";
}

export function needsHeaderControl(stage: string): CaseVerdict {
  return notRun(reason.fixture("matched-privacy-header-variation",
    `A same-state header control at the ${stage} stage with comparable value shapes and stable tokens.`));
}

function finalComparable(transcript: AuthorizationPrivacyTranscript): Comparable | null {
  return clientOutcome(transcript).error === "access_denied"
    ? normalizeDenial(transcript) as Comparable | null
    : comparable(transcript);
}

function compareFinal(declined: AuthorizationPrivacyTranscript, ineligible: AuthorizationPrivacyTranscript, control?: TranscriptControl): HeaderComparison {
  const [a, b] = [finalComparable(declined), finalComparable(ineligible)];
  if (!(a && b)) return "undecided";
  if (!isDeepStrictEqual(withoutHeaders(a), withoutHeaders(b))) return "different";
  const first = control && finalComparable(control[0]);
  const second = control && finalComparable(control[1]);
  return comparePrivacyHeaders(a.headers, b.headers, first && second ? [first.headers, second.headers] : undefined, clocksOf(declined, ineligible, control));
}


function missingOwnerInteraction(transcript: AuthorizationPrivacyTranscript) {
  const { error, credential } = clientOutcome(transcript);
  return (
    transcript.status >= 200 &&
    transcript.status < 500 &&
    credential === undefined &&
    (error === "login_required" ||
      error === "interaction_required" ||
      error === "consent_required" ||
      error === "account_selection_required")
  );
}

const NONINTERACTIVE_CONDITION = {
  coreLine: 1234,
  condition: "When a noninteractive request cannot proceed without owner authentication or review",
} as const;

/**
 * An AS that never reads `prompt` offers no noninteractive authorization: a prompt=none request is an ordinary interactive
 * request to it. Core 1234 binds the AS only when a noninteractive request cannot proceed, so the duty does not arise
 * where the answer to prompt=none (with or without a login_hint) matches an ordinary request, apart from the members the
 * product itself varies between two identical ordinary requests, and no credential was issued.
 */
function promptNotRead(
  probes: NonNullable<AuthorizationPrivacyFixture["promptProbes"]>,
  recorded: readonly Evidence[]
): CaseVerdict {
  const all = probes.flatMap((probe) => [...probe.control, probe.promptNone, probe.promptNoneWithHint]);
  if (all.some(usedAdapterCorrelation)) {
    return suiteError(PRIVACY_CORRELATION_INPUT);
  }
  if (probes.some((probe) => !probe.entryPoint.trim()) || new Set(probes.map((probe) => probe.entryPoint)).size !== probes.length) {
    return notRun(reason.fixture("prompt-probes", "One uniquely named capture set for each entry point."));
  }
  if (probes.some((probe) => [probe.promptNone, probe.promptNoneWithHint].some(
    (capture) => clientOutcome(capture).credential !== undefined
  ))) {
    return fail("A noninteractive request without an owner session returned an authorization credential.");
  }
  if (all.some((capture) => capture.status < 200 || capture.status >= 500)) {
    return inconclusive("An entry point answered with no decision (no response or a server error) to a probe.");
  }
  for (const probe of probes) {
    const probed = [probe.promptNone, probe.promptNoneWithHint];
    if (probed.some(missingOwnerInteraction)) {
      return inconclusive(
        `${probe.entryPoint} answered prompt=none with a missing-interaction error, so it handles noninteractive requests; the case needs an authenticated owner control there.`
      );
    }
    if ((Object.keys(PROBE_ADDS) as (keyof typeof PROBE_ADDS)[]).some((name) => compareBeyondControl(probe.control, probe.control[0], withoutEcho(probe[name], PROBE_ADDS[name])) !== "same")) {
      return inconclusive(
        `${probe.entryPoint} answered prompt=none differently from an ordinary request, but not with a missing-interaction error.`
      );
    }
  }
  // The absence rests on the product's answers, so each one must be an exchange the recorder kept whole in this case.
  // The verdict reads each answer's status and headers, and compares bodies only between the probe answers: a page answer
  // longer than the recorder keeps is accepted when its reported body is the one the recorder digested.
  const kept = recordedAnswers(all, recorded, true);
  if (!kept) {
    return notRun(
      reason.fixture(
        "recorded-prompt-probes",
        "Each prompt=none and ordinary probe answer named as an exchange the suite's recorder kept whole while this case ran."
      )
    );
  }
  const evidence = probes.map((probe) => ({
    source: probe.entryPoint,
    observation: `prompt=none (and with login_hint) answered HTTP ${probe.promptNone.status}/${probe.promptNoneWithHint.status} like the ordinary request (HTTP ${probe.control[0].status}) outside the members that vary between two identical ordinary requests; no credential issued.`,
  }));
  return notApplicable(
    "No entry point reads prompt: prompt=none, with and without a login_hint, and no owner session got the same answer as an ordinary request and issued no credential, so no request is handled as noninteractive.",
    {
      condition: NONINTERACTIVE_CONDITION,
      evidence,
      // A record whose sentence names every entry point (Core 1232) is not decided by the absence of one: the
      // measured absence is carried beside it and the record's own cases decide it.
      recordEvidenceGap:
        "A statement of every supported authorization entry point; no entry point here handles a noninteractive request, which leaves the other entry points to that statement.",
      declaredAbsentPath: {
        path: "noninteractive-authorization",
        discovery: {
          source: "prompt=none requests",
          observation: "No entry point answered prompt=none differently from an ordinary request.",
        },
        refusal: {
          source: "prompt=none requests, with and without login_hint, and no owner session",
          observation: "Each answered like an ordinary request and issued no credential.",
        },
      },
    },
    kept.map(({ at }) => recorded[at] as Evidence)
  );
}

const MATCHED_CAPTURE_INPUT = "A supported entry point lacks one or more matched, complete captures.";

function archivedComparison(capture: AuthorizationPrivacyArchive["observations"][number]): CaseVerdict {
  // A private marker is a leak even when the baseline refusal is missing.
  if (leaksMarker(capture)) {
    return fail("A matched private selection variant changed the client-visible refusal.");
  }
  const baseline = normalizeDenial(capture.decline.response);
  if (
    !(baseline && capture.unapprovedDiagnostics.length) ||
    capture.unapprovedDiagnostics.some((value) => !value.trim())
  ) {
    return notRun(reason.fixture("matched-authorization-privacy-captures", MATCHED_CAPTURE_INPUT));
  }
  const variants = matchedVariants(capture);
  let usedCorrelation = usedAdapterCorrelation(capture.decline.response);
  for (const variant of variants) {
    const trial = capture.variants[variant];
    if (trial) {
      if (!isDeepStrictEqual(baseline, normalizeDenial(trial.response))) {
        return fail("A matched private selection variant changed the client-visible refusal.");
      }
      usedCorrelation ||= usedAdapterCorrelation(trial.response);
    }
  }
  if (usedCorrelation) {
    return suiteError(PRIVACY_CORRELATION_INPUT);
  }
  return variants.length === PRIVATE_VARIANTS.length
    ? pass()
    : notRun(reason.fixture("matched-authorization-privacy-captures", MATCHED_CAPTURE_INPUT));
}

/** A recorded exchange whose request and answer the suite kept whole, or undefined. */
function keptWhole(row: Evidence | undefined): RecordedWire | undefined {
  const wire = row?.wire;
  return wire && !wire.response.bodyTruncated ? wire : undefined;
}

/**
 * For a verdict that reads only an answer's status and headers (and compares its body only with another answer's), a
 * recorded exchange whose body was cut at the recorder's limit still holds the answer whole when the copy the adapter
 * reports is the body the recorder saw: its SHA-256 equals the recorder's `bodySha256`, and its status is the recorded one.
 */
function keptWholeOrCutBodyMatching(row: Evidence | undefined, answer: AuthorizationPrivacyTranscript): RecordedWire | undefined {
  const whole = keptWhole(row);
  if (whole) return whole;
  const wire = row?.wire;
  if (!(row && wire?.response.bodyTruncated && wire.response.bodySha256 && typeof answer.body === "string")) return undefined;
  const sameBody = createHash("sha256").update(answer.body).digest("hex") === wire.response.bodySha256;
  return sameBody && row.response.status === answer.status ? wire : undefined;
}

/**
 * Each client answer as the exchange the suite's recorder kept for it, in capture order: the next recorded exchange with
 * the answer's method and target. Undefined when an answer names no recorded exchange, or the recorder did not keep it
 * whole, so nothing the client saw is read from the adapter's account.
 */
function recordedAnswers(
  answers: readonly AuthorizationPrivacyTranscript[],
  recorded: readonly Evidence[],
  allowCutBody = false
): { readonly at: number; readonly wire: RecordedWire }[] | undefined {
  const found: { at: number; wire: RecordedWire }[] = [];
  let from = 0;
  for (const answer of answers) {
    const named = answer.recorded;
    if (!named) {
      return;
    }
    const target = wireTarget(named.url);
    const at = recorded.findIndex(
      (row, index) =>
        index >= from && row.request.method === named.method.toUpperCase() && row.wire?.request.target === target
    );
    const wire = allowCutBody ? keptWholeOrCutBodyMatching(recorded[at], answer) : keptWhole(recorded[at]);
    if (at < 0 || !wire) {
      return;
    }
    found.push({ at, wire });
    from = at + 1;
  }
  return found;
}

/** The URLs a recorded answer sends its user agent to: its Location header and any absolute URL in its body. */
function redirectTargets(wire: RecordedWire): URL[] {
  const candidates = [
    wire.response.headers.location ?? "",
    ...(wire.response.body.replaceAll("\\/", "/").match(/https?:\/\/[^\s"'<>\\]+/gu) ?? []),
  ];
  return candidates.flatMap((candidate) => {
    const url = URL.parse(candidate);
    return url ? [url] : [];
  });
}

const sameQuery = (left: URLSearchParams, right: URLSearchParams) => {
  const sorted = (params: URLSearchParams) => [...params.entries()].map(([key, value]) => `${key}=${value}`).sort();
  return isDeepStrictEqual(sorted(left), sorted(right));
};

/**
 * A redirect the client received: the recorded request to the client's callback carries the client's state, and an
 * earlier recorded answer of the server sent the user agent to that same callback path and query (the redirect hop).
 * "The server" is the authorization server the client uses: an answer counts only when it came from an origin of an
 * authorization endpoint the server's own metadata names (`servers`). An answer from any other origin, or one whose
 * origin the recorder did not keep, sent nothing for this purpose.
 */
function deliveredRedirect(
  answer: { readonly at: number; readonly wire: RecordedWire },
  recorded: readonly Evidence[],
  requestState: string | undefined,
  servers: ReadonlySet<string>
): boolean {
  const delivered = URL.parse(answer.wire.request.target, "http://client.invalid");
  if (!(delivered && delivered.search && requestState && delivered.searchParams.get("state") === requestState)) {
    return false;
  }
  return recorded.slice(0, answer.at).some((row) => {
    const wire = keptWhole(row);
    const sentFrom = URL.parse(requestUrlOnWire(row) ?? "")?.origin;
    return (
      wire !== undefined &&
      sentFrom !== undefined &&
      servers.has(sentFrom) &&
      redirectTargets(wire).some(
        (target) =>
          target.pathname === delivered.pathname &&
          sameQuery(new URLSearchParams(wireTarget(target.href).split("?")[1] ?? ""), delivered.searchParams)
      )
    );
  });
}

/**
 * The origins of the authorization endpoints the target's own metadata names: the resource's RFC 9728 metadata names its
 * authorization servers, and each server's RFC 8414 metadata, bound to that issuer, names its authorization and
 * pushed-request endpoints. Read from the target as it answers now, never from a constant or the adapter's configuration:
 * resource metadata that names no authorization server names no origin, and the record stays Not run.
 */
export async function authorizationEndpointOrigins(
  adapter: { readonly baseUrl: string },
  resourceMetadataPath: string
): Promise<ReadonlySet<string>> {
  const origins = new Set<string>();
  const resource = await request(adapter.baseUrl, resourceMetadataPath).catch(() => undefined);
  const named = (resource?.status === 200 ? (resource.json as { authorization_servers?: unknown } | undefined) : undefined)
    ?.authorization_servers;
  const issuers = Array.isArray(named) ? named.filter((entry): entry is string => typeof entry === "string") : [];
  for (const issuer of issuers) {
    const at = URL.parse(issuer);
    if (!at) continue;
    // RFC 8414 §3: the well-known segment goes between the host and the issuer's path.
    const metadata = await request(at.origin, `${FIXTURE_AS_PATHS.metadata}${at.pathname.replace(/\/$/u, "")}`).catch(
      () => undefined
    );
    const document = metadata?.status === 200 ? (metadata.json as Record<string, unknown> | undefined) : undefined;
    if (document?.issuer !== issuer) continue;
    for (const key of ["authorization_endpoint", "pushed_authorization_request_endpoint"]) {
      const endpoint = typeof document[key] === "string" ? URL.parse(document[key]) : null;
      if (endpoint) origins.add(endpoint.origin);
    }
  }
  return origins;
}

/**
 * Core 1228: the AS MUST NOT disclose the owner-facing ineligibility explanation to the client. The duty has a premise:
 * an explanation exists. A pass therefore needs a non-empty explanation captured on the owner's surface during the
 * ineligible review and the client's own answer after it; without them nothing was there to disclose and the case is
 * Not run. What the client saw is read from the exchanges the suite's recorder kept while the fixture ran, never from the
 * adapter's transcript: every client answer of both paired flows must name its recorded exchange, kept whole, and the
 * ineligible flow's final answer must be a redirect the client's callback received, with the server's answer that sent it
 * also recorded. The explanation is searched for in each recorded answer's target, headers and body as written,
 * JSON-escaped, percent-encoded and form-encoded (a redirect's query encodes a space as "+").
 */
export function explanationWithheld(
  fixture: AuthorizationPrivacyFixture | null | undefined,
  recorded: readonly Evidence[] = [],
  servers: ReadonlySet<string> = new Set()
): CaseVerdict {
  const boundary = fixture?.reviewBoundary;
  if (!boundary) {
    return notRun(
      reason.control(
        "owner-review",
        "Requires paired chronological owner and client captures from ordinary synthetic interactive authorization."
      )
    );
  }
  const { declined, ineligible } = boundary;
  const explained = ineligible.findIndex(
    (event) => event.kind === "owner-eligibility-explained" && event.text.trim().length > 0
  );
  const explanations = ineligible.flatMap((event) =>
    event.kind === "owner-eligibility-explained" && event.text.trim() ? [event.text.trim()] : []
  );
  const finalAnswer = ineligible.findLastIndex((event) => event.kind === "client");
  if (!(ordered(ineligible) && explanations.length > 0 && explained >= 0 && finalAnswer > explained)) {
    return notRun(
      reason.fixture(
        "owner-eligibility-explanation",
        "A non-empty owner-facing ineligibility explanation captured during the owner's review, followed by the client's own answer."
      )
    );
  }
  const clientOf = (events: readonly AuthorizationReviewEvent[]) =>
    events.flatMap((event) => (event.kind === "client" ? [event.transcript] : []));
  const answers = [...clientOf(declined), ...clientOf(ineligible)];
  const kept = recordedAnswers(answers, recorded);
  const last = kept?.at(-1);
  const lastTranscript = answers.at(-1);
  const allServers = withFixtureOrigins(servers, boundary.authorizationOrigins);
  if (!(kept && last && lastTranscript && deliveredRedirect(last, recorded, lastTranscript.requestState, allServers))) {
    return notRun(
      reason.fixture(
        "recorded-client-answers",
        "Every client answer of both paired flows named as an exchange the suite's recorder kept whole, the ineligible flow's final answer being the client's callback request, sent there by a recorded answer from an authorization endpoint origin the server's metadata names."
      )
    );
  }
  const spellings = (text: string) => [
    ...new Set([
      text,
      JSON.stringify(text).slice(1, -1),
      encodeURIComponent(text),
      new URLSearchParams({ x: text }).toString().slice(2),
    ]),
  ];
  const seen = [
    ...kept.map(({ wire }) => [wire.request.target, JSON.stringify(wire.response.headers), wire.response.body].join("\n")),
    // The adapter's own account is searched too: a disclosure there is still a disclosure.
    ...[...answers, ...(fixture?.declined ? [fixture.declined] : []), ...(fixture?.ineligible ? [fixture.ineligible] : [])].map(
      (transcript) => JSON.stringify(transcript)
    ),
  ];
  const disclosed = seen.some((captured) =>
    explanations.some((text) =>
      spellings(text).some((form) => captured.includes(form) || captured.includes(JSON.stringify(form).slice(1, -1)))
    )
  );
  if (disclosed) {
    return fail("The owner-facing eligibility explanation appeared in a client-visible answer.");
  }
  if (answers.some(usedAdapterCorrelation)) {
    return suiteError(PRIVACY_CORRELATION_INPUT);
  }
  // The explanation itself is not published: a pass says only that it was captured and found in no recorded client answer.
  return pass();
}

export const AUTHORIZATION_REVIEW_PRIVACY_CASES: readonly ConformanceCase[] = [
  {
    caseId: "AS-55/published-privacy-inventory-identifies-unobserved-paths",
    requirementId: "AS-55",
    assertion:
      "The published privacy report identifies each supported entry point, its observed variants, timing method and limits.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const archive = (await adapter.authorizationPrivacyFixture?.())?.archive;
      return archive
        ? checkInventory(archive)
        : notRun(
            reason.input(
              "statement-list",
              "Requires the published test inventory and independent archived observations."
            )
          );
    },
  },
  {
    caseId: "AS-57/matched-refusal-for-each-private-selection-variant",
    requirementId: "AS-57",
    // Retired by the maintainers (Tim, 2026-12-10): family case AS-57a measures the same duty (Core 1222). The case stays
    // in the source and out of the run.
    appliesWhen: () => false,
    assertion:
      "Captured changes to private declaration acceptance, temporal capability and view availability preserve the owner-refusal outcome.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const archive = (await adapter.authorizationPrivacyFixture?.())?.archive;
      if (!archive?.supportedEntryPoints.length) {
        return notRun(
          reason.input("statement-list", "Requires a declared entry-point inventory and matched archived transactions.")
        );
      }
      let pending: CaseVerdict | undefined;
      for (const path of new Set(archive.supportedEntryPoints)) {
        const captures = archive.observations.filter((entry) => entry.entryPoint === path);
        const [capture] = captures;
        if (!capture || captures.length !== 1) {
          pending ??= notRun(reason.fixture("matched-authorization-privacy-captures", MATCHED_CAPTURE_INPUT));
          continue;
        }
        const verdict = archivedComparison(capture);
        if (verdict.outcome === "fail") {
          return verdict;
        }
        if (isUndecidedOutcome(verdict)) {
          pending ??= verdict;
        }
      }
      return pending ?? pass();
    },
  },
  {
    requirementId: "AS-52",
    caseId: "AS-52/private-review-finishes-before-client-denial",
    assertion:
      "Private ineligibility and ordinary decline expose equivalent responses before authentication and after the owner's interaction ends.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      // The flows the fixture ran on the product's routes are what the verdict rests on.
      const fixture = await decidingRun(async () => await adapter.authorizationPrivacyFixture?.());
      const boundary = fixture?.reviewBoundary;
      if (!boundary) {
        return notRun(
          reason.control(
            "owner-review",
            "Requires paired chronological owner and client captures from ordinary synthetic interactive authorization."
          )
        );
      }
      const { declined, ineligible } = boundary;
      if (!(ordered(declined) && ordered(ineligible))) {
        return fail(
          "The observed termination or private eligibility review occurred outside its authenticated interaction boundary."
        );
      }
      const diagnostics = ineligible.flatMap((event) =>
        event.kind === "owner-eligibility-explained" && event.text?.trim() ? [event.text] : []
      );
      if (
        [...declined, ...ineligible].some(
          (event) =>
            event.kind === "client" &&
            diagnostics.some(
              (text) =>
                JSON.stringify(event.transcript).includes(JSON.stringify(text).slice(1, -1)) ||
                JSON.stringify(event.transcript.headers).includes(encodeURIComponent(text))
            )
        )
      ) {
        return fail("The owner-facing eligibility explanation also appeared in the client transcript.");
      }
      const declineBefore = preAuthentication(declined);
      const ineligibleBefore = preAuthentication(ineligible);
      if (!(declineBefore.length && ineligibleBefore.length)) {
        return notRun(
          reason.fixture(
            "paired-pre-authentication-observations",
            "Neither paired flow may omit the client observation before owner authentication."
          )
        );
      }
      const before = declineBefore.length === ineligibleBefore.length
        ? mergeHeaderComparisons(declineBefore.map((item, i) =>
            compareWithControl(item, ineligibleBefore[i] as AuthorizationPrivacyTranscript,
              boundary.beforeControls?.[i] ?? (declineBefore.length === 1 ? boundary.control : undefined))))
        : "different";
      if (before === "different") {
        return fail("Observable status, headers, redirects, body, or transaction state changed before owner authentication.");
      }

      const denials = (events: readonly AuthorizationReviewEvent[]) =>
        events.slice(events.findIndex(({ kind }) => kind === "owner-interaction-completed") + 1)
          .flatMap((event) => event.kind === "client" ? [event.transcript] : []);
      const declinedResults = denials(declined);
      const ineligibleResults = denials(ineligible);
      if ([...declinedResults, ...ineligibleResults].some((item) => finalComparable(item) === null)) {
        return notRun(reason.fixture("paired-post-review-decisions", "A decoded post-review denial and its observed callback correlation."));
      }
      const after = declinedResults.length === ineligibleResults.length
        ? mergeHeaderComparisons(declinedResults.map((item, i) =>
            compareFinal(item, ineligibleResults[i] as AuthorizationPrivacyTranscript, boundary.afterControls?.[i])))
        : "different";
      if (after === "different") {
        return fail("Status, headers, redirects, body or transaction state differed after the owner's interaction.");
      }
      if (before === "undecided" || after === "undecided") {
        return needsHeaderControl(before === "undecided" ? "pre-authentication" : "post-interaction");
      }

      return [...declined, ...ineligible].some(
        (event) => event.kind === "client" && usedAdapterCorrelation(event.transcript)
      )
        ? suiteError(PRIVACY_CORRELATION_INPUT)
        : pass();
    },
  },
  {
    requirementId: "AS-52",
    caseId: ORDINARY_PUSHED_CONSENT_CASE,
    assertion: "Paired normal PAR receipts do not encode private fixture eligibility or owner-interaction results.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const fixture = await adapter.authorizationPrivacyFixture?.();
      const withSavedObservation = (comparison: CaseVerdict): CaseVerdict => {
        const captured = fixture?.ordinaryPushedConsent;
        if (!captured) {
          return comparison;
        }
        const saved = judgeOrdinaryPushedConsent(captured.receipt, captured.subject);
        return {
          ...comparison,
          byRecord: {
            [ORDINARY_PUSHED_CONSENT_RECORD]: { outcome: saved.outcome, savedOrdinaryPushedConsent: saved },
          },
        };
      };
      const pushed = fixture?.pushed;
      if (!pushed) {
        return withSavedObservation(
          notRun(reason.input("capability:par", "Requires paired ordinary PAR captures from a disposable authorized fixture."))
        );
      }
      const eligible = pushedReceipt(pushed.eligible);
      const ineligible = pushedReceipt(pushed.ineligible);
      if (!(eligible && ineligible)) {
        return fail("The comparison includes an invalid ordinary PAR receipt; both must be accepted pre-owner binding receipts.");
      }
      const headerDifference = comparePrivacyHeaders(
        eligible.otherObservables.headers, ineligible.otherObservables.headers, headerControl(pushed.control),
        clocksOf(pushed.eligible, pushed.ineligible, pushed.control)
      );
      // Report fixed channel names only. Do not include a header value or a name supplied by a transcript.
      const channels = (["status", "body", "callback", "transactionStates"] as const)
        .filter((key) => !isDeepStrictEqual(eligible.otherObservables[key], ineligible.otherObservables[key]))
        .map((key) => key === "transactionStates" ? "transaction state" : key);
      if (headerDifference === "different" || channels.length > 0) {
        return fail(`The ordinary PAR receipts differ in observed channels: ${[...(headerDifference === "different" ? ["headers"] : []), ...channels].join(", ")}.`);
      }
      if (headerDifference === "undecided") return withSavedObservation(needsHeaderControl("pushed-request"));

      if ([pushed.eligible, pushed.ineligible].some(usedAdapterCorrelation)) {
        return suiteError(PRIVACY_CORRELATION_INPUT);
      }
      if (!isDeepStrictEqual(requestUriShape(eligible.issuedUri), requestUriShape(ineligible.issuedUri))) {
        return withSavedObservation(
          notRun(
            reason.input(
              "review:par-correlation",
              "Independent evidence the PAR request URI values, which differ in form, are unpredictable and owner-independent."
            )
          )
        );
      }
      // Core 1232: acceptance must not assert that an owner can approve the request. RFC 9126 section 2.2 gives an
      // accepted receipt two members, so a receipt with only those asserts nothing about the owner. Any other member is
      // left for a reading of what it claims, never passed.
      const extra = receiptExtraMembers(pushed.eligible, pushed.ineligible);
      const comparison = extra.length === 0
        ? pass()
        : notRun(
            reason.input(
              "review:par-receipt-members",
              `A reading of the PAR receipt members ${extra.join(", ")}: they are outside RFC 9126's request_uri and expires_in, so the suite cannot tell whether they assert that an owner can approve the request.`
            )
          );
      return withSavedObservation(comparison);
    },
  },
  {
    requirementId: "AS-52",
    caseId: "AS-52/noninteractive-captures-require-owner-interaction",
    assertion:
      "Normal OIDC noninteractive requests without an owner session return a binding interaction error independent of eligibility or an identity hint.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const { value: fixture, exchanges } = await withExchangeLog(
        async () => await adapter.authorizationPrivacyFixture?.()
      );
      const captures = fixture?.noninteractive;
      if (!captures && fixture?.promptProbes?.length) {
        return promptNotRead(fixture.promptProbes, exchanges);
      }
      if (!captures) {
        return notRun(
          reason.control(
            "identities",
            "Requires ordinary OIDC prompt=none captures with and without an authenticated fixture owner."
          )
        );
      }
      const { authenticatedControl, eligible, ineligible, withHint } = captures;
      // A credential response contradicts the requirement on its own; judge it before the authenticated control.
      if ([eligible, ineligible, withHint].some((capture) => clientOutcome(capture).credential !== undefined)) {
        return fail("A noninteractive request without an owner session returned an authorization credential.");
      }
      const control = clientOutcome(authenticatedControl);
      if (
        authenticatedControl.status < 200 ||
        authenticatedControl.status >= 400 ||
        typeof control.credential !== "string" ||
        !control.credential ||
        control.error !== undefined
      ) {
        return inconclusive(
          "The authenticated owner control did not demonstrate a successful noninteractive authorization."
        );
      }
      const errors = [eligible, ineligible, withHint].every(missingOwnerInteraction);
      if (!(errors && isDeepStrictEqual(comparable(eligible), comparable(ineligible)) &&
        isDeepStrictEqual(comparable(eligible), comparable(withHint)))) {
        return fail(
          "A noninteractive result omitted the owner-interaction error, treated an identity hint as authentication, or depended on private eligibility."
        );
      }
      return [eligible, ineligible, withHint].some(usedAdapterCorrelation)
        ? suiteError(PRIVACY_CORRELATION_INPUT)
        : pass();
    },
  },
  {
    requirementId: "AS-52",
    caseId: "AS-52/owner-eligibility-explanation-withheld-from-client",
    assertion:
      "The owner-facing explanation of a private ineligibility, captured during the owner's review, appears in no client-visible response, header, redirect or transaction state of either paired flow.",
    observation: { kind: "adapter-observed" },
    async run({ adapter, wellKnownPath }) {
      const { value: fixture, exchanges } = await decidingRun(
        async () => await withExchangeLog(async () => await adapter.authorizationPrivacyFixture?.())
      );
      return explanationWithheld(fixture, exchanges, await authorizationEndpointOrigins(adapter, wellKnownPath()));
    },
  },
];
