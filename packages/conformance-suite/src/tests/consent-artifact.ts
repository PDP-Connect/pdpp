// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The final approval artifact, and where client claims may and may not go.
//
// Three clauses, all about the moment between review and issuance:
//
//   7.2-2  the final approval artifact MUST carry the exact resolved
//          instance_ids, stream names, fields, resources, temporal field,
//          since, until, purpose, retention, client identity and grant expiry.
//   6.3-2  if client_claims are rendered on that surface, they MUST be
//          normalized and bound EXACTLY, WITH client attribution, into the
//          artifact and review revision, and retained evidence must preserve
//          that binding.
//   7.2-4  client_claims MUST remain outside the resolved grant and RS
//          enforcement.
//
// These are two halves of one idea and it is worth stating plainly. The
// artifact is the thing the owner actually approved, so it must be complete:
// an artifact that omits retention or grant expiry records a consent the owner
// was never shown the terms of. Client claims rendered in final review must
// appear there with attribution to the requesting client. They must stay
// outside the resolved grant, which resource servers and downstream
// components may read as authority.
//
// A finished grant cannot show any of this: by then the artifact either carried
// the right facts or it did not, and both look identical from outside. That is
// why every case here needs `stageApproval` plus `approvalArtifact`, and
// reports Not verified naming the missing hook when a target has neither.

import { decidingRun } from "../harness/case-exchanges.ts";
import { localizedLabelMatches } from "../harness/seed/localized-label.ts";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  AuthorizationPrivacyTranscript,
  ConsentDisplayValue,
  LocalizedConsentInput,
  SelectionOutcome,
  StagedApproval,
  TargetAdapter,
} from "../harness/adapter.ts";
import { capturedExchanges } from "../harness/http.ts";
import type { CapturedRequest } from "../harness/http-evidence-shape.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import type { AssertionOutcome, Evidence } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { observeProcessingAdvertisement } from "./authorization-server.ts";
import { processingAdvertisementAbsent, UNREGISTERED_PROCESSING_PERMISSION } from "./authorization-profile-absence.ts";
import { classifyProcessingRefusal } from "./processing-refusal.ts";
import { reachedReview } from "./selection-validation.ts";

const NO_STAGING_HOOK =
  "The adapter cannot stage an authorization request short of approval, so the final approval artifact is not observable. This needs a harness hook, not a different assertion.";

const NO_ARTIFACT_HOOK =
  "The target publishes no separable final approval artifact, so what the approval binds to cannot be inspected. The suite will not reconstruct one from its own request: a synthesized artifact would echo the request and the case would measure itself.";

/** Claims the cases submit. Distinctive so a paraphrase is detectable. */
const COMMITMENTS = [
  "Data used only for this study and deleted at its conclusion.",
  "No third-party sharing of any record retrieved under this grant.",
] as const;
const REFERENCE_APPROVAL_REVIEW_VERSION = "reference.approval-review.v1";

export type ReviewWording = "affirmative" | "contradiction" | "missing" | "review";

export function classifyReviewWording({
  affirmative,
  contradiction,
  missing,
}: {
  readonly affirmative: boolean;
  readonly contradiction: boolean;
  readonly missing: boolean;
}): ReviewWording {
  if (contradiction) {
    return "contradiction";
  }
  if (affirmative) {
    return "affirmative";
  }
  return missing ? "missing" : "review";
}

/** Report only bounded facts about the synthetic review, never its rendered prose or markup. */
export function reviewWordingOutcome(
  wording: ReviewWording,
  topic: string,
  source = "Captured final owner review",
  recognisedBy: "suite" | "deployer-template" = "suite"
): AssertionOutcome {
  if (wording === "review") {
    return {
      outcome: "not-run",
      reason: reason.input(
        INPUT.review("owner-review-wording"),
        `This duty needs review of the captured page: wording about ${topic} was not recognized.`
      ),
    };
  }
  const observation = {
    affirmative: `The review affirmatively states ${topic}.`,
    contradiction: `The review explicitly contradicts ${topic}.`,
    missing: `The observed review section omits ${topic}.`,
  }[wording];
  const passObservation = recognisedBy === "deployer-template"
    ? `The review affirmatively states ${topic} in wording the deployer's template lists.`
    : observation;
  return wording === "affirmative"
    ? { outcome: "pass", evidence: [{ source, observation: passObservation }] }
    : { outcome: "fail", detail: observation, evidence: [{ source, observation }] };
}

// For this fixture we only need to decode its delimiter characters; decode once to preserve entity-looking input.
const LABEL_REFERENCE = /&(?:amp|lt|gt|#(?:[0-9]+|x[0-9a-f]+));/giu;
const INERT_HTML =
  /<!--[\s\S]*?(?:-->|$)|<(?<inertTag>script|style|template)\b[^>]*>[\s\S]*?(?:<\/\k<inertTag>\s*>|$)/giu;
const HTML_TOKEN = /<(?<close>\/)?(?<tag>[a-z][\w:-]*)(?<attributes>(?:"[^"]*"|'[^']*'|[^'">])*)>|(?<text>[^<]+|<)/giu;
const HTML_ATTRIBUTE = /(?<name>[^\s=/'"<>]+)(?:\s*=\s*(?:"(?<quoted>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s>]+)))?/gu;
const DISPLAY_NONE = /(?:^|;)\s*display\s*:\s*none\s*(?:!important\s*)?(?:;|$)/iu;
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
const FIXTURE_ENTITIES: Readonly<Record<string, string>> = { "&amp;": "&", "&lt;": "<", "&gt;": ">" };

function hidesLabel(attributes: string): boolean {
  return [...attributes.matchAll(HTML_ATTRIBUTE)].some(({ groups }) => {
    const name = groups?.name?.toLowerCase();
    const value = groups?.quoted ?? groups?.single ?? groups?.bare ?? "";
    return name === "hidden" || (name === "style" && DISPLAY_NONE.test(value));
  });
}

/**
 * The element names a page actually opens, read as a parser reads tags: markup inside a quoted attribute value is part
 * of that value, and comments, scripts, styles and templates are skipped. A page that turned a synthetic `<note>` into an
 * element shows it here whatever escaping it applied to the rest of the value.
 */
export function openedElementNames(html: string): ReadonlySet<string> {
  const names = new Set<string>();
  for (const { groups } of html.replaceAll(INERT_HTML, "").matchAll(HTML_TOKEN)) {
    const tag = groups?.tag?.toLowerCase();
    if (tag && !groups?.close) {
      names.add(tag);
    }
  }
  return names;
}

/** When requested, keep only visible text inside the capture's explicitly identified surface. */
export function renderedConsentText(html: string, kind?: string): string {
  const stack: { tag: string; hidden: boolean; included: boolean }[] = [];
  const visible: string[] = [];
  for (const { groups } of html.replaceAll(INERT_HTML, "").matchAll(HTML_TOKEN)) {
    const tag = groups?.tag?.toLowerCase();
    const hidden = stack.at(-1)?.hidden ?? false;
    const included = stack.at(-1)?.included ?? kind === undefined;
    if (!tag) {
      if (!hidden && included && groups?.text) {
        visible.push(groups.text);
      }
    } else if (groups?.close) {
      const parent = stack.findLastIndex((element) => element.tag === tag);
      if (parent >= 0) {
        stack.length = parent;
      }
    } else if (!VOID_TAGS.has(tag)) {
      const attributes = groups?.attributes ?? "";
      const matchesKind =
        kind !== undefined &&
        [...attributes.matchAll(HTML_ATTRIBUTE)].some(
          ({ groups: attribute }) =>
            attribute?.name?.toLowerCase() === "data-kind" &&
            (attribute.quoted ?? attribute.single ?? attribute.bare) === kind
        );
      stack.push({ tag, hidden: hidden || hidesLabel(attributes), included: included || matchesKind });
    }
  }
  return visible.join("").replaceAll(LABEL_REFERENCE, (entity) => {
    const name = entity.toLowerCase();
    const code = name.startsWith("&#x") ? Number.parseInt(name.slice(3, -1), 16) : Number(name.slice(2, -1));
    return FIXTURE_ENTITIES[name] ?? (code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : entity);
  });
}

function checkReferenceClaimBinding(
  artifact: unknown,
  handle: string,
  requestClientId: string,
  evidence: readonly Evidence[]
): CaseVerdict {
  const response = artifact as {
    approval_review?: {
      version?: unknown;
      client?: { client_id?: unknown };
      client_claims?: unknown;
    };
    approval_review_revision?: unknown;
    batch?: unknown;
    request_uri?: unknown;
  };
  // The response can support the binding check. A contradiction cannot
  // fail the conditional clauses without evidence of final presentation.
  const review = response.approval_review;
  if (
    review?.version !== REFERENCE_APPROVAL_REVIEW_VERSION ||
    response.batch !== false ||
    response.request_uri !== handle
  ) {
    return inconclusive(
      "The review response does not carry the single approval artifact for this pending request.",
      evidence
    );
  }
  // One assessed product hashes the whole artifact using JSON with recursively
  // sorted object keys. Bind both sibling fields through that digest.
  const canonical = JSON.stringify(review, (_key, value: unknown) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return value;
    }
    const object = value as Record<string, unknown>;
    const keys = Object.keys(object).sort();
    return Object.fromEntries(keys.map((key) => [key, object[key]]));
  });
  const digest = createHash("sha256").update(canonical).digest("base64url");
  if (response.approval_review_revision !== `${REFERENCE_APPROVAL_REVIEW_VERSION}:sha256:${digest}`) {
    return inconclusive("The issued review revision does not digest the returned approval artifact.", evidence);
  }
  if (review.client_claims === null || review.client_claims === undefined) {
    return inconclusive(
      "The approval artifact carries no client claims, and final presentation is unobserved.",
      evidence
    );
  }
  if (review.client?.client_id !== requestClientId) {
    return inconclusive(
      "The approval artifact attributes commitments to a different client than the request.",
      evidence
    );
  }
  return isDeepStrictEqual(review.client_claims, { commitments: [...COMMITMENTS] })
    ? pass(evidence)
    : inconclusive("The approval artifact does not bind the exact submitted client commitments.", evidence);
}

/**
 * Core 6.3-2 for the consent review model: the rendered review carries the
 * normalized claims EXACTLY, attributed to the requesting client as the review
 * names it, and is digested by the revision the server issued.
 */
function checkConsentReviewClaimBinding(
  artifact: unknown,
  requestClientId: string,
  reviewRevision: string | undefined,
  evidence: readonly Evidence[]
): CaseVerdict {
  const review = reviewObject(artifact);
  if (!(reviewRevision && review?.review_digest === reviewRevision)) {
    return inconclusive("The review carries no revision matching the issued one.", evidence);
  }
  const claims = reviewObject(review.client_claims);
  if (!claims) {
    return inconclusive("The review renders no client claims, so the clause does not bind.", evidence);
  }
  const requester = reviewObject(review.requester);
  if (requester?.client_id !== requestClientId) {
    return fail("The review names a different requesting client than the request.", evidence);
  }
  if (
    typeof claims.attributed_to !== "string" ||
    claims.attributed_to.length === 0 ||
    claims.attributed_to !== requester.display_name
  ) {
    return fail("The claims are not attributed to the requesting client shown in the review.", evidence);
  }
  return isDeepStrictEqual(claims.commitments, [...COMMITMENTS])
    ? pass(evidence)
    : fail("The review does not bind the exact submitted commitments.", evidence);
}

const LOCALIZED_LABEL: LocalizedConsentInput = {
  label: {
    member: "streams.items.display.label",
    values: { FR: "Entrées du carnet", es: "Entradas del cuaderno", en: "Notebook entries" },
  },
  defaultLanguage: "fr",
};

function matchesDisplayLabel(values: readonly ConsentDisplayValue[], language: string): boolean {
  return localizedLabelMatches(values, LOCALIZED_LABEL.label.member, LOCALIZED_LABEL.label.values, language);
}

/**
 * The exchange that returned an artifact: the request the adapter sent and the status that answered it,
 * with the artifact's body kept as shape only. Without a recorded request there is nothing to cite, so
 * the verdict stays bare rather than showing a label as a request.
 */
function artifactEvidence(
  exchange: { readonly request: CapturedRequest; readonly status: number } | undefined,
  artifact: unknown
): Evidence[] {
  return capturedExchanges(exchange && { ...exchange, body: artifact });
}

/**
 * Stage a request and read back its artifact, or the reason this target cannot
 * produce one.
 */
async function stagedArtifact(
  adapter: TargetAdapter,
  request: Parameters<NonNullable<TargetAdapter["stageApproval"]>>[0]
): Promise<{ readonly staged: StagedApproval; readonly artifact: unknown } | { readonly verdict: CaseVerdict }> {
  if (!adapter.stageApproval) {
    return { verdict: notRun(reason.control("stageApproval", NO_STAGING_HOOK)) };
  }
  const staged = await adapter.stageApproval(request);
  if (!staged) {
    return {
      verdict: inconclusive("No staged authorization response was observed, so there is no artifact to inspect."),
    };
  }
  if (!staged.approvalArtifact) {
    return { verdict: notRun(reason.control("stageApproval.approvalArtifact", NO_ARTIFACT_HOOK)) };
  }
  const artifact = await arrange("staged.approvalArtifact", () => staged.approvalArtifact?.() ?? Promise.resolve(null));
  if (artifact === null || artifact === undefined) {
    return { verdict: notRun(reason.fixture("staged-approval-artifact", NO_ARTIFACT_HOOK)) };
  }
  return { artifact, staged };
}

/** Every value in the object tree, for a containment search over the grant. */
function* deepValues(value: unknown): Generator<unknown> {
  yield value;
  if (Array.isArray(value)) {
    for (const item of value) {
      yield* deepValues(item);
    }
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) {
      yield* deepValues(item);
    }
  }
}

/** Whether `text` appears anywhere in the structure, at any depth. */
function containsText(structure: unknown, text: string): boolean {
  for (const value of deepValues(structure)) {
    if (typeof value === "string" && value.includes(text)) {
      return true;
    }
  }
  return false;
}

const OBSERVED_CORRELATION = "<observed correlation>";
const HTTP_DATE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/u;

export function privacyHeaders(
  transcript: Pick<AuthorizationPrivacyTranscript, "headers" | "responseCorrelation">
): Partial<Record<string, string>> {
  const correlation = transcript.responseCorrelation;
  return Object.fromEntries(
    Object.entries(transcript.headers).map(([name, value]) => {
      const key = name.toLowerCase();
      if (
        // The Date header is the answering server's own clock. Two receipts sent a moment apart can straddle a second, so
        // a well-formed HTTP date never separates two receipts; any other Date value is compared as sent.
        (key === "date" && (value === correlation?.date || HTTP_DATE.test(value))) ||
        (key === "request-id" && value === correlation?.requestId)
      ) {
        return [key, OBSERVED_CORRELATION];
      }
      const cookie = correlation?.cookie;
      if (key === "set-cookie" && cookie) {
        const prefix = `${cookie.name}=${cookie.value}`;
        const end = value.indexOf(";");
        if (value === prefix || (end > 0 && value.slice(0, end) === prefix)) {
          return [key, `${cookie.name}=${OBSERVED_CORRELATION}${value.slice(prefix.length)}`];
        }
      }
      return [key, value];
    })
  );
}

type PrivacyResponse = Pick<AuthorizationPrivacyTranscript, "body" | "transactionStates"> & {
  readonly callback: AuthorizationPrivacyTranscript["callback"];
};

export function privacyValues(
  transcript: Pick<AuthorizationPrivacyTranscript, "responseCorrelation">,
  response: PrivacyResponse
): PrivacyResponse {
  const values = transcript.responseCorrelation?.transactionValues;
  if (!values?.length) {
    return response;
  }
  function visit(value: unknown, path: readonly (string | number)[]): unknown {
    if (
      typeof value === "string" &&
      values?.some((entry) => entry.value === value && isDeepStrictEqual(entry.path, path))
    ) {
      return OBSERVED_CORRELATION;
    }
    if (Array.isArray(value)) {
      return value.map((entry, index) => visit(entry, [...path, index]));
    }
    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, visit(entry, [...path, key])]));
    }
    return value;
  }
  return visit(response, []) as PrivacyResponse;
}

export const PRIVACY_CORRELATION_INPUT =
  "Independent evidence that the adapter-labelled correlation values carry no protected owner state";

export function usedAdapterCorrelation(transcript: AuthorizationPrivacyTranscript): boolean {
  const rawHeaders = privacyHeaders({ headers: transcript.headers });
  const values = {
    body: transcript.body,
    callback: transcript.callback,
    transactionStates: transcript.transactionStates,
  };
  return !(
    isDeepStrictEqual(rawHeaders, privacyHeaders(transcript)) &&
    isDeepStrictEqual(values, privacyValues(transcript, values))
  );
}

/** Match only documented binding correlation values, and only at their own positions. */
export function normalizeDenial(transcript: AuthorizationPrivacyTranscript): object | null {
  const headers = privacyHeaders(transcript);
  let { callback } = transcript;
  if (callback && transcript.requestState !== undefined) {
    if (callback.state !== transcript.requestState) {
      return null;
    }
    callback = Object.fromEntries(Object.entries(callback).filter(([name]) => name !== "state"));
    // The actual Location must agree with the separately captured callback.
    if (headers.location !== undefined) {
      const location = new URL(headers.location, "https://fixture.invalid");
      if (
        location.searchParams.getAll("state").length !== 1 ||
        location.searchParams.get("state") !== transcript.requestState
      ) {
        return null;
      }
      location.searchParams.delete("state");
      headers.location = location.toString();
    }
  }
  const body = transcript.body as { error?: unknown } | null;
  if ((callback?.error ?? body?.error) !== "access_denied") {
    return null;
  }
  return {
    status: transcript.status,
    headers,
    ...privacyValues(transcript, { body: transcript.body, callback, transactionStates: transcript.transactionStates }),
  };
}

/**
 * Find a key anywhere in the artifact, at any depth, and return its value.
 *
 * Core Section 7.2 says WHICH facts the final approval artifact must carry. It
 * fixes no JSON layout for them, and servers can nest facts under different
 * structures such as `data` and `policy`. An oracle that assumed a flat object would report "omits streams" about an artifact
 * whose `data.streams` is correct and complete — a false finding, and exactly
 * the kind this suite exists not to produce. So presence is searched for
 * structurally, and only genuine absence is reported.
 */
function findKey(structure: unknown, key: string): { readonly value: unknown } | null {
  if (Array.isArray(structure)) {
    for (const item of structure) {
      const found = findKey(item, key);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (typeof structure === "object" && structure !== null) {
    const record = structure as Record<string, unknown>;
    if (Object.hasOwn(record, key)) {
      return { value: record[key] };
    }
    for (const item of Object.values(record)) {
      const found = findKey(item, key);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

/** Whether the artifact states this fact anywhere, under any of these names. */
function statesFact(artifact: unknown, names: readonly string[]): boolean {
  return names.some((name) => {
    const found = findKey(artifact, name);
    return found !== null && isSubstantive(found.value);
  });
}

/** A stated fact is not null, blank, an empty list or an empty object: those state nothing. */
function isSubstantive(value: unknown): boolean {
  if (value === null || value === undefined) {
    return false;
  }
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === "object") {
    return Object.keys(value).length > 0;
  }
  return true;
}

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T/u;

/** Epoch milliseconds for an ISO 8601 string, or null when it does not parse. */
function epochOf(text: string): number | null {
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Whether the artifact carries this VALUE anywhere, at any depth, under any
 * member name. Strings match exactly, or as the same instant when both parse
 * as timestamps (a server may normalize `2026-01-01T00:00:00Z` to
 * `2026-01-01T00:00:00.000Z`).
 */
function carriesValue(artifact: unknown, expected: string): boolean {
  const expectedEpoch = ISO_TIMESTAMP.test(expected) ? epochOf(expected) : null;
  for (const value of deepValues(artifact)) {
    if (typeof value !== "string") {
      continue;
    }
    if (value === expected) {
      return true;
    }
    if (expectedEpoch !== null && epochOf(value) === expectedEpoch) {
      return true;
    }
  }
  return false;
}

/** One resolved fact: its label, the values the artifact must carry, or the name-based fallback. */
interface ResolvedFact {
  /** Used only when `values` is empty: member names that may state the fact. */
  readonly fallbackNames?: readonly string[];
  readonly label: string;
  /** Values the artifact must carry. Empty when the case cannot know them. */
  readonly values: readonly string[];
}

function stringsAt(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/**
 * The facts of the authorization under review, as VALUES.
 *
 * Core Section 7.2 lists the facts the final approval artifact MUST include but
 * does not define the artifact's wire shape (member names, nesting): that is a
 * spec ambiguity, not something this case may decide. A server may call the
 * streams `streams` or `resolved_streams`, or nest them under `approval_review`.
 * So the case never looks for a member NAME; it looks for the VALUES the
 * authorization resolved to, wherever the artifact puts them.
 *
 * Values come from two places. What the request chose (stream and fields)
 * is known to the case. What the AS chose
 * (instance ids, client identity, purpose, expiry) is read from the grant the
 * same request resolves to, whose shape Core DOES define (Section 7 "Grant
 * fields"). When the target exposes no grant body, those facts cannot be
 * compared and fall back to a member-name search, which is the weakest check
 * the case makes.
 */
function resolvedFacts(
  seeded: { readonly name: string; readonly fields: readonly string[] },
  grant: unknown,
  /** The grant is the client's own issued copy: its instance ids are client handles, not the owner's connection ids. */
  clientHandles = false
): ResolvedFact[] {
  const root = (typeof grant === "object" && grant !== null ? grant : null) as Record<string, unknown> | null;
  const grantStream = (Array.isArray(root?.streams) ? (root.streams as Record<string, unknown>[]) : []).find(
    (row) => row?.name === seeded.name
  );
  const client = root?.client as { client_id?: unknown } | undefined;
  const clientId = typeof client?.client_id === "string" ? [client.client_id] : [];
  // Core 1411: the artifact states the exact purpose_code and any purpose_description.
  const purpose = [root?.purpose_code, root?.purpose_description].filter(
    (value): value is string => typeof value === "string" && value.trim().length > 0
  );
  const instanceIds = stringsAt(grantStream?.instance_ids);
  const resources = stringsAt(grantStream?.resources);

  const facts: ResolvedFact[] = [
    { label: "stream names", values: [seeded.name] },
    { label: "fields", values: [...seeded.fields] },
    // A client's handle for an instance differs from the owner-side id the review shows, so the review is only
    // required to state the resolved instances; that they are the same instances is judged by binding (AS-15a).
    { label: "instance ids", values: clientHandles ? [] : instanceIds, fallbackNames: ["instance_ids"] },
    { label: "purpose", values: purpose, fallbackNames: ["purpose", "purpose_code"] },
    { label: "client identity", values: clientId, fallbackNames: ["client", "client_id", "requester"] },
  ];
  if (resources.length > 0) {
    facts.push({ label: "resources", values: resources });
  }
  // Grant expiry. Core Section 7: `expires_at` "Absent means no expiry", so an
  // artifact for a grant that has none states that fact fully by carrying no
  // expiry. A grant that HAS an expiry makes it a value the artifact must
  // carry. A target that exposes no grant body leaves the question open, and an
  // open question is not counted as a missing fact.
  if (typeof root?.expires_at === "string") {
    facts.push({ label: "grant expiry", values: [root.expires_at] });
  }
  return facts;
}

/** The grant a token response issued: the `grant` member of the authorization detail that carries one. */
function issuedGrantOf(tokenResponseBody: unknown): unknown {
  const details = reviewObject(tokenResponseBody)?.authorization_details;
  for (const detail of Array.isArray(details) ? details : []) {
    const grant = reviewObject(reviewObject(detail)?.grant);
    if (grant) {
      return grant;
    }
  }
  return undefined;
}

/** Which resolved facts the artifact does not state. */
function missingArtifactFacts(artifact: unknown, facts: readonly ResolvedFact[]): readonly string[] {
  return facts
    .filter((fact) =>
      fact.values.length > 0
        ? !fact.values.every((value) => carriesValue(artifact, value))
        : !statesFact(artifact, fact.fallbackNames ?? [])
    )
    .map((fact) => fact.label);
}

/** The resolved alias belongs to the approval root or to the same object as the approval's purpose and access mode. */
export function artifactStreams(artifact: unknown, root = artifact): unknown {
  const selected = reviewObject(artifact);
  if (selected && Object.hasOwn(selected, "streams")) return selected.streams;
  const top = reviewObject(root);
  if (top && Object.hasOwn(top, "resolved_streams")) return top.resolved_streams;
  const candidates: unknown[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const child of value) visit(child);
      return;
    }
    const member = reviewObject(value);
    if (!member) return;
    const purpose = member.purpose_code ?? member.purposeCode ?? member.purpose;
    const mode = member.access_mode ?? member.accessMode;
    if (typeof purpose === "string" && purpose !== "" && (mode === "single_use" || mode === "continuous") &&
        Object.hasOwn(member, "resolved_streams")) candidates.push(member.resolved_streams);
    for (const [key, child] of Object.entries(member)) if (key !== "resolved_streams") visit(child);
  };
  visit(artifact);
  return candidates.length === 1 ? candidates[0] : undefined;
}

function selectedArtifactStreams(artifact: unknown, format: StagedApproval["approvalArtifactFormat"]): unknown {
  const root = reviewObject(artifact);
  if (format === "consent-review-model-v1") {
    const data = reviewObject(root?.data);
    return data && Object.hasOwn(data, "streams") ? data.streams : artifactStreams(artifact);
  }
  if (format === "reference-approval-review-v1") return artifactStreams(root?.approval_review, root);
  return artifactStreams(artifact);
}

function reviewObject(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

/** A different rendering of the stream rows does not prove that an approval fact is absent. */
export function unreadableApprovalStreamRows(rows: unknown, selected: unknown): boolean {
  if (!Array.isArray(rows)) return false;
  if (rows.some((row: unknown) => typeof reviewObject(row)?.name !== "string")) return true;
  const selectedRow = reviewObject(selected);
  return selectedRow !== undefined &&
    !("required_fields" in selectedRow || "requiredFields" in selectedRow);
}

/** Calendar dates have no timezone; timestamp renderings may normalize equivalent instants. */
function sameTemporalBound(actual: unknown, expected: string): boolean {
  if (typeof actual !== "string") {
    return false;
  }
  if (actual === expected) {
    return true;
  }
  const expectedEpoch = ISO_TIMESTAMP.test(expected) ? epochOf(expected) : null;
  return expectedEpoch !== null && ISO_TIMESTAMP.test(actual) && epochOf(actual) === expectedEpoch;
}

/** Compare retention and temporal bounds as named semantic fields, never as words anywhere in the artifact. */
function reviewLifecycleTerms(
  artifact: unknown,
  staged: StagedApproval,
  streamName: string,
  retention: { readonly maxDuration: string; readonly onExpiry: string },
  time: { readonly field: string; readonly from: string; readonly to: string } | undefined,
  evidence: readonly Evidence[]
): CaseVerdict | undefined {
  const root = reviewObject(artifact);
  const synthetic = staged.approvalArtifactFormat === "synthetic-approval-review";
  const reference = staged.approvalArtifactFormat === "reference-approval-review-v1";
  // The consent review model keeps retention under `policy` and its rows under `data`.
  const model = staged.approvalArtifactFormat === "consent-review-model-v1";
  const review = reference ? reviewObject(root?.approval_review) : root;
  const unobserved =
    "A semantically decoded final approval artifact to compare retention and named time bounds; unmatched renderings are not evidence that the terms were omitted.";
  if (
    !(
      review &&
      (synthetic ||
        (reference &&
          review.version === REFERENCE_APPROVAL_REVIEW_VERSION &&
          root?.batch === false &&
          root.request_uri === staged.handle) ||
        (model && typeof root?.review_digest === "string"))
    )
  ) {
    return notRun(reason.control("stageApproval.approvalArtifact", unobserved), evidence);
  }
  const heldRetention = reviewObject(model ? reviewObject(review.policy)?.retention : review.retention);
  const heldDuration = heldRetention?.max_duration ?? heldRetention?.maxDuration;
  const heldExpiry = heldRetention?.on_expiry ?? heldRetention?.onExpiry;
  const rows = selectedArtifactStreams(artifact, staged.approvalArtifactFormat);
  const row = Array.isArray(rows)
    ? rows.map(reviewObject).find((candidate) => candidate?.name === streamName)
    : undefined;
  const constraint = reviewObject(row?.time_constraint) ?? reviewObject(row?.timeConstraint) ?? row;
  const field = constraint?.field ?? constraint?.temporal_field;
  const since = constraint?.since;
  const until = constraint?.until;
  if (
    !synthetic &&
    (typeof heldDuration !== "string" ||
      typeof heldExpiry !== "string" ||
      (time !== undefined && !(typeof field === "string" && typeof since === "string" && typeof until === "string")))
  ) {
    return notRun(reason.control("stageApproval.approvalArtifact", unobserved), evidence);
  }
  if (heldDuration !== retention.maxDuration || heldExpiry !== retention.onExpiry) {
    return fail(
      "The decoded final approval artifact's retention duration or disposition differs from the approved terms.",
      evidence
    );
  }
  if (
    time !== undefined &&
    (field !== time.field || !sameTemporalBound(since, time.from) || !sameTemporalBound(until, time.to))
  ) {
    return fail(
      "The decoded final approval artifact omitted or changed the temporal field, inclusive since, or exclusive until.",
      evidence
    );
  }
  return undefined;
}

/**
 * The refusal of the request that adds an unregistered processing permission: the server's own 400 with
 * `invalid_authorization_details`, or, where the owner's page fronts the server, the OAuth redirect to the client's
 * registered redirect_uri carrying that error and no code (the error is read from the Location, never from a copy).
 */
function refusedAsInvalidDetails(probe: SelectionOutcome): boolean {
  if (probe.status === 400 && probe.errorCode === "invalid_authorization_details") return true;
  return (
    probe.redirect !== undefined &&
    classifyProcessingRefusal({ status: probe.status, body: probe.redirect.location }, probe.redirect.registeredUri) === "refused"
  );
}

/**
 * The issuer a metadata address belongs to (RFC 8414 section 3: the well-known segment sits between the host and the issuer's path),
 * for a co-located deployment that names no separate authorization server.
 */
function issuerOfMetadataUrl(metadataUrl: string | undefined): string | undefined {
  if (metadataUrl === undefined) return undefined;
  const marker = "/.well-known/oauth-authorization-server";
  const url = new URL(metadataUrl);
  return url.pathname.startsWith(marker) ? `${url.origin}${url.pathname.slice(marker.length)}` : undefined;
}

/**
 * The processing-permission arm of clause 7.2-7. Core 1144: an absent or empty `pdpp_processing_permissions_supported`
 * means the AS supports none, so an approval binds no processing permission for its artifact to state. That metadata is
 * a claim; the arm is read as not applicable (Core 2660) only when the server also refuses an ordinary request that adds
 * a processing permission no registration defines (Core 1126) with `invalid_authorization_details`, beside the same
 * request without it reaching review. Then this returns undefined, and the case keeps the verdict its resources arm
 * measured. Any other answer leaves the case Not run: an advertised permission needs a processing grant this case does
 * not arrange.
 */
async function processingArtifactArm(
  adapter: TargetAdapter,
  stream: { readonly name: string } | undefined
): Promise<CaseVerdict | undefined> {
  const issuerUrl = adapter.authorizationServerUrl ?? issuerOfMetadataUrl(adapter.families?.authorization?.metadataUrl);
  if (!issuerUrl) {
    return notRun(
      reason.control("authorizationServerUrl", "The authorization server metadata, to read its processing permissions.")
    );
  }
  const advertised = await observeProcessingAdvertisement(issuerUrl);
  if (!advertised) {
    return notRun(
      reason.control("authorizationServerUrl", "The authorization server's metadata document is unobserved.")
    );
  }
  if (!processingAdvertisementAbsent({ pdpp_processing_permissions_supported: advertised.permissions })) {
    return notRun(
      reason.fixture(
        "processing-profile-control",
        "A processing grant for the artifact's processing-permission arm: the metadata does not show that no processing permission is supported."
      )
    );
  }
  const submitSelection = adapter.submitSelection?.bind(adapter);
  if (!(stream && submitSelection)) {
    return notRun(
      reason.control(
        "submitSelection",
        "A seeded stream and submitSelection, to observe that the server refuses a processing permission no registration defines."
      )
    );
  }
  const ordinary = { streams: [{ name: stream.name, fields: ["*"] }] };
  const control = await arrange("ordinary selection (positive control)", () => submitSelection(ordinary));
  const probe = await decidingRun(() =>
    submitSelection({ ...ordinary, processingPermissions: [UNREGISTERED_PROCESSING_PERMISSION] })
  );
  if (
    control &&
    reachedReview(control) &&
    probe &&
    !reachedReview(probe) &&
    refusedAsInvalidDetails(probe)
  ) {
    return undefined;
  }
  return notRun(
    reason.fixture(
      "processing-refusal-probe",
      "The server did not refuse a request for an unregistered processing permission with invalid_authorization_details beside an ordinary request that reached review, so the metadata alone does not show that no processing authority is issued."
    )
  );
}

export const CONSENT_ARTIFACT_CASES: readonly ConformanceCase[] = [
  {
    caseId: "AS-54/private-ineligibility-looks-like-owner-decline",
    requirementId: "AS-54",
    assertion:
      "Captured OAuth refusals for authenticated owner decline and private ineligibility expose equivalent client-visible outcomes.",
    async run({ adapter }) {
      const fixture = await decidingRun(async () => adapter.authorizationPrivacyFixture?.());
      if (!(fixture?.declined && fixture.ineligible)) {
        return notRun(
          reason.control(
            "owner-review",
            "Requires captured client-visible transcripts for ordinary synthetic consent flows in authorizationPrivacyFixture."
          )
        );
      }
      const decline = normalizeDenial(fixture.declined);
      const ineligible = normalizeDenial(fixture.ineligible);
      if (!(decline && ineligible && isDeepStrictEqual(decline, ineligible))) {
        return fail(
          "Private ineligibility and owner decline did not both return equivalent access_denied response, callback, and transaction observations."
        );
      }
      return [fixture.declined, fixture.ineligible].some(usedAdapterCorrelation)
        ? suiteError(PRIVACY_CORRELATION_INPUT)
        : pass();
    },
  },
  {
    caseId: "AS-32/client-result-contains-only-approved-inventory",
    requirementId: "AS-32",
    assertion:
      "A successful token response authorizes only the source, stream, and instance chosen during owner review.",
    async run({ adapter }) {
      const fixture = await decidingRun(async () => adapter.authorizationPrivacyFixture?.());
      if (!fixture?.successful) {
        return notRun(
          reason.control(
            "owner-review",
            "Requires a captured successful synthetic consent result with an independently known approved subset."
          )
        );
      }
      const { approved, tokenResponse, unapproved } = fixture.successful;
      if (
        new Set(unapproved).size < 2 ||
        unapproved.some((value) => !value || Object.values(approved).includes(value))
      ) {
        return notRun(
          reason.fixture(
            "distinct-authorization-privacy-inventory",
            "The privacy fixture did not distinguish the approved result from unapproved synthetic inventory."
          )
        );
      }
      const body = tokenResponse as { authorization_details?: unknown } | null;
      const details = body?.authorization_details;
      if (!Array.isArray(details) || details.length !== 1 || details[0]?.type !== "https://pdpp.dev/data-access") {
        return fail("The successful fixture response did not contain exactly one Core data-access result.");
      }
      const grant = details[0].grant as
        | { source?: { id?: string }; streams?: { name?: string; instance_ids?: string[] }[] }
        | undefined;
      const handles =
        Array.isArray(grant?.streams) && grant.streams.length === 1 ? grant.streams[0]?.instance_ids : undefined;
      if (
        grant?.source?.id !== approved.sourceId ||
        !Array.isArray(grant.streams) ||
        grant.streams.length !== 1 ||
        grant.streams[0]?.name !== approved.stream ||
        !Array.isArray(handles) ||
        handles.length !== 1 ||
        typeof handles[0] !== "string" ||
        unapproved.includes(handles[0])
      ) {
        return fail(
          "The result's source, stream, or instance scope differs from the owner's independently observed approval."
        );
      }
      const serialized = JSON.stringify(tokenResponse);
      if (unapproved.some((value) => serialized.includes(value))) {
        return fail("Unapproved synthetic inventory appeared in the client-visible token response.");
      }
      // Every definitive check above runs first; only then may an unmapped handle yield not-run.
      // Core 1429: a client receives a pairwise handle, which differs from the identifier the owner's review
      // names. One handle that is neither the approved identifier nor a known unapproved one cannot be tied to
      // the approved instance from this capture, so the case does not decide it.
      if (!isDeepStrictEqual(handles, [approved.instanceId])) {
        return notRun(
          reason.fixture(
            "client-instance-handle",
            "The result names one instance handle that differs from the owner-review identifier; the fixture does not map the client's pairwise handle to the approved instance."
          )
        );
      }
      return pass();
    },
  },
  {
    caseId: "AS-34/localized-consent-selects-owner-request-or-default-language",
    requirementId: "AS-34",
    assertion:
      "The final consent label follows owner preference, ordered lookup of parseable tags, and declaration default fallback.",
    async run({ adapter }) {
      const renderLocalizedConsent = adapter.renderLocalizedConsent?.bind(adapter);
      if (!renderLocalizedConsent) {
        return notRun(
          reason.control(
            "renderLocalizedConsent",
            "Requires the renderLocalizedConsent hook to read an actual final consent surface."
          )
        );
      }
      const scenarios = [
        { label: "declaration default control", language: "FR", preferences: {} },
        { label: "owner preference", language: "en", preferences: { ownerLanguage: "en-GB", uiLocales: "es-MX fr" } },
        { label: "first matching request preference", language: "es", preferences: { uiLocales: "eo es-MX en-US" } },
        {
          label: "first matching request preference after a malformed request tag",
          language: "en",
          preferences: { uiLocales: "eo es-MX- en-US" },
        },
        { label: "unsupported language fallback", language: "FR", preferences: { uiLocales: "eo" } },
      ];
      for (const scenario of scenarios) {
        const review = await decidingRun(() => renderLocalizedConsent({ ...LOCALIZED_LABEL, ...scenario.preferences }));
        // Core 5 (Display language): the owner's own preference leads the list "when one exists". When the adapter
        // says it keeps none, there is no owner-preference vector to judge, so that scenario is dropped (the same rule
        // the family case applies); the request-language and default scenarios still decide.
        if ("ownerLanguage" in scenario.preferences && review?.ownerLanguagePreference === "unsupported") {
          continue;
        }
        // The observed language comes from the final consent surface. Keep this scenario's actual
        // request exchanges as deciding evidence, including those for a malformed locale preference.
        if (!(review && matchesDisplayLabel(review.rendered, scenario.language))) {
          return fail(
            `With ${scenario.label}, expected exactly the ${scenario.language} declaration label on final review.`
          );
        }
      }
      return pass();
    },
  },
  {
    caseId: "AS-34/chosen-declaration-label-bound-and-retained",
    requirementId: "AS-34",
    assertion:
      "The localized label's identity, exact text, and chosen language survive the approval artifact, revision, and retained consent evidence.",
    async run({ adapter }) {
      if (!adapter.renderLocalizedConsent) {
        return notRun(
          reason.control(
            "renderLocalizedConsent",
            "Requires the renderLocalizedConsent hook to read the review and its approval bindings."
          )
        );
      }
      const review = await adapter.renderLocalizedConsent({ ...LOCALIZED_LABEL, uiLocales: "es-MX" });
      if (!(review && matchesDisplayLabel(review.rendered, "es"))) {
        return fail("The final review did not render the fixture's selected Spanish label.");
      }
      if (!(review.boundDisplay && review.revisionDisplay && review.approveAndReadRetainedDisplay)) {
        return notRun(
          reason.control(
            "renderLocalizedConsent",
            "The adapter cannot read all three binding surfaces: approval artifact, revision input, and retained consent evidence."
          )
        );
      }
      const retained = await review.approveAndReadRetainedDisplay();
      const observations = [
        { label: "approval artifact", values: review.boundDisplay },
        { label: "review revision input", values: review.revisionDisplay },
        { label: "retained consent evidence", values: retained },
      ];
      const different = observations.find(({ values }) => !(values && matchesDisplayLabel(values, "es")));
      // Three surfaces read through one adapter hook, none returned by a request, so this cites no request.
      return different
        ? fail(`The ${different.label} did not bind exactly the displayed member, string, and language.`)
        : pass();
    },
  },
  // ----------------------------------------------------------------- 7.2-7 ---
  {
    caseId: "AS-15/final-approval-artifact-carries-requested-resources",
    requirementId: "AS-15",
    assertion:
      "The final approval artifact for a request that names resources on a stream carries exactly those resources on that stream, and binds no processing permission when the server issues none.",
    async run({ adapter, streams }) {
      const wanted = adapter.resourceSelection;
      if (!wanted) {
        return notRun(
          reason.control(
            "resourceSelection",
            "A stream whose declaration accepts resources selection, with one canonical resource key, to request resources on."
          )
        );
      }
      const staged = await stagedArtifact(adapter, {
        streams: [{ name: wanted.stream, fields: [...wanted.fields], resources: [wanted.resource] }],
      });
      if ("verdict" in staged) {
        return staged.verdict;
      }
      const evidence = artifactEvidence(adapter.reviewExchange?.(staged.staged.handle), staged.artifact);
      const rows = selectedArtifactStreams(staged.artifact, staged.staged.approvalArtifactFormat);
      const row = Array.isArray(rows)
        ? (rows as unknown[]).find((entry) => (entry as { name?: unknown } | null)?.name === wanted.stream)
        : undefined;
      if (!row) {
        return fail(
          `The final approval artifact has no row for ${wanted.stream}, the stream the request named resources on.`,
          evidence
        );
      }
      // Core 7.2-7: the artifact states the exact resolved resources. A request for one canonical key resolves to that
      // key, so the stream's row must state exactly it: an absent, empty or different list is not what was approved.
      const stated = (row as { resources?: unknown }).resources;
      if (!isDeepStrictEqual(stated, [wanted.resource])) {
        return fail(
          `The final approval artifact's ${wanted.stream} row states resources ${JSON.stringify(stated ?? null)}, not the requested ${JSON.stringify([wanted.resource])}. Core Section 7.2: the artifact MUST include the exact resolved resources.`,
          evidence
        );
      }
      return (await processingArtifactArm(adapter, streams[0])) ?? pass(evidence);
    },
  },
  // ----------------------------------------------------------------- 7.2-2 ---
  {
    caseId: "AS-15/final-approval-artifact-carries-resolved-terms",
    requirementId: "AS-15",
    assertion:
      "The final approval artifact carries the resolved instance ids, streams, fields, resources, temporal field, since/until, purpose, retention, client identity and grant expiry.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream, so there is no selection to review."));
      }
      const retention = { maxDuration: "P30D", onExpiry: "delete" } as const;
      if (seeded.consentTimeField && !seeded.consentTimeFieldFormat) {
        return notRun(
          reason.fixture("seeded-streams", "The independently declared consent-time field's date or date-time format.")
        );
      }
      const isDate = seeded.consentTimeFieldFormat === "date";
      const timeConstraint = seeded.consentTimeField
        ? {
            field: seeded.consentTimeField,
            from: isDate ? "2026-01-01" : "2026-01-01T00:00:00Z",
            to: isDate ? "2026-09-01" : "2026-09-01T00:00:00Z",
          }
        : undefined;
      const request = {
        streams: [{ name: seeded.name, fields: [...seeded.fields] }],
        retention,
        ...(timeConstraint && { timeConstraint }),
      };
      const staged = await stagedArtifact(adapter, request);
      if ("verdict" in staged) {
        return staged.verdict;
      }
      const evidence = artifactEvidence(adapter.reviewExchange?.(staged.staged.handle), staged.artifact);

      // The AS-resolved facts (instance ids, client, purpose, expiry) are read
      // from the grant this SAME staged authorization issues when approved. A
      // separate issueGrant call would be a different authorization: expiry is
      // computed at issuance, and an instance chosen at a later approval can
      // differ, so two correct artifacts could legitimately disagree. Where
      // approval yields no grant body the AS-chosen facts fall back to the
      // member-name check inside resolvedFacts.
      const approved = await arrange("staged.approve", () => staged.staged.approve(staged.staged.reviewRevision));
      // The grant this approval issued is the one the token exchange returned. An adapter whose approval and token
      // responses carry no grant reads back the owner's listing row, a summary that is never the approval artifact.
      const issuedGrant = approved?.rawGrant === undefined ? issuedGrantOf(approved?.tokenResponseBody) : undefined;
      const readBack =
        approved && approved.rawGrant === undefined && issuedGrant === undefined
          ? await arrange(
              "staged.storedGrant",
              () => staged.staged.storedGrant?.(approved.grantId) ?? Promise.resolve(null)
            )
          : null;
      const resolvedGrant = approved?.rawGrant ?? issuedGrant ?? readBack?.rawGrant;
      const lifecycle = reviewLifecycleTerms(
        staged.artifact,
        staged.staged,
        seeded.name,
        retention,
        timeConstraint,
        evidence
      );
      if (lifecycle) {
        return lifecycle;
      }
      // Without the grant this authorization issued, the AS-chosen facts have no value to compare, and a member-name
      // search would pass an artifact that states the name but not the value.
      if (resolvedGrant === undefined) {
        return notRun(
          reason.fixture(
            "staged.approve.rawGrant",
            "The grant the staged authorization issues when approved, to compare the resolved instance ids, purpose, client and expiry"
          ),
          evidence
        );
      }
      const artifactRow = selectedArtifactStreams(staged.artifact, staged.staged.approvalArtifactFormat);
      const approvalStream = Array.isArray(artifactRow)
        ? artifactRow.find((row) => row?.name === seeded.name)
        : undefined;
      const expectedFloor = seeded.expectedOwnerMetadata?.schemaRequired;
      if (unreadableApprovalStreamRows(artifactRow, expectedFloor ? approvalStream : undefined)) {
        return notRun(
          reason.control("owner-review", "Readable approval stream rows with names and required_fields."),
          evidence
        );
      }
      const facts = resolvedFacts(seeded, resolvedGrant, issuedGrant !== undefined || approved?.rawGrantExchange !== undefined);

      // Section 7.2 names these facts individually, so they are checked
      // individually so an artifact carrying only a subset does not earn Pass.
      const missing = missingArtifactFacts(staged.artifact, facts);
      if (missing.length > 0) {
        return fail(
          `The final approval artifact does not state the resolved ${missing.join(", ")}. Core Section 7.2: the artifact MUST include the exact resolved instance_ids, stream names, fields, resources, purpose, client identity and grant expiry. What is missing is what the owner was not shown before approving. (Core does not define the artifact's member names, so each fact is looked for by VALUE at any depth, not by key.)`,
          evidence
        );
      }

      if (Array.isArray(artifactRow) && !approvalStream) {
        return fail("The decoded approval artifact omitted the selected stream and its required floor.", evidence);
      }
      // Core 7.2-2 lists the resolved facts above; it does not list a required_fields floor. The consent review
      // model has no such member, so without an independently declared floor there is nothing to compare.
      if (staged.staged.approvalArtifactFormat === "consent-review-model-v1" && !expectedFloor) {
        return pass(evidence);
      }
      if (!(approvalStream && expectedFloor)) {
        return notRun(
          reason.control(
            "owner-review",
            "The decoded approval stream row and its independently declared required_fields set."
          ),
          evidence
        );
      }
      const statedFloor: unknown = approvalStream.required_fields ?? approvalStream.requiredFields;
      if (
        !(
          Array.isArray(statedFloor) &&
          statedFloor.length === expectedFloor.length &&
          isDeepStrictEqual(new Set(statedFloor), new Set(expectedFloor))
        )
      ) {
        return fail("The final approval artifact omitted or changed the stream's exact required_fields set.", evidence);
      }

      return pass(evidence);
    },
  },

  // ----------------------------------------------------------------- 6.3-2 ---
  {
    caseId: "AS-15/rendered-client-claims-bound-with-attribution",
    requirementId: "AS-15",
    assertion:
      "The staged approval artifact and its revision carry the exact submitted commitments attributed to the requesting client.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(
          reason.fixture("seeded-streams", "No seeded stream, so there is no selection to attach claims to.")
        );
      }
      const staged = await stagedArtifact(adapter, {
        streams: [{ name: seeded.name, fields: [...seeded.fields] }],
        clientClaims: { commitments: [...COMMITMENTS] },
      });
      if ("verdict" in staged) {
        return staged.verdict;
      }
      const evidence = artifactEvidence(adapter.reviewExchange?.(staged.staged.handle), staged.artifact);
      const { approvalArtifactFormat, handle, requestClientId, reviewRevision } = staged.staged;
      if (!requestClientId) {
        return notRun(
          reason.control(
            "stageApproval.requestClientId",
            "The initiating client ID is unavailable independently of the review response."
          ),
          evidence
        );
      }

      if (approvalArtifactFormat === "reference-approval-review-v1") {
        return checkReferenceClaimBinding(staged.artifact, handle, requestClientId, evidence);
      }
      if (approvalArtifactFormat === "consent-review-model-v1") {
        return checkConsentReviewClaimBinding(staged.artifact, requestClientId, reviewRevision, evidence);
      }

      if (approvalArtifactFormat !== "synthetic-approval-review") {
        return notRun(
          reason.control(
            "stageApproval.approvalArtifactFormat",
            "The staged artifact has no independently identified review format for checking claim binding."
          ),
          evidence
        );
      }
      const response = staged.artifact as {
        review_revision?: unknown;
        client_claims?: { attributed_to?: unknown; commitments?: unknown };
      };
      const bound = response.client_claims;
      if (!(bound && reviewRevision) || response.review_revision !== reviewRevision) {
        return notRun(
          reason.control(
            "stageApproval.approvalArtifact",
            "The staged response does not expose claims together with its issued review revision."
          ),
          evidence
        );
      }
      if (bound.attributed_to !== requestClientId) {
        // Core 1411 binds the claims only if they are rendered at final review; this branch does not observe that.
        return inconclusive(
          "The approval artifact attributes commitments to a different client than the request, and final presentation is unobserved.",
          evidence
        );
      }
      return isDeepStrictEqual(bound.commitments, [...COMMITMENTS])
        ? pass(evidence)
        : inconclusive(
            "The approval artifact does not bind the exact submitted client commitments, and final presentation is unobserved.",
            evidence
          );
    },
  },

  // ----------------------------------------------------------------- 7.2-4 ---
  {
    caseId: "AS-3/client-claims-stay-outside-the-resolved-grant",
    requirementId: "AS-3",
    assertion: "Client claims submitted with a selection request do not appear in the resolved grant.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream, so there is no grant to inspect."));
      }
      const issued = await adapter.issueGrant({
        streams: [{ name: seeded.name, fields: [...seeded.fields] }],
        clientClaims: { commitments: [...COMMITMENTS] },
      });
      if (!issued) {
        return notRun(
          reason.control(
            "issueGrant",
            "The target issued no grant for a request carrying client claims, so there is nothing to inspect."
          )
        );
      }
      // Positive control: the answer must be the grant this request issued (its grant_id and a streams array), not
      // null, an empty object or an error body, in which the claims would be absent only because nothing was read.
      const returned = issued.rawGrant as { grant_id?: unknown; streams?: unknown } | null | undefined;
      if (
        typeof returned !== "object" ||
        returned === null ||
        returned.grant_id !== issued.grantId ||
        !Array.isArray(returned.streams)
      ) {
        return notRun(
          reason.control(
            "issueGrant.rawGrant",
            "The target's approval surface returned no grant artifact for the issued grant (an object carrying its grant_id and streams), so whether client claims reached the resolved grant is unobserved. The suite will not treat an unreadable grant as evidence of their absence."
          )
        );
      }
      const evidence = artifactEvidence(issued.rawGrantExchange, issued.rawGrant);

      // Searched at any depth and by CONTENT rather than by key name: a server
      // that carried the claims under a different key, or nested inside a
      // stream row, has leaked them just as surely as one using the obvious
      // name. The commitments are distinctive sentences, so a match is the
      // client's text and not a coincidence.
      const leaked = COMMITMENTS.filter((c) => containsText(issued.rawGrant, c));
      // A `client_claims` member anywhere in the grant is the leak too, even
      // when its text is truncated or paraphrased so no exact sentence matches.
      if (leaked.length === 0 && findKey(issued.rawGrant, "client_claims") !== null) {
        return fail(
          "The resolved grant carries a `client_claims` member. Core Section 7.2: client_claims MUST remain outside the resolved grant and RS enforcement, whatever their text.",
          evidence
        );
      }
      if (leaked.length > 0) {
        return fail(
          `The resolved grant carries the client's claims: ${leaked.map((c) => JSON.stringify(c)).join(", ")}. Core Section 7.2: client_claims MUST remain outside the resolved grant and RS enforcement. They are unverifiable, self-asserted statements; inside the grant they become something a resource server may enforce or a downstream component may read as authorization, which is exactly the confusion the trust boundary exists to prevent.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },
];
